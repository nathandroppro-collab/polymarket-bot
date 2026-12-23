//! Compte simulé relié aux marchés ouverts : tenu à jour à chaque événement, gardé sur le
//! disque. Aucun ordre ne part vers une bourse.

use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use orvane_connectors::official::{Official, Place, Query};
use orvane_core::{Event, Interval, now_ns};
use orvane_execution::{Account, Action, Depth, Desk, Refusal, Settings, Span, Style};
use serde::{Deserialize, Serialize};
use tokio::time::{MissedTickBehavior, interval};

use crate::extra::Extras;
use crate::market::Market;
use crate::{SYMBOLS, State, lock};

const EVERY: Duration = Duration::from_millis(100);
/// Sans nouvelle ligne, le compte est quand même enregistré à ce rythme : au démarrage suivant,
/// il sait depuis quand il ne suivait plus les marchés.
const SAVE_NS: i64 = 10_000_000_000;
const CARRY_NS: i64 = 15_000_000_000;
const HOUR_NS: i64 = 3_600_000_000_000;
/// Marchés dont le coût se compare en une fois.
const MOST_COMPARED: usize = 6;
/// Jours dont le volume, heure par heure, sert de modèle à un VWAP.
const USUAL_DAYS: i64 = 20;

struct Inner {
    desk: Mutex<Desk>,
    /// Marchés que le compte suit. Presque toujours, aucun : rien d'autre n'est alors fait.
    watched: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// Un compte sans dossier ne s'enregistre pas.
    root: Option<PathBuf>,
}
#[derive(Clone)]
pub struct Trading(Arc<Inner>);

/// Lien d'un marché avec le compte.
#[derive(Clone)]
pub struct Wire {
    trading: Trading,
    symbol: String,
    is_on: Arc<AtomicBool>,
}
impl std::fmt::Debug for Wire {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("Wire").field(&self.symbol).finish()
    }
}
impl Wire {
    pub fn is_on(&self) -> bool {
        self.is_on.load(Ordering::Relaxed)
    }
    /// Avant l'événement : ce qui est arrivé entre-temps s'exécute contre le carnet d'avant.
    pub fn before(&self, now: i64, depth: Option<Depth>) {
        self.trading.desk().on_time(&self.symbol, now, depth);
    }
    pub fn after(&self, event: &Event, depth: Option<Depth>) {
        let mut desk = self.trading.desk();
        match (event, depth) {
            (Event::Trade(t), _) => desk.on_trade(&self.symbol, t, depth),
            (Event::BookDelta(d), Some(book)) => {
                desk.on_book(&self.symbol, book, d.meta.ts_received_ns);
            }
            (Event::BookSnapshot(s), Some(book)) => {
                desk.on_book(&self.symbol, book, s.meta.ts_received_ns);
            }
            _ => {}
        }
    }
    pub fn cut(&self) {
        self.trading.desk().cut(&self.symbol);
    }
}

impl Trading {
    pub fn new(desk: Desk, root: Option<PathBuf>) -> Self {
        Self(Arc::new(Inner {
            desk: Mutex::new(desk),
            watched: Mutex::default(),
            root,
        }))
    }
    /// Compte en direct : ce qui était en cours continue, une fois la coupure reconstituée.
    pub fn open(root: PathBuf) -> Self {
        let trading = Self::read(root);
        trading.desk().wake(now_ns());
        trading
    }
    /// Compte d'un replay : ce qui était en cours est fermé au dernier prix connu.
    pub fn open_replayed(root: PathBuf) -> Self {
        let trading = Self::read(root);
        {
            let mut desk = trading.desk();
            let last = desk.ledger.entries.back().map_or(0.0, |e| e.ms);
            desk.leave((last * 1e6) as i64);
        }
        trading
    }
    /// Relit le compte gardé dans `root`, ou en ouvre un neuf. Un fichier abîmé est mis de côté.
    fn read(root: PathBuf) -> Self {
        let file = root.join("compte.json");
        let desk = match std::fs::read(&file).map(|bytes| serde_json::from_slice::<Desk>(&bytes)) {
            Ok(Ok(desk)) => desk,
            Ok(Err(e)) => {
                eprintln!("Compte simulé illisible, mis de côté : {e}");
                let aside = root.join(format!("compte-illisible-{}.json", now_ns()));
                let _ = std::fs::rename(&file, aside);
                Desk::new(Settings::default(), now_ns())
            }
            Err(_) => Desk::new(Settings::default(), now_ns()),
        };
        Self::new(desk, Some(root))
    }

