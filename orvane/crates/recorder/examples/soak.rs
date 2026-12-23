//! Essai d'endurance sur les données réelles de Binance.
//!
//! `cargo run --release -p orvane-recorder --example soak -- <minutes> <dossier>`
//!
//! - compare toutes les 30 s le carnet local à un instantané de la bourse ;
//! - compare chaque barre d'une minute, calculée ici, à celle de la bourse ;
//! - à la fin, rejoue les fichiers et vérifie qu'ils redonnent le même carnet.

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::time::{Duration, Instant};

use crossbeam_channel::{bounded, select, tick, unbounded};
use orvane_book::Book;
use orvane_connectors::binance;
use orvane_core::{
    Aggressor, Bar, BookDelta, BookSnapshot, Event, Instrument, Interval, Level, Trade, now_ns,
};
use orvane_recorder::{Recorder, list, read_book, read_trades, usage};

type AnyError = Box<dyn std::error::Error>;
type Shape = (i64, i64, i64, i64, i64, i64, u64);

const COMPARED_LEVELS: usize = 1000;
const REMEMBERED: usize = 600;

#[derive(Default)]
struct Market {
    book: Option<Book>,
    /// Carnet avant chaque mise à jour récente.
    past: VecDeque<(Book, BookDelta)>,
    waiting: Vec<BookSnapshot>,
    ours: HashMap<i64, Shape>,
    theirs: HashMap<i64, Shape>,
    first_minute: Option<i64>,
    trades: u64,
    deltas: u64,
    book_ok: u64,
    book_bad: u64,
    bars_ok: u64,
    bars_bad: u64,
}

impl Market {
    fn trade(&mut self, t: &Trade) {
        self.trades += 1;
        let start = Interval::M1.start_of(t.meta.ts_exchange_ns);
        self.first_minute.get_or_insert(start);
        let p = t.price.0;
        let b = self.ours.entry(start).or_insert((p, p, p, p, 0, 0, 0));
        (b.1, b.2, b.3) = (b.1.max(p), b.2.min(p), p);
        match t.aggressor {
            Aggressor::Buy => b.4 += t.qty.0,
            Aggressor::Sell => b.5 += t.qty.0,
        }
        b.6 += 1;
    }

    fn bar(&mut self, b: &Bar) {
        if b.interval == Interval::M1 {
            let ohlc = (b.open.0, b.high.0, b.low.0, b.close.0);
            let shape = (ohlc.0, ohlc.1, ohlc.2, ohlc.3, b.buy.0, b.sell.0, b.trades);
            self.theirs.insert(b.start_ns, shape);
        }
    }

    /// Compare les minutes closes depuis plus de 5 s. La première, incomplète, est écartée.
    fn check_bars(&mut self, name: &str, now: i64) {
        let limit = now - Interval::M1.nanos() - 5_000_000_000;
        let first = self.first_minute.unwrap_or(i64::MAX);
        let done: Vec<i64> = self.theirs.keys().copied().filter(|s| *s < limit).collect();
        for start in done {
            let theirs = self.theirs.remove(&start);
            let ours = self.ours.remove(&start);
            if start <= first {
                continue;
            }
            if ours == theirs {
                self.bars_ok += 1;
            } else {
                self.bars_bad += 1;
                println!("BARRE {name} {start} ici {ours:?} bourse {theirs:?}");
            }
        }
    }

