//! Relecture : les enregistrements de plusieurs instruments, remis dans leur ordre d'arrivée.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use orvane_core::{
    ConnectionState, Event, Fill, Gap, Instrument, InstrumentId, Scale, Source, Stream,
};

use crate::{
    Error, ROTATION_NS, STATUS, between, files, read_book_from, read_fills, read_trades, table,
};

/// Écart entre la fin d'un fichier et le début du suivant au-delà duquel ils ne forment plus une
/// même période.
const HOLE_NS: i64 = 30 * 1_000_000_000;
const KINDS: [&str; 4] = ["status", "trades", "fills", "book"];

/// Période enregistrée sans interruption notable.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stretch {
    pub from_ns: i64,
    pub to_ns: i64,
}

/// Instruments dont il existe un enregistrement, avec les pas de cotation de leur dernier
/// fichier.
pub fn instruments(root: &Path) -> Result<Vec<Instrument>, Error> {
    let mut found = Vec::new();
    for source in [
        Source::BinanceSpot,
        Source::OkxSwap,
        Source::HyperliquidPerp,
    ] {
        let dir = root.join(format!("source={}", source.code()));
        let mut names = files::names(&dir)?;
        names.sort();
        for name in names {
            let Some(symbol) = name.strip_prefix("symbol=") else {
                continue;
            };
            let dir = dir.join(&name);
            let Some(last) = files::starts(&dir)?.pop() else {
                continue;
            };
            let steps = KINDS.iter().find_map(|kind| {
                let files = files::between(&dir, kind, last, last + 1).ok()?;
                steps(&files.first()?.1)
            });
            let Some((price, qty)) = steps else { continue };
            found.push(Instrument {
                id: InstrumentId(found.len() as u32),
                source,
                symbol: symbol.to_owned(),
                price,
                qty,
                coarse: 1,
            });
        }
    }
    Ok(found)
}

/// Pas de prix et de quantité écrits dans un fichier.
fn steps(path: &Path) -> Option<(Scale, Scale)> {
    let text = |name: &str| table::note(path, name).ok().flatten();
    let step = |name: &str| Scale::from_step(&text(name)?).ok();
    Some((step("orvane.price_step")?, step("orvane.qty_step")?))
}

/// Périodes enregistrées d'un instrument, de la plus ancienne à la plus récente. La fin est celle
/// du dernier événement écrit.
pub fn stretches(root: &Path, i: &Instrument) -> Result<Vec<Stretch>, Error> {
    let dir = files::instrument_dir(root, i);
    // Début, et début du dernier fichier.
    let mut found: Vec<(i64, i64)> = Vec::new();
    for started in files::starts(&dir)? {
        match found.last_mut() {
            Some((_, last)) if started - *last <= ROTATION_NS + HOLE_NS => *last = started,
            _ => found.push((started, started)),
        }
    }
    let end = |last: i64| {
        let files = KINDS
            .iter()
            .map(|kind| files::between(&dir, kind, last, last + 1));
        let ends = files.flatten().flatten();
        let ends = ends.filter_map(|(_, path)| table::greatest(&path, "ts_received_ns").ok()?);
        ends.max().map_or(last + ROTATION_NS, |at| at.max(last) + 1)
    };
    let stretch = |(from_ns, last)| Stretch {
        from_ns,
        to_ns: end(last),
    };
    Ok(found.into_iter().map(stretch).collect())
}

/// État de la liaison et pertes, avec leur heure.
fn read_status(path: &Path, i: &Instrument) -> Result<Vec<(i64, Event)>, Error> {
    let columns = table::read(path, STATUS)?;
    let [at, kind, missing] = columns.as_slice() else {
        return Err(Error::Content(path.to_owned()));
    };
    let event = |r: usize| {
        let state = |s| Event::Connection(i.source, s);
        let lost = |stream| {
            Event::Gap(Gap {
                instrument: i.id,
                stream,
                missing: missing[r] as u64,
            })
        };
        match kind[r] {
            0 => state(ConnectionState::Connecting),
            1 => state(ConnectionState::Live),
            2 => state(ConnectionState::Interrupted {
                reason: "coupure pendant l'enregistrement".into(),
            }),
            3 => lost(Stream::Trades),
            _ => lost(Stream::Book),
        }
    };
    Ok((0..at.len()).map(|r| (at[r], event(r))).collect())
}

