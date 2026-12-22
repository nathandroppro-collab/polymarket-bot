//! Options de Deribit : données publiques, sans clé.
//!
//! Documentation : <https://docs.deribit.com/> (`public/get_book_summary_by_currency`,
//! `public/get_last_trades_by_currency_and_time`, `public/get_volatility_index_data`,
//! `public/get_tradingview_chart_data`).
//!
//! Rien n'est demandé tant qu'aucun écran d'options n'est ouvert : chaque lecture rend la
//! dernière réponse connue, rafraîchie si elle est trop ancienne. Un seul appel part à la
//! fois par type de donnée ; les autres lecteurs attendent son résultat.

use std::collections::{HashSet, VecDeque};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use orvane_core::now_ns;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;
use tokio::time::Instant;

const REST: &str = "https://www.deribit.com/api/v2/public";
const TIMEOUT: Duration = Duration::from_secs(15);
/// Une requête publique coûte 500 crédits et 10 000 reviennent chaque seconde : ces
/// rythmes en demandent moins d'une par seconde.
const CHAIN_EVERY: Duration = Duration::from_secs(3);
const TRADES_EVERY: Duration = Duration::from_secs(2);
const PAST_EVERY: Duration = Duration::from_secs(600);
const AFTER_ERROR: Duration = Duration::from_secs(10);
const PAGE_PAUSE: Duration = Duration::from_millis(100);
const PAGE: usize = 1000;
const MOST_PAGES: usize = 40;
const DAY_MS: i64 = 86_400_000;
/// Un bloc peut être publié en retard, avec son heure d'origine : la fin de la liste est
/// redemandée sur cette durée.
const LATE_MS: i64 = 15 * 60_000;
/// Les options expirent à 8 h UTC.
const EXPIRY_MS: i64 = 8 * 3_600_000;

#[derive(Debug, thiserror::Error)]
enum Error {
    #[error("réseau : {0}")]
    Http(#[source] reqwest::Error),
    #[error("Deribit limite les demandes")]
    RateLimited,
    #[error("Deribit : {0}")]
    Refused(String),
}
impl From<reqwest::Error> for Error {
    fn from(e: reqwest::Error) -> Self {
        Self::Http(e.without_url())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Currency {
    Btc,
    Eth,
}
impl Currency {
    const fn code(self) -> &'static str {
        match self {
            Self::Btc => "BTC",
            Self::Eth => "ETH",
        }
    }
}

/// Demande de l'interface.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Query {
    Chain {
        currency: Currency,
    },
    /// Transactions arrivées après la `after`-ième.
    Trades {
        currency: Currency,
        after: u64,
    },
    Past {
        currency: Currency,
    },
}

/// Un contrat. Prix en monnaie de base, volatilité en %, montants en dollars.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Contract {
    pub name: String,
    pub expiry: f64,
    pub strike: f64,
    pub call: bool,
    pub bid: Option<f64>,
    pub ask: Option<f64>,
    pub mark: f64,
    pub iv: f64,
    /// Contrats ouverts et échangés sur 24 heures, en monnaie de base.
    pub open: f64,
    pub volume: f64,
    /// Prix à terme de l'échéance.
    pub forward: f64,
}

/// Une exécution. `order` numérote les arrivées.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Print {
    pub order: u64,
    pub ms: f64,
    pub name: String,
    pub expiry: f64,
    pub strike: f64,
    pub call: bool,
    /// Vrai si l'ordre agressif achetait.
    pub bought: bool,
    pub price: f64,
    pub mark: f64,
    pub amount: f64,
    pub iv: f64,
    pub index: f64,
    pub block: bool,
    /// Commun aux jambes d'un même bloc ou d'une même stratégie.
    pub group: Option<String>,
    pub liquidation: bool,
    #[serde(skip)]
    id: String,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Chain {
    pub index: f64,
    pub contracts: Vec<Contract>,
}
#[derive(Debug, Clone, Default, Serialize)]
pub struct Prints {
    /// Début de la période complète, en ms ; 0 tant qu'elle n'est pas lue.
    pub since: f64,
    /// Numéro de la dernière arrivée : plus petit que celui du lecteur, le moteur a redémarré.
    pub last: u64,
    pub prints: VecDeque<Print>,
}
/// Clôtures : heure en ms, valeur.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Past {
    /// Indice de volatilité implicite à 30 jours (DVOL), par jour puis par heure.
    pub index_days: Vec<(f64, f64)>,
    pub index_hours: Vec<(f64, f64)>,
    /// Contrat perpétuel, par jour.
    pub closes: Vec<(f64, f64)>,
}

