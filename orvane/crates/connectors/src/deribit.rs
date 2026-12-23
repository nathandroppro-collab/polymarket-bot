//! Options de Deribit : données publiques, sans clé.
//!
//! Documentation : <https://docs.deribit.com/>. Comme elle le demande, ce qui change sans
//! cesse arrive en flux (`trades.option.BTC.100ms`, `markprice.options.btc_usd`,
//! `deribit_price_index.btc_usd`). Les requêtes servent aux instantanés et au passé :
//! `public/get_book_summary_by_currency`, `public/get_last_trades_by_currency_and_time`,
//! `public/get_volatility_index_data`, `public/get_tradingview_chart_data`.
//!
//! Rien n'est demandé tant qu'aucun écran d'options n'est ouvert : la première lecture ouvre
//! le flux, une minute sans lecture le ferme.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use orvane_core::now_ns;
use reqwest_websocket::{CloseCode, Message, Upgrade, WebSocket};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::json;
use serde_json::value::RawValue;
use tokio::sync::Notify;
use tokio::task::JoinSet;
use tokio::time::{Instant, interval, sleep, timeout};

use crate::{backoff, explain};

const REST: &str = "https://www.deribit.com/api/v2/public";
const STREAM: &str = "https://www.deribit.com/ws/api/v2";
const TIMEOUT: Duration = Duration::from_secs(15);
/// Offres, volumes et positions de toute la chaîne ; le reste arrive en flux.
const CHAIN_EVERY: Duration = Duration::from_secs(15);
const PAST_EVERY: Duration = Duration::from_secs(600);
const AFTER_ERROR: Duration = Duration::from_secs(10);
const PAGE_PAUSE: Duration = Duration::from_millis(100);
const PAGE: usize = 1000;
const MOST_PAGES: usize = 40;
const DAY_MS: i64 = 86_400_000;
/// Un bloc peut être publié en retard, avec son heure d'origine : après une coupure, la fin
/// de la liste est redemandée sur cette durée.
const LATE_MS: i64 = 15 * 60_000;
/// Les options expirent à 8 h UTC.
const EXPIRY_MS: i64 = 8 * 3_600_000;
/// Sans lecture pendant ce temps, le flux se ferme.
const IDLE: Duration = Duration::from_secs(60);
/// La bourse envoie les prix de référence chaque seconde : au-delà, la liaison est morte.
const SILENCE: Duration = Duration::from_secs(15);
/// Une liaison plus courte compte comme un échec : l'attente continue de croître.
const STABLE: Duration = Duration::from_secs(60);
const HEARTBEAT_S: u8 = 30;

