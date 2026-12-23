//! État d'un instrument, mis à jour par les événements.

use std::collections::VecDeque;

use orvane_book::{Book, Heat};
use orvane_core::{Bar, Event, Fill, Instrument, Interval, Price, Stream, Trade};
use orvane_orderflow::{Flow, Series};

const TAPE: usize = 5000;
/// Le carnet est redemandé quand il reste moins d'un quart de la profondeur connue d'un côté.
const DEPTH_LEFT: i64 = 4;
/// Durée sur laquelle le DOM additionne les ajouts et les retraits.
pub const CHANGES_NS: i64 = 5_000_000_000;
const DAY: i64 = Interval::D1.nanos();

/// Prix extrêmes de l'instantané. Au-delà, les quantités sont inconnues.
#[derive(Debug, Clone, Copy)]
pub struct Known {
    pub low: Price,
    pub high: Price,
    half: i64,
    /// Un instantané plus récent est déjà demandé.
    renewing: bool,
}

/// Variation de la quantité au repos à un prix, d'une mise à jour à l'autre.
#[derive(Debug, Clone, Copy)]
pub struct Change {
    pub ts_ns: i64,
    pub price: Price,
    pub delta: i64,
}

#[derive(Debug)]
pub struct Market {
    pub instrument: Instrument,
    pub book: Option<Book>,
    pub known: Option<Known>,
    pub book_ts_ns: i64,
    pub tape: VecDeque<Trade>,
    pub series: Vec<Series>,
    pub flow: Flow,
    pub heat: Heat,
    /// Variations du carnet des dernières secondes.
    pub changes: VecDeque<Change>,
    kept_day: i64,
    /// L'enregistrement local est en cours de relecture pour la heatmap.
    pub reading: bool,
    pub trade_ts_ns: i64,
}

/// Le carnet est à redemander à la bourse.
#[derive(Debug, PartialEq, Eq)]
pub struct NeedsBook;

impl Market {
    pub fn new(instrument: Instrument) -> Self {
        let unit = instrument.price.to_f64(1) * instrument.qty.to_f64(1);
        Self {
            instrument,
            book: None,
            known: None,
            book_ts_ns: 0,
            tape: VecDeque::with_capacity(TAPE),
            series: Interval::ALL.into_iter().map(Series::new).collect(),
            flow: Flow::new(unit),
            heat: Heat::default(),
            changes: VecDeque::new(),
            kept_day: 0,
            reading: false,
            trade_ts_ns: 0,
        }
    }

    pub fn series(&self, interval: Interval) -> Option<&Series> {
        self.series.iter().find(|s| s.interval() == interval)
    }

    pub fn on_event(&mut self, event: &Event) -> Result<(), NeedsBook> {
        match event {
            Event::Trade(t) => self.on_trade(t),
            Event::BookSnapshot(s) => {
                self.book = Book::from_snapshot(s).ok();
                self.book_ts_ns = s.meta.ts_received_ns;
                self.known = match (s.bids.last(), s.asks.last()) {
                    (Some(b), Some(a)) => Some(Known {
                        low: b.price,
                        high: a.price,
                        half: (a.price.0 - b.price.0) / 2,
                        renewing: false,
                    }),
                    _ => None,
                };
                self.changes.clear();
                if self.book.is_none() {
                    self.heat.stop();
                    return Err(NeedsBook);
                }
                self.heat.on_snapshot(&s.bids, &s.asks);
            }
            Event::BookDelta(d) => {
                let Some(book) = &mut self.book else {
                    return Ok(());
                };
                let ts_ns = d.meta.ts_exchange_ns;
                self.heat.advance(ts_ns);
                let (heat, changes) = (&mut self.heat, &mut self.changes);
                let applied = book.apply_with(d, |price, delta| {
                    heat.change(price, delta);
                    changes.push_back(Change {
                        ts_ns,
                        price,
                        delta,
                    });
                });
                if applied.is_err() {
                    self.lose_book();
                    return Err(NeedsBook);
                }
                if let (Some(bid), Some(ask)) = (book.best_bid(), book.best_ask()) {
                    self.heat.best(bid.price, ask.price);
                }
                while self
                    .changes
                    .front()
                    .is_some_and(|c| c.ts_ns <= ts_ns - CHANGES_NS)
                {
                    self.changes.pop_front();
                }
                self.book_ts_ns = d.meta.ts_received_ns;
                if self.known_depth_is_short() {
                    // Le carnet reste juste en attendant le nouvel instantané.
                    return Err(NeedsBook);
                }
            }
            Event::Bar(b) => self.on_bar(b),
            Event::History(_, interval, bars) => {
                if let Some(s) = self.series.iter_mut().find(|s| s.interval() == *interval) {
                    s.on_history(bars);
                }
            }
            Event::Gap(g) => match g.stream {
                Stream::Trades => self.lose_trades(),
                Stream::Book => self.lose_book(),
            },
            Event::Backfill(_, fills) => {
                self.flow.on_backfill(fills);
                // Une paire calme montre au moins ses dernières transactions.
                if self.tape.is_empty() {
                    let last = &fills[fills.len().saturating_sub(TAPE)..];
                    self.tape.extend(last.iter().map(|f| f.trade.clone()));
                    let ts = |f: &Fill| f.trade.meta.ts_received_ns;
                    self.trade_ts_ns = last.last().map_or(0, ts);
                }
            }
            Event::Instruments(_) | Event::Connection(..) => {}
        }
        Ok(())
    }

    /// La liaison est coupée : plus rien n'est garanti à jour.
    pub fn interrupt(&mut self) {
        self.lose_book();
        self.known = None;
        self.lose_trades();
    }

    fn lose_book(&mut self) {
        self.book = None;
        self.heat.stop();
        self.changes.clear();
    }

    fn lose_trades(&mut self) {
        for s in &mut self.series {
            s.interrupt();
        }
    }

    fn on_bar(&mut self, bar: &Bar) {
        if let Some(s) = self
            .series
            .iter_mut()
            .find(|s| s.interval() == bar.interval)
        {
            s.on_bar(*bar);
        }
    }

    fn on_trade(&mut self, t: &Trade) {
        for s in &mut self.series {
            s.on_trade(t);
        }
        if self.tape.len() == TAPE {
            self.tape.pop_front();
        }
        self.tape.push_back(t.clone());
        self.trade_ts_ns = t.meta.ts_received_ns;

        self.flow.on_trade(t);
        // La veille reste lisible jusqu'à minuit suivant.
        let day = Interval::D1.start_of(t.meta.ts_exchange_ns);
        if day > self.kept_day {
            self.kept_day = day;
            self.flow.trim(day - DAY);
        }
    }

    /// Vrai une seule fois par instantané.
    fn known_depth_is_short(&mut self) -> bool {
        let (Some(k), Some(book)) = (&mut self.known, &self.book) else {
            return false;
        };
        let left = match (book.best_bid(), book.best_ask()) {
            (Some(bid), Some(ask)) => (bid.price.0 - k.low.0).min(k.high.0 - ask.price.0),
            _ => 0,
        };
        let short = !k.renewing && left < k.half / DEPTH_LEFT;
        k.renewing |= short;
        short
    }
}