/// Réponse, avec l'heure de sa réception et l'échec éventuel de la dernière demande.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reply<T> {
    pub received_ms: f64,
    pub error: Option<String>,
    #[serde(flatten)]
    pub data: T,
}
#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum Answer {
    Chain(Arc<Reply<Chain>>),
    Trades(Reply<Prints>),
    Past(Arc<Reply<Past>>),
}

struct Kept<T> {
    reply: Arc<Reply<T>>,
    next: Option<Instant>,
}
impl<T: Default> Default for Kept<T> {
    fn default() -> Self {
        Self {
            reply: Arc::new(Reply {
                received_ms: 0.0,
                error: None,
                data: T::default(),
            }),
            next: None,
        }
    }
}
impl<T: Clone> Kept<T> {
    fn due(&self) -> bool {
        self.next.is_none_or(|t| Instant::now() >= t)
    }
    /// Un échec garde la dernière valeur, avec son heure d'origine.
    fn settle(&mut self, result: Result<T, Error>, every: Duration) {
        let wait = if result.is_ok() { every } else { AFTER_ERROR };
        let reply = Arc::make_mut(&mut self.reply);
        match result {
            Ok(data) => {
                *reply = Reply {
                    received_ms: now_ms(),
                    error: None,
                    data,
                }
            }
            Err(e) => reply.error = Some(e.to_string()),
        }
        self.next = Some(Instant::now() + wait);
    }
}
#[derive(Default)]
struct Desk {
    chain: Mutex<Kept<Chain>>,
    trades: Mutex<Kept<Prints>>,
    past: Mutex<Kept<Past>>,
}

#[derive(Default)]
pub struct Deribit {
    http: OnceLock<reqwest::Client>,
    btc: Desk,
    eth: Desk,
}

fn now_ms() -> f64 {
    (now_ns() / 1_000_000) as f64
}

impl Deribit {
    pub async fn ask(&self, query: Query) -> Answer {
        match query {
            Query::Chain { currency } => {
                let mut kept = self.desk(currency).chain.lock().await;
                if kept.due() {
                    let chain = self.chain(currency).await;
                    kept.settle(chain, CHAIN_EVERY);
                }
                Answer::Chain(Arc::clone(&kept.reply))
            }
            Query::Trades { currency, after } => {
                let mut kept = self.desk(currency).trades.lock().await;
                if kept.due() {
                    let known = kept.reply.data.clone();
                    let trades = self.trades(currency, known).await;
                    kept.settle(trades, TRADES_EVERY);
                }
                let r = &kept.reply;
                let new = r.data.prints.iter().filter(|p| p.order > after);
                Answer::Trades(Reply {
                    received_ms: r.received_ms,
                    error: r.error.clone(),
                    data: Prints {
                        since: r.data.since,
                        last: r.data.last,
                        prints: new.cloned().collect(),
                    },
                })
            }
            Query::Past { currency } => {
                let mut kept = self.desk(currency).past.lock().await;
                if kept.due() {
                    let past = self.past(currency).await;
                    kept.settle(past, PAST_EVERY);
                }
                Answer::Past(Arc::clone(&kept.reply))
            }
        }
    }

