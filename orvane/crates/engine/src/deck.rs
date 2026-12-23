//! Bande d'un replay : les événements enregistrés, rendus au moteur dans leur ordre d'arrivée.
//!
//! Toutes les heures y sont vraies. En mode aveugle, `shift` les décale à la sortie.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use crossbeam_channel::{Receiver, bounded};
use orvane_core::{
    Bar, ConnectionState, Event, Fill, Instrument, InstrumentId, Interval, Stream, Trade,
};
use orvane_recorder::{
    Error, ROTATION_NS, Reel, Stretch, between, read_book_from, read_fills, read_trades,
};

use crate::bars::{Known, minutes_of};
use crate::trading::Trading;
use crate::{BATCH, SECOND, State, lock, past};

const MINUTE: i64 = Interval::M1.nanos();
const DAY: i64 = Interval::D1.nanos();
/// Silence de tous les flux au-delà duquel il manque une partie de l'enregistrement.
const HOLE: i64 = 10 * SECOND;
/// Le départ se fait au moins ce temps avant l'instant voulu : les barres et la liste des
/// transactions sont alors prêtes.
const WARM: i64 = 2 * MINUTE;
/// Groupes de fichiers lus d'avance.
const AHEAD: usize = 3;
/// Barres rendues au moteur, qui n'en garde pas plus.
const MOST_BARS: usize = 5000;
/// Un replay n'est jamais « sans nouvelles » : son horloge n'avance qu'avec lui.
const PATIENT: i64 = i64::MAX / 4;

/// Ce qui est à rejouer.
pub struct Subject {
    pub root: PathBuf,
    pub instruments: Vec<Instrument>,
    /// Les mêmes, tels que les écrans les connaissent.
    pub shown: Vec<Instrument>,
    /// Enregistrement continu dont fait partie la période.
    pub stretch: Stretch,
    /// Période que l'on peut parcourir.
    pub from: i64,
    pub to: i64,
    /// Retiré de toutes les heures montrées.
    pub shift: i64,
    pub known: Vec<Known>,
}

impl Subject {
    /// Barres d'une minute de la période, aux heures montrées.
    pub fn minutes(&self, known: &Known) -> Vec<Bar> {
        let all = known.of(Interval::M1).iter();
        let inside = all.filter(|b| (self.from..self.to).contains(&b.start_ns));
        inside.map(|b| moved_bar(b, self.shift)).collect()
    }
}

pub struct Deck {
    pub subject: Subject,
    trading: Trading,
    /// Remplacé à chaque saut.
    pub state: Arc<Mutex<State>>,
    clock: Arc<AtomicI64>,
    reader: Receiver<Vec<(i64, Event)>>,
    queue: VecDeque<(i64, Event)>,
    pub now: i64,
    /// Heure du dernier événement joué.
    last: i64,
    /// Pour chaque instrument et chaque période, minute à partir de laquelle la barre en cours
    /// sera reprise de l'historique ; ensuite, chaque transaction s'y ajoute.
    anchors: Vec<[Option<i64>; Interval::ALL.len()]>,
}

fn moved(e: Event, shift: i64) -> Event {
    let meta = |m: &mut orvane_core::Meta| {
        m.ts_exchange_ns -= shift;
        m.ts_received_ns -= shift;
    };
    match e {
        Event::Trade(mut t) => {
            meta(&mut t.meta);
            Event::Trade(t)
        }
        Event::BookSnapshot(mut s) => {
            meta(&mut s.meta);
            Event::BookSnapshot(s)
        }
        Event::BookDelta(mut d) => {
            meta(&mut d.meta);
            Event::BookDelta(d)
        }
        Event::Backfill(id, fills) => {
            let fills = fills.into_iter().map(|f| moved_fill(f, shift));
            Event::Backfill(id, fills.collect())
        }
        other => other,
    }
}
fn moved_fill(mut f: Fill, shift: i64) -> Fill {
    f.trade.meta.ts_exchange_ns -= shift;
    f.trade.meta.ts_received_ns -= shift;
    f
}
fn moved_bar(b: &Bar, shift: i64) -> Bar {
    let mut b = *b;
    b.start_ns -= shift;
    b.meta.ts_exchange_ns -= shift;
    b.meta.ts_received_ns = b.meta.ts_exchange_ns;
    b
}

