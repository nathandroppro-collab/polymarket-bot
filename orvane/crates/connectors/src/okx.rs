//! Contrats perpétuels d'OKX, sans clé : crypto, métaux, énergie, indices et actions.
//!
//! Documentation : <https://www.okx.com/docs-v5/en/>. La bourse compte en contrats ; les
//! quantités sont converties en unités du sous-jacent : once, baril, action, bitcoin.
//!
//! La bourse n'indique ni la dernière transaction d'une barre ni, dans le flux, la part des
//! achats et des ventes. Cette part vient d'une statistique à part, ou de nos transactions
//! quand nous les avons toutes. Elle n'est retenue que si elle redonne le volume exact.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use crossbeam_channel::Sender;
use orvane_core::{
    Aggressor, Bar, BookDelta, BookSnapshot, ConnectionState, Event, Fill, Gap, Instrument,
    InstrumentId, Interval, Level, Meta, Price, Qty, Quality, Scale, ScaleError, Source, Stream,
    Trade, now_ns,
};
use serde::Deserialize;
use serde::de::{DeserializeOwned, IgnoredAny};
use serde_json::value::RawValue;
use tokio::sync::mpsc;
use tokio::task::JoinSet;
use tokio::time::{Instant, sleep_until};

use crate::live::{
    End, Error, Hole, Holes, Lane, Link, Sessions, persist, read, send, whole_orders,
};
use crate::quotes::Quote;

const SOURCE: Source = Source::OkxSwap;
/// Adresse des demandes, puis du flux.
pub(crate) type Host = (&'static str, &'static str);
/// La seconde est celle de l'Espace économique européen : elle sert si la première refuse.
const HOSTS: [Host; 2] = [
    ("https://openapi.okx.com", "https://ws.okx.com"),
    ("https://eea.okx.com", "https://wseea.okx.com"),
];

/// Barres par demande, et demandes par période : la bourse en garde 1440.
const BARS: &str = "300";
const BAR_PAGES: usize = 4;
const SHARES: usize = 100;
const PAGE: usize = 100;
/// Transactions passées relues au plus : 250 000, soit une journée d'or ou une heure de
/// bitcoin. Au-delà, ce serait plus que ce qu'un écran demande.
const MOST_PAGES: u32 = 2_500;

/// Vingt demandes par deux secondes et par adresse, pour tous les contrats ouverts.
static TRADES: Lane = Lane::new(Duration::from_millis(110));
/// Cinq par deux secondes.
static STATISTICS: Lane = Lane::new(Duration::from_millis(420));
/// Trois ouvertures par seconde.
static LINKS: Lane = Lane::new(Duration::from_millis(350));

/// Un contrat calme peut n'avoir aucune transaction : passé ce délai, la dernière est demandée.
const CALM: Duration = Duration::from_secs(3);

const fn name_of(interval: Interval) -> &'static str {
    match interval {
        Interval::M1 => "1m",
        Interval::M5 => "5m",
        Interval::M15 => "15m",
        Interval::H1 => "1H",
        Interval::H4 => "4H",
        // Sans « utc », le jour de la bourse commence à minuit à Hong Kong.
        Interval::D1 => "1Dutc",
    }
}

pub(crate) async fn get<T: DeserializeOwned>(
    http: &reqwest::Client,
    host: Host,
    path: &str,
    query: &[(&str, &str)],
) -> Result<Vec<T>, Error> {
    #[derive(Deserialize)]
    struct Answer<T> {
        code: String,
        msg: String,
        data: Vec<T>,
    }
    let request = http.get(format!("{}/api/v5/{path}", host.0)).query(query);
    let answer: Answer<T> = match read(request).await {
        // Les limites de la bourse portent sur deux secondes.
        Err(Error::RateLimited { .. }) => return Err(Error::RateLimited { seconds: 2 }),
        other => other?,
    };
    if answer.code == "0" {
        Ok(answer.data)
    } else {
        Err(Error::Refused(answer.msg))
    }
}

