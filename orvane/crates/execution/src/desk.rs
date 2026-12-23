//! Le compte : ses marchés, ses limites, et tout ce que l'utilisateur peut lui demander.

use std::collections::{BTreeMap, VecDeque};

use orvane_core::{Instrument, Scale, Trade};
use serde::{Deserialize, Serialize};

use crate::algo::{Algo, NewAlgo, Phase, Style, plan};
use crate::ledger::{Entry, Ledger, Settings, ms};
use crate::order::{Change, ExitTicks, Exits, Kind, NewOrder, Order, Origin, Role, Side};
use crate::place::{Depth, Place, Span};

const DAY_NS: i64 = 86_400_000_000_000;
const SECOND_NS: i64 = 1_000_000_000;
/// Montant du plus petit ordre qu'acceptent les bourses, en dollars.
const LEAST: f64 = 5.0;
/// Part de l'exposition sous laquelle le compte est liquidé.
const MAINTENANCE: f64 = 0.01;
/// Demandes retenues pour reconnaître un envoi répété.
const KEYS: usize = 2000;
const MOST_ALGOS: usize = 20;
/// Algorithmes de la liste, finis compris.
const KEPT_ALGOS: usize = 60;
const MOST_ORDERS: usize = 100;

/// Pourquoi une demande est refusée. Le code est traduit par l'interface.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Refusal {
    #[error("ORDER_MARKET")]
    Market,
    #[error("ORDER_QUANTITY")]
    Quantity,
    #[error("ORDER_SMALL")]
    Small,
    #[error("ORDER_PRICE")]
    Price,
    #[error("ORDER_EXITS")]
    Exits,
    #[error("ORDER_POSITION")]
    Position,
    #[error("ORDER_LOCKED")]
    Locked,
    #[error("ORDER_DAILY_LOSS")]
    DailyLoss,
    #[error("ORDER_SIZE")]
    Size,
    #[error("ORDER_EXPOSURE")]
    Exposure,
    #[error("ORDER_RATE")]
    Rate,
    #[error("ORDER_UNKNOWN")]
    Unknown,
    #[error("ORDER_COUNT")]
    Count,
    #[error("ORDER_SETTINGS")]
    Settings,
    #[error("ORDER_ALGO")]
    Algo,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Lock {
    /// « panic », « dailyLoss », « liquidation » ou « pause ».
    pub code: String,
    /// `None` : jusqu'à ce que l'utilisateur le lève.
    pub until_ns: Option<i64>,
}