/// Transactions réunies quand elles se suivent au même instant, au même prix et du même côté,
/// comme la bourse le fait elle-même.
fn fills(trades: &[Trade], shift: i64) -> Vec<Fill> {
    let mut out: Vec<Fill> = Vec::new();
    for t in trades {
        let mut trade = t.clone();
        trade.meta.ts_exchange_ns -= shift;
        trade.meta.ts_received_ns -= shift;
        if let Some(Fill { trade: l, .. }) = out.last_mut()
            && l.price == trade.price
            && l.aggressor == trade.aggressor
            && l.meta.ts_exchange_ns == trade.meta.ts_exchange_ns
            && l.meta.sequence + 1 == trade.meta.sequence
        {
            l.qty.0 += trade.qty.0;
            l.meta = trade.meta;
            continue;
        }
        out.push(Fill {
            first_sequence: trade.meta.sequence,
            trade,
        });
    }
    out
}

/// Ce qu'un bloc rendu par la bourse ajoute aux transactions reçues en direct : au bord d'un trou,
/// il peut en contenir quelques-unes.
fn rest_of(mut f: Fill, known: &[Fill]) -> Option<Fill> {
    let from = known.partition_point(|k| k.trade.meta.sequence < f.first_sequence);
    let (first, last) = (f.first_sequence, f.trade.meta.sequence);
    for k in known[from..]
        .iter()
        .take_while(|k| k.first_sequence <= last)
    {
        f.trade.qty.0 -= k.trade.qty.0;
        if k.first_sequence <= first {
            f.first_sequence = f.first_sequence.max(k.trade.meta.sequence + 1);
        } else {
            f.trade.meta.sequence = f.trade.meta.sequence.min(k.first_sequence - 1);
        }
    }
    (f.trade.qty.0 > 0).then_some(f)
}

/// Lit des fichiers à plusieurs et rend les résultats dans l'ordre. Un cœur reste au direct.
fn each<T: Send>(files: &[(i64, PathBuf)], read: impl Fn(&Path) -> T + Sync) -> Vec<T> {
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
    let share = files.len().div_ceil(cores.saturating_sub(1).max(1)).max(1);
    let all = |part: &[(i64, PathBuf)]| part.iter().map(|(_, f)| read(f)).collect::<Vec<T>>();
    std::thread::scope(|s| {
        let parts: Vec<_> = files.chunks(share).map(|c| s.spawn(|| all(c))).collect();
        let done = parts.into_iter().map(|p| p.join().unwrap_or_default());
        done.flatten().collect()
    })
}

/// Barres refaites avec les seules transactions enregistrées.
pub fn rebuilt(root: &Path, i: &Instrument, from: i64, to: i64) -> Known {
    let files = between(root, i, "trades", from, to).unwrap_or_default();
    Known::rebuilt(each(&files, |f| {
        minutes_of(&read_trades(f, i).unwrap_or_default())
    }))
}

/// Début du dernier fichier commencé avant `at` où un carnet entier est écrit ; à défaut, du
/// dernier fichier tout court.
fn base(root: &Path, i: &Instrument, from: i64, at: i64) -> Result<Option<i64>, Error> {
    let files = between(root, i, "book", from.max(at - DAY), at + 1)?;
    for (started, path) in files.iter().rev() {
        let mut known = false;
        if read_book_from(path, i, &mut known).is_ok() && known {
            return Ok(Some(*started));
        }
    }
    Ok(files.last().map(|(started, _)| *started))
}

impl Deck {
    pub fn open(subject: Subject, trading: Trading, at: i64) -> Result<Self, Error> {
        let mut deck = Self {
            trading,
            state: Arc::new(Mutex::new(State::new(PATIENT))),
            clock: Arc::default(),
            reader: bounded(0).1,
            queue: VecDeque::new(),
            now: at,
            last: at,
            anchors: Vec::new(),
            subject,
        };
        deck.load(at)?;
        Ok(deck)
    }
    pub fn shown_now(&self) -> i64 {
        self.now - self.subject.shift
    }
    fn set_clock(&self, at: i64) {
        let shown = at - self.subject.shift;
        self.clock.store(shown, Ordering::Relaxed);
    }

