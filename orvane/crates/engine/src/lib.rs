//! Moteur de marché : un connecteur, un fil de calcul, un fil d'enregistrement.
//!
//! L'interface demande une image d'état quand elle est prête à dessiner. Les
//! calculs voient donc tous les événements, et l'affichage n'en accumule aucun.

mod alerts;
mod bars;
mod changes;
mod deck;
mod extra;
mod frame;
mod market;
mod marks;
mod options;
mod past;
mod recording;
mod replay;
mod trading;

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::JoinHandle;
use std::time::Duration;

use crossbeam_channel::{Receiver, RecvTimeoutError, bounded};
pub use orvane_alerts::{Alert, Tested};
pub use orvane_connectors::deribit::{Answer, Query};
pub use orvane_connectors::liquidations::Liquidated;
pub use orvane_connectors::official::{Page, Query as StatisticsQuery};
pub use orvane_connectors::quotes::{Board, Venue};
use orvane_connectors::{
    binance, deribit::Deribit, liquidations::Liquidations, official::Official, quotes::Quotes,
};
use orvane_core::{ConnectionState, Event, Instrument, InstrumentId, Source, Stream, now_ns};
pub use orvane_execution::{Account, Action, Refusal};
use serde::Serialize;
use tokio::sync::mpsc;
pub use trading::Costs;

use alerts::{Alerts, Sources};
pub use alerts::{Failure, Fired, Watched};
use extra::Extras;
pub use frame::View;
use market::{Market, NeedsBook};
use options::Log;
use recording::{Order, Writer};
pub use recording::{Recording, RecordingStatus};
pub use replay::{Control, Playing, Session};
use replay::{PREFIX, Replay};
use trading::{Markets, Trading};

