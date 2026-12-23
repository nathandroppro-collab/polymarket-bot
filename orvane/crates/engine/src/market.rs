//! État d'un instrument, mis à jour par les événements.

use std::collections::VecDeque;

use orvane_book::{Book, Heat};
use orvane_core::{
    Bar, BookSnapshot, Event, Fill, Instrument, Interval, Level, Meta, Price, Quality, Stream,
    Trade,
};
use orvane_orderflow::{Flow, Hidden, Series};

use orvane_execution::Depth;

use crate::changes::Changes;
use crate::trading::Wire;

const TAPE: usize = 5000;
/// Le carnet est redemandé quand il reste moins d'un quart de la profondeur connue d'un côté.
const DEPTH_LEFT: i64 = 4;
/// Part de la demi-profondeur dont le carnet peut glisser avant que la heatmap ne le suive.
const SLIDE: i64 = 8;
const DAY: i64 = Interval::D1.nanos();

/// Prix extrêmes de l'instantané. Au-delà, les quantités sont inconnues.
#[derive(Debug, Clone, Copy)]
pub struct Known {
    pub low: Price,
    pub high: Price,
    half: i64,
    /// Prix extrêmes au dernier départ de la heatmap.
    anchor: (Price, Price),
    /// Un instantané plus récent est déjà demandé.
    renewing: bool,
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
    /// Niveaux qui se rechargent.
    pub hidden: Hidden,
    pub heat: Heat,
    /// Variations du carnet des dernières secondes.
    pub changes: Changes,
    kept_day: i64,
    /// L'enregistrement local est en cours de relecture pour la heatmap.
    pub reading: bool,
    pub trade_ts_ns: i64,
    /// Compte simulé qui suit ce marché.
    pub wire: Option<Wire>,
}

/// Le carnet est à redemander à la bourse.
#[derive(Debug, PartialEq, Eq)]
pub struct NeedsBook;

impl Market {
    pub fn new(instrument: Instrument) -> Self {
        let unit = instrument.price.to_f64(1) * instrument.qty.to_f64(1);
        let numbered = instrument.source.numbers_bars();
        let coarse = instrument.coarse;
        Self {
            instrument,
            book: None,
            known: None,
            book_ts_ns: 0,
            tape: VecDeque::with_capacity(TAPE),
            series: Interval::ALL
                .into_iter()
                .map(|i| Series::numbered(i, numbered))
                .collect(),
            flow: Flow::new(unit),
            hidden: Hidden::new(unit),
            heat: if coarse > 1 {
                Heat::with_bin(coarse)
            } else {
                Heat::default()
            },
            changes: Changes::default(),
            kept_day: 0,
            reading: false,
            trade_ts_ns: 0,
            wire: None,
        }
    }

    pub fn series(&self, interval: Interval) -> Option<&Series> {
        self.series.iter().find(|s| s.interval() == interval)
    }