    /// Prépare un état neuf à l'instant `at`. Rien de ce qui suit cet instant n'y entre.
    pub fn load(&mut self, at: i64) -> Result<(), Error> {
        let s = &self.subject;
        let (root, shift, all) = (&s.root, s.shift, &s.instruments);
        let mut start = i64::MAX;
        for i in all {
            let found = base(root, i, s.stretch.from_ns, at - WARM)?;
            start = start.min(found.unwrap_or(s.stretch.from_ns));
        }

        let clock = Arc::new(AtomicI64::new(start - shift));
        let mut state = State {
            trading: Some(self.trading.clone()),
            clock: Some(Arc::clone(&clock)),
            ..State::new(PATIENT)
        };
        state.on_event(&Event::Instruments(s.shown.clone()));
        let live = Event::Connection(all[0].source, ConnectionState::Live);
        state.on_event(&live);
        // Ce que le direct relit aussi en s'ouvrant : footprints, delta cumulé et profil du jour.
        // Une transaction plus ancienne prouve que rien ne manque au début.
        let morning = orvane_connectors::past_start(start) - ROTATION_NS;
        for (i, known) in all.iter().zip(&s.known) {
            let files = between(root, i, "trades", morning, start)?;
            let read = |f: &Path| fills(&read_trades(f, i).unwrap_or_default(), shift);
            let past: Vec<Fill> = each(&files, read).into_iter().flatten().collect();
            let files = between(root, i, "fills", morning, start)?;
            let read = |f: &Path| read_fills(f, i).unwrap_or_default();
            let back = each(&files, read).into_iter().flatten();
            let back = back.filter_map(|f| rest_of(moved_fill(f, shift), &past));
            for block in [back.collect(), past] {
                if !block.is_empty() {
                    state.on_event(&Event::Backfill(i.id, block));
                }
            }
            for interval in Interval::ALL {
                history(
                    &mut state,
                    i.id,
                    interval,
                    known.closed(interval, start),
                    shift,
                );
            }
        }
        let anchor = Interval::M1.start_of(start) + MINUTE;
        self.anchors = vec![[Some(anchor); Interval::ALL.len()]; all.len()];

        let (tx, reader) = bounded(AHEAD);
        let mut reel = Reel::open(root, all, start, s.to)?;
        std::thread::Builder::new()
            .name("bande".into())
            .spawn(move || while reel.next().is_some_and(|group| tx.send(group).is_ok()) {})?;
        (self.state, self.clock) = (Arc::new(Mutex::new(state)), clock);
        (self.reader, self.queue) = (reader, VecDeque::new());
        (self.now, self.last) = (start, start);
        self.play(at);
        self.read_past(start);
        Ok(())
    }

    /// Heure du prochain événement ; les fichiers suivants sont lus au besoin.
    fn next_at(&mut self) -> Option<i64> {
        while self.queue.is_empty() {
            self.queue.extend(self.reader.recv().ok()?);
        }
        self.queue.front().map(|(at, _)| *at)
    }

    /// Joue tout jusqu'à `until`. Vrai si un trou de l'enregistrement a été sauté.
    pub fn play(&mut self, until: i64) -> bool {
        let mut has_jumped = false;
        let mut until = until.min(self.subject.to);
        loop {
            let Some(at) = self.next_at() else {
                self.subject.to = self.subject.to.min(self.last.max(self.now));
                until = until.min(self.subject.to);
                break;
            };
            if at - self.last > HOLE && self.last < until {
                self.interrupt(at);
                until = until.max(at);
                has_jumped = true;
            }
            if at > until {
                break;
            }
            // Par paquets, pour ne pas retenir longtemps l'état que lisent les écrans.
            let state = Arc::clone(&self.state);
            let mut s = lock(&state);
            for _ in 0..BATCH {
                match self.queue.front() {
                    Some((at, _)) if *at <= until && *at - self.last <= HOLE => self.one(&mut s),
                    _ => break,
                }
            }
        }
        self.now = self.now.max(until);
        self.set_clock(self.now);
        has_jumped
    }

    /// Joue jusqu'à la `left`-ième transaction d'un marché, ou de tous.
    pub fn play_trades(&mut self, mut left: u32, of: Option<InstrumentId>) {
        while left > 0 {
            let Some(at) = self.next_at() else { return };
            if at - self.last > HOLE {
                self.interrupt(at);
            }
            let next = self.queue.front().map(|(_, e)| e);
            if let Some(Event::Trade(t)) = next
                && of.is_none_or(|id| id == t.meta.instrument)
            {
                left -= 1;
            }
            let state = Arc::clone(&self.state);
            self.one(&mut lock(&state));
            self.now = self.now.max(at);
        }
    }

