//! Liquidité au repos dans le temps : une colonne par seconde, puis par dix
//! secondes, chaque case étant la quantité moyenne du carnet à ce prix.
//!
//! La moyenne est pondérée par la durée : un ordre affiché un dixième de
//! seconde pèse un dixième de sa taille dans une colonne d'une seconde.

use std::collections::VecDeque;

use orvane_core::{Level, Price};

const SECOND: i64 = 1_000_000_000;
/// Durée d'une colonne fine, puis d'une colonne longue.
pub const FINE: i64 = SECOND;
pub const COARSE: i64 = 10 * SECOND;
/// Une heure de colonnes fines, un jour de colonnes longues.
const FINE_KEPT: usize = 3600;
const COARSE_KEPT: usize = 8640;
/// Seule la liquidité à moins de 1/64 (1,56 %) du prix est gardée.
const REACH: i64 = 64;
/// Hauteur d'une case : au plus 1/28 000 du prix.
const DETAIL: i64 = 28_000;

/// Hauteur d'une case en ticks : 1, 2 ou 5 × 10ⁿ.
pub fn bin_for(price: Price) -> i64 {
    let most = (price.0 / DETAIL).max(1);
    let power = 10i64.pow(most.ilog10());
    power
        * [5, 2, 1]
            .into_iter()
            .find(|u| u * power <= most)
            .unwrap_or(1)
}

#[derive(Debug, Clone, PartialEq)]
pub struct Column {
    pub start_ns: i64,
    /// Rang de la première case : prix / hauteur d'une case.
    base: i64,
    /// Quantité moyenne ; `NaN` si elle est inconnue.
    values: Vec<f32>,
    /// Derniers meilleurs prix de la colonne.
    pub bid: Price,
    pub ask: Price,
    /// Durée pendant laquelle le carnet était connu.
    pub covered_ns: i64,
}

impl Column {
    /// Somme des cases du prix `low` au prix `low + size`, en ticks.
    pub fn sum(&self, bin: i64, low: i64, size: i64) -> f32 {
        let from = low.div_euclid(bin) - self.base;
        let to = (from + size / bin).min(self.values.len() as i64);
        let known = self.values.get(from.max(0) as usize..to.max(0) as usize);
        known
            .into_iter()
            .flatten()
            .filter(|v| !v.is_nan())
            .copied()
            .reduce(|a, b| a + b)
            .unwrap_or(f32::NAN)
    }
}

/// Moyenne de colonnes consécutives, pondérée par leur durée connue.
fn average(start_ns: i64, columns: &[&Column]) -> Option<Column> {
    let last = columns.last()?;
    let base = columns.iter().map(|c| c.base).min()?;
    let end = columns
        .iter()
        .map(|c| c.base + c.values.len() as i64)
        .max()?;
    let mut totals = vec![(0.0f64, 0.0f64); (end - base) as usize];
    for c in columns {
        let weight = c.covered_ns as f64;
        for (t, v) in totals[(c.base - base) as usize..].iter_mut().zip(&c.values) {
            if !v.is_nan() {
                t.0 += f64::from(*v) * weight;
                t.1 += weight;
            }
        }
    }
    let mean = |(sum, weight): (f64, f64)| {
        if weight > 0.0 {
            (sum / weight) as f32
        } else {
            f32::NAN
        }
    };
    Some(Column {
        start_ns,
        base,
        values: totals.into_iter().map(mean).collect(),
        bid: last.bid,
        ask: last.ask,
        covered_ns: columns.iter().map(|c| c.covered_ns).sum(),
    })
}

/// Carnet courant, réuni par cases.
#[derive(Debug)]
struct Live {
    base: i64,
    qty: Vec<i64>,
    /// Σ quantité × durée depuis le début de la colonne, jusqu'à `since`.
    total: Vec<i128>,
    since: Vec<i64>,
    /// Début de la partie connue de la colonne ; `None` avant la première heure reçue.
    from: Option<i64>,
    now: i64,
    bid: Price,
    ask: Price,
}

impl Live {
    fn settle(&mut self, i: usize, ts: i64) {
        self.total[i] += i128::from(self.qty[i]) * i128::from(ts - self.since[i]);
        self.since[i] = ts;
    }