#[derive(Debug, thiserror::Error)]
enum Error {
    #[error("réseau")]
    Http(#[source] reqwest::Error),
    #[error("liaison coupée")]
    WebSocket(#[from] reqwest_websocket::Error),
    #[error("message illisible : {0}")]
    Json(#[from] serde_json::Error),
    #[error("Deribit limite les demandes")]
    RateLimited,
    #[error("Deribit : {0}")]
    Refused(String),
    #[error("délai dépassé")]
    Timeout,
    #[error("aucun message depuis {} s", SILENCE.as_secs())]
    Silence,
    #[error("liaison fermée par la bourse")]
    Closed,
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
    pub const ALL: [Self; 2] = [Self::Btc, Self::Eth];

    pub const fn code(self) -> &'static str {
        match self {
            Self::Btc => "BTC",
            Self::Eth => "ETH",
        }
    }
    /// Exécutions, prix de référence de toute la chaîne, prix de l'indice.
    fn channels(self) -> [String; 3] {
        let index = format!("{}_usd", self.code().to_lowercase());
        [
            format!("trades.option.{}.100ms", self.code()),
            format!("markprice.options.{index}"),
            format!("deribit_price_index.{index}"),
        ]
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
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Contract {
    pub name: String,
    pub expiry: f64,
    pub strike: f64,
    pub call: bool,
    pub bid: Option<f64>,
    pub ask: Option<f64>,
    pub mark: f64,
    pub iv: f64,
    /// Contrats ouverts il y a 8 heures : Deribit les publie toujours avec ce retard.
    pub open: f64,
    /// Contrats échangés sur 24 heures.
    pub volume: f64,
    /// Prix à terme de l'échéance.
    pub forward: f64,
}

/// Une exécution. `order` numérote les arrivées.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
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

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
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
    Chain(Reply<Chain>),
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
            Err(e) => reply.error = Some(explain(&e)),
        }
        self.next = Some(Instant::now() + wait);
    }
}
/// Ce que le flux tient à jour pour une monnaie.
#[derive(Default)]
struct Live {
    /// Dernière lecture par un écran.
    read: Option<Instant>,
    prints: Prints,
    /// Exécutions arrivées pendant la lecture du passé.
    held: Option<Vec<Trade>>,
    /// Prix et volatilité de référence, par contrat ; vide sans liaison.
    marks: HashMap<String, (f64, f64)>,
    index: Option<f64>,
    received_ms: f64,
    error: Option<String>,
}
impl Live {
    fn add(&mut self, mut new: Vec<Trade>) {
        let known: HashSet<&str> = self.prints.prints.iter().map(|p| p.id.as_str()).collect();
        new.retain(|t| !known.contains(t.trade_id.as_str()));
        new.sort_by(|a, b| (a.timestamp, &a.trade_id).cmp(&(b.timestamp, &b.trade_id)));
        new.dedup_by(|a, b| a.trade_id == b.trade_id);
        for t in new {
            if let Some(p) = t.print(self.prints.last + 1) {
                self.prints.last += 1;
                self.prints.prints.push_back(p);
            }
        }
        let limit = now_ms() - DAY_MS as f64;
        self.prints.prints.retain(|p| p.ms >= limit);
        self.prints.since = self.prints.since.max(limit);
    }
    fn arrive(&mut self, new: Vec<Trade>) {
        match &mut self.held {
            Some(held) => held.extend(new),
            None => self.add(new),
        }
    }
    /// Début de ce qui manque.
    fn missing_since(&self) -> i64 {
        let day = now_ms() as i64 - DAY_MS;
        let last = self.prints.prints.iter().map(|p| p.ms as i64).max();
        last.map_or(day, |last| day.max(last - LATE_MS))
    }
    fn fill(&mut self, past: Day) {
        if self.prints.prints.is_empty() || !past.whole {
            self.prints.since = past.since as f64;
        }
        let mut new = past.trades;
        new.extend(self.held.take().unwrap_or_default());
        self.add(new);
        self.received_ms = now_ms();
        self.error = None;
    }
    fn refresh(&self, chain: &mut Chain) {
        chain.index = self.index.unwrap_or(chain.index);
        for c in &mut chain.contracts {
            if let Some(&(mark, iv)) = self.marks.get(&c.name) {
                (c.mark, c.iv) = (mark, iv);
            }
        }
    }
    fn cut(&mut self) {
        self.marks.clear();
        self.index = None;
        self.held = None;
    }
}
/// Exécutions passées, de `since` à maintenant.
struct Day {
    trades: Vec<Trade>,
    since: i64,
    /// Faux si la période demandée était trop longue : il en manque le début.
    whole: bool,
}

#[derive(Default)]
struct Desk {
    chain: tokio::sync::Mutex<Kept<Chain>>,
    past: tokio::sync::Mutex<Kept<Past>>,
    live: Mutex<Live>,
}
#[derive(Default)]
struct Hub {
    http: OnceLock<reqwest::Client>,
    btc: Desk,
    eth: Desk,
    running: Mutex<bool>,
    /// Une monnaie vient d'être demandée.
    wanted: Notify,
}
#[derive(Default, Clone)]
pub struct Deribit(Arc<Hub>);

fn now_ms() -> f64 {
    (now_ns() / 1_000_000) as f64
}
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Deribit {
    /// Chaîne du moment et transactions depuis `since_ms`, chacune avec son identifiant, demandées
    /// une fois, sans ouvrir de flux. Rend aussi l'heure à partir de laquelle il n'en manque
    /// aucune.
    pub async fn record(
        &self,
        currency: Currency,
        since_ms: i64,
    ) -> Result<(Chain, i64, Vec<(String, Print)>), String> {
        let hub = &self.0;
        let read = async {
            let chain = hub.chain(currency).await?;
            let day = hub.day(currency, since_ms).await?;
            let prints = day.trades.into_iter().filter_map(|t| t.print(0));
            let prints = prints.map(|p| (p.id.clone(), p)).collect();
            Ok::<_, Error>((chain, day.since, prints))
        };
        read.await.map_err(|e| explain(&e))
    }
    /// Indice de volatilité et clôtures jusqu'à un instant passé.
    pub async fn past_until(&self, currency: Currency, end_ms: i64) -> Result<Past, String> {
        let past = self.0.past(currency, end_ms).await;
        past.map_err(|e| explain(&e))
    }

    pub async fn ask(&self, query: Query) -> Answer {
        let hub = &self.0;
        match query {
            Query::Chain { currency } => {
                hub.want(currency);
                let desk = hub.desk(currency);
                let mut kept = desk.chain.lock().await;
                if kept.due() {
                    let chain = hub.chain(currency).await;
                    kept.settle(chain, CHAIN_EVERY);
                }
                let mut reply = (*kept.reply).clone();
                lock(&desk.live).refresh(&mut reply.data);
                Answer::Chain(reply)
            }
            Query::Trades { currency, after } => {
                hub.want(currency);
                let live = lock(&hub.desk(currency).live);
                let new = live.prints.prints.iter().filter(|p| p.order > after);
                Answer::Trades(Reply {
                    received_ms: live.received_ms,
                    error: live.error.clone(),
                    data: Prints {
                        since: live.prints.since,
                        last: live.prints.last,
                        prints: new.cloned().collect(),
                    },
                })
            }
            Query::Past { currency } => {
                let mut kept = hub.desk(currency).past.lock().await;
                if kept.due() {
                    let past = hub.past(currency, now_ns() / 1_000_000).await;
                    kept.settle(past, PAST_EVERY);
                }
                Answer::Past(Arc::clone(&kept.reply))
            }
        }
    }
}

impl Hub {
    const fn desk(&self, currency: Currency) -> &Desk {
        match currency {
            Currency::Btc => &self.btc,
            Currency::Eth => &self.eth,
        }
    }