    fn one(&mut self, s: &mut State) {
        let Some((at, e)) = self.queue.pop_front() else {
            return;
        };
        self.last = self.last.max(at);
        // L'heure du moteur suit chaque événement, comme en direct.
        self.set_clock(self.last);
        match &e {
            Event::Trade(t) => self.settle(s, t),
            Event::Connection(_, ConnectionState::Live) => self.unsettle(None),
            Event::Gap(g) if g.stream == Stream::Trades => self.unsettle(Some(g.instrument)),
            _ => {}
        }
        s.on_event(&moved(e, self.subject.shift));
    }

    /// Rien n'a été enregistré jusqu'à `at` : la liaison est coupée, puis revient.
    fn interrupt(&mut self, at: i64) {
        let source = self.subject.instruments[0].source;
        let reason = "rien n'a été enregistré".to_owned();
        let state = Arc::clone(&self.state);
        let mut s = lock(&state);
        let cut = ConnectionState::Interrupted { reason };
        s.on_event(&Event::Connection(source, cut));
        self.last = at;
        self.set_clock(at);
        s.on_event(&Event::Connection(source, ConnectionState::Live));
        self.unsettle(None);
    }

    /// Des transactions ont pu manquer : les barres seront reprises à la minute suivante.
    fn unsettle(&mut self, of: Option<InstrumentId>) {
        let next = Interval::M1.start_of(self.last) + MINUTE;
        for (i, anchors) in self.subject.instruments.iter().zip(&mut self.anchors) {
            if of.is_none_or(|id| id == i.id) {
                *anchors = [Some(next); Interval::ALL.len()];
            }
        }
    }
    /// `t` est la première transaction d'une minute attendue : tout ce qui la précède est dans
    /// les barres closes. La barre en cours en est faite, `t` comprise.
    fn settle(&mut self, s: &mut State, t: &Trade) {
        let Some(k) = (self.subject.instruments.iter()).position(|i| i.id == t.meta.instrument)
        else {
            return;
        };
        let minute = Interval::M1.start_of(t.meta.ts_exchange_ns);
        for (interval, anchor) in Interval::ALL.into_iter().zip(&mut self.anchors[k]) {
            if anchor.is_none_or(|from| minute < from) {
                continue;
            }
            let (known, shift) = (&self.subject.known[k], self.subject.shift);
            let Some(bar) = known.current(interval, t) else {
                *anchor = Some(minute + MINUTE);
                continue;
            };
            *anchor = None;
            history(
                s,
                t.meta.instrument,
                interval,
                known.closed(interval, minute),
                shift,
            );
            s.on_event(&Event::Bar(moved_bar(&bar, shift)));
        }
    }

    /// Carnet des heures précédentes, relu à côté pour la heatmap.
    fn read_past(&self, until: i64) {
        let s = &self.subject;
        let (state, root, shift) = (Arc::clone(&self.state), s.root.clone(), s.shift);
        let instruments = s.instruments.clone();
        for m in &mut lock(&state).markets {
            m.reading = true;
        }
        // Sans ce fil, la heatmap commence seulement au départ du replay.
        let _ = std::thread::Builder::new()
            .name("relecture-replay".into())
            .spawn(move || past::fill(&state, &root, instruments, until, Some(shift)));
    }
}

fn history(s: &mut State, id: InstrumentId, interval: Interval, closed: &[Bar], shift: i64) {
    let last = &closed[closed.len().saturating_sub(MOST_BARS)..];
    if !last.is_empty() {
        let bars = last.iter().map(|b| moved_bar(b, shift)).collect();
        s.on_event(&Event::History(id, interval, bars));
    }
}

#[cfg(test)]
mod tests {
    //! Parité : un direct enregistré, puis rejoué, donne les mêmes écrans et les mêmes
    //! exécutions simulées.

    use std::collections::BTreeMap;

    use orvane_core::{
        Aggressor, BookDelta, BookSnapshot, Gap, Level, Meta, Price, Qty, Quality, Scale, Source,
    };
    use orvane_execution::Action;
    use orvane_recorder::Recorder;
    use serde_json::{Value, json};

    use super::*;
    use crate::frame::{self, View};
    use crate::trading::Markets;

    /// 22 décembre 2026, 23 h 55 min 20 s UTC : l'enregistrement passe minuit.
    const START: i64 = 1_797_983_720 * SECOND;
    const TICK: i64 = SECOND / 10;
    const CUT: i64 = START + 480 * SECOND;
    const BACK: i64 = CUT + 15 * SECOND;
    const END: i64 = START + 700 * SECOND;

