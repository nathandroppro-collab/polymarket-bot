//! Cours en direct de toutes les paires de Binance au comptant, et de tous les contrats
//! perpétuels d'OKX et d'Hyperliquid.
//!
//! - Binance : <https://github.com/binance/binance-spot-api-docs> (`web-socket-streams.md`,
//!   « All Market Mini Tickers Stream », et `rest-api.md`, « 24hr ticker price change
//!   statistics »). Le flux ne porte que les paires qui ont changé : un premier relevé
//!   complet donne les autres.
//! - OKX : `market/tickers`, relevé toutes les deux secondes.
//! - Hyperliquid : canal `pac`, toutes les cinq secondes.
//!
//! Rien ne tourne tant qu'aucun écran ne le lit.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use futures_util::StreamExt;
use orvane_core::now_ns;
use reqwest_websocket::{Message, Upgrade};
use serde::{Deserialize, Serialize};
use tokio::time::{Instant, interval, sleep, timeout};

use crate::binance::{REST, STREAM};
use crate::hyperliquid::{self, Context, Universe, number};
use crate::live::{CONNECT, Error, Link, STABLE, client, read};
use crate::{backoff, explain, okx};

/// Plateformes dont tous les cours se lisent ensemble.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Venue {
    Binance,
    Okx,
    Hyperliquid,
}

/// Écart entre deux relevés d'OKX, qui en permet dix par seconde.
const EVERY: Duration = Duration::from_secs(2);
/// Binance envoie un message par seconde : au-delà, la liaison est morte.
const SILENCE: Duration = Duration::from_secs(15);
/// Sans lecture depuis ce temps, le flux est fermé.
const IDLE: Duration = Duration::from_secs(60);

/// Symbole, dernier cours, ouverture il y a 24 h, plus haut, plus bas, montant échangé en
/// monnaie de cotation, heure de la bourse en ms. Un plus haut et un plus bas nuls sont inconnus.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Quote(
    pub(crate) String,
    pub(crate) f64,
    pub(crate) f64,
    pub(crate) f64,
    pub(crate) f64,
    pub(crate) f64,
    pub(crate) f64,
);

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Board {
    /// À redonner pour ne recevoir que les cours suivants.
    pub rank: u64,
    /// Dernier message reçu ; 0 : aucun.
    pub received_ms: f64,
    pub error: Option<String>,
    pub quotes: Vec<Quote>,
}

impl Quote {
    /// Cours et ouverture il y a 24 heures ; le reste est inconnu.
    pub fn new(symbol: &str, last: f64, open: f64) -> Self {
        Self(symbol.to_owned(), last, open, 0.0, 0.0, 0.0, 0.0)
    }
    pub fn symbol(&self) -> &str {
        &self.0
    }
    pub fn last(&self) -> f64 {
        self.1
    }
    /// Variation sur 24 heures, en %.
    pub fn day_change(&self) -> Option<f64> {
        (self.2 > 0.0).then(|| (self.1 / self.2 - 1.0) * 100.0)
    }
    fn says(&self, o: &Self) -> bool {
        (self.1, self.2, self.3, self.4, self.5) == (o.1, o.2, o.3, o.4, o.5)
    }
}

#[derive(Default)]
struct Live {
    rank: u64,
    quotes: HashMap<String, (u64, Quote)>,
    received_ms: f64,
    error: Option<String>,
    read: Option<Instant>,
    running: bool,
}
impl Live {
    /// Un cours plus ancien que celui que l'on a, ou identique, est ignoré.
    fn add(&mut self, new: impl IntoIterator<Item = Quote>) {
        self.rank += 1;
        for q in new {
            let known = self.quotes.get(&q.0);
            if known.is_none_or(|(_, k)| k.6 <= q.6 && !k.says(&q)) {
                self.quotes.insert(q.0.clone(), (self.rank, q));
            }
        }
    }
    fn board(&self, after: u64) -> Board {
        let new = self.quotes.values().filter(|(rank, _)| *rank > after);
        Board {
            rank: self.rank,
            received_ms: self.received_ms,
            error: self.error.clone(),
            quotes: new.map(|(_, q)| q.clone()).collect(),
        }
    }
}

