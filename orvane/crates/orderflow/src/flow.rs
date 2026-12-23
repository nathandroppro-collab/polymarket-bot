//! Volume par prix, delta et ordres agressifs, transaction par transaction.
//!
//! Le direct arrive dans l'ordre. Le passé de la journée arrive par blocs, du
//! plus récent au plus ancien. Le résultat ne dépend pas de l'ordre d'arrivée.

use std::collections::{HashMap, VecDeque};

use crate::dots::Dots;
use orvane_core::{Aggressor, Fill, Interval, Price, Qty, Trade};

/// Transactions du direct gardées pour découper un bloc qui les chevauche.
const RECENT: usize = 20_000;
/// Limites des tranches de taille d'un ordre, en monnaie de cotation.
pub const SIZES: [f64; 3] = [1_000.0, 10_000.0, 100_000.0];
/// Montant à partir duquel un ordre est conservé un par un.
pub const BIG: f64 = 10_000.0;

/// Volume échangé à un prix : `buy` par des acheteurs agressifs (au « ask »),
/// `sell` par des vendeurs agressifs (au « bid »).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Cell {
    /// Prix, ou bas du groupe de prix, en ticks.
    pub price: i64,
    pub buy: i64,
    pub sell: i64,
    pub trades: u64,
}

impl Cell {
    pub const fn volume(&self) -> i64 {
        self.buy + self.sell
    }
    pub const fn delta(&self) -> i64 {
        self.buy - self.sell
    }
}

/// Suite contiguë de transactions dans une période.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Run {
    first: u64,
    last: u64,
    open: i64,
    close: i64,
    first_ts: i64,
    last_ts: i64,
    delta: i64,
    /// Extrêmes du delta cumulé depuis le début de la suite, zéro compris.
    low: i64,
    high: i64,
}

impl Run {
    fn then(self, next: Self) -> Self {
        Self {
            first: self.first,
            open: self.open,
            first_ts: self.first_ts,
            last: next.last,
            close: next.close,
            last_ts: next.last_ts,
            delta: self.delta + next.delta,
            low: self.low.min(self.delta + next.low),
            high: self.high.max(self.delta + next.high),
        }
    }
}

/// Une minute ou une heure de transactions.
#[derive(Debug, Clone)]
struct Bucket {
    start_ns: i64,
    revision: u64,
    cells: Vec<Cell>,
    runs: Vec<Run>,
    notional: i128,
    /// Σ prix² × quantité, pour l'écart type autour du VWAP.
    squares: i128,
    volume: i64,
    sizes: [i64; SIZES.len() + 1],
}

impl Bucket {
    fn add(&mut self, f: &Fill, qty: i64, trades: u64) {
        let (p, t) = (f.trade.price.0, &f.trade);
        let at = match self.cells.binary_search_by_key(&p, |c| c.price) {
            Ok(at) => at,
            Err(at) => {
                self.cells.insert(
                    at,
                    Cell {
                        price: p,
                        ..Cell::default()
                    },
                );
                at
            }
        };
        let cell = &mut self.cells[at];
        let delta = match t.aggressor {
            Aggressor::Buy => {
                cell.buy += qty;
                qty
            }
            Aggressor::Sell => {
                cell.sell += qty;
                -qty
            }
        };
        cell.trades += trades;
        self.volume += qty;
        let value = i128::from(p) * i128::from(qty);
        self.notional += value;
        self.squares += value * i128::from(p);
        let run = Run {
            first: f.first_sequence,
            last: t.meta.sequence,
            open: p,
            close: p,
            first_ts: t.meta.ts_exchange_ns,
            last_ts: t.meta.ts_exchange_ns,
            delta,
            low: delta.min(0),
            high: delta.max(0),
        };
        let at = self.runs.partition_point(|r| r.first < run.first);
        self.runs.insert(at, run);
        let joins = |a: &Run, b: &Run| a.last + 1 == b.first;
        if at + 1 < self.runs.len() && joins(&self.runs[at], &self.runs[at + 1]) {
            let next = self.runs.remove(at + 1);
            self.runs[at] = self.runs[at].then(next);
        }
        if at > 0 && joins(&self.runs[at - 1], &self.runs[at]) {
            let next = self.runs.remove(at);
            self.runs[at - 1] = self.runs[at - 1].then(next);
        }
    }

    fn delta(&self) -> i64 {
        self.runs.iter().map(|r| r.delta).sum()
    }
}

/// Exécutions consécutives de même heure et de même côté : un seul ordre
/// agressif, qui a pu traverser plusieurs prix.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Order {
    pub first: u64,
    pub last: u64,
    pub ts_ns: i64,
    /// Premier et dernier prix touchés.
    pub from: Price,
    pub to: Price,
    pub qty: Qty,
    pub notional: i64,
    pub aggressor: Aggressor,
}