    /// Bourse fabriquée : un cours et un carnet tirés au hasard, toujours les mêmes.
    struct Exchange {
        id: InstrumentId,
        seed: u64,
        middle: i64,
        bids: BTreeMap<i64, i64>,
        asks: BTreeMap<i64, i64>,
        sequence: u64,
        trades: Vec<Trade>,
        /// Barre en cours de chaque période, faite par la bourse elle-même.
        bars: Vec<Bar>,
        closed: [Vec<Bar>; Interval::ALL.len()],
    }
    impl Exchange {
        fn new(id: u32, middle: i64) -> Self {
            Self {
                id: InstrumentId(id),
                seed: 7 + u64::from(id),
                middle,
                bids: BTreeMap::new(),
                asks: BTreeMap::new(),
                sequence: 1000,
                trades: Vec::new(),
                bars: Vec::new(),
                closed: Default::default(),
            }
        }
        fn random(&mut self, below: i64) -> i64 {
            self.seed ^= self.seed << 13;
            self.seed ^= self.seed >> 7;
            self.seed ^= self.seed << 17;
            (self.seed % below as u64) as i64
        }
        fn meta(&self, sequence: u64, ts: i64) -> Meta {
            Meta {
                instrument: self.id,
                source: Source::BinanceSpot,
                ts_exchange_ns: ts,
                ts_received_ns: ts + 2_000_000,
                sequence,
                quality: Quality::Live,
            }
        }
        fn trade(&mut self, ts: i64) -> Trade {
            let buys = self.random(2) == 0;
            let far = self.random(3);
            let trade = Trade {
                meta: self.meta(self.trades.len() as u64 + 1, ts),
                price: Price(self.middle + if buys { 1 + far } else { -1 - far }),
                qty: Qty(1 + self.random(600_000)),
                aggressor: if buys {
                    Aggressor::Buy
                } else {
                    Aggressor::Sell
                },
            };
            self.trades.push(trade.clone());
            for (n, interval) in Interval::ALL.into_iter().enumerate() {
                match self.bars.get_mut(n) {
                    Some(b) if b.start_ns == interval.start_of(ts) => b.add(&trade),
                    Some(b) => {
                        self.closed[n].push(*b);
                        *b = Bar::first(interval, &trade);
                    }
                    None => self.bars.push(Bar::first(interval, &trade)),
                }
            }
            trade
        }
        /// Le cours bouge, et le carnet le suit.
        fn delta(&mut self, ts: i64) -> BookDelta {
            self.middle += self.random(3) - 1;
            let middle = self.middle;
            let (mut bids, mut asks) = (BTreeMap::new(), BTreeMap::new());
            for far in 1..=40 {
                for (new, old, price) in [
                    (&mut bids, &self.bids, middle - far),
                    (&mut asks, &self.asks, middle + far),
                ] {
                    let kept = old.get(&price).copied();
                    let is_new = kept.is_none() || (price * 7 + ts / TICK) % 9 == 0;
                    let qty = 1 + (price * 3_100 + ts / TICK).rem_euclid(90_000);
                    new.insert(price, if is_new { qty } else { kept.unwrap_or(qty) });
                }
            }
            let changes = |old: &BTreeMap<i64, i64>, new: &BTreeMap<i64, i64>| {
                let gone = old.keys().filter(|p| !new.contains_key(p)).map(|p| (*p, 0));
                let set = new.iter().filter(|(p, q)| old.get(p) != Some(q));
                let level = |(p, q)| Level {
                    price: Price(p),
                    qty: Qty(q),
                };
                gone.chain(set.map(|(p, q)| (*p, *q))).map(level).collect()
            };
            let first = self.sequence + 1;
            self.sequence += 3;
            let delta = BookDelta {
                meta: self.meta(self.sequence, ts),
                first_sequence: first,
                bids: changes(&self.bids, &bids),
                asks: changes(&self.asks, &asks),
            };
            (self.bids, self.asks) = (bids, asks);
            delta
        }
        fn snapshot(&self, ts: i64) -> BookSnapshot {
            let level = |(p, q): (&i64, &i64)| Level {
                price: Price(*p),
                qty: Qty(*q),
            };
            BookSnapshot {
                meta: self.meta(self.sequence, ts),
                bids: self.bids.iter().rev().map(level).collect(),
                asks: self.asks.iter().map(level).collect(),
            }
        }
        /// Barres closes, une période après l'autre.
        fn history(&self) -> Vec<Event> {
            let closed = Interval::ALL.into_iter().zip(&self.closed);
            closed
                .filter(|(_, bars)| !bars.is_empty())
                .map(|(i, bars)| Event::History(self.id, i, bars.clone()))
                .collect()
        }
    }

