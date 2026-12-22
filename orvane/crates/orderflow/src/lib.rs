//! Agrégation des transactions : barres, volume par prix, sommes ancrées.

pub mod anchor;
pub mod dots;
pub mod flow;
pub mod profile;

pub use anchor::Anchor;
pub use flow::Flow;

use std::collections::VecDeque;

use orvane_core::{Aggressor, Bar, Interval, Qty, Trade};

const MAX_BARS: usize = 5000;
const RECENT_TRADES: usize = 20_000;

/// Barres d'un instrument pour une période.
///
/// L'historique et la barre en cours viennent de la bourse ; les transactions
/// en direct complètent la barre en cours à partir de l'identifiant de la
/// dernière transaction qu'elle contient déjà.
#[derive(Debug)]
pub struct Series {
    interval: Interval,
    bars: VecDeque<Bar>,
    recent: VecDeque<Trade>,
    /// Dernière transaction incluse ; `None` tant que la bourse n'a pas donné la barre en cours.
    included: Option<u64>,
    /// Change quand des barres anciennes changent : l'affichage doit tout relire.
    epoch: u64,
}

impl Series {
    pub fn new(interval: Interval) -> Self {
        Self {
            interval,
            bars: VecDeque::new(),
            recent: VecDeque::new(),
            included: None,
            epoch: 0,
        }
    }

    pub fn interval(&self) -> Interval {
        self.interval
    }

    pub fn bars(&self) -> &VecDeque<Bar> {
        &self.bars
    }

    pub fn epoch(&self) -> u64 {
        self.epoch
    }

    /// Faux tant que la barre en cours n'est pas garantie complète.
    pub fn is_complete(&self) -> bool {
        self.included.is_some()
    }

    /// Des transactions ont été perdues : la barre en cours n'est plus sûre
    /// jusqu'à la prochaine barre envoyée par la bourse.
    pub fn interrupt(&mut self) {
        self.included = None;
        self.recent.clear();
    }

    /// Barres closes venues de la bourse ; elles remplacent les nôtres.
    pub fn on_history(&mut self, closed: &[Bar]) {
        let Some(last) = closed.last() else { return };
        let newer = self.bars.iter().filter(|b| b.start_ns > last.start_ns);
        self.bars = closed.iter().chain(newer).copied().collect();
        self.epoch += 1;
        self.trim();
    }

    /// Barre en cours (ou tout juste close) selon la bourse.
    pub fn on_bar(&mut self, bar: Bar) {
        if let Some(ours) = self.bars.iter().rev().find(|b| b.start_ns == bar.start_ns)
            && self.included.is_some()
            && ours.meta.sequence > bar.meta.sequence
            && !self
                .recent
                .front()
                .is_some_and(|t| t.meta.sequence <= bar.meta.sequence + 1)
        {
            return; // plus ancienne que ce que nous savons compléter
        }
        while self.bars.back().is_some_and(|b| b.start_ns >= bar.start_ns) {
            self.bars.pop_back();
        }
        self.bars.push_back(bar);
        self.trim();
        self.included = Some(bar.meta.sequence);
        let later = self
            .recent
            .partition_point(|t| t.meta.sequence <= bar.meta.sequence);
        for i in later..self.recent.len() {
            let trade = self.recent[i].clone();
            self.follow(&trade);
        }
    }

    /// Renvoie vrai si les barres ont changé.
    pub fn on_trade(&mut self, trade: &Trade) -> bool {
        if self.recent.len() == RECENT_TRADES {
            self.recent.pop_front();
        }
        self.recent.push_back(trade.clone());
        self.follow(trade)
    }

    /// Ajoute la transaction si elle suit exactement la dernière incluse.
    fn follow(&mut self, trade: &Trade) -> bool {
        match self.included {
            Some(id) if trade.meta.sequence == id + 1 => self.include(trade),
            Some(id) if trade.meta.sequence > id => {
                self.included = None;
                false
            }
            _ => false,
        }
    }

    fn include(&mut self, t: &Trade) -> bool {
        let start_ns = self.interval.start_of(t.meta.ts_exchange_ns);
        if self.bars.back().is_some_and(|b| b.start_ns > start_ns) {
            return false;
        }
        if self.bars.back().is_none_or(|b| b.start_ns < start_ns) {
            self.bars.push_back(Bar {
                meta: t.meta,
                interval: self.interval,
                start_ns,
                open: t.price,
                high: t.price,
                low: t.price,
                close: t.price,
                buy: Qty(0),
                sell: Qty(0),
                notional: 0,
                trades: 0,
            });
            self.trim();
        }
        if let Some(b) = self.bars.back_mut() {
            b.meta = t.meta;
            b.high = b.high.max(t.price);
            b.low = b.low.min(t.price);
            b.close = t.price;
            b.trades += 1;
            b.notional += t.price.0 * t.qty.0;
            match t.aggressor {
                Aggressor::Buy => b.buy.0 += t.qty.0,
                Aggressor::Sell => b.sell.0 += t.qty.0,
            }
        }
        self.included = Some(t.meta.sequence);
        true
    }

    fn trim(&mut self) {
        while self.bars.len() > MAX_BARS {
            self.bars.pop_front();
        }
    }
}