impl Order {
    fn new(f: &Fill, qty: i64) -> Self {
        let t = &f.trade;
        Self {
            first: f.first_sequence,
            last: t.meta.sequence,
            ts_ns: t.meta.ts_exchange_ns,
            from: t.price,
            to: t.price,
            qty: Qty(qty),
            notional: t.price.0 * qty,
            aggressor: t.aggressor,
        }
    }
    fn continues(&self, next: &Self) -> bool {
        self.last + 1 == next.first && self.ts_ns == next.ts_ns && self.aggressor == next.aggressor
    }
    fn extend(&mut self, next: &Self) {
        self.last = next.last;
        self.to = next.to;
        self.qty.0 += next.qty.0;
        self.notional += next.notional;
    }
}

/// Transactions connues sans trou, de `first` à `last`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Range {
    first: u64,
    last: u64,
    first_ts: i64,
    last_ts: i64,
}

/// Une barre d'une période quelconque, avec son volume par prix.
#[derive(Debug, Clone, PartialEq)]
pub struct Footprint {
    pub start_ns: i64,
    pub revision: u64,
    /// Vrai si aucune transaction de la barre ne manque.
    pub complete: bool,
    pub open: i64,
    pub high: i64,
    pub low: i64,
    pub close: i64,
    pub delta_low: i64,
    pub delta_high: i64,
    pub first_ts: i64,
    pub last_ts: i64,
    pub notional: i128,
    pub squares: i128,
    pub sizes: [i64; SIZES.len() + 1],
    /// Enchère non terminée : achats et ventes au tick le plus haut, ou le plus bas.
    pub open_high: bool,
    pub open_low: bool,
    /// Groupes de prix consécutifs, du plus bas au plus haut, vides compris.
    pub cells: Vec<Cell>,
}

impl Footprint {
    pub fn buy(&self) -> i64 {
        self.cells.iter().map(|c| c.buy).sum()
    }
    pub fn sell(&self) -> i64 {
        self.cells.iter().map(|c| c.sell).sum()
    }
    pub fn trades(&self) -> u64 {
        self.cells.iter().map(|c| c.trades).sum()
    }
}

/// Parcours du delta dans une barre, et delta par tranche de taille d'ordre.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Path {
    pub start_ns: i64,
    pub complete: bool,
    pub delta_low: i64,
    pub delta_high: i64,
    pub sizes: [i64; SIZES.len() + 1],
}

#[derive(Debug)]
pub struct Flow {
    /// Valeur d'un tick × un pas de quantité, en monnaie de cotation.
    unit: f64,
    minutes: VecDeque<Bucket>,
    hours: VecDeque<Bucket>,
    ranges: Vec<Range>,
    recent: VecDeque<Trade>,
    /// Ordre du direct qui peut encore grandir.
    open: Option<Order>,
    orders: VecDeque<Order>,
    revision: u64,
    /// Change quand le passé change.
    epoch: u64,
    /// Bulles de la heatmap.
    pub dots: Dots,
}

impl Flow {
    pub fn new(unit: f64) -> Self {
        Self {
            unit,
            minutes: VecDeque::new(),
            hours: VecDeque::new(),
            ranges: Vec::new(),
            recent: VecDeque::new(),
            open: None,
            orders: VecDeque::new(),
            revision: 0,
            epoch: 0,
            dots: Dots::default(),
        }
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }
    pub fn epoch(&self) -> u64 {
        self.epoch
    }

    pub fn on_trade(&mut self, t: &Trade) {
        let f = Fill {
            first_sequence: t.meta.sequence,
            trade: t.clone(),
        };
        if !self.accept(&f, None) {
            return;
        }
        if self.recent.len() == RECENT {
            self.recent.pop_front();
        }
        self.recent.push_back(t.clone());
        let next = Order::new(&f, t.qty.0);
        match &mut self.open {
            Some(o) if o.continues(&next) => o.extend(&next),
            _ => {
                if let Some(done) = self.open.replace(next) {
                    self.close(done);
                }
            }
        }
    }

    /// Bloc de transactions passées, dans l'ordre. Un ordre agressif ne doit
    /// pas être coupé entre deux blocs.
    pub fn on_backfill(&mut self, fills: &[Fill]) {
        let mut open: Option<Order> = None;
        for f in fills {
            let known = self.known(f);
            let qty = f.trade.qty.0 - known.0;
            if qty <= 0 || !self.accept(f, Some(known)) {
                continue;
            }
            let next = Order::new(f, qty);
            match &mut open {
                Some(o) if o.continues(&next) => o.extend(&next),
                _ => {
                    if let Some(done) = open.replace(next) {
                        self.close(done);
                    }
                }
            }
        }
        if let Some(done) = open {
            self.close(done);
        }
        self.epoch += 1;
    }