    fn instruments(prefix: &str) -> Vec<Instrument> {
        let one = |(id, symbol): (u32, &str)| Instrument {
            id: InstrumentId(id),
            source: Source::BinanceSpot,
            symbol: format!("{prefix}{symbol}"),
            price: Scale::from_step("0.01").unwrap(),
            qty: Scale::from_step("0.001").unwrap(),
            coarse: 1,
        };
        [(0, "BTCUSDT"), (1, "ETHUSDT")].map(one).to_vec()
    }
    fn account() -> Trading {
        let trading = Trading::blank();
        let mut settings = serde_json::to_value(trading.account(0)).unwrap()["settings"].take();
        settings["capital"] = json!(1_000_000.0);
        settings["limits"]["order"] = json!(500_000.0);
        let action = json!({ "kind": "configure", "settings": settings });
        act(&trading, None, action, START);
        act(&trading, None, json!({ "kind": "reset" }), START);
        trading
    }
    fn act(t: &Trading, state: Option<&Arc<Mutex<State>>>, action: Value, now: i64) {
        let action: Action = serde_json::from_value(action).unwrap();
        let state = state.map_or_else(|| Arc::new(Mutex::new(State::new(PATIENT))), Arc::clone);
        let extras = None;
        t.act(&Markets { state, extras }, action, now).unwrap();
    }
    /// Achat au marché avec un stop et un objectif, puis une vente au repos.
    fn orders(prefix: &str, state: &Arc<Mutex<State>>) -> [Value; 2] {
        let s = lock(state);
        let best = |k: usize| {
            let book = s.markets[k].book.as_ref().unwrap();
            let price = |l: Level| l.price.0 as f64 / 100.0;
            (
                price(book.best_bid().unwrap()),
                price(book.best_ask().unwrap()),
            )
        };
        let order = |symbol: &str, kind: &str, side: &str, more: Value| {
            let mut o = json!({
                "key": symbol, "symbol": format!("{prefix}{symbol}"), "side": side, "kind": kind,
                "qty": 30.0, "origin": "ticket",
            });
            o.as_object_mut()
                .unwrap()
                .extend(more.as_object().unwrap().clone());
            json!({ "kind": "submit", "orders": [o], "linked": false })
        };
        let (bid, _) = best(0);
        let exits = json!({ "exits": { "stop": bid - 0.12, "targets": [[bid + 0.1, 1.0]] } });
        let (_, ask) = best(1);
        [
            order("BTCUSDT", "market", "buy", exits),
            order("ETHUSDT", "limit", "sell", json!({ "limit": ask + 0.03 })),
        ]
    }

