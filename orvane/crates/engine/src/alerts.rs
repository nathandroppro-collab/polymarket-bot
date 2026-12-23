//! Alertes de l'utilisateur : lues deux fois par seconde tant qu'Orvane est ouvert, même si
//! aucun écran ne les montre. Les définitions et l'historique sont gardés sur le disque.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use orvane_alerts::{Alert, Candle, Compare, Condition, Edge, Measure, Progress, Refusal, Tested};
use orvane_connectors::liquidations::{Liquidation, Liquidations};
use orvane_connectors::official::{Official, Place, Query, civil};
use orvane_connectors::quotes::{Quote, Quotes, Venue};
use orvane_core::{Bar, Interval, now_ns};
use orvane_orderflow::flow::BIG;
use serde::{Deserialize, Serialize};
use tokio::sync::watch;
use tokio::time::{MissedTickBehavior, interval, sleep, timeout};

use crate::extra::{Extras, source_of};
use crate::market::Market;
use crate::{SYMBOLS, State, lock};

const EVERY: Duration = Duration::from_millis(500);
/// Attente la plus longue d'un déclenchement avant de répondre.
const WAIT: Duration = Duration::from_secs(25);
/// Déclenchements gardés.
const KEPT: usize = 200;
const MOST: usize = 100;
/// Marchés que les alertes peuvent tenir ouverts, en plus de ceux qui sont enregistrés.
const MOST_MARKETS: usize = 4;
/// Barres copiées pour une mesure : assez pour un RSI stable.
const BARS: usize = 320;
/// Barres gardées avec un déclenchement, pour le revoir.
const SHOWN: usize = 60;
const MINUTE_MS: f64 = 60_000.0;
/// Le cours est relevé de nouveau un quart d'heure après un déclenchement.
const LATER_MS: f64 = 15.0 * MINUTE_MS;
/// Temps laissé à un marché pour donner ses barres après un déclenchement.
const PATIENCE_MS: f64 = 0.5 * MINUTE_MS;
const RECENT_MS: f64 = 5.0 * MINUTE_MS;
/// Sans nouvelle d'une plateforme depuis ce temps, ses cours ne valent plus rien.
const SILENCE_MS: f64 = 20_000.0;
const MINUTE_NS: i64 = 60_000_000_000;
/// Part du cours autour de laquelle le carnet est compté.
const NEAR: f64 = 0.005;
/// La Fed publie sa décision à 14 h, heure de Washington.
const DECISION_MINUTE: i32 = 14 * 60;

#[derive(Debug, thiserror::Error)]
pub enum Failure {
    #[error(transparent)]
    Refused(#[from] Refusal),
    #[error("ALERT_SYMBOL")]
    Symbol,
    #[error("ALERT_SMALL")]
    Small,
    #[error("ALERT_MARKETS")]
    Markets,
    #[error("ALERT_COUNT")]
    Count,
    #[error("ALERT_UNKNOWN")]
    Unknown,
}

/// Une alerte telle qu'elle est écrite sur le disque.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Kept {
    alert: Alert,
    edge: Edge,
}
#[derive(Debug)]
struct Entry {
    alert: Alert,
    progress: Progress,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Stage {
    Watching,
    Paused,
    /// Déclenchée, et ne devait l'être qu'une fois.
    Done,
    Expired,
}

/// Une alerte et ce que le moteur en sait.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    #[serde(flatten)]
    alert: Alert,
    state: Stage,
    /// Dernière valeur lue pour chaque condition, et si elle est remplie.
    values: Vec<Option<f64>>,
    met: Vec<bool>,
    fired_ms: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fired {
    pub id: u64,
    /// Augmente à chaque complément : l'interface ne redemande que ce qui a changé.
    #[serde(skip_deserializing)]
    pub rank: u64,
    pub alert: u32,
    pub name: String,
    pub ms: f64,
    pub sound: bool,
    pub desktop: bool,
    pub conditions: Vec<Condition>,
    pub values: Vec<Option<f64>>,
    /// Cours du premier marché de l'alerte.
    pub price: Option<f64>,
    /// Sa variation un quart d'heure plus tard, en %.
    pub later: Option<f64>,
    /// Barres qui ont précédé : `[début en ms, ouverture, plus haut, plus bas, clôture]`.
    pub interval: String,
    pub bars: Vec<[f64; 5]>,
}
impl Fired {
    fn symbol(&self) -> &str {
        subject(&self.conditions)
    }
    /// Marché et cours, sans langue : le corps d'une notification.
    pub fn summary(&self) -> String {
        let symbol = self.symbol();
        let price = self.price.map(|p| format!("{symbol} · {p}"));
        price.unwrap_or_else(|| symbol.to_owned())
    }
}
/// Marché dont l'alerte garde le cours : le premier de ses conditions.
fn subject(conditions: &[Condition]) -> &str {
    let mut of_market = conditions.iter().filter(|c| c.measure != Measure::Fed);
    of_market.next().map_or("", |c| c.symbol.as_str())
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Watched {
    /// Heure de démarrage : elle change quand les rangs repartent de zéro.
    start: f64,
    /// À redonner pour ne recevoir que les déclenchements suivants.
    rank: u64,
    alerts: Vec<Shown>,
    pub fired: Vec<Fired>,
    error: Option<String>,
}
impl Watched {
    pub fn rank(&self) -> u64 {
        self.rank
    }
}

#[derive(Default)]
struct Desk {
    /// Un moteur alimenté à la main n'écrit rien.
    root: Option<PathBuf>,
    start: f64,
    list: Vec<Entry>,
    fired: VecDeque<Fired>,
    rank: u64,
    error: Option<String>,
}

#[derive(Clone, Default)]
pub struct Alerts {
    desk: Arc<Mutex<Desk>>,
    /// Rang du dernier déclenchement, nouveau ou complété.
    news: watch::Sender<u64>,
}

fn now_ms() -> f64 {
    now_ns() as f64 / 1e6
}
fn read<T: for<'a> Deserialize<'a> + Default>(path: &Path) -> Result<T, String> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(e.to_string()),
    }
}