    fn desk(&self) -> std::sync::MutexGuard<'_, Desk> {
        lock(&self.0.desk)
    }
    pub fn wire(&self, symbol: &str) -> Wire {
        let mut watched = lock(&self.0.watched);
        let is_on = Arc::clone(watched.entry(symbol.to_owned()).or_default());
        Wire {
            trading: self.clone(),
            symbol: symbol.to_owned(),
            is_on,
        }
    }
    fn watch(&self, busy: &[String]) {
        for (symbol, is_on) in lock(&self.0.watched).iter() {
            is_on.store(busy.contains(symbol), Ordering::Relaxed);
        }
    }

    /// Tout le compte, avec les seules lignes plus récentes que `after`.
    pub fn account(&self, after: u64) -> Account {
        self.desk().view(after)
    }

    /// Rang de la dernière ligne du compte.
    pub fn rank(&self) -> u64 {
        self.desk().ledger.rank
    }
    pub fn is_busy(&self) -> bool {
        !self.desk().busy().is_empty()
    }
    /// Le temps saute : ce qui est en cours est fermé au dernier prix connu.
    pub fn leave(&self, now: i64) {
        self.desk().leave(now);
        self.watch(&[]);
    }
    /// Le compte commence à une autre date.
    pub fn arrive(&self, now: i64) {
        self.desk().arrive(now);
    }

    /// Exécute une demande contre les marchés de `markets`.
    pub fn act(&self, markets: &Markets, action: Action, now: i64) -> Result<Vec<u64>, Refusal> {
        let wanted: HashSet<String> = action.symbols().into_iter().map(str::to_owned).collect();
        for symbol in &wanted {
            let meet = |m: &Market| self.desk().meet(&m.instrument, m.depth(), m.tape.back());
            markets.look(symbol, meet).ok_or(Refusal::Market)?;
        }
        let done = match action {
            Action::StartAlgo { algo } if algo.style == Style::Vwap => {
                let end = now + (algo.minutes.clamp(0.0, 1440.0) * 6e10) as i64;
                let weights = markets.look(&algo.symbol, |m| usual(m, now, end, algo.slices));
                self.desk().start(&algo, &weights.unwrap_or_default(), now)
            }
            action => self.desk().act(action, now),
        };
        let busy = self.desk().busy();
        self.watch(&busy);
        done
    }

    /// Fait vivre les ordres entre deux événements, et reconstitue ce qu'une coupure a caché.
    pub fn step(&self, markets: &Markets, now: i64) {
        let busy = self.desk().busy();
        self.watch(&busy);
        for symbol in &busy {
            let seen = markets.look(symbol, |m| {
                let mut desk = self.desk();
                let cut = desk.places.get(symbol).and_then(|p| p.cut_ns);
                match cut {
                    None => desk.on_time(symbol, now, m.depth()),
                    Some(cut) => {
                        if let Some(bars) = unseen(m, cut) {
                            desk.reconcile(symbol, &bars, now);
                        }
                    }
                }
            });
            // Sans marché, seules les annulations peuvent encore se faire.
            if seen.is_none() {
                self.desk().on_time(symbol, now, None);
            }
        }
    }

    /// Écrit le compte, et les lignes neuves du journal d'audit.
    pub fn save(&self) -> std::io::Result<()> {
        let Some(root) = &self.0.root else {
            return Ok(());
        };
        let (text, lines) = {
            let mut desk = self.desk();
            let lines = std::mem::take(&mut desk.ledger.unwritten);
            (serde_json::to_vec(&*desk)?, lines)
        };
        std::fs::create_dir_all(root)?;
        if !lines.is_empty() {
            let mut log = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(root.join("journal.jsonl"))?;
            let mut out = Vec::new();
            for l in &lines {
                serde_json::to_writer(&mut out, l)?;
                out.push(b'\n');
            }
            log.write_all(&out)?;
        }
        let half = root.join("compte.partiel");
        std::fs::write(&half, text)?;
        std::fs::rename(half, root.join("compte.json"))
    }

    /// Veille sans fin sur le compte en direct.
    pub async fn run(self, markets: Markets, official: Official) {
        let mut clock = interval(EVERY);
        clock.set_missed_tick_behavior(MissedTickBehavior::Delay);
        let (mut saved, mut paid) = ((0, 0), 0);
        let mut rates = Rates::new(official);
        loop {
            clock.tick().await;
            let now = now_ns();
            self.step(&markets, now);
            if now - paid >= CARRY_NS {
                paid = now;
                self.pay(&mut rates, now).await;
            }
            let rank = self.desk().ledger.rank;
            let is_followed = !self.desk().busy().is_empty();
            if rank != saved.0 || (is_followed && now - saved.1 >= SAVE_NS) {
                match self.save() {
                    Ok(()) => saved = (rank, now),
                    Err(e) => eprintln!("Compte simulé non enregistré : {e}"),
                }
            }
        }
    }

    /// Financement des contrats, intérêts des ventes à découvert au comptant.
    async fn pay(&self, rates: &mut Rates, now: i64) {
        let held: Vec<(String, bool)> = {
            let desk = self.desk();
            let open = desk.places.values().filter(|p| p.position.qty != 0);
            open.map(|p| (p.symbol.clone(), p.position.qty > 0))
                .collect()
        };
        for (symbol, long) in held {
            let place = if symbol.ends_with("-SWAP") {
                Some(Place::Okx)
            } else {
                symbol.contains(':').then_some(Place::Hyperliquid)
            };
            let mut desk_rate = None;
            let code = if let Some(place) = place {
                desk_rate = rates.next(place, &symbol).await;
                "funding"
            } else {
                "interest"
            };
            let mut desk = self.desk();
            if place.is_none() && !long {
                let hour = (now.div_euclid(HOUR_NS) + 1) * HOUR_NS;
                desk_rate = Some((hour, -desk.ledger.settings.borrow / 100.0 / 8760.0));
            }
            desk.carry(&symbol, code, desk_rate, now);
        }
    }
}

