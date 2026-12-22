//! Bulles de volume et absorption, pour la heatmap de liquidité.
//!
//! Une bulle réunit le volume agressif d'un pas de temps et d'un groupe de prix.
//!
//! L'absorption est une estimation, avec cette règle. Le temps est coupé en
//! blocs de dix secondes. Dans un bloc, les ventes agressives des [`ZONE`]
//! cases les plus basses ont été absorbées par des acheteurs passifs si :
//! 1. elles valent au moins deux fois les achats agressifs des mêmes cases ;
//! 2. dans le bloc suivant, terminé, aucune transaction n'a lieu sous ces cases.
//!
//! Le cas des achats agressifs en haut du bloc est symétrique. La force est le
//! rapport entre ce volume et la moyenne des volumes de même place, en bas et en
//! haut, des blocs de l'heure qui précède.

use std::collections::BTreeMap;
use std::ops::Range;

use orvane_core::{Aggressor, Price, bin_for};

const SECOND: i64 = 1_000_000_000;
const BLOCK: i64 = 10 * SECOND;
const HOUR: i64 = 3600 * SECOND;
/// Cases, aux extrêmes d'un bloc, où le volume est jugé.
pub const ZONE: i64 = 2;
/// Blocs échangés nécessaires pour donner une force.
const ENOUGH: usize = 30;