impl Desk {
    fn write(&mut self, name: &str, value: &impl Serialize) {
        let Some(root) = &self.root else { return };
        let half = root.join(format!("{name}.partiel"));
        let done = std::fs::create_dir_all(root)
            .and_then(|()| Ok(serde_json::to_vec(value)?))
            .and_then(|bytes| std::fs::write(&half, bytes))
            .and_then(|()| std::fs::rename(&half, root.join(format!("{name}.json"))));
        self.error = done.err().map(|e| e.to_string());
    }
    fn keep_alerts(&mut self) {
        let kept: Vec<_> = self
            .list
            .iter()
            .map(|e| Kept {
                alert: e.alert.clone(),
                edge: e.progress.edge,
            })
            .collect();
        self.write("alertes", &kept);
    }
    fn keep_fired(&mut self) {
        let fired = self.fired.clone();
        self.write("historique", &fired);
    }
    fn shown(&self, e: &Entry, now: f64) -> Shown {
        let state = if e.alert.expires.is_some_and(|end| end <= now) {
            Stage::Expired
        } else if e.alert.enabled {
            Stage::Watching
        } else if e.alert.repeat.is_none() && e.progress.edge.fired_ms.is_some() {
            Stage::Done
        } else {
            Stage::Paused
        };
        Shown {
            alert: e.alert.clone(),
            state,
            values: e.progress.values.clone(),
            met: e.progress.met.clone(),
            fired_ms: e.progress.edge.fired_ms,
        }
    }
}

impl Alerts {
    /// Relit les alertes gardées dans `root`.
    pub fn open(root: &Path) -> Self {
        let mut desk = Desk {
            root: Some(root.to_owned()),
            start: now_ms(),
            ..Desk::default()
        };
        match read::<Vec<Kept>>(&root.join("alertes.json")) {
            Ok(kept) => {
                desk.list = kept
                    .into_iter()
                    .map(|k| Entry {
                        alert: k.alert,
                        progress: Progress::new(k.edge),
                    })
                    .collect();
            }
            // Le fichier abîmé reste en place jusqu'au prochain enregistrement.
            Err(e) => desk.error = Some(e),
        }
        match read::<VecDeque<Fired>>(&root.join("historique.json")) {
            Ok(fired) => desk.fired = fired,
            Err(e) => desk.error = Some(e),
        }
        for f in &mut desk.fired {
            desk.rank += 1;
            f.rank = desk.rank;
        }
        Self {
            news: watch::Sender::new(desk.rank),
            desk: Arc::new(Mutex::new(desk)),
        }
    }

    fn desk(&self) -> MutexGuard<'_, Desk> {
        self.desk.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Alertes, et déclenchements nouveaux ou complétés depuis `after` ; 0 : tous.
    pub fn ask(&self, after: u64) -> Watched {
        let desk = self.desk();
        let now = now_ms();
        Watched {
            start: desk.start,
            rank: desk.rank,
            alerts: desk.list.iter().map(|e| desk.shown(e, now)).collect(),
            fired: desk
                .fired
                .iter()
                .filter(|f| f.rank > after)
                .cloned()
                .collect(),
            error: desk.error.clone(),
        }
    }

    /// Même réponse, dès qu'un déclenchement est nouveau ou complété, ou après [`WAIT`].
    pub async fn next(&self, after: u64) -> Watched {
        let mut news = self.news.subscribe();
        let _ = timeout(WAIT, news.wait_for(|rank| *rank != after)).await;
        self.ask(after)
    }

    /// Enregistre une alerte neuve (`id` 0) ou modifiée, et rend son numéro.
    pub fn save(&self, mut alert: Alert) -> Result<u32, Failure> {
        alert.check()?;
        alert.name = alert.name.trim().to_owned();
        let foreign = |c: &Condition| c.measure != Measure::Fed && source_of(&c.symbol).is_none();
        if alert.conditions.iter().any(foreign) {
            return Err(Failure::Symbol);
        }
        // Les ordres plus petits ne sont pas gardés un par un.
        let small = |c: &Condition| c.measure == Measure::Order && c.value < BIG;
        if alert.conditions.iter().any(small) {
            return Err(Failure::Small);
        }
        let mut desk = self.desk();
        let others = desk.list.iter().map(|e| &e.alert);
        let active = others.filter(|a| a.enabled && a.id != alert.id);
        let mut open: HashSet<&str> = active.flat_map(markets).collect();
        if alert.enabled {
            open.extend(markets(&alert));
        }
        if open.len() > MOST_MARKETS {
            return Err(Failure::Markets);
        }
        if alert.id == 0 {
            if desk.list.len() >= MOST {
                return Err(Failure::Count);
            }
            alert.id = desk.list.iter().map(|e| e.alert.id).max().unwrap_or(0) + 1;
        }
        let id = alert.id;
        let entry = Entry {
            alert,
            progress: Progress::default(),
        };
        match desk.list.iter_mut().find(|e| e.alert.id == id) {
            // Rallumée ou changée, elle repart de zéro.
            Some(e) => *e = entry,
            None => desk.list.push(entry),
        }
        desk.keep_alerts();
        Ok(id)
    }

