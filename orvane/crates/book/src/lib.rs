//! Carnet L2 reconstruit à partir d'un instantané et de mises à jour numérotées.

pub mod heat;

pub use heat::Heat;

use std::collections::BTreeMap;

use orvane_core::{BookDelta, BookSnapshot, Level, Price, Qty};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Applied {
    Yes,
    /// Déjà contenue dans le carnet : ignorée.
    Stale,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum BookError {
    #[error("trou de séquence : attendu {expected}, reçu {received}")]
    Gap { expected: u64, received: u64 },
    #[error("carnet croisé : achat {bid:?} et vente {ask:?}")]
    Crossed { bid: Price, ask: Price },
}

/// Variation de la quantité au repos à un prix.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Change {
    /// Vrai du côté des achats.
    pub is_bid: bool,
    pub price: Price,
    pub before: i64,
    pub after: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Book {
    bids: BTreeMap<Price, Qty>,
    asks: BTreeMap<Price, Qty>,
    sequence: u64,
}

impl Book {
    pub fn from_snapshot(s: &BookSnapshot) -> Result<Self, BookError> {
        let mut book = Self {
            bids: BTreeMap::new(),
            asks: BTreeMap::new(),
            sequence: s.meta.sequence,
        };
        set(&mut book.bids, &s.bids);
        set(&mut book.asks, &s.asks);
        book.check()?;
        Ok(book)
    }

    /// Après une erreur, le carnet n'est plus fiable : il faut repartir d'un
    /// nouvel instantané.
    pub fn apply(&mut self, d: &BookDelta) -> Result<Applied, BookError> {
        self.apply_with(d, |_| {})
    }

    /// Même chose, en signalant chaque variation de quantité.
    pub fn apply_with(
        &mut self,
        d: &BookDelta,
        mut changed: impl FnMut(Change),
    ) -> Result<Applied, BookError> {
        if d.meta.sequence <= self.sequence {
            return Ok(Applied::Stale);
        }
        let expected = self.sequence + 1;
        if d.first_sequence > expected {
            return Err(BookError::Gap {
                expected,
                received: d.first_sequence,
            });
        }
        for (is_bid, side, levels) in [
            (true, &mut self.bids, &d.bids),
            (false, &mut self.asks, &d.asks),
        ] {
            for l in levels {
                let before = side.get(&l.price).map_or(0, |q| q.0);
                if before != l.qty.0 {
                    changed(Change {
                        is_bid,
                        price: l.price,
                        before,
                        after: l.qty.0,
                    });
                }
            }
            set(side, levels);
        }
        self.sequence = d.meta.sequence;
        self.check()?;
        Ok(Applied::Yes)
    }

    fn check(&self) -> Result<(), BookError> {
        match (self.best_bid(), self.best_ask()) {
            (Some(b), Some(a)) if b.price >= a.price => Err(BookError::Crossed {
                bid: b.price,
                ask: a.price,
            }),
            _ => Ok(()),
        }
    }

    pub fn sequence(&self) -> u64 {
        self.sequence
    }

    pub fn best_bid(&self) -> Option<Level> {
        self.bids().next()
    }

    pub fn best_ask(&self) -> Option<Level> {
        self.asks().next()
    }

    /// Prix moyen d'un ordre immédiat de `amount`, en ticks × pas, qui prend les ventes, ou les
    /// achats. `None` : la partie connue du carnet ne suffit pas.
    pub fn average(&self, takes_asks: bool, amount: f64) -> Option<f64> {
        let (mut left, mut qty) = (amount, 0.0);
        let mut visit = |l: Level| {
            let money = l.price.0 as f64 * l.qty.0 as f64;
            let part = money.min(left);
            left -= part;
            qty += part / l.price.0 as f64;
            left > 0.0
        };
        if takes_asks {
            self.asks().take_while(|l| visit(*l)).for_each(drop);
        } else {
            self.bids().take_while(|l| visit(*l)).for_each(drop);
        }
        (left <= 0.0 && qty > 0.0).then(|| amount / qty)
    }

    /// Quantité au repos d'un côté à ce prix.
    pub fn shown(&self, is_bid: bool, price: Price) -> Qty {
        let side = if is_bid { &self.bids } else { &self.asks };
        side.get(&price).copied().unwrap_or_default()
    }

    /// Quantité au repos à ce prix, à l'achat ou à la vente.
    pub fn resting(&self, price: Price) -> Qty {
        let side = self.bids.get(&price).or_else(|| self.asks.get(&price));
        side.copied().unwrap_or_default()
    }

    /// Prix les plus éloignés que l'on connaisse : achat le plus bas, vente la plus haute.
    pub fn extremes(&self) -> Option<(Price, Price)> {
        Some((*self.bids.keys().next()?, *self.asks.keys().next_back()?))
    }

    /// Du meilleur prix au plus éloigné.
    pub fn bids(&self) -> impl Iterator<Item = Level> + '_ {
        self.bids.iter().rev().map(level)
    }

    /// Du meilleur prix au plus éloigné.
    pub fn asks(&self) -> impl Iterator<Item = Level> + '_ {
        self.asks.iter().map(level)
    }
}

