//! Barres d'une période passée, pour le replay : celles de la bourse ou, hors ligne, refaites avec
//! les transactions enregistrées.

use std::time::Duration;

use orvane_connectors::binance;
use orvane_core::{Bar, Instrument, Interval, Qty, Source, Trade};
use tokio::task::JoinSet;

const MINUTE: i64 = Interval::M1.nanos();
/// Barres d'avant la période demandées à la bourse, pour chaque durée.
const BEFORE: i64 = 1000;
const PATIENCE: Duration = Duration::from_secs(20);

/// Barres d'un instrument, de la minute au jour.
#[derive(Debug, Clone, Default)]
pub struct Known([Vec<Bar>; Interval::ALL.len()]);

impl Known {
    #[cfg(test)]
    pub fn given(bars: [Vec<Bar>; Interval::ALL.len()]) -> Self {
        Self(bars)
    }
    pub fn of(&self, interval: Interval) -> &[Bar] {
        let at = Interval::ALL.iter().position(|i| *i == interval);
        at.map_or(&[], |at| &self.0[at])
    }
    /// Barres déjà closes à cet instant.
    pub fn closed(&self, interval: Interval, at_ns: i64) -> &[Bar] {
        let bars = self.of(interval);
        &bars[..bars.partition_point(|b| b.start_ns + interval.nanos() <= at_ns)]
    }
    /// Barre en cours juste après `t`, première transaction de sa minute. `None` : il manque une
    /// partie de ce qui la précède.
    pub fn current(&self, interval: Interval, t: &Trade) -> Option<Bar> {
        let first = Bar::first(Interval::M1, t);
        let start_ns = interval.start_of(first.start_ns);
        let mut parts = self.cover(interval, start_ns, first.start_ns)?;
        parts.push(first);
        joined(interval, start_ns, &parts)
    }
    /// Barres plus courtes que `than` qui couvrent `[from, to)` sans trou, les plus longues
    /// possible.
    fn cover(&self, than: Interval, from: i64, to: i64) -> Option<Vec<Bar>> {
        let mut parts = Vec::new();
        let mut at = from;
        while at < to {
            let next = Interval::ALL.iter().rev().find_map(|i| {
                let fits = i.nanos() < than.nanos() && at + i.nanos() <= to;
                if !fits || i.start_of(at) != at {
                    return None;
                }
                let bars = self.of(*i);
                let k = bars.binary_search_by_key(&at, |b| b.start_ns).ok()?;
                Some(bars[k])
            })?;
            at += next.interval.nanos();
            parts.push(next);
        }
        Some(parts)
    }

    /// Refait avec les minutes de chaque fichier, dans l'ordre. Une minute dont il manque une
    /// transaction est laissée de côté.
    pub fn rebuilt(files: Vec<Vec<Bar>>) -> Self {
        let mut minutes: Vec<Bar> = Vec::new();
        for b in files.into_iter().flatten() {
            match minutes.last_mut().filter(|l| l.start_ns == b.start_ns) {
                Some(last) => {
                    *last = joined(Interval::M1, b.start_ns, &[*last, b]).unwrap_or(b);
                }
                None => minutes.push(b),
            }
        }
        // Les transactions sont numérotées sans trou : une minute est entière si elle rejoint
        // ses deux voisines.
        let follows = |a: &Bar, b: &Bar| a.meta.sequence + b.trades == b.meta.sequence;
        let whole = minutes
            .windows(3)
            .filter(|w| follows(&w[0], &w[1]) && follows(&w[1], &w[2]));
        let mut known = Self::default();
        known.0[0] = whole.map(|w| w[1]).collect();
        let (Some(first), Some(last)) = (known.0[0].first(), known.0[0].last()) else {
            return known;
        };
        let (from, to) = (first.start_ns, last.start_ns + MINUTE);
        for (n, interval) in Interval::ALL.into_iter().enumerate().skip(1) {
            let length = interval.nanos();
            let mut start = interval.start_of(from);
            while start + length <= to {
                let parts = known.cover(interval, start, start + length);
                known.0[n].extend(parts.and_then(|p| joined(interval, start, &p)));
                start += length;
            }
        }
        known
    }
}

/// Minutes faites de transactions qui se suivent.
pub fn minutes_of(trades: &[Trade]) -> Vec<Bar> {
    let mut out: Vec<Bar> = Vec::new();
    for t in trades {
        let start_ns = Interval::M1.start_of(t.meta.ts_exchange_ns);
        match out.last_mut() {
            // Une transaction arrivée en retard compte encore dans sa minute.
            Some(b) if b.start_ns == start_ns => b.add(t),
            _ => out.push(Bar::first(Interval::M1, t)),
        }
    }
    out
}