    pub fn delete(&self, id: u32) -> Result<(), Failure> {
        let mut desk = self.desk();
        let before = desk.list.len();
        desk.list.retain(|e| e.alert.id != id);
        if desk.list.len() == before {
            return Err(Failure::Unknown);
        }
        desk.keep_alerts();
        Ok(())
    }

    fn watched(&self, now: f64) -> Vec<Alert> {
        let desk = self.desk();
        let alerts = desk.list.iter().map(|e| &e.alert);
        alerts
            .filter(|a| a.enabled && a.expires.is_none_or(|end| end > now))
            .cloned()
            .collect()
    }

    /// Valeurs lues pour une alerte ; vrai si elle vient de se déclencher.
    fn step(&self, id: u32, values: &[Option<f64>], price: Option<f64>, now: f64) -> bool {
        let mut desk = self.desk();
        let Some(e) = desk.list.iter_mut().find(|e| e.alert.id == id) else {
            return false;
        };
        let was_met = e.progress.edge.is_met;
        if !e.progress.step(&e.alert, values, now) {
            // Redevenue fausse : à retenir pour un redémarrage.
            if was_met != e.progress.edge.is_met {
                desk.keep_alerts();
            }
            return false;
        }
        if e.alert.repeat.is_none() {
            e.alert.enabled = false;
        }
        let alert = e.alert.clone();
        let on_bars = |c: &&Condition| c.measure.has_interval();
        let interval = alert.conditions.iter().find(on_bars);
        desk.rank += 1;
        let fired = Fired {
            id: desk.fired.back().map_or(1, |f| f.id + 1),
            rank: desk.rank,
            alert: id,
            ms: now,
            sound: alert.sound,
            desktop: alert.desktop,
            interval: interval.map_or_else(|| "5m".into(), |c| c.interval.clone()),
            name: alert.name,
            conditions: alert.conditions,
            values: values.to_vec(),
            price,
            later: None,
            bars: Vec::new(),
        };
        desk.fired.push_back(fired);
        while desk.fired.len() > KEPT {
            desk.fired.pop_front();
        }
        desk.keep_alerts();
        desk.keep_fired();
        self.news.send_replace(desk.rank);
        true
    }

    /// Complète les déclenchements récents : barres d'avant, puis cours un quart d'heure après.
    fn complete(&self, reader: &mut Reader, now: f64) {
        let waiting: Vec<Fired> = {
            let desk = self.desk();
            let young = |f: &&Fired| now - f.ms < LATER_MS + MINUTE_MS;
            desk.fired.iter().rev().take_while(young).cloned().collect()
        };
        for mut f in waiting {
            let mut changed = false;
            if f.bars.is_empty() && now - f.ms < PATIENCE_MS {
                let period = Interval::from_code(&f.interval).unwrap_or(Interval::M5);
                let bars = reader.candles(f.symbol(), period);
                if bars.len() >= SHOWN {
                    let last = &bars[bars.len() - SHOWN..];
                    f.bars = last
                        .iter()
                        .map(|b| [b.start_ms, b.open, b.high, b.low, b.close])
                        .collect();
                    changed = true;
                }
            }
            if f.later.is_none()
                && now - f.ms >= LATER_MS
                && let (Some(before), Some(after)) = (f.price, reader.price(f.symbol()))
            {
                f.later = Some((after / before - 1.0) * 100.0);
                changed = true;
            }
            if !changed {
                continue;
            }
            let mut desk = self.desk();
            desk.rank += 1;
            f.rank = desk.rank;
            if let Some(kept) = desk.fired.iter_mut().find(|k| k.id == f.id) {
                *kept = f;
            }
            desk.keep_fired();
            self.news.send_replace(desk.rank);
        }
    }

    /// Veille sans fin.
    pub async fn run(self, sources: Sources) {
        let mut reader = Reader::new(sources);
        let mut clock = interval(EVERY);
        clock.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            clock.tick().await;
            let now = now_ms();
            let alerts = self.watched(now);
            let recent = {
                let desk = self.desk();
                let last = desk.fired.back();
                last.is_some_and(|f| now - f.ms < LATER_MS + MINUTE_MS)
            };
            if alerts.is_empty() && !recent {
                continue;
            }
            let conditions: Vec<_> = alerts.iter().flat_map(|a| &a.conditions).collect();
            reader.refresh(&conditions, now).await;
            for a in &alerts {
                let values: Vec<_> = a.conditions.iter().map(|c| reader.value(c, now)).collect();
                let price = reader.price(subject(&a.conditions));
                self.step(a.id, &values, price, now);
            }
            if recent || self.desk().fired.back().is_some_and(|f| f.ms == now) {
                self.complete(&mut reader, now);
            }
        }
    }
}
/// Marchés qu'une alerte demande d'ouvrir.
fn markets(a: &Alert) -> impl Iterator<Item = &str> {
    let needed = a.conditions.iter().filter(|c| c.measure.needs_market());
    needed
        .map(|c| c.symbol.as_str())
        .filter(|s| !SYMBOLS.contains(s))
}