    /// Quantité et nombre de transactions du bloc déjà comptées par le direct.
    fn known(&self, f: &Fill) -> (i64, u64) {
        let (first, last) = (f.first_sequence, f.trade.meta.sequence);
        let from = self.recent.partition_point(|t| t.meta.sequence < first);
        self.recent
            .range(from..)
            .take_while(|t| t.meta.sequence <= last)
            .fold((0, 0), |(q, n), t| (q + t.qty.0, n + 1))
    }

    /// Ajoute aux périodes ce qui n'est pas déjà compté.
    fn accept(&mut self, f: &Fill, known: Option<(i64, u64)>) -> bool {
        let (first, last) = (f.first_sequence, f.trade.meta.sequence);
        let ts = f.trade.meta.ts_exchange_ns;
        if self
            .ranges
            .iter()
            .any(|r| r.first <= first && last <= r.last)
        {
            return false;
        }
        let (known_qty, known_trades) = known.unwrap_or_default();
        let qty = f.trade.qty.0 - known_qty;
        let trades = last - first + 1 - known_trades;
        // Une partie du bloc est déjà là : seules ses autres transactions restent.
        let mut part = f.clone();
        for r in &self.ranges {
            if r.first <= first && first <= r.last {
                part.first_sequence = r.last + 1;
            } else if r.first <= last && last <= r.last {
                part.trade.meta.sequence = r.first - 1;
            }
        }
        self.dots.add(ts, f.trade.price, qty, f.trade.aggressor);
        self.revision += 1;
        let revision = self.revision;
        for (buckets, interval) in [
            (&mut self.minutes, Interval::M1),
            (&mut self.hours, Interval::H1),
        ] {
            let b = bucket(buckets, interval.start_of(ts));
            b.revision = revision;
            b.add(&part, qty, trades);
        }
        let at = self.ranges.partition_point(|r| r.first < first);
        self.ranges.insert(
            at,
            Range {
                first,
                last,
                first_ts: ts,
                last_ts: ts,
            },
        );
        self.join(at);
        true
    }

    /// Réunit les suites qui se touchent ou se chevauchent.
    fn join(&mut self, at: usize) {
        let mut i = at.saturating_sub(1);
        while i + 1 < self.ranges.len() {
            let (a, b) = (self.ranges[i], self.ranges[i + 1]);
            if a.last + 1 >= b.first {
                let last = if a.last > b.last { a } else { b };
                self.ranges[i].last = last.last;
                self.ranges[i].last_ts = last.last_ts;
                self.ranges.remove(i + 1);
            } else if i > at {
                break;
            } else {
                i += 1;
            }
        }
    }

    fn close(&mut self, o: Order) {
        let value = o.notional as f64 * self.unit;
        let size = SIZES.iter().filter(|s| value >= **s).count();
        let signed = match o.aggressor {
            Aggressor::Buy => o.qty.0,
            Aggressor::Sell => -o.qty.0,
        };
        self.revision += 1;
        let revision = self.revision;
        for (buckets, interval) in [
            (&mut self.minutes, Interval::M1),
            (&mut self.hours, Interval::H1),
        ] {
            let b = bucket(buckets, interval.start_of(o.ts_ns));
            b.sizes[size] += signed;
            b.revision = revision;
        }
        if value >= BIG {
            let at = self.orders.partition_point(|x| x.first < o.first);
            self.orders.insert(at, o);
        }
    }

    /// Oublie ce qui précède `before_ns`.
    pub fn trim(&mut self, before_ns: i64) {
        self.dots.trim(before_ns);
        let old = |b: &Bucket, i: Interval| b.start_ns + i.nanos() <= before_ns;
        while self.minutes.front().is_some_and(|b| old(b, Interval::M1)) {
            self.minutes.pop_front();
        }
        while self.hours.front().is_some_and(|b| old(b, Interval::H1)) {
            self.hours.pop_front();
        }
        while self.orders.front().is_some_and(|o| o.ts_ns < before_ns) {
            self.orders.pop_front();
        }
    }

    /// Ordres d'au moins `BIG`, du plus ancien au plus récent, celui du moment compris.
    pub fn orders(&self) -> impl DoubleEndedIterator<Item = &Order> {
        let big = |o: &&Order| o.notional as f64 * self.unit >= BIG;
        self.orders.iter().chain(self.open.as_ref().filter(big))
    }