    /// Un écran lit cette monnaie : le flux doit la suivre.
    fn want(self: &Arc<Self>, currency: Currency) {
        let before = lock(&self.desk(currency).live).read.replace(Instant::now());
        let mut running = lock(&self.running);
        if !*running {
            *running = true;
            tokio::spawn(Arc::clone(self).follow());
        } else if before.is_none() {
            self.wanted.notify_one();
        }
    }
    /// Monnaies encore lues ; les autres sont oubliées.
    fn read_lately(&self) -> Vec<Currency> {
        let lately = |c: &Currency| {
            let mut live = lock(&self.desk(*c).live);
            live.read = live.read.filter(|t| t.elapsed() < IDLE);
            live.read.is_some()
        };
        Currency::ALL.into_iter().filter(lately).collect()
    }

    /// Tourne tant qu'un écran lit des options, en se reconnectant seul.
    async fn follow(self: Arc<Self>) {
        let mut failures = 0;
        loop {
            let start = Instant::now();
            let end = self.session().await;
            for c in Currency::ALL {
                let mut live = lock(&self.desk(c).live);
                live.cut();
                if let Err(e) = &end {
                    live.error = Some(explain(e));
                }
            }
            if end.is_err() {
                failures = if start.elapsed() > STABLE {
                    0
                } else {
                    failures + 1
                };
                sleep(backoff(failures)).await;
            }
            let mut running = lock(&self.running);
            if self.read_lately().is_empty() {
                *running = false;
                return;
            }
        }
    }

