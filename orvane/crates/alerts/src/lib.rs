//! Alertes : leurs conditions, leur déclenchement, leur essai sur le passé.

mod measure;
mod past;

use orvane_core::Interval;
use serde::{Deserialize, Serialize};

pub use measure::{Candle, Measure, read};
pub use past::{Hit, Tested, test};

pub const MOST_CONDITIONS: usize = 6;
const MINUTE_MS: f64 = 60_000.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Compare {
    Above,
    Below,
    /// Franchit la valeur vers le haut, ou vers le bas : vrai à cet instant seulement.
    Up,
    Down,
}
impl Compare {
    const fn is_crossing(self) -> bool {
        matches!(self, Self::Up | Self::Down)
    }
    /// `before` : valeur précédente, sans laquelle un franchissement ne se voit pas.
    fn is_met(self, before: Option<f64>, now: f64, wanted: f64) -> bool {
        match self {
            Self::Above => now > wanted,
            Self::Below => now < wanted,
            Self::Up => before.is_some_and(|b| b < wanted) && now >= wanted,
            Self::Down => before.is_some_and(|b| b > wanted) && now <= wanted,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Condition {
    pub symbol: String,
    pub measure: Measure,
    /// « 1m », « 1h »… ; sans effet sur une mesure qui n'en dépend pas.
    pub interval: String,
    pub compare: Compare,
    pub value: f64,
}
impl Condition {
    pub fn period(&self) -> Interval {
        Interval::from_code(&self.interval).unwrap_or(Interval::H1)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Alert {
    /// 0 : pas encore enregistrée.
    pub id: u32,
    pub name: String,
    pub enabled: bool,
    /// Toutes les conditions à la fois ; sinon, une seule suffit.
    pub all: bool,
    pub conditions: Vec<Condition>,
    /// Minutes de silence après un déclenchement ; `None` : l'alerte s'arrête au premier.
    pub repeat: Option<f64>,
    /// Fin de l'alerte, en ms depuis 1970.
    pub expires: Option<f64>,
    pub sound: bool,
    pub desktop: bool,
}

/// Pourquoi une alerte ne peut pas être enregistrée. Le code est traduit par l'interface.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Refusal {
    #[error("ALERT_NAME")]
    Name,
    #[error("ALERT_CONDITIONS")]
    Conditions,
    #[error("ALERT_VALUE")]
    Value,
    #[error("ALERT_INTERVAL")]
    Interval,
    #[error("ALERT_DELAY")]
    Delay,
}

impl Alert {
    pub fn check(&self) -> Result<(), Refusal> {
        let length = self.name.trim().chars().count();
        if !(1..=80).contains(&length) {
            return Err(Refusal::Name);
        }
        if !(1..=MOST_CONDITIONS).contains(&self.conditions.len()) {
            return Err(Refusal::Conditions);
        }
        for c in &self.conditions {
            if !c.value.is_finite() || c.symbol.chars().count() > 40 {
                return Err(Refusal::Value);
            }
            if c.measure.has_interval() && Interval::from_code(&c.interval).is_none() {
                return Err(Refusal::Interval);
            }
        }
        if self.repeat.is_some_and(|m| !(1.0..=10_080.0).contains(&m)) {
            return Err(Refusal::Delay);
        }
        Ok(())
    }
}

/// Passage de « non remplie » à « remplie », et silence après un déclenchement.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Edge {
    pub is_met: bool,
    pub fired_ms: Option<f64>,
}
impl Edge {
    /// Conditions remplies une à une ; vrai si l'alerte se déclenche.
    fn step(&mut self, alert: &Alert, met: &[bool], now_ms: f64) -> bool {
        let is_met = if alert.all {
            met.iter().all(|m| *m)
        } else {
            met.iter().any(|m| *m)
        };
        let quiet = match (self.fired_ms, alert.repeat) {
            (Some(at), Some(minutes)) => now_ms - at < minutes * MINUTE_MS,
            (Some(_), None) => true,
            (None, _) => false,
        };
        let fires = is_met && !self.is_met && !quiet;
        // Un franchissement ne dure pas : le suivant compte aussi.
        let lasting = |(c, m): (&Condition, &bool)| *m && !c.compare.is_crossing();
        let mut both = alert.conditions.iter().zip(met);
        self.is_met = is_met
            && if alert.all {
                both.all(lasting)
            } else {
                both.any(lasting)
            };
        if fires {
            self.fired_ms = Some(now_ms);
        }
        fires
    }
}

/// Ce que l'on retient d'une alerte entre deux lectures.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Progress {
    pub edge: Edge,
    /// Dernière valeur connue de chaque condition. Elle survit à une coupure : un
    /// franchissement fait pendant ce temps se voit au retour.
    pub values: Vec<Option<f64>>,
    pub met: Vec<bool>,
}
impl Progress {
    pub fn new(edge: Edge) -> Self {
        Self {
            edge,
            ..Self::default()
        }
    }
    /// Valeurs lues maintenant, une par condition ; vrai si l'alerte se déclenche.
    pub fn step(&mut self, alert: &Alert, values: &[Option<f64>], now_ms: f64) -> bool {
        self.values.resize(alert.conditions.len(), None);
        let conditions = alert.conditions.iter().zip(values);
        self.met = conditions
            .zip(&mut self.values)
            .map(|((c, now), before)| {
                let Some(now) = now.filter(|v| v.is_finite()) else {
                    return false;
                };
                c.compare.is_met(before.replace(now), now, c.value)
            })
            .collect();
        self.edge.step(alert, &self.met, now_ms)
    }
}

#[cfg(test)]
pub(crate) mod testing {
    use super::*;

    pub fn condition(measure: Measure, compare: Compare, value: f64) -> Condition {
        Condition {
            symbol: "BTCUSDT".into(),
            measure,
            interval: "1h".into(),
            compare,
            value,
        }
    }
    pub fn alert(conditions: Vec<Condition>, repeat: Option<f64>) -> Alert {
        Alert {
            id: 1,
            name: "essai".into(),
            enabled: true,
            all: true,
            conditions,
            repeat,
            expires: None,
            sound: false,
            desktop: false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::testing::{alert, condition};
    use super::*;

    /// Cours successifs, une lecture par minute ; rangs des déclenchements.
    fn fired(a: &Alert, prices: &[Option<f64>]) -> Vec<usize> {
        let mut p = Progress::default();
        let steps = prices.iter().enumerate();
        steps
            .filter(|(i, v)| p.step(a, &vec![**v; a.conditions.len()], *i as f64 * MINUTE_MS))
            .map(|(i, _)| i)
            .collect()
    }
    fn some(prices: &[f64]) -> Vec<Option<f64>> {
        prices.iter().copied().map(Some).collect()
    }

    #[test]
    fn an_alert_fires_when_it_becomes_true() {
        let above = |repeat| {
            alert(
                vec![condition(Measure::Price, Compare::Above, 100.0)],
                repeat,
            )
        };
        let prices = some(&[99.0, 101.0, 102.0, 99.0, 101.0, 99.0, 99.0, 101.0]);
        assert_eq!(fired(&above(None), &prices), [1], "une seule fois");
        // Trois minutes après le premier : trop tôt pour cinq minutes de silence.
        assert_eq!(fired(&above(Some(5.0)), &prices), [1, 7]);
        assert_eq!(fired(&above(Some(1.0)), &prices), [1, 4, 7]);
        // Déjà vraie à l'enregistrement : elle se déclenche tout de suite.
        assert_eq!(fired(&above(None), &some(&[101.0])), [0]);
        assert_eq!(fired(&above(None), &some(&[100.0])), [] as [usize; 0]);
    }

    #[test]
    fn a_crossing_needs_both_sides() {
        let up = alert(
            vec![condition(Measure::Price, Compare::Up, 100.0)],
            Some(1.0),
        );
        assert_eq!(fired(&up, &some(&[101.0, 102.0])), [] as [usize; 0]);
        assert_eq!(
            fired(&up, &some(&[99.0, 100.0, 99.0, 103.0, 104.0])),
            [1, 3]
        );
        let down = alert(vec![condition(Measure::Price, Compare::Down, 100.0)], None);
        assert_eq!(fired(&down, &some(&[99.0, 101.0, 100.0])), [2]);
        // Coupure entre les deux côtés : le franchissement se voit au retour.
        assert_eq!(fired(&up, &[Some(99.0), None, None, Some(105.0)]), [3]);
    }

    #[test]
    fn all_or_any() {
        let mut a = alert(
            vec![
                condition(Measure::Price, Compare::Above, 100.0),
                condition(Measure::Rsi, Compare::Below, 30.0),
            ],
            Some(1.0),
        );
        let step = |a: &Alert, values: &[(Option<f64>, Option<f64>)]| {
            let mut p = Progress::default();
            let at = |i: usize| i as f64 * 2.0 * MINUTE_MS;
            let all = values.iter().enumerate();
            all.map(|(i, (x, y))| p.step(a, &[*x, *y], at(i)))
                .collect::<Vec<_>>()
        };
        let values = [
            (Some(101.0), Some(50.0)),
            (Some(101.0), None),
            (Some(101.0), Some(20.0)),
            (Some(90.0), Some(20.0)),
        ];
        assert_eq!(step(&a, &values), [false, false, true, false]);
        a.all = false;
        // Une seule suffit, et elle reste remplie jusqu'au bout.
        assert_eq!(step(&a, &values), [true, false, false, false]);
    }

    #[test]
    fn an_incomplete_alert_is_refused() {
        let good = alert(vec![condition(Measure::Price, Compare::Above, 1.0)], None);
        assert_eq!(good.check(), Ok(()));
        let with = |change: fn(&mut Alert)| {
            let mut a = good.clone();
            change(&mut a);
            a.check()
        };
        assert_eq!(with(|a| a.name = "  ".into()), Err(Refusal::Name));
        assert_eq!(with(|a| a.conditions.clear()), Err(Refusal::Conditions));
        assert_eq!(
            with(|a| a.conditions[0].value = f64::NAN),
            Err(Refusal::Value)
        );
        assert_eq!(with(|a| a.repeat = Some(0.0)), Err(Refusal::Delay));
        // La période d'un cours est sans effet ; celle d'un RSI doit exister.
        assert_eq!(with(|a| a.conditions[0].interval = "7m".into()), Ok(()));
        assert_eq!(
            with(|a| {
                a.conditions[0].interval = "7m".into();
                a.conditions[0].measure = Measure::Rsi;
            }),
            Err(Refusal::Interval)
        );
    }
}
