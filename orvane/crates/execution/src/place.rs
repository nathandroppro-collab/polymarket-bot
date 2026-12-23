//! Un marché du compte : ses ordres, sa position, et leur exécution contre le vrai carnet.
//!
//! Les ordres simulés n'existent pas dans le carnet de la bourse. Chaque hypothèse est donc
//! prise du côté défavorable : voir la décision 0016.

use orvane_book::Book;
use orvane_core::{Aggressor, Level, Price, Scale, Trade};
use serde::{Deserialize, Serialize};

use crate::ledger::{Entry, Execution, Finished, Ledger, Round, ms};
use crate::order::{Change, End, Kind, Order, Origin, Role, Side, Stage};

/// Ce qu'on vient de prendre à un prix n'y est pas compté deux fois pendant ce temps.
const EATEN_NS: i64 = 1_000_000_000;

mod text {
    use orvane_core::Scale;
    use serde::{Deserialize, Deserializer, Serializer, de::Error};
    pub fn serialize<S: Serializer>(s: &Scale, out: S) -> Result<S::Ok, S::Error> {
        out.serialize_str(&s.step_text())
    }
    pub fn deserialize<'a, D: Deserializer<'a>>(from: D) -> Result<Scale, D::Error> {
        Scale::from_step(&String::deserialize(from)?).map_err(D::Error::custom)
    }
}

