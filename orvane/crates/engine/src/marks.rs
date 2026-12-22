//! Niveaux qui demandent un calcul long : veille et semaine précédente, POC
//! vierges, POC du jour en développement. L'interface les demande toutes les
//! quelques secondes, pas à chaque image.

use std::ops::Range;

use orvane_core::{Bar, Interval};
use orvane_orderflow::flow::{Cell, Sums};
use orvane_orderflow::{Anchor, profile};

use crate::frame::{ms, nice, number};
use crate::market::Market;

const DAY: i64 = Interval::D1.nanos();
/// Lignes d'un profil d'où l'on tire un POC et une value area.
const ROWS: i64 = 200;

/// POC, haut et bas de la value area, en ticks. `estimated` : tirés de barres.
struct Read {
    poc: f64,
    high: f64,
    low: f64,
    estimated: bool,
}

fn read(cells: &[Cell], group: i64, area: i64, estimated: bool) -> Option<Read> {
    let a = profile::area(cells, area)?;
    let at = |i: usize| cells[i].price as f64;
    let group = group as f64;
    Some(Read {
        poc: at(a.poc) + group / 2.0,
        high: at(a.high) + group,
        low: at(a.low),
        estimated,
    })
}

/// Barres de `interval` si elles couvrent toute la période, passée ou en cours.
fn bars(m: &Market, interval: Interval, range: &Range<i64>) -> Option<Vec<Bar>> {
    let all = m.series(interval)?.bars();
    let first = all.front().is_some_and(|b| b.start_ns <= range.start);
    let last = all.back().is_some_and(|b| b.start_ns >= range.end);
    (first && last).then(|| {
        let inside = |b: &&Bar| range.contains(&b.start_ns);
        all.iter().filter(inside).copied().collect()
    })
}

/// Profil d'une période terminée : exact si toutes ses transactions sont
/// connues, sinon estimé à partir des barres de quinze minutes.
fn profile_of(m: &Market, range: &Range<i64>, area: i64) -> Option<Read> {
    if m.flow.covers(range.start, range.end) {
        let (low, high) = m.flow.extent(range.clone())?;
        let group = nice(high - low, ROWS);
        let whole = m.flow.whole(range.clone(), group)?;
        return read(&whole.cells, group, area, false);
    }
    let bars = bars(m, Interval::M15, range)?;
    let low = bars.iter().map(|b| b.low.0).min()?;
    let high = bars.iter().map(|b| b.high.0).max()?;
    let group = nice(high - low, ROWS);
    let cells = profile::estimate(bars.iter().copied(), group);
    read(&cells, group, area, true)
}

/// `[ouverture, haut, bas, clôture, VWAP, POC, VAH, VAL, estimé]` d'une période
/// de jours entiers. Un jour manquant donnerait un faux niveau : tout est inconnu.
fn period(m: &Market, range: Range<i64>, area: i64) -> [f64; 9] {
    let mut out = [f64::NAN; 9];
    let Some(days) = bars(m, Interval::D1, &range) else {
        return out;
    };
    let (Some(first), Some(last)) = (days.first(), days.last()) else {
        return out;
    };
    if days.len() as i64 != (range.end - range.start) / DAY {
        return out;
    }
    let mut sums = Sums::default();
    for b in &days {
        sums.volume += i128::from(b.volume());
        sums.notional += i128::from(b.notional);
    }
    out[0] = first.open.0 as f64;
    out[1] = number(days.iter().map(|b| b.high.0 as f64).reduce(f64::max));
    out[2] = number(days.iter().map(|b| b.low.0 as f64).reduce(f64::min));
    out[3] = last.close.0 as f64;
    out[4] = number(sums.vwap());
    if let Some(p) = profile_of(m, &range, area) {
        out[5..].copy_from_slice(&[p.poc, p.high, p.low, f64::from(u8::from(p.estimated))]);
    }
    out
}

/// POC des jours passés que le prix n'a plus touché depuis la fin de leur jour,
/// du plus ancien au plus récent : `[jour, prix, estimé]`.
fn naked(m: &Market, today: i64, area: i64) -> Vec<[f64; 3]> {
    let Some(series) = m.series(Interval::M15) else {
        return Vec::new();
    };
    let Some(oldest) = series.bars().front().map(|b| b.start_ns) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    // Du jour le plus récent au plus ancien : l'étendue visitée depuis s'élargit.
    let (mut low, mut high) = (f64::INFINITY, f64::NEG_INFINITY);
    let mut day = today;
    loop {
        for b in series.bars() {
            if (day..day + DAY).contains(&b.start_ns) {
                low = low.min(b.low.0 as f64);
                high = high.max(b.high.0 as f64);
            }
        }
        day -= DAY;
        if day < oldest {
            break;
        }
        if let Some(p) = profile_of(m, &(day..day + DAY), area)
            && !(low..=high).contains(&p.poc)
        {
            out.push([ms(day), p.poc, f64::from(u8::from(p.estimated))]);
        }
    }
    out.reverse();
    out
}

/// `[veille × 9, semaine précédente × 9, nombre de POC vierges, POC × 3, …,
/// nombre de points, (début de barre, POC du jour) × …]`, voir [`period`] et
/// [`naked`]. Sans toutes les transactions du jour, aucun point.
pub fn encode(out: &mut Vec<f64>, m: &Market, interval: Interval, area: i64) {
    let today = Interval::D1.start_of(m.trade_ts_ns);
    let week = Anchor::Week.reset(m.trade_ts_ns).unwrap_or(today);
    out.extend(period(m, today - DAY..today, area));
    out.extend(period(m, week - 7 * DAY..week, area));
    let naked = naked(m, today, area);
    out.push(naked.len() as f64);
    out.extend(naked.into_iter().flatten());
    let points = m
        .flow
        .covers(today, today + DAY)
        .then(|| m.flow.extent(today..today + DAY))
        .flatten()
        .map_or_else(Vec::new, |(low, high)| {
            let group = nice(high - low, ROWS);
            m.flow.developing(interval, today..today + DAY, group)
        });
    out.push(points.len() as f64);
    for (start, poc) in points {
        out.extend([ms(start), poc]);
    }
}
