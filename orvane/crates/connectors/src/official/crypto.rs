//! Histoire et état des cryptomonnaies sur plusieurs plateformes : positions ouvertes,
//! financement, flux d'achats et de ventes, base des futures, prix et carnets au comptant.
//!
//! | Plateforme | Demandes |
//! |---|---|
//! | OKX | `rubik/stat/contracts/open-interest-volume`, `rubik/stat/contracts/long-short-account-ratio`, `rubik/stat/taker-volume`, `rubik/stat/taker-volume-contract`, `public/funding-rate-history`, `market/candles`, `market/index-candles`, `market/tickers`, `market/books-full` |
//! | Hyperliquid | `fundingHistory` |
//! | Deribit | `public/get_funding_rate_history` |
//! | Kraken | `derivatives/api/v3/historical-funding-rates`, `0/public/Ticker`, `0/public/Depth` |
//! | Coinbase | `products/{}/ticker`, `products/{}/book`, `products/{}/candles` |
//! | Binance | `klines`, `ticker/bookTicker`, `depth` |

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::venues::{expiry, info, okx, rows};
use super::{Call, Error};
use crate::binance::REST as BINANCE;

const COINBASE: &str = "https://api.exchange.coinbase.com";
const KRAKEN: &str = "https://api.kraken.com/0/public";
const KRAKEN_FUTURES: &str = "https://futures.kraken.com/derivatives/api/v3";
const DERIBIT: &str = "https://www.deribit.com/api/v2/public";
const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 24 * HOUR_MS;
/// Heures d'une année : un financement se compare en taux annuel.
const YEAR_HOURS: f64 = 8760.0;
/// Jours de financement gardés : OKX n'en donne pas plus.
const PAST_DAYS: i64 = 90;
/// Taux horaires qu'Hyperliquid renvoie en une fois.
const FUNDINGS: i64 = 500;
/// Cryptomonnaies cotées en dollars sur les quatre plateformes au comptant.
pub const SPOTS: [&str; 10] = [
    "BTC", "ETH", "SOL", "XRP", "DOGE", "ADA", "LINK", "LTC", "AVAX", "BCH",
];
/// Écarts au milieu du carnet auxquels la profondeur est mesurée, en %.
const DEPTHS: [f64; 4] = [0.1, 0.5, 1.0, 2.0];

/// Une série datée à la milliseconde. Un manque est `null`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Curve {
    pub key: String,
    pub ms: Vec<f64>,
    pub values: Vec<f64>,
}
impl Curve {
    /// Du plus ancien au plus récent, quel que soit l'ordre reçu.
    pub(super) fn new(key: &str, points: impl IntoIterator<Item = (f64, f64)>) -> Self {
        let mut points: Vec<_> = points
            .into_iter()
            .filter(|(ms, v)| ms.is_finite() && v.is_finite())
            .collect();
        points.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
        points.dedup_by_key(|p| p.0);
        let (ms, values) = points.into_iter().unzip();
        Self {
            key: key.to_owned(),
            ms,
            values,
        }
    }
}

/// Meilleurs prix d'une paire au comptant.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Spot {
    venue: &'static str,
    base: String,
    /// « USD » ou « USDT ».
    quote: &'static str,
    bid: f64,
    ask: f64,
    /// Quantité échangée en 24 heures.
    volume: Option<f64>,
}

/// Profondeur d'un carnet au comptant, en monnaie de cotation.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Depth {
    venue: &'static str,
    bid: f64,
    ask: f64,
    /// Montants à moins de 0,1, 0,5, 1 et 2 % du milieu ; absent si le carnet reçu s'arrête avant.
    bids: Vec<Option<f64>>,
    asks: Vec<Option<f64>>,
}

/// Un code de cryptomonnaie, qui va dans une adresse et dans un nom de fichier.
pub fn is_coin(text: &str) -> bool {
    (1..=12).contains(&text.len())
        && text
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
}