    const fn desk(&self, currency: Currency) -> &Desk {
        match currency {
            Currency::Btc => &self.btc,
            Currency::Eth => &self.eth,
        }
    }

    async fn get<T: DeserializeOwned>(
        &self,
        method: &str,
        query: &[(&str, &str)],
    ) -> Result<T, Error> {
        #[derive(Deserialize)]
        struct Failure {
            message: String,
        }
        #[derive(Deserialize)]
        struct Envelope<T> {
            result: Option<T>,
            error: Option<Failure>,
        }
        let http = match self.http.get() {
            Some(http) => http,
            None => {
                let http = reqwest::Client::builder()
                    .user_agent(concat!("orvane/", env!("CARGO_PKG_VERSION")))
                    .timeout(TIMEOUT)
                    .build()?;
                self.http.get_or_init(|| http)
            }
        };
        let r = http
            .get(format!("{REST}/{method}"))
            .query(query)
            .send()
            .await?;
        if r.status().as_u16() == 429 {
            return Err(Error::RateLimited);
        }
        // Un refus porte un code 400 et son explication dans le corps.
        let body: Envelope<T> = r.json().await?;
        match (body.result, body.error) {
            (Some(result), _) => Ok(result),
            (None, e) => Err(Error::Refused(
                e.map_or_else(|| "réponse vide".into(), |e| e.message),
            )),
        }
    }

    async fn chain(&self, currency: Currency) -> Result<Chain, Error> {
        let query = [("currency", currency.code()), ("kind", "option")];
        let rows: Vec<Summary> = self.get("get_book_summary_by_currency", &query).await?;
        Ok(chain(rows))
    }

    async fn trades(&self, currency: Currency, mut known: Prints) -> Result<Prints, Error> {
        let now = now_ns() / 1_000_000;
        let first = known.prints.is_empty();
        let start = known.prints.iter().map(|p| p.ms as i64).max();
        let start = start.map_or(now - DAY_MS, |last| last - LATE_MS);
        let mut seen: HashSet<String> = known
            .prints
            .iter()
            .filter(|p| p.ms as i64 >= start)
            .map(|p| p.id.clone())
            .collect();
        let mut new: Vec<Trade> = Vec::new();
        let mut end = now + 60_000;
        let mut since = start;
        // Du plus récent au plus ancien : une période trop longue perd son début, et le dit.
        for page in 0..MOST_PAGES {
            if page > 0 {
                tokio::time::sleep(PAGE_PAUSE).await;
            }
            let (from, to) = (start.to_string(), end.to_string());
            let count = PAGE.to_string();
            let query = [
                ("currency", currency.code()),
                ("kind", "option"),
                ("start_timestamp", &from),
                ("end_timestamp", &to),
                ("count", &count),
                ("sorting", "desc"),
            ];
            let answer: Trades = self
                .get("get_last_trades_by_currency_and_time", &query)
                .await?;
            let oldest = answer.trades.iter().map(|t| t.timestamp).min();
            new.extend(
                answer
                    .trades
                    .into_iter()
                    .filter(|t| seen.insert(t.trade_id.clone())),
            );
            since = start;
            match oldest {
                Some(t) if answer.has_more => {
                    since = t;
                    // La page suivante reprend cette milliseconde : les doublons sont écartés.
                    end = if t == end { t - 1 } else { t };
                }
                _ => break,
            }
        }
        if first {
            known.since = since as f64;
        }
        new.sort_by_key(|t| t.timestamp);
        for t in new {
            if let Some(p) = t.print(known.last + 1) {
                known.last += 1;
                known.prints.push_back(p);
            }
        }
        let limit = (now - DAY_MS) as f64;
        known.prints.retain(|p| p.ms >= limit);
        known.since = known.since.max(limit);
        Ok(known)
    }