    /// Vrai si toutes les transactions de `[start, end)` sont connues. Une
    /// période en cours est complète tant que le direct ne s'interrompt pas.
    pub fn covers(&self, start_ns: i64, end_ns: i64) -> bool {
        let live = self.ranges.len().wrapping_sub(1);
        self.ranges.iter().enumerate().any(|(i, r)| {
            // La transaction qui précède la période prouve que rien ne manque au début.
            r.first_ts < start_ns && (r.last_ts >= end_ns || i == live)
        })
    }

    /// Heure de la plus ancienne transaction reliée sans trou au direct.
    pub fn since_ns(&self) -> Option<i64> {
        self.ranges.last().map(|r| r.first_ts)
    }

    /// Barres de `interval` entre deux instants, plus récentes que `revision`,
    /// les prix étant réunis par groupes de `group` ticks.
    pub fn footprints(
        &self,
        interval: Interval,
        range: std::ops::Range<i64>,
        revision: u64,
        group: i64,
    ) -> Vec<Footprint> {
        let mut bars = Vec::new();
        let mut parts: Vec<&Bucket> = Vec::new();
        let buckets = if interval.nanos() < Interval::H1.nanos() {
            &self.minutes
        } else {
            &self.hours
        };
        let first = buckets.partition_point(|b| b.start_ns < interval.start_of(range.start));
        let mut done = |parts: &mut Vec<&Bucket>| {
            if parts.iter().any(|b| b.revision > revision) {
                let start = interval.start_of(parts[0].start_ns);
                let mut bar = merge(parts, group);
                bar.start_ns = start;
                bar.complete = self.covers(start, start + interval.nanos());
                bars.push(bar);
            }
            parts.clear();
        };
        for b in buckets.range(first..) {
            if b.start_ns >= range.end {
                break;
            }
            if parts
                .first()
                .is_some_and(|p| interval.start_of(p.start_ns) != interval.start_of(b.start_ns))
            {
                done(&mut parts);
            }
            parts.push(b);
        }
        if !parts.is_empty() {
            done(&mut parts);
        }
        bars
    }

    /// Prix le plus bas et le plus haut d'une période alignée sur la minute.
    pub fn extent(&self, range: std::ops::Range<i64>) -> Option<(i64, i64)> {
        let first = self.minutes.partition_point(|b| b.start_ns < range.start);
        self.minutes
            .range(first..)
            .take_while(|b| b.start_ns < range.end)
            .filter_map(|b| Some((b.cells.first()?.price, b.cells.last()?.price)))
            .reduce(|(low, high), (l, h)| (low.min(l), high.max(h)))
    }

    /// Achats, ventes, Σ prix × quantité et nombre de transactions d'une période alignée sur
    /// la minute, si toutes sont connues.
    pub fn split(&self, start_ns: i64, end_ns: i64) -> Option<(i64, i64, i64, u64)> {
        if !self.covers(start_ns, end_ns) {
            return None;
        }
        let whole = |buckets: &VecDeque<Bucket>| {
            let first = buckets.partition_point(|b| b.start_ns < start_ns);
            let mut total = (0, 0, 0i128, 0);
            for b in buckets.range(first..).take_while(|b| b.start_ns < end_ns) {
                for c in &b.cells {
                    total.0 += c.buy;
                    total.1 += c.sell;
                    total.3 += c.trades;
                }
                total.2 += b.notional;
            }
            total
        };
        let hour = Interval::H1.nanos();
        let hours = start_ns.rem_euclid(hour) == 0 && end_ns.rem_euclid(hour) == 0;
        let (buy, sell, notional, trades) = whole(if hours { &self.hours } else { &self.minutes });
        Some((buy, sell, i64::try_from(notional).ok()?, trades))
    }

    /// Une seule barre pour toute la période, alignée sur la minute.
    pub fn whole(&self, range: std::ops::Range<i64>, group: i64) -> Option<Footprint> {
        let hour = Interval::H1.nanos();
        let mut parts: Vec<&Bucket> = Vec::new();
        // Les heures entières évitent de relire soixante minutes.
        let inside = |h: &Bucket| h.start_ns >= range.start && h.start_ns + hour <= range.end;
        parts.extend(self.hours.iter().filter(|h| inside(h)));
        let hours: Vec<i64> = parts.iter().map(|h| h.start_ns).collect();
        let first = self.minutes.partition_point(|b| b.start_ns < range.start);
        parts.extend(
            self.minutes
                .range(first..)
                .take_while(|b| b.start_ns < range.end)
                .filter(|b| !hours.contains(&Interval::H1.start_of(b.start_ns))),
        );
        parts.sort_by_key(|b| b.start_ns);
        if parts.is_empty() {
            return None;
        }
        let mut bar = merge(&parts, group);
        bar.complete = self.covers(range.start, range.end);
        Some(bar)
    }

