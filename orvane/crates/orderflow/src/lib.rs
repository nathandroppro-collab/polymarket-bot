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
    /// Les barres de la bourse disent leur dernière transaction. Sinon, elles arrivent
    /// entières chaque seconde et les transactions n'y apportent que le prix, puis le partage
    /// entre achats et ventes dès qu'elles sont toutes connues.
    numbered: bool,
    bars: VecDeque<Bar>,
    recent: VecDeque<Trade>,
    /// Dernière transaction incluse ; `None` tant que la bourse n'a pas donné la barre en cours.
    included: Option<u64>,
    /// Dernière transaction reçue sans interruption depuis.
    last: Option<u64>,
    /// Change quand des barres anciennes changent : l'affichage doit tout relire.
    epoch: u64,
}

impl Series {
    pub fn new(interval: Interval) -> Self {
        Self::numbered(interval, true)
    }
    pub fn numbered(interval: Interval, numbered: bool) -> Self {
        Self {
            interval,
            numbered,
            bars: VecDeque::new(),
            recent: VecDeque::new(),
            included: None,
            last: None,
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
        self.last = None;
        self.recent.clear();
        if !self.numbered
            && let Some(b) = self.bars.back_mut()
        {
            *b = b.unsplit(b.volume());
        }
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
        if !self.numbered {
            self.on_whole_bar(bar);
            return;
        }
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

    /// Barre entière. La nôtre est gardée si elle compte au moins autant : elle est plus récente.
    fn on_whole_bar(&mut self, bar: Bar) {
        self.included = Some(bar.meta.sequence);
        let at = self.bars.partition_point(|b| b.start_ns < bar.start_ns);
        let is_last = at + 1 >= self.bars.len();
        match self.bars.get_mut(at).filter(|b| b.start_ns == bar.start_ns) {
            Some(b) if b.split && agrees(b.volume(), bar.volume(), is_last) => {
                b.open = bar.open;
                b.high = b.high.max(bar.high);
                b.low = b.low.min(bar.low);
                b.meta.ts_received_ns = bar.meta.ts_received_ns;
            }
            Some(b) => *b = bar,
            None => self.bars.insert(at, bar),
        }
        self.trim();
    }

    /// Prix d'une transaction, et son volume si la barre est faite de nos transactions.
    fn follow_price(&mut self, t: &Trade) -> bool {
        let follows = self.last.replace(t.meta.sequence) == t.meta.sequence.checked_sub(1);
        let start_ns = self.interval.start_of(t.meta.ts_exchange_ns);
        let (true, Some(last)) = (self.included.is_some(), self.bars.back_mut()) else {
            return false;
        };
        if last.start_ns != start_ns || last.split {
            let is_new = last.start_ns < start_ns;
            let added = self.include(t);
            // Sans la transaction précédente, rien ne prouve que la barre commence ici.
            if is_new
                && !follows
                && let Some(b) = self.bars.back_mut()
            {
                *b = b.unsplit(b.volume());
            }
            return added;
        }
        last.high = last.high.max(t.price);
        last.low = last.low.min(t.price);
        last.close = t.price;
        last.meta.ts_received_ns = t.meta.ts_received_ns;
        true
    }

    /// Partage entre achats et ventes des barres dont `known` connaît toutes les transactions,
    /// de la plus récente à la plus ancienne : `(achats, ventes, Σ prix × quantité, nombre)`.
    /// Il n'est retenu que s'il redonne le volume de la bourse.
    pub fn refine(&mut self, known: impl Fn(i64, i64) -> Option<(i64, i64, i64, u64)>) {
        let length = self.interval.nanos();
        let mut is_last = true;
        for b in self.bars.iter_mut().rev() {
            let is_last = std::mem::replace(&mut is_last, false);
            if b.split {
                continue;
            }
            let Some((buy, sell, notional, trades)) = known(b.start_ns, b.start_ns + length) else {
                return;
            };
            if agrees(buy + sell, b.volume(), is_last) {
                (b.buy, b.sell) = (Qty(buy), Qty(sell));
                (b.notional, b.trades) = (notional, trades);
                (b.split, b.valued) = (true, true);
            }
        }
    }

    /// Renvoie vrai si les barres ont changé.
    pub fn on_trade(&mut self, trade: &Trade) -> bool {
        if !self.numbered {
            return self.follow_price(trade);
        }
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
                split: true,
                notional: 0,
                valued: true,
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

/// Volume de nos transactions face à celui de la bourse. Dans la barre en cours, nous pouvons
/// avoir reçu une transaction qu'elle n'a pas encore comptée.
fn agrees(ours: i64, theirs: i64, is_last: bool) -> bool {
    ours == theirs || is_last && ours > theirs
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
            split: true,
            notional: 0,
            valued: true,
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

    /// Barre entière de la bourse, sans partage entre achats et ventes.
    fn whole(start: i64, ohlc: [i64; 4], volume: i64) -> Bar {
        bar(0, start, ohlc, 0, 0, 0).unsplit(volume)
    }
    fn volumes(s: &Series) -> Vec<(i64, bool)> {
        s.bars().iter().map(|b| (b.volume(), b.split)).collect()
    }

    #[test]
    fn a_whole_bar_is_split_once_every_trade_is_known() {
        let mut s = Series::numbered(Interval::M1, false);
        assert!(!s.on_trade(&trade(1, 1, 100, 3, Buy)), "aucune barre");
        s.on_bar(whole(0, [100, 101, 99, 100], 10));
        // Le prix suit la transaction ; le volume attend la bourse.
        assert!(s.on_trade(&trade(2, 5, 103, 4, Buy)));
        assert_eq!((s.bars()[0].high.0, s.bars()[0].close.0), (103, 103));
        assert_eq!(volumes(&s), [(10, false)]);
        s.on_bar(whole(0, [100, 103, 99, 103], 14));
        s.refine(|start, end| {
            assert_eq!((start, end), (0, MINUTE));
            Some((8, 6, 1_400, 5))
        });
        assert_eq!(shape(&s.bars()[0]), (0, [100, 103, 99, 103], 8, 6, 5));
        // Ensuite chaque transaction s'ajoute, et une barre en retard ne retire rien.
        s.on_trade(&trade(3, 9, 102, 1, Sell));
        s.on_bar(whole(0, [100, 103, 99, 103], 14));
        assert_eq!(shape(&s.bars()[0]), (0, [100, 103, 99, 102], 8, 7, 6));
        // La bourse en compte davantage : il nous en manque, le partage n'est plus sûr.
        s.on_bar(whole(0, [100, 103, 99, 102], 20));
        assert_eq!(volumes(&s), [(20, false)]);
    }

    #[test]
    fn a_split_that_does_not_add_up_is_refused() {
        let mut s = Series::numbered(Interval::M1, false);
        s.on_history(&[0, 1, 2, 3].map(|i| whole(i * MINUTE, [1; 4], 10)));
        s.on_bar(whole(4 * MINUTE, [1; 4], 10));
        // La première minute est juste, mais une transaction manque dans la deuxième.
        s.refine(|start, _| match start / MINUTE {
            0 | 2 => Some((5, 5, 10, 2)),
            3 => Some((6, 5, 11, 2)),
            // Dans la barre en cours, nous pouvons être en avance sur la bourse.
            4 => Some((9, 3, 12, 4)),
            _ => None,
        });
        assert_eq!(
            volumes(&s),
            [
                (10, false),
                (10, false),
                (10, true),
                (10, false),
                (12, true)
            ]
        );
    }

    #[test]
    fn a_new_bar_is_ours_only_if_no_trade_is_missing() {
        let mut s = Series::numbered(Interval::M1, false);
        s.on_bar(whole(0, [100; 4], 5));
        s.on_trade(&trade(1, 9, 100, 1, Buy));
        s.on_trade(&trade(2, MINUTE, 101, 3, Buy));
        s.on_trade(&trade(5, 2 * MINUTE, 102, 2, Sell));
        assert_eq!(volumes(&s), [(5, false), (3, true), (2, false)]);
        s.on_trade(&trade(6, 3 * MINUTE, 103, 7, Buy));
        s.interrupt();
        assert_eq!(volumes(&s)[3], (7, false), "la suite manquera");
        assert!(!s.on_trade(&trade(9, 3 * MINUTE + 1, 104, 1, Buy)));
    }
}