/// Réunit des barres qui se suivent en une seule ; celles où rien ne s'est échangé ne comptent
/// pas.
fn joined(interval: Interval, start_ns: i64, parts: &[Bar]) -> Option<Bar> {
    let parts: Vec<&Bar> = parts.iter().filter(|b| b.trades > 0).collect();
    let (first, last) = (parts.first()?, parts.last()?);
    let sum = |f: fn(&Bar) -> i64| parts.iter().map(|b| f(b)).sum::<i64>();
    Some(Bar {
        meta: last.meta,
        interval,
        start_ns,
        open: first.open,
        high: parts.iter().map(|b| b.high).max()?,
        low: parts.iter().map(|b| b.low).min()?,
        close: last.close,
        buy: Qty(sum(|b| b.buy.0)),
        sell: Qty(sum(|b| b.sell.0)),
        split: parts.iter().all(|b| b.split),
        notional: sum(|b| b.notional),
        valued: parts.iter().all(|b| b.valued),
        trades: parts.iter().map(|b| b.trades).sum(),
    })
}

/// Barres de la bourse autour de `[from, to)`, pour chaque instrument. `None` : elle ne répond
/// pas, ou ne donne pas de barres passées.
pub fn download(instruments: &[Instrument], from: i64, to: i64) -> Option<Vec<Known>> {
    if instruments.iter().any(|i| i.source != Source::BinanceSpot) {
        return None;
    }
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .ok()?;
    let http = orvane_connectors::client().ok()?;
    let all = async {
        let mut tasks = JoinSet::new();
        for (k, i) in instruments.iter().cloned().enumerate() {
            for (n, interval) in Interval::ALL.into_iter().enumerate() {
                let (http, i) = (http.clone(), i.clone());
                let first = interval.start_of(from) - BEFORE * interval.nanos();
                tasks.spawn(async move {
                    let bars = binance::bars_between(&http, &i, interval, first, to).await;
                    Some((k, n, bars.ok()?))
                });
            }
        }
        let mut out = vec![Known::default(); instruments.len()];
        while let Some(done) = tasks.join_next().await {
            let (k, n, bars) = done.ok()??;
            out[k].0[n] = bars;
        }
        Some(out)
    };
    runtime.block_on(async { tokio::time::timeout(PATIENCE, all).await.ok().flatten() })
}

#[cfg(test)]
mod tests {
    use orvane_core::{Aggressor, InstrumentId, Meta, Price, Quality};

    use super::*;

    fn trade(id: u64, ts_ns: i64, price: i64) -> Trade {
        Trade {
            meta: Meta {
                instrument: InstrumentId(0),
                source: Source::BinanceSpot,
                ts_exchange_ns: ts_ns,
                ts_received_ns: ts_ns,
                sequence: id,
                quality: Quality::Live,
            },
            price: Price(price),
            qty: Qty(2),
            aggressor: Aggressor::Buy,
        }
    }

    #[test]
    fn only_whole_minutes_are_rebuilt() {
        // Une transaction toutes les vingt secondes pendant douze minutes ; la 14e manque.
        let step = MINUTE / 3;
        let all = (0..36).map(|n| trade(n as u64 + 1, n * step, 100 + n));
        let trades: Vec<Trade> = all.filter(|t| t.meta.sequence != 14).collect();
        // Deux fichiers se partagent la septième minute.
        let files = vec![minutes_of(&trades[..19]), minutes_of(&trades[19..])];
        let known = Known::rebuilt(files);
        let starts = |i: Interval| -> Vec<i64> {
            let bars = known.of(i).iter();
            bars.map(|b| b.start_ns / MINUTE).collect()
        };
        // La première et la dernière sont coupées. Rien ne dit si la transaction perdue était
        // dans la cinquième ou à la fin de la quatrième : aucune des deux n'est gardée.
        assert_eq!(starts(Interval::M1), [1, 2, 5, 6, 7, 8, 9, 10]);
        assert_eq!(starts(Interval::M5), [5]);
        let seventh = known.of(Interval::M1)[3];
        assert_eq!((seventh.open.0, seventh.close.0), (118, 120));
        assert_eq!((seventh.trades, seventh.buy.0), (3, 6));

        // Barre de cinq minutes en cours : la première minute manque, puis tout est là.
        let t = trade(100, 3 * MINUTE + 1, 7);
        assert_eq!(known.current(Interval::M5, &t), None);
        let t = trade(100, 10 * MINUTE + 1, 7);
        let now = known.current(Interval::M5, &t).unwrap();
        assert_eq!((now.start_ns, now.open.0, now.trades), (10 * MINUTE, 7, 1));
        assert_eq!(known.closed(Interval::M1, 7 * MINUTE).len(), 4);
    }

    #[test]
    fn a_long_bar_is_made_of_the_shorter_ones() {
        let step = MINUTE / 3;
        let trades: Vec<Trade> = (0..36)
            .map(|n| trade(n as u64 + 1, n * step, 100 + n))
            .collect();
        let known = Known::rebuilt(vec![minutes_of(&trades)]);
        let fives = known.of(Interval::M5);
        assert_eq!(fives.len(), 1);
        assert_eq!((fives[0].open.0, fives[0].close.0), (115, 129));
        // Le quart d'heure en cours à la douzième minute demande la première, qui manque.
        let t = trade(34, 11 * MINUTE, 133);
        assert_eq!(known.current(Interval::M15, &t), None);
        let m5 = known.current(Interval::M5, &t).unwrap();
        assert_eq!((m5.open.0, m5.close.0, m5.trades), (130, 133, 4));
        assert_eq!(m5.meta.sequence, 34);
    }
}