/// Cours de tous les contrats perpétuels. Le montant échangé est la quantité au dernier cours.
pub(crate) async fn quotes(http: &reqwest::Client, host: Host) -> Result<Vec<Quote>, Error> {
    let rows: Vec<Ticker> = get(http, host, "market/tickers", &[("instType", "SWAP")]).await?;
    Ok(rows.into_iter().filter_map(Ticker::quote).collect())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ticker {
    inst_id: String,
    last: String,
    open24h: String,
    high24h: String,
    low24h: String,
    /// En sous-jacent.
    vol_ccy24h: String,
    ts: String,
}
impl Ticker {
    fn quote(self) -> Option<Quote> {
        let read = |t: &str| t.parse::<f64>().ok();
        let last = read(&self.last)?;
        Some(Quote(
            self.inst_id,
            last,
            read(&self.open24h)?,
            read(&self.high24h)?,
            read(&self.low24h)?,
            read(&self.vol_ccy24h)? * last,
            read(&self.ts)?,
        ))
    }
}

/// Première adresse qui répond.
pub(crate) async fn reachable(http: &reqwest::Client) -> Result<Host, Error> {
    let mut failure = None;
    for host in HOSTS {
        match get::<IgnoredAny>(http, host, "public/time", &[]).await {
            Ok(_) => return Ok(host),
            Err(e) => {
                failure.get_or_insert(e);
            }
        }
    }
    Err(failure.unwrap_or(Error::Closed))
}

#[derive(Debug, Clone)]
struct Contract {
    instrument: Instrument,
    /// Pas des quantités de la bourse, en contrats.
    lot: Scale,
}

impl Contract {
    async fn read(http: &reqwest::Client, host: Host, symbol: &str) -> Result<Self, Error> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Row {
            ct_type: String,
            ct_mult: String,
            ct_val: String,
            tick_sz: String,
            lot_sz: String,
        }
        let query = [("instType", "SWAP"), ("instId", symbol)];
        let unknown = || Error::UnknownSymbol(symbol.to_owned());
        let rows: Vec<Row> = match get(http, host, "public/instruments", &query).await {
            Err(Error::Refused(_)) => return Err(unknown()),
            other => other?,
        };
        // Un contrat « inverse » vaut un montant en dollars, pas une quantité de sous-jacent.
        let r = rows
            .first()
            .filter(|r| r.ct_type == "linear" && r.ct_mult == "1")
            .ok_or_else(unknown)?;
        let lot = Scale::from_step(&r.lot_sz)?;
        Ok(Self {
            instrument: Instrument {
                id: InstrumentId(0),
                source: SOURCE,
                symbol: symbol.to_owned(),
                price: Scale::from_step(&r.tick_sz)?,
                qty: lot.times(&Scale::from_step(&r.ct_val)?)?.simplified()?,
                coarse: 1,
            },
            lot,
        })
    }

    fn meta(&self, ts_exchange_ns: i64, ts_received_ns: i64, sequence: u64) -> Meta {
        Meta {
            instrument: self.instrument.id,
            source: SOURCE,
            ts_exchange_ns,
            ts_received_ns,
            sequence,
            quality: Quality::Live,
        }
    }

    fn levels(&self, raw: &[RawLevel<'_>]) -> Result<Vec<Level>, ScaleError> {
        raw.iter()
            .map(|(price, contracts, ..)| {
                Ok(Level {
                    price: Price(self.instrument.price.parse(price)?),
                    qty: Qty(self.lot.parse(contracts)?),
                })
            })
            .collect()
    }

    fn trade(&self, r: &RawTrade, received: i64) -> Result<Trade, Error> {
        Ok(Trade {
            meta: self.meta(nanos(&r.ts)?, received, number(&r.trade_id)?),
            price: Price(self.instrument.price.parse(&r.px)?),
            qty: Qty(self.lot.parse(&r.sz)?),
            aggressor: if r.side == "buy" {
                Aggressor::Buy
            } else {
                Aggressor::Sell
            },
        })
    }

    fn bar(
        &self,
        interval: Interval,
        r: &Candle,
        share: Option<Share>,
        received: i64,
    ) -> Result<Bar, Error> {
        let i = &self.instrument;
        // Après une division d'action, les prix passés ajustés tombent entre deux pas.
        let price = |text: &str| i.price.parse_nearest(text).map(Price);
        let start_ns = interval.start_of(nanos(&r.0)?);
        let volume = self.lot.parse_nearest(&r.5)?;
        let bar = Bar {
            meta: self.meta(received, received, 0),
            interval,
            start_ns,
            open: price(&r.1)?,
            high: price(&r.2)?,
            low: price(&r.3)?,
            close: price(&r.4)?,
            buy: Qty(0),
            sell: Qty(0),
            split: false,
            notional: i.price.times(&i.qty)?.parse_nearest(&r.7)?,
            valued: true,
            trades: 0,
        };
        Ok(match share {
            Some((buy, sell)) if buy + sell == volume => Bar {
                buy: Qty(buy),
                sell: Qty(sell),
                split: true,
                ..bar
            },
            _ => bar.unsplit(volume),
        })
    }
}

fn number(text: &str) -> Result<u64, Error> {
    text.parse().map_err(|_| ScaleError::Invalid.into())
}
/// La bourse date à la milliseconde.
fn nanos(ms: &str) -> Result<i64, Error> {
    let ms: i64 = ms.parse().map_err(|_| ScaleError::Invalid)?;
    Ok(ms * 1_000_000)
}

/// Prix, contrats, champ abandonné, nombre d'ordres.
type RawLevel<'a> = (&'a str, &'a str, IgnoredAny, IgnoredAny);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawTrade {
    trade_id: String,
    px: String,
    sz: String,
    side: String,
    ts: String,
}