/// Ce que les conditions lisent, partagé avec les écrans.
#[derive(Clone)]
pub struct Sources {
    pub(crate) state: Arc<Mutex<State>>,
    pub(crate) extras: Arc<Extras>,
    pub(crate) quotes: Arc<Quotes>,
    pub(crate) liquidations: Liquidations,
    pub(crate) official: Official,
}
impl Sources {
    /// Lit un marché, ouvert au besoin. `None` : pas encore de données, ou liaison coupée.
    fn market<T>(&self, symbol: &str, f: impl FnOnce(&Market) -> Option<T>) -> Option<T> {
        let look = |s: &State| {
            let market = s.markets.iter().find(|m| m.instrument.symbol == symbol)?;
            if s.is_live() { f(market) } else { None }
        };
        if SYMBOLS.contains(&symbol) {
            return look(&lock(&self.state));
        }
        let extra = self.extras.get(symbol)?;
        let state = lock(&extra);
        look(&state)
    }
    /// Barres connues d'un marché, la dernière en cours.
    fn candles(&self, symbol: &str, interval: Interval, most: usize) -> Vec<Candle> {
        let read = |m: &Market| {
            let bars = m.series(interval)?.bars();
            let first = bars.len().saturating_sub(most);
            Some(bars.range(first..).map(|b| candle(m, b)).collect())
        };
        self.market(symbol, read).unwrap_or_default()
    }
    /// Essaie une alerte sur les barres closes ; laisse aux marchés le temps de s'ouvrir.
    pub async fn test(&self, alert: &Alert) -> Tested {
        let mut wanted = HashSet::new();
        orvane_alerts::test(alert, |symbol, interval| {
            wanted.insert((symbol.to_owned(), interval));
            Vec::new()
        });
        let mut known = HashMap::new();
        for _ in 0..40 {
            for key in &wanted {
                let mut bars = self.candles(&key.0, key.1, usize::MAX);
                bars.pop();
                if bars.len() > 1 {
                    known.insert(key.clone(), bars);
                }
            }
            if known.len() == wanted.len() {
                break;
            }
            sleep(EVERY / 2).await;
        }
        orvane_alerts::test(alert, |symbol, interval| {
            let bars = known.get(&(symbol.to_owned(), interval));
            bars.cloned().unwrap_or_default()
        })
    }
}
/// Les prix sont convertis par `Scale`, au plus près du décimal : 100,1 et non
/// 100,10000000000001, qui franchirait un seuil à tort.
fn candle(m: &Market, b: &Bar) -> Candle {
    let (price, qty) = (&m.instrument.price, &m.instrument.qty);
    let p = |v: orvane_core::Price| price.to_f64(v.0);
    Candle {
        start_ms: b.start_ns as f64 / 1e6,
        open: p(b.open),
        high: p(b.high),
        low: p(b.low),
        close: p(b.close),
        volume: qty.to_f64(b.volume()),
        notional: b.notional as f64 * price.to_f64(1) * qty.to_f64(1),
        delta: b.split.then(|| qty.to_f64(b.delta())),
    }
}

fn venue_of(symbol: &str) -> Venue {
    if symbol.ends_with("-SWAP") {
        Venue::Okx
    } else if symbol.contains(':') {
        Venue::Hyperliquid
    } else {
        Venue::Binance
    }
}

#[derive(Default)]
struct Board {
    rank: u64,
    received_ms: f64,
    quotes: HashMap<String, Quote>,
}
struct Reader {
    from: Sources,
    /// Marchés enregistrés : dernière transaction lue, puis plus bas et plus haut cours depuis
    /// la lecture d'avant. Une pointe d'un instant compte ainsi autant qu'un palier.
    touched: HashMap<&'static str, (u64, f64, f64)>,
    boards: HashMap<Venue, Board>,
    liquidated: VecDeque<Liquidation>,
    liquidated_rank: u64,
    /// Heure de la réponse lue, puis financement de chaque contrat en % par an.
    fundings: HashMap<Place, (f64, HashMap<String, f64>)>,
    decisions: (f64, Vec<f64>),
}
impl Reader {
    fn new(from: Sources) -> Self {
        Self {
            from,
            touched: HashMap::new(),
            boards: HashMap::new(),
            liquidated: VecDeque::new(),
            liquidated_rank: 0,
            fundings: HashMap::new(),
            decisions: (-1.0, Vec::new()),
        }
    }