#[cfg(test)]
mod testing {
    use orvane_core::{
        Aggressor, Bar, InstrumentId, Interval, Meta, Price, Qty, Quality, Source, Trade,
    };

    pub const MINUTE: i64 = 60_000_000_000;

    fn meta(id: u64, ts: i64) -> Meta {
        Meta {
            instrument: InstrumentId(0),
            source: Source::BinanceSpot,
            ts_exchange_ns: ts,
            ts_received_ns: ts,
            sequence: id,
            quality: Quality::Live,
        }
    }
    pub fn trade(id: u64, ts: i64, price: i64, qty: i64, aggressor: Aggressor) -> Trade {
        Trade {
            meta: meta(id, ts),
            price: Price(price),
            qty: Qty(qty),
            aggressor,
        }
    }
    pub fn bar(id: u64, start: i64, ohlc: [i64; 4], buy: i64, sell: i64, trades: u64) -> Bar {
        let [open, high, low, close] = ohlc.map(Price);
        Bar {
            meta: meta(id, start),
            interval: Interval::M1,
            start_ns: start,
            open,
            high,
            low,
            close,
            buy: Qty(buy),
            sell: Qty(sell),
            notional: 0,
            trades,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{MINUTE, bar, trade};

    fn shape(b: &Bar) -> (i64, [i64; 4], i64, i64, u64) {
        let ohlc = [b.open.0, b.high.0, b.low.0, b.close.0];
        (b.start_ns / MINUTE, ohlc, b.buy.0, b.sell.0, b.trades)
    }
    use Aggressor::{Buy, Sell};

    #[test]
    fn live_trades_complete_the_exchange_bar_without_double_counting() {
        let mut s = Series::new(Interval::M1);
        for t in [
            trade(9, 1, 100, 1, Buy),
            trade(10, 2, 105, 2, Buy),
            trade(11, 3, 95, 4, Sell),
        ] {
            assert!(!s.on_trade(&t), "aucune barre avant celle de la bourse");
        }
        // La bourse a déjà compté 1 à 10 ; seule la 11 s'ajoute.
        s.on_bar(bar(10, 0, [98, 105, 97, 105], 30, 20, 10));
        let want = (0, [98, 105, 95, 95], 30, 24, 11);
        assert_eq!(shape(&s.bars()[0]), want);
        // Une barre plus ancienne arrivée en retard redonne le même résultat.
        s.on_bar(bar(9, 0, [98, 104, 97, 100], 28, 20, 9));
        assert_eq!(shape(&s.bars()[0]), want);
    }

    #[test]
    fn a_late_closing_bar_keeps_the_next_one() {
        let mut s = Series::new(Interval::M1);
        s.on_bar(bar(1, 0, [100; 4], 1, 0, 1));
        s.on_trade(&trade(2, MINUTE - 1, 101, 1, Buy));
        s.on_trade(&trade(3, MINUTE, 102, 5, Sell));
        s.on_bar(bar(2, 0, [100, 101, 100, 101], 2, 0, 2));
        let got: Vec<_> = s.bars().iter().map(shape).collect();
        assert_eq!(
            got,
            [(0, [100, 101, 100, 101], 2, 0, 2), (1, [102; 4], 0, 5, 1)]
        );
    }

    #[test]
    fn after_a_loss_trades_wait_for_the_exchange_bar() {
        let mut s = Series::new(Interval::M1);
        s.on_bar(bar(1, 0, [100; 4], 1, 0, 1));
        s.interrupt();
        assert!(!s.on_trade(&trade(50, 9, 200, 1, Buy)));
        assert_eq!(s.bars()[0].trades, 1);
        s.on_bar(bar(49, 0, [100, 150, 90, 120], 40, 9, 49));
        assert_eq!(shape(&s.bars()[0]), (0, [100, 200, 90, 200], 41, 9, 50));
    }

    #[test]
    fn a_missing_trade_is_never_skipped_silently() {
        let mut s = Series::new(Interval::M1);
        s.on_bar(bar(1, 0, [100; 4], 1, 0, 1));
        assert!(!s.on_trade(&trade(3, 5, 101, 1, Buy)));
        assert!(!s.is_complete());
        // La bourse n'a compté que jusqu'à 1 : la 2 manque toujours.
        s.on_bar(bar(1, 0, [100; 4], 1, 0, 1));
        assert!(!s.is_complete());
        s.on_bar(bar(2, 0, [100; 4], 2, 0, 2));
        assert_eq!(shape(&s.bars()[0]), (0, [100, 101, 100, 101], 3, 0, 3));
    }

    #[test]
    fn history_goes_before_the_current_bar() {
        let mut s = Series::new(Interval::M1);
        s.on_bar(bar(9, 2 * MINUTE, [5; 4], 1, 1, 2));
        s.on_history(&[bar(0, 0, [3; 4], 1, 0, 1), bar(0, MINUTE, [4; 4], 1, 0, 1)]);
        let starts: Vec<_> = s.bars().iter().map(|b| b.start_ns / MINUTE).collect();
        assert_eq!(starts, [0, 1, 2]);
    }
}