    /// Colonne en cours, arrêtée à `ts`.
    fn column(&self, bin: i64, start_ns: i64, ts: i64) -> Option<Column> {
        let covered_ns = ts - self.from?;
        if covered_ns <= 0 {
            return None;
        }
        let mid = i64::midpoint(self.bid.0, self.ask.0);
        let first = ((mid - mid / REACH) / bin).max(self.base);
        let end = ((mid + mid / REACH) / bin + 1).min(self.base + self.qty.len() as i64);
        let mean = |i: usize| {
            let rest = i128::from(self.qty[i]) * i128::from(ts - self.since[i]);
            ((self.total[i] + rest) as f64 / covered_ns as f64) as f32
        };
        Some(Column {
            start_ns,
            base: first,
            values: (first..end)
                .map(|b| mean((b - self.base) as usize))
                .collect(),
            bid: self.bid,
            ask: self.ask,
            covered_ns,
        })
    }
}

#[derive(Debug, Default)]
pub struct Heat {
    /// Hauteur d'une case en ticks ; 0 avant le premier carnet.
    bin: i64,
    live: Option<Live>,
    fine: VecDeque<Column>,
    coarse: VecDeque<Column>,
}

impl Heat {
    pub fn with_bin(bin: i64) -> Self {
        Self {
            bin,
            ..Self::default()
        }
    }

    pub fn bin(&self) -> i64 {
        self.bin
    }

    /// Nouvel instantané. Son heure n'est pas celle de la bourse : la durée
    /// commence à la mise à jour suivante.
    pub fn on_snapshot(&mut self, bids: &[Level], asks: &[Level]) {
        self.stop();
        let (Some(bid), Some(ask), Some(low), Some(high)) =
            (bids.first(), asks.first(), bids.last(), asks.last())
        else {
            return;
        };
        if self.bin == 0 {
            self.bin = bin_for(bid.price);
        }
        // Les cases du bord ne sont connues qu'en partie : elles sont écartées.
        let base = low.price.0.div_euclid(self.bin) + 1;
        let size = (high.price.0.div_euclid(self.bin) - base).max(0) as usize;
        let mut live = Live {
            base,
            qty: vec![0; size],
            total: vec![0; size],
            since: vec![0; size],
            from: None,
            now: 0,
            bid: bid.price,
            ask: ask.price,
        };
        for l in bids.iter().chain(asks) {
            let i = l.price.0.div_euclid(self.bin) - base;
            if let Some(q) = usize::try_from(i).ok().and_then(|i| live.qty.get_mut(i)) {
                *q += l.qty.0;
            }
        }
        self.live = Some(live);
    }

    /// À appeler avant les variations d'une mise à jour, avec l'heure de la bourse.
    pub fn advance(&mut self, ts_ns: i64) {
        let Some(live) = &mut self.live else { return };
        if live.from.is_none() {
            live.from = Some(ts_ns);
            live.now = ts_ns;
            live.since.fill(ts_ns);
        }
        // Une heure qui recule ne change pas les durées déjà comptées.
        let ts = ts_ns.max(live.now);
        while let Some(live) = &self.live
            && start(live.now, FINE) < start(ts, FINE)
        {
            let end = start(live.now, FINE) + FINE;
            self.cut(end);
        }
        if let Some(live) = &mut self.live {
            live.now = ts;
        }
    }

    pub fn change(&mut self, price: Price, delta: i64) {
        let (bin, Some(live)) = (self.bin, &mut self.live) else {
            return;
        };
        let i = usize::try_from(price.0.div_euclid(bin) - live.base);
        if let Some(i) = i.ok().filter(|i| *i < live.qty.len()) {
            live.settle(i, live.now);
            live.qty[i] += delta;
        }
    }

    pub fn best(&mut self, bid: Price, ask: Price) {
        if let Some(live) = &mut self.live {
            (live.bid, live.ask) = (bid, ask);
        }
    }

    /// Le carnet n'est plus connu : la colonne en cours s'arrête là.
    pub fn stop(&mut self) {
        if let Some(live) = &self.live {
            let column = live.column(self.bin, start(live.now, FINE), live.now);
            self.live = None;
            self.push(column);
        }
    }

    /// Termine la colonne en cours et ouvre la suivante.
    fn cut(&mut self, end: i64) {
        let Some(live) = &mut self.live else { return };
        let column = live.column(self.bin, end - FINE, end);
        live.total.fill(0);
        live.since.fill(end);
        live.from = Some(end);
        live.now = end;
        self.push(column);
    }

    fn push(&mut self, column: Option<Column>) {
        let Some(c) = column else { return };
        if let Some(last) = self.fine.back()
            && start(last.start_ns, COARSE) != start(c.start_ns, COARSE)
        {
            self.close_coarse();
        }
        // Deux morceaux d'une même seconde, autour d'un nouvel instantané.
        if let Some(last) = self.fine.back()
            && last.start_ns == c.start_ns
        {
            let both = average(c.start_ns, &[last, &c]);
            self.fine.pop_back();
            self.fine.extend(both);
        } else {
            self.fine.push_back(c);
        }
        if self.fine.len() > FINE_KEPT {
            self.fine.pop_front();
        }
    }