    /// Relit ce que ces conditions demandent aux sources communes.
    async fn refresh(&mut self, conditions: &[&Condition], now: f64) {
        let of_board = |c: &&&Condition| !SYMBOLS.contains(&c.symbol.as_str());
        let venues: HashSet<_> = conditions
            .iter()
            .filter(of_board)
            .filter(|c| c.measure != Measure::Fed)
            .map(|c| venue_of(&c.symbol))
            .collect();
        for symbol in SYMBOLS {
            let is_asked = |c: &&Condition| c.measure == Measure::Price && c.symbol == symbol;
            let seen = self.touched.remove(symbol).map(|(id, ..)| id);
            let touched = conditions
                .iter()
                .any(is_asked)
                .then(|| self.from.market(symbol, |m| extremes(m, seen)))
                .flatten();
            if let Some(t) = touched {
                self.touched.insert(symbol, t);
            }
        }
        for venue in venues {
            let known = self.boards.entry(venue).or_default();
            let board = self.from.quotes.ask(venue, known.rank);
            known.rank = board.rank;
            known.received_ms = board.received_ms;
            for q in board.quotes {
                known.quotes.insert(q.symbol().to_owned(), q);
            }
        }
        let asks = |m: Measure| conditions.iter().any(|c| c.measure == m);
        if asks(Measure::Liquidated) {
            let news = self.from.liquidations.ask(self.liquidated_rank);
            self.liquidated_rank = news.rank;
            self.liquidated.extend(news.rows);
            self.liquidated.retain(|l| now - l.ms() < RECENT_MS);
        }
        for (place, venue) in [
            (Place::Okx, Venue::Okx),
            (Place::Hyperliquid, Venue::Hyperliquid),
        ] {
            let is_asked =
                |c: &&Condition| c.measure == Measure::Funding && venue_of(&c.symbol) == venue;
            if !conditions.iter().any(is_asked) {
                continue;
            }
            let known = self.fundings.entry(place).or_default();
            let query = Query::Derivatives { venue: place };
            let page = self.from.official.ask(query, known.0).await;
            if let Some(rates) = page.data.and_then(|d| fundings(d.get())) {
                *known = (page.received_ms, rates);
            }
        }
        if asks(Measure::Fed) {
            let page = self
                .from
                .official
                .ask(Query::Agenda, self.decisions.0)
                .await;
            if let Some(times) = page.data.and_then(|d| decisions(d.get())) {
                self.decisions = (page.received_ms, times);
            }
        }
    }

    fn candles(&self, symbol: &str, interval: Interval) -> Vec<Candle> {
        self.from.candles(symbol, interval, BARS)
    }
    /// Dernier cours, sans ouvrir de marché.
    fn price(&self, symbol: &str) -> Option<f64> {
        if SYMBOLS.contains(&symbol) {
            let last = |m: &Market| Some(m.instrument.price.to_f64(m.tape.back()?.price.0));
            return self.from.market(symbol, last);
        }
        Some(self.quote(symbol, now_ms())?.last())
    }
    /// Cours lu avec toute la plateforme ; `None` si elle ne répond plus.
    fn quote(&self, symbol: &str, now: f64) -> Option<&Quote> {
        let board = self.boards.get(&venue_of(symbol))?;
        let is_live = now - board.received_ms < SILENCE_MS;
        is_live.then(|| board.quotes.get(symbol)).flatten()
    }

    fn value(&self, c: &Condition, now: f64) -> Option<f64> {
        let symbol = c.symbol.as_str();
        match c.measure {
            Measure::Price => match (self.touched.get(symbol), c.compare) {
                (Some((_, _, high)), Compare::Above | Compare::Up) => Some(*high),
                (Some((_, low, _)), Compare::Below | Compare::Down) => Some(*low),
                (None, _) if SYMBOLS.contains(&symbol) => None,
                (None, _) => self.price(symbol),
            },
            Measure::Day if SYMBOLS.contains(&symbol) => {
                orvane_alerts::read(Measure::Day, &self.candles(symbol, Interval::M5))
            }
            Measure::Day => self.quote(symbol, now)?.day_change(),
            Measure::Vwap => orvane_alerts::read(c.measure, &self.candles(symbol, Interval::M5)),
            Measure::Order => self.from.market(symbol, largest_order),
            Measure::Book => self
                .from
                .market(symbol, |m| near_book(m).map(|(b, a)| b / (b + a) * 100.0)),
            Measure::Spread => self.from.market(symbol, |m| {
                let book = m.book.as_ref()?;
                let (bid, ask) = (book.best_bid()?.price.0, book.best_ask()?.price.0);
                (bid > 0).then(|| (ask as f64 / bid as f64 - 1.0) * 10_000.0)
            }),
            Measure::Liquidated => {
                let own = self.liquidated.iter().filter(|l| l.symbol() == symbol);
                // La somme de rien est -0 en virgule flottante.
                Some(own.map(Liquidation::amount).sum::<f64>() + 0.0)
            }
            Measure::Funding => {
                let place = match venue_of(symbol) {
                    Venue::Okx => Place::Okx,
                    Venue::Hyperliquid => Place::Hyperliquid,
                    Venue::Binance => return None,
                };
                self.fundings.get(&place)?.1.get(symbol).copied()
            }
            Measure::Fed => {
                let next = self.decisions.1.iter().find(|ms| **ms >= now)?;
                Some((next - now) / MINUTE_MS)
            }
            _ => orvane_alerts::read(c.measure, &self.candles(symbol, c.period())),
        }
    }
}

