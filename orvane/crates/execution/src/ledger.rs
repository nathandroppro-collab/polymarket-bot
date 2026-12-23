//! Ce que tous les marchés du compte partagent : réglages, argent, historique.

use std::collections::VecDeque;

use serde::{Deserialize, Serialize};

use crate::algo::Algo;
use crate::order::{End, Kind, Origin, Side};

const DAY_NS: i64 = 86_400_000_000_000;
/// Exécutions, ordres finis et trades gardés.
const FILLS: usize = 500;
const ORDERS: usize = 500;
const ROUNDS: usize = 5000;
const LINES: usize = 500;

/// Frais au repos et immédiats, en %.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Fee {
    pub maker: f64,
    pub taker: f64,
}
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fees {
    pub binance: Fee,
    pub okx: Fee,
    pub hyperliquid: Fee,
    /// Contrats d'indices, d'actions et de matières premières d'Hyperliquid.
    pub markets: Fee,
}
impl Fees {
    pub fn of(&self, symbol: &str) -> Fee {
        // Un marché rejoué garde les frais du vrai.
        let symbol = symbol.strip_prefix("rejeu:").unwrap_or(symbol);
        if symbol.ends_with("-SWAP") {
            self.okx
        } else if symbol.starts_with("hl:") {
            self.hyperliquid
        } else if symbol.contains(':') {
            self.markets
        } else {
            self.binance
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    /// Perte du jour, en dollars, qui bloque tout nouvel ordre.
    pub daily_loss: f64,
    /// À cette perte, tout est aussi fermé.
    pub closes: bool,
    /// Montant le plus grand d'un ordre, en dollars.
    pub order: f64,
    /// Exposition la plus grande, en multiples du capital.
    pub exposure: f64,
    pub per_second: u32,
}
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub capital: f64,
    /// Temps entre l'envoi d'un ordre et son arrivée à la bourse.
    pub latency_ms: f64,
    pub fees: Fees,
    /// Intérêt payé pour vendre à découvert au comptant, en % par an. Une hypothèse.
    pub borrow: f64,
    pub limits: Limits,
}
impl Default for Settings {
    /// Frais d'un compte ordinaire, publiés par chaque bourse : voir la décision 0016.
    fn default() -> Self {
        let fee = |maker: f64, taker: f64| Fee { maker, taker };
        Self {
            capital: 10_000.0,
            latency_ms: 100.0,
            fees: Fees {
                binance: fee(0.1, 0.1),
                okx: fee(0.02, 0.05),
                hyperliquid: fee(0.015, 0.045),
                markets: fee(0.03, 0.09),
            },
            borrow: 10.0,
            limits: Limits {
                daily_loss: 300.0,
                closes: true,
                order: 20_000.0,
                exposure: 3.0,
                per_second: 5,
            },
        }
    }
}
impl Settings {
    pub(crate) fn is_valid(&self) -> bool {
        let l = &self.limits;
        let f = &self.fees;
        let rates = [f.binance, f.okx, f.hyperliquid, f.markets];
        (100.0..=1e9).contains(&self.capital)
            && (0.0..=5000.0).contains(&self.latency_ms)
            && (0.0..=200.0).contains(&self.borrow)
            // Un frais négatif est une remise ; aucun ne dépasse un pour cent.
            && rates.iter().all(|r| (-0.1..=1.0).contains(&r.maker) && (0.0..=1.0).contains(&r.taker))
            && l.daily_loss > 0.0
            && l.order > 0.0
            && (0.1..=100.0).contains(&l.exposure)
            && (1..=50).contains(&l.per_second)
    }
}

/// Une exécution.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Execution {
    pub rank: u64,
    pub order: u64,
    pub symbol: String,
    pub side: Side,
    pub ms: f64,
    pub price: f64,
    pub qty: f64,
    pub fee: f64,
    pub maker: bool,
    /// Reconstituée d'après des barres, après une coupure.
    pub estimated: bool,
}
/// Un trade fini : de l'ouverture d'une position à sa fermeture.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Round {
    pub rank: u64,
    pub symbol: String,
    pub long: bool,
    pub opened_ms: f64,
    pub closed_ms: f64,
    pub qty: f64,
    pub entry: f64,
    pub exit: f64,
    /// Premier stop posé, qui donne le risque du trade.
    pub stop: Option<f64>,
    pub fees: f64,
    /// Financement et intérêts payés ; négatif : reçus.
    pub carry: f64,
    /// Après frais et portage, en dollars.
    pub result: f64,
    /// Cours le plus défavorable et le plus favorable pendant le trade.
    pub worst: f64,
    pub best: f64,
    pub estimated: bool,
}
/// Un ordre fini, et ce qu'il a coûté.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finished {
    pub rank: u64,
    pub id: u64,
    pub symbol: String,
    pub side: Side,
    pub kind: Kind,
    pub origin: Origin,
    pub end: End,
    pub sent_ms: f64,
    pub arrived_ms: f64,
    pub done_ms: f64,
    pub qty: f64,
    pub filled: f64,
    /// Part exécutée au repos, de 0 à 1.
    pub passive: f64,
    pub limit: Option<f64>,
    pub stop: Option<f64>,
    pub decided: Option<f64>,
    pub arrived: Option<f64>,
    pub touch: Option<f64>,
    pub average: Option<f64>,
    pub fees: f64,
}
/// Ligne du journal d'audit. Les codes sont traduits par l'interface.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub rank: u64,
    pub ms: f64,
    pub code: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub order: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub symbol: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub price: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub qty: Option<f64>,
    /// Montant en dollars, ou détail du code.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub amount: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}