    async fn past(&self, currency: Currency) -> Result<Past, Error> {
        #[derive(Deserialize)]
        struct Candles {
            data: Vec<(f64, f64, f64, f64, f64)>,
        }
        #[derive(Deserialize)]
        struct Chart {
            ticks: Vec<f64>,
            close: Vec<f64>,
        }
        let code = currency.code();
        let now = now_ns() / 1_000_000;
        let end = now.to_string();
        let index = async |days: i64, resolution: &str| -> Result<Vec<(f64, f64)>, Error> {
            let start = (now - days * DAY_MS).to_string();
            let query = [
                ("currency", code),
                ("start_timestamp", &start),
                ("end_timestamp", &end),
                ("resolution", resolution),
            ];
            let c: Candles = self.get("get_volatility_index_data", &query).await?;
            Ok(c.data.into_iter().map(|c| (c.0, c.4)).collect())
        };
        let index_days = index(400, "1D").await?;
        let index_hours = index(30, "3600").await?;
        let start = (now - 400 * DAY_MS).to_string();
        let instrument = format!("{code}-PERPETUAL");
        let query = [
            ("instrument_name", instrument.as_str()),
            ("start_timestamp", &start),
            ("end_timestamp", &end),
            ("resolution", "1D"),
        ];
        let c: Chart = self.get("get_tradingview_chart_data", &query).await?;
        Ok(Past {
            index_days,
            index_hours,
            closes: c.ticks.into_iter().zip(c.close).collect(),
        })
    }
}

#[derive(Deserialize)]
struct Summary {
    instrument_name: String,
    bid_price: Option<f64>,
    ask_price: Option<f64>,
    mark_price: Option<f64>,
    mark_iv: Option<f64>,
    open_interest: Option<f64>,
    volume: Option<f64>,
    underlying_price: Option<f64>,
    estimated_delivery_price: Option<f64>,
}

/// Un contrat sans prix de référence ni volatilité est écarté, jamais complété.
fn chain(rows: Vec<Summary>) -> Chain {
    let mut index = 0.0;
    let mut contracts: Vec<Contract> = rows
        .into_iter()
        .filter_map(|r| {
            let (expiry, strike, call) = parse_name(&r.instrument_name)?;
            index = r.estimated_delivery_price.unwrap_or(index);
            Some(Contract {
                expiry: expiry as f64,
                strike,
                call,
                bid: r.bid_price.filter(|p| *p > 0.0),
                ask: r.ask_price.filter(|p| *p > 0.0),
                mark: r.mark_price?,
                iv: r.mark_iv.filter(|v| *v > 0.0)?,
                open: r.open_interest.unwrap_or(0.0),
                volume: r.volume.unwrap_or(0.0),
                forward: r.underlying_price?,
                name: r.instrument_name,
            })
        })
        .collect();
    contracts.sort_by(|a, b| {
        (a.expiry, a.strike)
            .partial_cmp(&(b.expiry, b.strike))
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(b.call.cmp(&a.call))
    });
    Chain { index, contracts }
}

#[derive(Deserialize)]
struct Trades {
    trades: Vec<Trade>,
    has_more: bool,
}
#[derive(Deserialize)]
struct Trade {
    trade_id: String,
    timestamp: i64,
    instrument_name: String,
    direction: String,
    price: f64,
    mark_price: Option<f64>,
    amount: f64,
    iv: Option<f64>,
    index_price: f64,
    block_trade_id: Option<String>,
    combo_trade_id: Option<serde_json::Value>,
    liquidation: Option<String>,
}
impl Trade {
    fn print(self, order: u64) -> Option<Print> {
        let (expiry, strike, call) = parse_name(&self.instrument_name)?;
        Some(Print {
            order,
            ms: self.timestamp as f64,
            name: self.instrument_name,
            expiry: expiry as f64,
            strike,
            call,
            bought: self.direction == "buy",
            price: self.price,
            mark: self.mark_price.unwrap_or(self.price),
            amount: self.amount,
            iv: self.iv.unwrap_or(0.0),
            index: self.index_price,
            block: self.block_trade_id.is_some(),
            group: self
                .block_trade_id
                .or_else(|| self.combo_trade_id.map(|id| id.to_string())),
            liquidation: self.liquidation.is_some(),
            id: self.trade_id,
        })
    }
}

