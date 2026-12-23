//! Enregistrement des flux en Parquet, et leur relecture.
//!
//! Rangement : `source=…/symbol=…/date=…/{trades,book,status}-<début>.parquet`.
//! Un fichier est écrit sous un nom provisoire, puis renommé : un fichier
//! `.parquet` est donc toujours complet. Un arrêt brutal perd au plus les
//! données reçues depuis le dernier fichier, soit [`ROTATION_NS`].

mod files;
mod table;

use std::path::{Path, PathBuf};

use orvane_core::{
    Aggressor, BookDelta, BookSnapshot, ConnectionState, Event, Instrument, InstrumentId, Level,
    Meta, Price, Qty, Quality, Stream, Trade,
};

pub use files::{enforce_limit, usage};
use table::{Column, Table};

pub const ROTATION_NS: i64 = 60 * 1_000_000_000;
const MAX_ROWS: usize = 1_000_000;
/// Quantité des lignes qui représentent un événement sans aucun niveau.
const NO_LEVEL: i64 = -1;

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
    trades: Table,
    book: Table,
    status: Table,
}

#[derive(Debug)]
pub struct Recorder {
    root: PathBuf,
    lanes: Vec<Lane>,
    opened_ns: Option<i64>,
}

impl Recorder {
    pub fn new(root: &Path, instruments: &[Instrument]) -> Self {
        let lanes = instruments
            .iter()
            .map(|i| Lane {
                instrument: i.clone(),
                trades: Table::new("trades", TRADES),
                book: Table::new("book", BOOK),
                status: Table::new("status", STATUS),
            })
            .collect();
        Self {
            root: root.to_owned(),
            lanes,
            opened_ns: None,
        }
    }

    /// `now_ns` décide de la rotation. Les barres ne sont pas enregistrées :
    /// elles se recalculent à partir des transactions. Renvoie vrai si les
    /// événements précédents viennent d'être écrits sur le disque.
    pub fn record(&mut self, event: &Event, now_ns: i64) -> Result<bool, Error> {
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
                l.trades.push(&[
                    t.meta.ts_exchange_ns,
                    t.meta.ts_received_ns,
                    t.meta.sequence as i64,
                    t.price.0,
                    t.qty.0,
                    i64::from(t.aggressor == Aggressor::Buy),
                ]);
            }),
            Event::BookSnapshot(s) => self.lane(s.meta.instrument, |l| {
                levels(
                    &mut l.book,
                    &s.meta,
                    s.meta.sequence,
                    true,
                    &s.bids,
                    &s.asks,
                );
            }),
            Event::BookDelta(d) => self.lane(d.meta.instrument, |l| {
                levels(
                    &mut l.book,
                    &d.meta,
                    d.first_sequence,
                    false,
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
            Event::Instruments(_) | Event::Bar(_) | Event::History(..) | Event::Backfill(..) => {}
        }
        Ok(rotate)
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
            for table in [&mut l.trades, &mut l.book, &mut l.status] {
                table.write(&dir, started, &l.instrument)?;
            }
        }
        Ok(())
    }
}

fn levels(t: &mut Table, m: &Meta, first: u64, snapshot: bool, bids: &[Level], asks: &[Level]) {
    let mut row = |bid: bool, price: i64, qty: i64| {
        t.push(&[
            m.ts_exchange_ns,
            m.ts_received_ns,
            first as i64,
            m.sequence as i64,
            i64::from(snapshot),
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

/// Fichiers d'un type (« trades », « book », « status »), du plus ancien au plus récent.
pub fn list(root: &Path, instrument: &Instrument, kind: &str) -> Result<Vec<PathBuf>, Error> {
    files::list(&files::instrument_dir(root, instrument), kind)
}

/// Heure de début inscrite dans le nom d'un fichier d'enregistrement.
pub fn started_ns(path: &Path) -> Option<i64> {
    let stem = path.file_stem()?.to_str()?;
    stem.rsplit_once('-')?.1.parse().ok()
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
            aggressor: if buy[r] == 1 {
                Aggressor::Buy
            } else {
                Aggressor::Sell
            },
        })
        .collect())
}

/// Instantanés et mises à jour, dans l'ordre d'arrivée.
pub fn read_book(path: &Path, i: &Instrument) -> Result<Vec<Event>, Error> {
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
        let meta = meta(i, exchange[start], received[start], last[start]);
        let (bids, asks) = (side(1), side(0));
        events.push(if snapshot[start] == 1 {
            Event::BookSnapshot(BookSnapshot { meta, bids, asks })
        } else {
            Event::BookDelta(BookDelta {
                meta,
                first_sequence: first[start] as u64,
                bids,
                asks,
            })
        });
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
