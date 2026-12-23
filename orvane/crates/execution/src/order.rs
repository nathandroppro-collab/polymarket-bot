//! Ordres : ce que l'utilisateur demande, puis ce que le compte suit, en pas entiers.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    Buy,
    Sell,
}
impl Side {
    pub const fn sign(self) -> i64 {
        match self {
            Self::Buy => 1,
            Self::Sell => -1,
        }
    }
    pub const fn other(self) -> Self {
        match self {
            Self::Buy => Self::Sell,
            Self::Sell => Self::Buy,
        }
    }
    /// `a` est au moins aussi loin que `b` dans le sens de ce côté : plus haut pour un achat.
    pub const fn reaches(self, a: i64, b: i64) -> bool {
        match self {
            Self::Buy => a >= b,
            Self::Sell => a <= b,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Market,
    Limit,
    Stop,
    StopLimit,
    /// Stop qui suit le cours à distance fixe, sans jamais reculer.
    Trailing,
}
impl Kind {
    pub const fn waits_for_price(self) -> bool {
        matches!(self, Self::Stop | Self::StopLimit | Self::Trailing)
    }
}

/// D'où vient un ordre.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Origin {
    #[default]
    Ticket,
    Chart,
    Dom,
    /// Sortie posée avec un ordre d'entrée.
    Exit,
    Algo(u32),
    /// Arrêt d'urgence, ou perte du jour atteinte.
    Panic,
    Liquidation,
    /// Replay déplacé dans le temps, ou fermé.
    Jump,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Target {
    pub price: f64,
    /// Part de la quantité sortie à ce prix, de 0 à 1.
    pub share: f64,
}
/// Sorties posées dès que l'entrée est exécutée, pour la quantité exécutée.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Exits {
    pub stop: Option<f64>,
    /// Le stop suit le cours à cette distance.
    pub trail: Option<f64>,
    /// Cours à partir duquel le stop passe au prix d'entrée.
    pub break_even: Option<f64>,
    pub targets: Vec<Target>,
}

/// Demande de l'interface, en unités lisibles.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewOrder {
    /// Choisi par l'interface : un même envoi répété ne compte qu'une fois.
    pub key: String,
    pub symbol: String,
    pub side: Side,
    pub kind: Kind,
    pub qty: f64,
    #[serde(default)]
    pub limit: Option<f64>,
    #[serde(default)]
    pub stop: Option<f64>,
    #[serde(default)]
    pub trail: Option<f64>,
    /// Refusé s'il devait s'exécuter dès son arrivée.
    #[serde(default)]
    pub post_only: bool,
    #[serde(default)]
    pub reduce_only: bool,
    #[serde(default)]
    pub exits: Option<Exits>,
    #[serde(default)]
    pub origin: Origin,
}

/// Rôle d'un ordre dans son groupe : l'exécution de l'un réduit les autres.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    Plain,
    Target,
    Protection,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum End {
    Filled,
    Cancelled,
    /// L'autre ordre du groupe a été exécuté.
    Replaced,
    /// Il ne devait que réduire une position, qui n'existe plus.
    NoPosition,
    /// La partie connue du carnet ne suffisait pas.
    Depth,
    /// Un ordre « passif seulement » aurait été exécuté dès son arrivée.
    WouldTake,
}