#[derive(Debug, Clone, Copy)]
struct Dot {
    row: i64,
    buy: i64,
    sell: i64,
}
type Slots = BTreeMap<i64, Vec<Dot>>;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bubble {
    pub start_ns: i64,
    /// Prix moyen pondéré, à la précision d'une case, en ticks.
    pub price: f64,
    pub buy: i64,
    pub sell: i64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Absorption {
    /// Milieu du bloc.
    pub ts_ns: i64,
    pub price: f64,
    /// Volume agressif absorbé.
    pub qty: i64,
    /// Côté agressif : `Sell` si des acheteurs passifs ont absorbé des ventes.
    pub aggressor: Aggressor,
    pub strength: f64,
}

#[derive(Debug, Default)]
pub struct Dots {
    /// Hauteur d'une case en ticks ; 0 avant la première transaction.
    bin: i64,
    seconds: Slots,
    blocks: Slots,
    last_ns: i64,
}

fn put(slots: &mut Slots, start: i64, row: i64, buy: i64, sell: i64) {
    let dots = slots.entry(start).or_default();
    match dots.binary_search_by_key(&row, |d| d.row) {
        Ok(i) => {
            dots[i].buy += buy;
            dots[i].sell += sell;
        }
        Err(i) => dots.insert(i, Dot { row, buy, sell }),
    }
}

/// Volume agressif jugé à une extrémité d'un bloc.
struct Edge {
    /// Ligne à ne pas dépasser.
    row: i64,
    qty: i64,
    against: i64,
    price: f64,
}

impl Dots {
    pub fn add(&mut self, ts_ns: i64, price: Price, qty: i64, side: Aggressor) {
        if self.bin == 0 {
            self.bin = bin_for(price);
        }
        let row = price.0.div_euclid(self.bin);
        let (buy, sell) = match side {
            Aggressor::Buy => (qty, 0),
            Aggressor::Sell => (0, qty),
        };
        let start = |step: i64| ts_ns.div_euclid(step) * step;
        put(&mut self.seconds, start(SECOND), row, buy, sell);
        put(&mut self.blocks, start(BLOCK), row, buy, sell);
        self.last_ns = self.last_ns.max(ts_ns);
    }

    pub fn trim(&mut self, before_ns: i64) {
        self.seconds = self.seconds.split_off(&before_ns);
        self.blocks = self.blocks.split_off(&before_ns);
    }

    /// Hauteur réelle d'un groupe : un nombre entier de cases, `None` sans transaction.
    pub fn group(&self, wanted: i64) -> Option<i64> {
        let bin = Some(self.bin).filter(|b| *b > 0)?;
        Some((wanted.clamp(1, 1_000_000_000) + bin - 1) / bin * bin)
    }

    /// Bulles de `range`, dans l'ordre du temps puis du prix. `group` vient de [`Self::group`].
    pub fn bubbles(&self, step_ns: i64, group: i64, range: Range<i64>) -> Vec<Bubble> {
        let mut out = Vec::new();
        if self.bin == 0 || range.is_empty() {
            return out;
        }
        let step = step_ns.max(SECOND);
        let slots = if step % BLOCK == 0 {
            &self.blocks
        } else {
            &self.seconds
        };
        let rows = (group / self.bin).max(1);
        // Lignes du pas en cours : achats, ventes, somme des lignes pondérées.
        let mut open: BTreeMap<i64, (i64, i64, i128)> = BTreeMap::new();
        let mut current = i64::MIN;
        let mut close = |start: i64, open: &mut BTreeMap<i64, (i64, i64, i128)>| {
            for (buy, sell, weighted) in std::mem::take(open).into_values() {
                let mean = weighted as f64 / (buy + sell).max(1) as f64;
                let price = (mean + 0.5) * self.bin as f64;
                out.push(Bubble {
                    start_ns: start,
                    price,
                    buy,
                    sell,
                });
            }
        };
        let first = range.start.div_euclid(step) * step;
        for (at, dots) in slots.range(first..range.end) {
            let start = at.div_euclid(step) * step;
            if start != current {
                close(current, &mut open);
                current = start;
            }
            for d in dots {
                let cell = open.entry(d.row.div_euclid(rows)).or_default();
                cell.0 += d.buy;
                cell.1 += d.sell;
                cell.2 += i128::from(d.row) * i128::from(d.buy + d.sell);
            }
        }
        close(current, &mut open);
        out
    }

    fn edge(&self, dots: &[Dot], side: Aggressor) -> Edge {
        let low = side == Aggressor::Sell;
        let row = if low { dots.first() } else { dots.last() }.map_or(0, |d| d.row);
        let (mut qty, mut against, mut weighted) = (0, 0, 0i128);
        for d in dots.iter().filter(|d| (d.row - row).abs() < ZONE) {
            let (with, other) = if low {
                (d.sell, d.buy)
            } else {
                (d.buy, d.sell)
            };
            qty += with;
            against += other;
            weighted += i128::from(d.row) * i128::from(with);
        }
        Edge {
            row,
            qty,
            against,
            price: (weighted as f64 / qty.max(1) as f64 + 0.5) * self.bin as f64,
        }
    }

    /// Absorptions des blocs de `range`, d'une force d'au moins `least`.
    pub fn absorptions(&self, range: Range<i64>, least: f64) -> Vec<Absorption> {
        let mut out = Vec::new();
        if range.is_empty() {
            return out;
        }
        let sides = [Aggressor::Sell, Aggressor::Buy];
        let from = range.start.div_euclid(BLOCK) * BLOCK;
        // Blocs de l'heure qui précède, et somme de leurs volumes aux extrêmes.
        let mut before: std::collections::VecDeque<(i64, i64)> = std::collections::VecDeque::new();
        let mut sum = 0i64;
        for (&start, dots) in self.blocks.range(from.saturating_sub(HOUR)..range.end) {
            while before.front().is_some_and(|(at, _)| *at < start - HOUR) {
                sum -= before.pop_front().map_or(0, |(_, q)| q);
            }
            let edges = sides.map(|s| self.edge(dots, s));
            let next = start + BLOCK;
            if start >= from && before.len() >= ENOUGH && self.last_ns >= next + BLOCK {
                let mean = sum as f64 / (2 * before.len()) as f64;
                let after = self.blocks.get(&next);
                for (side, e) in sides.into_iter().zip(&edges) {
                    let held = after.is_none_or(|d| match side {
                        Aggressor::Sell => d.first().is_none_or(|d| d.row >= e.row),
                        Aggressor::Buy => d.last().is_none_or(|d| d.row <= e.row),
                    });
                    let strength = e.qty as f64 / mean.max(1.0);
                    if held && e.qty >= 2 * e.against && strength >= least {
                        out.push(Absorption {
                            ts_ns: start + BLOCK / 2,
                            price: e.price,
                            qty: e.qty,
                            aggressor: side,
                            strength,
                        });
                    }
                }
            }
            let volume = edges[0].qty + edges[1].qty;
            before.push_back((start, volume));
            sum += volume;
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Aggressor::{Buy, Sell};

    const S: i64 = SECOND;

    /// Une case vaut un tick : le prix reste sous 56 000.
    fn dots(list: &[(i64, i64, i64, Aggressor)]) -> Dots {
        let mut d = Dots::default();
        for &(ts, price, qty, side) in list {
            d.add(ts, Price(price), qty, side);
        }
        d
    }
    fn plain(b: &[Bubble]) -> Vec<(i64, f64, i64, i64)> {
        b.iter()
            .map(|b| (b.start_ns / S, b.price, b.buy, b.sell))
            .collect()
    }

    #[test]
    fn bubbles_checked_by_hand() {
        let d = dots(&[
            (0, 100, 5, Buy),
            (S / 2, 100, 3, Sell),
            (S / 2, 103, 2, Buy),
            (S + 1, 101, 8, Sell),
            (12 * S, 100, 1, Buy),
        ]);
        assert_eq!(d.group(1), Some(1));
        assert_eq!(
            plain(&d.bubbles(S, 1, 0..20 * S)),
            [
                (0, 100.5, 5, 3),
                (0, 103.5, 2, 0),
                (1, 101.5, 0, 8),
                (12, 100.5, 1, 0)
            ]
        );
        // Dix secondes et deux ticks : 100-101 a 8 à 100 et 8 à 101, soit 100,5 + 0,5.
        assert_eq!(
            plain(&d.bubbles(10 * S, 2, 0..20 * S)),
            [(0, 101.0, 5, 11), (0, 103.5, 2, 0), (10, 100.5, 1, 0)]
        );
        assert_eq!(plain(&d.bubbles(S, 1, S..2 * S)), [(1, 101.5, 0, 8)]);
        assert!(Dots::default().bubbles(S, 1, 0..S).is_empty());
    }

    #[test]
    fn the_order_of_arrival_does_not_matter() {
        let mut list = vec![(0, 100, 5, Buy), (S, 101, 2, Sell), (S, 99, 4, Sell)];
        let a = dots(&list).bubbles(S, 1, 0..9 * S);
        list.reverse();
        assert_eq!(a, dots(&list).bubbles(S, 1, 0..9 * S));
    }

    /// Trente blocs calmes : 10 vendus à 100, 10 achetés à 105. Puis 80 vendus
    /// à 100 et 101, et un bloc suivant au prix `after`.
    fn tape(bought: i64, after: i64) -> Dots {
        let mut list = Vec::new();
        for n in 0..30 {
            list.push((n * BLOCK, 100, 10, Sell));
            list.push((n * BLOCK, 105, 10, Buy));
        }
        list.push((30 * BLOCK, 100, 60, Sell));
        list.push((30 * BLOCK, 101, 20, Sell));
        list.push((30 * BLOCK, 100, bought, Buy));
        list.push((31 * BLOCK, after, 1, Buy));
        list.push((32 * BLOCK, 104, 1, Buy));
        dots(&list)
    }

    #[test]
    fn absorption_checked_by_hand() {
        // Moyenne des trente blocs : (10 + 10) / 2 = 10. Force : 80 / 10.
        let found = tape(40, 100).absorptions(0..40 * BLOCK, 4.0);
        assert_eq!(
            found,
            [Absorption {
                ts_ns: 30 * BLOCK + BLOCK / 2,
                price: 100.75,
                qty: 80,
                aggressor: Sell,
                strength: 8.0,
            }]
        );
        let none = |d: Dots, least| d.absorptions(0..40 * BLOCK, least).is_empty();
        assert!(none(tape(40, 100), 8.1), "trop faible");
        assert!(none(tape(41, 100), 4.0), "achats de plus de la moitié");
        assert!(none(tape(40, 99), 4.0), "le prix a cédé");
        let before = 20 * BLOCK..40 * BLOCK;
        assert_eq!(tape(40, 100).absorptions(before, 4.0), found, "même force");
    }

    #[test]
    fn absorption_waits_for_the_next_block_to_end() {
        let mut d = tape(0, 102);
        assert_eq!(d.absorptions(0..40 * BLOCK, 4.0).len(), 1);
        d.blocks.remove(&(32 * BLOCK));
        d.last_ns = 32 * BLOCK - 1;
        assert!(d.absorptions(0..40 * BLOCK, 4.0).is_empty());
    }

    #[test]
    fn buyers_absorbed_at_the_top() {
        let mut list: Vec<_> = (0..30).map(|n| (n * BLOCK, 100, 10, Buy)).collect();
        list.push((30 * BLOCK, 100, 50, Buy));
        list.push((32 * BLOCK, 90, 1, Buy));
        let found = dots(&list).absorptions(0..40 * BLOCK, 4.0);
        // Moyenne : (0 + 10) / 2 = 5, donc 10 fois.
        assert_eq!((found.len(), found[0].aggressor), (1, Buy));
        assert_eq!((found[0].price, found[0].strength), (100.5, 10.0));
    }

    #[test]
    fn trim_forgets_the_past() {
        let mut d = tape(0, 100);
        d.trim(30 * BLOCK);
        assert_eq!(d.bubbles(BLOCK, 1, 0..40 * BLOCK)[0].start_ns, 30 * BLOCK);
        assert!(
            d.absorptions(0..40 * BLOCK, 0.0).is_empty(),
            "heure inconnue"
        );
    }
}