fn received(e: &Event) -> i64 {
    match e {
        Event::Trade(t) => t.meta.ts_received_ns,
        Event::BookSnapshot(s) => s.meta.ts_received_ns,
        Event::BookDelta(d) => d.meta.ts_received_ns,
        Event::Backfill(_, fills) => fills.first().map_or(0, |f| f.trade.meta.ts_received_ns),
        _ => 0,
    }
}
/// Blocs tels qu'ils sont arrivés.
fn blocks(i: &Instrument, fills: &[Fill]) -> Vec<Event> {
    let same = |a: &Fill, b: &Fill| a.trade.meta.ts_received_ns == b.trade.meta.ts_received_ns;
    let block = |b: &[Fill]| Event::Backfill(i.id, b.to_vec());
    fills.chunk_by(same).map(block).collect()
}

/// Fichiers de plusieurs instruments, lus par groupes de même heure de début.
#[derive(Debug)]
pub struct Reel {
    instruments: Vec<Instrument>,
    groups: std::collections::btree_map::IntoValues<i64, Vec<(PathBuf, &'static str, usize)>>,
    /// Carnets déjà connus : leurs repères ne servent plus.
    known: Vec<bool>,
}

impl Reel {
    /// Fichiers commencés dans `[from, to)`.
    pub fn open(
        root: &Path,
        instruments: &[Instrument],
        from_ns: i64,
        to_ns: i64,
    ) -> Result<Self, Error> {
        Self::open_kinds(root, instruments, from_ns, to_ns, &KINDS)
    }
    /// Certains types seulement.
    pub fn open_kinds(
        root: &Path,
        instruments: &[Instrument],
        from_ns: i64,
        to_ns: i64,
        kinds: &[&'static str],
    ) -> Result<Self, Error> {
        let mut groups: BTreeMap<i64, Vec<_>> = BTreeMap::new();
        for (k, i) in instruments.iter().enumerate() {
            for &kind in kinds {
                for (started, path) in between(root, i, kind, from_ns, to_ns)? {
                    groups.entry(started).or_default().push((path, kind, k));
                }
            }
        }
        Ok(Self {
            instruments: instruments.to_vec(),
            groups: groups.into_values(),
            known: vec![false; instruments.len()],
        })
    }
}

/// Événements d'un groupe de fichiers, avec leur heure de réception. Un fichier effacé ou abîmé
/// laisse un trou et rien d'autre.
impl Iterator for Reel {
    type Item = Vec<(i64, Event)>;

    fn next(&mut self) -> Option<Self::Item> {
        let mut out = Vec::new();
        for (path, kind, k) in self.groups.next()? {
            let i = &self.instruments[k];
            let read = match kind {
                "trades" => {
                    read_trades(&path, i).map(|t| t.into_iter().map(Event::Trade).collect())
                }
                "fills" => read_fills(&path, i).map(|f| blocks(i, &f)),
                "book" => read_book_from(&path, i, &mut self.known[k]),
                _ => {
                    // Chaque instrument note les mêmes changements de liaison : un seul suffit.
                    let all = read_status(&path, i).unwrap_or_default().into_iter();
                    out.extend(all.filter(|(_, e)| k == 0 || matches!(e, Event::Gap(_))));
                    continue;
                }
            };
            let read = read.unwrap_or_else(|_| {
                self.known[k] &= kind != "book";
                Vec::new()
            });
            // Un fichier garde son ordre : les mises à jour qui attendaient un instantané ont été
            // reçues avant lui, et ne comptent qu'après.
            let mut last = i64::MIN;
            out.extend(read.into_iter().map(|e| {
                last = last.max(received(&e));
                (last, e)
            }));
        }
        out.sort_by_key(|(at, _)| *at);
        Some(out)
    }
}

#[cfg(test)]
mod tests {
    use orvane_core::{
        Aggressor, BookDelta, BookSnapshot, Level, Meta, Price, Qty, Quality, Trade,
    };

