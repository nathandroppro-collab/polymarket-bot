//! Types communs au direct, au replay et au backtest.
//!
//! Les prix et quantités sont des nombres entiers de pas de cotation : aucun
//! flottant n'entre dans le moteur.

mod decimal;

pub use decimal::{Scale, ScaleError};

/// Prix, en nombre de ticks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Price(pub i64);

/// Quantité, en nombre de pas de quantité.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default)]
pub struct Qty(pub i64);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct InstrumentId(pub u32);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Instrument {
    pub id: InstrumentId,
    pub source: Source,
    /// Symbole tel que la source l'écrit.
    pub symbol: String,
    pub price: Scale,
    pub qty: Scale,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Source {
    BinanceSpot,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Quality {
    Live,
    Delayed,
    EndOfDay,
    Estimated,
    Interrupted,
}

/// Champs communs à tous les événements de marché.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Meta {
    pub instrument: InstrumentId,
    pub source: Source,
    pub ts_exchange_ns: i64,
    pub ts_received_ns: i64,
    /// Dernier numéro de séquence couvert par l'événement.
    pub sequence: u64,
    pub quality: Quality,
}

/// Côté de l'ordre agressif.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Aggressor {
    Buy,
    Sell,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Level {
    pub price: Price,
    pub qty: Qty,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Trade {
    pub meta: Meta,
    pub price: Price,
    pub qty: Qty,
    pub aggressor: Aggressor,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BookSnapshot {
    pub meta: Meta,
    pub bids: Vec<Level>,
    pub asks: Vec<Level>,
}

/// Nouvelles quantités par prix ; une quantité nulle retire le niveau.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BookDelta {
    pub meta: Meta,
    /// Premier numéro de séquence couvert ; le dernier est dans `meta`.
    pub first_sequence: u64,
    pub bids: Vec<Level>,
    pub asks: Vec<Level>,
}