/// « BTC-26MAR27-82000-C » : échéance en ms, prix d'exercice, call.
fn parse_name(name: &str) -> Option<(i64, f64, bool)> {
    let mut parts = name.split('-').skip(1);
    let (date, strike, side) = (parts.next()?, parts.next()?, parts.next()?);
    let split = date.find(|c: char| c.is_ascii_alphabetic())?;
    let (day, rest) = date.split_at(split);
    let (month, year) = rest.split_at_checked(3)?;
    const MONTHS: &str = "JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC";
    let month = MONTHS.find(month)? as i64 / 3 + 1;
    let days = days_from_civil(
        2000 + year.parse::<i64>().ok()?,
        month,
        day.parse::<i64>().ok()?,
    );
    let call = match side {
        "C" => true,
        "P" => false,
        _ => return None,
    };
    // « 1d5 » s'écrit 1,5.
    let strike = strike.replace('d', ".").parse().ok()?;
    Some((days * DAY_MS + EXPIRY_MS, strike, call))
}

/// Jours depuis le 1er janvier 1970 (calendrier grégorien).
const fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    // L'année commence en mars : le jour ajouté des années bissextiles tombe à la fin.
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let of_era = y.rem_euclid(400);
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_give_date_strike_and_side() {
        // 26 mars 2027 à 8 h UTC.
        assert_eq!(
            parse_name("BTC-26MAR27-82000-C"),
            Some((1_806_048_000_000, 82_000.0, true))
        );
        // 29 février d'une année bissextile, prix décimal.
        assert_eq!(
            parse_name("XRP_USDC-29FEB28-1d5-P"),
            Some((1_835_424_000_000, 1.5, false))
        );
        for wrong in [
            "BTC-PERPETUAL",
            "BTC-26MAR27",
            "BTC-26XXX27-1-C",
            "BTC-é-1-C",
        ] {
            assert_eq!(parse_name(wrong), None, "{wrong}");
        }
    }

    #[test]
    fn contracts_without_volatility_are_left_out() {
        let row = |name: &str, iv: Option<f64>, bid: Option<f64>| Summary {
            instrument_name: name.into(),
            bid_price: bid,
            ask_price: Some(0.02),
            mark_price: Some(0.01),
            mark_iv: iv,
            open_interest: Some(5.0),
            volume: None,
            underlying_price: Some(100.0),
            estimated_delivery_price: Some(99.0),
        };
        let c = chain(vec![
            row("BTC-26MAR27-90-P", Some(60.0), Some(0.0)),
            row("BTC-26MAR27-90-C", Some(61.0), Some(0.01)),
            row("BTC-25DEC26-95-C", Some(62.0), None),
            row("BTC-26MAR27-95-C", None, None),
        ]);
        assert_eq!(c.index, 99.0);
        let names: Vec<_> = c.contracts.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(
            names,
            ["BTC-25DEC26-95-C", "BTC-26MAR27-90-C", "BTC-26MAR27-90-P"]
        );
        // Une offre à zéro n'est pas une offre.
        assert_eq!(c.contracts[2].bid, None);
    }

    #[test]
    fn a_failure_keeps_the_last_answer_and_its_time() {
        let mut kept = Kept::<Chain>::default();
        assert!(kept.due());
        let good = Chain {
            index: 7.0,
            contracts: Vec::new(),
        };
        kept.settle(Ok(good), CHAIN_EVERY);
        let at = kept.reply.received_ms;
        assert!(at > 0.0 && !kept.due());
        kept.settle(Err(Error::RateLimited), CHAIN_EVERY);
        assert_eq!((kept.reply.data.index, kept.reply.received_ms), (7.0, at));
        assert!(kept.reply.error.is_some());
    }
}