    /// POC depuis le début de la période, à la fin de chaque barre : milieu du
    /// groupe de prix le plus échangé. Il ne change que s'il est dépassé.
    pub fn developing(
        &self,
        interval: Interval,
        range: std::ops::Range<i64>,
        group: i64,
    ) -> Vec<(i64, f64)> {
        let mut volumes: HashMap<i64, i64> = HashMap::new();
        let mut best = (0, 0);
        let mut points: Vec<(i64, f64)> = Vec::new();
        let first = self.minutes.partition_point(|b| b.start_ns < range.start);
        for b in self.minutes.range(first..) {
            if b.start_ns >= range.end {
                break;
            }
            for c in &b.cells {
                let row = c.price.div_euclid(group);
                let total = volumes.entry(row).or_default();
                *total += c.volume();
                if *total > best.1 {
                    best = (row, *total);
                }
            }
            let start = interval.start_of(b.start_ns);
            let point = (start, (best.0 as f64 + 0.5) * group as f64);
            match points.last_mut() {
                Some(p) if p.0 == start => *p = point,
                _ => points.push(point),
            }
        }
        points
    }

    /// Comme [`Self::footprints`], sans le volume par prix.
    pub fn paths(&self, interval: Interval, from_ns: i64) -> Vec<Path> {
        let buckets = if interval.nanos() < Interval::H1.nanos() {
            &self.minutes
        } else {
            &self.hours
        };
        let first = buckets.partition_point(|b| b.start_ns < interval.start_of(from_ns));
        let mut paths: Vec<Path> = Vec::new();
        let mut run: Option<Run> = None;
        for b in buckets.range(first..) {
            let start_ns = interval.start_of(b.start_ns);
            if paths.last().is_none_or(|p| p.start_ns != start_ns) {
                run = None;
                paths.push(Path {
                    start_ns,
                    complete: self.covers(start_ns, start_ns + interval.nanos()),
                    delta_low: 0,
                    delta_high: 0,
                    sizes: [0; SIZES.len() + 1],
                });
            }
            for r in &b.runs {
                run = Some(run.map_or(*r, |before| before.then(*r)));
            }
            if let (Some(p), Some(r)) = (paths.last_mut(), run) {
                (p.delta_low, p.delta_high) = (r.low, r.high);
                for (total, s) in p.sizes.iter_mut().zip(b.sizes) {
                    *total += s;
                }
            }
        }
        paths
    }

    /// Volume par prix depuis une heure pleine, entre deux prix compris. Un même
    /// prix revient autant de fois qu'il y a d'heures.
    pub fn traded(&self, from_ns: i64, low: i64, high: i64) -> impl Iterator<Item = &Cell> {
        let first = self.hours.partition_point(|b| b.start_ns < from_ns);
        self.hours.range(first..).flat_map(move |b| {
            let from = b.cells.partition_point(|c| c.price < low);
            b.cells[from..].iter().take_while(move |c| c.price <= high)
        })
    }