    use super::*;
    use crate::Recorder;

    const S: i64 = 1_000_000_000;

    fn instrument(id: u32, symbol: &str) -> Instrument {
        Instrument {
            id: InstrumentId(id),
            source: Source::BinanceSpot,
            symbol: symbol.into(),
            price: Scale::from_step("0.01").unwrap(),
            qty: Scale::from_step("0.00001").unwrap(),
            coarse: 1,
        }
    }
    fn meta(i: u32, sequence: u64, ts: i64) -> Meta {
        Meta {
            instrument: InstrumentId(i),
            source: Source::BinanceSpot,
            ts_exchange_ns: ts - 1000,
            ts_received_ns: ts,
            sequence,
            quality: Quality::Live,
        }
    }
    fn trade(i: u32, id: u64, ts: i64) -> Event {
        Event::Trade(Trade {
            meta: meta(i, id, ts),
            price: Price(100),
            qty: Qty(1),
            aggressor: Aggressor::Buy,
        })
    }

    /// Transactions `first` à `last` d'ETH, rattrapées en un bloc.
    fn fill(first: u64, last: u64, ts: i64) -> Event {
        let Event::Trade(trade) = trade(1, last, ts) else {
            unreachable!()
        };
        let fill = Fill {
            trade,
            first_sequence: first,
        };
        Event::Backfill(InstrumentId(1), vec![fill])
    }

    #[test]
    fn streams_come_back_in_the_order_they_arrived() {
        let dir = tempfile::tempdir().unwrap();
        let both = [instrument(0, "BTCUSDT"), instrument(1, "ETHUSDT")];
        let level = Level {
            price: Price(99),
            qty: Qty(5),
        };
        let events = vec![
            (
                1,
                Event::Connection(Source::BinanceSpot, ConnectionState::Live),
            ),
            (
                2,
                Event::BookSnapshot(BookSnapshot {
                    meta: meta(0, 10, 2),
                    bids: vec![level],
                    asks: vec![],
                }),
            ),
            (3, trade(1, 7, 3)),
            (4, trade(0, 1, 4)),
            (
                5,
                Event::BookDelta(BookDelta {
                    meta: meta(0, 11, 5),
                    first_sequence: 11,
                    bids: vec![level],
                    asks: vec![],
                }),
            ),
            // Reçue avant l'instantané qui la rend utile.
            (
                5,
                Event::BookDelta(BookDelta {
                    meta: meta(0, 12, 1),
                    first_sequence: 12,
                    bids: vec![],
                    asks: vec![level],
                }),
            ),
            (6, trade(0, 2, 6)),
            (
                7,
                Event::Gap(Gap {
                    instrument: InstrumentId(1),
                    stream: Stream::Trades,
                    missing: 3,
                }),
            ),
            (8, fill(8, 9, 8)),
            (70 * S, trade(0, 3, 70 * S)),
            (400 * S, trade(1, 11, 400 * S)),
        ];
        let mut r = Recorder::new(dir.path(), &both);
        for (at, e) in &events {
            r.record(e, *at).unwrap();
        }
        r.flush().unwrap();

        let known = instruments(dir.path()).unwrap();
        assert_eq!(known, both);
        let end = 401 * S;
        let read = Reel::open(dir.path(), &known, 0, end).unwrap();
        assert_eq!(read.flatten().collect::<Vec<_>>(), events);
        // Une minute après l'autre, puis un trou de plus de quatre minutes.
        let found = stretches(dir.path(), &both[0]).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!((found[0].from_ns, found[0].to_ns), (1, 70 * S + 1));
        assert_eq!(stretches(dir.path(), &both[1]).unwrap().len(), 2);
        // Seuls les fichiers voulus sont lus.
        let mut reel = Reel::open(dir.path(), &known, 70 * S, 200 * S).unwrap();
        assert_eq!(reel.next().unwrap(), events[9..10]);
        assert_eq!(reel.next(), None);
    }
}