    /// Une liaison, jusqu'à ce que plus aucun écran ne la lise.
    async fn session(self: &Arc<Self>) -> Result<(), Error> {
        let connect = async {
            let request = self.http()?.get(STREAM).upgrade();
            Ok::<_, Error>(request.send().await?.into_websocket().await?)
        };
        let mut ws = timeout(TIMEOUT, connect)
            .await
            .map_err(|_| Error::Timeout)??;
        let beat = json!({ "interval": HEARTBEAT_S });
        call(&mut ws, Call::Heartbeat, beat).await?;

        let mut followed: Vec<Currency> = Vec::new();
        let mut past = JoinSet::new();
        let mut heard = Instant::now();
        let mut tick = interval(Duration::from_secs(1));
        loop {
            let read = self.read_lately();
            if read.is_empty() {
                // La liaison est abandonnée de toute façon.
                let _ = timeout(TIMEOUT, ws.close(CloseCode::Normal, None)).await;
                return Ok(());
            }
            for &c in &read {
                if !followed.contains(&c) {
                    lock(&self.desk(c).live).held = Some(Vec::new());
                    let channels = json!({ "channels": c.channels() });
                    call(&mut ws, Call::Subscribe(c), channels).await?;
                }
            }
            for &c in &followed {
                if !read.contains(&c) {
                    lock(&self.desk(c).live).cut();
                    let channels = json!({ "channels": c.channels() });
                    call(&mut ws, Call::Unsubscribe, channels).await?;
                }
            }
            followed = read;

            tokio::select! {
                message = ws.next() => {
                    let text = match message.ok_or(Error::Closed)?? {
                        Message::Text(text) => text,
                        Message::Close { .. } => return Err(Error::Closed),
                        _ => continue,
                    };
                    heard = Instant::now();
                    match hear(&text)? {
                        Heard::Subscribed(c) => {
                            let hub = Arc::clone(self);
                            let since = lock(&self.desk(c).live).missing_since();
                            past.spawn(async move { (c, hub.day(c, since).await) });
                        }
                        Heard::Trades(c, trades) => lock(&self.desk(c).live).arrive(trades),
                        Heard::Marks(c, marks) => lock(&self.desk(c).live).marks.extend(marks),
                        Heard::Index(c, price) => lock(&self.desk(c).live).index = Some(price),
                        Heard::Test => call(&mut ws, Call::Test, json!({})).await?,
                        Heard::Other => {}
                    }
                    for &c in &followed {
                        let mut live = lock(&self.desk(c).live);
                        if live.held.is_none() {
                            live.received_ms = now_ms();
                        }
                    }
                }
                Some(Ok((c, day))) = past.join_next() => lock(&self.desk(c).live).fill(day?),
                () = self.wanted.notified() => {}
                _ = tick.tick() => {
                    if heard.elapsed() > SILENCE {
                        return Err(Error::Silence);
                    }
                }
            }
        }
    }