/// Dernière transaction, puis plus bas et plus haut cours après la transaction `seen`.
fn extremes(m: &Market, seen: Option<u64>) -> Option<(u64, f64, f64)> {
    let last = m.tape.back()?;
    let new = |t: &&orvane_core::Trade| seen.is_some_and(|id| t.meta.sequence > id);
    let recent = m.tape.iter().rev().take_while(new).map(|t| t.price.0);
    let (low, high) = recent.fold((last.price.0, last.price.0), |(low, high), p| {
        (low.min(p), high.max(p))
    });
    let price = |p: i64| m.instrument.price.to_f64(p);
    Some((last.meta.sequence, price(low), price(high)))
}
/// Plus gros ordre agressif de la dernière minute, en monnaie de cotation ; 0 : aucun gros.
fn largest_order(m: &Market) -> Option<f64> {
    let unit = m.instrument.price.to_f64(1) * m.instrument.qty.to_f64(1);
    let since = now_ns() - MINUTE_NS;
    let recent = m.flow.orders().rev().take_while(|o| o.ts_ns >= since);
    m.tape.back()?;
    Some(recent.map(|o| o.notional as f64 * unit).fold(0.0, f64::max))
}
/// Montants à l'achat et à la vente près du cours.
fn near_book(m: &Market) -> Option<(f64, f64)> {
    let book = m.book.as_ref()?;
    let middle = (book.best_bid()?.price.0 + book.best_ask()?.price.0) as f64 / 2.0;
    let far = middle * NEAR;
    let amount = |l: orvane_core::Level| l.price.0 as f64 * l.qty.0 as f64;
    let bids = book.bids().take_while(|l| middle - l.price.0 as f64 <= far);
    let asks = book.asks().take_while(|l| l.price.0 as f64 - middle <= far);
    let (bids, asks): (f64, f64) = (bids.map(amount).sum(), asks.map(amount).sum());
    (bids + asks > 0.0).then_some((bids, asks))
}

/// Financement de chaque contrat, en % par an.
fn fundings(json: &str) -> Option<HashMap<String, f64>> {
    #[derive(Deserialize)]
    struct Page {
        derivatives: Vec<Row>,
    }
    #[derive(Deserialize)]
    struct Row {
        symbol: String,
        funding: Option<f64>,
        hours: f64,
    }
    let page: Page = serde_json::from_str(json).ok()?;
    let yearly = |r: Row| Some((r.symbol, r.funding? * 8760.0 / r.hours * 100.0));
    Some(page.derivatives.into_iter().filter_map(yearly).collect())
}
/// Heures des décisions de la Fed, en ms.
fn decisions(json: &str) -> Option<Vec<f64>> {
    #[derive(Deserialize)]
    struct Page {
        agenda: Agenda,
    }
    #[derive(Deserialize)]
    struct Agenda {
        meetings: Vec<Meeting>,
    }
    #[derive(Deserialize)]
    struct Meeting {
        last: i32,
    }
    let page: Page = serde_json::from_str(json).ok()?;
    let at = |m: &Meeting| washington_ms(m.last, DECISION_MINUTE);
    let mut all: Vec<_> = page.agenda.meetings.iter().map(at).collect();
    all.sort_by(f64::total_cmp);
    Some(all)
}
/// Heure de Washington en ms. L'heure d'été va du deuxième dimanche de mars au premier de
/// novembre, à deux heures du matin.
fn washington_ms(day: i32, minute: i32) -> f64 {
    let (_, month, date) = civil(day);
    // Le 4 janvier 1970 était un dimanche.
    let weekday = (day - 3).rem_euclid(7);
    let last_sunday = date.cast_signed() - weekday;
    let is_summer = match month {
        4..=10 => true,
        3 => last_sunday >= 8,
        11 => last_sunday < 1,
        _ => false,
    };
    let offset = if is_summer { 4 * 60 } else { 5 * 60 };
    (f64::from(day) * 1440.0 + f64::from(minute + offset)) * MINUTE_MS
}

#[cfg(test)]
mod tests {
    use orvane_core::{
        Aggressor, BookSnapshot, ConnectionState, Event, Instrument, InstrumentId, Level, Meta,
        Price, Qty, Quality, Scale, Source, Trade,
    };

    use super::*;

    const ID: InstrumentId = InstrumentId(0);