/// Début, o, h, l, c, contrats, sous-jacent, montant, « 1 » si la barre est close.
#[derive(Deserialize, Clone)]
struct Candle(
    String,
    String,
    String,
    String,
    String,
    String,
    IgnoredAny,
    String,
    String,
);

impl Candle {
    fn is_closed(&self) -> bool {
        self.8 == "1"
    }
}

#[derive(Debug)]
enum Push {
    Snapshot(BookSnapshot),
    /// Numéro de la mise à jour précédente, puis celle-ci.
    Update(i64, BookDelta),
    Trade(Trade),
    Bar(Bar),
}

fn parse(text: &str, received: i64, c: &Contract) -> Result<Vec<Push>, Error> {
    #[derive(Deserialize)]
    struct Envelope<'a> {
        #[serde(borrow)]
        event: Option<&'a str>,
        msg: Option<String>,
        #[serde(borrow)]
        arg: Option<Arg<'a>>,
        #[serde(borrow)]
        action: Option<&'a str>,
        #[serde(borrow)]
        data: Option<&'a RawValue>,
    }
    #[derive(Deserialize)]
    struct Arg<'a> {
        channel: &'a str,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Depth<'a> {
        #[serde(borrow)]
        asks: Vec<RawLevel<'a>>,
        #[serde(borrow)]
        bids: Vec<RawLevel<'a>>,
        ts: &'a str,
        seq_id: i64,
        prev_seq_id: i64,
    }
    let m: Envelope = serde_json::from_str(text)?;
    match m.event {
        Some("error") => return Err(Error::Refused(m.msg.unwrap_or_default())),
        // La bourse prévient qu'elle va couper pour une mise à jour.
        Some("notice") => return Err(Error::Closed),
        _ => {}
    }
    let (Some(arg), Some(data)) = (m.arg, m.data) else {
        return Ok(Vec::new());
    };
    let data = data.get();
    if arg.channel == "books" {
        let rows: Vec<Depth> = serde_json::from_str(data)?;
        let read = |d: &Depth| {
            let sequence = u64::try_from(d.seq_id).map_err(|_| ScaleError::Invalid)?;
            let meta = c.meta(nanos(d.ts)?, received, sequence);
            let (bids, asks) = (c.levels(&d.bids)?, c.levels(&d.asks)?);
            Ok(if m.action == Some("snapshot") {
                Push::Snapshot(BookSnapshot { meta, bids, asks })
            } else {
                let delta = BookDelta {
                    meta,
                    first_sequence: u64::try_from(d.prev_seq_id + 1).unwrap_or(0),
                    bids,
                    asks,
                };
                Push::Update(d.prev_seq_id, delta)
            })
        };
        return rows.iter().map(read).collect();
    }
    if arg.channel == "trades-all" {
        let rows: Vec<RawTrade> = serde_json::from_str(data)?;
        let read = |r| Ok(Push::Trade(c.trade(r, received)?));
        return rows.iter().map(read).collect();
    }
    let name = arg.channel.strip_prefix("candle");
    let Some(interval) = Interval::ALL
        .into_iter()
        .find(|i| name == Some(name_of(*i)))
    else {
        return Ok(Vec::new());
    };
    let rows: Vec<Candle> = serde_json::from_str(data)?;
    let read = |r| Ok(Push::Bar(c.bar(interval, r, None, received)?));
    rows.iter().map(read).collect()
}