/// Réponse d'une plateforme ; une réponse vide vient d'un refus.
fn read<T: DeserializeOwned + Default>(body: &[u8]) -> Result<T, Error> {
    if body.is_empty() {
        return Ok(T::default());
    }
    Ok(serde_json::from_slice(body)?)
}
/// Lignes d'OKX ; aucune si la plateforme ne cote pas cette cryptomonnaie.
fn known<T: DeserializeOwned>(body: &[u8]) -> Result<Vec<T>, Error> {
    match rows(body) {
        _ if body.is_empty() => Ok(Vec::new()),
        Err(Error::Refused(_)) => Ok(Vec::new()),
        other => other,
    }
}
fn number(v: &Value) -> Option<f64> {
    v.as_f64().or_else(|| v.as_str()?.parse().ok())
}
/// Colonnes `a` et `b` de lignes d'OKX faites de textes.
fn columns(body: &[u8], a: usize, b: usize) -> Result<Vec<(f64, f64)>, Error> {
    Ok(pick(&rows::<Vec<String>>(body)?, a, b))
}
fn pick(rows: &[Vec<String>], a: usize, b: usize) -> Vec<(f64, f64)> {
    let read = |r: &Vec<String>| Some((r.get(a)?.parse().ok()?, r.get(b)?.parse().ok()?));
    rows.iter().filter_map(read).collect()
}

pub fn interest_calls(coin: &str) -> Vec<Call> {
    ["1H", "1D"]
        .map(|p| {
            okx(&format!(
                "rubik/stat/contracts/open-interest-volume?ccy={coin}&period={p}"
            ))
        })
        .into()
}
/// Positions ouvertes et montants échangés, en dollars, futures et perpétuels réunis.
pub fn interest(b: &[Vec<u8>]) -> Result<Vec<Curve>, Error> {
    Ok(vec![
        Curve::new("interest.1h", columns(&b[0], 0, 1)?),
        Curve::new("volume.1h", columns(&b[0], 0, 2)?),
        Curve::new("interest.1d", columns(&b[1], 0, 1)?),
        Curve::new("volume.1d", columns(&b[1], 0, 2)?),
    ])
}

pub fn ratio_calls(coin: &str) -> Vec<Call> {
    vec![okx(&format!(
        "rubik/stat/contracts/long-short-account-ratio?ccy={coin}&period=1H"
    ))]
}
/// Comptes acheteurs pour un compte vendeur.
pub fn ratio(b: &[Vec<u8>]) -> Result<Vec<Curve>, Error> {
    Ok(vec![Curve::new("accounts", columns(&b[0], 0, 1)?)])
}