    fn check_book(&mut self, name: &str) {
        let Some(book) = &self.book else { return };
        let reached = book.sequence();
        let (ready, waiting) = std::mem::take(&mut self.waiting)
            .into_iter()
            .partition(|s| s.meta.sequence <= reached);
        self.waiting = waiting;
        for s in ready as Vec<BookSnapshot> {
            let id = s.meta.sequence;
            // Mise à jour qui contient le numéro de l'instantané.
            let Some((before, d)) = self.past.iter().find(|(_, d)| d.meta.sequence >= id) else {
                continue;
            };
            if id < before.sequence() {
                continue; // antérieur au dernier raccord du carnet
            }
            let mut after = before.clone();
            if after.apply(d).is_err() {
                continue;
            }
            // Au milieu d'une mise à jour, l'ordre interne des changements est
            // inconnu : seuls les prix qu'elle ne touche pas sont comparables.
            let exact = d.meta.sequence == id;
            let differ = |theirs: &[Level], ours: Vec<Level>, touched: &[Level]| {
                let theirs = &theirs[..theirs.len().min(COMPARED_LEVELS)];
                let Some(edge) = theirs.last().map(|l| l.price) else {
                    return 0;
                };
                let best = theirs[0].price;
                let within = |l: &&Level| {
                    let p = l.price;
                    if best >= edge { p >= edge } else { p <= edge }
                };
                let known = |l: &&Level| exact || !touched.iter().any(|t| t.price == l.price);
                let a: HashMap<_, _> = theirs
                    .iter()
                    .filter(known)
                    .map(|l| (l.price, l.qty))
                    .collect();
                let b: HashMap<_, _> = ours
                    .iter()
                    .filter(within)
                    .filter(known)
                    .map(|l| (l.price, l.qty))
                    .collect();
                a.iter().filter(|(p, q)| b.get(p) != Some(q)).count()
                    + b.keys().filter(|p| !a.contains_key(p)).count()
            };
            let wrong = differ(&s.bids, after.bids().collect(), &d.bids)
                + differ(&s.asks, after.asks().collect(), &d.asks);
            if wrong == 0 {
                self.book_ok += 1;
            } else {
                self.book_bad += 1;
                println!("CARNET {name} {id} : {wrong} niveaux différents");
            }
        }
    }
}

fn percentile(sorted: &[i64], p: f64) -> f64 {
    let rank = (p * sorted.len() as f64).ceil() as usize;
    sorted
        .get(rank.max(1) - 1)
        .map_or(f64::NAN, |v| *v as f64 / 1e6)
}

