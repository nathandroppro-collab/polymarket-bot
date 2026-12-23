//! Types communs au direct, au replay et au backtest.
//!
//! Les prix et quantités sont des nombres entiers de pas de cotation : aucun
//! flottant n'entre dans le moteur.

mod decimal;

pub use decimal::{Scale, ScaleError};

/// Prix, en nombre de ticks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Price(pub i64);

/// Hauteur d'une case : au plus 1/28 000 du prix.
const DETAIL: i64 = 28_000;

/// Hauteur d'une case en ticks : 1, 2 ou 5 × 10ⁿ.
pub fn bin_for(price: Price) -> i64 {
    let most = (price.0 / DETAIL).max(1);
    let power = 10i64.pow(most.ilog10());
    power
        * [5, 2, 1]
            .into_iter()
            .find(|u| u * power <= most)
            .unwrap_or(1)
}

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
    /// Loin du meilleur prix, la bourse réunit les ordres par groupes de tant de ticks.
    pub coarse: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Source {
    BinanceSpot,
    OkxSwap,
    HyperliquidPerp,
}

impl Source {
    pub const fn code(self) -> &'static str {
        match self {
            Self::BinanceSpot => "binance-spot",
            Self::OkxSwap => "okx-swap",
            Self::HyperliquidPerp => "hyperliquid-perp",
        }
    }

    /// La bourse dit quelle est la dernière transaction de chaque barre qu'elle envoie.
    pub const fn numbers_bars(self) -> bool {
        matches!(self, Self::BinanceSpot)
    }

    /// La bourse ne suit que ses meilleurs niveaux : la partie connue du carnet se déplace
    /// avec le prix.
    pub const fn slides(self) -> bool {
        matches!(self, Self::OkxSwap | Self::HyperliquidPerp)
    }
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

/// Exécutions passées, de même prix et de même ordre agressif, réunies par la
/// bourse. `trade.meta.sequence` est la dernière transaction couverte.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fill {
    pub trade: Trade,
    pub first_sequence: u64,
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

/// Barre temporelle. `meta.sequence` est l'identifiant de la dernière
/// transaction incluse, ce qui permet de la compléter sans double compte.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Bar {
    pub meta: Meta,
    pub interval: Interval,
    pub start_ns: i64,
    pub open: Price,
    pub high: Price,
    pub low: Price,
    pub close: Price,
    pub buy: Qty,
    pub sell: Qty,
    /// Achats et ventes agressifs sont vraiment distingués ; sinon, le volume est coupé en
    /// deux moitiés sans signification.
    pub split: bool,
    /// Σ prix × quantité, en ticks × pas de quantité : sert au VWAP.
    pub notional: i64,
    /// `notional` vient de la bourse ou des transactions ; sinon, il est estimé au cours moyen
    /// de la barre.
    pub valued: bool,
    pub trades: u64,
}

impl Bar {
    /// Barre ouverte par sa première transaction.
    pub fn first(interval: Interval, t: &Trade) -> Self {
        let mut bar = Self {
            meta: t.meta,
            interval,
            start_ns: interval.start_of(t.meta.ts_exchange_ns),
            open: t.price,
            high: t.price,
            low: t.price,
            close: t.price,
            buy: Qty(0),
            sell: Qty(0),
            split: true,
            notional: 0,
            valued: true,
            trades: 0,
        };
        bar.add(t);
        bar
    }
    /// Ajoute une transaction de la même période.
    pub fn add(&mut self, t: &Trade) {
        self.meta = t.meta;
        self.high = self.high.max(t.price);
        self.low = self.low.min(t.price);
        self.close = t.price;
        self.trades += 1;
        self.notional += t.price.0 * t.qty.0;
        match t.aggressor {
            Aggressor::Buy => self.buy.0 += t.qty.0,
            Aggressor::Sell => self.sell.0 += t.qty.0,
        }
    }

    pub const fn delta(&self) -> i64 {
        self.buy.0 - self.sell.0
    }
    pub const fn volume(&self) -> i64 {
        self.buy.0 + self.sell.0
    }
    /// Volume dont le partage entre achats et ventes est inconnu.
    #[must_use]
    pub const fn unsplit(self, volume: i64) -> Self {
        Self {
            buy: Qty(volume - volume / 2),
            sell: Qty(volume / 2),
            split: false,
            ..self
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Interval {
    M1,
    M5,
    M15,
    H1,
    H4,
    D1,
}

impl Interval {
    pub const ALL: [Self; 6] = [Self::M1, Self::M5, Self::M15, Self::H1, Self::H4, Self::D1];

    pub const fn code(self) -> &'static str {
        match self {
            Self::M1 => "1m",
            Self::M5 => "5m",
            Self::M15 => "15m",
            Self::H1 => "1h",
            Self::H4 => "4h",
            Self::D1 => "1d",
        }
    }

    pub fn from_code(code: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|i| i.code() == code)
    }

    pub const fn nanos(self) -> i64 {
        let minutes = match self {
            Self::M1 => 1,
            Self::M5 => 5,
            Self::M15 => 15,
            Self::H1 => 60,
            Self::H4 => 240,
            Self::D1 => 1440,
        };
        minutes * 60 * 1_000_000_000
    }

    /// Début de la barre qui contient cet instant, aligné sur UTC.
    pub const fn start_of(self, ts_ns: i64) -> i64 {
        ts_ns.div_euclid(self.nanos()) * self.nanos()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConnectionState {
    Connecting,
    Live,
    Interrupted { reason: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stream {
    Trades,
    Book,
}

/// Perte constatée dans un flux numéroté. Elle est toujours signalée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Gap {
    pub instrument: InstrumentId,
    pub stream: Stream,
    pub missing: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    /// Instruments ouverts par la source, avant toute autre donnée.
    Instruments(Vec<Instrument>),
    Trade(Trade),
    BookSnapshot(BookSnapshot),
    BookDelta(BookDelta),
    Bar(Bar),
    /// Barres closes, de la plus ancienne à la plus récente.
    History(InstrumentId, Interval, Vec<Bar>),
    /// Transactions passées et contiguës, de la plus ancienne à la plus récente.
    Backfill(InstrumentId, Vec<Fill>),
    Gap(Gap),
    Connection(Source, ConnectionState),
}

/// Heure du système, en nanosecondes depuis 1970.
pub fn now_ns() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_nanos()).unwrap_or(i64::MAX))
}