    /// Volume, Σ prix × volume, Σ prix² × volume et delta de chaque minute.
    pub fn minutes(&self) -> impl Iterator<Item = (i64, Sums)> {
        self.minutes.iter().map(|b| {
            let sums = Sums {
                volume: i128::from(b.volume),
                notional: b.notional,
                squares: b.squares,
                delta: b.delta(),
                ..Sums::default()
            };
            (b.start_ns, sums)
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Sums {
    pub volume: i128,
    pub notional: i128,
    pub squares: i128,
    pub delta: i64,
    /// Achats et ventes sont distingués dans chaque partie : `delta` a un sens.
    pub split: bool,
    /// Aucune partie de `notional` n'est estimée.
    pub valued: bool,
}

impl Default for Sums {
    fn default() -> Self {
        Self {
            volume: 0,
            notional: 0,
            squares: 0,
            delta: 0,
            split: true,
            valued: true,
        }
    }
}

impl std::ops::AddAssign for Sums {
    fn add_assign(&mut self, o: Self) {
        self.volume += o.volume;
        self.notional += o.notional;
        self.squares += o.squares;
        self.delta += o.delta;
        self.split &= o.split;
        self.valued &= o.valued;
    }
}

impl Sums {
    /// Achats moins ventes, s'ils sont distingués.
    pub fn delta(&self) -> Option<i64> {
        self.split.then_some(self.delta)
    }
    /// `Σ(prix × volume) / Σ(volume)`, en ticks.
    pub fn vwap(&self) -> Option<f64> {
        (self.volume > 0).then(|| self.notional as f64 / self.volume as f64)
    }
    /// Écart type des prix autour du VWAP, pondéré par le volume.
    pub fn deviation(&self) -> Option<f64> {
        // Calculé en entiers : la différence de deux grands nombres serait fausse en flottants.
        let spread = self.squares * self.volume - self.notional * self.notional;
        (self.volume > 0).then(|| (spread as f64).sqrt() / self.volume as f64)
    }
}

fn bucket(buckets: &mut VecDeque<Bucket>, start_ns: i64) -> &mut Bucket {
    let at = buckets.partition_point(|b| b.start_ns < start_ns);
    if buckets.get(at).is_none_or(|b| b.start_ns != start_ns) {
        buckets.insert(
            at,
            Bucket {
                start_ns,
                revision: 0,
                cells: Vec::new(),
                runs: Vec::new(),
                notional: 0,
                squares: 0,
                volume: 0,
                sizes: [0; SIZES.len() + 1],
            },
        );
    }
    &mut buckets[at]
}

/// Réunit des périodes non vides, dans l'ordre du temps.
fn merge(parts: &[&Bucket], group: i64) -> Footprint {
    let group = group.max(1);
    let row = |p: i64| p.div_euclid(group);
    let low = parts
        .iter()
        .filter_map(|b| b.cells.first())
        .map(|c| c.price);
    let high = parts.iter().filter_map(|b| b.cells.last()).map(|c| c.price);
    let (low, high) = (low.min().unwrap_or(0), high.max().unwrap_or(0));
    let base = row(low);
    let mut cells: Vec<Cell> = (base..=row(high))
        .map(|r| Cell {
            price: r * group,
            ..Cell::default()
        })
        .collect();
    let mut sums = Sums::default();
    let mut sizes = [0; SIZES.len() + 1];
    let mut run: Option<Run> = None;
    for b in parts {
        for c in &b.cells {
            let cell = &mut cells[(row(c.price) - base) as usize];
            cell.buy += c.buy;
            cell.sell += c.sell;
            cell.trades += c.trades;
        }
        sums.notional += b.notional;
        sums.squares += b.squares;
        for (total, s) in sizes.iter_mut().zip(b.sizes) {
            *total += s;
        }
        for r in &b.runs {
            run = Some(run.map_or(*r, |before| before.then(*r)));
        }
    }
    let run = run.unwrap_or(Run {
        first: 0,
        last: 0,
        open: low,
        close: low,
        first_ts: 0,
        last_ts: 0,
        delta: 0,
        low: 0,
        high: 0,
    });
    let both_sides = |price: i64| {
        let at = |b: &&Bucket| {
            b.cells
                .binary_search_by_key(&price, |c| c.price)
                .map(|i| b.cells[i])
        };
        let found = parts.iter().filter_map(|b| at(b).ok());
        let (buy, sell) = found.fold((0, 0), |(b, s), c| (b + c.buy, s + c.sell));
        buy > 0 && sell > 0
    };
    Footprint {
        open_high: both_sides(high),
        open_low: both_sides(low),
        start_ns: parts.first().map_or(0, |b| b.start_ns),
        revision: parts.iter().map(|b| b.revision).max().unwrap_or(0),
        complete: false,
        open: run.open,
        high,
        low,
        close: run.close,
        delta_low: run.low,
        delta_high: run.high,
        first_ts: run.first_ts,
        last_ts: run.last_ts,
        notional: sums.notional,
        squares: sums.squares,
        sizes,
        cells,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{MINUTE, trade};
    use Aggressor::{Buy, Sell};

    fn fill(first: u64, t: &Trade) -> Fill {
        Fill {
            trade: t.clone(),
            first_sequence: first,
        }
    }
    fn cells(f: &Footprint) -> Vec<(i64, i64, i64, u64)> {
        let row = |c: &Cell| (c.price, c.buy, c.sell, c.trades);
        f.cells.iter().map(row).collect()
    }
    /// Sept transactions sur deux minutes, reprises dans les cas ci-dessous.
    fn tape() -> Vec<Trade> {
        vec![
            trade(1, 10, 100, 5, Buy),
            trade(2, 20, 101, 2, Sell),
            trade(3, 30, 99, 9, Sell),
            trade(4, 40, 100, 1, Buy),
            trade(5, 50, 103, 8, Buy),
            trade(6, MINUTE + 1, 102, 4, Sell),
            trade(7, MINUTE + 2, 102, 3, Buy),
        ]
    }
    fn all(f: &Flow, interval: Interval, group: i64) -> Vec<Footprint> {
        f.footprints(interval, 0..i64::MAX, 0, group)
    }

    #[test]
    fn footprint_checked_by_hand() {
        let mut f = Flow::new(1.0);
        tape().iter().for_each(|t| f.on_trade(t));
        let bars = all(&f, Interval::M1, 1);
        assert_eq!(bars.len(), 2);
        let b = &bars[0];
        assert_eq!(
            cells(b),
            [
                (99, 0, 9, 1),
                (100, 6, 0, 2),
                (101, 0, 2, 1),
                (102, 0, 0, 0),
                (103, 8, 0, 1)
            ]
        );
        assert_eq!((b.open, b.high, b.low, b.close), (100, 103, 99, 103));
        // Delta cumulé : 5, 3, -6, -5, 3.
        assert_eq!((b.delta_low, b.delta_high), (-6, 5));
        assert_eq!((b.buy(), b.sell(), b.trades()), (14, 11, 5));
        assert_eq!((b.open_high, b.open_low), (false, false));
        assert!(bars[1].open_high, "102 a été vendu et acheté");
        // Groupes de 2 ticks : 98-99, 100-101, 102-103.
        let grouped = &all(&f, Interval::M1, 2)[0];
        let want = [(98, 0, 9, 1), (100, 6, 2, 3), (102, 8, 0, 1)];
        assert_eq!(cells(grouped), want);
        // Cinq minutes : la suite du delta continue, 3 puis -1 puis 2.
        let five = &all(&f, Interval::M5, 1)[0];
        assert_eq!((five.delta_low, five.delta_high), (-6, 5));
        assert_eq!((five.open, five.close, five.trades()), (100, 102, 7));
        assert_eq!(cells(five)[3], (102, 3, 4, 2));
        let path = f.paths(Interval::M5, 0)[0];
        assert_eq!((path.delta_low, path.delta_high), (-6, 5));
        let sold: i64 = f.traded(0, 99, 101).map(|c| c.sell).sum();
        assert_eq!(sold, 11);
    }

    #[test]
    fn the_past_can_arrive_after_the_present() {
        let mut live = Flow::new(1.0);
        tape().iter().for_each(|t| live.on_trade(t));
        let t = tape();
        let mut late = Flow::new(1.0);
        t[5..].iter().for_each(|t| late.on_trade(t));
        late.on_backfill(&[fill(4, &t[3]), fill(5, &t[4])]);
        late.on_backfill(&[fill(1, &t[0]), fill(2, &t[1]), fill(3, &t[2])]);
        // Un bloc déjà reçu ne compte pas deux fois.
        late.on_backfill(&[fill(3, &t[2]), fill(4, &t[3])]);
        for interval in [Interval::M1, Interval::M5, Interval::H1] {
            let strip = |mut b: Footprint| {
                b.revision = 0;
                b
            };
            let same = |f: &Flow| {
                all(f, interval, 1)
                    .into_iter()
                    .map(strip)
                    .collect::<Vec<_>>()
            };
            assert_eq!(same(&live), same(&late), "{interval:?}");
        }
        assert_eq!(late.ranges.len(), 1);
    }

    #[test]
    fn a_block_that_overlaps_the_live_trades_is_split() {
        let mut f = Flow::new(1.0);
        // La bourse réunit 1 à 4 (quantité 10) ; 3 et 4 sont déjà arrivées en direct.
        f.on_trade(&trade(3, 10, 100, 2, Buy));
        f.on_trade(&trade(4, 10, 100, 1, Buy));
        f.on_backfill(&[fill(1, &trade(4, 10, 100, 10, Buy))]);
        let b = &all(&f, Interval::M1, 1)[0];
        assert_eq!(cells(b), [(100, 10, 0, 4)]);
        assert_eq!((b.delta_low, b.delta_high), (0, 10));
        // Après une coupure, le début du bloc est connu et la suite manque.
        f.on_trade(&trade(9, 30, 100, 7, Sell));
        f.on_backfill(&[
            fill(3, &trade(5, 10, 100, 4, Buy)),
            fill(6, &trade(8, 20, 101, 2, Buy)),
        ]);
        let b = &all(&f, Interval::M1, 1)[0];
        assert_eq!(cells(b), [(100, 11, 7, 6), (101, 2, 0, 3)]);
        assert_eq!(f.ranges.len(), 1);
    }

    #[test]
    fn completeness_needs_a_trade_before_the_bar() {
        let mut f = Flow::new(1.0);
        f.on_trade(&trade(10, MINUTE + 5, 100, 1, Buy));
        f.on_trade(&trade(11, 2 * MINUTE + 5, 100, 1, Buy));
        let complete = |f: &Flow| {
            let bars = all(f, Interval::M1, 1);
            bars.iter().map(|b| b.complete).collect::<Vec<_>>()
        };
        assert_eq!(complete(&f), [false, true]);
        f.on_backfill(&[fill(9, &trade(9, MINUTE - 1, 100, 1, Buy))]);
        assert_eq!(complete(&f), [false, true, true]);
        // Trou de 12 à 13 pendant la troisième minute.
        f.on_trade(&trade(14, 2 * MINUTE + 9, 100, 1, Buy));
        assert_eq!(complete(&f), [false, true, false]);
        f.on_backfill(&[fill(12, &trade(13, 2 * MINUTE + 7, 100, 1, Buy))]);
        assert_eq!(complete(&f), [false, true, true]);
    }

    #[test]
    fn a_period_is_split_only_if_all_its_trades_are_known() {
        let mut f = Flow::new(1.0);
        tape().iter().for_each(|t| f.on_trade(t));
        assert_eq!(f.split(0, MINUTE), None, "rien ne prouve le début");
        f.on_backfill(&[fill(0, &trade(0, -5, 100, 7, Buy))]);
        // 5 × 100 + 2 × 101 + 9 × 99 + 1 × 100 + 8 × 103 = 2517, puis 7 × 102 = 714.
        assert_eq!(f.split(0, MINUTE), Some((14, 11, 2_517, 5)));
        assert_eq!(f.split(MINUTE, 2 * MINUTE), Some((3, 4, 714, 2)));
        assert_eq!(f.split(0, 60 * MINUTE), Some((17, 15, 3_231, 7)));
        // La 8 manque.
        f.on_trade(&trade(9, MINUTE + 9, 102, 1, Buy));
        assert_eq!(f.split(MINUTE, 2 * MINUTE), None);
        assert_eq!(f.split(0, MINUTE), Some((14, 11, 2_517, 5)));
    }

    #[test]
    fn aggressive_orders_are_rebuilt_and_sorted_by_size() {
        // Un tick × un pas vaut 1 : les montants sont prix × quantité.
        let mut f = Flow::new(1.0);
        for t in [
            trade(1, 10, 100, 60, Buy),    // même heure, même côté :
            trade(2, 10, 101, 50, Buy),    // un seul ordre de 11 050
            trade(3, 10, 101, 5, Sell),    // autre côté : 505
            trade(4, 11, 100, 2000, Sell), // 200 000
            trade(5, 12, 100, 1, Buy),
        ] {
            f.on_trade(&t);
        }
        let orders: Vec<_> = f.orders().collect();
        assert_eq!(orders.len(), 2);
        assert_eq!((orders[0].first, orders[0].last), (1, 2));
        assert_eq!((orders[0].from.0, orders[0].to.0), (100, 101));
        assert_eq!((orders[0].qty.0, orders[0].notional), (110, 11_050));
        let sizes = all(&f, Interval::M1, 1)[0].sizes;
        // Le dernier ordre peut encore grandir : il n'est pas encore classé.
        assert_eq!(sizes, [-5, 0, 110, -2000]);
    }

    #[test]
    fn developing_poc_checked_by_hand() {
        let mut f = Flow::new(1.0);
        for t in [
            trade(1, 5, 100, 5, Buy),
            trade(2, MINUTE, 104, 5, Buy), // égalité : 100 reste le POC
            trade(3, 2 * MINUTE, 104, 1, Sell),
            trade(4, 3 * MINUTE, 101, 9, Sell),
        ] {
            f.on_trade(&t);
        }
        let poc = |interval, group| f.developing(interval, 0..i64::MAX, group);
        let want = [(0, 100.5), (1, 100.5), (2, 104.5), (3, 101.5)];
        assert_eq!(poc(Interval::M1, 1), want.map(|(m, p)| (m * MINUTE, p)));
        // Groupes de deux : 100-101 garde la tête, 5 puis 14.
        assert_eq!(poc(Interval::M5, 2), [(0, 101.0)]);
    }

    #[test]
    fn vwap_and_deviation_checked_by_hand() {
        let mut f = Flow::new(1.0);
        // 100 × 1, 102 × 2, 106 × 1 : VWAP = 410 / 4 = 102,5.
        for (id, p, q) in [(1, 100, 1), (2, 102, 2), (3, 106, 1)] {
            f.on_trade(&trade(id, 5, p, q, Buy));
        }
        let (_, s) = f.minutes().next().unwrap();
        assert_eq!(s.vwap(), Some(102.5));
        // Variance = (6,25 + 2 × 0,25 + 12,25) / 4 = 4,75.
        assert!((s.deviation().unwrap() - 4.75f64.sqrt()).abs() < 1e-12);
    }
}
