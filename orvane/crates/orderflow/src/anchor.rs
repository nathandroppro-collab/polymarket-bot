//! Sommes depuis une ancre : VWAP et CVD à la clôture de chaque barre.

use orvane_core::{Bar, Interval};

use crate::Series;
use crate::flow::Sums;

const DAY: i64 = Interval::D1.nanos();

/// Instant où les sommes repartent de zéro. Jours, semaines et mois sont ceux
/// d'UTC ; la semaine commence le lundi.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Anchor {
    Day,
    Week,
    Month,
    At(i64),
}

impl Anchor {
    /// Début de la période en cours à cet instant ; `None` avant une ancre fixe.
    pub fn reset(self, ts_ns: i64) -> Option<i64> {
        let day = ts_ns.div_euclid(DAY);
        Some(match self {
            Self::Day => day * DAY,
            // Le 1er janvier 1970 était un jeudi.
            Self::Week => (day - (day + 3).rem_euclid(7)) * DAY,
            Self::Month => (day - day_of_month(day)) * DAY,
            Self::At(at) => return (ts_ns >= at).then_some(at),
        })
    }
}

/// Rang du jour dans son mois, à partir de zéro, pour un jour compté depuis 1970.
/// Algorithme `civil_from_days` de Howard Hinnant (calendrier grégorien).
fn day_of_month(day: i64) -> i64 {
    let z = day + 719_468;
    let of_era = z.rem_euclid(146_097);
    let year = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year + year / 4 - year / 100);
    let month = (5 * of_year + 2) / 153;
    of_year - (153 * month + 2) / 5
}

fn sums(b: &Bar) -> Sums {
    Sums {
        volume: i128::from(b.volume()),
        notional: i128::from(b.notional),
        squares: 0,
        delta: b.delta(),
        split: b.split,
        valued: b.valued,
    }
}

/// Sommes à la clôture de chaque barre depuis sa dernière remise à zéro.
///
/// `None` tant que le début de la période n'est pas connu. Quand les barres
/// commencent en cours de période, les heures entières qui précèdent servent
/// d'amorce : le résultat reste exact.
pub fn since(series: &Series, hours: &Series, anchor: Anchor) -> Vec<Option<Sums>> {
    let hour = Interval::H1.nanos();
    let mut total: Option<(i64, Sums)> = None;
    let mut before: Option<i64> = None;
    series
        .bars()
        .iter()
        .map(|b| {
            let previous = before.replace(b.start_ns);
            let reset = anchor.reset(b.start_ns)?;
            if total.is_none_or(|(at, _)| at != reset) {
                // Une barre qui enjambe le début ne compte que si elle le contient à son bord.
                let starts = b.start_ns == reset || previous.is_some_and(|p| p < reset);
                let seed = if starts {
                    Some(Sums::default())
                } else if b.start_ns.rem_euclid(hour) == 0 {
                    seed(hours, reset, b.start_ns)
                } else {
                    None
                };
                total = seed.map(|s| (reset, s));
            }
            let (_, t) = total.as_mut()?;
            *t += sums(b);
            Some(*t)
        })
        .collect()
}

/// Total des heures de `[from, to)`, si elles sont toutes connues.
fn seed(hours: &Series, from: i64, to: i64) -> Option<Sums> {
    let bars = hours.bars();
    let aligned = from.rem_euclid(Interval::H1.nanos()) == 0;
    if !aligned || bars.front()?.start_ns > from {
        return None;
    }
    let mut total = Sums::default();
    let first = bars.partition_point(|b| b.start_ns < from);
    for b in bars.range(first..).take_while(|b| b.start_ns < to) {
        total += sums(b);
    }
    Some(total)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{MINUTE, bar};

    const HOUR: i64 = 60 * MINUTE;

    fn series(interval: Interval, bars: &[(i64, i64, i64, i64)]) -> Series {
        let mut s = Series::new(interval);
        let list: Vec<Bar> = bars
            .iter()
            .map(|&(start, buy, sell, notional)| Bar {
                notional,
                interval,
                ..bar(1, start, [1; 4], buy, sell, 1)
            })
            .collect();
        s.on_history(&list);
        s
    }
    fn read(v: Vec<Option<Sums>>) -> Vec<Option<(f64, i64)>> {
        let one = |s: Option<Sums>| s.map(|s| (s.vwap().unwrap(), s.delta));
        v.into_iter().map(one).collect()
    }

    #[test]
    fn vwap_and_cvd_restart_each_day() {
        let m = series(
            Interval::M1,
            &[
                (DAY - MINUTE, 9, 0, 900), // début du jour inconnu
                (DAY, 3, 1, 400),          // 400 / 4 = 100 ; delta 2
                (DAY + MINUTE, 0, 4, 416), // 816 / 8 = 102 ; delta -2
                (2 * DAY, 1, 0, 90),       // nouveau jour
            ],
        );
        let got = read(since(&m, &Series::new(Interval::H1), Anchor::Day));
        let want = [None, Some((100.0, 2)), Some((102.0, -2)), Some((90.0, 1))];
        assert_eq!(got, want);
    }

    #[test]
    fn whole_hours_complete_a_period_that_started_earlier() {
        let hours = series(
            Interval::H1,
            &[
                (DAY, 2, 0, 200),
                (DAY + HOUR, 1, 1, 220),
                (DAY + 2 * HOUR, 5, 5, 999),
            ],
        );
        let m = series(
            Interval::M1,
            &[
                (DAY + 2 * HOUR - MINUTE, 1, 0, 100),
                (DAY + 2 * HOUR, 4, 0, 480), // (200 + 220 + 480) / 8 ; delta 2 + 0 + 4
            ],
        );
        let got = read(since(&m, &hours, Anchor::Day));
        assert_eq!(got, [None, Some((112.5, 6))]);
        // Sans l'heure de minuit, rien n'est affiché plutôt qu'une valeur fausse.
        let short = series(Interval::H1, &[(DAY + HOUR, 1, 1, 220)]);
        assert_eq!(read(since(&m, &short, Anchor::Day)), [None, None]);
    }

    #[test]
    fn a_fixed_anchor_between_two_bars_starts_on_the_next() {
        let m = series(Interval::M5, &[(0, 1, 0, 10), (5 * MINUTE, 1, 0, 20)]);
        let got = read(since(&m, &Series::new(Interval::H1), Anchor::At(MINUTE)));
        assert_eq!(got, [None, Some((20.0, 1))]);
    }

    #[test]
    fn a_fixed_anchor_starts_on_its_bar() {
        let m = series(
            Interval::M1,
            &[(0, 1, 0, 10), (MINUTE, 1, 0, 20), (2 * MINUTE, 1, 0, 30)],
        );
        let got = read(since(&m, &Series::new(Interval::H1), Anchor::At(MINUTE)));
        assert_eq!(got, [None, Some((20.0, 1)), Some((25.0, 2))]);
    }

    #[test]
    fn weeks_and_months_follow_the_calendar() {
        // 22 décembre 2026, un mardi : jour 20 809 depuis 1970.
        let now = 20_809 * DAY + 5;
        assert_eq!(Anchor::Week.reset(now), Some(20_808 * DAY));
        assert_eq!(Anchor::Month.reset(now), Some((20_809 - 21) * DAY));
        // 29 février 2024 : jour 19 782.
        assert_eq!(Anchor::Month.reset(19_782 * DAY), Some((19_782 - 28) * DAY));
        assert_eq!(Anchor::Month.reset(19_783 * DAY), Some(19_783 * DAY));
    }
}