impl Entry {
    pub(crate) fn new(code: &str) -> Self {
        Self {
            rank: 0,
            ms: 0.0,
            code: code.to_owned(),
            order: None,
            symbol: None,
            price: None,
            qty: None,
            amount: None,
            detail: None,
        }
    }
    pub(crate) fn of(mut self, symbol: &str, order: Option<u64>) -> Self {
        self.symbol = Some(symbol.to_owned());
        self.order = order;
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Ledger {
    pub settings: Settings,
    /// Capital, résultats, frais et portage ; sans le gain latent des positions ouvertes.
    pub cash: f64,
    /// Valeur du compte au début du jour UTC.
    pub day_start: f64,
    pub day: i64,
    pub executions: VecDeque<Execution>,
    pub finished: VecDeque<Finished>,
    pub rounds: VecDeque<Round>,
    pub entries: VecDeque<Entry>,
    pub algos: Vec<Algo>,
    /// Augmente à chaque ligne nouvelle : l'interface ne redemande que la suite.
    pub rank: u64,
    pub next: u64,
    /// Lignes du journal pas encore écrites sur le disque.
    #[serde(skip)]
    pub unwritten: Vec<Entry>,
}

pub(crate) const fn ms(ns: i64) -> f64 {
    ns as f64 / 1e6
}
fn keep<T>(list: &mut VecDeque<T>, item: T, most: usize) {
    if list.len() == most {
        list.pop_front();
    }
    list.push_back(item);
}

impl Ledger {
    pub fn new(settings: Settings, now: i64) -> Self {
        Self {
            settings,
            cash: settings.capital,
            day_start: settings.capital,
            day: now.div_euclid(DAY_NS),
            executions: VecDeque::new(),
            finished: VecDeque::new(),
            rounds: VecDeque::new(),
            entries: VecDeque::new(),
            algos: Vec::new(),
            rank: 0,
            next: 1,
            unwritten: Vec::new(),
        }
    }
    pub(crate) fn id(&mut self) -> u64 {
        self.next += 1;
        self.next - 1
    }
    fn ranked(&mut self) -> u64 {
        self.rank += 1;
        self.rank
    }
    pub(crate) fn note(&mut self, mut entry: Entry, now: i64) {
        entry.rank = self.ranked();
        entry.ms = ms(now);
        self.unwritten.push(entry.clone());
        keep(&mut self.entries, entry, LINES);
    }
    pub(crate) fn execution(&mut self, mut e: Execution) {
        e.rank = self.ranked();
        keep(&mut self.executions, e, FILLS);
    }
    pub(crate) fn round(&mut self, mut r: Round) {
        r.rank = self.ranked();
        keep(&mut self.rounds, r, ROUNDS);
    }
    pub(crate) fn finish(&mut self, mut f: Finished) {
        f.rank = self.ranked();
        keep(&mut self.finished, f, ORDERS);
    }
    /// Vrai si un nouveau jour UTC commence.
    pub(crate) fn turn(&mut self, now: i64, equity: f64) -> bool {
        let day = now.div_euclid(DAY_NS);
        if day <= self.day {
            return false;
        }
        self.day = day;
        self.day_start = equity;
        true
    }
    pub(crate) fn arrives(&self, now: i64) -> i64 {
        now + (self.settings.latency_ms * 1e6) as i64
    }
}
