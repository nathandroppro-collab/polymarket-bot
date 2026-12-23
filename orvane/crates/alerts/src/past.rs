//! Essai d'une alerte sur les barres passées, avant de l'activer.

use orvane_core::Interval;
use serde::Serialize;

use crate::{Alert, Candle, Compare, Condition, Edge, Measure, read};

/// Barres qu'une mesure peut demander derrière elle : assez pour un RSI stable et un jour.
const BEHIND: usize = 300;
/// Heures après lesquelles le cours est relevé.
const AFTER_HOURS: [f64; 3] = [1.0, 4.0, 24.0];
const HOUR_MS: f64 = 3_600_000.0;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Hit {
    pub ms: f64,
    /// Cours du premier marché de l'alerte.
    pub price: f64,
    /// Sa variation une heure, quatre heures et un jour plus tard, en %.
    pub after: [Option<f64>; 3],
}
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tested {
    /// Période des barres parcourues, et premier et dernier instants essayés.
    pub interval: &'static str,
    pub from_ms: f64,
    pub to_ms: f64,
    /// Fin et clôture de chaque barre du premier marché.
    pub closes: Vec<(f64, f64)>,
    pub hits: Vec<Hit>,
    /// Rangs des conditions sans passé : l'essai ne dit rien d'elles.
    pub blind: Vec<usize>,
}

/// Une condition, ses barres, et celles déjà closes à l'instant essayé.
struct Track<'a> {
    condition: &'a Condition,
    length_ms: f64,
    bars: Vec<Candle>,
    closed: usize,
}
impl Track<'_> {
    fn is_met(&mut self, now_ms: f64) -> bool {
        while self
            .bars
            .get(self.closed)
            .is_some_and(|b| b.start_ms + self.length_ms <= now_ms)
        {
            self.closed += 1;
        }
        let known = &self.bars[self.closed.saturating_sub(BEHIND)..self.closed];
        let (Some((last, before)), c) = (known.split_last(), self.condition) else {
            return false;
        };
        // Un cours touché pendant la barre compte, comme en direct.
        let (now, previous) = if c.measure == Measure::Price {
            let touched = match c.compare {
                Compare::Above | Compare::Up => last.high,
                Compare::Below | Compare::Down => last.low,
            };
            (Some(touched), before.last().map(|b| b.close))
        } else {
            (read(c.measure, known), read(c.measure, before))
        };
        now.is_some_and(|v| c.compare.is_met(previous, v, c.value))
    }
}