/// Heure du prochain paiement de chaque contrat, et taux en part du montant.
type Payments = HashMap<String, (i64, f64)>;
/// Financements lus avec les statistiques des dérivés, et l'heure de cette lecture.
struct Rates {
    official: Official,
    known: HashMap<Place, (f64, Payments)>,
}
impl Rates {
    fn new(official: Official) -> Self {
        Self {
            official,
            known: HashMap::new(),
        }
    }
    async fn next(&mut self, venue: Place, symbol: &str) -> Option<(i64, f64)> {
        #[derive(Deserialize)]
        struct Page {
            derivatives: Vec<Row>,
        }
        #[derive(Deserialize)]
        struct Row {
            symbol: String,
            funding: Option<f64>,
            next: Option<f64>,
        }
        let known = self.known.entry(venue).or_default();
        let page = self
            .official
            .ask(Query::Derivatives { venue }, known.0)
            .await;
        if let Some(data) = page.data
            && let Ok(p) = serde_json::from_str::<Page>(data.get())
        {
            let row = |r: Row| Some((r.symbol, ((r.next? * 1e6) as i64, r.funding?)));
            let rows = p.derivatives.into_iter().filter_map(row).collect();
            *known = (page.received_ms, rows);
        }
        known.1.get(symbol).copied()
    }
}

