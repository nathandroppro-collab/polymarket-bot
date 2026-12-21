//! Image d'état envoyée à l'interface : une seule suite de nombres à virgule
//! flottante de 64 bits, petit-boutiste. Les prix et quantités y sont des
//! entiers, exacts jusqu'à 2^53 ; les heures sont en millisecondes.
//!
//! `[heure, plus ancien événement non affiché, vue, vue…]`, une vue étant
//! `[longueur, qualité, dernière mise à jour, contenu…]`. Le même format est
//! lu par `apps/desktop/src/market/frame.ts`.

use orvane_core::{Aggressor, Bar, Interval, Price, Quality};
use orvane_orderflow::Series;
use serde::Deserialize;

use crate::market::Market;

const MAX_ROWS: usize = 400;
const MAX_TRADES: usize = 5000;

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum View {
    Graph {
        symbol: String,
        interval: String,
        /// Époque et début de la dernière barre déjà connus de l'interface.
        epoch: f64,
        from: f64,
    },
    Tape {
        symbol: String,
        /// Dernière transaction déjà connue.
        after: f64,
    },
    Dom {
        symbol: String,
        rows: usize,
        /// Pas de regroupement, en ticks.
        group: i64,
        /// Prix de la première ligne ; absent, l'échelle se centre.
        top: Option<f64>,
    },
}

impl View {
    pub fn symbol(&self) -> &str {
        match self {
            Self::Graph { symbol, .. } | Self::Tape { symbol, .. } | Self::Dom { symbol, .. } => {
                symbol
            }
        }
    }
}

pub fn ms(ns: i64) -> f64 {
    ns as f64 / 1e6
}

const fn code(q: Quality) -> f64 {
    match q {
        Quality::Live => 1.0,
        Quality::Delayed => 2.0,
        Quality::EndOfDay => 3.0,
        Quality::Estimated => 4.0,
        Quality::Interrupted => 5.0,
    }
}

/// Aucune donnée reçue pour cette vue.
const NOTHING: f64 = 0.0;

pub fn encode(out: &mut Vec<f64>, market: Option<&Market>, live: bool, view: &View) {
    let start = out.len();
    out.extend([0.0, NOTHING, 0.0]);
    if let Some(m) = market {
        let (complete, updated_ns) = match view {
            View::Graph {
                interval,
                epoch,
                from,
                ..
            } => {
                let series = Interval::from_code(interval).and_then(|i| m.series(i));
                let Some(s) = series.filter(|s| !s.bars().is_empty()) else {
                    out[start] = 3.0;
                    return;
                };
                graph(out, s, *epoch, *from);
                let last = s.bars().back().map_or(0, |b| b.meta.ts_received_ns);
                (s.is_complete(), last)
            }
            View::Tape { after, .. } => {
                tape(out, m, *after);
                (!m.tape.is_empty(), m.trade_ts_ns)
            }
            View::Dom {
                rows, group, top, ..
            } => {
                dom(out, m, *rows, *group, *top);
                (m.book.is_some(), m.book_ts_ns)
            }
        };
        if updated_ns > 0 {
            let quality = if live && complete {
                Quality::Live
            } else {
                Quality::Interrupted
            };
            out[start + 1] = code(quality);
            out[start + 2] = ms(updated_ns);
        }
    }
    out[start] = (out.len() - start) as f64;
}

/// `[époque, tout, barre…]`, une barre étant
/// `[début, o, h, l, c, achats, ventes, transactions]`.
fn graph(out: &mut Vec<f64>, s: &Series, epoch: f64, from: f64) {
    let all = epoch != s.epoch() as f64;
    out.extend([s.epoch() as f64, f64::from(u8::from(all))]);
    let first = if all {
        0
    } else {
        s.bars().partition_point(|b| ms(b.start_ns) < from)
    };
    out.extend(s.bars().range(first..).flat_map(|b: &Bar| {
        [
            ms(b.start_ns),
            b.open.0 as f64,
            b.high.0 as f64,
            b.low.0 as f64,
            b.close.0 as f64,
            b.buy.0 as f64,
            b.sell.0 as f64,
            b.trades as f64,
        ]
    }));
}

/// `[id, heure de la bourse, prix, quantité, achat]` par transaction, de la plus ancienne à la plus récente.
fn tape(out: &mut Vec<f64>, m: &Market, after: f64) {
    let new = m.tape.partition_point(|t| t.meta.sequence as f64 <= after);
    let first = new.max(m.tape.len().saturating_sub(MAX_TRADES));
    out.extend(m.tape.range(first..).flat_map(|t| {
        [
            t.meta.sequence as f64,
            ms(t.meta.ts_exchange_ns),
            t.price.0 as f64,
            t.qty.0 as f64,
            f64::from(u8::from(t.aggressor == Aggressor::Buy)),
        ]
    }));
}

/// `[première ligne, pas, meilleur achat, meilleure vente, dernier prix, début du cumul, ligne…]`,
/// une ligne étant `[achat au carnet, vente au carnet, achats échangés, ventes échangées]`.
///
/// Les achats sont arrondis au pas inférieur et les ventes au pas supérieur :
/// les deux côtés ne se chevauchent jamais. `NaN` : quantité inconnue.
fn dom(out: &mut Vec<f64>, m: &Market, rows: usize, group: i64, top: Option<f64>) {
    let rows = rows.clamp(1, MAX_ROWS) as i64;
    let group = group.clamp(1, 1_000_000);
    let floor = |p: Price| p.0.div_euclid(group) * group;
    let ceil = |p: Price| floor(Price(p.0 + group - 1));

    let bid = m.book.as_ref().and_then(|b| b.best_bid()).map(|l| l.price);
    let ask = m.book.as_ref().and_then(|b| b.best_ask()).map(|l| l.price);
    let last = m.tape.back().map(|t| t.price);
    let center = bid.or(last).map_or(0, floor);
    let top = top.map_or(center + rows / 2 * group, |t| floor(Price(t as i64)));
    let bottom = top - (rows - 1) * group;
    let number = |p: Option<Price>| p.map_or(f64::NAN, |p| p.0 as f64);
    out.extend([
        top as f64,
        group as f64,
        number(bid),
        number(ask),
        number(last),
        ms(m.traded_since_ns),
    ]);

    let base = out.len();
    let unknown = m.book.is_none();
    for r in 0..rows {
        let price = top - r * group;
        let (no_bid, no_ask) = match m.known {
            _ if unknown => (true, true),
            Some(k) => (price < k.low.0, price > k.high.0),
            None => (false, false),
        };
        let known = |no: bool| if no { f64::NAN } else { 0.0 };
        out.extend([known(no_bid), known(no_ask), 0.0, 0.0]);
    }
    let mut add = |price: i64, column: usize, qty: i64| {
        if (bottom..=top).contains(&price) {
            out[base + ((top - price) / group) as usize * 4 + column] += qty as f64;
        }
    };
    if let Some(book) = &m.book {
        for l in book.bids().take_while(|l| floor(l.price) >= bottom) {
            add(floor(l.price), 0, l.qty.0);
        }
        for l in book.asks().take_while(|l| ceil(l.price) <= top) {
            add(ceil(l.price), 1, l.qty.0);
        }
    }
    for (&price, t) in m.traded.range(Price(bottom - group)..=Price(top + group)) {
        // Un achat agressif s'exécute du côté des ventes, et inversement.
        add(ceil(price), 2, t.buy);
        add(floor(price), 3, t.sell);
    }
}