/// Carnet d'un marché, et l'heure de sa dernière mise à jour.
#[derive(Debug, Clone, Copy)]
pub struct Depth<'a> {
    pub book: &'a Book,
    pub ts_ns: i64,
}
impl Depth<'_> {
    /// Quantité affichée à ce prix ; au-delà de ce que la bourse montre, elle est inconnue.
    fn waiting(&self, price: i64) -> i64 {
        match self.book.extremes() {
            Some((low, high)) if (low.0..=high.0).contains(&price) => {
                self.book.resting(Price(price)).0
            }
            _ => i64::MAX,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct Quote {
    pub bid: i64,
    pub ask: i64,
    pub last: i64,
    book_ns: i64,
    trade_ns: i64,
}
impl Quote {
    pub fn middle(&self) -> Option<f64> {
        (self.bid > 0 && self.ask > 0).then(|| (self.bid + self.ask) as f64 / 2.0)
    }
    /// Prix auquel une position se fermerait tout de suite.
    pub fn exit(&self, long: bool) -> i64 {
        let best = if long { self.bid } else { self.ask };
        if best > 0 { best } else { self.last }
    }
}

/// Trade en cours : de l'ouverture à la fermeture de la position.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct Running {
    pub opened_ns: i64,
    entry_qty: i64,
    entry_cost: f64,
    exit_qty: i64,
    exit_cost: f64,
    gain: f64,
    pub fees: f64,
    pub carry: f64,
    pub stop: Option<i64>,
    pub low: i64,
    pub high: i64,
    estimated: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct Position {
    /// Positif : acheteur. En pas de quantité.
    pub qty: i64,
    /// Prix moyen d'entrée, en ticks.
    pub entry: f64,
}
impl Position {
    /// Quantité qu'un ordre de ce côté peut fermer.
    pub fn closing(&self, side: Side) -> i64 {
        if self.qty.signum() == -side.sign() {
            self.qty.abs()
        } else {
            0
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Place {
    pub symbol: String,
    #[serde(with = "text")]
    pub price: Scale,
    #[serde(with = "text")]
    pub qty: Scale,
    pub orders: Vec<Order>,
    pub position: Position,
    pub running: Running,
    pub quote: Quote,
    /// Dernier instant où le marché était suivi sans trou.
    seen_ns: i64,
    /// Le marché a été perdu de vue à cet instant : la suite est à reconstituer.
    pub cut_ns: Option<i64>,
    /// Prochain paiement du financement ou des intérêts, et son taux.
    pub carry: Option<(i64, f64)>,
    #[serde(skip)]
    eaten: Vec<(i64, i64, i64)>,
}

/// Une barre passée, en ticks.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Span {
    pub start_ns: i64,
    pub end_ns: i64,
    pub open: i64,
    pub high: i64,
    pub low: i64,
}

#[derive(Debug, Clone, Copy)]
struct How {
    maker: bool,
    estimated: bool,
}
const TAKES: How = How {
    maker: false,
    estimated: false,
};
const RESTS: How = How {
    maker: true,
    estimated: false,
};

/// Passage de reconstitution d'une barre : d'abord les stops, puis les limites, enfin les stops
/// posés pendant la barre.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Pass {
    Stops,
    Limits,
    NewStops,
}

impl Place {
    pub fn new(symbol: &str, price: Scale, qty: Scale) -> Self {
        Self {
            symbol: symbol.to_owned(),
            price,
            qty,
            orders: Vec::new(),
            position: Position::default(),
            running: Running::default(),
            quote: Quote::default(),
            seen_ns: 0,
            cut_ns: None,
            carry: None,
            eaten: Vec::new(),
        }
    }

    /// La bourse a changé ses pas de cotation : ce qui est en cours est converti.
    pub fn rescale(&mut self, price: Scale, qty: Scale) {
        if (self.price, self.qty) == (price, qty) {
            return;
        }
        let p = self.price.to_f64(1) / price.to_f64(1);
        let q = self.qty.to_f64(1) / qty.to_f64(1);
        let to = |v: i64, k: f64| (v as f64 * k).round() as i64;
        for o in &mut self.orders {
            for v in [&mut o.qty, &mut o.filled, &mut o.passive] {
                *v = to(*v, q);
            }
            let prices = [&mut o.limit, &mut o.stop, &mut o.trail, &mut o.break_even];
            for v in prices.into_iter().flatten() {
                *v = to(*v, p);
            }
            o.cost *= p * q;
            o.change = None;
            if let Some(e) = &mut o.exits {
                let prices = [&mut e.stop, &mut e.trail, &mut e.break_even];
                for v in prices.into_iter().flatten() {
                    *v = to(*v, p);
                }
                e.targets.iter_mut().for_each(|t| t.0 = to(t.0, p));
                e.given.iter_mut().for_each(|g| *g = to(*g, q));
            }
        }
        self.position.qty = to(self.position.qty, q);
        self.position.entry *= p;
        let r = &mut self.running;
        (r.entry_qty, r.exit_qty) = (to(r.entry_qty, q), to(r.exit_qty, q));
        (r.entry_cost, r.exit_cost) = (r.entry_cost * p * q, r.exit_cost * p * q);
        (r.low, r.high) = (to(r.low, p), to(r.high, p));
        r.stop = r.stop.map(|v| to(v, p));
        self.quote = Quote::default();
        (self.price, self.qty) = (price, qty);
    }

    /// Un tick fois un pas, en dollars.
    pub fn unit(&self) -> f64 {
        self.price.to_f64(1) * self.qty.to_f64(1)
    }
    pub fn is_busy(&self) -> bool {
        self.position.qty != 0 || self.orders.iter().any(Order::is_alive)
    }
    /// Gain latent, au prix auquel la position se fermerait.
    pub fn open_gain(&self) -> f64 {
        let Position { qty, entry } = self.position;
        if qty == 0 {
            return 0.0;
        }
        (self.quote.exit(qty > 0) as f64 - entry) * qty as f64 * self.unit()
    }
    /// Montant de la position, toujours positif.
    pub fn exposure(&self) -> f64 {
        let price = self.quote.exit(self.position.qty > 0) as f64;
        self.position.qty.abs() as f64 * price * self.unit()
    }

    /* ---------- Ce que dit le marché ---------- */

    /// Appelé avant chaque événement, et régulièrement s'il n'y en a pas : les ordres arrivés
    /// entre-temps s'exécutent contre le carnet d'à présent.
    pub fn on_time(&mut self, l: &mut Ledger, now: i64, depth: Option<Depth>) {
        let depth = depth.filter(|_| self.cut_ns.is_none());
        self.changes(l, now, depth);
        if let Some(d) = depth {
            self.seen_ns = self.seen_ns.max(now);
            for i in 0..self.orders.len() {
                let o = &self.orders[i];
                if o.stage == Stage::Sent && o.active_ns <= now {
                    self.arrive(l, i, now, d);
                }
            }
        }
        self.bury(l, now);
    }

    pub fn on_book(&mut self, l: &mut Ledger, depth: Depth, now: i64) {
        if self.cut_ns.is_some() {
            return;
        }
        self.see(depth);
        for i in 0..self.orders.len() {
            let o = &mut self.orders[i];
            let (Some(limit), true) = (o.limit, o.rests()) else {
                continue;
            };
            // Les annulations sont supposées venir de derrière nous ; la file ne peut pourtant
            // pas être plus longue que ce qui est affiché.
            o.ahead = o.ahead.min(depth.waiting(limit));
            let is_crossed = match o.side {
                Side::Buy => self.quote.ask <= limit,
                Side::Sell => self.quote.bid >= limit,
            };
            if is_crossed {
                let parts = self.walk(depth, i, Some(limit), now);
                let at_limit: Vec<_> = parts.into_iter().map(|(_, q)| (limit, q)).collect();
                self.fill(l, i, &at_limit, RESTS, now, Some(depth));
            }
        }
        self.bury(l, now);
    }

    pub fn on_trade(&mut self, l: &mut Ledger, t: &Trade, depth: Option<Depth>) {
        let (p, now) = (t.price.0, t.meta.ts_received_ns);
        self.quote.last = p;
        self.quote.trade_ns = now;
        if self.cut_ns.is_some() {
            return;
        }
        if self.position.qty != 0 {
            self.running.low = self.running.low.min(p);
            self.running.high = self.running.high.max(p);
        }
        // Ce que nos ordres plus anciens ont déjà pris de cette transaction.
        let mut used = 0;
        for i in 0..self.orders.len() {
            let o = &self.orders[i];
            if o.stage != Stage::Working {
                continue;
            }
            if o.kind.waits_for_price() && !o.triggered {
                self.follow(i, p, p);
                self.trigger_at(l, i, p, now, depth);
                continue;
            }
            let Some(limit) = o.limit else { continue };
            let (left, ahead) = (o.left(), o.ahead);
            let hits_us = match t.aggressor {
                Aggressor::Buy => o.side == Side::Sell,
                Aggressor::Sell => o.side == Side::Buy,
            };
            if p == limit && hits_us {
                let over = t.qty.0 - used - ahead;
                self.orders[i].ahead = (ahead - t.qty.0).max(0);
                if over > 0 {
                    let q = over.min(left);
                    used += q;
                    self.fill(l, i, &[(limit, q)], RESTS, now, depth);
                }
            } else if o.side.other().reaches(p, limit) {
                // Le marché a traité plus loin que notre prix : nous étions servis avant.
                self.fill(l, i, &[(limit, left)], RESTS, now, depth);
            }
        }
        self.bury(l, now);
    }

    fn see(&mut self, d: Depth) {
        if let (Some(b), Some(a)) = (d.book.best_bid(), d.book.best_ask()) {
            (self.quote.bid, self.quote.ask) = (b.price.0, a.price.0);
            self.quote.book_ns = d.ts_ns;
        }
    }
    /// Carnet et dernier cours d'un marché que le compte découvre.
    pub fn meet(&mut self, depth: Option<Depth>, last: Option<&Trade>) {
        if let Some(t) = last {
            self.quote.last = t.price.0;
            self.quote.trade_ns = t.meta.ts_received_ns;
        }
        if let Some(d) = depth {
            self.see(d);
        }
    }
    /// Le marché n'est plus reçu.
    pub fn cut(&mut self) {
        if self.cut_ns.is_none() && self.is_busy() {
            self.cut_ns = Some(self.seen_ns);
        }
        (self.quote.bid, self.quote.ask) = (0, 0);
    }

    /* ---------- Vie d'un ordre ---------- */

    fn arrive(&mut self, l: &mut Ledger, i: usize, now: i64, depth: Depth) {
        self.see(depth);
        let quote = self.quote;
        let o = &mut self.orders[i];
        // Un stop revenu à l'envoi faute de carnet garde les cours de sa première arrivée.
        o.arrived = o.arrived.or(quote.middle());
        o.touch = o.touch.or(Some(match o.side {
            Side::Buy => quote.ask,
            Side::Sell => quote.bid,
        }));
        o.stage = Stage::Working;
        match o.kind {
            Kind::Market => self.take(l, i, now, depth),
            Kind::Limit => self.rest(l, i, now, depth),
            _ if quote.last > 0 => {
                self.follow(i, quote.last, quote.last);
                self.trigger_at(l, i, quote.last, now, Some(depth));
            }
            _ => {}
        }
        let first = self.orders[i].stop.filter(|_| self.orders[i].reduce_only);
        self.running.stop = self.running.stop.or(first);
    }

    /// Prix d'un stop suiveur, et passage au prix d'entrée. Un stop n'avance que dans un sens.
    fn follow(&mut self, i: usize, low: i64, high: i64) {
        let entry = self.position.entry;
        let o = &mut self.orders[i];
        // Un stop de vente protège un acheteur : il suit le plus haut.
        let sells = o.side == Side::Sell;
        let best = if sells { high } else { low };
        let advance = |from: Option<i64>, to: i64| {
            Some(from.map_or(to, |s| if sells { s.max(to) } else { s.min(to) }))
        };
        if let Some(gap) = o.trail {
            o.stop = advance(o.stop, if sells { best - gap } else { best + gap });
        }
        if o.break_even
            .is_some_and(|b| o.side.other().reaches(best, b))
        {
            let at = if sells { entry.ceil() } else { entry.floor() };
            o.stop = advance(o.stop, at as i64);
            o.break_even = None;
        }
    }

    /// Déclenche un stop si ce cours l'atteint.
    fn trigger_at(&mut self, l: &mut Ledger, i: usize, p: i64, now: i64, depth: Option<Depth>) {
        let o = &mut self.orders[i];
        let Some(stop) = o.stop.filter(|s| o.side.reaches(p, *s)) else {
            return;
        };
        o.triggered = true;
        let mut line = Entry::new("triggered").of(&self.symbol, Some(o.id));
        line.price = Some(self.price.to_f64(stop));
        l.note(line, now);
        let keeps_limit = o.kind == Kind::StopLimit;
        match depth {
            Some(d) if keeps_limit => self.rest(l, i, now, d),
            Some(d) => self.take(l, i, now, d),
            // Sans carnet, l'ordre part dès son retour.
            None => {
                o.stage = Stage::Sent;
                o.kind = if keeps_limit {
                    Kind::Limit
                } else {
                    Kind::Market
                };
            }
        }
    }

    /// Exécute tout de suite contre le carnet ; ce que la partie connue ne couvre pas est annulé.
    fn take(&mut self, l: &mut Ledger, i: usize, now: i64, depth: Depth) {
        let parts = self.walk(depth, i, None, now);
        self.fill(l, i, &parts, TAKES, now, Some(depth));
        let o = &mut self.orders[i];
        if o.is_alive() {
            o.stage = Stage::Done(End::Depth);
        }
    }

    /// Prend ce qui est à portée de sa limite, puis attend dans la file.
    fn rest(&mut self, l: &mut Ledger, i: usize, now: i64, depth: Depth) {
        let Some(limit) = self.orders[i].limit else {
            return;
        };
        let parts = self.walk(depth, i, Some(limit), now);
        if parts.is_empty() {
            self.orders[i].ahead = depth.waiting(limit);
        } else if self.orders[i].post_only {
            self.orders[i].stage = Stage::Done(End::WouldTake);
        } else {
            self.fill(l, i, &parts, TAKES, now, Some(depth));
            // Il ne reste personne d'autre à ce prix.
            self.orders[i].ahead = 0;
        }
    }

    /// Niveaux d'en face jusqu'à `limit`, moins ce qu'on vient d'y prendre.
    fn walk(&mut self, d: Depth, i: usize, limit: Option<i64>, now: i64) -> Vec<(i64, i64)> {
        self.eaten.retain(|(_, _, ns)| now - ns < EATEN_NS);
        let o = &self.orders[i];
        let mut left = o.left();
        // Une transaction plus récente que le carnet a déjà pris ses meilleurs prix.
        let worst = (self.quote.trade_ns > self.quote.book_ns).then_some(self.quote.last);
        let mut parts = Vec::new();
        let mut visit = |level: &Level| {
            let price = match (o.side, worst) {
                (Side::Buy, Some(w)) => level.price.0.max(w),
                (Side::Sell, Some(w)) => level.price.0.min(w),
                _ => level.price.0,
            };
            if left == 0 || limit.is_some_and(|most| !o.side.other().reaches(price, most)) {
                return false;
            }
            let used = self.eaten.iter().filter(|(p, ..)| *p == level.price.0);
            let q = (level.qty.0 - used.map(|(_, q, _)| q).sum::<i64>()).min(left);
            if q > 0 {
                left -= q;
                parts.push((level.price.0, price, q));
            }
            true
        };
        match o.side {
            Side::Buy => d.book.asks().take_while(&mut visit).for_each(drop),
            Side::Sell => d.book.bids().take_while(&mut visit).for_each(drop),
        }
        self.eaten
            .extend(parts.iter().map(|(level, _, q)| (*level, *q, now)));
        parts.into_iter().map(|(_, price, q)| (price, q)).collect()
    }

    /// Applique des exécutions à l'ordre, à la position et au capital.
    fn fill(
        &mut self,
        l: &mut Ledger,
        i: usize,
        parts: &[(i64, i64)],
        how: How,
        now: i64,
        depth: Option<Depth>,
    ) {
        let (side, reduce_only) = (self.orders[i].side, self.orders[i].reduce_only);
        let room = if reduce_only {
            self.position.closing(side)
        } else {
            i64::MAX
        };
        let mut left = self.orders[i].left().min(room);
        let fee = l.settings.fees.of(&self.symbol);
        let rate = if how.maker { fee.maker } else { fee.taker } / 100.0;
        let (mut total, mut cost, mut fees) = (0, 0.0, 0.0);
        for &(price, qty) in parts {
            let q = qty.min(left);
            left -= q;
            total += q;
            cost += price as f64 * q as f64;
            fees += self.settle(l, side, (price, q), rate, how, now);
        }
        let o = &mut self.orders[i];
        if total == 0 {
            if room == 0 {
                o.stage = Stage::Done(End::NoPosition);
            }
            return;
        }
        o.filled += total;
        o.cost += cost;
        o.fees += fees;
        if how.maker {
            o.passive += total;
        }
        // Un ordre qui ne fait que réduire s'arrête avec la position.
        if total == room {
            o.qty = o.filled;
        }
        if o.left() == 0 {
            o.stage = Stage::Done(End::Filled);
        }
        let (id, origin) = (o.id, o.origin);
        let execution = Execution {
            rank: 0,
            order: id,
            symbol: self.symbol.clone(),
            side,
            ms: ms(now),
            price: cost / total as f64 * self.price.to_f64(1),
            qty: self.qty.to_f64(total),
            fee: fees,
            maker: how.maker,
            estimated: how.estimated,
        };
        let mut line = Entry::new("filled").of(&self.symbol, Some(id));
        line.price = Some(execution.price);
        line.qty = Some(execution.qty * side.sign() as f64);
        line.amount = Some(fees);
        l.note(line, now);
        l.execution(execution);
        if let Origin::Algo(algo) = origin
            && let Some(a) = l.algos.iter_mut().find(|a| a.id == algo)
        {
            a.credit(total, cost, fees);
        }
        self.reduce_group(i, total);
        self.protect(l, i, now, depth);
    }

    /// Une exécution, prix et quantité, dans la position et le capital ; rend ses frais.
    fn settle(
        &mut self,
        l: &mut Ledger,
        side: Side,
        (price, qty): (i64, i64),
        rate: f64,
        how: How,
        now: i64,
    ) -> f64 {
        if qty <= 0 {
            return 0.0;
        }
        let unit = self.unit();
        let p = price as f64;
        let fee = |q: i64| p * q as f64 * unit * rate;
        l.cash -= fee(qty);
        let closed = self.position.closing(side).min(qty);
        if closed > 0 {
            let way = self.position.qty.signum() as f64;
            let gain = (p - self.position.entry) * way * closed as f64 * unit;
            l.cash += gain;
            self.position.qty += side.sign() * closed;
            let r = &mut self.running;
            r.exit_qty += closed;
            r.exit_cost += p * closed as f64;
            r.gain += gain;
            r.fees += fee(closed);
            r.estimated |= how.estimated;
            (r.low, r.high) = (r.low.min(price), r.high.max(price));
            if self.position.qty == 0 {
                self.close_round(l, way > 0.0, now);
            }
        }
        let opened = qty - closed;
        if opened > 0 {
            if self.position.qty == 0 {
                self.running = Running {
                    opened_ns: now,
                    low: price,
                    high: price,
                    ..Running::default()
                };
            }
            let before = self.position.qty.abs() as f64;
            let sum = self.position.entry * before + p * opened as f64;
            self.position.qty += side.sign() * opened;
            self.position.entry = sum / self.position.qty.abs() as f64;
            let r = &mut self.running;
            r.entry_qty += opened;
            r.entry_cost += p * opened as f64;
            r.fees += fee(opened);
            r.estimated |= how.estimated;
        }
        fee(qty)
    }

    fn close_round(&mut self, l: &mut Ledger, long: bool, now: i64) {
        let r = std::mem::take(&mut self.running);
        self.position = Position::default();
        self.carry = None;
        let tick = self.price.to_f64(1);
        let (worst, best) = if long {
            (r.low, r.high)
        } else {
            (r.high, r.low)
        };
        l.round(Round {
            rank: 0,
            symbol: self.symbol.clone(),
            long,
            opened_ms: ms(r.opened_ns),
            closed_ms: ms(now),
            qty: self.qty.to_f64(r.entry_qty),
            entry: r.entry_cost / r.entry_qty.max(1) as f64 * tick,
            exit: r.exit_cost / r.exit_qty.max(1) as f64 * tick,
            stop: r.stop.map(|s| self.price.to_f64(s)),
            fees: r.fees,
            carry: r.carry,
            result: r.gain - r.fees - r.carry,
            worst: self.price.to_f64(worst),
            best: self.price.to_f64(best),
            estimated: r.estimated,
        });
    }

    /// L'exécution d'un ordre réduit d'autant ceux de son groupe.
    fn reduce_group(&mut self, i: usize, qty: i64) {
        let me = &self.orders[i];
        let (Some(group), id, role) = (me.group, me.id, me.role) else {
            return;
        };
        let mut left = qty;
        // Quand un stop s'exécute, les objectifs les plus lointains cèdent d'abord.
        for o in self.orders.iter_mut().rev() {
            let is_mate = o.id != id && o.group == Some(group) && o.is_alive();
            if !is_mate || (role == Role::Target && o.role == Role::Target) {
                continue;
            }
            let cut = left.min(o.left());
            o.qty -= cut;
            if role == Role::Protection {
                left -= cut;
            }
            if o.left() == 0 {
                o.stage = Stage::Done(End::Replaced);
            }
        }
    }

    /// Pose ou agrandit les sorties d'une entrée, pour ce qui vient d'être exécuté.
    fn protect(&mut self, l: &mut Ledger, i: usize, now: i64, depth: Option<Depth>) {
        let (side, filled) = (self.orders[i].side.other(), self.orders[i].filled);
        let Some(e) = &mut self.orders[i].exits else {
            return;
        };
        let group = *e.group.get_or_insert_with(|| l.id());
        let wanted = e.wanted(filled);
        e.given.resize(wanted.len(), 0);
        let added: Vec<i64> = wanted.iter().zip(&e.given).map(|(w, g)| w - g).collect();
        e.given = wanted;
        let e = e.clone();
        for (leg, qty) in added.into_iter().enumerate().filter(|(_, q)| *q > 0) {
            let is_mine = |o: &&mut Order| {
                o.group == Some(group) && usize::from(o.leg) == leg && o.is_alive()
            };
            if let Some(o) = self.orders.iter_mut().find(is_mine) {
                o.qty += qty;
                continue;
            }
            let is_stop = leg == 0;
            let price = if is_stop {
                e.stop
            } else {
                Some(e.targets[leg - 1].0)
            };
            let order = Order {
                kind: match (is_stop, e.trail) {
                    (true, Some(_)) => Kind::Trailing,
                    (true, None) => Kind::Stop,
                    _ => Kind::Limit,
                },
                limit: price.filter(|_| !is_stop),
                stop: price.filter(|_| is_stop),
                trail: e.trail.filter(|_| is_stop),
                break_even: e.break_even.filter(|_| is_stop),
                reduce_only: true,
                group: Some(group),
                role: if is_stop {
                    Role::Protection
                } else {
                    Role::Target
                },
                leg: leg as u8,
                origin: Origin::Exit,
                stage: Stage::Working,
                ahead: match (depth, price) {
                    (Some(d), Some(p)) => d.waiting(p),
                    _ => i64::MAX,
                },
                decided: self.quote.middle(),
                arrived: self.quote.middle(),
                ..Order::new(l.id(), side, qty, now)
            };
            let mut line = Entry::new("exit").of(&self.symbol, Some(order.id));
            line.price = price.map(|p| self.price.to_f64(p));
            line.qty = Some(self.qty.to_f64(qty) * side.sign() as f64);
            l.note(line, now);
            self.orders.push(order);
            if is_stop {
                let last = self.quote.last;
                let k = self.orders.len() - 1;
                if last > 0 {
                    self.follow(k, last, last);
                }
                self.running.stop = self.running.stop.or(self.orders[k].stop);
            }
        }
    }

    /// Retire les ordres finis, et ceux qui n'ont plus rien à réduire.
    fn bury(&mut self, l: &mut Ledger, now: i64) {
        for o in self.orders.iter_mut().filter(|o| o.is_alive()) {
            if o.reduce_only && self.position.closing(o.side) == 0 {
                o.stage = Stage::Done(End::NoPosition);
            }
            if self.position.qty == 0
                && let Some(e) = &mut o.exits
            {
                // La suite de l'entrée ouvrira une autre position, avec ses propres sorties.
                e.group = None;
            }
        }
        if self.orders.iter().all(Order::is_alive) {
            return;
        }
        let (alive, gone) = std::mem::take(&mut self.orders)
            .into_iter()
            .partition(Order::is_alive);
        self.orders = alive;
        let gone: Vec<Order> = gone;
        for o in gone {
            let Stage::Done(end) = o.stage else { continue };
            if end != End::Filled {
                let mut line = Entry::new("ended").of(&self.symbol, Some(o.id));
                line.detail = Some(end.code().to_owned());
                line.qty = Some(self.qty.to_f64(o.left()));
                l.note(line, now);
            }
            l.finish(self.sum_up(&o, end, now));
        }
    }

    /// Bilan d'un ordre fini, en unités lisibles.
    fn sum_up(&self, o: &Order, end: End, now: i64) -> Finished {
        let tick = self.price.to_f64(1);
        let price = |p: Option<i64>| p.map(|p| self.price.to_f64(p));
        Finished {
            rank: 0,
            id: o.id,
            symbol: self.symbol.clone(),
            side: o.side,
            kind: o.kind,
            origin: o.origin,
            end,
            sent_ms: ms(o.sent_ns),
            arrived_ms: ms(o.active_ns),
            done_ms: ms(now),
            qty: self.qty.to_f64(o.qty),
            filled: self.qty.to_f64(o.filled),
            passive: o.passive as f64 / o.filled.max(1) as f64,
            limit: price(o.limit),
            stop: price(o.stop),
            decided: o.decided.map(|p| p * tick),
            arrived: o.arrived.map(|p| p * tick),
            touch: price(o.touch),
            average: o.average().map(|p| p * tick),
            fees: o.fees,
        }
    }

    /* ---------- Demandes ---------- */

    /// Demande une modification ou une annulation : elle met le même temps qu'un ordre.
    pub fn ask(&mut self, id: u64, change: Change) -> bool {
        let found = self.orders.iter_mut().find(|o| o.id == id && o.is_alive());
        found.map(|o| o.change = Some(change)).is_some()
    }

    fn changes(&mut self, l: &mut Ledger, now: i64, depth: Option<Depth>) {
        for i in 0..self.orders.len() {
            let o = &mut self.orders[i];
            let Some(c) = o.change.filter(|c| c.active_ns <= now) else {
                continue;
            };
            // Hors de vue du marché, seule une annulation peut encore se faire.
            if !o.is_alive() || !(c.cancel || depth.is_some()) {
                continue;
            }
            o.change = None;
            if c.cancel {
                o.stage = Stage::Done(End::Cancelled);
                continue;
            }
            let has_moved = c.limit.is_some_and(|p| o.limit != Some(p));
            o.qty = c.qty.unwrap_or(o.qty).max(o.filled);
            o.limit = c.limit.or(o.limit);
            if c.stop.is_some() {
                // Placé à la main, le stop ne passe plus seul au prix d'entrée.
                (o.stop, o.break_even) = (c.stop, None);
            }
            let mut line = Entry::new("changed").of(&self.symbol, Some(o.id));
            line.price = c.limit.or(c.stop).map(|p| self.price.to_f64(p));
            line.qty = c.qty.map(|q| self.qty.to_f64(q));
            l.note(line, now);
            if o.left() == 0 {
                o.stage = Stage::Done(End::Cancelled);
            } else if let (true, true, Some(d)) = (has_moved, o.rests(), depth) {
                // Un nouveau prix, une nouvelle place dans la file.
                self.see(d);
                self.rest(l, i, now, d);
            }
        }
    }

    /// Paie le financement ou les intérêts ; `amount` positif : à la charge du compte.
    pub fn pay(&mut self, l: &mut Ledger, code: &str, amount: f64, now: i64) {
        l.cash -= amount;
        self.running.carry += amount;
        let mut line = Entry::new(code).of(&self.symbol, None);
        line.amount = Some(amount);
        l.note(line, now);
    }

    /// Oublie les ordres et ferme la position au dernier prix connu.
    pub fn leave(&mut self, l: &mut Ledger, now: i64) {
        for o in self.orders.iter_mut().filter(|o| o.is_alive()) {
            o.stage = Stage::Done(End::Cancelled);
        }
        let qty = self.position.qty;
        let price = self.quote.exit(qty > 0);
        if qty != 0 && price > 0 {
            let side = if qty > 0 { Side::Sell } else { Side::Buy };
            self.orders.push(Order {
                reduce_only: true,
                origin: Origin::Jump,
                ..Order::new(l.id(), side, qty.abs(), now)
            });
            let i = self.orders.len() - 1;
            self.fill_unseen(l, i, (price, qty.abs()), false, now);
        }
        self.bury(l, now);
    }

    /* ---------- Après une coupure ---------- */

    /// Reconstitue ce qui s'est passé hors de vue, d'après des barres. Dans une barre, l'ordre
    /// des cours est inconnu : le stop est toujours supposé touché avant l'objectif.
    pub fn reconcile(&mut self, l: &mut Ledger, bars: &[Span], now: i64) {
        let Some(cut) = self.cut_ns.take() else {
            return;
        };
        let before = l.executions.back().map_or(0, |e| e.rank);
        for bar in bars.iter().filter(|b| b.end_ns > cut) {
            let at = bar.end_ns.min(now);
            // La barre de la coupure contient aussi des cours déjà vus.
            let is_whole = bar.start_ns >= cut;
            for i in 0..self.orders.len() {
                let o = &mut self.orders[i];
                if o.stage != Stage::Sent || !is_whole {
                    continue;
                }
                o.stage = Stage::Working;
                o.arrived = Some(bar.open as f64);
                if o.kind == Kind::Market {
                    let q = o.left();
                    self.fill_unseen(l, i, (bar.open, q), false, at);
                }
            }
            for pass in [Pass::Stops, Pass::Limits, Pass::NewStops] {
                for i in 0..self.orders.len() {
                    self.touch(l, i, bar, is_whole, pass, at);
                }
            }
            if self.position.qty != 0 && is_whole {
                self.running.low = self.running.low.min(bar.low);
                self.running.high = self.running.high.max(bar.high);
            }
            self.bury(l, at);
        }
        let done = l.executions.iter().filter(|e| e.rank > before).count();
        let mut line = Entry::new("reconciled").of(&self.symbol, None);
        line.amount = Some((now - cut) as f64 / 1e9);
        line.qty = Some(done as f64);
        l.note(line, now);
        self.seen_ns = now;
    }

    fn fill_unseen(&mut self, l: &mut Ledger, i: usize, part: (i64, i64), maker: bool, at: i64) {
        let how = How {
            maker,
            estimated: true,
        };
        self.fill(l, i, &[part], how, at, None);
    }

    /// Exécute l'ordre si cette barre a atteint son prix.
    fn touch(&mut self, l: &mut Ledger, i: usize, bar: &Span, whole: bool, pass: Pass, at: i64) {
        let o = &self.orders[i];
        // Une barre commencée avant l'ordre a pu passer par ce prix avant lui.
        let is_new = o.active_ns > bar.start_ns;
        let waits = o.kind.waits_for_price() && !o.triggered;
        let is_turn = match pass {
            Pass::Stops => waits && !is_new,
            Pass::Limits => !waits && !is_new,
            Pass::NewStops => waits && is_new && whole && o.role == Role::Protection,
        };
        if o.stage != Stage::Working || !is_turn {
            return;
        }
        let (side, left) = (o.side, o.left());
        if waits {
            let far = if side == Side::Buy { bar.high } else { bar.low };
            let Some(stop) = o.stop.filter(|s| side.reaches(far, *s)) else {
                if pass == Pass::Stops {
                    self.follow(i, bar.low, bar.high);
                }
                return;
            };
            // Ouverte déjà plus loin que le stop, la barre l'exécute à son ouverture.
            let is_past = whole && !is_new && side.reaches(bar.open, stop);
            let price = if is_past { bar.open } else { stop };
            self.orders[i].triggered = true;
            if self.orders[i].kind != Kind::StopLimit {
                self.fill_unseen(l, i, (price, left), false, at);
            }
        } else if let Some(limit) = o.limit {
            let far = if side == Side::Buy { bar.low } else { bar.high };
            // Touché ne suffit pas : seul un cours plus lointain prouve notre tour.
            if far != limit && side.other().reaches(far, limit) {
                self.fill_unseen(l, i, (limit, left), true, at);
            }
        }
    }
}