/// `bars` donne les barres closes d'un marché, de la plus ancienne à la plus récente.
pub fn test(alert: &Alert, mut bars: impl FnMut(&str, Interval) -> Vec<Candle>) -> Tested {
    let conditions = || alert.conditions.iter().filter(|c| c.measure.has_past());
    let blind: Vec<usize> = alert
        .conditions
        .iter()
        .enumerate()
        .filter(|(_, c)| !c.measure.has_past())
        .map(|(i, _)| i)
        .collect();
    // Sans période demandée, une heure : cinquante jours de passé.
    let step = conditions()
        .filter(|c| c.measure.has_interval())
        .map(Condition::period)
        .min_by_key(|i| i.nanos())
        .unwrap_or(Interval::H1);
    let ms = |i: Interval| i.nanos() as f64 / 1e6;
    let mut out = Tested {
        interval: step.code(),
        from_ms: 0.0,
        to_ms: 0.0,
        closes: Vec::new(),
        hits: Vec::new(),
        blind,
    };
    let Some(first) = conditions().next() else {
        return out;
    };
    let clock = bars(&first.symbol, step);
    let ends = |b: &Candle| b.start_ms + ms(step);
    out.from_ms = clock.first().map_or(0.0, ends);
    out.to_ms = clock.last().map_or(0.0, ends);
    out.closes = clock.iter().map(|b| (ends(b), b.close)).collect();
    // « Toutes à la fois » ne se juge pas quand l'une est aveugle.
    if alert.all && !out.blind.is_empty() {
        return out;
    }
    let mut tracks: Vec<Track> = conditions()
        .map(|c| {
            let period = match c.measure {
                m if m.has_interval() => c.period(),
                // Une journée entière tient dans les barres gardées à partir de cinq minutes.
                Measure::Day | Measure::Vwap if step == Interval::M1 => Interval::M5,
                _ => step,
            };
            Track {
                condition: c,
                length_ms: ms(period),
                bars: bars(&c.symbol, period),
                closed: 0,
            }
        })
        .collect();
    let judged = Alert {
        conditions: conditions().cloned().collect(),
        // Chaque déclenchement compte, même si l'alerte doit s'arrêter au premier.
        repeat: alert.repeat.or(Some(0.0)),
        ..alert.clone()
    };
    let mut edge = Edge::default();
    for (i, b) in clock.iter().enumerate() {
        let now_ms = ends(b);
        let met: Vec<bool> = tracks.iter_mut().map(|t| t.is_met(now_ms)).collect();
        if !edge.step(&judged, &met, now_ms) {
            continue;
        }
        let after = AFTER_HOURS.map(|hours| {
            let wanted = now_ms + hours * HOUR_MS;
            let later = clock[i..].iter().find(|b| ends(b) >= wanted)?;
            Some((later.close / b.close - 1.0) * 100.0)
        });
        out.hits.push(Hit {
            ms: now_ms,
            price: b.close,
            after,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::measure::testing::{HOUR, hourly};
    use crate::testing::{alert, condition};

    #[test]
    fn a_price_touched_within_a_bar_counts() {
        let bars = hourly(&[90.0, 95.0, 105.0, 98.0, 99.0, 104.0, 110.0]);
        let a = alert(vec![condition(Measure::Price, Compare::Up, 100.0)], None);
        let t = test(&a, |_, _| bars.clone());
        let first = bars[0].start_ms;
        assert_eq!((t.interval, t.blind.len()), ("1h", 0));
        assert_eq!((t.from_ms, t.to_ms), (first + HOUR, first + 7.0 * HOUR));
        assert_eq!((t.closes.len(), t.closes[2]), (7, (t.hits[0].ms, 105.0)));
        // Franchi pendant la troisième heure, puis pendant la sixième.
        let at: Vec<_> = t.hits.iter().map(|h| (h.ms - first) / HOUR).collect();
        assert_eq!(at, [3.0, 6.0]);
        let after = t.hits[0].after;
        assert!((after[0].unwrap() - (98.0 / 105.0 - 1.0) * 100.0).abs() < 1e-9);
        assert!((after[1].unwrap() - (110.0 / 105.0 - 1.0) * 100.0).abs() < 1e-9);
        assert_eq!(after[2], None, "le jour suivant n'est pas connu");
    }

    #[test]
    fn a_lasting_condition_fires_once_per_episode() {
        let bars = hourly(&[90.0, 101.0, 102.0, 103.0, 95.0, 104.0]);
        let a = alert(vec![condition(Measure::Price, Compare::Above, 100.0)], None);
        let t = test(&a, |_, _| bars.clone());
        // La cinquième barre part de 103 : son plus haut est encore au-dessus.
        assert_eq!(t.hits.len(), 1);
        let bar = alert(vec![condition(Measure::Bar, Compare::Below, -5.0)], None);
        assert_eq!(test(&bar, |_, _| bars.clone()).hits.len(), 1);
    }

    #[test]
    fn a_condition_without_a_past_is_said() {
        let bars = hourly(&[90.0, 101.0]);
        let mut a = alert(
            vec![
                condition(Measure::Spread, Compare::Above, 2.0),
                condition(Measure::Price, Compare::Above, 100.0),
            ],
            None,
        );
        let t = test(&a, |_, _| bars.clone());
        assert_eq!((t.hits.len(), t.blind.as_slice()), (0, &[0][..]));
        a.all = false;
        assert_eq!(test(&a, |_, _| bars.clone()).hits.len(), 1);
        a.conditions.pop();
        assert_eq!(test(&a, |_, _| bars.clone()).to_ms, 0.0);
    }

    #[test]
    fn a_day_is_known_even_on_one_minute_bars() {
        // Deux jours de barres, un cours qui double le second jour.
        let every = |i: Interval| -> Vec<Candle> {
            let ms = i.nanos() as f64 / 1e6;
            let count = (48.0 * HOUR / ms) as usize;
            let one = hourly(&[100.0])[0];
            let price = |k: usize| if k < count / 2 { 100.0 } else { 200.0 };
            let at = |k: usize| Candle {
                start_ms: one.start_ms + k as f64 * ms,
                open: price(k),
                high: price(k),
                low: price(k),
                close: price(k),
                ..one
            };
            (0..count).map(at).collect()
        };
        let mut minute = condition(Measure::Delta, Compare::Above, 0.0);
        minute.interval = "1m".into();
        let a = alert(
            vec![minute, condition(Measure::Day, Compare::Above, 50.0)],
            None,
        );
        let t = test(&a, |_, i| every(i));
        assert_eq!((t.interval, t.hits.len()), ("1m", 1));
    }

    #[test]
    fn a_longer_period_is_read_once_closed() {
        // Barres de quatre heures faites des mêmes cours : 100, puis 120 à la huitième heure.
        let hours = hourly(&[
            100.0, 100.0, 100.0, 100.0, 100.0, 100.0, 100.0, 120.0, 120.0,
        ]);
        let four = |i: usize| Candle {
            start_ms: hours[i].start_ms,
            open: hours[i].open,
            close: hours[i + 3].close,
            high: 120.0,
            ..hours[i]
        };
        let long = vec![four(0), four(4)];
        let mut wide = condition(Measure::Bar, Compare::Above, 10.0);
        wide.interval = "4h".into();
        let a = alert(
            vec![wide, condition(Measure::Bar, Compare::Above, -1.0)],
            None,
        );
        let t = test(&a, |_, i| {
            if i == Interval::H4 {
                long.clone()
            } else {
                hours.clone()
            }
        });
        assert_eq!(t.interval, "1h");
        assert_eq!(t.hits.len(), 1);
        assert_eq!((t.hits[0].ms - hours[0].start_ms) / HOUR, 8.0);
    }
}