#[derive(Clone)]
struct Feed(Venue, Arc<Mutex<Live>>);

pub struct Quotes([Feed; 3]);
impl Default for Quotes {
    fn default() -> Self {
        let venues = [Venue::Binance, Venue::Okx, Venue::Hyperliquid];
        Self(venues.map(|v| Feed(v, Arc::default())))
    }
}
impl Quotes {
    /// Cours changés depuis `after` ; 0 : tous. Doit être appelé dans un environnement Tokio.
    pub fn ask(&self, venue: Venue, after: u64) -> Board {
        self.0[venue as usize].ask(after)
    }
}

impl Feed {
    fn ask(&self, after: u64) -> Board {
        let mut live = self.live();
        live.read = Some(Instant::now());
        if !live.running {
            live.running = true;
            tokio::spawn(self.clone().follow());
        }
        live.board(after)
    }
    fn live(&self) -> MutexGuard<'_, Live> {
        self.1.lock().unwrap_or_else(PoisonError::into_inner)
    }
    fn is_read(&self) -> bool {
        self.live().read.is_some_and(|t| t.elapsed() < IDLE)
    }

    async fn follow(self) {
        let mut failures = 0;
        loop {
            let start = Instant::now();
            let session = match self.0 {
                Venue::Binance => self.binance().await,
                Venue::Okx => self.okx().await,
                Venue::Hyperliquid => self.hyperliquid().await,
            };
            if let Err(e) = session {
                self.live().error = Some(explain(&e));
                let steady = start.elapsed() > STABLE;
                failures = if steady { 0 } else { failures + 1 };
                let ask = match e {
                    Error::RateLimited { seconds } => Duration::from_secs(seconds),
                    _ => Duration::ZERO,
                };
                sleep(ask + backoff(failures)).await;
            }
            // Décidé sous le même verrou que `ask` : aucune lecture ne tombe entre les deux.
            let mut live = self.live();
            if live.read.is_none_or(|t| t.elapsed() >= IDLE) {
                live.running = false;
                return;
            }
        }
    }

    async fn okx(&self) -> Result<(), Error> {
        let http = client()?;
        let host = okx::reachable(&http).await?;
        let mut tick = interval(EVERY);
        while self.is_read() {
            tick.tick().await;
            self.arrive(okx::quotes(&http, host).await?);
        }
        Ok(())
    }

    async fn hyperliquid(&self) -> Result<(), Error> {
        let http = client()?;
        let mut link = Link::open(&http, hyperliquid::STREAM, hyperliquid::PING).await?;
        let mut markets = Vec::new();
        for dex in hyperliquid::DEXES {
            let query = hyperliquid::universe_query(dex, false);
            let all: Universe = hyperliquid::info(&http, query).await?;
            let names: Vec<_> = all.universe.into_iter().map(|n| n.name).collect();
            markets.push(Market {
                dex,
                contexts: vec![Context::default(); names.len()],
                names,
            });
        }
        let wish = r#"{"method":"subscribe","subscription":{"type":"pac"}}"#;
        link.say(wish.into()).await?;
        let mut tick = interval(Duration::from_secs(1));
        loop {
            tokio::select! {
                text = link.next() => {
                    let text = text?;
                    let now = (now_ns() / 1_000_000) as f64;
                    if !text.is_empty()
                        && let Some(new) = contexts(&text, &mut markets, now)?
                    {
                        self.arrive(new);
                    }
                }
                _ = tick.tick() => {
                    link.check().await?;
                    if !self.is_read() {
                        return Ok(());
                    }
                }
            }
        }
    }

    /// Une liaison, jusqu'à ce que plus aucun écran ne la lise.
    async fn binance(&self) -> Result<(), Error> {
        let http = client()?;
        let url = format!("{STREAM}?streams=!miniTicker@arr");
        let connect = async { http.get(url).upgrade().send().await?.into_websocket().await };
        let mut ws = timeout(CONNECT, connect)
            .await
            .map_err(|_| Error::Timeout)??;
        self.arrive(first(&http).await?);
        let mut heard = Instant::now();
        let mut tick = interval(Duration::from_secs(1));
        loop {
            tokio::select! {
                message = ws.next() => {
                    let text = match message.ok_or(Error::Closed)?? {
                        Message::Text(text) => text,
                        Message::Close { .. } => return Err(Error::Closed),
                        _ => continue,
                    };
                    heard = Instant::now();
                    self.arrive(parse(&text)?);
                }
                _ = tick.tick() => {
                    if heard.elapsed() > SILENCE {
                        return Err(Error::Silence(SILENCE.as_secs()));
                    }
                    if !self.is_read() {
                        return Ok(());
                    }
                }
            }
        }
    }
    fn arrive(&self, new: Vec<Quote>) {
        let mut live = self.live();
        live.add(new);
        live.received_ms = (now_ns() / 1_000_000) as f64;
        live.error = None;
    }
}

