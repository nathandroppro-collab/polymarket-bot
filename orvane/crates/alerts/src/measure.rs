//! Mesures que lit une condition. Les mêmes fonctions servent en direct et sur le passé.

use serde::{Deserialize, Serialize};

const DAY_MS: f64 = 86_400_000.0;
/// Barres d'avant auxquelles un volume ou un cours se compare.
const USUAL: usize = 20;
const RSI: usize = 14;

/// Une barre, en monnaie et en quantités lisibles.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Candle {
    pub start_ms: f64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
    /// Σ prix × quantité.
    pub notional: f64,
    /// Achats moins ventes agressifs ; `None` : le partage est inconnu.
    pub delta: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Measure {
    Price,
    /// Variation sur 24 heures, en %.
    Day,
    /// Variation de la barre, en %.
    Bar,
    Rsi,
    /// Volume de la barre, en multiples de la moyenne des vingt précédentes.
    Volume,
    /// Delta de la barre, en % de son volume.
    Delta,
    /// Écart au VWAP du jour, en %.
    Vwap,
    /// Écart au plus haut, puis au plus bas, des vingt barres précédentes, en %.
    Top,
    Bottom,
    /// Plus gros ordre agressif de la dernière minute, en monnaie de cotation.
    Order,
    /// Part des achats dans le carnet, à moins de 0,5 % du cours, en %.
    Book,
    /// Écart entre achat et vente, en points de base.
    Spread,
    /// Liquidations d'OKX sur ce contrat depuis cinq minutes, en dollars.
    Liquidated,
    /// Financement d'un contrat perpétuel, en % par an.
    Funding,
    /// Minutes avant la prochaine décision de la Fed.
    Fed,
}

impl Measure {
    /// Se lit sur des barres : la condition s'essaie donc sur le passé.
    pub const fn has_past(self) -> bool {
        !matches!(
            self,
            Self::Order | Self::Book | Self::Spread | Self::Liquidated | Self::Funding | Self::Fed
        )
    }
    /// Dépend de la période choisie.
    pub const fn has_interval(self) -> bool {
        matches!(
            self,
            Self::Bar | Self::Rsi | Self::Volume | Self::Delta | Self::Top | Self::Bottom
        )
    }
    /// Demande les barres ou le carnet d'un marché ouvert ; les autres se lisent dans les cours
    /// de toute la plateforme.
    pub const fn needs_market(self) -> bool {
        self.has_interval() || matches!(self, Self::Vwap | Self::Order | Self::Book | Self::Spread)
    }
}

/// Force relative de Wilder, le dernier cours tenant lieu de clôture.
fn rsi(bars: &[Candle]) -> Option<f64> {
    if bars.len() <= RSI {
        return None;
    }
    let moves: Vec<f64> = bars.windows(2).map(|w| w[1].close - w[0].close).collect();
    let (first, rest) = moves.split_at(RSI);
    let n = RSI as f64;
    let mean = |keep: fn(f64) -> f64| first.iter().map(|m| keep(*m)).sum::<f64>() / n;
    let (mut up, mut down) = (mean(|m| m.max(0.0)), mean(|m| (-m).max(0.0)));
    for m in rest {
        up = (up * (n - 1.0) + m.max(0.0)) / n;
        down = (down * (n - 1.0) + (-m).max(0.0)) / n;
    }
    if up + down == 0.0 {
        return Some(50.0);
    }
    Some(100.0 * up / (up + down))
}

/// Valeur d'une mesure à la dernière de ces barres. `None` : trop peu de barres, ou une mesure
/// qui ne se lit pas sur des barres.
pub fn read(measure: Measure, bars: &[Candle]) -> Option<f64> {
    let (last, before) = bars.split_last()?;
    let gap = |from: f64| (from > 0.0).then(|| (last.close / from - 1.0) * 100.0);
    let usual = before
        .len()
        .checked_sub(USUAL)
        .map(|first| &before[first..]);
    match measure {
        Measure::Price => Some(last.close),
        Measure::Day => {
            let day = last.start_ms - DAY_MS;
            gap(before.iter().rev().find(|b| b.start_ms <= day)?.close)
        }
        Measure::Bar => gap(last.open),
        Measure::Rsi => rsi(bars),
        Measure::Volume => {
            let mean = usual?.iter().map(|b| b.volume).sum::<f64>() / USUAL as f64;
            (mean > 0.0).then(|| last.volume / mean)
        }
        Measure::Delta => (last.volume > 0.0)
            .then(|| last.delta.map(|d| d / last.volume * 100.0))
            .flatten(),
        Measure::Vwap => {
            let day = (last.start_ms / DAY_MS).floor() * DAY_MS;
            // Sans le début du jour, la moyenne serait fausse.
            if bars[0].start_ms > day {
                return None;
            }
            let today = bars.iter().filter(|b| b.start_ms >= day);
            let (money, volume) =
                today.fold((0.0, 0.0), |(m, v), b| (m + b.notional, v + b.volume));
            gap(if volume > 0.0 { money / volume } else { 0.0 })
        }
        Measure::Top => gap(usual?.iter().map(|b| b.high).fold(f64::MIN, f64::max)),
        Measure::Bottom => gap(usual?.iter().map(|b| b.low).fold(f64::MAX, f64::min)),
        _ => None,
    }
}