/// Barres d'une période, de la plus ancienne à la plus récente.
async fn candles(
    http: &reqwest::Client,
    host: Host,
    c: &Contract,
    interval: Interval,
) -> Result<Vec<Candle>, Error> {
    let mut all: Vec<Candle> = Vec::new();
    for _ in 0..BAR_PAGES {
        let after = all.last().map(|r| r.0.clone()).unwrap_or_default();
        let mut query = vec![
            ("instId", c.instrument.symbol.as_str()),
            ("bar", name_of(interval)),
            ("limit", BARS),
            // Sans effet hors des actions : leurs divisions sont corrigées.
            ("adjust", "forward"),
        ];
        if !after.is_empty() {
            query.push(("after", &after));
        }
        let page: Vec<Candle> = get(http, host, "market/candles", &query).await?;
        let is_last = page.len().to_string() != BARS;
        all.extend(page);
        if is_last {
            break;
        }
    }
    all.reverse();
    Ok(all)
}

/// Contrats achetés, puis vendus.
type Share = (i64, i64);
/// Parts de chaque barre close, par période et par début. Elles survivent à une coupure.
#[derive(Clone, Default)]
struct Shares(Arc<Mutex<HashMap<(Interval, i64), Share>>>);

impl Shares {
    fn of(&self, interval: Interval, start_ns: i64) -> Option<Share> {
        let all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        all.get(&(interval, start_ns)).copied()
    }

    /// Faux si tout était déjà connu.
    fn add(&self, interval: Interval, start_ns: i64, share: Share) -> bool {
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        all.insert((interval, start_ns), share).is_none()
    }

    /// Lit ce qui manque, de la barre la plus récente à la plus ancienne.
    async fn load(&self, http: &reqwest::Client, host: Host, c: &Contract, interval: Interval) {
        /// Début, ventes, achats.
        type Row = (String, String, String);
        // La bourse ne publie pas cette statistique à la minute.
        if interval == Interval::M1 {
            return;
        }
        let limit = SHARES.to_string();
        let mut end = String::new();
        for _ in 0..12 {
            let ask = || async {
                let mut query = vec![
                    ("instId", c.instrument.symbol.as_str()),
                    ("period", name_of(interval)),
                    ("unit", "1"),
                    ("limit", &limit),
                ];
                if !end.is_empty() {
                    query.push(("end", &end));
                }
                STATISTICS.turn().await;
                match get(http, host, "rubik/stat/taker-volume-contract", &query).await {
                    // Statistique absente pour ce contrat : inutile d'insister.
                    Err(Error::Refused(_)) => Ok(Vec::new()),
                    other => other,
                }
            };
            let rows: Vec<Row> = persist(ask).await;
            let open = interval.start_of(now_ns());
            let mut is_new = false;
            for (ts, sell, buy) in &rows {
                let read = |text: &str| c.lot.parse_nearest(text).ok();
                if let (Ok(ts), Some(buy), Some(sell)) = (nanos(ts), read(buy), read(sell))
                    && ts < open
                {
                    is_new |= self.add(interval, ts, (buy, sell));
                }
            }
            match rows.last() {
                Some(oldest) if is_new && rows.len() == SHARES => end.clone_from(&oldest.0),
                _ => return,
            }
        }
    }
}

