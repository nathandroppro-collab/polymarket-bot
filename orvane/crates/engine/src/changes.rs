//! Ajouts et retraits récents au carnet, pour le DOM.

use std::collections::{HashMap, VecDeque};

use orvane_core::Price;

/// Durée sur laquelle ils sont additionnés.
pub const WINDOW_NS: i64 = 5_000_000_000;
/// Ils sont réunis par tranche de cette durée : les relire ne dépend pas du débit.
const SLOT_NS: i64 = 100_000_000;

#[derive(Debug, Default)]
struct Slot {
    rank: i64,
    count: usize,
    /// Quantités ajoutée et retirée à chaque prix.
    sums: HashMap<Price, [i64; 2]>,
}

#[derive(Debug, Default)]
pub struct Changes(VecDeque<Slot>);

impl Changes {
    /// Variation de la quantité au repos à un prix, d'une mise à jour à l'autre.
    pub fn add(&mut self, ts_ns: i64, price: Price, delta: i64) {
        let rank = ts_ns.div_euclid(SLOT_NS);
        if self.0.back().is_none_or(|s| s.rank < rank) {
            self.0.push_back(Slot {
                rank,
                ..Slot::default()
            });
        }
        if let Some(slot) = self.0.back_mut() {
            slot.count += 1;
            slot.sums.entry(price).or_default()[usize::from(delta < 0)] += delta.abs();
        }
    }

    /// Oublie ce qui est sorti de la fenêtre.
    pub fn trim(&mut self, now_ns: i64) {
        let oldest = (now_ns - WINDOW_NS).div_euclid(SLOT_NS);
        while self.0.front().is_some_and(|s| s.rank < oldest) {
            self.0.pop_front();
        }
    }

    pub fn clear(&mut self) {
        self.0.clear();
    }

    /// Changements reçus dans la fenêtre.
    pub fn count(&self) -> usize {
        self.0.iter().map(|s| s.count).sum()
    }

    /// Prix, quantité ajoutée, quantité retirée. Un prix revient à chaque tranche.
    pub fn iter(&self) -> impl Iterator<Item = (Price, i64, i64)> + '_ {
        let sums = self.0.iter().flat_map(|s| &s.sums);
        sums.map(|(price, [added, removed])| (*price, *added, *removed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECOND: i64 = 1_000_000_000;

    fn sums(c: &Changes, price: i64) -> (i64, i64) {
        c.iter()
            .filter(|(p, ..)| p.0 == price)
            .fold((0, 0), |(a, r), (_, x, y)| (a + x, r + y))
    }

    #[test]
    fn only_the_last_seconds_are_added_up() {
        let mut c = Changes::default();
        c.add(0, Price(10), 4);
        c.add(SECOND, Price(10), -1);
        c.add(SECOND + 1, Price(10), 2);
        c.add(SECOND + 2, Price(11), -7);
        c.trim(SECOND + 2);
        assert_eq!((sums(&c, 10), sums(&c, 11), c.count()), ((6, 1), (0, 7), 4));
        // Six secondes après : le premier ajout est sorti, les autres pas encore.
        c.trim(6 * SECOND);
        assert_eq!((sums(&c, 10), c.count()), ((2, 1), 3));
        c.trim(7 * SECOND);
        assert_eq!(c.count(), 0);
    }

    #[test]
    fn a_late_change_joins_the_newest() {
        let mut c = Changes::default();
        c.add(3 * SECOND, Price(1), 5);
        c.add(2 * SECOND, Price(1), 5);
        assert_eq!((sums(&c, 1), c.count()), ((10, 0), 2));
    }
}
