//! Le compte tel que l'interface le lit, en unités lisibles.

use serde::Serialize;

use crate::algo::{Phase, Style};
use crate::desk::{Desk, time};
use crate::ledger::{Entry, Execution, Finished, Round, Settings, ms};
use crate::order::{Kind, Origin, Role, Side, Stage};
use crate::place::Place;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Held {
    symbol: String,
    /// Positive : acheteur.
    qty: f64,
    entry: f64,
    /// Prix auquel elle se fermerait tout de suite.
    mark: f64,
    gain: f64,
    amount: f64,
    opened_ms: f64,
    stop: Option<f64>,
    first_stop: Option<f64>,
    worst: f64,
    best: f64,
    fees: f64,
    carry: f64,
    price_digits: u32,
    qty_digits: u32,
    /// Le marché n'est plus reçu : le prix est le dernier connu.
    is_cut: bool,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    id: u64,
    symbol: String,
    side: Side,
    kind: Kind,
    origin: Origin,
    role: Role,
    /// « sent », « working » ou « changing ».
    stage: &'static str,
    qty: f64,
    filled: f64,
    limit: Option<f64>,
    stop: Option<f64>,
    trail: Option<f64>,
    break_even: Option<f64>,
    reduce_only: bool,
    triggered: bool,
    group: Option<u64>,
    /// Quantité devant lui au même prix ; `None` : inconnue, ou sans objet.
    ahead: Option<f64>,
    sent_ms: f64,
    /// Sorties prévues à l'exécution : stop, puis objectifs.
    exits: Vec<f64>,
    price_digits: u32,
    qty_digits: u32,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    id: u32,
    symbol: String,
    side: Side,
    style: Style,
    phase: Phase,
    reason: Option<String>,
    qty: f64,
    filled: f64,
    average: Option<f64>,
    /// Prix moyen du marché depuis le départ, et milieu du carnet au départ.
    vwap: Option<f64>,
    arrival: Option<f64>,
    fees: f64,
    passive: bool,
    share: f64,
    shown: f64,
    limit: Option<f64>,
    start_ms: f64,
    end_ms: Option<f64>,
    /// Heure et part cumulée, prévues puis réalisées.
    plan: Vec<(f64, f64)>,
    track: Vec<(f64, f64)>,
    qty_digits: u32,
    price_digits: u32,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Locked {
    code: String,
    until_ms: Option<f64>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    rank: u64,
    settings: Settings,
    cash: f64,
    equity: f64,
    open: f64,
    day: f64,
    exposure: f64,
    lock: Option<Locked>,
    positions: Vec<Held>,
    orders: Vec<Shown>,
    algos: Vec<Run>,
    /// Lignes plus récentes que la demande.
    executions: Vec<Execution>,
    finished: Vec<Finished>,
    rounds: Vec<Round>,
    entries: Vec<Entry>,
}

fn held(p: &Place) -> Held {
    let long = p.position.qty > 0;
    let tick = p.price.to_f64(1);
    let price = |v: i64| p.price.to_f64(v);
    let stops = p.orders.iter().filter(|o| o.is_alive() && o.reduce_only);
    let stop = stops.filter_map(|o| o.stop).next();
    let r = &p.running;
    let (worst, best) = if long {
        (r.low, r.high)
    } else {
        (r.high, r.low)
    };
    Held {
        symbol: p.symbol.clone(),
        qty: p.qty.to_f64(p.position.qty),
        entry: p.position.entry * tick,
        mark: price(p.quote.exit(long)),
        gain: p.open_gain(),
        amount: p.exposure(),
        opened_ms: ms(r.opened_ns),
        stop: stop.map(price),
        first_stop: r.stop.map(price),
        worst: price(worst),
        best: price(best),
        fees: r.fees,
        carry: r.carry,
        price_digits: p.price.decimals(),
        qty_digits: p.qty.decimals(),
        is_cut: p.cut_ns.is_some(),
    }
}
fn orders(p: &Place) -> impl Iterator<Item = Shown> + '_ {
    let price = |v: i64| p.price.to_f64(v);
    let shown = move |o: &crate::order::Order| Shown {
        id: o.id,
        symbol: p.symbol.clone(),
        side: o.side,
        kind: o.kind,
        origin: o.origin,
        role: o.role,
        stage: match o.stage {
            _ if o.change.is_some() => "changing",
            Stage::Sent => "sent",
            _ => "working",
        },
        qty: p.qty.to_f64(o.qty),
        filled: p.qty.to_f64(o.filled),
        limit: o.limit.map(price),
        stop: o.stop.map(price),
        trail: o.trail.map(price),
        break_even: o.break_even.map(price),
        reduce_only: o.reduce_only,
        triggered: o.triggered,
        group: o.group,
        ahead: (o.rests() && o.ahead != i64::MAX).then(|| p.qty.to_f64(o.ahead)),
        sent_ms: ms(o.sent_ns),
        exits: o.exits.iter().flat_map(|e| e.prices()).map(price).collect(),
        price_digits: p.price.decimals(),
        qty_digits: p.qty.decimals(),
    };
    p.orders.iter().filter(|o| o.is_alive()).map(shown)
}