    fn http(&self) -> Result<&reqwest::Client, Error> {
        if let Some(http) = self.http.get() {
            return Ok(http);
        }
        let http = reqwest::Client::builder()
            .user_agent(concat!("orvane/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(TIMEOUT)
            .http1_only()
            .build()?;
        Ok(self.http.get_or_init(|| http))
    }

    async fn get<T: DeserializeOwned>(
        &self,
        method: &str,
        query: &[(&str, &str)],
    ) -> Result<T, Error> {
        #[derive(Deserialize)]
        struct Envelope<T> {
            result: Option<T>,
            error: Option<Failure>,
        }
        let r = self
            .http()?
            .get(format!("{REST}/{method}"))
            .query(query)
            .timeout(TIMEOUT)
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

    /// Du plus récent au plus ancien : une période trop longue perd son début, et le dit.
    async fn day(&self, currency: Currency, start: i64) -> Result<Day, Error> {
        let mut trades: Vec<Trade> = Vec::new();
        let mut end = now_ms() as i64 + 60_000;
        for page in 0..MOST_PAGES {
            if page > 0 {
                sleep(PAGE_PAUSE).await;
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
            trades.extend(answer.trades);
            match oldest {
                // La page suivante reprend cette milliseconde : les doublons sont écartés après.
                Some(t) if answer.has_more => end = if t == end { t - 1 } else { t },
                _ => {
                    return Ok(Day {
                        trades,
                        since: start,
                        whole: true,
                    });
                }
            }
        }
        Ok(Day {
            trades,
            since: end,
            whole: false,
        })
    }

    async fn past(&self, currency: Currency, now: i64) -> Result<Past, Error> {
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
struct Failure {
    message: String,
}

/// Demandes sur la liaison ; leur numéro revient avec la réponse.
#[derive(Clone, Copy)]
enum Call {
    Heartbeat,
    Subscribe(Currency),
    Unsubscribe,
    Test,
}
impl Call {
    const fn id(self) -> u8 {
        match self {
            Self::Subscribe(Currency::Btc) => 1,
            Self::Subscribe(Currency::Eth) => 2,
            Self::Heartbeat => 3,
            Self::Unsubscribe => 4,
            Self::Test => 5,
        }
    }
    const fn method(self) -> &'static str {
        match self {
            Self::Heartbeat => "public/set_heartbeat",
            Self::Subscribe(_) => "public/subscribe",
            Self::Unsubscribe => "public/unsubscribe",
            Self::Test => "public/test",
        }
    }
}
async fn call(ws: &mut WebSocket, call: Call, params: serde_json::Value) -> Result<(), Error> {
    let text = json!({
        "jsonrpc": "2.0",
        "id": call.id(),
        "method": call.method(),
        "params": params,
    });
    let sent = timeout(TIMEOUT, ws.send(Message::Text(text.to_string()))).await;
    Ok(sent.map_err(|_| Error::Timeout)??)
}

enum Heard {
    Subscribed(Currency),
    Trades(Currency, Vec<Trade>),
    /// Contrat, prix et volatilité en %.
    Marks(Currency, Vec<(String, (f64, f64))>),
    Index(Currency, f64),
    /// La bourse vérifie que la liaison vit : elle attend une réponse.
    Test,
    Other,
}
fn hear(text: &str) -> Result<Heard, Error> {
    #[derive(Deserialize)]
    struct Envelope<'a> {
        id: Option<u8>,
        #[serde(borrow)]
        result: Option<&'a RawValue>,
        error: Option<Failure>,
        #[serde(borrow)]
        params: Option<Params<'a>>,
    }
    #[derive(Deserialize)]
    struct Params<'a> {
        channel: Option<&'a str>,
        r#type: Option<&'a str>,
        #[serde(borrow)]
        data: Option<&'a RawValue>,
    }
    #[derive(Deserialize)]
    struct Mark {
        instrument_name: String,
        mark_price: Option<f64>,
        /// Fraction : 0,72 pour 72 %.
        iv: Option<f64>,
    }
    #[derive(Deserialize)]
    struct Index {
        price: f64,
    }
    let e: Envelope = serde_json::from_str(text)?;
    if let Some(e) = e.error {
        return Err(Error::Refused(e.message));
    }
    if let (Some(id), Some(result)) = (e.id, e.result) {
        let subscribed = |c: &Currency| Call::Subscribe(*c).id() == id;
        let Some(c) = Currency::ALL.into_iter().find(subscribed) else {
            return Ok(Heard::Other);
        };
        // Un canal refusé manque dans la réponse, sans autre explication.
        let accepted: Vec<String> = serde_json::from_str(result.get())?;
        return match c.channels().iter().find(|name| !accepted.contains(name)) {
            Some(name) => Err(Error::Refused(format!("abonnement refusé, {name}"))),
            None => Ok(Heard::Subscribed(c)),
        };
    }
    let Some(params) = e.params else {
        return Ok(Heard::Other);
    };
    let (Some(channel), Some(data)) = (params.channel, params.data) else {
        return Ok(match params.r#type {
            Some("test_request") => Heard::Test,
            _ => Heard::Other,
        });
    };
    let data = data.get();
    for c in Currency::ALL {
        let [trades, marks, index] = c.channels();
        if channel == trades {
            return Ok(Heard::Trades(c, serde_json::from_str(data)?));
        }
        if channel == marks {
            let marks: Vec<Mark> = serde_json::from_str(data)?;
            let known = marks.into_iter().filter_map(|m| {
                let iv = m.iv.filter(|v| *v > 0.0)?;
                Some((m.instrument_name, (m.mark_price?, iv * 100.0)))
            });
            return Ok(Heard::Marks(c, known.collect()));
        }
        if channel == index {
            let index: Index = serde_json::from_str(data)?;
            return Ok(Heard::Index(c, index.price));
        }
    }
    Ok(Heard::Other)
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

    // Messages reçus de la bourse le 22 décembre 2026.
    const TRADE: &str = r#"{"jsonrpc":"2.0","method":"subscription","params":{"channel":"trades.option.BTC.100ms","data":[{"timestamp":1797956445974,"iv":72.3,"price":0.029,"direction":"buy","index_price":45342.08,"instrument_name":"BTC-26FEB27-35000-P","trade_seq":559,"amount":1.0,"mark_price":0.02887705,"tick_direction":2,"starbase_match_id":261166081136144384,"trade_id":"495713147","contracts":1.0,"starbase_timestamp":1797956445974029512}]}}"#;
    const MARKS: &str = r#"{"jsonrpc":"2.0","method":"subscription","params":{"channel":"markprice.options.eth_usd","data":[{"timestamp":1797956441926,"iv":0.6591,"instrument_name":"ETH-26FEB27-1500-C","mark_price":0.1036},{"timestamp":1797956441926,"iv":0.0,"instrument_name":"ETH-29JAN27-1400-P","mark_price":0.0628}]}}"#;
    const INDEX: &str = r#"{"jsonrpc":"2.0","method":"subscription","params":{"channel":"deribit_price_index.btc_usd","data":{"timestamp":1797956441051,"price":45336.19,"index_name":"btc_usd"}}}"#;
    const TEST: &str = r#"{"params":{"type":"test_request"},"method":"heartbeat","jsonrpc":"2.0"}"#;
    const ACCEPTED: &str = r#"{"jsonrpc":"2.0","id":2,"result":["trades.option.ETH.100ms","markprice.options.eth_usd","deribit_price_index.eth_usd"],"usIn":1797956441924771,"usOut":1797956441925456,"usDiff":685,"testnet":false}"#;

    #[test]
    fn stream_messages_are_read() {
        let Ok(Heard::Trades(Currency::Btc, t)) = hear(TRADE) else {
            panic!("exécutions attendues");
        };
        let p = t.into_iter().next().and_then(|t| t.print(7)).unwrap();
        assert_eq!(
            (p.order, p.ms, p.strike),
            (7, 1_797_956_445_974.0, 35_000.0)
        );
        assert_eq!((p.call, p.bought, p.price), (false, true, 0.029));
        assert_eq!((p.iv, p.index, p.block), (72.3, 45_342.08, false));
        let Ok(Heard::Marks(Currency::Eth, marks)) = hear(MARKS) else {
            panic!("prix de référence attendus");
        };
        // La volatilité arrive en fraction ; à zéro, elle n'existe pas.
        assert_eq!(marks.len(), 1);
        assert_eq!(marks[0].0, "ETH-26FEB27-1500-C");
        assert_eq!(marks[0].1.0, 0.1036);
        assert!((marks[0].1.1 - 65.91).abs() < 1e-9);
        assert!(matches!(hear(INDEX), Ok(Heard::Index(Currency::Btc, p)) if p == 45_336.19));
        assert!(matches!(hear(TEST), Ok(Heard::Test)));
        assert!(matches!(
            hear(ACCEPTED),
            Ok(Heard::Subscribed(Currency::Eth))
        ));
        let short = ACCEPTED.replace(r#""markprice.options.eth_usd","#, "");
        assert!(matches!(hear(&short), Err(Error::Refused(_))));
        let refused =
            r#"{"jsonrpc":"2.0","id":1,"error":{"code":10028,"message":"too_many_requests"}}"#;
        assert!(matches!(hear(refused), Err(Error::Refused(m)) if m == "too_many_requests"));
        let beat = r#"{"jsonrpc":"2.0","id":3,"result":"ok"}"#;
        assert!(matches!(hear(beat), Ok(Heard::Other)));
    }

    fn trade(id: &str, ago_ms: i64) -> Trade {
        Trade {
            trade_id: id.into(),
            timestamp: now_ms() as i64 - ago_ms,
            instrument_name: "BTC-26MAR27-90-C".into(),
            direction: "sell".into(),
            price: 0.01,
            mark_price: None,
            amount: 1.0,
            iv: None,
            index_price: 100.0,
            block_trade_id: None,
            combo_trade_id: None,
            liquidation: None,
        }
    }
    fn ids(live: &Live) -> Vec<(u64, &str)> {
        let prints = live.prints.prints.iter();
        prints.map(|p| (p.order, p.id.as_str())).collect()
    }

    #[test]
    fn the_past_and_the_stream_join_without_loss_or_double() {
        let day = |trades, whole| Day {
            trades,
            since: now_ms() as i64 - DAY_MS,
            whole,
        };
        let mut live = Live {
            held: Some(Vec::new()),
            ..Live::default()
        };
        // Pendant la lecture du passé, le flux attend : l'ordre d'arrivée reste celui du temps.
        live.arrive(vec![trade("c", 1000), trade("d", 500)]);
        assert_eq!((live.prints.last, live.received_ms), (0, 0.0));
        live.fill(day(
            vec![trade("c", 1000), trade("b", 2000), trade("a", 9000)],
            true,
        ));
        assert_eq!(ids(&live), [(1, "a"), (2, "b"), (3, "c"), (4, "d")]);
        assert!(live.received_ms > 0.0);

        // Un bloc publié en retard garde son heure et prend le numéro suivant.
        live.arrive(vec![trade("late", 7000), trade("d", 500)]);
        assert_eq!(live.prints.last, 5);
        assert_eq!(ids(&live)[4], (5, "late"));

        // Après une coupure, seul ce qui manque s'ajoute, et l'erreur disparaît.
        live.error = Some("coupure".into());
        assert!(live.missing_since() < now_ms() as i64 - LATE_MS);
        live.held = Some(vec![trade("f", 10)]);
        live.fill(day(vec![trade("d", 500), trade("e", 100)], true));
        assert_eq!(ids(&live)[5..], [(6, "e"), (7, "f")]);
        assert_eq!(live.error, None);
    }

    #[test]
    fn only_the_last_day_is_kept() {
        let mut live = Live::default();
        live.prints.since = now_ms() - 2.0 * DAY_MS as f64;
        live.add(vec![trade("old", DAY_MS + 1000), trade("new", 1000)]);
        assert_eq!(ids(&live), [(2, "new")]);
        assert!(now_ms() - live.prints.since <= DAY_MS as f64 + 1000.0);
    }

    #[test]
    fn the_stream_refreshes_the_snapshot() {
        let summary = Summary {
            instrument_name: "ETH-26FEB27-1500-C".into(),
            bid_price: Some(0.1),
            ask_price: Some(0.11),
            mark_price: Some(0.1),
            mark_iv: Some(60.0),
            open_interest: Some(5.0),
            volume: None,
            underlying_price: Some(1600.0),
            estimated_delivery_price: Some(1590.0),
        };
        let mut c = chain(vec![summary]);
        let mut live = Live::default();
        live.refresh(&mut c);
        assert_eq!((c.index, c.contracts[0].mark), (1590.0, 0.1));
        let Ok(Heard::Marks(_, marks)) = hear(MARKS) else {
            panic!("prix de référence attendus");
        };
        live.marks.extend(marks);
        live.index = Some(1595.0);
        live.refresh(&mut c);
        assert_eq!((c.index, c.contracts[0].mark), (1595.0, 0.1036));
        assert!((c.contracts[0].iv - 65.91).abs() < 1e-9);
        // Sans liaison, le dernier instantané fait foi.
        live.cut();
        assert!(live.marks.is_empty() && live.index.is_none());
    }
}