#[cfg(test)]
pub(crate) mod testing {
    use super::{Candle, DAY_MS};

    pub const HOUR: f64 = 3_600_000.0;

    /// Barres d'une heure depuis minuit, de clôtures données, ouvertes à la clôture d'avant.
    pub fn hourly(closes: &[f64]) -> Vec<Candle> {
        let first = 20_000.0 * DAY_MS;
        closes
            .iter()
            .enumerate()
            .map(|(i, close)| {
                let open = if i == 0 { *close } else { closes[i - 1] };
                Candle {
                    start_ms: first + i as f64 * HOUR,
                    open,
                    high: open.max(*close),
                    low: open.min(*close),
                    close: *close,
                    volume: 10.0,
                    notional: 10.0 * close,
                    delta: Some(2.0),
                }
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::testing::hourly;
    use super::*;

    fn close(a: Option<f64>, b: f64) {
        let a = a.expect("une valeur");
        assert!((a - b).abs() < 1e-9, "{a} au lieu de {b}");
    }

    #[test]
    fn measures_checked_by_hand() {
        let mut bars = hourly(&[100.0, 110.0, 99.0]);
        close(read(Measure::Price, &bars), 99.0);
        close(read(Measure::Bar, &bars), -10.0);
        close(read(Measure::Delta, &bars), 20.0);
        // Volumes égaux : le VWAP est la moyenne des trois clôtures, 103.
        close(read(Measure::Vwap, &bars), (99.0 / 103.0 - 1.0) * 100.0);
        bars[2].delta = None;
        assert_eq!(read(Measure::Delta, &bars), None, "partage inconnu");
        bars.remove(0);
        assert_eq!(read(Measure::Vwap, &bars), None, "début du jour inconnu");
        assert_eq!(read(Measure::Price, &[]), None);
        assert_eq!(read(Measure::Spread, &bars), None);
    }

    #[test]
    fn a_usual_level_needs_twenty_bars_before() {
        let mut closes: Vec<f64> = (0..20).map(|i| 100.0 + f64::from(i)).collect();
        assert_eq!(read(Measure::Volume, &hourly(&closes)), None);
        closes.push(121.0);
        let mut bars = hourly(&closes);
        bars[20].volume = 35.0;
        close(read(Measure::Volume, &bars), 3.5);
        // Plus haut des vingt d'avant : 119 ; plus bas : 100.
        close(read(Measure::Top, &bars), (121.0 / 119.0 - 1.0) * 100.0);
        close(read(Measure::Bottom, &bars), 21.0);
    }

    #[test]
    fn a_day_is_twenty_four_hours() {
        let closes: Vec<f64> = (0..25).map(|i| if i == 0 { 80.0 } else { 100.0 }).collect();
        close(read(Measure::Day, &hourly(&closes)), 25.0);
        assert_eq!(read(Measure::Day, &hourly(&closes[..24])), None);
    }

    #[test]
    fn rsi_of_a_reference_series() {
        // Suite publiée par Wilder : 70,46 au quinzième cours, puis 66,25.
        let closes = [
            44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03,
            45.61, 46.28, 46.28, 46.0,
        ];
        let at = |n: usize| read(Measure::Rsi, &hourly(&closes[..n])).unwrap();
        assert!((at(15) - 70.46).abs() < 0.01, "{}", at(15));
        assert!((at(16) - 66.25).abs() < 0.01, "{}", at(16));
        assert_eq!(read(Measure::Rsi, &hourly(&closes[..14])), None);
        assert_eq!(read(Measure::Rsi, &hourly(&[5.0; 20])), Some(50.0));
    }
}