pub const SYMBOLS: [&str; 2] = ["BTCUSDT", "ETHUSDT"];
const QUEUE: usize = 65_536;
const BATCH: usize = 1024;
const DELAYS: usize = 2000;
const LOSSES: usize = 100;
const RATE_SECONDS: usize = 10;
const SECOND: i64 = 1_000_000_000;
const SILENCE: i64 = 5 * SECOND;
/// Le carnet entier est écrit à ce rythme : un replay commence au dernier, sans rejouer les
/// heures qui le séparent du dernier instantané de la bourse.
const MARK: i64 = 600 * SECOND;
/// Une paire peu échangée n'envoie rien pendant des minutes ; la bourse, elle, donne signe de
/// vie toutes les 20 s.
const CALM_SILENCE: i64 = 45 * SECOND;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Loss {
    at_ms: f64,
    symbol: String,
    stream: &'static str,
    missing: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketStatus {
    symbol: String,
    price_step: f64,
    price_decimals: u32,
    qty_step: f64,
    qty_decimals: u32,
    book_synced: bool,
    book_sequence: f64,
    book_levels: usize,
    /// Loin du meilleur prix, la bourse réunit les ordres par groupes de tant de ticks.
    coarse: i64,
    /// Écrit sur le disque ; les paires ouvertes à la demande ne le sont pas.
    recorded: bool,
}

/// Liaison d'une paire ouverte à la demande.
#[derive(Debug, Serialize)]
pub struct Opened {
    symbol: String,
    connection: &'static str,
    reason: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    source: &'static str,
    /// « connecting », « live » ou « interrupted ».
    connection: &'static str,
    reason: Option<String>,
    since_ms: f64,
    last_message_ms: f64,
    messages_per_second: f64,
    /// Heure de réception moins heure de la bourse : contient l'écart des horloges.
    delay_p50_ms: Option<f64>,
    delay_p95_ms: Option<f64>,
    events: f64,
    interruptions: u64,
    lost_trades: f64,
    lost_book_updates: f64,
    losses: Vec<Loss>,
    markets: Vec<MarketStatus>,
    opened: Vec<Opened>,
    queue: usize,
    queue_max: usize,
    queue_capacity: usize,
    recorder_queue: usize,
    recording: RecordingStatus,
    memory_bytes: Option<usize>,
}

impl Status {
    pub fn recording_status(&self) -> &RecordingStatus {
        &self.recording
    }
}

/// Tout ce que l'interface peut lire.
struct State {
    /// Durée sans message au bout de laquelle la liaison n'est plus présumée vivante.
    silence: i64,
    connection: ConnectionState,
    since_ns: i64,
    markets: Vec<Market>,
    /// Réception du plus ancien événement absent de la dernière image.
    oldest_unseen_ns: Option<i64>,
    last_message_ns: i64,
    events: u64,
    /// Messages reçus par seconde entière, la plus récente à la fin.
    rate: VecDeque<(i64, u64)>,
    delays: VecDeque<i64>,
    interruptions: u64,
    lost_trades: u64,
    lost_book_updates: u64,
    losses: VecDeque<Loss>,
    queue_max: usize,
    /// Compte simulé qui suit ces marchés.
    trading: Option<Trading>,
    /// Heure d'un replay ; `None` : celle du système.
    clock: Option<Arc<AtomicI64>>,
}

impl State {
    fn new(silence: i64) -> Self {
        Self {
            silence,
            connection: ConnectionState::Connecting,
            since_ns: now_ns(),
            markets: Vec::new(),
            oldest_unseen_ns: None,
            last_message_ns: 0,
            events: 0,
            rate: VecDeque::new(),
            delays: VecDeque::new(),
            interruptions: 0,
            lost_trades: 0,
            lost_book_updates: 0,
            losses: VecDeque::new(),
            queue_max: 0,
            trading: None,
            clock: None,
        }
    }

    fn now(&self) -> i64 {
        let replayed = self.clock.as_ref().map(|c| c.load(Ordering::Relaxed));
        replayed.unwrap_or_else(now_ns)
    }

    fn market(&mut self, id: InstrumentId) -> Option<&mut Market> {
        self.markets.iter_mut().find(|m| m.instrument.id == id)
    }

    /// Renvoie l'instrument dont le carnet est à redemander.
    fn on_event(&mut self, event: &Event) -> Option<InstrumentId> {
        self.events += 1;
        let (id, received) = match event {
            Event::Instruments(list) => {
                self.markets = list.iter().cloned().map(Market::new).collect();
                for m in &mut self.markets {
                    m.wire = self.trading.as_ref().map(|t| t.wire(&m.instrument.symbol));
                }
                return None;
            }
            Event::Connection(_, state) => {
                self.on_connection(state);
                return None;
            }
            Event::Trade(t) => {
                if self.delays.len() == DELAYS {
                    self.delays.pop_front();
                }
                self.delays
                    .push_back(t.meta.ts_received_ns - t.meta.ts_exchange_ns);
                (t.meta.instrument, t.meta.ts_received_ns)
            }
            Event::BookSnapshot(s) => (s.meta.instrument, s.meta.ts_received_ns),
            Event::BookDelta(d) => (d.meta.instrument, d.meta.ts_received_ns),
            Event::Bar(b) => (b.meta.instrument, b.meta.ts_received_ns),
            Event::History(id, ..) | Event::Backfill(id, _) => (*id, self.now()),
            Event::Gap(g) => {
                self.on_loss(g);
                (g.instrument, self.now())
            }
        };
        self.last_message_ns = received;
        self.oldest_unseen_ns.get_or_insert(received);
        self.count(received / SECOND);
        match self.market(id)?.on_event(event) {
            Ok(()) => None,
            Err(NeedsBook) => Some(id),
        }
    }

    fn count(&mut self, second: i64) {
        match self.rate.back_mut() {
            Some((s, n)) if *s >= second => *n += 1,
            _ => self.rate.push_back((second, 1)),
        }
        while self.rate.len() > RATE_SECONDS + 1 {
            self.rate.pop_front();
        }
    }

    fn on_connection(&mut self, state: &ConnectionState) {
        if self.connection != *state {
            self.since_ns = self.now();
        }
        if matches!(state, ConnectionState::Interrupted { .. }) {
            self.interruptions += 1;
            self.markets.iter_mut().for_each(Market::interrupt);
            self.connection = state.clone();
        } else if *state == ConnectionState::Live || self.interruptions == 0 {
            // Pendant une nouvelle tentative, la cause de la coupure reste affichée.
            self.connection = state.clone();
        }
        if *state == ConnectionState::Live {
            self.last_message_ns = self.now();
        }
    }

    fn on_loss(&mut self, g: &orvane_core::Gap) {
        let stream = match g.stream {
            Stream::Trades => {
                self.lost_trades += g.missing;
                "trades"
            }
            Stream::Book => {
                self.lost_book_updates += g.missing;
                "book"
            }
        };
        let symbol = self
            .market(g.instrument)
            .map_or_else(String::new, |m| m.instrument.symbol.clone());
        if self.losses.len() == LOSSES {
            self.losses.pop_front();
        }
        self.losses.push_back(Loss {
            at_ms: frame::ms(self.now()),
            symbol,
            stream,
            missing: g.missing as f64,
        });
    }

    /// Ajoute une vue. `oldest` garde la réception du plus ancien événement jamais montré.
    fn show(&mut self, out: &mut Vec<f64>, view: &View, oldest: &mut Option<i64>) {
        if let Some(unseen) = self.oldest_unseen_ns.take() {
            *oldest = Some(oldest.map_or(unseen, |o| o.min(unseen)));
        }
        let live = self.is_live();
        let market = self
            .markets
            .iter()
            .find(|m| m.instrument.symbol == view.symbol());
        frame::encode(out, market, live, self.clock.is_some(), view);
    }

    fn is_live(&self) -> bool {
        let silent = self.now() - self.last_message_ns > self.silence;
        self.connection == ConnectionState::Live && !silent
    }

    fn connection(&self) -> (&'static str, Option<String>) {
        match &self.connection {
            ConnectionState::Connecting => ("connecting", None),
            ConnectionState::Live => ("live", None),
            ConnectionState::Interrupted { reason } => ("interrupted", Some(reason.clone())),
        }
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

pub struct Engine {
    state: Arc<Mutex<State>>,
    events: Receiver<Event>,
    writer_orders: crossbeam_channel::Sender<Order>,
    recording: Arc<Mutex<RecordingStatus>>,
    stop: Arc<AtomicBool>,
    threads: Mutex<Vec<JoinHandle<()>>>,
    options: Deribit,
    official: Official,
    quotes: Arc<Quotes>,
    liquidations: Liquidations,
    extras: Arc<Extras>,
    alerts: Alerts,
    trading: Trading,
    replay: Replay,
    /// Options notées pour le replay.
    notes: Log,
}

impl Engine {
    /// Ouvre la source et commence à enregistrer dans `root`.
    pub fn start(root: PathBuf, config: Recording) -> std::io::Result<Self> {
        let (tx, events) = bounded(QUEUE);
        let (resync, wanted) = mpsc::unbounded_channel();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()?;
        // Ce fil s'arrête seul quand le moteur ne lit plus.
        std::thread::Builder::new()
            .name("binance".into())
            .spawn(move || match orvane_connectors::client() {
                Ok(http) => runtime.block_on(binance::run(http, &SYMBOLS, tx, wanted)),
                Err(e) => {
                    let reason = e.to_string();
                    let state = ConnectionState::Interrupted { reason };
                    let _ = tx.send(Event::Connection(Source::BinanceSpot, state));
                }
            })?;
        let liquidations = Liquidations::open(&root.with_file_name("liquidations"));
        aside("liquidations", liquidations.clone().run())?;
        let alerts = Alerts::open(&root.with_file_name("alertes"));
        let engine = Self::fed(events, resync, root, config, true)?;
        let engine = Self {
            extras: Arc::new(Extras::new(engine.trading.clone())),
            liquidations,
            alerts,
            ..engine
        };
        aside("alertes", engine.alerts.clone().run(engine.sources()))?;
        let (markets, official) = (engine.markets(), engine.official.clone());
        aside("compte", engine.trading.clone().run(markets, official))?;
        let (source, recording) = (engine.options.clone(), Arc::clone(&engine.recording));
        aside("options", engine.notes.clone().run(source, recording))?;
        Ok(engine)
    }

    /// Même moteur, alimenté par n'importe quelle suite d'événements.
    pub fn run(
        events: Receiver<Event>,
        resync: mpsc::UnboundedSender<InstrumentId>,
        root: PathBuf,
        config: Recording,
    ) -> std::io::Result<Self> {
        Self::fed(events, resync, root, config, false)
    }
    fn fed(
        events: Receiver<Event>,
        resync: mpsc::UnboundedSender<InstrumentId>,
        root: PathBuf,
        config: Recording,
        online: bool,
    ) -> std::io::Result<Self> {
        let replayed = Trading::open_replayed(root.with_file_name("compte-replay"));
        let replay = Replay::new(root.clone(), replayed, online)?;
        let trading = Trading::open(root.with_file_name("compte"));
        let state = Arc::new(Mutex::new(State {
            trading: Some(trading.clone()),
            ..State::new(SILENCE)
        }));
        let stop = Arc::new(AtomicBool::new(false));
        // À côté du marché enregistré, dont la taille est limitée.
        let official = Official::new(root.with_file_name("officiel"));
        let notes = Log::new(root.with_file_name("options"));
        let Writer {
            orders,
            status: recording,
            thread: writer,
        } = recording::spawn(root.clone(), config)?;
        let calculation = {
            let (state, stop) = (Arc::clone(&state), Arc::clone(&stop));
            let root = root.clone();
            let (events, orders) = (events.clone(), orders.clone());
            std::thread::Builder::new()
                .name("calcul".into())
                .spawn(move || work(&state, &events, &orders, &resync, &stop, &root))?
        };
        Ok(Self {
            state,
            events,
            writer_orders: orders,
            recording,
            stop,
            threads: Mutex::new(vec![calculation, writer]),
            options: Deribit::default(),
            official,
            quotes: Arc::default(),
            liquidations: Liquidations::default(),
            extras: Arc::default(),
            alerts: Alerts::default(),
            trading,
            replay,
            notes,
        })
    }

    pub fn configure(&self, config: Recording) {
        let _ = self.writer_orders.send(Order::Configure(config));
    }

    /// Options du moment, demandées à leur source seulement quand un écran les veut, ou celles de
    /// l'instant rejoué.
    pub async fn options(&self, query: Query, replayed: bool) -> Answer {
        if replayed {
            let at = self.replay.moment();
            return self.notes.answer(&self.options, query, at).await;
        }
        self.options.ask(query).await
    }

    /// Statistique officielle ; `known` : heure de la réponse déjà affichée.
    pub async fn statistics(&self, query: StatisticsQuery, known: f64) -> Page {
        self.official.ask(query, known).await
    }

    /// Adresse de contact à donner à la SEC, et à elle seule.
    pub fn sign(&self, contact: &str) {
        self.official.sign(contact);
    }

    /// Ajoute un fichier que l'utilisateur a téléchargé lui-même, là où la source interdit qu'un
    /// programme le demande. Renvoie le jour qu'il décrit.
    pub async fn give(&self, text: String) -> Result<i32, String> {
        self.official.give(text).await
    }

    /// Cours d'une plateforme changés depuis `after` ; 0 : tous. La lecture commence à la
    /// première demande et s'arrête quand plus aucun écran n'en veut.
    pub async fn quotes(&self, venue: Venue, after: u64) -> Board {
        self.quotes.ask(venue, after)
    }

    /// Liquidations notées après `rank` ; 0 : toutes celles des derniers jours.
    pub async fn liquidations(&self, rank: u64) -> Liquidated {
        self.liquidations.ask(rank)
    }

    fn sources(&self) -> Sources {
        Sources {
            state: Arc::clone(&self.state),
            extras: Arc::clone(&self.extras),
            quotes: Arc::clone(&self.quotes),
            liquidations: self.liquidations.clone(),
            official: self.official.clone(),
        }
    }

    fn markets(&self) -> Markets {
        Markets {
            state: Arc::clone(&self.state),
            extras: Some(Arc::clone(&self.extras)),
        }
    }
    /// Compte simulé en direct ou celui du replay, avec les seules lignes plus récentes que
    /// `after`.
    pub fn account(&self, after: u64, replayed: bool) -> Account {
        let of = if replayed {
            &self.replay.trading
        } else {
            &self.trading
        };
        of.account(after)
    }
    /// Coût d'un ordre immédiat sur chaque marché, pour chaque montant en dollars.
    pub fn costs(&self, symbols: &[String], amounts: &[f64]) -> Vec<Costs> {
        if symbols.iter().any(|s| s.starts_with(PREFIX)) {
            let markets = self.replay.markets();
            return markets.map_or_else(Vec::new, |(m, _)| m.costs(symbols, amounts));
        }
        self.markets().costs(symbols, amounts)
    }
    /// Demande faite à l'un des comptes simulés ; rend les numéros des ordres créés.
    pub fn trade(&self, action: Action, replayed: bool) -> Result<Vec<u64>, Refusal> {
        if replayed {
            let (markets, now) = self.replay.markets().ok_or(Refusal::Market)?;
            return self.replay.trading.act(&markets, action, now);
        }
        self.trading.act(&self.markets(), action, now_ns())
    }

    /// Enregistrements que l'on peut rejouer.
    pub fn sessions(&self) -> Vec<Session> {
        self.replay.sessions()
    }
    /// Fait une demande au replay, s'il y en a une, et dit où il en est.
    pub fn replay(&self, wanted: Option<Control>) -> Playing {
        if let Some(control) = wanted {
            self.replay.control(control);
        }
        self.replay.status()
    }
    /// Voir [`Replay::minutes`].
    pub fn replayed_minutes(&self, symbol: &str, all: bool) -> Vec<[f64; 6]> {
        self.replay.minutes(symbol, all)
    }

    /// Alertes, et déclenchements nouveaux ou complétés depuis `after` ; 0 : tous.
    pub fn alerts(&self, after: u64) -> Watched {
        self.alerts.ask(after)
    }
    /// Même réponse, mais seulement au prochain déclenchement ou après 25 secondes.
    pub async fn next_alerts(&self, after: u64) -> Watched {
        self.alerts.next(after).await
    }
    /// Enregistre une alerte et rend son numéro.
    pub fn save_alert(&self, alert: Alert) -> Result<u32, Failure> {
        self.alerts.save(alert)
    }
    pub fn delete_alert(&self, id: u32) -> Result<(), Failure> {
        self.alerts.delete(id)
    }
    /// Ce que l'alerte aurait fait sur les barres passées.
    pub async fn test_alert(&self, alert: Alert) -> Result<Tested, Failure> {
        alert.check()?;
        Ok(self.sources().test(&alert).await)
    }

    /// Voir [`frame`] pour le format. Une paire inconnue est ouverte à cette occasion.
    pub fn frame(&self, views: &[View]) -> Vec<u8> {
        let shown = self.replay.shown();
        let clock = shown.state.as_ref().map_or(0, |s| lock(s).now());
        let mut out = vec![frame::ms(clock), 0.0, shown.rank as f64];
        let mut oldest = None;
        for view in views {
            let symbol = view.symbol();
            if symbol.starts_with(PREFIX) {
                match &shown.state {
                    // Le délai d'affichage ne se mesure que sur le direct.
                    Some(s) => lock(s).show(&mut out, view, &mut None),
                    None => frame::encode(&mut out, None, false, true, view),
                }
                continue;
            }
            let is_main = SYMBOLS.contains(&symbol) || {
                let main = lock(&self.state);
                main.markets.iter().any(|m| m.instrument.symbol == symbol)
            };
            if is_main {
                lock(&self.state).show(&mut out, view, &mut oldest);
            } else if let Some(extra) = self.extras.get(symbol) {
                lock(&extra).show(&mut out, view, &mut oldest);
            } else {
                frame::encode(&mut out, None, false, false, view);
            }
        }
        out[1] = oldest.map_or(0.0, frame::ms);
        out.iter().flat_map(|n| n.to_le_bytes()).collect()
    }

    pub fn status(&self) -> Status {
        let recording = lock(&self.recording).clone();
        let s = lock(&self.state);
        let mut delays: Vec<_> = s.delays.iter().copied().collect();
        delays.sort_unstable();
        let percentile = |p: usize| {
            let rank = (delays.len() * p).div_ceil(100).max(1);
            delays.get(rank - 1).map(|d| frame::ms(*d))
        };
        let (connection, reason) = s.connection();
        let mut markets: Vec<_> = s.markets.iter().map(|m| market_status(m, true)).collect();
        let mut opened = Vec::new();
        if let Some(s) = self.replay.shown().state {
            markets.extend(lock(&s).markets.iter().map(|m| market_status(m, false)));
        }
        self.extras.each(|symbol, s| {
            markets.extend(s.markets.iter().map(|m| market_status(m, false)));
            let (connection, reason) = s.connection();
            opened.push(Opened {
                symbol: symbol.to_owned(),
                connection,
                reason,
            });
        });
        // Seules les secondes entières écoulées comptent.
        let now = now_ns() / SECOND;
        let window = now - RATE_SECONDS as i64;
        let recent = s.rate.iter().filter(|(t, _)| (window..now).contains(t));
        Status {
            source: Source::BinanceSpot.code(),
            connection,
            reason,
            since_ms: frame::ms(s.since_ns),
            last_message_ms: frame::ms(s.last_message_ns),
            messages_per_second: recent.map(|r| r.1).sum::<u64>() as f64 / RATE_SECONDS as f64,
            delay_p50_ms: percentile(50),
            delay_p95_ms: percentile(95),
            events: s.events as f64,
            interruptions: s.interruptions,
            lost_trades: s.lost_trades as f64,
            lost_book_updates: s.lost_book_updates as f64,
            losses: s.losses.iter().rev().cloned().collect(),
            markets,
            opened,
            queue: self.events.len(),
            queue_max: s.queue_max,
            queue_capacity: QUEUE,
            recorder_queue: self.writer_orders.len(),
            recording,
            memory_bytes: memory_stats::memory_stats().map(|m| m.physical_mem),
        }
    }

    /// Termine les calculs et écrit sur le disque ce qui est encore en mémoire.
    pub fn stop(&self) {
        self.extras.stop();
        self.stop.store(true, Ordering::Relaxed);
        let threads = std::mem::take(&mut *lock(&self.threads));
        for t in threads {
            let _ = t.join();
        }
        if let Err(e) = self.trading.save() {
            eprintln!("Compte simulé non enregistré : {e}");
        }
    }
}

/// Travail qui dure autant qu'Orvane, dans son propre fil : noter les liquidations, dont la
/// source ne donne pas le passé, et surveiller les alertes.
fn aside(name: &str, task: impl Future<Output = ()> + Send + 'static) -> std::io::Result<()> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    std::thread::Builder::new()
        .name(name.into())
        .spawn(move || runtime.block_on(task))?;
    Ok(())
}

fn market_status(m: &Market, recorded: bool) -> MarketStatus {
    let Instrument {
        symbol,
        price,
        qty,
        coarse,
        ..
    } = &m.instrument;
    MarketStatus {
        symbol: symbol.clone(),
        price_step: price.to_f64(1),
        price_decimals: price.decimals(),
        qty_step: qty.to_f64(1),
        qty_decimals: qty.decimals(),
        book_synced: m.book.is_some(),
        book_sequence: m.book.as_ref().map_or(0.0, |b| b.sequence() as f64),
        book_levels: m
            .book
            .as_ref()
            .map_or(0, |b| b.bids().count() + b.asks().count()),
        coarse: *coarse,
        recorded,
    }
}

/// Relit l'enregistrement local sans retenir le direct, un instrument après l'autre.
fn read_past(state: &Arc<Mutex<State>>, root: &Path, instruments: Vec<Instrument>) {
    let (state, root, until) = (Arc::clone(state), root.to_owned(), now_ns());
    for m in &mut lock(&state).markets {
        m.reading = true;
    }
    // Sans ce fil, la heatmap commence seulement à l'ouverture d'Orvane.
    let _ = std::thread::Builder::new()
        .name("relecture".into())
        .spawn(move || past::fill(&state, &root, instruments, until, None));
}

fn work(
    state: &Arc<Mutex<State>>,
    events: &Receiver<Event>,
    orders: &crossbeam_channel::Sender<Order>,
    resync: &mpsc::UnboundedSender<InstrumentId>,
    stop: &AtomicBool,
    root: &Path,
) {
    let mut batch = Vec::with_capacity(BATCH);
    let mut marked = now_ns();
    loop {
        match events.recv_timeout(Duration::from_millis(50)) {
            Ok(e) => batch.push(e),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) if stop.load(Ordering::Relaxed) => break,
            Err(RecvTimeoutError::Disconnected) => std::thread::sleep(Duration::from_millis(50)),
        }
        batch.extend(events.try_iter().take(BATCH - 1));
        let is_time = now_ns() - marked >= MARK;
        let marks = {
            let mut s = lock(state);
            s.queue_max = s.queue_max.max(events.len() + batch.len());
            for e in &batch {
                if let Some(id) = s.on_event(e) {
                    let _ = resync.send(id);
                }
            }
            let markets = s.markets.iter().filter(|_| is_time);
            markets.filter_map(Market::mark).collect::<Vec<_>>()
        };
        let empty = batch.is_empty();
        for e in batch.drain(..) {
            let order = match e {
                Event::Instruments(list) => {
                    read_past(state, root, list.clone());
                    Order::Start(list)
                }
                other => Order::Record(other),
            };
            // La file pleine fait attendre : rien n'est jeté.
            if orders.send(order).is_err() {
                return;
            }
        }
        if is_time {
            marked = now_ns();
            for book in marks {
                let _ = orders.send(Order::Mark(book));
            }
        }
        if stop.load(Ordering::Relaxed) && (empty || events.is_empty()) {
            break;
        }
    }
    let _ = orders.send(Order::Stop);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frame::Span;
    use orvane_core::{
        Aggressor, Bar, BookDelta, BookSnapshot, Gap, Interval, Level, Meta, Price, Qty, Quality,
        Scale, Trade,
    };

    const ID: InstrumentId = InstrumentId(0);

    impl State {
        fn frame(&mut self, views: &[View]) -> Vec<f64> {
            let mut out = vec![0.0, 0.0];
            let mut oldest = None;
            for view in views {
                self.show(&mut out, view, &mut oldest);
            }
            out[1] = oldest.map_or(0.0, frame::ms);
            out
        }
    }

    fn meta(sequence: u64, ts: i64) -> Meta {
        Meta {
            instrument: ID,
            source: Source::BinanceSpot,
            ts_exchange_ns: ts,
            ts_received_ns: ts + 1_000_000,
            sequence,
            quality: Quality::Live,
        }
    }
    fn instruments() -> Event {
        Event::Instruments(vec![Instrument {
            id: ID,
            source: Source::BinanceSpot,
            symbol: "BTCUSDT".into(),
            price: Scale::from_step("0.01").unwrap(),
            qty: Scale::from_step("0.001").unwrap(),
            coarse: 1,
        }])
    }
    fn live() -> Event {
        Event::Connection(Source::BinanceSpot, ConnectionState::Live)
    }
    fn levels(l: &[(i64, i64)]) -> Vec<Level> {
        l.iter()
            .map(|&(p, q)| Level {
                price: Price(p),
                qty: Qty(q),
            })
            .collect()
    }
    fn snapshot(sequence: u64, bids: &[(i64, i64)], asks: &[(i64, i64)]) -> Event {
        Event::BookSnapshot(BookSnapshot {
            meta: meta(sequence, 1_000_000),
            bids: levels(bids),
            asks: levels(asks),
        })
    }
    fn trade(id: u64, ts: i64, price: i64, qty: i64, aggressor: Aggressor) -> Event {
        Event::Trade(Trade {
            meta: meta(id, ts),
            price: Price(price),
            qty: Qty(qty),
            aggressor,
        })
    }
    fn dom(rows: usize, group: i64, top: Option<f64>) -> View {
        View::Dom {
            symbol: "BTCUSDT".into(),
            rows,
            group,
            top,
        }
    }
    fn state(events: &[Event]) -> State {
        let mut s = State::new(SILENCE);
        for e in events {
            assert_eq!(s.on_event(e), None);
            s.last_message_ns = now_ns();
        }
        s
    }
    /// Contenu de la seule vue demandée : qualité puis nombres propres à la vue.
    fn view(s: &mut State, v: View) -> (f64, Vec<f64>) {
        let f = s.frame(&[v]);
        assert_eq!(f[2] as usize, f.len() - 2);
        (f[3], f[5..].to_vec())
    }

    #[test]
    fn ladder_checked_by_hand() {
        let mut s = state(&[
            instruments(),
            live(),
            snapshot(
                1,
                &[(1009, 5), (1005, 1), (999, 2), (980, 9)],
                &[(1011, 7), (1020, 3), (1021, 4), (1040, 9)],
            ),
            trade(1, 5, 1011, 6, Aggressor::Buy),
            trade(2, 6, 1009, 2, Aggressor::Sell),
            trade(3, 7, 1009, 1, Aggressor::Sell),
        ]);
        let (quality, v) = view(&mut s, dom(5, 10, Some(1034.0)));
        assert_eq!(quality, 1.0);
        assert_eq!(v[..5], [1030.0, 10.0, 1009.0, 1011.0, 1009.0]);
        // Lignes 1030, 1020, 1010, 1000, 990.
        assert_eq!(v[6], 0.0, "les transactions d'avant ne sont pas connues");
        let rows: Vec<_> = v[7..].chunks(6).map(|r| r[..4].to_vec()).collect();
        assert_eq!(
            rows,
            [
                [0.0, 4.0, 0.0, 0.0],
                [0.0, 10.0, 6.0, 0.0],
                [0.0, 0.0, 0.0, 0.0],
                [6.0, 0.0, 0.0, 3.0],
                [2.0, 0.0, 0.0, 0.0],
            ]
        );
        // Au-delà de l'instantané, la quantité n'est pas nulle : elle est inconnue.
        let (_, v) = view(&mut s, dom(2, 10, Some(980.0)));
        assert_eq!(v[7], 9.0);
        assert!(v[13].is_nan());
    }

    #[test]
    fn an_interruption_is_visible_everywhere() {
        let mut s = state(&[
            instruments(),
            live(),
            snapshot(1, &[(10, 5)], &[(11, 7)]),
            trade(1, 5, 10, 6, Aggressor::Buy),
        ]);
        let reason = "test".to_owned();
        s.on_event(&Event::Connection(
            Source::BinanceSpot,
            ConnectionState::Interrupted { reason },
        ));
        let (quality, v) = view(&mut s, dom(3, 1, None));
        assert_eq!(quality, 5.0);
        assert!(v[7].is_nan(), "aucune ancienne quantité affichée");
        let after = View::Tape {
            symbol: "BTCUSDT".into(),
            after: 0.0,
        };
        assert_eq!(view(&mut s, after).0, 5.0);
        assert_eq!(s.interruptions, 1);
        // Une nouvelle tentative garde la cause affichée.
        s.on_event(&Event::Connection(
            Source::BinanceSpot,
            ConnectionState::Connecting,
        ));
        assert!(matches!(s.connection, ConnectionState::Interrupted { .. }));
    }

    #[test]
    fn an_unknown_market_has_no_data() {
        let mut s = State::new(SILENCE);
        assert_eq!(s.frame(&[dom(3, 1, None)])[2..], [3.0, 0.0, 0.0]);
    }

    #[test]
    fn losses_are_counted_and_the_book_waits() {
        let mut s = state(&[instruments(), live(), snapshot(1, &[(10, 5)], &[(11, 7)])]);
        let gap = |stream, missing| {
            Event::Gap(Gap {
                instrument: ID,
                stream,
                missing,
            })
        };
        s.on_event(&gap(Stream::Book, 4));
        s.on_event(&gap(Stream::Trades, 3));
        assert_eq!((s.lost_book_updates, s.lost_trades), (4, 3));
        assert_eq!(s.losses.len(), 2);
        assert_eq!(view(&mut s, dom(3, 1, None)).0, 5.0);
    }

    #[test]
    fn a_crossed_book_is_dropped_and_requested_again() {
        let mut s = state(&[instruments(), live(), snapshot(1, &[(10, 5)], &[(11, 7)])]);
        let crossed = Event::BookDelta(BookDelta {
            meta: meta(2, 9),
            first_sequence: 2,
            bids: levels(&[(12, 1)]),
            asks: vec![],
        });
        assert_eq!(s.on_event(&crossed), Some(ID));
        assert!(s.markets[0].book.is_none());
    }

    #[test]
    fn a_short_known_depth_asks_once_for_a_new_book() {
        let mut s = state(&[
            instruments(),
            live(),
            snapshot(1, &[(100, 5), (0, 1)], &[(101, 7), (120, 1), (200, 1)]),
        ]);
        let mut sold_out = |sequence, price| {
            s.on_event(&Event::BookDelta(BookDelta {
                meta: meta(sequence, 9),
                first_sequence: sequence,
                bids: vec![],
                asks: levels(&[(price, 0)]),
            }))
        };
        // Reste 80 ticks connus au-dessus de la meilleure vente, puis plus aucun.
        assert_eq!(sold_out(2, 101), None);
        assert_eq!(sold_out(3, 120), Some(ID));
        assert_eq!(sold_out(4, 121), None, "une seule demande");
        assert!(s.markets[0].book.is_some());
    }

    #[test]
    fn graph_and_tape_send_only_what_is_new() {
        let bar = Bar {
            meta: meta(1, 0),
            interval: Interval::M1,
            start_ns: 0,
            open: Price(10),
            high: Price(12),
            low: Price(9),
            close: Price(11),
            buy: Qty(3),
            sell: Qty(1),
            split: true,
            notional: 44,
            valued: true,
            trades: 1,
        };
        let mut s = state(&[
            instruments(),
            live(),
            Event::Bar(bar),
            trade(2, 1_000_000, 13, 2, Aggressor::Sell),
            trade(3, Interval::M1.nanos(), 14, 1, Aggressor::Buy),
        ]);
        let graph = |epoch, from| View::Graph {
            symbol: "BTCUSDT".into(),
            interval: "1m".into(),
            epoch,
            from,
            anchor: 0.0,
        };
        let (quality, all) = view(&mut s, graph(-1.0, 0.0));
        assert_eq!(quality, 1.0);
        let first = [0.0, 10.0, 13.0, 9.0, 13.0, 3.0, 3.0, 2.0];
        let second = [60_000.0, 14.0, 14.0, 14.0, 14.0, 1.0, 0.0, 1.0];
        // Deux nombres d'en-tête, puis dix par barre ; ici sans VWAP.
        assert_eq!(all[..2], [0.0, 1.0]);
        assert_eq!((&all[2..10], &all[12..20]), (&first[..], &second[..]));
        let (_, tail) = view(&mut s, graph(0.0, 60_000.0));
        assert_eq!(tail[..2], [0.0, 0.0]);
        assert_eq!((tail.len(), &tail[2..10]), (12, &second[..]));

        let tape = |after| View::Tape {
            symbol: "BTCUSDT".into(),
            after,
        };
        let (_, new) = view(&mut s, tape(2.0));
        assert_eq!(new, [3.0, 60_000.0, 14.0, 1.0, 1.0]);
        assert!(view(&mut s, tape(3.0)).1.is_empty());
    }

    /// Un contrat d'OKX : carnet limité aux meilleurs niveaux, barres sans numéro.
    fn contract() -> Event {
        let Event::Instruments(mut list) = instruments() else {
            unreachable!()
        };
        list[0].source = Source::OkxSwap;
        Event::Instruments(list)
    }

    #[test]
    fn a_short_book_follows_the_price() {
        let mut s = state(&[
            contract(),
            live(),
            snapshot(1, &[(100, 5), (90, 1)], &[(101, 7), (110, 1)]),
        ]);
        let book = |s: &mut State| {
            let (_, v) = view(s, dom(24, 1, Some(113.0)));
            // Première colonne : achats ; deuxième : ventes. `None` : prix hors du carnet connu.
            let row = |p: i64, side: usize| v[7 + (113 - p) as usize * 6 + side];
            [90, 95, 110, 112].map(|p| {
                let q = row(p, usize::from(p > 101));
                (!q.is_nan()).then_some(q)
            })
        };
        assert_eq!(book(&mut s), [Some(1.0), Some(0.0), Some(1.0), None]);
        // Le prix monte : la bourse oublie l'achat à 90 et donne une vente plus haute.
        let slid = Event::BookDelta(BookDelta {
            meta: meta(2, 9),
            first_sequence: 2,
            bids: levels(&[(90, 0), (95, 2)]),
            asks: levels(&[(112, 4)]),
        });
        assert_eq!(s.on_event(&slid), None, "rien à redemander");
        assert_eq!(book(&mut s), [None, Some(2.0), Some(1.0), Some(4.0)]);
    }

    #[test]
    fn an_unknown_split_and_an_estimated_vwap_are_said() {
        let bar = |start_ns: i64| {
            Bar {
                meta: meta(0, start_ns),
                interval: Interval::M1,
                start_ns,
                open: Price(10),
                high: Price(12),
                low: Price(9),
                close: Price(11),
                buy: Qty(0),
                sell: Qty(0),
                split: false,
                notional: 107,
                valued: false,
                trades: 0,
            }
            .unsplit(10)
        };
        let mut s = state(&[contract(), live(), Event::Bar(bar(0))]);
        let symbol = || "BTCUSDT".to_owned();
        let graph = View::Graph {
            symbol: symbol(),
            interval: "1m".into(),
            epoch: -1.0,
            from: 0.0,
            anchor: 1.0,
        };
        let (_, g) = view(&mut s, graph);
        // « Tout », plus deux : le VWAP vient du volume et du prix moyen de la barre.
        assert_eq!((g[1], g[7], g[10]), (3.0, 10.0, 10.7));
        assert!(g[8].is_nan() && g[9].is_nan(), "ni ventes, ni nombre");
        let cvd = View::Cvd {
            symbol: symbol(),
            interval: "1m".into(),
            epoch: -1.0,
            from: 0.0,
            anchor: 1.0,
        };
        let (_, c) = view(&mut s, cvd);
        assert!(c[7].is_nan() && c[8].is_nan(), "aucun delta inventé");
        // Toutes les transactions de la minute suivante sont connues : elle est partagée.
        let minute = Interval::M1.nanos();
        for e in [
            trade(1, minute - 1, 11, 1, Aggressor::Buy),
            trade(2, minute, 11, 6, Aggressor::Buy),
            trade(3, minute + 1, 10, 4, Aggressor::Sell),
            Event::Bar(bar(minute)),
        ] {
            s.on_event(&e);
        }
        let bars = s.markets[0].series[0].bars();
        assert_eq!((bars[1].buy.0, bars[1].sell.0), (6, 4));
        assert_eq!(
            (bars[1].notional, bars[1].split, bars[1].valued),
            (106, true, true)
        );
    }

    #[test]
    fn a_book_change_is_an_addition_or_a_withdrawal() {
        let s = &mut state(&[
            instruments(),
            live(),
            snapshot(1, &[(10, 5), (9, 5)], &[(11, 7), (12, 1)]),
            Event::BookDelta(BookDelta {
                meta: meta(2, 9),
                first_sequence: 2,
                bids: levels(&[(10, 8), (9, 1)]),
                asks: levels(&[(12, 0)]),
            }),
            trade(1, 9, 11, 1, Aggressor::Buy),
        ]);
        let (_, v) = view(s, dom(4, 1, Some(12.0)));
        let rows: Vec<_> = v[7..].chunks(6).map(|r| r[4..].to_vec()).collect();
        assert_eq!(rows, [[0.0, 1.0], [0.0, 0.0], [3.0, 0.0], [0.0, 4.0]]);
    }

    #[test]
    fn footprint_and_profile_as_sent() {
        let minute = Interval::M1.nanos();
        let mut s = state(&[
            instruments(),
            live(),
            trade(1, minute - 1, 100, 1, Aggressor::Buy),
            trade(2, minute, 100, 2, Aggressor::Sell),
            trade(3, minute + 5, 102, 9, Aggressor::Buy),
        ]);
        let flow = |revision| View::Flow {
            symbol: "BTCUSDT".into(),
            interval: "1m".into(),
            from: 0.0,
            to: 1e9,
            revision,
            group: 1,
            ratio: 3.0,
            minimum: 0.0,
            stack: 3,
            area: 70,
            orders: serde_json::from_str(r#"{"epoch":-1,"after":0,"minimum":0}"#).unwrap(),
        };
        let (_, v) = view(&mut s, flow(0.0));
        assert_eq!(v[2], 2.0, "deux barres");
        let revision = v[0];
        // Première barre : une cellule. La seconde commence après 16 + 4 nombres.
        assert_eq!((v[4], v[5]), (1.0, 0.0), "incomplète");
        let b = &v[23..];
        assert_eq!(
            b[..9],
            [60_000.0, 3.0, 1.0, 100.0, 102.0, 100.0, 102.0, -2.0, 7.0]
        );
        assert!(b[9].is_nan(), "pas de CVD sans barre de la bourse");
        // POC, bas, haut de la value area (9 sur 11 suffisent), premier prix.
        assert_eq!(b[12..16], [2.0, 2.0, 2.0, 100.0]);
        // 100 : 2 ventes contre 0 achat à 101. 102 : 9 achats contre 0 vente à 101.
        assert_eq!(
            b[16..28],
            [0.0, 2.0, 1.0, 10.0, 0.0, 0.0, 0.0, 0.0, 9.0, 0.0, 1.0, 5.0]
        );
        assert_eq!(b[28..], [0.0, 1.0, 0.0], "aucun ordre de 10 000");
        assert_eq!(view(&mut s, flow(revision)).1[2], 0.0, "rien de nouveau");
    }

    #[test]
    fn levels_and_pocs_checked_by_hand() {
        let day = Interval::D1.nanos();
        let bar = |interval, d: i64, low: i64, high: i64| Bar {
            meta: meta(d as u64, d * day),
            interval,
            start_ns: d * day,
            open: Price(low),
            high: Price(high),
            low: Price(low),
            close: Price(high),
            buy: Qty(4),
            sell: Qty(0),
            split: true,
            notional: 4 * low,
            valued: true,
            trades: 1,
        };
        // Le jour 4 est le lundi 5 janvier 1970 ; aujourd'hui est le jeudi, jour 14.
        let days = (4..=14).map(|d| bar(Interval::D1, d, 90 + d, 200 + d));
        let quarters = [(10, 100, 100), (11, 110, 110), (12, 100, 100)]
            .into_iter()
            .chain([(13, 120, 125), (14, 130, 130)])
            .map(|(d, low, high)| bar(Interval::M15, d, low, high));
        let mut s = state(&[
            instruments(),
            live(),
            Event::History(ID, Interval::D1, days.collect()),
            Event::History(ID, Interval::M15, quarters.collect()),
            trade(1, 13 * day - 1, 100, 1, Aggressor::Buy),
            trade(2, 13 * day + 1, 125, 6, Aggressor::Buy),
            trade(3, 14 * day + 1, 130, 2, Aggressor::Sell),
            trade(4, 14 * day + Interval::M15.nanos(), 131, 3, Aggressor::Sell),
        ]);
        let marks = View::Marks {
            symbol: "BTCUSDT".into(),
            interval: "15m".into(),
            area: 70,
        };
        let (_, v) = view(&mut s, marks);
        // Veille : barre du jour 13, puis profil exact de ses transactions.
        let want = [103.0, 213.0, 103.0, 213.0, 103.0, 125.5, 126.0, 125.0, 0.0];
        assert_eq!(v[..9], want);
        // Semaine du jour 4 au jour 10 ; VWAP (94 + … + 100) / 7. Pas de barres de 15 min.
        assert_eq!(v[9..14], [94.0, 210.0, 94.0, 210.0, 97.0]);
        assert!(v[14..18].iter().all(|x| x.is_nan()));
        // Jours 10 et 11 : revus depuis. Jour 12 : estimé. Jour 13 : exact.
        let ms = |d: i64| (d * day) as f64 / 1e6;
        assert_eq!(v[18..25], [2.0, ms(12), 100.5, 1.0, ms(13), 125.5, 0.0]);
        let quarter = 900_000.0;
        assert_eq!(v[25..], [2.0, ms(14), 130.5, ms(14) + quarter, 131.5]);

        // Une zone libre : le jour 13, exact, puis deux jours estimés.
        let zone = |from, to| View::Profile {
            symbol: "BTCUSDT".into(),
            span: Span::Day,
            rows: 100,
            area: 70,
            range: Some([ms(from), if to == 0 { 0.0 } else { ms(to) }]),
        };
        let (quality, v) = view(&mut s, zone(13, 14));
        assert_eq!((quality, v.len()), (1.0, 13 + 5));
        assert_eq!(v[13..16], [6.0, 0.0, 1.0]);
        let (quality, v) = view(&mut s, zone(13, 0));
        assert_eq!((quality, v[4] as i64, v.len()), (1.0, 0, 13 + 7 * 5));
        assert_eq!(view(&mut s, zone(11, 13)).0, 4.0, "estimé");
    }

    #[test]
    fn absorptions_alone_as_sent() {
        let mut s = state(&[instruments(), live(), trade(1, 1, 100, 4, Aggressor::Buy)]);
        let dots = |step| View::Dots {
            symbol: "BTCUSDT".into(),
            to: 1e9,
            dots: serde_json::from_str(&format!(
                r#"{{"step":{step},"group":1,"from":0,"strength":3}}"#
            ))
            .unwrap(),
        };
        assert_eq!(view(&mut s, dots(0)).1, [0.0, 1.0, 0.0, 0.0]);
        assert_eq!(view(&mut s, dots(1)).1[2], 1.0);
    }

    #[test]
    fn heat_as_sent() {
        let delta = |sequence, ts| {
            Event::BookDelta(BookDelta {
                meta: meta(sequence, ts),
                first_sequence: sequence,
                bids: vec![],
                asks: vec![],
            })
        };
        let second = 1_000_000_000;
        let mut s = state(&[
            instruments(),
            live(),
            snapshot(1, &[(1000, 5), (900, 1)], &[(1001, 7), (1100, 1)]),
            delta(2, 20 * second),
            delta(3, 21 * second + second / 2),
            trade(1, 20 * second, 1001, 4, Aggressor::Buy),
            trade(2, 21 * second, 1001, 1, Aggressor::Sell),
        ]);
        let heat = View::Heat {
            symbol: "BTCUSDT".into(),
            step: 1,
            group: 1,
            low: 999.0,
            rows: 4,
            from: 0.0,
            to: 1e9,
            dots: serde_json::from_str(r#"{"step":10,"group":1,"from":0,"strength":4}"#).unwrap(),
        };
        let (quality, v) = view(&mut s, heat);
        assert_eq!(
            (quality, v[0], v[1], v[2], v[3]),
            (1.0, 1.0, 1.0, 999.0, 4.0)
        );
        assert_eq!(v[8..11], [1000.0, 1001.0, 2.0]);
        let unpack = |v: &[f64]| -> Vec<f32> {
            v.iter()
                .map(|v| v.to_bits())
                .flat_map(|b| [f32::from_bits(b as u32), f32::from_bits((b >> 32) as u32)])
                .collect()
        };
        assert_eq!(v[11..15], [20_000.0, 1000.0, 1001.0, 1.0]);
        assert_eq!(unpack(&v[15..17]), [0.0, 5.0, 7.0, 0.0]);
        assert_eq!((v[17], v[20]), (21_000.0, 0.5), "colonne en cours");
        assert_eq!(unpack(&v[23..25]), [0.0, 5.0, 7.0, 0.0], "carnet du moment");
        // Une bulle et aucune absorption.
        let dots = [0.0, 1.0, 1.0, 20_000.0, 1001.5, 4.0, 1.0, 0.0];
        assert_eq!(v[25..], dots);
    }

    #[test]
    fn stopping_writes_what_is_in_memory() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = bounded(100);
        let (resync, _wanted) = mpsc::unbounded_channel();
        let config = Recording::default();
        let engine = Engine::run(rx, resync, dir.path().to_owned(), config).unwrap();
        tx.send(instruments()).unwrap();
        for n in 1..=50 {
            tx.send(trade(n, 5, 10, 1, Aggressor::Buy)).unwrap();
        }
        engine.stop();
        let Event::Instruments(list) = instruments() else {
            unreachable!()
        };
        let files = orvane_recorder::list(dir.path(), &list[0], "trades").unwrap();
        let trades = orvane_recorder::read_trades(&files[0], &list[0]).unwrap();
        assert_eq!(trades.len(), 50);
    }
}