/// Un marché d'Hyperliquid : ses contrats dans l'ordre de la bourse, et leur dernier état.
struct Market {
    dex: &'static str,
    names: Vec<String>,
    contexts: Vec<Context>,
}

/// Cours changés par un message. `None` : autre message. Une erreur annonce un nouveau
/// contrat, dont le nom est à lire.
fn contexts(text: &str, markets: &mut [Market], now: f64) -> Result<Option<Vec<Quote>>, Error> {
    #[derive(Deserialize)]
    struct Envelope {
        channel: String,
        #[serde(default)]
        data: serde_json::Value,
    }
    let m: Envelope = serde_json::from_str(text)?;
    let (true, Some(data)) = (m.channel == "pac", m.data.as_str()) else {
        return Ok(None);
    };
    let all: Vec<(String, Vec<Context>)> = hyperliquid::unpack(data)?;
    let mut quotes = Vec::new();
    for (dex, new) in all {
        let Some(m) = markets.iter_mut().find(|m| m.dex == dex) else {
            continue;
        };
        if new.len() != m.names.len() {
            return Err(Error::Refused("la liste des contrats a changé".into()));
        }
        for ((name, known), new) in m.names.iter().zip(&mut m.contexts).zip(new) {
            known.update(new);
            let volume = number(&known.day_ntl_vlm).unwrap_or(0.0);
            if let (Some(last), Some(open)) = (known.price(), number(&known.prev_day_px)) {
                let symbol = hyperliquid::symbol_of(name);
                quotes.push(Quote(symbol, last, open, 0.0, 0.0, volume, now));
            }
        }
    }
    Ok(Some(quotes))
}

/// Relevé complet des paires en cotation.
async fn first(http: &reqwest::Client) -> Result<Vec<Quote>, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Row {
        symbol: String,
        last_price: String,
        open_price: String,
        high_price: String,
        low_price: String,
        quote_volume: String,
        close_time: f64,
    }
    let url = format!("{REST}/ticker/24hr?type=MINI&symbolStatus=TRADING");
    let rows: Vec<Row> = read(http.get(url)).await?;
    let quote = |r: Row| {
        let [last, open, high, low, volume] = [
            &r.last_price,
            &r.open_price,
            &r.high_price,
            &r.low_price,
            &r.quote_volume,
        ]
        .map(|t| t.parse().ok());
        Some(Quote(
            r.symbol,
            last?,
            open?,
            high?,
            low?,
            volume?,
            r.close_time,
        ))
    };
    Ok(rows.into_iter().filter_map(quote).collect())
}

