//! Image d'état envoyée à l'interface : une seule suite de nombres à virgule
//! flottante de 64 bits, petit-boutiste. Les prix et quantités y sont des
//! entiers, exacts jusqu'à 2^53 ; les heures sont en millisecondes.
//!
//! `[heure du replay ou zéro, plus ancien événement non affiché, rang du replay, vue, vue…]`, une
//! vue étant `[longueur, qualité, dernière mise à jour, contenu…]`. Le même format est lu par
//! `apps/desktop/src/market/frame.ts`.

use orvane_book::heat::{COARSE, Column, FINE};
use orvane_core::{Aggressor, Interval, Price, Quality};
use orvane_orderflow::hidden::State;
use orvane_orderflow::profile::{self, Imbalance};
use orvane_orderflow::{Anchor, Series, anchor, flow};
use serde::Deserialize;

use crate::changes::WINDOW_NS;
use crate::market::Market;
use crate::marks;

const MAX_ROWS: usize = 400;
const MAX_TRADES: usize = 5000;
const MAX_ORDERS: usize = 4000;
const MAX_BUBBLES: usize = 20_000;
const MAX_HEAT_ROWS: usize = 2048;
/// Colonnes envoyées au plus par image ; les suivantes viennent aux images d'après.
const MAX_COLUMNS: usize = 96;
const DAY: i64 = Interval::D1.nanos();
const HOUR: i64 = Interval::H1.nanos();

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum View {
    Graph {
        symbol: String,
        interval: String,
        /// Époque et début de la dernière barre déjà connus de l'interface.
        epoch: f64,
        from: f64,
        /// Voir [`anchor_of`].
        anchor: f64,
    },
    Cvd {
        symbol: String,
        interval: String,
        epoch: f64,
        from: f64,
        anchor: f64,
    },
    Flow {
        symbol: String,
        interval: String,
        /// Barres demandées, en millisecondes, et dernière révision connue.
        from: f64,
        to: f64,
        revision: f64,
        group: i64,
        /// Déséquilibre : rapport, montant minimal (négatif : adapté à la barre), suite.
        ratio: f64,
        minimum: f64,
        stack: usize,
        area: i64,
        orders: Known,
    },
    /// Niveaux et POC, voir [`crate::marks`].
    Marks {
        symbol: String,
        interval: String,
        area: i64,
    },
    /// Niveaux qui se rechargent, voir [`hidden`]. `after` : rang du dernier connu.
    Hidden { symbol: String, after: f64 },
    /// Bulles et absorptions seules, voir [`dots`].
    Dots { symbol: String, to: f64, dots: Dots },
    Profile {
        symbol: String,
        span: Span,
        rows: i64,
        area: i64,
        /// Période libre en millisecondes, à la place de `span` ; fin nulle : maintenant.
        range: Option<[f64; 2]>,
    },
    Heat {
        symbol: String,
        /// Durée d'une colonne en secondes.
        step: i64,
        /// Hauteur d'une ligne et prix de la première, en ticks.
        group: i64,
        low: f64,
        rows: usize,
        from: f64,
        to: f64,
        dots: Dots,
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

/// Grosses transactions déjà connues de l'interface, et montant minimal voulu.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Known {
    epoch: f64,
    after: f64,
    minimum: f64,
}

/// Bulles voulues : pas de temps en secondes (0 : aucune bulle), groupe de prix en ticks, début,
/// et force minimale d'une absorption (0 : aucune absorption).
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Dots {
    step: i64,
    group: i64,
    from: f64,
    strength: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Span {
    Hour,
    Hours4,
    Day,
    Yesterday,
    Week,
    Month,
    Days5,
    Days20,
}

/// 1 jour, 2 semaine, 3 mois ; au-delà, une heure fixe en millisecondes.
fn anchor_of(code: f64) -> Anchor {
    match code {
        1.0 => Anchor::Day,
        2.0 => Anchor::Week,
        3.0 => Anchor::Month,
        ms => Anchor::At(ns(ms)),
    }
}

fn ns(ms: f64) -> i64 {
    (ms * 1e6) as i64
}

impl View {
    pub fn symbol(&self) -> &str {
        match self {
            Self::Graph { symbol, .. }
            | Self::Cvd { symbol, .. }
            | Self::Flow { symbol, .. }
            | Self::Marks { symbol, .. }
            | Self::Hidden { symbol, .. }
            | Self::Dots { symbol, .. }
            | Self::Profile { symbol, .. }
            | Self::Heat { symbol, .. }
            | Self::Tape { symbol, .. }
            | Self::Dom { symbol, .. } => symbol,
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
/// Donnée exacte d'un enregistrement rejoué : à jour, mais pour l'heure du replay.
const REPLAYED: f64 = 6.0;

/// Contenu à jour, heure de sa dernière mise à jour, et qualité si elle n'est pas « LIVE ».
struct Shown {
    complete: bool,
    updated_ns: i64,
    estimated: bool,
}

pub fn encode(
    out: &mut Vec<f64>,
    market: Option<&Market>,
    live: bool,
    replayed: bool,
    view: &View,
) {
    let start = out.len();
    out.extend([0.0, NOTHING, 0.0]);
    let shown = market.and_then(|m| content(out, m, view));
    if let Some(s) = shown.filter(|s| s.updated_ns > 0) {
        let quality = match (live && s.complete, s.estimated) {
            (false, _) => Quality::Interrupted,
            (true, true) => Quality::Estimated,
            (true, false) => Quality::Live,
        };
        out[start + 1] = if replayed && quality == Quality::Live {
            REPLAYED
        } else {
            code(quality)
        };
        out[start + 2] = ms(s.updated_ns);
    }
    out[start] = (out.len() - start) as f64;
}

fn content(out: &mut Vec<f64>, m: &Market, view: &View) -> Option<Shown> {
    let exact = |complete, updated_ns| {
        Some(Shown {
            complete,
            updated_ns,
            estimated: false,
        })
    };
    match view {
        View::Graph {
            interval,
            epoch,
            from,
            anchor,
            ..
        } => {
            let s = series(m, interval)?;
            graph(out, m, s, *epoch, *from, *anchor);
            exact(s.is_complete(), updated(s))
        }
        View::Cvd {
            interval,
            epoch,
            from,
            anchor,
            ..
        } => {
            let s = series(m, interval)?;
            cvd(out, m, s, *epoch, *from, *anchor);
            exact(s.is_complete(), updated(s))
        }
        View::Flow { .. } => {
            footprint(out, m, view)?;
            exact(true, m.trade_ts_ns)
        }
        View::Marks { interval, area, .. } => {
            marks::encode(out, m, Interval::from_code(interval)?, *area);
            exact(true, m.trade_ts_ns)
        }
        View::Hidden { after, .. } => {
            hidden(out, m, *after)?;
            Some(Shown {
                complete: m.book.is_some(),
                updated_ns: m.book_ts_ns,
                estimated: true,
            })
        }
        View::Dots { to, dots: d, .. } => {
            dots(out, m, d, ns(*to));
            exact(true, m.trade_ts_ns)
        }
        View::Profile {
            span,
            rows,
            area,
            range,
            ..
        } => {
            let estimated = volume_profile(out, m, *span, *range, *rows, *area)?;
            Some(Shown {
                complete: true,
                updated_ns: m.trade_ts_ns,
                estimated,
            })
        }
        View::Heat { .. } => {
            heat(out, m, view)?;
            exact(m.book.is_some(), m.book_ts_ns)
        }
        View::Tape { after, .. } => {
            tape(out, m, *after);
            exact(!m.tape.is_empty(), m.trade_ts_ns)
        }
        View::Dom {
            rows, group, top, ..
        } => {
            dom(out, m, *rows, *group, *top);
            exact(m.book.is_some(), m.book_ts_ns)
        }
    }
}

fn series<'a>(m: &'a Market, interval: &str) -> Option<&'a Series> {
    let s = m.series(Interval::from_code(interval)?)?;
    (!s.bars().is_empty()).then_some(s)
}
fn updated(s: &Series) -> i64 {
    s.bars().back().map_or(0, |b| b.meta.ts_received_ns)
}
pub fn number(v: Option<f64>) -> f64 {
    v.unwrap_or(f64::NAN)
}

/// En-tête `[époque, tout]` ; renvoie le rang de la première barre à envoyer.
/// L'époque change dès qu'une barre ancienne, ou ce qui l'accompagne, change.
fn new_bars(out: &mut Vec<f64>, m: &Market, s: &Series, epoch: f64, from: f64) -> usize {
    let hours = m.series(Interval::H1).map_or(0, Series::epoch);
    let current = (s.epoch() + hours + m.flow.epoch()) as f64;
    let all = epoch != current;
    out.extend([current, f64::from(u8::from(all))]);
    if all {
        0
    } else {
        s.bars().partition_point(|b| ms(b.start_ns) < from)
    }
}

/// Sommes ancrées de chaque barre ; vide si aucune ancre n'est demandée.
fn sums(m: &Market, s: &Series, code: f64) -> Vec<Option<flow::Sums>> {
    match m.series(Interval::H1) {
        Some(hours) if code > 0.0 => anchor::since(s, hours, anchor_of(code)),
        _ => Vec::new(),
    }
}

/// `[époque, tout, barre…]`, une barre étant `[début, o, h, l, c, achats, ventes,
/// transactions, VWAP, écart type]`. L'écart type n'existe que pour l'ancre « jour », si toutes les
/// transactions du jour sont connues. Deux s'ajoute à « tout » quand un VWAP est estimé. Sans
/// partage entre achats et ventes, le volume entier est dans « achats » et « ventes » est inconnu.
fn graph(out: &mut Vec<f64>, m: &Market, s: &Series, epoch: f64, from: f64, code: f64) {
    let first = new_bars(out, m, s, epoch, from);
    let sums = sums(m, s, code);
    if sums.iter().flatten().any(|s| !s.valued)
        && let Some(all) = out.last_mut()
    {
        *all += 2.0;
    }
    let spreads = if code == 1.0 {
        deviations(m, s, first)
    } else {
        Vec::new()
    };
    for (i, b) in s.bars().iter().enumerate().skip(first) {
        let vwap = sums.get(i).copied().flatten().and_then(|t| t.vwap());
        let spread = spreads.get(i - first).copied().flatten();
        out.extend([
            ms(b.start_ns),
            b.open.0 as f64,
            b.high.0 as f64,
            b.low.0 as f64,
            b.close.0 as f64,
            // Sans partage entre achats et ventes, le volume entier, puis « inconnu ».
            if b.split { b.buy.0 } else { b.volume() } as f64,
            number(b.split.then_some(b.sell.0 as f64)),
            number(b.split.then_some(b.trades as f64)),
            number(vwap),
            number(spread),
        ]);
    }
}

/// Écart type des prix du jour à la clôture de chaque barre, à partir de `first`.
fn deviations(m: &Market, s: &Series, first: usize) -> Vec<Option<f64>> {
    let length = s.interval().nanos();
    let mut minutes = m.flow.minutes().peekable();
    let mut total = flow::Sums::default();
    let mut day = i64::MIN;
    s.bars()
        .range(first..)
        .map(|b| {
            let end = b.start_ns + length;
            let wanted = Interval::D1.start_of(b.start_ns);
            while let Some((start, sums)) = minutes.next_if(|(start, _)| *start < end) {
                if Interval::D1.start_of(start) != day {
                    day = Interval::D1.start_of(start);
                    total = flow::Sums::default();
                }
                total += sums;
            }
            (day == wanted && m.flow.covers(day, end))
                .then(|| total.deviation())
                .flatten()
        })
        .collect()
}

/// `[époque, tout, barre…]`, une barre étant `[début, o, h, l, c, delta, CVD à la
/// clôture, plus bas et plus haut du delta dans la barre, delta par taille × 4]`.
fn cvd(out: &mut Vec<f64>, m: &Market, s: &Series, epoch: f64, from: f64, code: f64) {
    let first = new_bars(out, m, s, epoch, from);
    let sums = sums(m, s, code);
    let Some(start) = s.bars().get(first).map(|b| b.start_ns) else {
        return;
    };
    let mut paths = m.flow.paths(s.interval(), start).into_iter().peekable();
    for (i, b) in s.bars().iter().enumerate().skip(first) {
        let total = sums.get(i).copied().flatten();
        let total = total.and_then(|t| t.delta()).map(|d| d as f64);
        while paths.next_if(|p| p.start_ns < b.start_ns).is_some() {}
        let path = paths.next_if(|p| p.start_ns == b.start_ns && p.complete);
        out.extend([
            ms(b.start_ns),
            b.open.0 as f64,
            b.high.0 as f64,
            b.low.0 as f64,
            b.close.0 as f64,
            number(b.split.then(|| b.delta() as f64)),
            number(total),
            number(path.map(|p| p.delta_low as f64)),
            number(path.map(|p| p.delta_high as f64)),
        ]);
        let sizes = path.map_or([f64::NAN; 4], |p| p.sizes.map(|s| s as f64));
        out.extend(sizes);
    }
}

/// `[époque, tout, nombre, ordre…]`, un ordre étant `[premier numéro, heure,
/// premier prix, dernier prix, quantité, achat, dernier numéro]`.
fn orders(out: &mut Vec<f64>, m: &Market, known: Known) {
    let epoch = m.flow.epoch() as f64;
    let all = known.epoch != epoch;
    let unit = m.instrument.price.to_f64(1) * m.instrument.qty.to_f64(1);
    let new: Vec<_> = m
        .flow
        .orders()
        .rev()
        // Le dernier ordre connu est renvoyé : il a pu grandir.
        .take_while(|o| all || o.first as f64 >= known.after)
        .filter(|o| o.notional as f64 * unit >= known.minimum)
        .take(MAX_ORDERS)
        .collect();
    out.extend([epoch, f64::from(u8::from(all)), new.len() as f64]);
    for o in new.into_iter().rev() {
        out.extend([
            o.first as f64,
            ms(o.ts_ns),
            o.from.0 as f64,
            o.to.0 as f64,
            o.qty.0 as f64,
            f64::from(u8::from(o.aggressor == Aggressor::Buy)),
            o.last as f64,
        ]);
    }
}

/// `[révision, début des transactions connues, nombre de barres, barre…, ordres]`.
///
/// Une barre : `[début, nombre de cellules, marques, o, h, l, c, delta min, delta
/// max, CVD du jour, première et dernière heures, rangs du POC, du bas et du haut
/// de la value area, prix de la première cellule, cellule…]`. Marques : 1 complète,
/// 2 enchère non terminée en haut, 4 en bas. Une cellule : `[achats, ventes,
/// transactions, déséquilibres]`.
fn footprint(out: &mut Vec<f64>, m: &Market, view: &View) -> Option<()> {
    let View::Flow {
        interval,
        from,
        to,
        revision,
        group,
        ratio,
        minimum,
        stack,
        area,
        orders: known,
        ..
    } = view
    else {
        return None;
    };
    let interval = Interval::from_code(interval)?;
    let since = m.flow.since_ns()?;
    let bars = m.flow.footprints(
        interval,
        ns(*from)..ns(*to),
        (*revision).max(0.0) as u64,
        *group,
    );
    out.extend([m.flow.revision() as f64, ms(since), bars.len() as f64]);
    let series = m.series(interval);
    let sums = series.map_or_else(Vec::new, |s| sums(m, s, 1.0));
    let unit = m.instrument.price.to_f64(1) * m.instrument.qty.to_f64(1);
    for b in &bars {
        let cvd = series.and_then(|s| {
            let at = s.bars().binary_search_by_key(&b.start_ns, |x| x.start_ns);
            sums.get(at.ok()?).copied().flatten()
        });
        let filled = b.cells.iter().filter(|c| c.volume() > 0).count().max(1) as i64;
        let least = if *minimum < 0.0 {
            // Seuil adapté : la moyenne des cellules échangées de la barre.
            (b.buy() + b.sell()) / filled
        } else {
            (minimum / unit / b.close.max(1) as f64) as i64
        };
        let rule = Imbalance {
            ratio: *ratio,
            minimum: least,
            stack: *stack,
        };
        let marks = profile::imbalances(&b.cells, rule);
        let a = profile::area(&b.cells, *area)?;
        let flags = u8::from(b.complete) | u8::from(b.open_high) << 1 | u8::from(b.open_low) << 2;
        out.extend([
            ms(b.start_ns),
            b.cells.len() as f64,
            f64::from(flags),
            b.open as f64,
            b.high as f64,
            b.low as f64,
            b.close as f64,
            b.delta_low as f64,
            b.delta_high as f64,
            number(cvd.and_then(|t| t.delta()).map(|d| d as f64)),
            ms(b.first_ts),
            ms(b.last_ts),
            a.poc as f64,
            a.low as f64,
            a.high as f64,
            b.cells.first().map_or(0, |c| c.price) as f64,
        ]);
        out.extend(b.cells.iter().zip(marks).flat_map(|(c, mark)| {
            [
                c.buy as f64,
                c.sell as f64,
                c.trades as f64,
                f64::from(mark),
            ]
        }));
    }
    orders(out, m, *known);
    Some(())
}

/// Plus petit pas 1, 2, 2,5 ou 5 × 10ⁿ qui tient `size` ticks en `rows` lignes.
pub fn nice(size: i64, rows: i64) -> i64 {
    let least = (size / rows.max(1) + 1).max(1);
    let power = 10i64.pow(least.ilog10());
    let steps = [1, 2, 5, 10].map(|u| u * power);
    steps.into_iter().find(|s| *s >= least).unwrap_or(least)
}

/// Début, fin, barres d'une estimation et minutes d'une période de TPO.
fn span_of(span: Span, today: i64, next: i64, now: i64) -> Option<(i64, i64, Interval, i64)> {
    Some(match span {
        Span::Hour => (next - HOUR, next, Interval::M1, 5),
        Span::Hours4 => (next - 4 * HOUR, next, Interval::M1, 15),
        Span::Day => (today, today + DAY, Interval::M5, 30),
        Span::Yesterday => (today - DAY, today, Interval::M5, 30),
        Span::Week => (Anchor::Week.reset(now)?, next, Interval::M15, 30),
        Span::Days5 => (today - 4 * DAY, next, Interval::M15, 30),
        Span::Days20 => (today - 19 * DAY, next, Interval::H1, 60),
        Span::Month => (Anchor::Month.reset(now)?, next, Interval::H1, 60),
    })
}

/// `[pas, début, fin, complet, POC, bas et haut de la value area (rangs), haut et
/// bas de la première heure, VWAP, écart type, période TPO en minutes, prix de la
/// première ligne, ligne…]`, une ligne étant `[achats, ventes, transactions, TPO, nœud]`.
///
/// Renvoie vrai si le volume par prix est estimé à partir de barres.
fn volume_profile(
    out: &mut Vec<f64>,
    m: &Market,
    span: Span,
    range: Option<[f64; 2]>,
    rows: i64,
    area: i64,
) -> Option<bool> {
    let now = m.tape.back()?.meta.ts_exchange_ns;
    let today = Interval::D1.start_of(now);
    let next = Interval::M1.start_of(now) + Interval::M1.nanos();
    let (from, to, bars, period) = match range {
        Some([from, to]) => {
            let from = Interval::M1.start_of(ns(from));
            let to = if to > 0.0 {
                Interval::M1.start_of(ns(to))
            } else {
                next
            }
            .min(next);
            // Les barres les plus fines qui remontent assez loin.
            let fine = [Interval::M1, Interval::M5, Interval::M15].into_iter();
            let reach = |i: &Interval| {
                let oldest = m.series(*i).and_then(|s| s.bars().front());
                oldest.is_some_and(|b| b.start_ns <= from)
            };
            let bars = fine.clone().find(reach).unwrap_or(Interval::H1);
            (
                from,
                to,
                bars,
                (bars.nanos() / Interval::M1.nanos()).max(30),
            )
        }
        None => span_of(span, today, next, now)?,
    };
    let (rows, period_ns) = (rows.clamp(10, 1000), period * Interval::M1.nanos());
    let series = m.series(bars)?;
    let inside = series
        .bars()
        .iter()
        .filter(|b| (from..to).contains(&b.start_ns))
        .copied();
    let short = range.is_none() && matches!(span, Span::Hour | Span::Hours4 | Span::Day);
    let exact = m.flow.covers(from, to) || short;
    let height = |low: i64, high: i64| nice(high - low, rows);
    let (cells, group, complete, totals) = if exact {
        let (low, high) = m.flow.extent(from..to)?;
        let group = height(low, high);
        let whole = m.flow.whole(from..to, group)?;
        let totals = flow::Sums {
            volume: i128::from(whole.buy() + whole.sell()),
            notional: whole.notional,
            squares: whole.squares,
            ..flow::Sums::default()
        };
        (whole.cells, group, whole.complete, totals)
    } else {
        let low = inside.clone().map(|b| b.low.0).min()?;
        let high = inside.clone().map(|b| b.high.0).max()?;
        let group = height(low, high);
        let mut totals = flow::Sums::default();
        for b in inside.clone() {
            totals.volume += i128::from(b.volume());
            totals.notional += i128::from(b.notional);
        }
        // Complet si la première barre de la période est bien là.
        let complete = series.bars().front().is_some_and(|b| b.start_ns <= from);
        (
            profile::estimate(inside.clone(), group),
            group,
            complete,
            totals,
        )
    };
    let base = cells.first()?.price;
    let tpo = profile::tpo(inside, period_ns, base, cells.len(), group);
    let nodes = profile::nodes(&cells, (cells.len() / 30).max(2));
    let a = profile::area(&cells, area)?;
    let first_hour = m
        .series(Interval::H1)
        .filter(|_| range.is_none() && matches!(span, Span::Day | Span::Yesterday))
        .and_then(|s| s.bars().iter().find(|b| b.start_ns == from));
    let spread = exact.then(|| totals.deviation()).flatten();
    out.extend([
        group as f64,
        ms(from),
        ms(to.min(now)),
        f64::from(u8::from(complete)),
        a.poc as f64,
        a.low as f64,
        a.high as f64,
        number(first_hour.map(|b| b.high.0 as f64)),
        number(first_hour.map(|b| b.low.0 as f64)),
        number(totals.vwap()),
        number(spread),
        period as f64,
        base as f64,
    ]);
    for ((c, t), n) in cells.iter().zip(tpo).zip(nodes) {
        out.extend([
            c.buy as f64,
            c.sell as f64,
            c.trades as f64,
            f64::from(t),
            f64::from(n),
        ]);
    }
    Some(!exact)
}

/// Deux nombres de 32 bits dans la place d'un nombre de 64 bits.
fn pack(out: &mut Vec<f64>, values: impl Iterator<Item = f32>) {
    let mut values = values.peekable();
    while let Some(low) = values.next() {
        let high = values.next().unwrap_or(f32::NAN);
        let bits = u64::from(low.to_bits()) | u64::from(high.to_bits()) << 32;
        out.push(f64::from_bits(bits));
    }
}

/// `[relecture en cours, dernier rang, périodes suivies, début et fin de chacune…, niveau…]`, un
/// niveau étant `[rang ou 0 s'il tient encore, première et dernière exécutions, prix, acheteurs au repos,
/// affiché au plus, échangé, touches, recharges, taille habituelle, recharges de cette taille,
/// état, score]`. États : 0 tient, 1 épuisé, 2 retiré, 3 plus touché, 4 perdu de vue.
fn hidden(out: &mut Vec<f64>, m: &Market, after: f64) -> Option<()> {
    let h = &m.hidden;
    let spans = Some(h.spans()).filter(|s| !s.is_empty())?;
    out.extend([f64::from(u8::from(m.reading)), h.rank() as f64]);
    out.push(spans.len() as f64);
    out.extend(spans.iter().flat_map(|(from, to)| [ms(*from), ms(*to)]));
    for r in h.list(after as u64) {
        out.extend([
            r.rank as f64,
            ms(r.first_ns),
            ms(r.last_ns),
            r.price as f64,
            f64::from(u8::from(r.buys)),
            r.most as f64,
            r.executed as f64,
            f64::from(r.hits),
            f64::from(r.refills),
            r.usual as f64,
            f64::from(r.alike),
            f64::from(match r.state {
                State::Standing => 0,
                State::Eaten => 1,
                State::Pulled => 2,
                State::Quiet => 3,
                State::Lost => 4u8,
            }),
            r.score(),
        ]);
    }
    Some(())
}

/// `[époque, hauteur d'un groupe, nombre de bulles, bulle…, nombre d'absorptions,
/// absorption…]` à partir du début demandé. Une bulle : `[début, prix, achats,
/// ventes]`. Une absorption : `[heure, prix, quantité, achats agressifs, force]`.
fn dots(out: &mut Vec<f64>, m: &Market, d: &Dots, to: i64) {
    let from = ns(d.from);
    let group = m.flow.dots.group(d.group).unwrap_or(0);
    let bubbles = if d.step > 0 {
        let step = d.step.min(86_400) * FINE;
        m.flow.dots.bubbles(step, group, from..to)
    } else {
        Vec::new()
    };
    // Au-delà, les plus récentes d'abord : le passé se lit en se déplaçant.
    let shown = &bubbles[bubbles.len().saturating_sub(MAX_BUBBLES)..];
    out.extend([m.flow.epoch() as f64, group as f64, shown.len() as f64]);
    for b in shown {
        out.extend([ms(b.start_ns), b.price, b.buy as f64, b.sell as f64]);
    }
    let found = if d.strength > 0.0 {
        m.flow.dots.absorptions(from..to, d.strength)
    } else {
        Vec::new()
    };
    out.push(found.len() as f64);
    for a in &found {
        out.extend([
            ms(a.ts_ns),
            a.price,
            a.qty as f64,
            f64::from(u8::from(a.aggressor == Aggressor::Buy)),
            a.strength,
        ]);
    }
}

/// `[hauteur d'une case, hauteur d'une ligne, prix de la première ligne, lignes,
/// début des colonnes fines, début des colonnes longues, relecture en cours,
/// variations par seconde, meilleur achat, meilleure vente, colonnes, colonne…,
/// carnet du moment, bulles]`, voir [`dots`].
///
/// Une colonne : `[début, meilleur achat, meilleure vente, part connue]`, puis les
/// lignes de bas en haut, deux par nombre ([`pack`]). Quantité inconnue : `NaN`.
fn heat(out: &mut Vec<f64>, m: &Market, view: &View) -> Option<()> {
    let View::Heat {
        step,
        group,
        low,
        rows,
        from,
        to,
        dots: wanted,
        ..
    } = view
    else {
        return None;
    };
    let h = &m.heat;
    let bin = Some(h.bin()).filter(|b| *b > 0)?;
    // Une ligne est faite de cases entières, en nombre pair de lignes.
    let group = (group.clamp(&1, &100_000_000) + bin - 1) / bin * bin;
    let low = (*low as i64).div_euclid(group) * group;
    let rows = (*rows).clamp(2, MAX_HEAT_ROWS) / 2 * 2;
    let step_ns = (*step).clamp(1, 86_400) * FINE;
    let columns = h.columns(step_ns, ns(*from), ns(*to), MAX_COLUMNS);
    let since = |step| number(h.since_ns(step).map(ms));
    let changes = m.changes.count() as f64 / (WINDOW_NS / 1_000_000_000) as f64;
    let best = |l: Option<orvane_core::Level>| number(l.map(|l| l.price.0 as f64));
    out.extend([
        bin as f64,
        group as f64,
        low as f64,
        rows as f64,
        since(FINE),
        since(COARSE),
        f64::from(u8::from(m.reading)),
        changes,
        best(m.book.as_ref().and_then(|b| b.best_bid())),
        best(m.book.as_ref().and_then(|b| b.best_ask())),
        columns.len() as f64,
    ]);
    let lines = |out: &mut Vec<f64>, c: Option<&Column>| {
        let line = |r: usize| c.map_or(f32::NAN, |c| c.sum(bin, low + r as i64 * group, group));
        pack(out, (0..rows).map(line));
    };
    for c in &columns {
        out.extend([
            ms(c.start_ns),
            c.bid.0 as f64,
            c.ask.0 as f64,
            c.covered_ns as f64 / step_ns as f64,
        ]);
        lines(out, Some(c));
    }
    lines(out, h.now().as_ref());
    dots(out, m, wanted, ns(*to));
    Some(())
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

/// `[première ligne, pas, meilleur achat, meilleure vente, dernier prix, début du cumul,
/// cumul complet, ligne…]`, une ligne étant `[achat au carnet, vente au carnet, achats
/// échangés, ventes échangées, ajouts, retraits]`. Le cumul part de minuit UTC, ou de
/// la plus ancienne transaction connue. Ajouts et retraits couvrent les cinq dernières
/// secondes ; un retrait est une annulation ou une exécution.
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
    let day = Interval::D1.start_of(m.tape.back().map_or(0, |t| t.meta.ts_exchange_ns));
    let since = m.flow.since_ns().map_or(0, |s| s.max(day));
    out.extend([
        top as f64,
        group as f64,
        number(bid),
        number(ask),
        number(last),
        ms(since),
        f64::from(u8::from(m.flow.covers(day, day + DAY))),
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
        out.extend([known(no_bid), known(no_ask), 0.0, 0.0, 0.0, 0.0]);
    }
    let mut add = |price: i64, column: usize, qty: i64| {
        if (bottom..=top).contains(&price) {
            out[base + ((top - price) / group) as usize * 6 + column] += qty as f64;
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
    for c in m.flow.traded(day, bottom - group, top + group) {
        // Un achat agressif s'exécute du côté des ventes, et inversement.
        add(ceil(Price(c.price)), 2, c.buy);
        add(floor(Price(c.price)), 3, c.sell);
    }
    let ask = ask.unwrap_or(Price(i64::MAX));
    for (price, added, removed) in m.changes.iter() {
        let row = if price < ask {
            floor(price)
        } else {
            ceil(price)
        };
        add(row, 4, added);
        add(row, 5, removed);
    }
}