impl End {
    pub const fn code(self) -> &'static str {
        match self {
            Self::Filled => "filled",
            Self::Cancelled => "cancelled",
            Self::Replaced => "replaced",
            Self::NoPosition => "noPosition",
            Self::Depth => "depth",
            Self::WouldTake => "wouldTake",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    /// En route vers la bourse.
    Sent,
    Working,
    Done(End),
}

/// Sorties d'un ordre d'entrée, en ticks.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ExitTicks {
    pub stop: Option<i64>,
    pub trail: Option<i64>,
    pub break_even: Option<i64>,
    pub targets: Vec<(i64, f64)>,
    /// Groupe des sorties déjà posées.
    pub(crate) group: Option<u64>,
    /// Quantité déjà confiée au stop, puis à chaque objectif.
    pub(crate) given: Vec<i64>,
}
impl ExitTicks {
    pub(crate) fn is_empty(&self) -> bool {
        self.stop.is_none() && self.trail.is_none() && self.targets.is_empty()
    }
    /// Le stop, puis les objectifs.
    pub(crate) fn prices(&self) -> impl Iterator<Item = i64> + '_ {
        self.stop
            .into_iter()
            .chain(self.targets.iter().map(|t| t.0))
    }
    /// Pour `filled` exécuté en tout, ce que le stop, puis chaque objectif, doivent couvrir.
    pub(crate) fn wanted(&self, filled: i64) -> Vec<i64> {
        let has_stop = self.stop.is_some() || self.trail.is_some();
        let mut out = vec![if has_stop { filled } else { 0 }];
        let (mut placed, mut shares) = (0, 0.0);
        for (_, share) in &self.targets {
            shares += share;
            // Le dernier objectif prend les arrondis si l'ensemble couvre toute la position.
            let until = if shares > 0.9999 {
                filled
            } else {
                (filled as f64 * shares + 1e-9) as i64
            };
            out.push(until - placed);
            placed = until;
        }
        out
    }
}

/// Modification ou annulation en route vers la bourse.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Change {
    pub active_ns: i64,
    pub cancel: bool,
    pub qty: Option<i64>,
    pub limit: Option<i64>,
    pub stop: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Order {
    pub id: u64,
    pub side: Side,
    pub kind: Kind,
    pub qty: i64,
    pub filled: i64,
    /// Part exécutée au repos dans le carnet.
    pub passive: i64,
    pub limit: Option<i64>,
    pub stop: Option<i64>,
    pub trail: Option<i64>,
    pub break_even: Option<i64>,
    pub post_only: bool,
    pub reduce_only: bool,
    pub group: Option<u64>,
    pub role: Role,
    /// Rang de l'objectif dans son groupe ; 0 : le stop, ou un ordre simple.
    pub leg: u8,
    pub exits: Option<ExitTicks>,
    pub origin: Origin,
    pub stage: Stage,
    /// Le prix d'un stop a été touché.
    pub triggered: bool,
    pub sent_ns: i64,
    pub active_ns: i64,
    /// Quantité devant lui, au même prix.
    pub ahead: i64,
    /// Σ prix × quantité, en ticks × pas.
    pub cost: f64,
    pub fees: f64,
    /// Milieu du carnet au moment de la décision, puis de l'arrivée ; meilleur prix d'en face à
    /// l'arrivée. En ticks.
    pub decided: Option<f64>,
    pub arrived: Option<f64>,
    pub touch: Option<i64>,
    pub change: Option<Change>,
}
impl Order {
    /// Un ordre au marché envoyé à `now` ; le reste est à compléter.
    pub(crate) fn new(id: u64, side: Side, qty: i64, now: i64) -> Self {
        Self {
            id,
            side,
            kind: Kind::Market,
            qty,
            filled: 0,
            passive: 0,
            limit: None,
            stop: None,
            trail: None,
            break_even: None,
            post_only: false,
            reduce_only: false,
            group: None,
            role: Role::Plain,
            leg: 0,
            exits: None,
            origin: Origin::Ticket,
            stage: Stage::Sent,
            triggered: false,
            sent_ns: now,
            active_ns: now,
            ahead: i64::MAX,
            cost: 0.0,
            fees: 0.0,
            decided: None,
            arrived: None,
            touch: None,
            change: None,
        }
    }
    pub fn is_alive(&self) -> bool {
        !matches!(self.stage, Stage::Done(_))
    }
    pub fn left(&self) -> i64 {
        self.qty - self.filled
    }
    /// Au repos dans le carnet, à son prix limite.
    pub(crate) fn rests(&self) -> bool {
        self.stage == Stage::Working && (self.kind == Kind::Limit || self.triggered)
    }
    /// Prix moyen obtenu, en ticks.
    pub fn average(&self) -> Option<f64> {
        (self.filled > 0).then(|| self.cost / self.filled as f64)
    }
}