fn parse(text: &str) -> Result<Vec<Quote>, Error> {
    #[derive(Deserialize)]
    struct Envelope<'a> {
        #[serde(borrow)]
        data: Vec<Mini<'a>>,
    }
    #[derive(Deserialize)]
    struct Mini<'a> {
        #[serde(rename = "E")]
        ms: f64,
        s: std::borrow::Cow<'a, str>,
        c: &'a str,
        o: &'a str,
        h: &'a str,
        l: &'a str,
        q: &'a str,
    }
    let envelope: Envelope = serde_json::from_str(text)?;
    let quote = |m: Mini| {
        let [last, open, high, low, volume] = [m.c, m.o, m.h, m.l, m.q].map(|t| t.parse().ok());
        Some(Quote(
            m.s.into_owned(),
            last?,
            open?,
            high?,
            low?,
            volume?,
            m.ms,
        ))
    };
    Ok(envelope.data.into_iter().filter_map(quote).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    const MESSAGE: &str = r#"{"stream":"!miniTicker@arr","data":[
        {"e":"24hrMiniTicker","E":1797980114017,"s":"BTCUSDT","c":"48783.99000000",
         "o":"45157.50000000","h":"49588.00000000","l":"44640.09000000",
         "v":"31036.73135000","q":"1430641815.25435980"},
        {"e":"24hrMiniTicker","E":1797980114020,"s":"币安人生USDT","c":"0.1",
         "o":"0.2","h":"0.3","l":"0.05","v":"10","q":"2"}]}"#;

    #[test]
    fn a_message_gives_every_pair_even_in_chinese() {
        let quotes = parse(MESSAGE).unwrap();
        assert_eq!(quotes.len(), 2);
        assert_eq!(
            quotes[0],
            Quote(
                "BTCUSDT".into(),
                48_783.99,
                45_157.5,
                49_588.0,
                44_640.09,
                1_430_641_815.254_359_8,
                1_797_980_114_017.0
            )
        );
        assert_eq!(quotes[1].0, "币安人生USDT");
        assert!(parse("{}").is_err());
    }

    #[test]
    fn contexts_of_a_market_complete_each_other() {
        let mut markets = [Market {
            dex: "xyz",
            names: vec!["xyz:SP500".into(), "xyz:VIX".into()],
            contexts: vec![Context::default(); 2],
        }];
        let message = |json: &str| {
            let mut packed = Vec::new();
            let mut writer =
                flate2::write::DeflateEncoder::new(&mut packed, flate2::Compression::fast());
            std::io::Write::write_all(&mut writer, json.as_bytes()).unwrap();
            writer.finish().unwrap();
            let data = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, packed);
            format!(r#"{{"channel":"pac","data":"{data}"}}"#)
        };
        let first = message(
            r#"[["",[{"midPx":"1"}]],["xyz",[{"midPx":"7320.15","prevDayPx":"7345.7","dayNtlVlm":"277746006.8"},{}]]]"#,
        );
        let quotes = contexts(&first, &mut markets, 5.0).unwrap().unwrap();
        let sp = Quote(
            "xyz:SP500".into(),
            7320.15,
            7345.7,
            0.0,
            0.0,
            277_746_006.8,
            5.0,
        );
        assert_eq!(quotes, [sp]);
        let next = message(r#"[["xyz",[{"midPx":"7321"},{}]]]"#);
        let quotes = contexts(&next, &mut markets, 6.0).unwrap().unwrap();
        assert_eq!((quotes[0].1, quotes[0].2), (7321.0, 7345.7));
        // Un contrat de plus : les noms sont à relire.
        let longer = message(r#"[["xyz",[{},{},{}]]]"#);
        assert!(contexts(&longer, &mut markets, 7.0).is_err());
        let other = r#"{"channel":"subscriptionResponse","data":{}}"#;
        assert!(contexts(other, &mut markets, 8.0).unwrap().is_none());
    }

    #[test]
    fn only_what_changed_is_sent_and_nothing_goes_back_in_time() {
        let quote =
            |symbol: &str, last: f64, ms: f64| Quote(symbol.into(), last, 1.0, 1.0, 1.0, 1.0, ms);
        let mut live = Live::default();
        live.add([quote("A", 1.0, 10.0), quote("B", 1.0, 10.0)]);
        let all = live.board(0);
        assert_eq!((all.rank, all.quotes.len()), (1, 2));
        live.add([quote("A", 2.0, 20.0)]);
        let new = live.board(all.rank);
        assert_eq!(new.quotes, [quote("A", 2.0, 20.0)]);
        // Le relevé complet peut arriver après des messages plus récents.
        live.add([quote("A", 9.0, 15.0), quote("C", 3.0, 15.0)]);
        assert_eq!(live.board(new.rank).quotes, [quote("C", 3.0, 15.0)]);
        assert_eq!(live.board(0).quotes.len(), 3);
        assert!(live.board(live.rank).quotes.is_empty());
        // Le même cours, relevé plus tard, n'est pas un changement.
        live.add([quote("A", 2.0, 30.0)]);
        assert!(live.board(live.rank - 1).quotes.is_empty());
    }
}
