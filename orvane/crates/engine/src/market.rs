//! État d'un instrument, mis à jour par les événements.

use std::collections::{BTreeMap, VecDeque};

use orvane_book::Book;
use orvane_core::{Aggressor, Bar, Event, Instrument, Interval, Price, Stream, Trade};
use orvane_orderflow::Series;

const TAPE: usize = 5000;
/// Le carnet est redemandé quand il reste moins d'un quart de la profondeur connue d'un côté.
const DEPTH_LEFT: i64 = 4;

/// Prix extrêmes de l'instantané. Au-delà, les quantités sont inconnues.
#[derive(Debug, Clone, Copy)]
pub struct Known {
    pub low: Price,
    pub high: Price,
    half: i64,
    /// Un instantané plus récent est déjà demandé.
    renewing: bool,
}

/// Quantités échangées à un prix, par agresseur.
#[derive(Debug, Clone, Copy, Default)]
pub struct Traded {
    pub buy: i64,
    pub sell: i64,
}

#[derive(Debug)]
pub struct Market {
    pub instrument: Instrument,
    pub book: Option<Book>,
    pub known: Option<Known>,
    pub book_ts_ns: i64,
    pub tape: VecDeque<Trade>,
    pub series: Vec<Series>,
    pub traded: BTreeMap<Price, Traded>,
    /// Début du cumul par prix : ouverture d'Orvane, coupure ou minuit UTC.
    pub traded_since_ns: i64,
    pub trade_ts_ns: i64,
}

/// Le carnet est à redemander à la bourse.
#[derive(Debug, PartialEq, Eq)]
pub struct NeedsBook;

impl Market {
    pub fn new(instrument: Instrument) -> Self {
        Self {
            instrument,
            book: None,
            known: None,
            book_ts_ns: 0,
            tape: VecDeque::with_capacity(TAPE),
            series: Interval::ALL.into_iter().map(Series::new).collect(),
            traded: BTreeMap::new(),
            traded_since_ns: 0,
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
                if self.book.is_none() {
                    return Err(NeedsBook);
                }
            }
            Event::BookDelta(d) => {
                let Some(book) = &mut self.book else {
                    return Ok(());
                };
                if book.apply(d).is_err() {
                    self.book = None;
                    return Err(NeedsBook);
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
                Stream::Book => self.book = None,
            },
            Event::Instruments(_) | Event::Connection(..) => {}
        }
        Ok(())
    }

    /// La liaison est coupée : plus rien n'est garanti à jour.
    pub fn interrupt(&mut self) {
        self.book = None;
        self.known = None;
        self.lose_trades();
    }

    fn lose_trades(&mut self) {
        for s in &mut self.series {
            s.interrupt();
        }
        self.traded.clear();
        self.traded_since_ns = 0;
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

        let ts = t.meta.ts_exchange_ns;
        if self.traded_since_ns == 0 {
            self.traded_since_ns = ts;
        } else if Interval::D1.start_of(ts) > self.traded_since_ns {
            self.traded.clear();
            self.traded_since_ns = Interval::D1.start_of(ts);
        }
        let at = self.traded.entry(t.price).or_default();
        match t.aggressor {
            Aggressor::Buy => at.buy += t.qty.0,
            Aggressor::Sell => at.sell += t.qty.0,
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