pub fn funding_calls(coin: &str, now_ms: i64) -> Vec<Call> {
    let since = now_ms - PAST_DAYS * DAY_MS;
    let mut calls = vec![
        okx(&format!(
            "public/funding-rate-history?instId={coin}-USDT-SWAP&limit=400"
        )),
        format!(
            "{KRAKEN_FUTURES}/historical-funding-rates?symbol=PF_{}USD",
            if coin == "BTC" { "XBT" } else { coin }
        )
        .into(),
    ];
    // Seuls le bitcoin et l'ether ont leur propre contrat ; les autres se règlent en USDC.
    let name = if matches!(coin, "BTC" | "ETH") {
        coin.to_owned()
    } else {
        format!("{coin}_USDC")
    };
    for month in 0..3 {
        let end = now_ms - month * 30 * DAY_MS;
        calls.push(
            format!(
                "{DERIBIT}/get_funding_rate_history?instrument_name={name}-PERPETUAL\
                 &start_timestamp={}&end_timestamp={end}",
                end - 30 * DAY_MS
            )
            .into(),
        );
    }
    let mut start = since;
    while start < now_ms {
        let end = start + FUNDINGS * HOUR_MS - 1;
        calls.push(info(json!({ "type": "fundingHistory", "coin": coin,
            "startTime": start, "endTime": end })));
        start = end + 1;
    }
    calls
}
/// Taux annuels, en %. Une plateforme sans ce contrat n'a pas de courbe.
pub fn funding(b: &[Vec<u8>]) -> Result<Vec<Curve>, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Okx {
        funding_time: String,
        realized_rate: String,
    }
    #[derive(Deserialize, Default)]
    struct Kraken {
        #[serde(default)]
        rates: Vec<KrakenRate>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct KrakenRate {
        timestamp: String,
        relative_funding_rate: f64,
    }
    #[derive(Deserialize, Default)]
    struct Deribit {
        #[serde(default)]
        result: Vec<DeribitRate>,
    }
    #[derive(Deserialize)]
    struct DeribitRate {
        timestamp: f64,
        interest_1h: f64,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Hyperliquid {
        time: f64,
        funding_rate: String,
    }
    let yearly = |rate: f64, hours: f64| rate * YEAR_HOURS / hours * 100.0;

    // La période d'OKX a changé au fil du temps : elle se déduit des dates.
    let mut paid: Vec<(f64, f64)> = known::<Okx>(&b[0])?
        .iter()
        .filter_map(|r| Some((r.funding_time.parse().ok()?, r.realized_rate.parse().ok()?)))
        .collect();
    paid.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
    let okx = paid.windows(2).map(|w| {
        let hours = ((w[1].0 - w[0].0) / HOUR_MS as f64).clamp(1.0, 8.0);
        (w[1].0, yearly(w[1].1, hours))
    });
    let mut curves = vec![Curve::new("okx", okx)];

    let kraken: Kraken = read(&b[1])?;
    let first = paid.first().map_or(0.0, |p| p.0);
    let kraken = kraken
        .rates
        .iter()
        .filter_map(|r| Some((iso_ms(&r.timestamp)?, yearly(r.relative_funding_rate, 1.0))));
    curves.push(Curve::new("kraken", kraken.filter(|(ms, _)| *ms >= first)));

    let mut points = Vec::new();
    for body in &b[2..5] {
        let d: Deribit = read(body)?;
        points.extend(
            d.result
                .iter()
                .map(|r| (r.timestamp, yearly(r.interest_1h, 1.0))),
        );
    }
    curves.push(Curve::new("deribit", points));

    let mut points = Vec::new();
    for body in &b[5..] {
        // « null » : contrat inconnu de la plateforme.
        let rates: Option<Vec<Hyperliquid>> = read(body)?;
        for r in rates.unwrap_or_default() {
            if let Ok(rate) = r.funding_rate.parse::<f64>() {
                points.push((r.time, yearly(rate, 1.0)));
            }
        }
    }
    curves.push(Curve::new("hyperliquid", points));
    curves.retain(|c| !c.ms.is_empty());
    if curves.is_empty() {
        return Err(Error::Unreadable("financements"));
    }
    Ok(curves)
}
/// « 2026-12-23T00:00:00.000Z », toujours en temps universel.
fn iso_ms(text: &str) -> Option<f64> {
    let part = |range: std::ops::Range<usize>| text.get(range)?.parse::<u32>().ok();
    let day = super::read::day(part(0..4)?.cast_signed(), part(5..7)?, part(8..10)?);
    let seconds = part(11..13)? * 3600 + part(14..16)? * 60 + part(17..19)?;
    Some((i64::from(day) * DAY_MS + i64::from(seconds) * 1000) as f64)
}

/// Heures de flux gardées pour chaque plateforme.
const FLOW_PAGES: i64 = 5;
pub fn flow_calls(coin: &str, now_ms: i64) -> Vec<Call> {
    let mut calls = vec![
        format!("{BINANCE}/klines?symbol={coin}USDT&interval=1h&limit=500").into(),
        okx(&format!(
            "rubik/stat/taker-volume?ccy={coin}&instType=SPOT&period=1H"
        )),
    ];
    for page in 0..FLOW_PAGES {
        let end = (now_ms / HOUR_MS + 1 - page * 100) * HOUR_MS;
        calls.push(okx(&format!(
            "rubik/stat/taker-volume-contract?instId={coin}-USDT-SWAP&period=1H&unit=0\
             &limit=100&end={end}"
        )));
    }
    calls
}
/// Achats et ventes agressifs de chaque heure, en cryptomonnaie, et clôtures de Binance.
pub fn flows(b: &[Vec<u8>]) -> Result<Vec<Curve>, Error> {
    let klines: Vec<Vec<Value>> = read(&b[0])?;
    // Ouverture, o, h, l, c, volume, clôture, montant, nombre, achats agressifs.
    let split = |r: &Vec<Value>| {
        let (total, buy) = (number(r.get(5)?)?, number(r.get(9)?)?);
        Some((number(r.first()?)?, buy, total - buy, number(r.get(4)?)?))
    };
    let binance: Vec<_> = klines.iter().filter_map(split).collect();
    let mut curves = vec![
        Curve::new("binance.spot.buy", binance.iter().map(|r| (r.0, r.1))),
        Curve::new("binance.spot.sell", binance.iter().map(|r| (r.0, r.2))),
        Curve::new("binance.close", binance.iter().map(|r| (r.0, r.3))),
    ];
    // Début, ventes, achats.
    let spot = known(&b[1])?;
    curves.push(Curve::new("okx.spot.buy", pick(&spot, 0, 2)));
    curves.push(Curve::new("okx.spot.sell", pick(&spot, 0, 1)));
    let mut perp = [Vec::new(), Vec::new()];
    for body in &b[2..] {
        let page = known(body)?;
        for (at, points) in perp.iter_mut().enumerate() {
            points.extend(pick(&page, 0, at + 1));
        }
    }
    let [sell, buy] = perp;
    curves.push(Curve::new("okx.perp.buy", buy));
    curves.push(Curve::new("okx.perp.sell", sell));
    curves.retain(|c| !c.ms.is_empty());
    if curves.is_empty() {
        return Err(Error::Unreadable("flux d'achats et de ventes"));
    }
    Ok(curves)
}

/// Futures datés réglés dans la cryptomonnaie, puis leurs clôtures et celles de l'indice.
pub fn basis_first(coin: &str) -> Vec<Call> {
    let index = okx(&format!(
        "market/index-candles?instId={coin}-USD&bar=1Dutc&limit=100"
    ));
    let list = okx(&format!(
        "public/instruments?instType=FUTURES&instFamily={coin}-USD"
    ));
    vec![list, index]
}
pub fn basis_calls(bodies: &[Vec<u8>], _: i32) -> Result<Vec<Call>, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct One {
        inst_id: String,
    }
    let call = |o: One| {
        let mut call = okx(&format!(
            "market/candles?instId={}&bar=1Dutc&limit=100",
            o.inst_id
        ));
        call.key = o.inst_id;
        call
    };
    Ok(rows::<One>(&bodies[0])?.into_iter().map(call).collect())
}
/// Garde le nom du contrat avec sa réponse.
pub fn basis_keep(call: &Call, body: &[u8], _: i32) -> Result<Vec<u8>, Error> {
    let closes = columns(body, 0, 4)?;
    Ok(serde_json::to_vec(&(&call.key, closes))?)
}
/// Clôtures quotidiennes de l'indice, « index », et de chaque échéance, dont la date est la clé.
pub fn basis(b: &[Vec<u8>]) -> Result<Vec<Curve>, Error> {
    let mut curves = vec![Curve::new("index", columns(&b[1], 0, 4)?)];
    for body in b[2..].iter().filter(|b| !b.is_empty()) {
        let (name, closes): (String, Vec<(f64, f64)>) = serde_json::from_slice(body)?;
        if let Some(end) = name.rsplit('-').next().and_then(expiry) {
            curves.push(Curve::new(&format!("{end:.0}"), closes));
        }
    }
    Ok(curves)
}