/// Ce que coûterait un ordre immédiat sur un marché, selon son montant.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Costs {
    symbol: String,
    bid: f64,
    ask: f64,
    /// Prix moyen contre le milieu du carnet, en points de base, pour chaque montant ; `None` :
    /// la partie connue du carnet ne suffit pas.
    buy: Vec<Option<f64>>,
    sell: Vec<Option<f64>>,
}
impl Markets {
    /// Marchés pas encore reçus : absents de la réponse.
    pub fn costs(&self, symbols: &[String], amounts: &[f64]) -> Vec<Costs> {
        let one = |symbol: &String| {
            let read = |m: &Market| {
                let book = m.book.as_ref()?;
                let (bid, ask) = (book.best_bid()?.price.0, book.best_ask()?.price.0);
                let middle = (bid + ask) as f64 / 2.0;
                let unit = m.instrument.price.to_f64(1) * m.instrument.qty.to_f64(1);
                let part = |buys: bool| {
                    let cost = |amount: &f64| {
                        let average = book.average(buys, amount / unit)?;
                        let way = if buys { 1.0 } else { -1.0 };
                        Some((average / middle - 1.0) * way * 10_000.0)
                    };
                    amounts.iter().map(cost).collect()
                };
                Some(Costs {
                    symbol: symbol.clone(),
                    bid: m.instrument.price.to_f64(bid),
                    ask: m.instrument.price.to_f64(ask),
                    buy: part(true),
                    sell: part(false),
                })
            };
            self.look(symbol, read).flatten()
        };
        symbols.iter().take(MOST_COMPARED).filter_map(one).collect()
    }
}

/// Accès aux marchés ouverts, en direct ou en replay.
#[derive(Clone)]
pub struct Markets {
    pub(crate) state: Arc<Mutex<State>>,
    /// Ouverts à la demande ; un replay n'en a pas.
    pub(crate) extras: Option<Arc<Extras>>,
}
impl Markets {
    /// Lit un marché suivi en ce moment, ouvert au besoin. `None` : pas encore reçu, ou coupé.
    fn look<T>(&self, symbol: &str, f: impl FnOnce(&Market) -> T) -> Option<T> {
        let read = |s: &State| {
            let market = s.markets.iter().find(|m| m.instrument.symbol == symbol)?;
            (s.is_live() && market.book.is_some()).then(|| f(market))
        };
        let Some(extras) = self.extras.as_ref().filter(|_| !SYMBOLS.contains(&symbol)) else {
            return read(&lock(&self.state));
        };
        let extra = extras.get(symbol)?;
        let state = lock(&extra);
        read(&state)
    }
}

/// Barres depuis `cut`, les plus fines qui remontent assez loin. `None` : il en manque encore.
fn unseen(m: &Market, cut: i64) -> Option<Vec<Span>> {
    let mut longest = None;
    for i in Interval::ALL {
        let bars = m.series(i).filter(|s| s.is_whole())?.bars();
        let Some(first) = bars.front() else { continue };
        longest = Some(bars);
        if first.start_ns <= cut {
            break;
        }
    }
    let span = |b: &orvane_core::Bar| Span {
        start_ns: b.start_ns,
        end_ns: b.start_ns + b.interval.nanos(),
        open: b.open.0,
        high: b.high.0,
        low: b.low.0,
    };
    let bars = longest?.iter().map(span);
    Some(bars.filter(|b| b.end_ns > cut).collect())
}

