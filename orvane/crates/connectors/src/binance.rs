//! Données publiques de Binance au comptant, sans clé.
//!
//! Documentation : <https://github.com/binance/binance-spot-api-docs>
//! (`faqs/market_data_only.md`, `web-socket-streams.md`, `rest-api.md`).

use std::collections::hash_map::Entry;
use std::collections::{HashMap, HashSet};
use std::time::Duration;

use crossbeam_channel::Sender;
use futures_util::StreamExt;
use orvane_core::{
    Aggressor, Bar, BookDelta, BookSnapshot, ConnectionState, Event, Fill, Gap, Instrument,
    InstrumentId, Interval, Level, Meta, Price, Qty, Quality, Scale, ScaleError, Source, Stream,
    Trade, now_ns,
};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use reqwest_websocket::{Message, Upgrade};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use tokio::sync::mpsc;
use tokio::task::JoinSet;
use tokio::time::{Instant, sleep, sleep_until, timeout};

pub use crate::live::Error;
use crate::live::{CONNECT, End, Hole, Holes, Lane, Sessions, persist, read, send, whole_orders};
use crate::sync::{BookSync, Step};

pub(crate) const REST: &str = "https://data-api.binance.vision/api/v3";
pub(crate) const STREAM: &str = "https://data-stream.binance.vision/stream";
const SNAPSHOT_LEVELS: &str = "5000";
const HISTORY_BARS: &str = "1000";
const PAGE: u64 = 1000;
/// Une page pèse 4 ; la bourse en autorise 6000 par minute et par adresse. Toutes les
/// paires ouvertes se partagent ce rythme, soit 3000 par minute.
static PAGES: Lane = Lane::new(Duration::from_millis(80));
/// Une paire peu échangée peut n'envoyer aucun message : passé ce délai, son état est lu à
/// part. Il est exact, puisque tout changement ultérieur viendra par le flux.
const CALM: Duration = Duration::from_secs(3);
/// Sans donnée depuis ce temps, un ping prouve que la liaison vit encore.
const IDLE: Duration = Duration::from_secs(5);
/// Binance envoie un ping toutes les 20 s : au-delà, la liaison est morte.
const SILENCE: Duration = Duration::from_secs(30);
const SOURCE: Source = Source::BinanceSpot;

const AGGREGATES: &str = "aggTrades";
fn microseconds() -> HeaderMap {
    HeaderMap::from_iter([(
        HeaderName::from_static("x-mbx-time-unit"),
        HeaderValue::from_static("MICROSECOND"),
    )])
}