    /// Vues comparées, sans l'heure ni les rangs propres à chaque moteur.
    fn screens(state: &mut State, prefix: &str, now: i64) -> Vec<(String, Vec<f64>)> {
        let ms = |ns: i64| ns as f64 / 1e6;
        let (from, to) = (ms(START - 3_600 * SECOND), ms(END + SECOND));
        let mut out = Vec::new();
        for name in ["BTCUSDT", "ETHUSDT"] {
            let symbol = format!("{prefix}{name}");
            let dots = json!({ "step": 5, "group": 2, "from": from, "strength": 3.0 });
            let known = json!({ "epoch": -1.0, "after": 0.0, "minimum": 0.0 });
            let low = if name == "BTCUSDT" { 9_800 } else { 4_900 };
            let mut views = vec![
                (
                    2,
                    json!({ "kind": "profile", "span": "day", "rows": 60, "area": 70 }),
                ),
                (
                    2,
                    json!({ "kind": "profile", "span": "hour", "rows": 60, "area": 70 }),
                ),
                (1, json!({ "kind": "dots", "to": to, "dots": dots })),
                (0, json!({ "kind": "tape", "after": 0.0 })),
                (0, json!({ "kind": "hidden", "after": 0.0 })),
                (
                    0,
                    json!({ "kind": "dom", "rows": 40, "group": 1, "top": null }),
                ),
                (
                    0,
                    json!({ "kind": "heat", "step": 1, "group": 2, "low": low, "rows": 200,
                        "from": ms(now - 90 * SECOND), "to": to, "dots": dots }),
                ),
            ];
            for i in Interval::ALL {
                let i = i.code();
                for kind in ["graph", "cvd"] {
                    let v = json!({ "kind": kind, "interval": i, "epoch": -1.0, "from": 0.0,
                        "anchor": 1.0 });
                    views.push((1, v));
                }
                views.push((0, json!({ "kind": "marks", "interval": i, "area": 70 })));
                let flow = json!({ "kind": "flow", "interval": i, "from": from, "to": to,
                    "revision": 0.0, "group": 2, "ratio": 3.0, "minimum": -1.0, "stack": 3,
                    "area": 70, "orders": known });
                views.push((1, flow));
            }
            for (skip, mut v) in views {
                v["symbol"] = json!(symbol);
                let title = format!("{name} {} {}", v["kind"], v["interval"]);
                let view: View = serde_json::from_value(v.clone()).unwrap();
                let mut body = Vec::new();
                state.show(&mut body, &view, &mut None);
                let quality = body[1];
                let mut body = body.split_off(3 + skip);
                if v["kind"] == "heat" {
                    // Époque des bulles, après les colonnes et le carnet du moment.
                    let half = 100;
                    let at = 11 + body[10] as usize * (4 + half) + half;
                    body[at] = 0.0;
                }
                if v["kind"] == "flow" {
                    // Époque des grands ordres, après la dernière barre.
                    let bars = 0..body[1] as usize;
                    let at = bars.fold(2, |at, _| at + 16 + body[at + 1] as usize * 4);
                    body[at] = 0.0;
                }
                body.push(if quality == 6.0 { 1.0 } else { quality });
                out.push((title, body));
            }
        }
        out
    }
    fn same(at: &str, a: &[(String, Vec<f64>)], b: &[(String, Vec<f64>)]) {
        for ((title, x), (_, y)) in a.iter().zip(b) {
            // Les niveaux rechargés se suivent depuis le départ, plus tardif après un saut.
            if title.contains("hidden") && at.contains("sauté") {
                assert!(x.len() > 13 * 20, "{at}, {title} : {}", x.len());
                continue;
            }
            // Après un saut, la liste des transactions ne remonte qu'à deux minutes ou plus.
            let least = 300 * 5;
            let is_list = title.contains("tape") && x.len().min(y.len()) > least;
            let last = |v: &[f64]| v.len() - if is_list { least + 1 } else { v.len() };
            let (x, y) = (&x[last(x)..], &y[last(y)..]);
            assert_eq!(x.len(), y.len(), "{at}, {title} : longueur");
            assert!(x.len() > 3, "{at}, {title} : vide");
            let equal = |(p, q): (&f64, &f64)| p == q || p.is_nan() && q.is_nan();
            let wrong = x.iter().zip(y).position(|pair| !equal(pair));
            if let Some(k) = wrong {
                let near = k.saturating_sub(4)..(k + 8).min(x.len());
                panic!(
                    "{at}, {title}, rang {k} : {:?} / {:?}",
                    &x[near.clone()],
                    &y[near]
                );
            }
        }
    }
    fn lines(t: &Trading) -> [Value; 3] {
        let v = serde_json::to_value(t.account(0)).unwrap();
        ["executions", "rounds", "finished"].map(|name| {
            let text = v[name].to_string().replace("rejeu:", "");
            serde_json::from_str(&text).unwrap()
        })
    }

    #[test]
    fn a_replay_shows_what_the_live_market_showed() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("marche");
        let mut recorder = Recorder::new(&root, &instruments(""));
        let clock = Arc::new(AtomicI64::new(START));
        let trading = account();
        let live = Arc::new(Mutex::new(State {
            trading: Some(trading.clone()),
            clock: Some(Arc::clone(&clock)),
            ..State::new(PATIENT)
        }));
        let mut venues = [Exchange::new(0, 10_000), Exchange::new(1, 5_000)];
        // Deux jours d'avant, une transaction toutes les vingt secondes.
        for v in &mut venues {
            for n in (0..3 * 1440 * 2).rev() {
                v.trade(START - (n + 1) * 20 * SECOND);
            }
            v.delta(START - TICK);
        }