pub fn spot_calls() -> Vec<Call> {
    let quoted: Vec<_> = SPOTS.iter().map(|c| format!("%22{c}USDT%22")).collect();
    let kraken = SPOTS.map(|c| format!("{}USD", if c == "BTC" { "XBT" } else { c }));
    let mut calls = vec![
        format!("{BINANCE}/ticker/24hr?symbols=%5B{}%5D", quoted.join(",")).into(),
        okx("market/tickers?instType=SPOT"),
        format!("{KRAKEN}/Ticker?pair={},USDTUSD", kraken.join(",")).into(),
    ];
    let ticker = |p: String| -> Call { format!("{COINBASE}/products/{p}/ticker").into() };
    calls.extend(SPOTS.iter().map(|c| ticker(format!("{c}-USD"))));
    calls.push(ticker("USDT-USD".into()));
    calls
}
/// Meilleurs prix de chaque cryptomonnaie, et du dollar numérique USDT en dollars.
pub fn spots(b: &[Vec<u8>]) -> Result<Vec<Spot>, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Binance {
        symbol: String,
        bid_price: String,
        ask_price: String,
        volume: String,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Okx {
        inst_id: String,
        bid_px: String,
        ask_px: String,
        vol24h: String,
    }
    let mut out = Vec::new();
    let mut add = |venue, base: &str, quote, bid: Option<f64>, ask: Option<f64>, volume| {
        if let (Some(bid), Some(ask)) = (bid, ask)
            && bid > 0.0
            && ask >= bid
        {
            out.push(Spot {
                venue,
                base: base.to_owned(),
                quote,
                bid,
                ask,
                volume,
            });
        }
    };
    let price = |t: &str| t.parse::<f64>().ok();
    for r in read::<Vec<Binance>>(&b[0])? {
        if let Some(base) = r.symbol.strip_suffix("USDT") {
            let (bid, ask) = (price(&r.bid_price), price(&r.ask_price));
            add("binance", base, "USDT", bid, ask, price(&r.volume));
        }
    }
    for r in known::<Okx>(&b[1])? {
        if let Some(base) = r.inst_id.strip_suffix("-USDT")
            && SPOTS.contains(&base)
        {
            let (bid, ask) = (price(&r.bid_px), price(&r.ask_px));
            add("okx", base, "USDT", bid, ask, price(&r.vol24h));
        }
    }
    // Kraken garde d'anciens noms : « XXBTZUSD », « XDGUSD », « USDTZUSD ».
    let kraken: Value = read(&b[2])?;
    for (name, t) in kraken["result"].as_object().into_iter().flatten() {
        let base = name.trim_end_matches("USD");
        let base = match base {
            "XXBTZ" | "XBT" => "BTC",
            "XETHZ" => "ETH",
            "XXRPZ" => "XRP",
            "XLTCZ" => "LTC",
            "XDG" | "XXDGZ" => "DOGE",
            "USDTZ" => "USDT",
            other => other,
        };
        let first = |k: &str, i: usize| number(&t[k][i]);
        add(
            "kraken",
            base,
            "USD",
            first("b", 0),
            first("a", 0),
            first("v", 1),
        );
    }
    let names = SPOTS.iter().copied().chain(["USDT"]);
    for (base, body) in names.zip(&b[3..]) {
        let t: Value = read(body)?;
        let get = |k: &str| number(&t[k]);
        add(
            "coinbase",
            base,
            "USD",
            get("bid"),
            get("ask"),
            get("volume"),
        );
    }
    if out.is_empty() {
        return Err(Error::Unreadable("prix au comptant"));
    }
    Ok(out)
}