/// Barres passées de toutes les périodes, puis les mêmes avec la part des achats et des ventes.
async fn past(
    http: reqwest::Client,
    host: Host,
    c: Contract,
    shares: Shares,
    out: mpsc::UnboundedSender<Event>,
) {
    let id = c.instrument.id;
    let read = |interval: Interval, rows: &[Candle]| {
        let now = now_ns();
        let one = |r: &Candle| {
            let start = interval.start_of(nanos(&r.0).ok()?);
            c.bar(interval, r, shares.of(interval, start), now).ok()
        };
        rows.iter().filter_map(one).collect::<Vec<_>>()
    };
    let mut all = Vec::new();
    for interval in Interval::ALL {
        let mut rows = persist(|| candles(&http, host, &c, interval)).await;
        let open = rows.pop_if(|r| !r.is_closed());
        let _ = out.send(Event::History(id, interval, read(interval, &rows)));
        // D'ordinaire, la barre en cours vient du flux ; un contrat calme n'en envoie pas.
        for bar in read(interval, open.as_slice()) {
            let _ = out.send(Event::Bar(bar));
        }
        all.push((interval, rows));
    }
    for (interval, rows) in all {
        shares.load(&http, host, &c, interval).await;
        let _ = out.send(Event::History(id, interval, read(interval, &rows)));
    }
}

async fn trades(
    http: &reqwest::Client,
    host: Host,
    c: &Contract,
    after: Option<u64>,
    limit: usize,
) -> Result<Vec<RawTrade>, Error> {
    let (after, limit) = (after.map(|a| a.to_string()), limit.to_string());
    let mut query = vec![("instId", c.instrument.symbol.as_str()), ("limit", &limit)];
    if let Some(after) = &after {
        query.push(("after", after));
    }
    TRADES.turn().await;
    get(http, host, "market/history-trades", &query).await
}

/// Lit une page d'un trou. Renvoie les transactions et ce qu'il reste du trou.
async fn page(
    http: &reqwest::Client,
    host: Host,
    c: &Contract,
    hole: Hole,
) -> Result<(Vec<Fill>, Option<Hole>), Error> {
    let end = hole.cursor.unwrap_or(hole.until);
    let mut rows = trades(http, host, c, Some(end), PAGE).await?;
    rows.reverse();
    fill(&rows, c, hole, now_ns())
}

fn fill(
    rows: &[RawTrade],
    c: &Contract,
    hole: Hole,
    now: i64,
) -> Result<(Vec<Fill>, Option<Hole>), Error> {
    let read = |r| c.trade(r, now);
    let mut page: Vec<Trade> = rows.iter().map(read).collect::<Result<_, _>>()?;
    let done = page.len() < PAGE
        || page.first().is_none_or(|t| {
            t.meta.ts_exchange_ns < hole.since_ns
                || hole.after.is_some_and(|after| t.meta.sequence <= after)
        });
    if !done {
        whole_orders(&mut page, |t| (t.meta.ts_exchange_ns, t.aggressor));
    }
    let rest = page.first().filter(|_| !done).map(|t| Hole {
        cursor: Some(t.meta.sequence),
        ..hole
    });
    let fills = page
        .into_iter()
        .filter(|t| hole.after.is_none_or(|after| t.meta.sequence > after))
        .map(|trade| Fill {
            first_sequence: trade.meta.sequence,
            trade,
        })
        .collect();
    Ok((fills, rest))
}

/// Tourne jusqu'à ce que le destinataire disparaisse, en se reconnectant seul.
/// `resync` demande un carnet neuf.
pub async fn run(
    http: reqwest::Client,
    symbol: &str,
    tx: Sender<Event>,
    mut resync: mpsc::UnboundedReceiver<InstrumentId>,
) {
    let mut contract: Option<Contract> = None;
    let mut last_trade = None;
    let mut holes = Holes::default();
    let shares = Shares::default();
    let mut sessions = Sessions::new(SOURCE, &tx);
    while sessions.begin() {
        let end = async {
            let host = reachable(&http).await?;
            let c = match &contract {
                Some(c) => c,
                None => {
                    let c = Contract::read(&http, host, symbol).await?;
                    send(&tx, Event::Instruments(vec![c.instrument.clone()]))?;
                    contract.insert(c)
                }
            };
            let kept = (&holes, &shares, &mut last_trade);
            session(&http, host, c, &tx, kept, &mut resync).await
        };
        let end = end.await;
        if matches!(end, Err(End::Failed(Error::Number(_)))) {
            // La bourse a pu changer le pas de cotation : tout repart de sa définition.
            (contract, last_trade, holes) = (None, None, Holes::default());
        }
        if !sessions.pause(end).await {
            return;
        }
    }
}