/// Volume habituel de chaque tranche : celui de son heure, en moyenne sur les derniers jours.
fn usual(m: &Market, start: i64, end: i64, slices: u32) -> Vec<f64> {
    const DAY: i64 = 24 * HOUR_NS;
    let Some(hours) = m.series(Interval::H1) else {
        return Vec::new();
    };
    let mut sums = [(0.0f64, 0u32); 24];
    for b in hours.bars().iter().rev().skip(1) {
        if start - b.start_ns > USUAL_DAYS * DAY {
            break;
        }
        let s = &mut sums[(b.start_ns.rem_euclid(DAY) / HOUR_NS) as usize];
        *s = (s.0 + b.volume() as f64, s.1 + 1);
    }
    let step = (end - start) / i64::from(slices.max(1));
    (0..i64::from(slices.min(500)))
        .map(|k| {
            let middle = start + k * step + step / 2;
            let (sum, days) = sums[(middle.rem_euclid(DAY) / HOUR_NS) as usize];
            sum / f64::from(days.max(1))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use orvane_core::{
        Aggressor, Bar, BookDelta, BookSnapshot, ConnectionState, Instrument, InstrumentId, Level,
        Meta, Price, Qty, Quality, Scale, Source, Trade,
    };
    use orvane_execution::{Kind, NewOrder, Origin, Side};
    use serde_json::Value;

    use super::*;

    impl Trading {
        pub fn blank() -> Self {
            Self::new(Desk::new(Settings::default(), now_ns()), None)
        }
    }

    const ID: InstrumentId = InstrumentId(0);
    const MINUTE: i64 = 60_000_000_000;

    fn meta(sequence: u64, ts: i64) -> Meta {
        Meta {
            instrument: ID,
            source: Source::BinanceSpot,
            ts_exchange_ns: ts,
            ts_received_ns: ts,
            sequence,
            quality: Quality::Live,
        }
    }
    fn level(price: i64, qty: i64) -> Level {
        Level {
            price: Price(price),
            qty: Qty(qty),
        }
    }
    fn trade(id: u64, ts: i64, price: i64) -> Event {
        Event::Trade(Trade {
            meta: meta(id, ts),
            price: Price(price),
            qty: Qty(1000),
            aggressor: Aggressor::Sell,
        })
    }
    fn snapshot(sequence: u64, ts: i64, bid: i64, ask: i64) -> Event {
        Event::BookSnapshot(BookSnapshot {
            meta: meta(sequence, ts),
            bids: vec![level(bid, 50_000), level(bid - 5000, 50_000)],
            asks: vec![level(ask, 50_000), level(ask + 5000, 50_000)],
        })
    }
    /// BTC à 100 dollars : pas de prix 0,01, pas de quantité 0,001.
    fn markets(trading: &Trading, now: i64) -> Markets {
        let mut state = State {
            trading: Some(trading.clone()),
            ..State::new(i64::MAX / 2)
        };
        let events = [
            Event::Instruments(vec![Instrument {
                id: ID,
                source: Source::BinanceSpot,
                symbol: "BTCUSDT".into(),
                price: Scale::from_step("0.01").unwrap(),
                qty: Scale::from_step("0.001").unwrap(),
                coarse: 1,
            }]),
            Event::Connection(Source::BinanceSpot, ConnectionState::Live),
            snapshot(1, now, 9_990, 10_000),
            trade(1, now, 9_995),
        ];
        for e in &events {
            state.on_event(e);
        }
        Markets {
            state: Arc::new(Mutex::new(state)),
            extras: None,
        }
    }
    fn buy(key: &str) -> Action {
        let order = NewOrder {
            key: key.into(),
            symbol: "BTCUSDT".into(),
            side: Side::Buy,
            kind: Kind::Market,
            qty: 1.0,
            limit: None,
            stop: None,
            trail: None,
            post_only: false,
            reduce_only: false,
            exits: Some(orvane_execution::Exits {
                stop: Some(98.0),
                ..Default::default()
            }),
            origin: Origin::Ticket,
        };
        Action::Submit {
            orders: vec![order],
            linked: false,
        }
    }
    fn view(t: &Trading) -> Value {
        serde_json::to_value(t.account(0)).unwrap()
    }

    #[test]
    fn orders_live_with_the_events_of_their_market() {
        let now = now_ns();
        let trading = Trading::blank();
        let m = markets(&trading, now);
        let wire = lock(&m.state).markets[0].wire.clone().unwrap();
        assert!(!wire.is_on(), "personne à suivre");
        assert_eq!(trading.act(&m, buy("a"), now), Ok(vec![1]));
        assert!(wire.is_on());
        // L'ordre arrive 100 ms plus tard : il s'exécute contre le carnet d'avant l'événement.
        let later = now + 150_000_000;
        lock(&m.state).on_event(&Event::BookDelta(BookDelta {
            meta: meta(2, later),
            first_sequence: 2,
            bids: vec![],
            asks: vec![level(10_000, 0), level(10_100, 9000)],
        }));
        let v = view(&trading);
        assert_eq!(v["positions"][0]["entry"], 100.0);
        assert_eq!(v["orders"][0]["stop"], 98.0);
        // Le stop est touché : une vente à 97,90 après le dernier carnet connu.
        lock(&m.state).on_event(&trade(2, later + 1, 9_790));
        let v = view(&trading);
        assert_eq!(v["rounds"][0]["exit"], 97.9);
        trading.step(&m, later + 2);
        assert!(!wire.is_on(), "plus rien à suivre");
        let costs = m.costs(&["BTCUSDT".into(), "SOLUSDT".into()], &[500.0, 1e9]);
        assert_eq!(costs.len(), 1);
        // 500 dollars au meilleur prix, puis au-delà de tout ce qui est connu.
        let far = (10_100.0 / 10_045.0 - 1.0) * 10_000.0;
        assert!((costs[0].buy[0].unwrap() - far).abs() < 1e-9, "{costs:?}");
        assert_eq!(costs[0].sell[1], None);
        // Un autre marché n'est pas reçu.
        let mut elsewhere = buy("b");
        if let Action::Submit { orders, .. } = &mut elsewhere {
            orders[0].symbol = "SOLUSDT".into();
        }
        assert_eq!(trading.act(&m, elsewhere, now), Err(Refusal::Market));
    }

    #[test]
    fn an_account_left_alone_catches_up_with_the_bars() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("compte");
        // Laissé il y a cinq minutes avec un achat et son stop.
        let left = Interval::M1.start_of(now_ns()) - 5 * MINUTE;
        let desk = Desk::new(Settings::default(), left);
        let trading = Trading::new(desk, Some(root.clone()));
        let m = markets(&trading, left);
        trading.act(&m, buy("a"), left).unwrap();
        trading.step(&m, left + MINUTE / 2);
        assert_eq!(view(&trading)["positions"][0]["qty"], 1.0);
        trading.save().unwrap();
        drop(trading);

        let trading = Trading::open(root.clone());
        assert_eq!(view(&trading)["positions"][0]["isCut"], true);
        let now = now_ns();
        let m = markets(&trading, now);
        let bar = |k: i64, low: i64| Bar {
            meta: meta(1, left),
            interval: Interval::M1,
            start_ns: left + k * MINUTE,
            open: Price(9_990),
            high: Price(10_010),
            low: Price(low),
            close: Price(9_990),
            buy: Qty(1),
            sell: Qty(1),
            split: true,
            notional: 1,
            valued: true,
            trades: 1,
        };
        let bars = vec![bar(0, 9_700), bar(1, 9_900), bar(2, 9_790), bar(3, 9_900)];
        // Sans l'historique et la barre en cours, rien n'est décidé.
        for e in [
            Event::History(ID, Interval::M1, bars),
            Event::Bar(bar(4, 9_900)),
        ] {
            trading.step(&m, now);
            assert_eq!(view(&trading)["positions"][0]["isCut"], true);
            lock(&m.state).on_event(&e);
        }
        trading.step(&m, now);
        let v = view(&trading);
        assert_eq!(v["rounds"][0]["exit"], 98.0, "au stop, et non au plus bas");
        assert_eq!(v["rounds"][0]["estimated"], true);
        assert_eq!(v["rounds"][0]["closedMs"], (left + 3 * MINUTE) as f64 / 1e6);
        trading.save().unwrap();
        let log = std::fs::read_to_string(root.join("journal.jsonl")).unwrap();
        let codes: Vec<String> = log
            .lines()
            .map(|l| {
                serde_json::from_str::<Value>(l).unwrap()["code"]
                    .as_str()
                    .unwrap()
                    .into()
            })
            .collect();
        assert_eq!(codes, ["sent", "filled", "exit", "filled", "reconciled"]);

        std::fs::write(root.join("compte.json"), "abîmé").unwrap();
        assert_eq!(view(&Trading::open(root.clone()))["cash"], 10_000.0);
        let kept = std::fs::read_dir(&root).unwrap().count();
        assert_eq!(kept, 2, "le journal, et le compte abîmé mis de côté");
    }
}