/// Tout ce que l'interface peut demander au compte.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Action {
    /// `linked` : l'exécution de l'un annule l'autre.
    Submit {
        orders: Vec<NewOrder>,
        #[serde(default)]
        linked: bool,
    },
    Change {
        id: u64,
        limit: Option<f64>,
        stop: Option<f64>,
        qty: Option<f64>,
    },
    Cancel {
        id: u64,
    },
    /// Tous les ordres d'un marché, ou de tous.
    CancelAll {
        symbol: Option<String>,
    },
    /// Ferme une part de la position, de 0 à 1.
    Close {
        key: String,
        symbol: String,
        share: f64,
    },
    Reverse {
        key: String,
        symbol: String,
    },
    /// Ramène le stop de la position à son prix d'entrée.
    BreakEven {
        symbol: String,
    },
    /// Annule tout, ferme tout, et bloque le compte.
    Panic,
    /// Bloque les nouveaux ordres pendant tant de minutes.
    Pause {
        minutes: f64,
    },
    Unlock,
    Configure {
        settings: Settings,
    },
    /// Repart de zéro avec le capital des réglages.
    Reset,
    StartAlgo {
        algo: NewAlgo,
    },
    PauseAlgo {
        id: u32,
    },
    ResumeAlgo {
        id: u32,
    },
    StopAlgo {
        id: u32,
    },
}
impl Action {
    /// Marchés dont la demande a besoin.
    pub fn symbols(&self) -> Vec<&str> {
        match self {
            Self::Submit { orders, .. } => orders.iter().map(|o| o.symbol.as_str()).collect(),
            Self::Close { symbol, .. }
            | Self::Reverse { symbol, .. }
            | Self::BreakEven { symbol } => vec![symbol],
            Self::StartAlgo { algo } => vec![&algo.symbol],
            _ => Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Desk {
    pub ledger: Ledger,
    pub places: BTreeMap<String, Place>,
    pub lock: Option<Lock>,
    /// Demandes déjà reçues, et les ordres qu'elles ont créés.
    keys: VecDeque<(String, Vec<u64>)>,
    #[serde(skip)]
    recent: VecDeque<i64>,
}

fn nearest(scale: &Scale, value: f64) -> i64 {
    (value / scale.to_f64(1)).round() as i64
}
/// Arrondie vers le bas : jamais plus que demandé.
fn steps(scale: &Scale, value: f64) -> i64 {
    (value / scale.to_f64(1) + 1e-6).floor() as i64
}
fn positive(value: f64) -> bool {
    value.is_finite() && value > 0.0
}

impl Desk {
    pub fn new(settings: Settings, now: i64) -> Self {
        Self {
            ledger: Ledger::new(settings, now),
            places: BTreeMap::new(),
            lock: None,
            keys: VecDeque::new(),
            recent: VecDeque::new(),
        }
    }

    /// Relu du disque : personne n'a suivi les marchés depuis, et aucun algorithme ne repart seul.
    pub fn wake(&mut self, now: i64) {
        for p in self.places.values_mut() {
            p.cut();
        }
        for a in self
            .ledger
            .algos
            .iter_mut()
            .filter(|a| a.phase == Phase::Running)
        {
            (a.phase, a.paused_ns, a.reason) = (Phase::Paused, now, Some("restart".into()));
        }
    }

    /// Le temps saute, en avant ou en arrière : les ordres sont oubliés et les positions fermées
    /// au dernier prix connu.
    pub fn leave(&mut self, now: i64) {
        for p in self.places.values_mut() {
            p.leave(&mut self.ledger, now);
        }
        for a in &mut self.ledger.algos {
            if matches!(a.phase, Phase::Running | Phase::Paused) {
                a.phase = Phase::Stopped;
            }
        }
        self.places.clear();
        self.ledger.algos.clear();
    }
    /// Le compte commence un autre jour, peut-être plus ancien.
    pub fn arrive(&mut self, now: i64) {
        self.recent.clear();
        self.lock = None;
        self.ledger.day = now.div_euclid(DAY_NS);
        self.ledger.day_start = self.equity();
    }

    /* ---------- Valeur ---------- */

    pub fn equity(&self) -> f64 {
        self.ledger.cash + self.places.values().map(Place::open_gain).sum::<f64>()
    }
    pub fn exposure(&self) -> f64 {
        self.places.values().map(Place::exposure).sum()
    }
    pub fn day_result(&self) -> f64 {
        self.equity() - self.ledger.day_start
    }
    /// Montant des entrées en attente, sans ce qui fermerait la position.
    fn waiting(&self) -> f64 {
        let of = |p: &Place, side: Side| {
            let entries = p.orders.iter().filter(|o| o.is_alive() && !o.reduce_only);
            let own: Vec<_> = entries.filter(|o| o.side == side).collect();
            let qty: i64 = own.iter().map(|o| o.left()).sum();
            let best = p.quote.exit(side == Side::Sell);
            let price = |o: &Order| o.limit.or(o.stop).unwrap_or(best) as f64;
            let amount: f64 = own.iter().map(|o| o.left() as f64 * price(o)).sum();
            let opens = (qty - p.position.closing(side)).max(0) as f64;
            amount * p.unit() * opens / qty.max(1) as f64
        };
        let both = |p| of(p, Side::Buy) + of(p, Side::Sell);
        self.places.values().map(both).sum()
    }
    /// Marchés à garder ouverts.
    pub fn busy(&self) -> Vec<String> {
        let has_algo = |s: &str| {
            let running = |a: &&Algo| a.phase == Phase::Running && a.symbol == s;
            self.ledger.algos.iter().any(|a| running(&a))
        };
        let busy = |p: &&Place| p.is_busy() || has_algo(&p.symbol);
        self.places
            .values()
            .filter(busy)
            .map(|p| p.symbol.clone())
            .collect()
    }

    /* ---------- Marché ---------- */

    /// Le compte découvre ou retrouve un marché.
    pub fn meet(&mut self, m: &Instrument, depth: Option<Depth>, last: Option<&Trade>) {
        // Un marché sans ordre ni position ne reste que s'il sert à un algorithme de la liste.
        let algos = &self.ledger.algos;
        self.places
            .retain(|s, p| p.is_busy() || algos.iter().any(|a| a.symbol == *s));
        let new = || Place::new(&m.symbol, m.price, m.qty);
        let place = self.places.entry(m.symbol.clone()).or_insert_with(new);
        place.rescale(m.price, m.qty);
        place.meet(depth, last);
    }
    pub fn cut(&mut self, symbol: &str) {
        if let Some(p) = self.places.get_mut(symbol) {
            p.cut();
        }
    }
    pub fn reconcile(&mut self, symbol: &str, bars: &[Span], now: i64) {
        if let Some(p) = self.places.get_mut(symbol) {
            p.reconcile(&mut self.ledger, bars, now);
        }
        self.guard(now);
    }
    /// Avant chaque événement, et plusieurs fois par seconde s'il n'y en a pas.
    pub fn on_time(&mut self, symbol: &str, now: i64, depth: Option<Depth>) {
        if let Some(p) = self.places.get_mut(symbol) {
            p.on_time(&mut self.ledger, now, depth);
            if let (Some(d), None) = (depth, p.cut_ns) {
                p.meet(Some(d), None);
                self.advance(symbol, now);
            }
        }
        self.guard(now);
    }
    pub fn on_book(&mut self, symbol: &str, depth: Depth, now: i64) {
        if let Some(p) = self.places.get_mut(symbol) {
            p.on_book(&mut self.ledger, depth, now);
        }
    }
    pub fn on_trade(&mut self, symbol: &str, t: &Trade, depth: Option<Depth>) {
        if let Some(p) = self.places.get_mut(symbol) {
            for a in &mut self.ledger.algos {
                if a.phase == Phase::Running && a.symbol == symbol {
                    a.on_trade(t.price.0, t.qty.0);
                }
            }
            p.on_trade(&mut self.ledger, t, depth);
        }
        self.guard(t.meta.ts_received_ns);
    }

    /// Nouveau jour, fin d'une pause, perte du jour, liquidation.
    fn guard(&mut self, now: i64) {
        let equity = self.equity();
        self.ledger.turn(now, equity);
        if self
            .lock
            .as_ref()
            .is_some_and(|l| l.until_ns.is_some_and(|end| end <= now))
        {
            self.lock = None;
            self.ledger.note(Entry::new("unlocked"), now);
        }
        let exposure = self.exposure();
        if exposure > 0.0 && equity <= exposure * MAINTENANCE {
            if self.lock.as_ref().is_none_or(|l| l.code != "liquidation") {
                self.flatten(Origin::Liquidation, now);
                self.hold("liquidation", None, now);
            }
            return;
        }
        let limits = self.ledger.settings.limits;
        if self.lock.is_none() && equity - self.ledger.day_start <= -limits.daily_loss {
            if limits.closes {
                self.flatten(Origin::Panic, now);
            }
            let midnight = (now.div_euclid(DAY_NS) + 1) * DAY_NS;
            self.hold("dailyLoss", Some(midnight), now);
        }
    }
    fn hold(&mut self, code: &str, until_ns: Option<i64>, now: i64) {
        let mut line = Entry::new("locked");
        line.detail = Some(code.to_owned());
        self.ledger.note(line, now);
        self.lock = Some(Lock {
            code: code.to_owned(),
            until_ns,
        });
    }
    /// Annule tous les ordres et ferme toutes les positions au marché.
    fn flatten(&mut self, origin: Origin, now: i64) {
        for a in &mut self.ledger.algos {
            if matches!(a.phase, Phase::Running | Phase::Paused) {
                a.phase = Phase::Stopped;
            }
        }
        let active_ns = self.ledger.arrives(now);
        for p in self.places.values_mut() {
            recall_waiting(p, active_ns);
            let qty = p.position.qty;
            if qty == 0 {
                continue;
            }
            let side = if qty > 0 { Side::Sell } else { Side::Buy };
            let order = Order {
                reduce_only: true,
                origin,
                active_ns,
                decided: p.quote.middle(),
                ..Order::new(self.ledger.id(), side, qty.abs(), now)
            };
            sent(&mut self.ledger, p, order, now);
        }
    }

    /* ---------- Demandes ---------- */

    /// Exécute une demande ; rend les numéros des ordres créés.
    pub fn act(&mut self, action: Action, now: i64) -> Result<Vec<u64>, Refusal> {
        let done = self.obey(action, now);
        if let Err(why) = &done {
            let mut line = Entry::new("refused");
            line.detail = Some(why.to_string());
            self.ledger.note(line, now);
        }
        done
    }
    fn obey(&mut self, action: Action, now: i64) -> Result<Vec<u64>, Refusal> {
        let active_ns = self.ledger.arrives(now);
        match action {
            Action::Submit { orders, linked } => return self.submit(&orders, linked, now),
            Action::Change {
                id,
                limit,
                stop,
                qty,
            } => {
                let p = self.holder(id)?;
                let limit = limit.map(|v| nearest(&p.price, v));
                let stop = stop.map(|v| nearest(&p.price, v));
                let qty = qty.map(|v| steps(&p.qty, v));
                if [limit, stop].iter().flatten().any(|v| *v <= 0) || qty.is_some_and(|q| q <= 0) {
                    return Err(Refusal::Price);
                }
                let change = Change {
                    active_ns,
                    cancel: false,
                    qty,
                    limit,
                    stop,
                };
                p.ask(id, change);
            }
            Action::Cancel { id } => {
                self.holder(id)?.ask(id, cancel(active_ns));
            }
            Action::CancelAll { symbol } => {
                let is_asked = |p: &&mut Place| symbol.as_ref().is_none_or(|s| *s == p.symbol);
                for p in self.places.values_mut().filter(is_asked) {
                    recall_waiting(p, active_ns);
                }
            }
            Action::Close { key, symbol, share } => {
                let p = self.places.get(&symbol).ok_or(Refusal::Market)?;
                let held = p.position.qty.abs();
                let qty = if share >= 1.0 {
                    held
                } else {
                    ((held as f64 * share).floor() as i64).max(1)
                };
                if held == 0 || !positive(share) {
                    return Err(Refusal::Position);
                }
                let order = NewOrder {
                    reduce_only: true,
                    ..market(key, p, qty)
                };
                return self.submit(&[order], false, now);
            }
            Action::Reverse { key, symbol } => {
                let p = self.places.get(&symbol).ok_or(Refusal::Market)?;
                let held = p.position.qty.abs();
                if held == 0 {
                    return Err(Refusal::Position);
                }
                let order = market(key, p, held * 2);
                return self.submit(&[order], false, now);
            }
            Action::BreakEven { symbol } => {
                let p = self.places.get_mut(&symbol).ok_or(Refusal::Market)?;
                let entry = p.position.entry;
                let is_stop = |o: &&Order| o.role == Role::Protection && o.is_alive();
                let stops: Vec<_> = p
                    .orders
                    .iter()
                    .filter(is_stop)
                    .map(|o| (o.id, o.side))
                    .collect();
                if stops.is_empty() {
                    return Err(Refusal::Position);
                }
                for (id, side) in stops {
                    let at = if side == Side::Sell {
                        entry.ceil()
                    } else {
                        entry.floor()
                    };
                    let change = Change {
                        active_ns,
                        cancel: false,
                        qty: None,
                        limit: None,
                        stop: Some(at as i64),
                    };
                    p.ask(id, change);
                }
            }
            Action::Panic => {
                self.flatten(Origin::Panic, now);
                self.hold("panic", None, now);
            }
            Action::Pause { minutes } => {
                if !(1.0..=10_080.0).contains(&minutes) {
                    return Err(Refusal::Settings);
                }
                self.hold("pause", Some(now + (minutes * 6e10) as i64), now);
            }
            Action::Unlock => {
                self.lock = None;
                self.ledger.note(Entry::new("unlocked"), now);
            }
            Action::Configure { settings } => {
                if !settings.is_valid() {
                    return Err(Refusal::Settings);
                }
                self.ledger.settings = settings;
                self.ledger.note(Entry::new("settings"), now);
            }
            Action::Reset => {
                let (rank, next) = (self.ledger.rank, self.ledger.next);
                *self = Self::new(self.ledger.settings, now);
                // Les rangs continuent : l'interface sait que ce qu'elle garde est périmé.
                (self.ledger.rank, self.ledger.next) = (rank, next);
                let mut line = Entry::new("reset");
                line.amount = Some(self.ledger.cash);
                self.ledger.note(line, now);
            }
            Action::StartAlgo { algo } => return self.start(&algo, &[], now),
            Action::PauseAlgo { id } => {
                let a = self.algo(id, Phase::Running)?;
                (a.phase, a.paused_ns) = (Phase::Paused, now);
                self.recall(id, active_ns);
            }
            Action::ResumeAlgo { id } => self.algo(id, Phase::Paused)?.resume(now),
            Action::StopAlgo { id } => {
                let found = self.ledger.algos.iter_mut().find(|a| a.id == id);
                found.ok_or(Refusal::Unknown)?.phase = Phase::Stopped;
                self.recall(id, active_ns);
            }
        }
        Ok(Vec::new())
    }

    fn holder(&mut self, id: u64) -> Result<&mut Place, Refusal> {
        let has = |p: &&mut Place| p.orders.iter().any(|o| o.id == id && o.is_alive());
        self.places.values_mut().find(has).ok_or(Refusal::Unknown)
    }
    fn algo(&mut self, id: u32, phase: Phase) -> Result<&mut Algo, Refusal> {
        let found = self
            .ledger
            .algos
            .iter_mut()
            .find(|a| a.id == id && a.phase == phase);
        found.ok_or(Refusal::Unknown)
    }
    /// Annule les ordres d'un algorithme.
    fn recall(&mut self, algo: u32, active_ns: i64) {
        for p in self.places.values_mut() {
            let own = p.orders.iter().filter(|o| o.origin == Origin::Algo(algo));
            for id in own.map(|o| o.id).collect::<Vec<_>>() {
                p.ask(id, cancel(active_ns));
            }
        }
    }

    pub fn submit(
        &mut self,
        wanted: &[NewOrder],
        linked: bool,
        now: i64,
    ) -> Result<Vec<u64>, Refusal> {
        let first = wanted.first().ok_or(Refusal::Quantity)?;
        // Un envoi répété, après une réponse perdue, ne crée rien de neuf.
        if let Some((_, ids)) = self.keys.iter().find(|(k, _)| *k == first.key) {
            return Ok(ids.clone());
        }
        while self.recent.front().is_some_and(|t| now - t >= SECOND_NS) {
            self.recent.pop_front();
        }
        let limits = self.ledger.settings.limits;
        if self.recent.len() + wanted.len() > limits.per_second as usize {
            return Err(Refusal::Rate);
        }
        let alive: usize = self.places.values().map(|p| p.orders.len()).sum();
        if alive + wanted.len() > MOST_ORDERS {
            return Err(Refusal::Count);
        }
        let group = (linked && wanted.len() > 1).then(|| self.ledger.id());
        let active_ns = self.ledger.arrives(now);
        let mut ready = Vec::new();
        // Deux ordres liés ne comptent qu'une fois dans l'exposition.
        let mut more = 0.0f64;
        for w in wanted {
            let place = self.places.get(&w.symbol).ok_or(Refusal::Market)?;
            let (order, amount) = check(place, w)?;
            let closes = place.position.closing(order.side);
            if order.reduce_only && closes == 0 {
                return Err(Refusal::Position);
            }
            if !order.reduce_only && closes < order.qty {
                if self.lock.is_some() {
                    return Err(Refusal::Locked);
                }
                if self.day_result() <= -limits.daily_loss {
                    return Err(Refusal::DailyLoss);
                }
                let part = |q: i64| amount * q.max(0) as f64 / order.qty as f64;
                if part(order.qty - closes) > limits.order {
                    return Err(Refusal::Size);
                }
                // Ce qui ferme libère autant d'exposition que ce qui rouvre en prend.
                let grows = part(order.qty - 2 * closes);
                more = if linked {
                    more.max(grows)
                } else {
                    more + grows
                };
            }
            ready.push((w.symbol.clone(), order));
        }
        let most = limits.exposure * self.equity().max(0.0);
        if more > 0.0 && self.exposure() + self.waiting() + more > most {
            return Err(Refusal::Exposure);
        }
        let mut ids = Vec::new();
        for (symbol, order) in ready {
            let order = Order {
                id: self.ledger.id(),
                group: group.or(order.group),
                sent_ns: now,
                active_ns,
                ..order
            };
            ids.push(order.id);
            self.recent.push_back(now);
            if let Some(p) = self.places.get_mut(&symbol) {
                sent(&mut self.ledger, p, order, now);
            }
        }
        if self.keys.len() == KEYS {
            self.keys.pop_front();
        }
        self.keys.push_back((first.key.clone(), ids.clone()));
        Ok(ids)
    }

    /* ---------- Algorithmes ---------- */

    /// `weights` : volume habituel de chaque tranche, pour un VWAP.
    pub fn start(&mut self, w: &NewAlgo, weights: &[f64], now: i64) -> Result<Vec<u64>, Refusal> {
        if self.keys.iter().any(|(k, _)| *k == w.key) {
            return Ok(Vec::new());
        }
        if self.lock.is_some() && !w.reduce_only {
            return Err(Refusal::Locked);
        }
        let is_open = |a: &&Algo| matches!(a.phase, Phase::Running | Phase::Paused);
        if self.ledger.algos.iter().filter(is_open).count() >= MOST_ALGOS {
            return Err(Refusal::Count);
        }
        let p = self.places.get(&w.symbol).ok_or(Refusal::Market)?;
        let arrival = p.quote.middle().ok_or(Refusal::Market)?;
        if !positive(w.qty) {
            return Err(Refusal::Quantity);
        }
        let qty = steps(&p.qty, w.qty);
        if qty as f64 * arrival * p.unit() < LEAST {
            return Err(Refusal::Small);
        }
        let is_iceberg = w.style == Style::Iceberg;
        let limit = w
            .limit
            .filter(|v| positive(*v))
            .map(|v| nearest(&p.price, v));
        let shown = w.shown.map_or(0, |v| steps(&p.qty, v));
        let share = w.share.unwrap_or(0.0);
        let is_sound = match w.style {
            Style::Iceberg => limit.is_some() && shown > 0,
            Style::Share => (0.0001..=0.5).contains(&share) && (1.0..=1440.0).contains(&w.minutes),
            Style::Twap | Style::Vwap => {
                (2..=500).contains(&w.slices) && (0.5..=1440.0).contains(&w.minutes)
            }
        };
        if !is_sound {
            return Err(Refusal::Algo);
        }
        let end_ns = if is_iceberg {
            i64::MAX
        } else {
            now + (w.minutes * 6e10) as i64
        };
        let id = self.ledger.algos.iter().map(|a| a.id).max().unwrap_or(0) + 1;
        if self.ledger.algos.len() >= KEPT_ALGOS {
            let algos = &mut self.ledger.algos;
            if let Some(oldest) = algos.iter().position(|a| !is_open(&a)) {
                algos.remove(oldest);
            }
        }
        let even = vec![1.0; w.slices as usize];
        let is_curve = weights.len() == even.len() && weights.iter().all(|v| *v > 0.0);
        let shares = if is_curve { weights } else { &even };
        self.ledger.algos.push(Algo {
            id,
            symbol: w.symbol.clone(),
            side: w.side,
            style: w.style,
            qty,
            passive: w.passive,
            reduce_only: w.reduce_only,
            limit,
            shown,
            share,
            start_ns: now,
            end_ns,
            plan: match w.style {
                Style::Twap | Style::Vwap => plan(now, end_ns, shares, u64::from(id) ^ now as u64),
                _ => Vec::new(),
            },
            phase: Phase::Running,
            reason: None,
            paused_ns: 0,
            filled: 0,
            cost: 0.0,
            fees: 0.0,
            market_qty: 0.0,
            market_cost: 0.0,
            arrival: Some(arrival),
            slice: 0,
            sent_ns: i64::MIN / 2,
            track: vec![(now, 0.0)],
        });
        self.keys.push_back((w.key.clone(), Vec::new()));
        let mut line = Entry::new("algo").of(&w.symbol, None);
        line.qty = Some(w.qty * w.side.sign() as f64);
        line.detail = Some(id.to_string());
        self.ledger.note(line, now);
        Ok(Vec::new())
    }

    fn advance(&mut self, symbol: &str, now: i64) {
        for k in 0..self.ledger.algos.len() {
            let a = &self.ledger.algos[k];
            if a.phase != Phase::Running || a.symbol != symbol {
                continue;
            }
            let origin = Origin::Algo(a.id);
            let Some(p) = self.places.get_mut(symbol) else {
                return;
            };
            let quote = p.quote;
            let own: Vec<_> = p
                .orders
                .iter()
                .filter(|o| o.origin == origin && o.is_alive())
                .collect();
            let working: i64 = own.iter().map(|o| o.left()).sum();
            let resting: Vec<u64> = own
                .iter()
                .filter(|o| o.change.is_none())
                .map(|o| o.id)
                .collect();
            if a.filled >= a.qty {
                self.ledger.algos[k].phase = Phase::Done;
                self.ledger.algos[k].follow(now);
                continue;
            }
            let (touch, far) = match a.side {
                Side::Buy => (quote.bid, quote.ask + quote.ask / 200),
                Side::Sell => (quote.ask, quote.bid - quote.bid / 200),
            };
            let slice = a.slice_at(now);
            if a.passive && a.style != Style::Iceberg && slice != a.slice {
                // La tranche est finie : ce qui attendait traverse l'écart.
                let limit = Some(a.limit.unwrap_or(far));
                let active_ns = self.ledger.arrives(now);
                for id in resting {
                    let change = Change {
                        active_ns,
                        cancel: false,
                        qty: None,
                        limit,
                        stop: None,
                    };
                    p.ask(id, change);
                }
            }
            let (price, step) = (p.price, p.qty);
            let missing = a.due(now, working) - a.filled - working;
            let is_late = now >= a.end_ns;
            let limit = match a.style {
                Style::Iceberg => a.limit,
                _ if a.passive && !is_late => Some(touch),
                _ => a.limit,
            };
            let order = NewOrder {
                key: format!("algo-{}-{}", a.id, now),
                symbol: symbol.to_owned(),
                side: a.side,
                kind: if limit.is_some() {
                    Kind::Limit
                } else {
                    Kind::Market
                },
                qty: step.to_f64(missing),
                limit: limit.map(|v| price.to_f64(v)),
                stop: None,
                trail: None,
                post_only: false,
                reduce_only: a.reduce_only,
                exits: None,
                origin,
            };
            // Un reste trop petit attend la tranche suivante, sauf s'il est le dernier.
            let amount = missing as f64 * quote.middle().unwrap_or(0.0) * p.unit();
            let is_ready = missing > 0 && self.ledger.algos[k].may_send(now);
            let answer = if !is_ready || (amount < LEAST && !is_late) {
                Ok(Vec::new())
            } else {
                self.ledger.algos[k].sent_ns = now;
                self.submit(&[order], false, now)
            };
            let a = &mut self.ledger.algos[k];
            a.slice = slice;
            a.follow(now);
            match answer {
                Ok(_) | Err(Refusal::Rate) => {}
                Err(Refusal::Small) if is_late => a.phase = Phase::Done,
                Err(why) => {
                    (a.phase, a.paused_ns, a.reason) = (Phase::Paused, now, Some(why.to_string()));
                }
            }
        }
    }

    /// Paie le financement ou les intérêts dus à cet instant. `next` : prochain paiement et son
    /// taux, en part du montant ; positif, il est payé par l'acheteur.
    pub fn carry(&mut self, symbol: &str, code: &str, next: Option<(i64, f64)>, now: i64) {
        let Some(p) = self.places.get_mut(symbol).filter(|p| p.position.qty != 0) else {
            return;
        };
        if let Some((due, rate)) = p.carry
            && due <= now
        {
            let amount = p.exposure() * rate * p.position.qty.signum() as f64;
            p.pay(&mut self.ledger, code, amount, now);
            p.carry = None;
        }
        // Le taux change jusqu'au paiement : le dernier lu avant l'heure est celui qui compte.
        if let Some(n) = next.filter(|(due, _)| *due > now) {
            p.carry = Some(n);
        }
    }
}

/// Annule ce qui attend sur un marché. Un ordre au marché déjà parti ne se rattrape pas.
fn recall_waiting(p: &mut Place, active_ns: i64) {
    let waits = p.orders.iter().filter(|o| o.kind != Kind::Market);
    for id in waits.map(|o| o.id).collect::<Vec<_>>() {
        p.ask(id, cancel(active_ns));
    }
}
fn cancel(active_ns: i64) -> Change {
    Change {
        active_ns,
        cancel: true,
        qty: None,
        limit: None,
        stop: None,
    }
}
/// Ordre au marché qui va contre la position.
fn market(key: String, p: &Place, qty: i64) -> NewOrder {
    NewOrder {
        key,
        symbol: p.symbol.clone(),
        side: if p.position.qty > 0 {
            Side::Sell
        } else {
            Side::Buy
        },
        kind: Kind::Market,
        qty: p.qty.to_f64(qty),
        limit: None,
        stop: None,
        trail: None,
        post_only: false,
        reduce_only: false,
        exits: None,
        origin: Origin::Ticket,
    }
}
fn sent(l: &mut Ledger, p: &mut Place, order: Order, now: i64) {
    let mut line = Entry::new("sent").of(&p.symbol, Some(order.id));
    line.price = order.limit.or(order.stop).map(|v| p.price.to_f64(v));
    line.qty = Some(p.qty.to_f64(order.qty) * order.side.sign() as f64);
    l.note(line, now);
    p.orders.push(order);
}

/// Vérifie une demande et la convertit en pas ; rend aussi son montant en dollars.
fn check(p: &Place, w: &NewOrder) -> Result<(Order, f64), Refusal> {
    if p.cut_ns.is_some() {
        return Err(Refusal::Market);
    }
    p.quote.middle().ok_or(Refusal::Market)?;
    if !positive(w.qty) {
        return Err(Refusal::Quantity);
    }
    let qty = steps(&p.qty, w.qty);
    if qty == 0 {
        return Err(Refusal::Quantity);
    }
    let tick = |v: Option<f64>| match v {
        None => Ok(None),
        Some(v) if positive(v) && nearest(&p.price, v) > 0 => Ok(Some(nearest(&p.price, v))),
        Some(_) => Err(Refusal::Price),
    };
    let (limit, stop, trail) = (tick(w.limit)?, tick(w.stop)?, tick(w.trail)?);
    let is_complete = match w.kind {
        Kind::Market => true,
        Kind::Limit => limit.is_some(),
        Kind::Stop => stop.is_some(),
        Kind::StopLimit => limit.is_some() && stop.is_some(),
        Kind::Trailing => trail.is_some(),
    };
    if !is_complete {
        return Err(Refusal::Price);
    }
    let best = match w.side {
        Side::Buy => p.quote.ask,
        Side::Sell => p.quote.bid,
    };
    let reference = match w.kind {
        Kind::Limit | Kind::StopLimit => limit,
        Kind::Stop => stop,
        _ => None,
    }
    .unwrap_or(best);
    let amount = qty as f64 * reference as f64 * p.unit();
    // Fermer un reste minuscule est toujours permis.
    if amount < LEAST && p.position.closing(w.side) == 0 {
        return Err(Refusal::Small);
    }
    let exits = w.exits.as_ref().map(|e| exits(p, e, w.side, reference));
    let order = Order {
        kind: w.kind,
        limit: limit.filter(|_| matches!(w.kind, Kind::Limit | Kind::StopLimit)),
        stop: stop.filter(|_| w.kind.waits_for_price()),
        trail: trail.filter(|_| w.kind == Kind::Trailing),
        post_only: w.post_only,
        reduce_only: w.reduce_only,
        exits: exits.transpose()?.filter(|e| !e.is_empty()),
        origin: w.origin,
        decided: p.quote.middle(),
        ..Order::new(0, w.side, qty, 0)
    };
    Ok((order, amount))
}
/// Sorties d'une entrée : le stop d'un côté, les objectifs de l'autre.
fn exits(p: &Place, e: &Exits, side: Side, entry: i64) -> Result<ExitTicks, Refusal> {
    let tick = |v: f64| {
        let t = nearest(&p.price, v);
        if positive(v) && t > 0 {
            Ok(t)
        } else {
            Err(Refusal::Exits)
        }
    };
    let stop = e.stop.map(tick).transpose()?;
    let trail = e.trail.map(tick).transpose()?;
    let break_even = e.break_even.map(tick).transpose()?;
    let targets: Vec<_> = e
        .targets
        .iter()
        .map(|t| Ok((tick(t.price)?, t.share)))
        .collect::<Result<_, _>>()?;
    let wins = |at: i64| at != entry && side.reaches(at, entry);
    let loses = |at: i64| at != entry && side.other().reaches(at, entry);
    let shares: f64 = targets.iter().map(|(_, s)| s).sum();
    let is_sound = stop.is_none_or(loses)
        && break_even.is_none_or(wins)
        && (break_even.is_none() || stop.is_some() || trail.is_some())
        && targets.len() <= 5
        && targets.iter().all(|(at, s)| wins(*at) && *s > 0.0)
        && shares <= 1.0001;
    if !is_sound {
        return Err(Refusal::Exits);
    }
    Ok(ExitTicks {
        stop,
        trail,
        break_even,
        targets,
        ..ExitTicks::default()
    })
}

/// Heure d'une ligne pour l'interface.
pub(crate) fn time(ns: i64) -> Option<f64> {
    (ns != i64::MAX).then(|| ms(ns))
}