fn main() -> Result<(), AnyError> {
    let mut args = std::env::args().skip(1);
    let minutes: f64 = args.next().ok_or("minutes ?")?.parse()?;
    let root = PathBuf::from(args.next().ok_or("dossier ?")?);
    let runtime = tokio::runtime::Runtime::new()?;
    let http = orvane_connectors::client()?;
    let instruments = runtime.block_on(binance::instruments(&http, &["BTCUSDT", "ETHUSDT"]))?;
    let (tx, rx) = bounded(65_536);
    let (_resync, wanted) = tokio::sync::mpsc::unbounded_channel();
    let client = http.clone();
    runtime.spawn(async move { binance::run(client, &["BTCUSDT", "ETHUSDT"], tx, wanted).await });
    let (check_tx, checks) = unbounded();

    let mut recorder = Recorder::new(&root, &instruments);
    let mut markets: Vec<Market> = instruments.iter().map(|_| Market::default()).collect();
    let mut delays = Vec::new();
    let (mut losses, mut interruptions) = (0u64, 0u64);
    let start = Instant::now();
    let end = Duration::from_secs_f64(minutes * 60.0);
    let (ask, report) = (
        tick(Duration::from_secs(30)),
        tick(Duration::from_secs(300)),
    );

    while start.elapsed() < end {
        select! {
            recv(rx) -> event => {
                let event = event?;
                recorder.record(&event, now_ns())?;
                match &event {
                    Event::Backfill(..) => {}
                    Event::Instruments(_) => {}
                    Event::Trade(t) => {
                        delays.push(t.meta.ts_received_ns - t.meta.ts_exchange_ns);
                        markets[t.meta.instrument.0 as usize].trade(t);
                    }
                    Event::BookSnapshot(s) => {
                        let m = &mut markets[s.meta.instrument.0 as usize];
                        m.book = Some(Book::from_snapshot(s)?);
                        m.past.clear();
                    }
                    Event::BookDelta(d) => {
                        let i = d.meta.instrument.0 as usize;
                        let m = &mut markets[i];
                        m.deltas += 1;
                        if let Some(b) = &mut m.book {
                            if m.past.len() == REMEMBERED {
                                m.past.pop_front();
                            }
                            m.past.push_back((b.clone(), d.clone()));
                            b.apply(d)?;
                        }
                        m.check_book(&instruments[i].symbol);
                    }
                    Event::Bar(b) => markets[b.meta.instrument.0 as usize].bar(b),
                    Event::Gap(g) => {
                        losses += 1;
                        println!("PERTE SIGNALÉE {g:?}");
                    }
                    Event::Connection(_, s) => {
                        println!("{:.0} s {s:?}", start.elapsed().as_secs_f64());
                        if matches!(s, orvane_core::ConnectionState::Interrupted { .. }) {
                            interruptions += 1;
                            for m in &mut markets {
                                m.first_minute = Some(Interval::M1.start_of(now_ns()) + Interval::M1.nanos());
                            }
                        }
                    }
                    Event::History(id, v, bars) => {
                        println!("historique {} {} : {} barres", instruments[id.0 as usize].symbol, v.code(), bars.len());
                    }
                }
            }
            recv(checks) -> s => {
                let s: BookSnapshot = s?;
                markets[s.meta.instrument.0 as usize].waiting.push(s);
            }
            recv(ask) -> _ => {
                for (m, i) in markets.iter_mut().zip(&instruments) {
                    m.check_bars(&i.symbol, now_ns());
                    let (http, i, out) = (http.clone(), i.clone(), check_tx.clone());
                    runtime.spawn(async move {
                        match binance::snapshot(&http, &i).await {
                            Ok(s) => drop(out.send(s)),
                            Err(e) => println!("instantané de contrôle : {e}"),
                        }
                    });
                }
            }
            recv(report) -> _ => summary(&start, &markets, &instruments, losses, interruptions),
        }
    }
    recorder.flush()?;
    println!("--- BILAN");
    summary(&start, &markets, &instruments, losses, interruptions);
    delays.sort_unstable();
    println!(
        "délai bourse → réception, horloges non synchronisées : médiane {:.1} ms, p99 {:.1} ms",
        percentile(&delays, 0.5),
        percentile(&delays, 0.99)
    );
    println!("fichiers : {:.1} Mio", usage(&root)? as f64 / 1_048_576.0);
    for (m, i) in markets.iter().zip(&instruments) {
        let mut trades = 0;
        for f in list(&root, i, "trades")? {
            trades += read_trades(&f, i)?.len() as u64;
        }
        let mut book: Option<Book> = None;
        for f in list(&root, i, "book")? {
            for e in read_book(&f, i)? {
                match (&e, &mut book) {
                    (Event::BookSnapshot(s), _) => book = Some(Book::from_snapshot(s)?),
                    (Event::BookDelta(d), Some(b)) => drop(b.apply(d)?),
                    _ => return Err("mise à jour sans instantané".into()),
                }
            }
        }
        println!(
            "relecture {} : transactions {} ({trades}), carnet final {}",
            i.symbol,
            if trades == m.trades {
                "identiques"
            } else {
                "DIFFÉRENTES"
            },
            if book == m.book {
                "identique"
            } else {
                "DIFFÉRENT"
            }
        );
    }
    Ok(())
}

fn summary(
    start: &Instant,
    markets: &[Market],
    instruments: &[Instrument],
    losses: u64,
    cuts: u64,
) {
    println!(
        "{:.0} s : coupures {cuts}, pertes signalées {losses}",
        start.elapsed().as_secs_f64()
    );
    for (m, i) in markets.iter().zip(instruments) {
        println!(
            "  {} transactions {} mises à jour {} | carnets conformes {} faux {} | barres conformes {} fausses {}",
            i.symbol, m.trades, m.deltas, m.book_ok, m.book_bad, m.bars_ok, m.bars_bad
        );
    }
}