    pub fn depth(&self) -> Option<Depth<'_>> {
        let book = self.book.as_ref()?;
        Some(Depth {
            book,
            ts_ns: self.book_ts_ns,
        })
    }

    /// Partie connue du carnet, telle qu'un instantané la donnerait.
    pub fn mark(&self) -> Option<BookSnapshot> {
        let (book, known) = (self.book.as_ref()?, self.known?);
        let inside = |l: &Level| (known.low..=known.high).contains(&l.price);
        Some(BookSnapshot {
            meta: Meta {
                instrument: self.instrument.id,
                source: self.instrument.source,
                ts_exchange_ns: self.book_ts_ns,
                ts_received_ns: self.book_ts_ns,
                sequence: book.sequence(),
                quality: Quality::Live,
            },
            bids: book.bids().filter(inside).collect(),
            asks: book.asks().filter(inside).collect(),
        })
    }

    pub fn on_event(&mut self, event: &Event) -> Result<(), NeedsBook> {
        let now = match event {
            Event::Trade(t) => t.meta.ts_received_ns,
            Event::BookSnapshot(s) => s.meta.ts_received_ns,
            Event::BookDelta(d) => d.meta.ts_received_ns,
            _ => return self.apply(event),
        };
        let Some(wire) = self.wire.take_if(|w| w.is_on()) else {
            return self.apply(event);
        };
        wire.before(now, self.depth());
        let done = self.apply(event);
        wire.after(event, self.depth());
        self.wire = Some(wire);
        done
    }

    fn apply(&mut self, event: &Event) -> Result<(), NeedsBook> {
        match event {
            Event::Trade(t) => self.on_trade(t),
            Event::BookSnapshot(s) => {
                self.hidden.stop();
                self.book = Book::from_snapshot(s).ok();
                self.book_ts_ns = s.meta.ts_received_ns;
                self.known = match (s.bids.last(), s.asks.last()) {
                    (Some(b), Some(a)) => Some(Known {
                        low: b.price,
                        high: a.price,
                        half: (a.price.0 - b.price.0) / 2,
                        anchor: (b.price, a.price),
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
                let (heat, changes, hidden) = (&mut self.heat, &mut self.changes, &mut self.hidden);
                hidden.settle(|is_bid, price| book.shown(is_bid, Price(price)).0);
                let applied = book.apply_with(d, |c| {
                    heat.change(c.price, c.after - c.before);
                    changes.add(ts_ns, c.price, c.after - c.before);
                    hidden.change(c.is_bid, c.price.0, c.before);
                });
                hidden.advance(ts_ns);
                if applied.is_err() {
                    self.lose_book();
                    return Err(NeedsBook);
                }
                if let (Some(bid), Some(ask)) = (book.best_bid(), book.best_ask()) {
                    self.heat.best(bid.price, ask.price);
                }
                self.changes.trim(ts_ns);
                self.book_ts_ns = d.meta.ts_received_ns;
                if self.instrument.source.slides() {
                    self.slide();
                } else if self.known_depth_is_short() {
                    // Le carnet reste juste en attendant le nouvel instantané.
                    return Err(NeedsBook);
                }
            }
            Event::Bar(b) => {
                self.on_bar(b);
                self.refine();
            }
            Event::History(_, interval, bars) => {
                if let Some(s) = self.series.iter_mut().find(|s| s.interval() == *interval) {
                    s.on_history(bars);
                }
                self.refine();
            }
            Event::Gap(g) => match g.stream {
                Stream::Trades => self.lose_trades(),
                Stream::Book => self.lose_book(),
            },
            Event::Backfill(_, fills) => {
                self.flow.on_backfill(fills);
                self.refine();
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

    /// Quand la bourse ne partage pas elle-même achats et ventes, nos transactions le font.
    fn refine(&mut self) {
        if !self.instrument.source.numbers_bars() {
            for s in &mut self.series {
                s.refine(|start, end| self.flow.split(start, end));
            }
        }
    }

    /// La partie connue du carnet suit le prix ; la heatmap la rejoint quand elle s'est assez
    /// éloignée de celle où elle a commencé.
    fn slide(&mut self) {
        let (Some(book), Some(k)) = (&self.book, &mut self.known) else {
            return;
        };
        let Some((low, high)) = book.extremes() else {
            return;
        };
        (k.low, k.high) = (low, high);
        let (from, to) = k.anchor;
        if (low.0 - from.0).abs().max((high.0 - to.0).abs()) > k.half / SLIDE {
            let (bids, asks): (Vec<_>, Vec<_>) = (book.bids().collect(), book.asks().collect());
            self.heat.on_snapshot(&bids, &asks);
            k.anchor = (low, high);
            k.half = (high.0 - low.0) / 2;
        }
    }

    /// La liaison est coupée : plus rien n'est garanti à jour.
    pub fn interrupt(&mut self) {
        if let Some(w) = &self.wire {
            w.cut();
        }
        self.lose_book();
        self.known = None;
        self.series.iter_mut().for_each(Series::cut);
    }

    fn lose_book(&mut self) {
        self.book = None;
        self.heat.stop();
        self.hidden.stop();
        self.changes.clear();
    }

    fn lose_trades(&mut self) {
        self.series.iter_mut().for_each(Series::interrupt);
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
        self.hidden.on_trade(t);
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