fn level((&price, &qty): (&Price, &Qty)) -> Level {
    Level { price, qty }
}

fn set(side: &mut BTreeMap<Price, Qty>, levels: &[Level]) {
    for l in levels {
        if l.qty == Qty(0) {
            side.remove(&l.price);
        } else {
            side.insert(l.price, l.qty);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use orvane_core::{InstrumentId, Meta, Quality, Source};
    use proptest::prelude::*;

    fn meta(sequence: u64) -> Meta {
        Meta {
            instrument: InstrumentId(1),
            source: Source::BinanceSpot,
            ts_exchange_ns: 0,
            ts_received_ns: 0,
            sequence,
            quality: Quality::Live,
        }
    }
    fn levels(l: &[(i64, i64)]) -> Vec<Level> {
        l.iter()
            .map(|&(p, q)| Level {
                price: Price(p),
                qty: Qty(q),
            })
            .collect()
    }
    fn delta(first: u64, last: u64, bids: &[(i64, i64)], asks: &[(i64, i64)]) -> BookDelta {
        BookDelta {
            meta: meta(last),
            first_sequence: first,
            bids: levels(bids),
            asks: levels(asks),
        }
    }
    fn book() -> Book {
        Book::from_snapshot(&BookSnapshot {
            meta: meta(100),
            bids: levels(&[(99, 5), (98, 7)]),
            asks: levels(&[(101, 4), (102, 9)]),
        })
        .unwrap()
    }

    #[test]
    fn updates_insert_replace_and_remove() {
        let mut b = book();
        // La première mise à jour peut chevaucher l'instantané.
        let d = delta(95, 103, &[(99, 0), (100, 2)], &[(101, 6)]);
        assert_eq!(b.apply(&d), Ok(Applied::Yes));
        assert_eq!(b.bids().collect::<Vec<_>>(), levels(&[(100, 2), (98, 7)]));
        assert_eq!(b.asks().collect::<Vec<_>>(), levels(&[(101, 6), (102, 9)]));
        assert_eq!(b.sequence(), 103);
    }

    #[test]
    fn an_immediate_order_is_priced_level_by_level() {
        let b = book();
        assert_eq!(
            (b.resting(Price(98)), b.resting(Price(102))),
            (Qty(7), Qty(9))
        );
        assert_eq!(b.resting(Price(100)), Qty(0));
        // 4 à 101, puis 2 à 102.
        assert_eq!(b.average(true, 404.0), Some(101.0));
        assert!((b.average(true, 608.0).unwrap() - 608.0 / 6.0).abs() < 1e-9);
        assert_eq!(b.average(false, 495.0), Some(99.0));
        assert_eq!(b.average(false, 5000.0), None);
    }

    #[test]
    fn stale_updates_change_nothing() {
        let mut b = book();
        assert_eq!(
            b.apply(&delta(90, 100, &[(50, 1)], &[])),
            Ok(Applied::Stale)
        );
        assert_eq!(b, book());
    }

    #[test]
    fn a_gap_is_reported_and_not_applied() {
        let mut b = book();
        assert_eq!(
            b.apply(&delta(102, 104, &[(50, 1)], &[])),
            Err(BookError::Gap {
                expected: 101,
                received: 102
            })
        );
        assert_eq!(b, book());
    }

    #[test]
    fn a_crossed_book_is_reported() {
        let r = book().apply(&delta(101, 101, &[(101, 1)], &[]));
        assert!(matches!(r, Err(BookError::Crossed { .. })));
    }

    proptest! {
        /// Référence naïve : la dernière quantité reçue pour chaque prix.
        #[test]
        fn matches_a_naive_model(updates in prop::collection::vec(
            (any::<bool>(), 0i64..20, 0i64..4), 1..200)) {
            let mut b = book();
            let mut bids = vec![0i64; 20];
            let mut asks = vec![0i64; 20];
            (bids[19], bids[18], asks[1], asks[2]) = (5, 7, 4, 9);
            for (i, &(is_bid, offset, qty)) in updates.iter().enumerate() {
                let seq = 101 + i as u64;
                // Achats de 80 à 99, ventes de 100 à 119 : jamais croisé.
                let d = if is_bid {
                    bids[offset as usize] = qty;
                    delta(seq, seq, &[(80 + offset, qty)], &[])
                } else {
                    asks[offset as usize] = qty;
                    delta(seq, seq, &[], &[(100 + offset, qty)])
                };
                prop_assert_eq!(b.apply(&d), Ok(Applied::Yes));
            }
            let want = |side: &[i64], base: i64| -> Vec<(i64, i64)> {
                side.iter().enumerate().filter(|(_, q)| **q > 0)
                    .map(|(i, q)| (base + i as i64, *q)).collect()
            };
            let mut got: Vec<_> = b.bids().map(|l| (l.price.0, l.qty.0)).collect();
            got.reverse();
            prop_assert_eq!(got, want(&bids, 80));
            let got: Vec<_> = b.asks().map(|l| (l.price.0, l.qty.0)).collect();
            prop_assert_eq!(got, want(&asks, 100));
        }
    }
}