    fn meta(sequence: u64, ts_ns: i64) -> Meta {
        Meta {
            instrument: ID,
            source: Source::BinanceSpot,
            ts_exchange_ns: ts_ns,
            ts_received_ns: ts_ns,
            sequence,
            quality: Quality::Live,
        }
    }
    /// Un marché à 100,10 : pas de prix 0,01, pas de quantité 0,001.
    fn sources(more: Vec<Event>) -> Sources {
        let mut state = State::new(i64::MAX / 2);
        let level = |price: i64, qty: i64| Level {
            price: Price(price),
            qty: Qty(qty),
        };
        let start = [
            Event::Instruments(vec![Instrument {
                id: ID,
                source: Source::BinanceSpot,
                symbol: "BTCUSDT".into(),
                price: Scale::from_step("0.01").unwrap(),
                qty: Scale::from_step("0.001").unwrap(),
                coarse: 1,
            }]),
            Event::Connection(Source::BinanceSpot, ConnectionState::Live),
            Event::BookSnapshot(BookSnapshot {
                meta: meta(1, now_ns()),
                // À 0,5 % du cours : de 9 960 à 10 060. Le reste est hors de portée.
                bids: vec![level(10_000, 3_000), level(9_000, 99_000)],
                asks: vec![level(10_020, 1_000), level(12_000, 99_000)],
            }),
            trade(1, 10_010, 2),
        ];
        for e in start.iter().chain(&more) {
            assert_eq!(state.on_event(e), None);
        }
        Sources {
            state: Arc::new(Mutex::new(state)),
            extras: Arc::default(),
            quotes: Arc::default(),
            liquidations: Liquidations::default(),
            official: Official::new(std::env::temp_dir()),
        }
    }
    fn trade(id: u64, price: i64, qty: i64) -> Event {
        Event::Trade(Trade {
            meta: meta(id, now_ns()),
            price: Price(price),
            qty: Qty(qty),
            aggressor: Aggressor::Buy,
        })
    }
    fn condition(measure: Measure, compare: Compare, value: f64) -> Condition {
        Condition {
            symbol: "BTCUSDT".into(),
            measure,
            interval: "1m".into(),
            compare,
            value,
        }
    }
    fn alert(conditions: Vec<Condition>) -> Alert {
        Alert {
            id: 0,
            name: " Seuil ".into(),
            enabled: true,
            all: true,
            conditions,
            repeat: None,
            expires: None,
            sound: true,
            desktop: false,
        }
    }
    fn above(price: f64) -> Alert {
        alert(vec![condition(Measure::Price, Compare::Above, price)])
    }

    #[tokio::test]
    async fn a_spike_between_two_readings_counts() {
        let s = sources(Vec::new());
        let mut reader = Reader::new(s.clone());
        let up = condition(Measure::Price, Compare::Up, 105.0);
        let down = condition(Measure::Price, Compare::Below, 95.0);
        let mut read = async || {
            reader.refresh(&[&up, &down], now_ms()).await;
            (reader.value(&up, now_ms()), reader.value(&down, now_ms()))
        };
        assert_eq!(read().await, (Some(100.1), Some(100.1)));
        // Trois transactions entre deux lectures : la pointe et le creux se voient tous deux.
        for (id, price) in [(2, 10_600), (3, 9_400), (4, 10_020)] {
            lock(&s.state).on_event(&trade(id, price, 1));
        }
        assert_eq!(read().await, (Some(106.0), Some(94.0)));
        assert_eq!(read().await, (Some(100.2), Some(100.2)));
        let reason = "test".to_owned();
        let cut = Event::Connection(Source::BinanceSpot, ConnectionState::Interrupted { reason });
        lock(&s.state).on_event(&cut);
        assert_eq!(read().await, (None, None));
    }

    #[test]
    fn a_silent_platform_gives_no_price() {
        let mut reader = Reader::new(sources(Vec::new()));
        let quote = Quote::new("SOLUSDT", 210.0, 200.0);
        let quotes = HashMap::from([("SOLUSDT".to_owned(), quote)]);
        let received_ms = now_ms();
        let board = Board {
            rank: 1,
            received_ms,
            quotes,
        };
        reader.boards.insert(Venue::Binance, board);
        let mut c = condition(Measure::Price, Compare::Above, 1.0);
        c.symbol = "SOLUSDT".into();
        assert_eq!(reader.value(&c, now_ms()), Some(210.0));
        c.measure = Measure::Day;
        assert!((reader.value(&c, now_ms()).unwrap() - 5.0).abs() < 1e-9);
        assert_eq!(reader.value(&c, now_ms() + 60_000.0), None);
        reader.boards.get_mut(&Venue::Binance).unwrap().received_ms = 0.0;
        assert_eq!(reader.price("SOLUSDT"), None);
    }

    #[test]
    fn values_come_in_readable_units() {
        // 1 500 pièces à 100,30 : un ordre de 150 450.
        let s = sources(vec![trade(2, 10_030, 1_500_000)]);
        let reader = Reader::new(s.clone());
        let value = |m: Measure| reader.value(&condition(m, Compare::Above, 0.0), now_ms());
        let close = |m: Measure, wanted: f64| {
            let v = value(m).unwrap();
            assert!((v - wanted).abs() < 1e-6, "{m:?} : {v}");
        };
        assert_eq!(reader.price("BTCUSDT"), Some(100.3));
        close(Measure::Spread, 20.0);
        // 3 pièces à l'achat à 100, une à la vente à 100,20.
        close(Measure::Book, 300.0 / 400.2 * 100.0);
        close(Measure::Order, 150_450.0);
        assert_eq!(value(Measure::Rsi), None, "aucune barre");
        assert_eq!(value(Measure::Liquidated), Some(0.0));
        assert_eq!(value(Measure::Funding), None);
        // Une liaison coupée ne donne plus aucune valeur.
        let reason = "test".to_owned();
        let cut = Event::Connection(Source::BinanceSpot, ConnectionState::Interrupted { reason });
        lock(&s.state).on_event(&cut);
        assert_eq!(
            (reader.price("BTCUSDT"), value(Measure::Spread)),
            (None, None)
        );
    }

    #[test]
    fn alerts_survive_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("alertes");
        let alerts = Alerts::open(&root);
        let first = alerts.save(above(100.0)).unwrap();
        let second = alerts.save(above(200.0)).unwrap();
        assert_eq!((first, second), (1, 2));
        assert!(alerts.step(first, &[Some(101.0)], Some(101.0), 5.0));
        alerts.delete(second).unwrap();
        assert!(matches!(alerts.delete(second), Err(Failure::Unknown)));