    /// Range dans l'historique long les secondes du dernier groupe de dix.
    fn close_coarse(&mut self) {
        let Some(last) = self.fine.back() else { return };
        let from = start(last.start_ns, COARSE);
        let first = self.fine.partition_point(|c| c.start_ns < from);
        let parts: Vec<&Column> = self.fine.range(first..).collect();
        if let Some(c) = average(from, &parts) {
            insert(&mut self.coarse, c, COARSE_KEPT);
        }
    }

    /// Termine un historique relu depuis des fichiers et en extrait les colonnes.
    pub fn finish(mut self) -> (i64, Vec<Column>, Vec<Column>) {
        self.stop();
        self.close_coarse();
        (self.bin, self.fine.into(), self.coarse.into())
    }

    /// Ajoute des colonnes relues ; celles du direct ne sont jamais remplacées.
    /// Renvoie faux si leur hauteur de case est différente.
    pub fn absorb(&mut self, bin: i64, fine: Vec<Column>, coarse: Vec<Column>) -> bool {
        if self.bin == 0 {
            self.bin = bin;
        }
        if self.bin != bin {
            return false;
        }
        for c in fine {
            insert(&mut self.fine, c, FINE_KEPT);
        }
        for c in coarse {
            insert(&mut self.coarse, c, COARSE_KEPT);
        }
        true
    }

    /// Début de la plus ancienne colonne d'une durée donnée.
    pub fn since_ns(&self, step_ns: i64) -> Option<i64> {
        let store = if step_ns < COARSE {
            &self.fine
        } else {
            &self.coarse
        };
        store.front().or(self.fine.front()).map(|c| c.start_ns)
    }

    /// Colonnes de `step_ns` commençant dans `[from, to)`, au plus `limit`, la
    /// colonne en cours comprise. `step_ns` est un multiple d'une seconde.
    pub fn columns(&self, step_ns: i64, from: i64, to: i64, limit: usize) -> Vec<Column> {
        let step = start(step_ns, FINE).max(FINE);
        let (from, to) = (start(from, step), to.min(i64::MAX - step));
        let coarse = step % COARSE == 0;
        let store = if coarse { &self.coarse } else { &self.fine };
        let first = store.partition_point(|c| c.start_ns < from);
        // Les dernières secondes ne sont pas encore dans l'historique long.
        let tail = if coarse {
            let after = self.coarse.back().map_or(i64::MIN, |c| c.start_ns + COARSE);
            let first = self.fine.partition_point(|c| c.start_ns < after.max(from));
            Some(self.fine.range(first..))
        } else {
            None
        };
        let now = self.live.as_ref();
        let current = now.and_then(|l| l.column(self.bin, start(l.now, FINE), l.now));
        let mut out = Vec::new();
        let mut group: Vec<&Column> = Vec::new();
        for c in store
            .range(first..)
            .chain(tail.into_iter().flatten())
            .chain(current.as_ref().filter(|c| c.start_ns >= from))
        {
            if let Some(g) = group.first()
                && start(g.start_ns, step) != start(c.start_ns, step)
            {
                out.extend(average(start(g.start_ns, step), &group));
                group.clear();
            }
            if c.start_ns >= to || out.len() == limit {
                break;
            }
            group.push(c);
        }
        if let Some(g) = group.first()
            && out.len() < limit
        {
            out.extend(average(start(g.start_ns, step), &group));
        }
        out
    }

    /// Carnet du moment, au même format qu'une colonne.
    pub fn now(&self) -> Option<Column> {
        let live = self.live.as_ref()?;
        Some(Column {
            start_ns: live.now,
            base: live.base,
            values: live.qty.iter().map(|q| *q as f32).collect(),
            bid: live.bid,
            ask: live.ask,
            covered_ns: 0,
        })
    }
}

fn start(ts: i64, step: i64) -> i64 {
    ts.div_euclid(step) * step
}