pub fn depth_calls(coin: &str) -> Vec<Call> {
    let kraken = if coin == "BTC" { "XBT" } else { coin };
    vec![
        format!("{BINANCE}/depth?symbol={coin}USDT&limit=5000").into(),
        okx(&format!("market/books-full?instId={coin}-USDT&sz=5000")),
        format!("{KRAKEN}/Depth?pair={kraken}USD&count=500").into(),
        format!("{COINBASE}/products/{coin}-USD/book?level=2").into(),
    ]
}
fn depth_of(venue: &'static str, book: &Value) -> Option<Depth> {
    let side = |name: &str| -> Option<Vec<(f64, f64)>> {
        let level = |l: &Value| Some((number(&l[0])?, number(&l[1])?));
        book.get(name)?.as_array()?.iter().map(level).collect()
    };
    let (bids, asks) = (side("bids")?, side("asks")?);
    let (bid, ask) = (bids.first()?.0, asks.first()?.0);
    let middle = f64::midpoint(bid, ask);
    let sums = |levels: &[(f64, f64)]| {
        let end = levels
            .last()
            .map_or(0.0, |l| (l.0 / middle - 1.0).abs() * 100.0);
        DEPTHS
            .map(|far| {
                let inside = |l: &&(f64, f64)| (l.0 / middle - 1.0).abs() * 100.0 <= far;
                (end >= far).then(|| levels.iter().take_while(inside).map(|l| l.0 * l.1).sum())
            })
            .to_vec()
    };
    Some(Depth {
        venue,
        bid,
        ask,
        bids: sums(&bids),
        asks: sums(&asks),
    })
}
/// Une plateforme qui ne cote pas cette cryptomonnaie manque à la liste.
pub fn depth(b: &[Vec<u8>]) -> Result<Vec<Depth>, Error> {
    let [binance, okx, kraken, coinbase] = [&b[0], &b[1], &b[2], &b[3]].map(|b| read::<Value>(b));
    let kraken = kraken?;
    let kraken = kraken["result"].as_object().and_then(|o| o.values().next());
    let found = [
        depth_of("binance", &binance?),
        depth_of("okx", &okx?["data"][0]),
        kraken.and_then(|book| depth_of("kraken", book)),
        depth_of("coinbase", &coinbase?),
    ];
    let found: Vec<_> = found.into_iter().flatten().collect();
    if found.is_empty() {
        return Err(Error::Unreadable("carnets au comptant"));
    }
    Ok(found)
}