        let again = Alerts::open(&root).ask(0);
        assert_eq!((again.alerts.len(), again.fired.len()), (1, 1));
        let a = &again.alerts[0];
        assert_eq!((a.alert.name.as_str(), a.state), ("Seuil", Stage::Done));
        assert_eq!(
            (again.fired[0].price, again.fired[0].sound),
            (Some(101.0), true)
        );
        assert_eq!(again.rank, 1);
        assert!(Alerts::open(&root).ask(1).fired.is_empty());

        std::fs::write(root.join("alertes.json"), "abîmé").unwrap();
        let broken = Alerts::open(&root).ask(0);
        assert!(broken.error.is_some() && broken.alerts.is_empty());
    }

    #[test]
    fn a_modified_alert_starts_again() {
        let alerts = Alerts::default();
        let id = alerts.save(above(100.0)).unwrap();
        assert!(alerts.step(id, &[Some(101.0)], None, 0.0));
        assert!(alerts.watched(1.0).is_empty(), "une seule fois");
        alerts.save(Alert { id, ..above(100.0) }).unwrap();
        assert_eq!(alerts.watched(1.0).len(), 1);
        assert!(alerts.step(id, &[Some(101.0)], None, 1.0));
        let page = alerts.ask(1);
        assert_eq!((page.rank, page.fired.len(), page.fired[0].id), (2, 1, 2));
        // Finie, elle n'est plus surveillée et le dit.
        let ended = Alert {
            id,
            expires: Some(10.0),
            ..above(1.0)
        };
        alerts.save(ended).unwrap();
        assert!(alerts.watched(11.0).is_empty());
        assert_eq!(alerts.ask(0).alerts[0].state, Stage::Expired);
    }

    #[test]
    fn alerts_leave_room_for_the_screens() {
        let alerts = Alerts::default();
        let on = |symbol: &str, m: Measure| {
            let mut a = alert(vec![condition(m, Compare::Above, 1.0)]);
            a.conditions[0].symbol = symbol.into();
            alerts.save(a)
        };
        for symbol in ["SOLUSDT", "XAU-USDT-SWAP", "xyz:SP500", "XRPUSDT"] {
            on(symbol, Measure::Rsi).unwrap();
        }
        assert!(matches!(on("ADAUSDT", Measure::Rsi), Err(Failure::Markets)));
        // Un cours se lit sans ouvrir de marché, et Bitcoin est toujours ouvert.
        on("ADAUSDT", Measure::Price).unwrap();
        on("BTCUSDT", Measure::Rsi).unwrap();
        on("SOLUSDT", Measure::Spread).unwrap();
        assert!(matches!(on("../x", Measure::Price), Err(Failure::Symbol)));
        assert!(matches!(on("BTCUSDT", Measure::Order), Err(Failure::Small)));
        assert!(matches!(
            on("BTCUSDT", Measure::Price).and_then(|_| {
                alerts.save(Alert {
                    name: String::new(),
                    ..above(1.0)
                })
            }),
            Err(Failure::Refused(Refusal::Name))
        ));
    }

    #[tokio::test]
    async fn an_alert_fires_while_no_screen_is_open() {
        let alerts = Alerts::default();
        alerts.save(above(100.0)).unwrap();
        alerts.save(above(101.0)).unwrap();
        let watch = alerts.clone().run(sources(Vec::new()));
        let _ = tokio::time::timeout(Duration::from_millis(700), watch).await;
        let page = alerts.ask(0);
        assert_eq!(page.fired.len(), 1);
        let f = &page.fired[0];
        assert_eq!((f.alert, f.values.as_slice()), (1, &[Some(100.1)][..]));
        assert_eq!(page.alerts[1].values, [Some(100.1)]);
        assert_eq!(page.alerts[1].met, [false]);
    }

    #[test]
    fn decisions_of_the_fed_follow_the_summer_time() {
        let day = |y: i32, m: u32, d: u32| -> i32 {
            (0..40_000).find(|n| civil(*n) == (y, m, d)).unwrap()
        };
        let hour = |y, m, d| {
            let n = day(y, m, d);
            (washington_ms(n, DECISION_MINUTE) / 3_600_000.0) - f64::from(n) * 24.0
        };
        // 19 h UTC en hiver, 18 h en été ; le changement a lieu les 8 mars et 1er novembre 2026.
        assert_eq!(hour(2026, 1, 28), 19.0);
        assert_eq!((hour(2026, 3, 7), hour(2026, 3, 8)), (19.0, 18.0));
        assert_eq!((hour(2026, 10, 31), hour(2026, 11, 1)), (18.0, 19.0));
        let json = r#"{"agenda":{"meetings":[{"first":20480,"last":20481,"projections":false}],"events":[]}}"#;
        assert_eq!(decisions(json).unwrap().len(), 1);
        let json = r#"{"derivatives":[{"symbol":"BTC-USDT-SWAP","funding":0.0001,"hours":8.0,"mark":1.0},{"symbol":"X","funding":null,"hours":8.0}]}"#;
        let rates = fundings(json).unwrap();
        assert!((rates["BTC-USDT-SWAP"] - 10.95).abs() < 1e-9 && rates.len() == 1);
    }
}