fn order(verb: &str, channels: &[String], symbol: &str) -> String {
    let args: Vec<_> = channels
        .iter()
        .map(|channel| serde_json::json!({ "channel": channel, "instId": symbol }))
        .collect();
    serde_json::json!({ "op": verb, "args": args }).to_string()
}

pub(crate) async fn link(http: &reqwest::Client, host: Host, path: &str) -> Result<Link, Error> {
    LINKS.turn().await;
    Link::open(http, &format!("{}/ws/v5/{path}", host.1), "ping").await
}
async fn open(
    http: &reqwest::Client,
    host: Host,
    path: &str,
    channels: &[String],
    symbol: &str,
) -> Result<Link, Error> {
    let mut link = link(http, host, path).await?;
    link.say(order("subscribe", channels, symbol)).await?;
    Ok(link)
}

async fn session(
    http: &reqwest::Client,
    host: Host,
    c: &Contract,
    tx: &Sender<Event>,
    (holes, shares, last_trade): (&Holes, &Shares, &mut Option<u64>),
    resync: &mut mpsc::UnboundedReceiver<InstrumentId>,
) -> Result<(), End> {
    let (id, symbol) = (c.instrument.id, c.instrument.symbol.as_str());
    let books = ["books".to_owned()];
    let mut flows = vec!["trades-all".to_owned()];
    flows.extend(Interval::ALL.map(|i| format!("candle{}", name_of(i))));
    let mut book = open(http, host, "public", &books, symbol).await?;
    let mut flow = open(http, host, "business", &flows, symbol).await?;

    let (loaded_tx, mut loaded) = mpsc::unbounded_channel::<Event>();
    // Abandonner l'ensemble à la fin de la session arrête les requêtes en cours.
    let mut tasks = JoinSet::new();
    let (h, k) = (http.clone(), c.clone());
    tasks.spawn(past(h, host, k, shares.clone(), loaded_tx.clone()));
    let (h, k) = (http.clone(), c.clone());
    let read = move |hole| {
        let (http, c) = (h.clone(), k.clone());
        async move { page(&http, host, &c, hole).await }
    };
    tasks.spawn(holes.clone().fill(id, loaded_tx, read));
    let missed = |after, until| holes.add(id, Hole::new(after, until, MOST_PAGES));

    let mut live = false;
    // Dernière mise à jour du carnet ; `None` en attendant un instantané.
    let mut sequence: Option<u64> = None;
    let mut watch = tokio::time::interval(Duration::from_secs(1));
    let calm = Instant::now() + CALM;
    let mut is_asked = false;
    let (quiet_tx, mut quiet) = mpsc::unbounded_channel();
    loop {
        let text = tokio::select! {
            text = book.next() => text?,
            text = flow.next() => text?,
            _ = watch.tick() => {
                book.check().await?;
                flow.check().await?;
                continue;
            }
            () = sleep_until(calm), if !is_asked => {
                is_asked = true;
                if last_trade.is_none() {
                    let (http, c, out) = (http.clone(), c.clone(), quiet_tx.clone());
                    tasks.spawn(async move {
                        let last = persist(|| trades(&http, host, &c, None, 1)).await;
                        let last = last.first().and_then(|t| number(&t.trade_id).ok());
                        let _ = last.map(|l| out.send(l));
                    });
                }
                continue;
            }
            // Toute transaction plus récente serait déjà arrivée par le flux.
            Some(last) = quiet.recv() => {
                if last_trade.is_none() {
                    *last_trade = Some(last);
                    missed(None, last + 1);
                }
                continue;
            }
            Some(_) = resync.recv() => {
                sequence = None;
                book.say(order("unsubscribe", &books, symbol)).await?;
                book.say(order("subscribe", &books, symbol)).await?;
                continue;
            }
            Some(event) = loaded.recv() => {
                send(tx, event)?;
                continue;
            }
        };
        if text == "pong" {
            if live {
                send(tx, Event::Connection(SOURCE, ConnectionState::Live))?;
            }
            continue;
        }
        if text.is_empty() {
            continue;
        }
        for push in parse(&text, now_ns(), c)? {
            if !live {
                live = true;
                send(tx, Event::Connection(SOURCE, ConnectionState::Live))?;
            }
            match push {
                Push::Snapshot(s) => {
                    sequence = Some(s.meta.sequence);
                    send(tx, Event::BookSnapshot(s))?;
                }
                Push::Update(previous, d) => match sequence {
                    Some(s) if s.cast_signed() == previous && d.meta.sequence > s => {
                        sequence = Some(d.meta.sequence);
                        send(tx, Event::BookDelta(d))?;
                    }
                    // En attente, ou simple signe de vie de la bourse.
                    None => {}
                    Some(s) if d.meta.sequence == s => {}
                    // Trou, ou numéros remis à zéro par la bourse.
                    Some(_) => {
                        sequence = None;
                        let gap = Gap {
                            instrument: id,
                            stream: Stream::Book,
                            missing: 1,
                        };
                        send(tx, Event::Gap(gap))?;
                        book.say(order("unsubscribe", &books, symbol)).await?;
                        book.say(order("subscribe", &books, symbol)).await?;
                    }
                },
                Push::Trade(t) => {
                    let new = t.meta.sequence;
                    match *last_trade {
                        Some(last) if new <= last => continue, // déjà reçue
                        Some(last) if new > last + 1 => {
                            missed(Some(last), new);
                            let gap = Gap {
                                instrument: id,
                                stream: Stream::Trades,
                                missing: new - last - 1,
                            };
                            send(tx, Event::Gap(gap))?;
                        }
                        Some(_) => {}
                        None => missed(None, new),
                    }
                    *last_trade = Some(new);
                    send(tx, Event::Trade(t))?;
                }
                Push::Bar(b) => send(tx, Event::Bar(b))?,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gold() -> Contract {
        let lot = Scale::from_step("1").unwrap();
        let value = Scale::from_step("0.001").unwrap();
        Contract {
            instrument: Instrument {
                id: InstrumentId(0),
                source: SOURCE,
                symbol: "XAU-USDT-SWAP".into(),
                price: Scale::from_step("0.1").unwrap(),
                qty: lot.times(&value).unwrap().simplified().unwrap(),
                coarse: 1,
            },
            lot,
        }
    }
    fn one(text: &str) -> Push {
        parse(text, 5, &gold()).unwrap().remove(0)
    }

    // Messages reçus de la bourse le 23 décembre 2026 (le carnet est abrégé).
    #[test]
    fn a_trade_is_counted_in_ounces() {
        let text = r#"{"arg":{"channel":"trades-all","instId":"XAU-USDT-SWAP"},"data":[{"instId":"XAU-USDT-SWAP","tradeId":"112261560","px":"3609.8","sz":"3","side":"sell","ts":"1797984937136","source":"0"}]}"#;
        let Push::Trade(t) = one(text) else {
            panic!("transaction attendue")
        };
        assert_eq!((t.price, t.qty), (Price(36_098), Qty(3)));
        assert_eq!(t.aggressor, Aggressor::Sell);
        assert_eq!(t.meta.sequence, 112_261_560);
        assert_eq!(t.meta.ts_exchange_ns, 1_797_984_937_136_000_000);
        // Trois contrats d'un millième d'once.
        assert_eq!(gold().instrument.qty.to_f64(t.qty.0), 0.003);
    }

    #[test]
    fn book_messages_follow_each_other() {
        let text = r#"{"arg":{"channel":"books","instId":"XAU-USDT-SWAP"},"action":"snapshot","data":[{"asks":[["3609.9","31476","0","13"],["3610","1295","0","3"]],"bids":[["3609.8","120","0","2"]],"ts":"1797984931205","checksum":0,"seqId":8248206673,"prevSeqId":-1}]}"#;
        let Push::Snapshot(s) = one(text) else {
            panic!("instantané attendu")
        };
        assert_eq!(s.meta.sequence, 8_248_206_673);
        assert_eq!((s.asks.len(), s.asks[1].price), (2, Price(36_100)));
        let text = r#"{"arg":{"channel":"books","instId":"XAU-USDT-SWAP"},"action":"update","data":[{"asks":[["3613.8","878","0","8"]],"bids":[["3593","17536","0","14"],["3592.9","0","0","0"]],"ts":"1797984931305","checksum":0,"seqId":8248206712,"prevSeqId":8248206673}]}"#;
        let Push::Update(previous, d) = one(text) else {
            panic!("mise à jour attendue")
        };
        assert_eq!(previous, 8_248_206_673);
        assert_eq!(d.first_sequence, s.meta.sequence + 1);
        assert_eq!(d.bids[1], level(35_929, 0));
    }
    fn level(price: i64, qty: i64) -> Level {
        Level {
            price: Price(price),
            qty: Qty(qty),
        }
    }

    #[test]
    fn a_bar_knows_its_buys_only_when_they_add_up() {
        let text = r#"{"arg":{"channel":"candle1Dutc","instId":"XAU-USDT-SWAP"},"data":[["1797984000000","3612.8","3613.4","3609.4","3609.8","426110","426.110","1539039.33400000","0"]]}"#;
        let Push::Bar(b) = one(text) else {
            panic!("barre attendue")
        };
        assert_eq!(
            (b.interval, b.start_ns),
            (Interval::D1, 1_797_984_000 * 1_000_000_000)
        );
        assert_eq!(
            (b.volume(), b.split, b.close),
            (426_110, false, Price(36_098))
        );
        // Montant ÷ quantité = prix moyen.
        let mean = b.notional as f64 / b.volume() as f64;
        assert!((36_094.0..=36_134.0).contains(&mean), "{mean}");
        let c = gold();
        let rows: Vec<Candle> =
            serde_json::from_str(r#"[["1797984000000","1","1","1","1","30","0.03","3","1"]]"#)
                .unwrap();
        let read = |share| c.bar(Interval::H1, &rows[0], share, 0).unwrap();
        let known = read(Some((10, 20)));
        assert_eq!(
            (known.buy, known.sell, known.split),
            (Qty(10), Qty(20), true)
        );
        assert!(!read(Some((10, 19))).split);
        assert_eq!(read(Some((10, 19))).volume(), 30);
    }

    #[test]
    fn refusals_and_service_messages() {
        let text = r#"{"event":"error","code":"60018","msg":"Wrong URL or channel","connId":"a"}"#;
        assert!(matches!(parse(text, 0, &gold()), Err(Error::Refused(m)) if m.contains("channel")));
        let text = r#"{"event":"notice","code":"64008","msg":"The connection will soon be closed for a service upgrade. Please reconnect.","connId":"a"}"#;
        assert!(matches!(parse(text, 0, &gold()), Err(Error::Closed)));
        let text = r#"{"event":"subscribe","arg":{"channel":"books","instId":"XAU-USDT-SWAP"},"connId":"a"}"#;
        assert!(parse(text, 0, &gold()).unwrap().is_empty());
    }

    #[test]
    fn a_page_of_trades_leaves_the_rest_of_the_hole() {
        let row = |id: u64| RawTrade {
            trade_id: id.to_string(),
            px: "3600".into(),
            sz: "1".into(),
            side: "buy".into(),
            // Les deux premières appartiennent au même ordre.
            ts: (1000 + id.max(102)).to_string(),
        };
        let hole = Hole {
            since_ns: 0,
            ..Hole::new(None, 201, 9)
        };
        let rows: Vec<_> = (101..=200).map(row).collect();
        let (fills, rest) = fill(&rows, &gold(), hole, 0).unwrap();
        assert_eq!((fills.len(), fills[0].first_sequence), (98, 103));
        assert_eq!(rest.unwrap().cursor, Some(103));
        // Le trou commence après la 150 : rien d'autre à lire.
        let known = Hole {
            after: Some(150),
            ..hole
        };
        let (fills, rest) = fill(&rows, &gold(), known, 0).unwrap();
        assert_eq!((fills.len(), fills[0].first_sequence), (50, 151));
        assert!(rest.is_none());
        // Une page incomplète est la dernière.
        assert!(fill(&rows[..9], &gold(), hole, 0).unwrap().1.is_none());
    }

    #[test]
    fn shares_are_kept_and_say_what_is_new() {
        let s = Shares::default();
        assert!(s.add(Interval::H1, 0, (1, 2)));
        assert!(!s.add(Interval::H1, 0, (1, 2)));
        assert_eq!(s.of(Interval::H1, 0), Some((1, 2)));
        assert_eq!(s.of(Interval::H4, 0), None);
    }
}