pub fn premium_calls() -> Vec<Call> {
    let candles =
        |p| -> Call { format!("{COINBASE}/products/{p}/candles?granularity=3600").into() };
    vec![
        candles("BTC-USD"),
        candles("USDT-USD"),
        format!("{BINANCE}/klines?symbol=BTCUSDT&interval=1h&limit=350").into(),
    ]
}
/// Clôtures horaires du bitcoin chez Coinbase et chez Binance, et de l'USDT en dollars.
pub fn premium(b: &[Vec<u8>]) -> Result<Vec<Curve>, Error> {
    // Heure en secondes, bas, haut, ouverture, clôture, volume.
    let coinbase = |body: &[u8]| -> Result<Vec<(f64, f64)>, Error> {
        let rows: Vec<Vec<f64>> = serde_json::from_slice(body)?;
        let read = |r: &Vec<f64>| Some((r.first()? * 1000.0, *r.get(4)?));
        Ok(rows.iter().filter_map(read).collect())
    };
    let klines: Vec<Vec<Value>> = serde_json::from_slice(&b[2])?;
    let binance = klines
        .iter()
        .filter_map(|r| Some((number(r.first()?)?, number(r.get(4)?)?)));
    Ok(vec![
        Curve::new("coinbase", coinbase(&b[0])?),
        Curve::new("usdt", coinbase(&b[1])?),
        Curve::new("binance", binance),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn okx_list(rows: &str) -> Vec<u8> {
        format!(r#"{{"code":"0","msg":"","data":[{rows}]}}"#).into_bytes()
    }
    fn find<'a>(all: &'a [Curve], key: &str) -> &'a Curve {
        all.iter().find(|c| c.key == key).unwrap()
    }

    #[test]
    fn only_codes_of_coins_are_accepted() {
        for name in ["BTC", "1INCH", "PEPE"] {
            assert!(is_coin(name));
        }
        for name in ["", "btc", "BTC-USD", "BTC&a=1", "../BTC", &"A".repeat(13)] {
            assert!(!is_coin(name), "{name}");
        }
    }

    #[test]
    fn curves_go_from_old_to_new() {
        let b = okx_list(r#"["2000","50","5"],["1000","40","4"]"#);
        let all = interest(&[b.clone(), b]).unwrap();
        let hours = find(&all, "interest.1h");
        assert_eq!(
            (hours.ms.as_slice(), hours.values.as_slice()),
            (&[1000.0, 2000.0][..], &[40.0, 50.0][..])
        );
        assert_eq!(find(&all, "volume.1d").values, [4.0, 5.0]);
    }

    #[test]
    fn fundings_are_compared_per_year() {
        let hour = HOUR_MS as f64;
        let okx = okx_list(&format!(
            r#"{{"fundingTime":"{}","realizedRate":"0.0001"}},{{"fundingTime":"{}","realizedRate":"0.0002"}}"#,
            16.0 * hour,
            8.0 * hour
        ));
        let kraken = br#"{"result":"success","rates":[{"timestamp":"1970-01-01T09:00:00Z","fundingRate":0.5,"relativeFundingRate":0.00001}]}"#.to_vec();
        let deribit = br#"{"result":[{"timestamp":36000000,"index_price":1,"interest_8h":0.0001,"interest_1h":0.00002,"prev_index_price":1}]}"#.to_vec();
        // Une plateforme qui refuse laisse une réponse vide.
        let empty = Vec::new();
        let hl =
            br#"[{"coin":"BTC","fundingRate":"0.0000125","premium":"0","time":36000000}]"#.to_vec();
        let all = funding(&[
            okx,
            kraken,
            deribit,
            empty.clone(),
            empty,
            hl,
            b"null".to_vec(),
        ])
        .unwrap();
        let changed = b"<html>".to_vec();
        let unreadable = funding(&vec![changed; 7]);
        assert!(unreadable.is_err(), "un format changé est une erreur");
        let near = |key: &str, wanted: f64| {
            let v = find(&all, key).values[0];
            assert!((v - wanted).abs() < 1e-9, "{key} : {v}");
        };
        // 0,01 % toutes les huit heures : 10,95 % par an.
        near("okx", 10.95);
        near("kraken", 8.76);
        near("deribit", 17.52);
        near("hyperliquid", 10.95);
        assert_eq!(
            iso_ms("2026-12-23T00:36:16.017Z"),
            Some(1_797_986_176_000.0)
        );
    }

    #[test]
    fn flows_split_buys_from_sells() {
        let klines = br#"[[3600000,"1","1","1","1","10",7199999,"0",5,"6","0","0"]]"#.to_vec();
        // OKX donne les ventes avant les achats.
        let spot = okx_list(r#"["3600000","3","7"]"#);
        let perp = okx_list(r#"["3600000","20","30"]"#);
        let more = okx_list(r#"["0","1","2"],["3600000","20","30"]"#);
        let all = flows(&[klines, spot, perp, more]).unwrap();
        assert_eq!(find(&all, "binance.spot.buy").values, [6.0]);
        assert_eq!(find(&all, "binance.spot.sell").values, [4.0]);
        assert_eq!(find(&all, "binance.close").values, [1.0]);
        assert_eq!(find(&all, "okx.spot.buy").values, [7.0]);
        assert_eq!(
            find(&all, "okx.perp.buy").values,
            [2.0, 30.0],
            "deux pages se recouvrent"
        );
        // Une cryptomonnaie absente de Binance garde ses autres flux.
        let refused = Vec::new();
        let spot = okx_list(r#"["3600000","3","7"]"#);
        assert_eq!(flows(&[refused.clone(), spot]).unwrap().len(), 2);
        assert!(flows(&[refused.clone(), refused]).is_err());
    }

    #[test]
    fn every_expiry_keeps_its_closes() {
        let list = okx_list(r#"{"instId":"BTC-USD-270326"},{"instId":"BTC-USD-270625"}"#);
        let calls = basis_calls(std::slice::from_ref(&list), 0).unwrap();
        assert_eq!(calls[0].key, "BTC-USD-270326");
        let candle = r#"["1797984000000","1","1","1","47858.8","1","1","1","0"]"#;
        let kept = basis_keep(&calls[0], &okx_list(candle), 0).unwrap();
        let index = okx_list(r#"["1797984000000","1","1","1","47393.3","0"]"#);
        let all = basis(&[list, index, kept, Vec::new()]).unwrap();
        assert_eq!(find(&all, "index").values, [47_393.3]);
        assert_eq!(find(&all, "1806048000000").values, [47_858.8]);
        assert_eq!(
            all.len(),
            2,
            "une échéance refusée manque, sans tout perdre"
        );
    }

    #[test]
    fn spot_prices_of_four_exchanges() {
        let mut bodies = vec![
            br#"[{"symbol":"BTCUSDT","bidPrice":"47465.44","askPrice":"47465.45","volume":"33000"}]"#.to_vec(),
            okx_list(r#"{"instId":"BTC-USDT","bidPx":"47456","askPx":"47456.5","vol24h":"9000"},{"instId":"PEOPLE-EUR","bidPx":"1","askPx":"2","vol24h":"1"}"#),
            br#"{"error":[],"result":{"XXBTZUSD":{"a":["47393.9","1","1"],"b":["47393.8","1","1"],"v":["1","2500"]},"USDTZUSD":{"a":["0.99872","1","1"],"b":["0.99871","1","1"],"v":["1","5"]}}}"#.to_vec(),
        ];
        bodies.push(br#"{"ask":"47386.99","bid":"47386.98","volume":"17524.6"}"#.to_vec());
        // Une paire suspendue n'a pas de prix.
        bodies.extend(SPOTS[1..].iter().map(|_| b"{}".to_vec()));
        bodies.push(br#"{"ask":"0.99874","bid":"0.99873","volume":"28930948"}"#.to_vec());
        let all = spots(&bodies).unwrap();
        let read: Vec<_> = all
            .iter()
            .map(|s| (s.venue, s.base.as_str(), s.quote))
            .collect();
        assert_eq!(
            read,
            [
                ("binance", "BTC", "USDT"),
                ("okx", "BTC", "USDT"),
                ("kraken", "USDT", "USD"),
                ("kraken", "BTC", "USD"),
                ("coinbase", "BTC", "USD"),
                ("coinbase", "USDT", "USD"),
            ]
        );
        assert_eq!(all[3].volume, Some(2500.0));
    }

    #[test]
    fn depth_is_unknown_beyond_the_last_level() {
        let book = json!({
            "bids": [["100", "1"], ["99.6", "2"], ["99", "3"]],
            "asks": [["100.1", "1"], ["100.4", "2"]],
        });
        let d = depth_of("okx", &book).unwrap();
        assert_eq!((d.bid, d.ask), (100.0, 100.1));
        // À 0,1 % : le premier niveau. À 0,5 % : les deux premiers. À 2 % : inconnu.
        assert_eq!(d.bids[0], Some(100.0));
        assert_eq!(d.bids[1], Some(100.0 + 199.2));
        assert_eq!(d.bids[3], None);
        assert_eq!(d.asks[1], None);
        let none = [
            b"{}".to_vec(),
            b"{}".to_vec(),
            b"{}".to_vec(),
            b"{}".to_vec(),
        ];
        assert!(depth(&none).is_err());
    }

    #[test]
    fn hourly_closes_for_the_premium() {
        let coinbase = b"[[7200,1,3,2,47444.04,39.9],[3600,1,3,2,47000,1]]".to_vec();
        let usdt = b"[[3600,1,1,1,0.9987,5]]".to_vec();
        let binance = br#"[[3600000,"1","1","1","47100","1",0,"1",1,"1","1","0"]]"#.to_vec();
        let all = premium(&[coinbase, usdt, binance]).unwrap();
        assert_eq!(find(&all, "coinbase").ms, [3_600_000.0, 7_200_000.0]);
        assert_eq!(find(&all, "coinbase").values, [47_000.0, 47_444.04]);
        assert_eq!(find(&all, "binance").values, [47_100.0]);
    }
}