impl Desk {
    /// Tout le compte, avec les seules lignes plus récentes que `after`.
    pub fn view(&self, after: u64) -> Account {
        let l = &self.ledger;
        // Un compte remis à zéro garde ses rangs ; un autre compte peut en avoir de plus petits.
        let after = if after > l.rank { 0 } else { after };
        let equity = self.equity();
        let run = |a: &crate::algo::Algo| {
            let p = self.places.get(&a.symbol)?;
            let tick = p.price.to_f64(1);
            Some(Run {
                id: a.id,
                symbol: a.symbol.clone(),
                side: a.side,
                style: a.style,
                phase: a.phase,
                reason: a.reason.clone(),
                qty: p.qty.to_f64(a.qty),
                filled: p.qty.to_f64(a.filled),
                average: (a.filled > 0).then(|| a.cost / a.filled as f64 * tick),
                vwap: (a.market_qty > 0.0).then(|| a.market_cost / a.market_qty * tick),
                arrival: a.arrival.map(|v| v * tick),
                fees: a.fees,
                passive: a.passive,
                share: a.share,
                shown: p.qty.to_f64(a.shown),
                limit: a.limit.map(|v| p.price.to_f64(v)),
                start_ms: ms(a.start_ns),
                end_ms: time(a.end_ns),
                plan: a.plan.iter().map(|(at, s)| (ms(*at), *s)).collect(),
                track: a.track.iter().map(|(at, s)| (ms(*at), *s)).collect(),
                qty_digits: p.qty.decimals(),
                price_digits: p.price.decimals(),
            })
        };
        Account {
            rank: l.rank,
            settings: l.settings,
            cash: l.cash,
            equity,
            open: equity - l.cash,
            day: self.day_result(),
            exposure: self.exposure(),
            lock: self.lock.as_ref().map(|k| Locked {
                code: k.code.clone(),
                until_ms: k.until_ns.map(ms),
            }),
            positions: self
                .places
                .values()
                .filter(|p| p.position.qty != 0)
                .map(held)
                .collect(),
            orders: self.places.values().flat_map(orders).collect(),
            algos: l.algos.iter().filter_map(run).collect(),
            executions: l
                .executions
                .iter()
                .filter(|e| e.rank > after)
                .cloned()
                .collect(),
            finished: l
                .finished
                .iter()
                .filter(|e| e.rank > after)
                .cloned()
                .collect(),
            rounds: l
                .rounds
                .iter()
                .filter(|e| e.rank > after)
                .cloned()
                .collect(),
            entries: l
                .entries
                .iter()
                .filter(|e| e.rank > after)
                .cloned()
                .collect(),
        }
    }
}