async fn get<T: DeserializeOwned>(
    http: &reqwest::Client,
    path: &str,
    query: &[(&str, &str)],
) -> Result<T, Error> {
    // Seules les transactions passées en tiennent compte : leurs heures doivent être
    // aussi précises que celles du direct.
    let precise = path == AGGREGATES;
    let request = http
        .get(format!("{REST}/{path}"))
        .query(query)
        .headers(if precise {
            microseconds()
        } else {
            HeaderMap::new()
        });
    read(request).await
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
                coarse: 1,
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
    q: &'a str,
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
                split: true,
                notional: i.price.times(&i.qty)?.parse_nearest(k.q)?,
                valued: true,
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

/// Ouverture, o, h, l, c, volume, clôture, volume coté, transactions, achats agressifs…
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
fn bar_of(i: &Instrument, interval: Interval, r: &Row, now: i64) -> Result<Bar, Error> {
    let buy = i.qty.parse_nearest(&r.9)?;
    Ok(Bar {
        meta: meta(i, r.6 * 1_000_000, now, 0),
        interval,
        start_ns: r.0 * 1_000_000,
        open: Price(i.price.parse_nearest(&r.1)?),
        high: Price(i.price.parse_nearest(&r.2)?),
        low: Price(i.price.parse_nearest(&r.3)?),
        close: Price(i.price.parse_nearest(&r.4)?),
        buy: Qty(buy),
        sell: Qty(i.qty.parse_nearest(&r.5)? - buy),
        split: true,
        notional: i.price.times(&i.qty)?.parse_nearest(&r.7)?,
        valued: true,
        trades: r.8,
    })
}

/// Barres closes, puis la barre en cours s'il y en a une. Celle-ci arrive d'ordinaire par le
/// flux ; elle ne sert que si rien ne s'échange.
async fn history(
    http: &reqwest::Client,
    i: &Instrument,
    interval: Interval,
    count: &str,
) -> Result<(Vec<Bar>, Option<Bar>), Error> {
    let query = [
        ("symbol", i.symbol.as_str()),
        ("interval", interval.code()),
        ("limit", count),
    ];
    let rows: Vec<Row> = get(http, "klines", &query).await?;
    let now = now_ns();
    let current = interval.start_of(now);
    let mut bars = Vec::with_capacity(rows.len());
    for r in &rows {
        bars.push(bar_of(i, interval, r, now)?);
    }
    let open = bars.pop_if(|b| b.start_ns >= current);
    Ok((bars, open))
}

/// Barres closes qui commencent dans `[from, to)`, de la plus ancienne à la plus récente.
pub async fn bars_between(
    http: &reqwest::Client,
    i: &Instrument,
    interval: Interval,
    from_ns: i64,
    to_ns: i64,
) -> Result<Vec<Bar>, Error> {
    const PAGE: usize = 1000;
    let now = now_ns();
    let last = to_ns.min(interval.start_of(now));
    let mut out: Vec<Bar> = Vec::new();
    let mut from = from_ns;
    while from < last {
        let (start, end) = (from / 1_000_000, (last - 1) / 1_000_000);
        let (start, end, limit) = (start.to_string(), end.to_string(), PAGE.to_string());
        let query = [
            ("symbol", i.symbol.as_str()),
            ("interval", interval.code()),
            ("startTime", start.as_str()),
            ("endTime", end.as_str()),
            ("limit", limit.as_str()),
        ];
        let rows: Vec<Row> = get(http, "klines", &query).await?;
        for r in &rows {
            out.push(bar_of(i, interval, r, now)?);
        }
        let Some(b) = out.last().filter(|_| rows.len() == PAGE) else {
            break;
        };
        from = b.start_ns + interval.nanos();
    }
    Ok(out)
}

/// Numéro de la dernière transaction, si la paire en a eu une.
async fn last_trade_of(http: &reqwest::Client, i: &Instrument) -> Result<Option<u64>, Error> {
    let query = [("symbol", i.symbol.as_str()), ("limit", "1")];
    let last: Vec<Aggregate> = get(http, AGGREGATES, &query).await?;
    Ok(last.last().map(|a| a.l))
}

#[derive(Deserialize, Clone)]
struct Aggregate {
    a: u64,
    p: String,
    q: String,
    f: u64,
    l: u64,
    #[serde(rename = "T")]
    time: i64,
    m: bool,
}

/// Lit une page d'un trou. Renvoie les transactions et ce qu'il reste du trou.
async fn page(
    http: &reqwest::Client,
    i: &Instrument,
    hole: Hole,
) -> Result<(Vec<Fill>, Option<Hole>), Error> {
    let limit = PAGE.to_string();
    let from = hole.cursor.map(|c| c.saturating_sub(PAGE).to_string());
    let mut query = vec![("symbol", i.symbol.as_str()), ("limit", &limit)];
    if let Some(from) = &from {
        query.push(("fromId", from));
    }
    let mut page: Vec<Aggregate> = get(http, AGGREGATES, &query).await?;
    if let Some(c) = hole.cursor {
        page.retain(|a| a.a < c);
    } else if page.last().is_none_or(|a| a.l + 1 < hole.until) {
        // L'historique de la bourse n'a pas encore rejoint le direct.
        return Ok((Vec::new(), Some(hole)));
    } else {
        // Le direct contient déjà la suite.
        let oldest = page.first().map(|a| a.a);
        page.retain(|a| a.f < hole.until);
        if page.is_empty() {
            let rest = Hole {
                cursor: oldest,
                ..hole
            };
            return Ok((Vec::new(), Some(rest)));
        }
    }
    let done = page.first().is_none_or(|a| {
        a.a == 0 || a.time * 1000 < hole.since_ns || hole.after.is_some_and(|after| a.f <= after)
    });
    if !done {
        whole_orders(&mut page, |a| (a.time, a.m));
    }
    let rest = page.first().filter(|_| !done).map(|a| Hole {
        cursor: Some(a.a),
        ..hole
    });
    let now = now_ns();
    let fills: Result<_, Error> = page
        .iter()
        .filter(|a| hole.after.is_none_or(|after| a.l > after))
        .map(|a| {
            Ok(Fill {
                trade: Trade {
                    meta: meta(i, a.time * 1000, now, a.l),
                    price: Price(i.price.parse(&a.p)?),
                    qty: Qty(i.qty.parse(&a.q)?),
                    aggressor: if a.m { Aggressor::Sell } else { Aggressor::Buy },
                },
                first_sequence: a.f,
            })
        })
        .collect();
    Ok((fills?, rest))
}

/// Tourne jusqu'à ce que le destinataire disparaisse, en se reconnectant seul.
/// `resync` reçoit les instruments dont le carnet doit repartir d'un instantané.
pub async fn run(
    http: reqwest::Client,
    symbols: &[&str],
    tx: Sender<Event>,
    mut resync: mpsc::UnboundedReceiver<InstrumentId>,
) {
    let mut last_trade = HashMap::new();
    let mut known = Vec::new();
    let holes = Holes::default();
    let mut sessions = Sessions::new(SOURCE, &tx);
    while sessions.begin() {
        let end = async {
            if known.is_empty() {
                known = instruments(&http, symbols).await?;
                send(&tx, Event::Instruments(known.clone()))?;
            }
            session(&http, &known, &tx, &mut last_trade, &holes, &mut resync).await
        };
        let end = end.await;
        if !sessions.pause(end).await {
            return;
        }
    }
}

async fn session(
    http: &reqwest::Client,
    instruments: &[Instrument],
    tx: &Sender<Event>,
    last_trade: &mut HashMap<InstrumentId, u64>,
    holes: &Holes,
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
    let mut ws = timeout(CONNECT, connect)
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
                let (bars, _) = persist(|| history(&http, &i, v, HISTORY_BARS)).await;
                let _ = out.send(Event::History(i.id, v, bars));
            }
        });
    }

    for i in instruments.iter().cloned() {
        let http = http.clone();
        let id = i.id;
        let read = move |hole| {
            let (http, i) = (http.clone(), i.clone());
            async move {
                PAGES.turn().await;
                page(&http, &i, hole).await
            }
        };
        tasks.spawn(holes.clone().fill(id, loaded_tx.clone(), read));
    }
    let missed = |id: InstrumentId, after: Option<u64>, until: u64| {
        holes.add(id, Hole::new(after, until, u32::MAX));
    };

    let mut live = false;
    let mut heard = Instant::now();
    let calm = heard + CALM;
    let mut is_checked = false;
    let mut barred = HashSet::new();
    let (quiet_tx, mut quiet) = mpsc::unbounded_channel();
    loop {
        tokio::select! {
            message = timeout(SILENCE, ws.next()) => {
                let message = message.map_err(|_| Error::Silence(SILENCE.as_secs()))?.ok_or(Error::Closed)??;
                let text = match message {
                    Message::Text(text) => text,
                    Message::Close { .. } => return Err(Error::Closed.into()),
                    // La bibliothèque répond elle-même aux pings.
                    _ => {
                        if live && heard.elapsed() > IDLE {
                            send(tx, Event::Connection(SOURCE, ConnectionState::Live))?;
                        }
                        continue;
                    }
                };
                heard = Instant::now();
                let Some(event) = parse(&text, now_ns(), &by_symbol)? else { continue };
                if !live {
                    live = true;
                    send(tx, Event::Connection(SOURCE, ConnectionState::Live))?;
                }
                match event {
                    Event::Trade(t) => {
                        let id = t.meta.instrument;
                        let before = last_trade.insert(id, t.meta.sequence);
                        if before.is_none() {
                            missed(id, None, t.meta.sequence);
                        }
                        if let Some(last) = before {
                            if t.meta.sequence <= last {
                                last_trade.insert(id, last);
                                continue; // déjà reçue
                            }
                            let missing = t.meta.sequence - last - 1;
                            if missing > 0 {
                                missed(id, Some(last), t.meta.sequence);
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
                    other => {
                        if let Event::Bar(b) = &other {
                            barred.insert(b.meta.instrument);
                        }
                        send(tx, other)?;
                    }
                }
            }
            () = sleep_until(calm), if !is_checked => {
                is_checked = true;
                if !live {
                    live = true;
                    send(tx, Event::Connection(SOURCE, ConnectionState::Live))?;
                }
                for i in instruments {
                    if books.get(&i.id).is_some_and(BookSync::is_idle) {
                        fetch_snapshot(&mut tasks, i.id, Duration::ZERO);
                    }
                    if !barred.contains(&i.id) {
                        let (http, out, i) = (http.clone(), loaded_tx.clone(), i.clone());
                        tasks.spawn(async move {
                            for v in Interval::ALL {
                                let (_, open) = persist(|| history(&http, &i, v, "1")).await;
                                let _ = open.map(|b| out.send(Event::Bar(b)));
                            }
                        });
                    }
                    if !last_trade.contains_key(&i.id) {
                        let (http, out, i) = (http.clone(), quiet_tx.clone(), i.clone());
                        tasks.spawn(async move {
                            let last = persist(|| last_trade_of(&http, &i)).await;
                            let _ = last.map(|l| out.send((i.id, l)));
                        });
                    }
                }
            }
            // Toute transaction plus récente serait déjà arrivée par le flux.
            Some((id, last)) = quiet.recv() => {
                if let Entry::Vacant(e) = last_trade.entry(id) {
                    e.insert(last);
                    missed(id, None, last + 1);
                }
            }
            Some(id) = resync.recv() => {
                if let Some(book) = books.get_mut(&id) {
                    book.restart();
                }
                // Une paire calme n'enverrait pas de sitôt la mise à jour attendue.
                if heard.elapsed() > IDLE {
                    fetch_snapshot(&mut tasks, id, Duration::ZERO);
                }
            }
            Some(event) = loaded.recv() => match event {
                Event::BookSnapshot(mut s) => {
                    let id = s.meta.instrument;
                    // Il entre dans le flux maintenant, après ce qui est déjà transmis : une
                    // relecture le remettra au même rang.
                    s.meta.ts_received_ns = now_ns();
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
            coarse: 1,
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
}
