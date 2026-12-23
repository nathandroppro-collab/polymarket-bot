//! Relecture de l'enregistrement local, pour la heatmap des dernières 24 heures.

use std::path::Path;
use std::slice::from_ref;
use std::sync::Mutex;

use orvane_book::heat::Column;
use orvane_book::{Book, Heat};
use orvane_core::{Event, Instrument, Price};
use orvane_orderflow::Hidden;
use orvane_recorder::{Error, Reel};

use crate::{State, lock};

const KEPT_NS: i64 = 24 * 3_600_000_000_000;

/// Hauteur des cases, colonnes fines et colonnes longues ; puis niveaux rechargés.
type Past = ((i64, Vec<Column>, Vec<Column>), Hidden);

/// Complète la heatmap de chaque instrument, l'un après l'autre, sans retenir les autres calculs.
/// `shift` est retiré des heures ; un replay se passe des niveaux rechargés d'avant son départ,
/// longs à relire.
pub fn fill(
    state: &Mutex<State>,
    root: &Path,
    all: Vec<Instrument>,
    until_ns: i64,
    shift: Option<i64>,
) {
    for i in all {
        // La hauteur des cases suit le prix : si les événements en ont choisi une autre
        // entre-temps, l'historique est relu avec la leur.
        for attempt in 0..2 {
            let bin = lock(state).market(i.id).map_or(0, |m| m.heat.bin());
            let past = read(root, &i, until_ns, bin, shift.is_none());
            let mut s = lock(state);
            let Some(m) = s.market(i.id) else { break };
            let kept = match past {
                Ok(((bin, mut fine, mut coarse), hidden)) if bin > 0 => {
                    for c in fine.iter_mut().chain(&mut coarse) {
                        c.start_ns -= shift.unwrap_or(0);
                    }
                    let kept = m.heat.absorb(bin, fine, coarse);
                    if kept && shift.is_none() {
                        m.hidden.absorb(hidden);
                    }
                    kept
                }
                _ => true,
            };
            m.reading = !kept && attempt == 0;
            if kept {
                break;
            }
        }
    }
}

/// Colonnes d'un instrument, enregistrées dans les 24 heures avant `until_ns`, et ses niveaux
/// rechargés si `trades` le demande. `bin` à zéro laisse le premier carnet choisir la hauteur des
/// cases.
fn read(root: &Path, i: &Instrument, until_ns: i64, bin: i64, trades: bool) -> Result<Past, Error> {
    let mut heat = Heat::with_bin(bin);
    let mut hidden = Hidden::new(i.price.to_f64(1) * i.qty.to_f64(1));
    let mut book: Option<Book> = None;
    let kinds: &[&str] = if trades {
        &["trades", "book"]
    } else {
        &["book"]
    };
    let reel = Reel::open_kinds(root, from_ref(i), until_ns - KEPT_NS, until_ns, kinds)?;
    for (_, e) in reel.flatten() {
        match &e {
            Event::Trade(t) => hidden.on_trade(t),
            Event::BookSnapshot(s) => {
                book = Book::from_snapshot(s).ok();
                heat.on_snapshot(&s.bids, &s.asks);
                hidden.stop();
            }
            Event::BookDelta(d) => {
                let Some(b) = &mut book else { continue };
                heat.advance(d.meta.ts_exchange_ns);
                hidden.settle(|is_bid, price| b.shown(is_bid, Price(price)).0);
                let applied = b.apply_with(d, |c| {
                    heat.change(c.price, c.after - c.before);
                    hidden.change(c.is_bid, c.price.0, c.before);
                });
                if applied.is_err() {
                    book = None;
                    heat.stop();
                    hidden.stop();
                    continue;
                }
                hidden.advance(d.meta.ts_exchange_ns);
                if let (Some(bid), Some(ask)) = (b.best_bid(), b.best_ask()) {
                    heat.best(bid.price, ask.price);
                }
            }
            _ => {}
        }
    }
    hidden.stop();
    Ok((heat.finish(), hidden))
}