        // Avant minuit, juste après, une fois la coupure passée, puis à la fin.
        let stops = [200, 285, 565, 700].map(|s| START + s * SECOND);
        let ordered = START + 60 * SECOND;
        let mut seen = Vec::new();
        // Rend le marché dont le carnet est à redemander.
        let mut feed = |events: Vec<Event>, at: i64| {
            clock.store(at, Ordering::Relaxed);
            let mut wanted = None;
            for e in &events {
                wanted = lock(&live).on_event(e).or(wanted);
                recorder.record(e, at).unwrap();
            }
            wanted
        };
        let source = Source::BinanceSpot;
        feed(vec![Event::Instruments(instruments(""))], START);
        let mut last_sent = [0; 2];
        let mut is_short = [false; 2];
        for n in 0..=(END - START) / TICK {
            let at = START + n * TICK;
            let is_cut = (CUT..BACK).contains(&at);
            if at == CUT {
                let reason = "essai".to_owned();
                let cut = ConnectionState::Interrupted { reason };
                feed(vec![Event::Connection(source, cut)], at);
            }
            if at == START || at == BACK {
                feed(vec![Event::Connection(source, ConnectionState::Live)], at);
            }
            for (k, v) in venues.iter_mut().enumerate() {
                let mut events = Vec::new();
                if at == START || at == BACK {
                    events.extend(v.history());
                }
                if at == START || at == BACK || is_short[k] && !is_cut {
                    events.push(Event::BookSnapshot(v.snapshot(at)));
                }
                let offset = k as i64 * 40_000_000;
                for t in 0..v.random(4) {
                    let trade = v.trade(at + offset + 1_000_000 + t * 3_000_000);
                    let id = trade.meta.sequence;
                    if !is_cut {
                        if at >= BACK && last_sent[k] + 1 < id {
                            let missing = id - last_sent[k] - 1;
                            events.push(Event::Gap(Gap {
                                instrument: v.id,
                                stream: Stream::Trades,
                                missing,
                            }));
                        }
                        last_sent[k] = id;
                        events.push(Event::Trade(trade));
                    }
                }
                let delta = v.delta(at + offset + 20_000_000);
                events.push(Event::BookDelta(delta));
                if n % 20 == 5 {
                    events.extend(v.bars.iter().map(|b| Event::Bar(*b)));
                }
                if at == BACK + 2 * SECOND {
                    // La bourse rend ce qui a manqué, avec l'heure de cette réponse.
                    let hidden = |t: &&Trade| (CUT..BACK).contains(&t.meta.ts_exchange_ns);
                    let all: Vec<Trade> = v.trades.iter().filter(hidden).cloned().collect();
                    let mut missed = fills(&all, 0);
                    missed
                        .iter_mut()
                        .for_each(|f| f.trade.meta.ts_received_ns = at);
                    events.insert(0, Event::Backfill(v.id, missed));
                }
                if !is_cut {
                    is_short[k] = feed(events, at + offset + 30_000_000).is_some();
                }
            }
            if at == ordered {
                for action in orders("", &live) {
                    act(&trading, Some(&live), action, at + TICK - 1);
                }
            }
            if stops.contains(&at) {
                let now = at + TICK - 1;
                clock.store(now, Ordering::Relaxed);
                seen.push(screens(&mut lock(&live), "", now));
            }
        }
        recorder.flush().unwrap();

        let subject = || Subject {
            root: root.clone(),
            instruments: instruments(""),
            shown: instruments("rejeu:"),
            stretch: Stretch {
                from_ns: START,
                to_ns: END + TICK,
            },
            from: START,
            to: END + TICK,
            shift: 0,
            // Ce que la bourse sait de ses propres barres, coupure comprise.
            known: venues
                .iter()
                .map(|v| Known::given(v.closed.clone()))
                .collect(),
        };
        let replayed = account();
        let mut deck = Deck::open(subject(), replayed.clone(), ordered + TICK - 1).unwrap();
        for action in orders("rejeu:", &deck.state) {
            act(&replayed, Some(&deck.state), action, ordered + TICK - 1);
        }
        for (at, before) in stops.into_iter().zip(&seen) {
            let now = at + TICK - 1;
            // Peu importe en combien de fois le temps avance.
            while deck.now < now.min(deck.subject.to) {
                let next = (deck.now + 37 * TICK / 3).min(now);
                deck.play(next);
            }
            let title = format!("à {} s", (at - START) / SECOND);
            same(
                &title,
                before,
                &screens(&mut lock(&deck.state), "rejeu:", now),
            );
            // Un saut direct au même instant donne la même chose.
            let jumped = Deck::open(subject(), account(), now).unwrap();
            while lock(&jumped.state).markets.iter().any(|m| m.reading) {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            same(
                &format!("{title}, sauté"),
                before,
                &screens(&mut lock(&jumped.state), "rejeu:", now),
            );
        }
        let (live, again) = (lines(&trading), lines(&replayed));
        assert!(live[0].as_array().unwrap().len() >= 3, "{}", live[0]);
        assert_eq!(live, again);
        assert_eq!(frame::ms(0), 0.0);
    }
}
