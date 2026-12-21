//! Données publiques de Binance au comptant, sans clé.
//!
//! Documentation : <https://github.com/binance/binance-spot-api-docs>
//! (`faqs/market_data_only.md`, `web-socket-streams.md`, `rest-api.md`).

use std::collections::HashMap;
use std::time::Duration;

use crossbeam_channel::Sender;
use futures_util::StreamExt;
use orvane_core::{
    Aggressor, Bar, BookDelta, BookSnapshot, ConnectionState, Event, Gap, Instrument, InstrumentId,
    Interval, Level, Meta, Price, Qty, Quality, Scale, ScaleError, Source, Stream, Trade, now_ns,
};
use reqwest_websocket::{Message, Upgrade};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use tokio::sync::mpsc;
use tokio::task::JoinSet;
use tokio::time::{Instant, sleep, timeout};

use crate::sync::{BookSync, Step};

const REST: &str = "https://data-api.binance.vision/api/v3";
const STREAM: &str = "https://data-stream.binance.vision/stream";
const SNAPSHOT_LEVELS: &str = "5000";
const HISTORY_BARS: &str = "1000";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Une liaison plus courte compte comme un échec : l'attente continue de croître.
const STABLE: Duration = Duration::from_secs(60);
/// Binance envoie un ping toutes les 20 s : au-delà, la liaison est morte.
const SILENCE: Duration = Duration::from_secs(30);
const MAX_BACKOFF_S: f64 = 60.0;
const SOURCE: Source = Source::BinanceSpot;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("réseau : {0}")]
    Http(#[source] reqwest::Error),
    #[error("WebSocket : {0}")]
    WebSocket(#[from] reqwest_websocket::Error),
    #[error("message illisible : {0}")]
    Json(#[from] serde_json::Error),
    #[error("nombre inattendu : {0}")]
    Number(#[from] ScaleError),
    #[error("la bourse demande d'attendre {seconds} s")]
    RateLimited { seconds: u64 },
    #[error("délai dépassé")]
    Timeout,
    #[error("aucun message depuis 30 s")]
    Silence,
    #[error("liaison fermée par la bourse")]
    Closed,
    #[error("instrument inconnu : {0}")]
    UnknownSymbol(String),
}

impl From<reqwest::Error> for Error {
    /// L'adresse complète rendrait le message illisible dans un panneau.
    fn from(e: reqwest::Error) -> Self {
        Self::Http(e.without_url())
    }
}

pub fn client() -> Result<reqwest::Client, Error> {
    Ok(reqwest::Client::builder()
        .user_agent(concat!("orvane/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(CONNECT_TIMEOUT)
        .http1_only()
        .build()?)
}

async fn get<T: DeserializeOwned>(
    http: &reqwest::Client,
    path: &str,
    query: &[(&str, &str)],
) -> Result<T, Error> {
    let response = http
        .get(format!("{REST}/{path}"))
        .query(query)
        .timeout(Duration::from_secs(15))
        .send()
        .await?;
    // 429 : trop de requêtes. 418 : adresse bloquée pour avoir insisté.
    if matches!(response.status().as_u16(), 418 | 429) {
        let wait = response.headers().get("retry-after");
        let seconds = wait.and_then(|v| v.to_str().ok()?.parse().ok());
        return Err(Error::RateLimited {
            seconds: seconds.unwrap_or(60),
        });
    }
    Ok(response.error_for_status()?.json().await?)
}

/// Répète une requête jusqu'au succès, sans couper le flux en direct.
async fn persist<T, F: Future<Output = Result<T, Error>>>(request: impl Fn() -> F) -> T {
    let mut failures = 1;
    loop {
        match request().await {
            Ok(value) => return value,
            Err(Error::RateLimited { seconds }) => {
                sleep(Duration::from_secs(seconds) + backoff(1)).await;
            }
            Err(_) => sleep(backoff(failures)).await,
        }
        failures += 1;
    }
}

/// Lit les pas de prix et de quantité publiés par la bourse.
pub async fn instruments(
    http: &reqwest::Client,
    symbols: &[&str],
) -> Result<Vec<Instrument>, Error> {
    #[derive(Deserialize)]
    struct Info {
        symbols: Vec<Symbol>,
    }
    #[derive(Deserialize)]
    struct Symbol {
        symbol: String,
        filters: Vec<Filter>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Filter {
        filter_type: String,
        tick_size: Option<String>,
        step_size: Option<String>,
    }
    let list = serde_json::to_string(symbols)?;
    let info: Info = get(http, "exchangeInfo", &[("symbols", &list)]).await?;
    symbols
        .iter()
        .enumerate()
        .map(|(i, wanted)| {
            let unknown = || Error::UnknownSymbol((*wanted).to_owned());
            let s = info.symbols.iter().find(|s| s.symbol == *wanted);
            let filters = &s.ok_or_else(unknown)?.filters;
            let find = |kind: &str| filters.iter().find(|f| f.filter_type == kind);
            let tick = find("PRICE_FILTER").and_then(|f| f.tick_size.as_deref());
            let step = find("LOT_SIZE").and_then(|f| f.step_size.as_deref());
            Ok(Instrument {
                id: InstrumentId(i as u32),
                source: SOURCE,
                symbol: (*wanted).to_owned(),
                price: Scale::from_step(tick.ok_or_else(unknown)?)?,
                qty: Scale::from_step(step.ok_or_else(unknown)?)?,
            })
        })
        .collect()
}

type RawLevel<'a> = (&'a str, &'a str);

#[derive(Deserialize)]
struct Envelope<'a> {
    #[serde(borrow)]
    data: Data<'a>,
}

#[derive(Deserialize)]
#[serde(tag = "e")]
enum Data<'a> {
    #[serde(rename = "trade")]
    Trade {
        s: &'a str,
        t: u64,
        p: &'a str,
        q: &'a str,
        #[serde(rename = "T")]
        time: i64,
        m: bool,
    },
    #[serde(rename = "depthUpdate")]
    Depth {
        s: &'a str,
        #[serde(rename = "E")]
        time: i64,
        #[serde(rename = "U")]
        first: u64,
        u: u64,
        #[serde(borrow)]
        b: Vec<RawLevel<'a>>,
        #[serde(borrow)]
        a: Vec<RawLevel<'a>>,
    },
    #[serde(rename = "kline")]
    Kline {
        s: &'a str,
        #[serde(rename = "E")]
        time: i64,
        #[serde(borrow)]
        k: Kline<'a>,
    },
    #[serde(rename = "serverShutdown")]
    Shutdown,
}

#[derive(Deserialize)]
struct Kline<'a> {
    t: i64,
    i: &'a str,
    #[serde(rename = "L")]
    last_trade: i64,
    o: &'a str,
    h: &'a str,
    l: &'a str,
    c: &'a str,
    v: &'a str,
    #[serde(rename = "V")]
    taker_buy: &'a str,
    n: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Depth {
    last_update_id: u64,
    bids: Vec<(String, String)>,
    asks: Vec<(String, String)>,
}

fn levels<S: AsRef<str>>(i: &Instrument, raw: &[(S, S)]) -> Result<Vec<Level>, ScaleError> {
    raw.iter()
        .map(|(p, q)| {
            Ok(Level {
                price: Price(i.price.parse(p.as_ref())?),
                qty: Qty(i.qty.parse(q.as_ref())?),
            })
        })
        .collect()
}

fn meta(i: &Instrument, ts_exchange_ns: i64, ts_received_ns: i64, sequence: u64) -> Meta {
    Meta {
        instrument: i.id,
        source: SOURCE,
        ts_exchange_ns,
        ts_received_ns,
        sequence,
        quality: Quality::Live,
    }
}

/// `None` : message sans donnée utile. L'erreur `Closed` annonce un arrêt du serveur.
fn parse(
    text: &str,
    received: i64,
    instruments: &HashMap<String, Instrument>,
) -> Result<Option<Event>, Error> {
    const US: i64 = 1000;
    let find = |s: &str| {
        instruments
            .get(s)
            .ok_or_else(|| Error::UnknownSymbol(s.to_owned()))
    };
    let envelope: Envelope = serde_json::from_str(text)?;
    Ok(Some(match envelope.data {
        Data::Trade {
            s,
            t,
            p,
            q,
            time,
            m,
        } => {
            let i = find(s)?;
            Event::Trade(Trade {
                meta: meta(i, time * US, received, t),
                price: Price(i.price.parse(p)?),
                qty: Qty(i.qty.parse(q)?),
                // « m » : l'acheteur était l'ordre passif, donc le vendeur est l'agresseur.
                aggressor: if m { Aggressor::Sell } else { Aggressor::Buy },
            })
        }
        Data::Depth {
            s,
            time,
            first,
            u,
            b,
            a,
        } => {
            let i = find(s)?;
            Event::BookDelta(BookDelta {
                meta: meta(i, time * US, received, u),
                first_sequence: first,
                bids: levels(i, &b)?,
                asks: levels(i, &a)?,
            })
        }
        Data::Kline { s, time, k } => {
            let i = find(s)?;
            let (Some(interval), Ok(last)) =
                (Interval::from_code(k.i), u64::try_from(k.last_trade))
            else {
                return Ok(None); // aucune transaction dans cette barre
            };
            let buy = i.qty.parse(k.taker_buy)?;
            Event::Bar(Bar {
                meta: meta(i, time * US, received, last),
                interval,
                start_ns: interval.start_of(k.t * US),
                open: Price(i.price.parse(k.o)?),
                high: Price(i.price.parse(k.h)?),
                low: Price(i.price.parse(k.l)?),
                close: Price(i.price.parse(k.c)?),
                buy: Qty(buy),
                sell: Qty(i.qty.parse(k.v)? - buy),
                trades: k.n,
            })
        }
        Data::Shutdown => return Err(Error::Closed),
    }))
}

pub async fn snapshot(http: &reqwest::Client, i: &Instrument) -> Result<BookSnapshot, Error> {
    let query = [("symbol", i.symbol.as_str()), ("limit", SNAPSHOT_LEVELS)];
    let d: Depth = get(http, "depth", &query).await?;
    let now = now_ns();
    Ok(BookSnapshot {
        meta: meta(i, now, now, d.last_update_id),
        bids: levels(i, &d.bids)?,
        asks: levels(i, &d.asks)?,
    })
}

/// Barres closes. La barre en cours est écartée : elle arrive par le flux.
async fn history(
    http: &reqwest::Client,
    i: &Instrument,
    interval: Interval,
) -> Result<Vec<Bar>, Error> {
    // Ouverture, o, h, l, c, volume, clôture, volume coté, transactions, achats agressifs…
    type Row = (
        i64,
        String,
        String,
        String,
        String,
        String,
        i64,
        String,
        u64,
        String,
        String,
        String,
    );
    let query = [
        ("symbol", i.symbol.as_str()),
        ("interval", interval.code()),
        ("limit", HISTORY_BARS),
    ];
    let rows: Vec<Row> = get(http, "klines", &query).await?;
    let now = now_ns();
    let current = interval.start_of(now);
    let mut bars = Vec::with_capacity(rows.len());
    for r in &rows {
        let start_ns = r.0 * 1_000_000;
        if start_ns >= current {
            continue;
        }
        let buy = i.qty.parse_nearest(&r.9)?;
        bars.push(Bar {
            meta: meta(i, r.6 * 1_000_000, now, 0),
            interval,
            start_ns,
            open: Price(i.price.parse_nearest(&r.1)?),
            high: Price(i.price.parse_nearest(&r.2)?),
            low: Price(i.price.parse_nearest(&r.3)?),
            close: Price(i.price.parse_nearest(&r.4)?),
            buy: Qty(buy),
            sell: Qty(i.qty.parse_nearest(&r.5)? - buy),
            trades: r.8,
        });
    }
    Ok(bars)
}

/// Le destinataire a disparu : l'application se ferme.
struct Stopped;

enum End {
    Stopped,
    Failed(Error),
}
impl From<Stopped> for End {
    fn from(_: Stopped) -> Self {
        Self::Stopped
    }
}
impl<E: Into<Error>> From<E> for End {
    fn from(e: E) -> Self {
        Self::Failed(e.into())
    }
}

fn send(tx: &Sender<Event>, e: Event) -> Result<(), Stopped> {
    tx.send(e).map_err(|_| Stopped)
}

/// Tourne jusqu'à ce que le destinataire disparaisse, en se reconnectant seul.
/// `resync` reçoit les instruments dont le carnet doit repartir d'un instantané.
pub async fn run(
    http: reqwest::Client,
    symbols: &[&str],
    tx: Sender<Event>,
    mut resync: mpsc::UnboundedReceiver<InstrumentId>,
) {
    let mut failures = 0;
    let mut last_trade = HashMap::new();
    let mut known = Vec::new();
    loop {
        if send(&tx, Event::Connection(SOURCE, ConnectionState::Connecting)).is_err() {
            return;
        }
        let start = Instant::now();
        let end = async {
            if known.is_empty() {
                known = instruments(&http, symbols).await?;
                send(&tx, Event::Instruments(known.clone()))?;
            }
            session(&http, &known, &tx, &mut last_trade, &mut resync).await
        }
        .await;
        let Err(End::Failed(e)) = end else { return };
        failures = if start.elapsed() > STABLE {
            0
        } else {
            failures + 1
        };
        let mut wait = backoff(failures);
        if let Error::RateLimited { seconds } = e {
            wait += Duration::from_secs(seconds);
        }
        let state = ConnectionState::Interrupted {
            reason: explain(&e),
        };
        if send(&tx, Event::Connection(SOURCE, state)).is_err() {
            return;
        }
        sleep(wait).await;
    }
}

/// Le message et ses causes : « réseau : … : connexion refusée ».
fn explain(e: &Error) -> String {
    let mut text = e.to_string();
    let mut cause = std::error::Error::source(e);
    while let Some(c) = cause {
        let c_text = c.to_string();
        if !text.contains(&c_text) {
            text = format!("{text} : {c_text}");
        }
        cause = c.source();
    }
    text
}

/// 1 s, 2 s, 4 s… jusqu'à 60 s, réduit au hasard de moitié au plus.
fn backoff(failures: i32) -> Duration {
    let max = 2f64.powi(failures.min(10)).min(MAX_BACKOFF_S);
    Duration::from_secs_f64(max * (0.5 + 0.5 * fastrand::f64()))
}

async fn session(
    http: &reqwest::Client,
    instruments: &[Instrument],
    tx: &Sender<Event>,
    last_trade: &mut HashMap<InstrumentId, u64>,
    resync: &mut mpsc::UnboundedReceiver<InstrumentId>,
) -> Result<(), End> {
    let mut streams = Vec::new();
    for i in instruments {
        let s = i.symbol.to_lowercase();
        streams.push(format!("{s}@trade"));
        streams.push(format!("{s}@depth@100ms"));
        streams.extend(Interval::ALL.map(|v| format!("{s}@kline_{}", v.code())));
    }
    let url = format!(
        "{STREAM}?streams={}&timeUnit=MICROSECOND",
        streams.join("/")
    );
    let connect = async { http.get(url).upgrade().send().await?.into_websocket().await };
    let mut ws = timeout(CONNECT_TIMEOUT, connect)
        .await
        .map_err(|_| Error::Timeout)??;

    let by_symbol: HashMap<_, _> = instruments
        .iter()
        .map(|i| (i.symbol.clone(), i.clone()))
        .collect();
    let mut books: HashMap<_, _> = instruments
        .iter()
        .map(|i| (i.id, BookSync::new()))
        .collect();
    let (loaded_tx, mut loaded) = mpsc::unbounded_channel::<Event>();

    // Abandonner l'ensemble à la fin de la session arrête les requêtes en cours.
    let mut tasks = JoinSet::new();
    let fetch_snapshot = |tasks: &mut JoinSet<()>, id: InstrumentId, wait: Duration| {
        let (http, out) = (http.clone(), loaded_tx.clone());
        let instrument = instruments.iter().find(|i| i.id == id).cloned();
        tasks.spawn(async move {
            sleep(wait).await;
            if let Some(i) = instrument {
                let s = persist(|| snapshot(&http, &i)).await;
                let _ = out.send(Event::BookSnapshot(s));
            }
        });
    };
    for i in instruments.iter().cloned() {
        let (http, out) = (http.clone(), loaded_tx.clone());
        tasks.spawn(async move {
            for v in Interval::ALL {
                let bars = persist(|| history(&http, &i, v)).await;
                let _ = out.send(Event::History(i.id, v, bars));
            }
        });
    }

    let mut live = false;
    loop {
        tokio::select! {
            message = timeout(SILENCE, ws.next()) => {
                let message = message.map_err(|_| Error::Silence)?.ok_or(Error::Closed)??;
                let text = match message {
                    Message::Text(text) => text,
                    Message::Close { .. } => return Err(Error::Closed.into()),
                    _ => continue, // la bibliothèque répond elle-même aux pings
                };
                let Some(event) = parse(&text, now_ns(), &by_symbol)? else { continue };
                if !live {
                    live = true;
                    send(tx, Event::Connection(SOURCE, ConnectionState::Live))?;
                }
                match event {
                    Event::Trade(t) => {
                        let id = t.meta.instrument;
                        if let Some(last) = last_trade.insert(id, t.meta.sequence) {
                            if t.meta.sequence <= last {
                                last_trade.insert(id, last);
                                continue; // déjà reçue
                            }
                            let missing = t.meta.sequence - last - 1;
                            if missing > 0 {
                                let gap = Gap { instrument: id, stream: Stream::Trades, missing };
                                send(tx, Event::Gap(gap))?;
                            }
                        }
                        send(tx, Event::Trade(t))?;
                    }
                    Event::BookDelta(d) => {
                        let id = d.meta.instrument;
                        let Some(book) = books.get_mut(&id) else { continue };
                        match book.on_delta(d) {
                            Step::Hold => {}
                            Step::NeedSnapshot => fetch_snapshot(&mut tasks, id, Duration::ZERO),
                            Step::Forward(d) => send(tx, Event::BookDelta(d))?,
                            Step::Lost { missing } => {
                                let gap = Gap { instrument: id, stream: Stream::Book, missing };
                                send(tx, Event::Gap(gap))?;
                                fetch_snapshot(&mut tasks, id, Duration::ZERO);
                            }
                        }
                    }
                    other => send(tx, other)?,
                }
            }
            Some(id) = resync.recv() => {
                if let Some(book) = books.get_mut(&id) {
                    book.restart();
                }
            }
            Some(event) = loaded.recv() => match event {
                Event::BookSnapshot(s) => {
                    let id = s.meta.instrument;
                    let Some(book) = books.get_mut(&id) else { continue };
                    if let Some(next) = book.on_snapshot(&s) {
                        send(tx, Event::BookSnapshot(s))?;
                        for d in next {
                            send(tx, Event::BookDelta(d))?;
                        }
                    } else {
                        fetch_snapshot(&mut tasks, id, Duration::from_secs(1));
                    }
                }
                other => send(tx, other)?,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn btc() -> HashMap<String, Instrument> {
        let i = Instrument {
            id: InstrumentId(0),
            source: SOURCE,
            symbol: "BTCUSDT".into(),
            price: Scale::from_step("0.01000000").unwrap(),
            qty: Scale::from_step("0.00001000").unwrap(),
        };
        HashMap::from([(i.symbol.clone(), i)])
    }

    // Messages reçus de la bourse le 21 décembre 2026 (le carnet est abrégé).
    #[test]
    fn trade_message() {
        let text = r#"{"stream":"btcusdt@trade","data":{"e":"trade","E":1797891645698235,"s":"BTCUSDT","t":7061446686,"p":"45000.01000000","q":"0.09622000","T":1797891645698042,"m":false,"M":true}}"#;
        let Some(Event::Trade(t)) = parse(text, 5, &btc()).unwrap() else {
            panic!("transaction attendue")
        };
        assert_eq!((t.price, t.qty), (Price(4_500_001), Qty(9622)));
        assert_eq!(t.aggressor, Aggressor::Buy);
        assert_eq!(t.meta.ts_exchange_ns, 1_797_891_645_698_042_000);
        assert_eq!((t.meta.ts_received_ns, t.meta.sequence), (5, 7_061_446_686));
        let sell = text.replace(r#""m":false"#, r#""m":true"#);
        assert!(matches!(
            parse(&sell, 5, &btc()).unwrap(),
            Some(Event::Trade(t)) if t.aggressor == Aggressor::Sell
        ));
    }

    #[test]
    fn depth_message() {
        let text = r#"{"stream":"btcusdt@depth@100ms","data":{"e":"depthUpdate","E":1797891645714512,"s":"BTCUSDT","U":105815895051,"u":105815895075,"b":[["45000.00000000","4.06630000"],["44994.01000000","0.00000000"]],"a":[]}}"#;
        let Some(Event::BookDelta(d)) = parse(text, 5, &btc()).unwrap() else {
            panic!("mise à jour attendue")
        };
        assert_eq!(d.first_sequence, 105_815_895_051);
        assert_eq!(d.meta.sequence, 105_815_895_075);
        assert_eq!(d.bids[0].qty, Qty(406_630));
        assert_eq!(d.bids[1].qty, Qty(0));
    }

    #[test]
    fn shutdown_and_garbage_are_errors() {
        let shutdown = r#"{"stream":"!serverShutdown","data":{"e":"serverShutdown","E":1770123456789,"T":1770124000000}}"#;
        assert!(matches!(parse(shutdown, 0, &btc()), Err(Error::Closed)));
        assert!(matches!(parse("{", 0, &btc()), Err(Error::Json(_))));
    }

    #[test]
    fn backoff_grows_and_stays_bounded() {
        for _ in 0..100 {
            assert!((0.5..=1.0).contains(&backoff(0).as_secs_f64()));
            assert!((4.0..=8.0).contains(&backoff(3).as_secs_f64()));
            assert!((30.0..=60.0).contains(&backoff(99).as_secs_f64()));
        }
    }
}
