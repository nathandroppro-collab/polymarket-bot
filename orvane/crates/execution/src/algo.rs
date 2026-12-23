//! Algorithmes : un gros ordre découpé dans le temps, dans le volume, ou caché derrière une
//! petite quantité affichée.

use serde::{Deserialize, Serialize};

use crate::order::Side;

/// Une tranche par seconde au plus.
const PACE_NS: i64 = 1_000_000_000;
const REPRICE_NS: i64 = 30_000_000_000;
/// Points gardés de la progression.
const TRACK: usize = 400;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Style {
    /// Parts égales, à intervalles presque réguliers.
    Twap,
    /// Parts proportionnelles au volume habituel de chaque moment.
    Vwap,
    /// Part fixe du volume échangé.
    Share,
    /// Un ordre limite dont une petite partie seulement est affichée.
    Iceberg,
}

/// Demande de l'interface, en unités lisibles.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewAlgo {
    pub key: String,
    pub symbol: String,
    pub side: Side,
    pub style: Style,
    pub qty: f64,
    /// Durée ; sans effet sur un iceberg.
    #[serde(default)]
    pub minutes: f64,
    #[serde(default)]
    pub slices: u32,
    /// Attend au meilleur prix, puis traverse l'écart à la fin de chaque tranche.
    #[serde(default)]
    pub passive: bool,
    /// Prix au-delà duquel rien n'est envoyé ; celui de l'ordre pour un iceberg.
    #[serde(default)]
    pub limit: Option<f64>,
    #[serde(default)]
    pub shown: Option<f64>,
    /// Part du volume, de 0 à 1.
    #[serde(default)]
    pub share: Option<f64>,
    #[serde(default)]
    pub reduce_only: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Running,
    Paused,
    Done,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Algo {
    pub id: u32,
    pub symbol: String,
    pub side: Side,
    pub style: Style,
    pub qty: i64,
    pub passive: bool,
    pub reduce_only: bool,
    pub limit: Option<i64>,
    pub shown: i64,
    pub share: f64,
    pub start_ns: i64,
    pub end_ns: i64,
    /// Heure de chaque tranche, et part cumulée de la quantité à atteindre alors.
    pub plan: Vec<(i64, f64)>,
    pub phase: Phase,
    /// Pourquoi il est en pause.
    pub reason: Option<String>,
    pub paused_ns: i64,
    pub filled: i64,
    /// Σ prix × quantité, en ticks × pas.
    pub cost: f64,
    pub fees: f64,
    /// Volume du marché depuis le départ, et Σ prix × quantité.
    pub market_qty: f64,
    pub market_cost: f64,
    pub arrival: Option<f64>,
    /// Tranche en cours, et dernier envoi.
    pub slice: usize,
    pub sent_ns: i64,
    /// Heure et part exécutée.
    pub track: Vec<(i64, f64)>,
}

/// Suite de nombres entre 0 et 1, la même pour la même graine : un replay la retrouve.
struct Dice(u64);
impl Dice {
    fn roll(&mut self) -> f64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 40) as f64 / (1u64 << 24) as f64
    }
}

/// Tranches de poids donnés entre deux instants. Un léger décalage les rend moins prévisibles.
pub(crate) fn plan(start: i64, end: i64, weights: &[f64], seed: u64) -> Vec<(i64, f64)> {
    let total: f64 = weights.iter().sum();
    let step = (end - start) as f64 / weights.len().max(1) as f64;
    let mut dice = Dice(seed);
    let mut sum = 0.0;
    let slices = weights.iter().enumerate();
    slices
        .map(|(k, w)| {
            sum += w / total;
            let shift = if k == 0 {
                0.0
            } else {
                (dice.roll() - 0.5) * 0.4
            };
            (start + ((k as f64 + shift) * step) as i64, sum)
        })
        .collect()
}

impl Algo {
    pub(crate) fn credit(&mut self, qty: i64, cost: f64, fees: f64) {
        self.filled += qty;
        self.cost += cost;
        self.fees += fees;
    }
    pub(crate) fn follow(&mut self, now: i64) {
        let done = self.filled as f64 / self.qty.max(1) as f64;
        if self.track.last().is_none_or(|(_, d)| *d != done) && self.track.len() < TRACK {
            self.track.push((now, done));
        }
    }
    pub(crate) fn on_trade(&mut self, price: i64, qty: i64) {
        self.market_qty += qty as f64;
        self.market_cost += price as f64 * qty as f64;
    }
    pub(crate) fn may_send(&self, now: i64) -> bool {
        now - self.sent_ns >= PACE_NS
    }
    /// Quantité à avoir exécutée ou envoyée à cet instant ; `working` : ce qui attend déjà.
    pub(crate) fn due(&self, now: i64, working: i64) -> i64 {
        let share = |s: f64| (self.qty as f64 * s + 1e-9) as i64;
        match self.style {
            // La partie affichée n'est renouvelée qu'une fois entièrement servie.
            Style::Iceberg if working > 0 => self.filled + working,
            Style::Iceberg => self.qty.min(self.filled + self.shown),
            _ if now >= self.end_ns => self.qty,
            Style::Share => self.qty.min((self.market_qty * self.share) as i64),
            Style::Twap | Style::Vwap => {
                let past = self.plan.iter().take_while(|(at, _)| *at <= now).last();
                past.map_or(0, |(_, s)| if *s > 0.9999 { self.qty } else { share(*s) })
            }
        }
    }
    /// Rang de la tranche en cours. Sans plan, ce qui attend est repris toutes les trente secondes.
    pub(crate) fn slice_at(&self, now: i64) -> usize {
        if now >= self.end_ns {
            return usize::MAX;
        }
        if self.plan.is_empty() {
            return ((now - self.start_ns) / REPRICE_NS) as usize;
        }
        self.plan.iter().take_while(|(at, _)| *at <= now).count()
    }
    /// Reprend après une pause : ce qui restait du plan est repoussé d'autant.
    pub(crate) fn resume(&mut self, now: i64) {
        let pause = now - self.paused_ns;
        for (at, _) in self.plan.iter_mut().filter(|(at, _)| *at > self.paused_ns) {
            *at += pause;
        }
        self.end_ns += pause;
        self.phase = Phase::Running;
        self.reason = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plan_covers_everything_in_order() {
        let p = plan(1000, 11_000, &[1.0, 1.0, 2.0, 1.0], 7);
        assert_eq!(p.len(), 4);
        assert_eq!(p[0].0, 1000, "la première tranche part tout de suite");
        assert!(
            p.windows(2).all(|w| w[0].0 < w[1].0 && w[0].1 < w[1].1),
            "{p:?}"
        );
        assert!((p[2].1 - 0.8).abs() < 1e-12 && (p[3].1 - 1.0).abs() < 1e-12);
        assert_eq!(
            p,
            plan(1000, 11_000, &[1.0, 1.0, 2.0, 1.0], 7),
            "même graine, même plan"
        );
        assert_ne!(p, plan(1000, 11_000, &[1.0, 1.0, 2.0, 1.0], 8));
    }
}
