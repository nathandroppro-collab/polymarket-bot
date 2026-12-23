//! Enregistrement des flux en Parquet, et leur relecture.
//!
//! Rangement : `source=…/symbol=…/date=…/{trades,fills,book,status}-<début>.parquet`.
//! Un fichier est écrit sous un nom provisoire, puis renommé : un fichier
//! `.parquet` est donc toujours complet. Un arrêt brutal perd au plus les
//! données reçues depuis le dernier fichier, soit [`ROTATION_NS`].

mod files;
mod ids;
mod reel;
mod table;

use std::path::{Path, PathBuf};

use orvane_core::{
    Aggressor, BookDelta, BookSnapshot, ConnectionState, Event, Fill, Instrument, InstrumentId,
    Level, Meta, Price, Qty, Quality, Stream, Trade,
};

pub use files::{day, enforce_limit, oldest, usage};
use ids::Ids;
pub use reel::{Reel, Stretch, instruments, stretches};
use table::{Column, Table};

pub const ROTATION_NS: i64 = 60 * 1_000_000_000;
const MAX_ROWS: usize = 1_000_000;
/// À l'ouverture, la bourse rend au plus les transactions d'un jour.
const RECALLED_NS: i64 = 25 * 3_600_000_000_000;
/// Quantité des lignes qui représentent un événement sans aucun niveau.
const NO_LEVEL: i64 = -1;
/// Colonne `snapshot` : mise à jour, instantané de la bourse, repère.
const UPDATE: i64 = 0;
const SNAPSHOT: i64 = 1;
const MARK: i64 = 2;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("Parquet : {0}")]
    Parquet(#[from] parquet::errors::ParquetError),
    #[error("fichier : {0}")]
    Io(#[from] std::io::Error),
    #[error("date hors limites")]
    Date,
    #[error("contenu inattendu dans {0}")]
    Content(PathBuf),
}

const TRADES: &[&str] = &[
    "ts_exchange_ns",
    "ts_received_ns",
    "id",
    "price",
    "qty",
    "buy",
];
/// Transactions que la bourse a rendues après coup, telles qu'elle les réunit : celles d'une
/// coupure, et celles de la journée d'avant l'ouverture d'Orvane.
const FILLS: &[&str] = &[
    "ts_exchange_ns",
    "ts_received_ns",
    "first",
    "last",
    "price",
    "qty",
    "buy",
];
const BOOK: &[&str] = &[
    "ts_exchange_ns",
    "ts_received_ns",
    "first_sequence",
    "last_sequence",
    "snapshot",
    "bid",
    "price",
    "qty",
];
/// `kind` : 0 connexion en cours, 1 en direct, 2 coupure, 3 transactions perdues, 4 carnet perdu.
const STATUS: &[&str] = &["ts_received_ns", "kind", "missing"];

#[derive(Debug)]
struct Lane {
    instrument: Instrument,
    /// Transactions déjà enregistrées ce jour, par cette session ou une autre.
    known: Ids,
    trades: Table,
    fills: Table,
    book: Table,
    status: Table,
}

#[derive(Debug)]
pub struct Recorder {
    root: PathBuf,
    lanes: Vec<Lane>,
    opened_ns: Option<i64>,
    /// Les enregistrements des dernières heures ont été relus.
    is_ready: bool,
}

impl Recorder {
    pub fn new(root: &Path, instruments: &[Instrument]) -> Self {
        let lanes = instruments
            .iter()
            .map(|i| Lane {
                instrument: i.clone(),
                known: Ids::default(),
                trades: Table::new("trades", TRADES),
                fills: Table::new("fills", FILLS),
                book: Table::new("book", BOOK),
                status: Table::new("status", STATUS),
            })
            .collect();
        Self {
            root: root.to_owned(),
            lanes,
            opened_ns: None,
            is_ready: false,
        }
    }

    /// Retrouve les transactions que les sessions précédentes ont gardées.
    fn recall(&mut self, now_ns: i64) {
        for l in &mut self.lanes {
            for kind in ["trades", "fills"] {
                let files = between(
                    &self.root,
                    &l.instrument,
                    kind,
                    now_ns - RECALLED_NS,
                    now_ns,
                );
                // Un fichier illisible fera seulement redemander ce qu'il contient.
                for (_, path) in files.unwrap_or_default() {
                    let ids = ids_of(&path, kind, &l.instrument).unwrap_or_default();
                    ids.iter()
                        .for_each(|(first, last)| l.known.add(first, last));
                }
            }
        }
        self.is_ready = true;
    }

    /// `now_ns` décide de la rotation. Les barres ne sont pas enregistrées :
    /// elles se recalculent à partir des transactions. Renvoie vrai si les
    /// événements précédents viennent d'être écrits sur le disque.
    pub fn record(&mut self, event: &Event, now_ns: i64) -> Result<bool, Error> {
        if !self.is_ready {
            self.recall(now_ns);
        }
        let started = *self.opened_ns.get_or_insert(now_ns);
        let full = self.lanes.iter().any(|l| l.book.rows() >= MAX_ROWS);
        let rotate =
            full || now_ns - started >= ROTATION_NS || files::day(now_ns)? != files::day(started)?;
        if rotate {
            self.flush()?;
            self.opened_ns = Some(now_ns);
        }
        match event {
            Event::Trade(t) => self.lane(t.meta.instrument, |l| {
                l.known.add(t.meta.sequence, t.meta.sequence);
                l.trades.ids.add(t.meta.sequence, t.meta.sequence);
                l.trades.push(&[
                    t.meta.ts_exchange_ns,
                    t.meta.ts_received_ns,
                    t.meta.sequence as i64,
                    t.price.0,
                    t.qty.0,
                    i64::from(t.aggressor == Aggressor::Buy),
                ]);
            }),
            Event::BookSnapshot(s) => self.lane(s.meta.instrument, |l| whole(l, s, SNAPSHOT)),
            Event::BookDelta(d) => self.lane(d.meta.instrument, |l| {
                levels(
                    &mut l.book,
                    &d.meta,
                    d.first_sequence,
                    UPDATE,
                    &d.bids,
                    &d.asks,
                );
            }),
            Event::Gap(g) => {
                let kind = match g.stream {
                    Stream::Trades => 3,
                    Stream::Book => 4,
                };
                self.lane(g.instrument, |l| {
                    l.status.push(&[now_ns, kind, g.missing as i64]);
                });
            }
            Event::Connection(_, state) => {
                let kind = match state {
                    ConnectionState::Connecting => 0,
                    ConnectionState::Live => 1,
                    ConnectionState::Interrupted { .. } => 2,
                };
                for l in &mut self.lanes {
                    l.status.push(&[now_ns, kind, 0]);
                }
            }
            Event::Backfill(id, fills) => self.lane(*id, |l| {
                for f in fills {
                    let (t, first, last) = (&f.trade, f.first_sequence, f.trade.meta.sequence);
                    if l.known.covers(first, last) {
                        continue;
                    }
                    l.known.add(first, last);
                    l.fills.ids.add(first, last);
                    l.fills.push(&[
                        t.meta.ts_exchange_ns,
                        t.meta.ts_received_ns,
                        first as i64,
                        last as i64,
                        t.price.0,
                        t.qty.0,
                        i64::from(t.aggressor == Aggressor::Buy),
                    ]);
                }
            }),
            Event::Instruments(_) | Event::Bar(_) | Event::History(..) => {}
        }
        Ok(rotate)
    }

    /// Carnet entier tel qu'Orvane le connaît, écrit de temps en temps : une relecture peut
    /// commencer là, sans remonter au dernier instantané de la bourse.
    pub fn mark(&mut self, s: &BookSnapshot) {
        if self.opened_ns.is_some() {
            self.lane(s.meta.instrument, |l| whole(l, s, MARK));
        }
    }

    fn lane(&mut self, id: InstrumentId, write: impl FnOnce(&mut Lane)) {
        if let Some(l) = self.lanes.iter_mut().find(|l| l.instrument.id == id) {
            write(l);
        }
    }

    /// Écrit ce qui est en mémoire. À appeler avant de quitter.
    pub fn flush(&mut self) -> Result<(), Error> {
        let Some(started) = self.opened_ns.take() else {
            return Ok(());
        };
        for l in &mut self.lanes {
            let dir = files::partition(&self.root, &l.instrument, started)?;
            for table in [&mut l.trades, &mut l.fills, &mut l.book, &mut l.status] {
                table.write(&dir, started, &l.instrument)?;
            }
        }
        Ok(())
    }
}

/// Numéros des transactions d'un fichier. Les premiers enregistrements ne les résument pas.
fn ids_of(path: &Path, kind: &str, i: &Instrument) -> Result<Ids, Error> {
    if let Some(ids) = table::note(path, table::IDS)?.and_then(|t| Ids::parse(&t)) {
        return Ok(ids);
    }
    let mut ids = Ids::default();
    if kind == "trades" {
        for t in read_trades(path, i)? {
            ids.add(t.meta.sequence, t.meta.sequence);
        }
    }
    Ok(ids)
}

fn whole(l: &mut Lane, s: &BookSnapshot, kind: i64) {
    let table = &mut l.book;
    levels(table, &s.meta, s.meta.sequence, kind, &s.bids, &s.asks);
}
fn levels(t: &mut Table, m: &Meta, first: u64, kind: i64, bids: &[Level], asks: &[Level]) {
    let mut row = |bid: bool, price: i64, qty: i64| {
        t.push(&[
            m.ts_exchange_ns,
            m.ts_received_ns,
            first as i64,
            m.sequence as i64,
            kind,
            i64::from(bid),
            price,
            qty,
        ]);
    };
    for l in bids {
        row(true, l.price.0, l.qty.0);
    }
    for l in asks {
        row(false, l.price.0, l.qty.0);
    }
    if bids.is_empty() && asks.is_empty() {
        row(true, 0, NO_LEVEL);
    }
}

/// Fichiers d'un type (« trades », « fills », « book », « status »), du plus ancien au plus
/// récent.
pub fn list(root: &Path, instrument: &Instrument, kind: &str) -> Result<Vec<PathBuf>, Error> {
    files::list(&files::instrument_dir(root, instrument), kind)
}
/// Ceux qui ont commencé dans `[from, to)`, avec l'heure de leur début. Un fichier dure au plus
/// [`ROTATION_NS`]. Seuls les dossiers des jours utiles sont ouverts.
pub fn between(
    root: &Path,
    instrument: &Instrument,
    kind: &str,
    from_ns: i64,
    to_ns: i64,
) -> Result<Vec<(i64, PathBuf)>, Error> {
    files::between(
        &files::instrument_dir(root, instrument),
        kind,
        from_ns,
        to_ns,
    )
}

fn meta(i: &Instrument, exchange: i64, received: i64, sequence: i64) -> Meta {
    Meta {
        instrument: i.id,
        source: i.source,
        ts_exchange_ns: exchange,
        ts_received_ns: received,
        sequence: sequence as u64,
        quality: Quality::Live,
    }
}

pub fn read_trades(path: &Path, i: &Instrument) -> Result<Vec<Trade>, Error> {
    let columns = table::read(path, TRADES)?;
    let [exchange, received, id, price, qty, buy] = columns.as_slice() else {
        return Err(Error::Content(path.to_owned()));
    };
    Ok((0..exchange.len())
        .map(|r| Trade {
            meta: meta(i, exchange[r], received[r], id[r]),
            price: Price(price[r]),
            qty: Qty(qty[r]),
            aggressor: side_of(buy[r]),
        })
        .collect())
}
fn side_of(buy: i64) -> Aggressor {
    if buy == 1 {
        Aggressor::Buy
    } else {
        Aggressor::Sell
    }
}

/// Transactions rendues par la bourse, dans l'ordre d'arrivée. La première ou la dernière d'un trou
/// peut contenir quelques transactions déjà reçues en direct.
pub fn read_fills(path: &Path, i: &Instrument) -> Result<Vec<Fill>, Error> {
    let columns = table::read(path, FILLS)?;
    let [exchange, received, first, last, price, qty, buy] = columns.as_slice() else {
        return Err(Error::Content(path.to_owned()));
    };
    Ok((0..exchange.len())
        .map(|r| Fill {
            trade: Trade {
                meta: meta(i, exchange[r], received[r], last[r]),
                price: Price(price[r]),
                qty: Qty(qty[r]),
                aggressor: side_of(buy[r]),
            },
            first_sequence: first[r] as u64,
        })
        .collect())
}

/// Instantanés de la bourse et mises à jour, dans l'ordre d'arrivée.
pub fn read_book(path: &Path, i: &Instrument) -> Result<Vec<Event>, Error> {
    read_book_from(path, i, &mut true)
}

/// Même chose. Tant que `known` est faux, un repère tient lieu d'instantané : le carnet est
/// ensuite connu.
pub fn read_book_from(path: &Path, i: &Instrument, known: &mut bool) -> Result<Vec<Event>, Error> {
    let columns: Vec<Column> = table::read(path, BOOK)?;
    let [exchange, received, first, last, snapshot, bid, price, qty] = columns.as_slice() else {
        return Err(Error::Content(path.to_owned()));
    };
    let mut events = Vec::new();
    let mut start = 0;
    while start < last.len() {
        let same = |r: &usize| last[*r] == last[start] && snapshot[*r] == snapshot[start];
        let end = start + (start..last.len()).take_while(same).count();
        let side = |wanted: i64| -> Vec<Level> {
            (start..end)
                .filter(|&r| bid[r] == wanted && qty[r] != NO_LEVEL)
                .map(|r| Level {
                    price: Price(price[r]),
                    qty: Qty(qty[r]),
                })
                .collect()
        };
        let kind = snapshot[start];
        if kind != MARK || !*known {
            let meta = meta(i, exchange[start], received[start], last[start]);
            let (bids, asks) = (side(1), side(0));
            events.push(if kind == UPDATE {
                Event::BookDelta(BookDelta {
                    meta,
                    first_sequence: first[start] as u64,
                    bids,
                    asks,
                })
            } else {
                *known = true;
                Event::BookSnapshot(BookSnapshot { meta, bids, asks })
            });
        }
        start = end;
    }
    Ok(events)
}

#[cfg(test)]
mod tests {
    use super::*;
    use orvane_core::{Scale, Source};

    fn instrument() -> Instrument {
        Instrument {
            id: InstrumentId(0),
            source: Source::BinanceSpot,
            symbol: "BTCUSDT".into(),
            price: Scale::from_step("0.01").unwrap(),
            qty: Scale::from_step("0.00001").unwrap(),
            coarse: 1,
        }
    }
    fn trade(id: i64, ts: i64) -> Trade {
        Trade {
            meta: meta(&instrument(), ts, ts + 5, id),
            price: Price(6_712_345),
            qty: Qty(id * 3),
            aggressor: if id % 2 == 0 {
                Aggressor::Buy
            } else {
                Aggressor::Sell
            },
        }
    }
    fn level(price: i64, qty: i64) -> Level {
        Level {
            price: Price(price),
            qty: Qty(qty),
        }
    }

    #[test]
    fn what_is_written_is_read_back_identically() {
        let dir = tempfile::tempdir().unwrap();
        let i = instrument();
        let mut r = Recorder::new(dir.path(), std::slice::from_ref(&i));
        let trades: Vec<_> = (1..=50).map(|n| trade(n, n * 1000)).collect();
        let book = [
            Event::BookSnapshot(BookSnapshot {
                meta: meta(&i, 1, 2, 10),
                bids: vec![level(99, 5), level(98, 1)],
                asks: vec![level(101, 7)],
            }),
            Event::BookDelta(BookDelta {
                meta: meta(&i, 3, 4, 12),
                first_sequence: 11,
                bids: vec![],
                asks: vec![level(101, 0)],
            }),
            // Une mise à jour vide compte dans la suite des numéros.
            Event::BookDelta(BookDelta {
                meta: meta(&i, 5, 6, 13),
                first_sequence: 13,
                bids: vec![],
                asks: vec![],
            }),
        ];
        for t in &trades {
            r.record(&Event::Trade(t.clone()), 0).unwrap();
        }
        for e in &book {
            r.record(e, 0).unwrap();
        }
        r.flush().unwrap();
        r.flush().unwrap(); // rien de plus à écrire

        let files = list(dir.path(), &i, "trades").unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(read_trades(&files[0], &i).unwrap(), trades);
        let files = list(dir.path(), &i, "book").unwrap();
        assert_eq!(read_book(&files[0], &i).unwrap(), book);
        assert!(list(dir.path(), &i, "status").unwrap().is_empty());
    }

    #[test]
    fn what_the_exchange_gives_back_is_kept_once() {
        let dir = tempfile::tempdir().unwrap();
        let i = instrument();
        let fill = |first: i64, last: i64| Fill {
            trade: trade(last, 1),
            first_sequence: first as u64,
        };
        let back = |fills: &[Fill]| Event::Backfill(i.id, fills.to_vec());
        let kept = || -> Vec<(u64, u64)> {
            let files = between(dir.path(), &i, "fills", 0, i64::MAX).unwrap();
            let all = files.iter().flat_map(|(_, f)| read_fills(f, &i).unwrap());
            all.map(|f| (f.first_sequence, f.trade.meta.sequence))
                .collect()
        };
        let mut r = Recorder::new(dir.path(), std::slice::from_ref(&i));
        for n in 100..=110 {
            r.record(&Event::Trade(trade(n, 5)), 5).unwrap();
        }
        // La matinée, dont la fin a déjà été reçue en direct.
        let morning = [fill(80, 90), fill(91, 97), fill(98, 101), fill(102, 103)];
        r.record(&back(&morning), 6).unwrap();
        r.flush().unwrap();
        assert_eq!(kept(), [(80, 90), (91, 97), (98, 101)]);

        // Une nouvelle session retrouve ce que la précédente a gardé, et comble le reste.
        let mut r = Recorder::new(dir.path(), std::slice::from_ref(&i));
        let now = 2 * ROTATION_NS;
        r.record(&Event::Trade(trade(120, now)), now).unwrap();
        r.record(&back(&[fill(70, 79), fill(80, 90), fill(111, 119)]), now)
            .unwrap();
        r.flush().unwrap();
        assert_eq!(kept()[3..], [(70, 79), (111, 119)]);
    }

    #[test]
    fn a_mark_replaces_a_missing_snapshot_only() {
        let dir = tempfile::tempdir().unwrap();
        let i = instrument();
        let whole = |sequence| BookSnapshot {
            meta: meta(&i, 7, 8, sequence),
            bids: vec![level(99, 5)],
            asks: vec![level(101, 7)],
        };
        let update = |sequence: i64| {
            Event::BookDelta(BookDelta {
                meta: meta(&i, 9, 9, sequence),
                first_sequence: sequence as u64,
                bids: vec![level(98, sequence)],
                asks: vec![],
            })
        };
        let mut r = Recorder::new(dir.path(), std::slice::from_ref(&i));
        r.mark(&whole(1)); // rien n'est encore enregistré : rien à marquer
        r.record(&update(12), 0).unwrap();
        r.mark(&whole(12));
        r.record(&update(13), 0).unwrap();
        r.mark(&whole(13));
        r.flush().unwrap();
        let file = &list(dir.path(), &i, "book").unwrap()[0];
        assert_eq!(read_book(file, &i).unwrap(), [update(12), update(13)]);
        let mut known = false;
        let read = read_book_from(file, &i, &mut known).unwrap();
        let first = Event::BookSnapshot(whole(12));
        assert_eq!(read, [update(12), first, update(13)]);
        assert!(known);
    }

    #[test]
    fn files_rotate_every_minute_and_at_midnight() {
        let dir = tempfile::tempdir().unwrap();
        let i = instrument();
        let mut r = Recorder::new(dir.path(), std::slice::from_ref(&i));
        let day = 86_400 * 1_000_000_000i64;
        for (n, now) in [0, ROTATION_NS - 1, ROTATION_NS, day - 1, day]
            .into_iter()
            .enumerate()
        {
            r.record(&Event::Trade(trade(n as i64, now)), now).unwrap();
        }
        r.flush().unwrap();
        let files = list(dir.path(), &i, "trades").unwrap();
        let counts: Vec<_> = files
            .iter()
            .map(|f| read_trades(f, &i).unwrap().len())
            .collect();
        assert_eq!(counts, [2, 1, 1, 1]);
        assert!(files[3].to_string_lossy().contains("date=1970-01-02"));
    }

    #[test]
    fn the_limit_removes_the_oldest_files_only() {
        let dir = tempfile::tempdir().unwrap();
        let i = instrument();
        let mut r = Recorder::new(dir.path(), std::slice::from_ref(&i));
        for n in 0..5 {
            let now = n * ROTATION_NS;
            r.record(&Event::Trade(trade(n, now)), now).unwrap();
        }
        r.flush().unwrap();
        let other = dir.path().join("notes.txt");
        std::fs::write(&other, "à garder").unwrap();
        let before = list(dir.path(), &i, "trades").unwrap();
        let size = std::fs::metadata(&before[0]).unwrap().len();

        enforce_limit(dir.path(), size * 3 + size / 2).unwrap();
        let after = list(dir.path(), &i, "trades").unwrap();
        assert_eq!(after, before[2..]);
        assert!(other.exists());
        assert!(usage(dir.path()).unwrap() <= size * 3 + size / 2);
    }
}