fn insert(columns: &mut VecDeque<Column>, c: Column, kept: usize) {
    let at = columns.partition_point(|x| x.start_ns < c.start_ns);
    if columns.get(at).is_some_and(|x| x.start_ns == c.start_ns) {
        return;
    }
    if columns.len() == kept {
        if at == 0 {
            return;
        }
        columns.pop_front();
        columns.insert(at - 1, c);
    } else {
        columns.insert(at, c);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use orvane_core::Qty;

    const S: i64 = SECOND;

    fn level(price: i64, qty: i64) -> Level {
        Level {
            price: Price(price),
            qty: Qty(qty),
        }
    }
    /// Cases d'un tick, de 91 à 109.
    fn heat() -> Heat {
        let mut h = Heat::with_bin(1);
        h.on_snapshot(
            &[level(100, 8), level(90, 1)],
            &[level(101, 4), level(110, 1)],
        );
        h
    }
    fn values(c: &Column) -> Vec<f32> {
        [99, 100, 101].map(|p| c.sum(1, p, 1)).to_vec()
    }

    #[test]
    fn the_mean_is_weighted_by_time() {
        let mut h = heat();
        h.advance(20 * S);
        // 8 pendant 0,25 s puis 4 pendant 0,75 s : 5.
        h.advance(20 * S + S / 4);
        h.change(Price(100), -4);
        // 0 puis 10 pendant la dernière demi-seconde : 5.
        h.advance(20 * S + S / 2);
        h.change(Price(99), 10);
        h.advance(21 * S + S / 2);
        let c = h.columns(S, 0, i64::MAX, 10);
        assert_eq!(c.len(), 2);
        assert_eq!((c[0].start_ns, c[0].covered_ns), (20 * S, S));
        assert_eq!(values(&c[0]), [5.0, 5.0, 4.0]);
        // La seconde suivante, en cours, part du carnet laissé par la précédente.
        assert_eq!((c[1].start_ns, c[1].covered_ns), (21 * S, S / 2));
        assert_eq!(values(&c[1]), [10.0, 4.0, 4.0]);
        // Deux secondes réunies : (5 × 1 + 10 × 0,5) / 1,5.
        let two = &h.columns(2 * S, 0, i64::MAX, 10)[0];
        assert!((two.sum(1, 99, 1) - 20.0 / 3.0).abs() < 1e-5);
    }

    #[test]
    fn a_lost_book_leaves_a_hole() {
        let mut h = heat();
        h.advance(20 * S);
        h.advance(20 * S + S / 2);
        h.stop();
        h.advance(24 * S);
        h.on_snapshot(
            &[level(100, 2), level(90, 1)],
            &[level(101, 6), level(110, 1)],
        );
        h.advance(25 * S);
        h.advance(26 * S + 1);
        let c = h.columns(S, 0, i64::MAX, 10);
        let starts: Vec<i64> = c.iter().map(|c| c.start_ns / S).collect();
        assert_eq!(starts, [20, 25, 26]);
        assert_eq!(c[0].covered_ns, S / 2);
        assert_eq!(values(&c[1]), [0.0, 2.0, 6.0]);
    }

    #[test]
    fn unknown_prices_are_not_zero() {
        let mut h = heat();
        h.advance(20 * S);
        h.advance(21 * S);
        let c = &h.columns(S, 0, i64::MAX, 1)[0];
        // ±1/64 autour de 100 : seules les cases 99 à 101 sont gardées.
        assert!(c.sum(1, 90, 1).is_nan());
        assert_eq!(c.sum(1, 98, 6), 12.0);
        assert_eq!(h.now().unwrap().sum(1, 91, 5), 0.0);
        assert!(h.now().unwrap().sum(1, 90, 1).is_nan(), "case du bord");
    }

    #[test]
    fn ten_seconds_agree_with_their_seconds() {
        let mut h = heat();
        h.advance(20 * S);
        for n in 1..=25 {
            h.advance(20 * S + n * S);
            h.change(Price(100), n);
        }
        let ten = h.columns(COARSE, 0, i64::MAX, 10);
        let starts: Vec<i64> = ten.iter().map(|c| c.start_ns / S).collect();
        assert_eq!(starts, [20, 30, 40]);
        // Seconde k (à partir de 0) : 8 + 1 + … + k. Moyenne de k = 0 à 9 : 8 + 16,5.
        assert!((ten[0].sum(1, 100, 1) - 24.5).abs() < 1e-4);
        // Le même historique, relu depuis un fichier, puis ajouté au direct.
        let (bin, fine, coarse) = h.finish();
        assert_eq!((fine.len(), coarse.len()), (25, 3));
        let mut again = Heat::default();
        assert!(again.absorb(bin, fine, coarse));
        assert_eq!(again.columns(COARSE, 0, 40 * S, 10), ten[..2]);
        assert!(!again.absorb(bin + 1, vec![], vec![]));
    }

    #[test]
    fn bins_are_round() {
        // BTC à 45 600 : 1 dollar. ETH à 1 479 : 5 cents. Un prix minuscule : 1 tick.
        assert_eq!(bin_for(Price(4_560_000)), 100);
        assert_eq!(bin_for(Price(147_900)), 5);
        assert_eq!(bin_for(Price(12)), 1);
    }
}
