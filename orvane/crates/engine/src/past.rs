//! Relecture de l'enregistrement local, pour la heatmap des dernières 24 heures.

use std::path::Path;

use orvane_book::heat::Column;
use orvane_book::{Book, Heat};
use orvane_core::{Event, Instrument};
use orvane_recorder::{Error, list, read_book, started_ns};

const KEPT_NS: i64 = 24 * 3_600_000_000_000;

/// Hauteur des cases, colonnes fines et colonnes longues.
pub type Past = (i64, Vec<Column>, Vec<Column>);

/// Colonnes d'un instrument, enregistrées dans les 24 heures avant `until_ns`.
/// `bin` à zéro laisse le premier carnet choisir la hauteur des cases.
pub fn read(root: &Path, i: &Instrument, until_ns: i64, bin: i64) -> Result<Past, Error> {
    let mut heat = Heat::with_bin(bin);
    let mut book: Option<Book> = None;
    let recent = |p: &&std::path::PathBuf| {
        started_ns(p).is_some_and(|s| (until_ns - KEPT_NS..until_ns).contains(&s))
    };
    for path in list(root, i, "book")?.iter().filter(recent) {
        // Un fichier effacé entre-temps, ou abîmé, laisse un trou et rien d'autre.
        let Ok(events) = read_book(path, i) else {
            book = None;
            heat.stop();
            continue;
        };
        for e in &events {
            match e {
                Event::BookSnapshot(s) => {
                    book = Book::from_snapshot(s).ok();
                    heat.on_snapshot(&s.bids, &s.asks);
                }
                Event::BookDelta(d) => {
                    let Some(b) = &mut book else { continue };
                    heat.advance(d.meta.ts_exchange_ns);
                    if b.apply_with(d, |price, delta| heat.change(price, delta))
                        .is_err()
                    {
                        book = None;
                        heat.stop();
                    } else if let (Some(bid), Some(ask)) = (b.best_bid(), b.best_ask()) {
                        heat.best(bid.price, ask.price);
                    }
                }
                _ => {}
            }
        }
    }
    Ok(heat.finish())
}
