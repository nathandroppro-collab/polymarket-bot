//! Contrats perpétuels et futures datés de plusieurs bourses : règles, état et clôtures.
//!
//! | Bourse | Demandes |
//! |---|---|
//! | OKX | `public/instruments`, `market/tickers`, `public/open-interest`, `public/mark-price`, `market/index-tickers`, `public/funding-rate`, `market/candles` |
//! | Hyperliquid | `metaAndAssetCtxs`, `predictedFundings`, `candleSnapshot` |
//! | Kraken | `derivatives/api/v3/tickers` |
//! | Deribit | `public/get_book_summary_by_currency` |

use std::collections::HashMap;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::coins::{Daily, Track, summary};
use super::read::day;
use super::{Call, Error};
use crate::hyperliquid::{
    Context, DEXES, INFO, Named, Universe, decimals, number, symbol_of, universe_query,
};

const OKX: &str = "https://openapi.okx.com/api/v5";
const KRAKEN: &str = "https://futures.kraken.com/derivatives/api/v3";
const DERIBIT: &str = "https://www.deribit.com/api/v2/public";
const DAY_MS: i64 = 86_400_000;
const HOUR_MS: f64 = 3_600_000.0;
/// Échéance des futures datés : 8 h UTC, chez toutes ces bourses.
const EXPIRY_MS: i64 = 8 * 3_600_000;
/// Chandeliers par page chez OKX.
const PAGE: i32 = 300;
/// Jours de clôtures gardés pour Hyperliquid.
const PAST: i64 = 400;
/// Montant échangé en 24 heures à partir duquel les clôtures d'un contrat d'Hyperliquid sont
/// lues : la bourse limite le nombre de demandes.
const BUSY: f64 = 1e6;
/// Indices, devises et fioul des écrans de marché, lus même s'ils s'échangent peu.
const KEPT: [&str; 5] = ["xyz:JP225", "xyz:KR200", "xyz:NIFTY", "xyz:GBP", "xyz:HO"];

/// Bourses de contrats à terme.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    Okx,
    Hyperliquid,
    Kraken,
    Deribit,
}

/// Règles d'un contrat perpétuel.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Contract {
    symbol: String,
    base: String,
    quote: String,
    /// « coin », « share » ou « goods » ; absent si la bourse ne le dit pas.
    group: Option<&'static str>,
    tick: f64,
    /// Plus petite quantité, en sous-jacent.
    step: f64,
    lever: Option<f64>,
    /// Première cotation, en ms.
    listed: Option<f64>,
}

/// État d'un contrat. Montants en dollars.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Derivative {
    symbol: String,
    base: String,
    /// Échéance en ms ; absente pour un contrat perpétuel.
    expires: Option<f64>,
    /// Cours de référence de la bourse, et indice au comptant.
    mark: Option<f64>,
    index: Option<f64>,
    interest: Option<f64>,
    volume: Option<f64>,
    /// Financement payé par les acheteurs aux vendeurs pour `hours` heures.
    funding: Option<f64>,
    hours: f64,
    /// Prochain paiement, en ms.
    next: Option<f64>,
}

/// Financement prévu sur une autre bourse, tel qu'Hyperliquid le relaie.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Predicted {
    base: String,
    venue: String,
    funding: f64,
    hours: f64,
    next: Option<f64>,
}

pub(super) fn okx(path: &str) -> Call {
    format!("{OKX}/{path}").into()
}
pub(super) fn info(body: serde_json::Value) -> Call {
    Call {
        body: Some(body),
        ..INFO.to_owned().into()
    }
}
fn universes() -> Vec<Call> {
    let ask = |dex| info(universe_query(dex, true));
    DEXES.into_iter().map(ask).collect()
}

/// Réponse d'OKX : un code, puis des lignes.
pub(super) fn rows<T: DeserializeOwned>(body: &[u8]) -> Result<Vec<T>, Error> {
    #[derive(Deserialize)]
    struct Answer<T> {
        code: String,
        msg: String,
        data: Vec<T>,
    }
    let a: Answer<T> = serde_json::from_slice(body)?;
    if a.code == "0" {
        Ok(a.data)
    } else {
        Err(Error::Refused(a.msg))
    }
}
/// Contrats d'Hyperliquid et leur état.
fn market(body: &[u8]) -> Result<impl Iterator<Item = (Named, Context)> + use<>, Error> {
    let (all, contexts): (Universe, Vec<Context>) = serde_json::from_slice(body)?;
    let both = all.universe.into_iter().zip(contexts);
    Ok(both.filter(|(n, _)| !n.is_delisted))
}
/// « xyz:SP500 » → « SP500 ».
fn base_of(name: &str) -> &str {
    name.split_once(':').map_or(name, |(_, base)| base)
}
fn positive(text: &str) -> Option<f64> {
    text.parse().ok().filter(|v: &f64| *v > 0.0)
}

// Règles

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rules {
    inst_id: String,
    inst_category: String,
    ct_type: String,
    ct_val: String,
    tick_sz: String,
    lot_sz: String,
    lever: String,
    list_time: String,
    state: String,
}
impl Rules {
    /// Contrat dont la quantité se compte en sous-jacent, ouvert aux échanges.
    fn is_plain(&self) -> bool {
        self.ct_type == "linear" && self.state == "live"
    }
}

pub fn contracts_calls(place: Place) -> Vec<Call> {
    match place {
        Place::Okx => vec![okx("public/instruments?instType=SWAP")],
        _ => universes(),
    }
}
pub fn okx_contracts(bodies: &[Vec<u8>]) -> Result<Vec<Contract>, Error> {
    let read = |r: Rules| {
        let (base, quote) = r.inst_id.strip_suffix("-SWAP")?.split_once('-')?;
        Some(Contract {
            base: base.to_owned(),
            quote: quote.to_owned(),
            group: match r.inst_category.as_str() {
                "1" => Some("coin"),
                "3" => Some("share"),
                "4" => Some("goods"),
                _ => None,
            },
            tick: positive(&r.tick_sz)?,
            step: positive(&r.lot_sz)? * positive(&r.ct_val)?,
            lever: positive(&r.lever),
            listed: positive(&r.list_time),
            symbol: r.inst_id.clone(),
        })
    };
    let plain = rows::<Rules>(&bodies[0])?
        .into_iter()
        .filter(Rules::is_plain);
    Ok(plain.filter_map(read).collect())
}
pub fn hyperliquid_contracts(bodies: &[Vec<u8>]) -> Result<Vec<Contract>, Error> {
    let mut out = Vec::new();
    for body in bodies {
        for (n, c) in market(body)? {
            let Some(price) = c.price() else { continue };
            out.push(Contract {
                symbol: symbol_of(&n.name),
                base: base_of(&n.name).to_owned(),
                quote: "USDC".into(),
                group: (!n.name.contains(':')).then_some("coin"),
                tick: 10f64.powi(-decimals(price, n.sz_decimals)),
                step: 10f64.powi(-n.sz_decimals),
                lever: n.max_leverage,
                listed: None,
            });
        }
    }
    Ok(out)
}

// État

pub fn state_calls(place: Place) -> Vec<Call> {
    match place {
        Place::Okx => vec![
            okx("market/tickers?instType=SWAP"),
            okx("market/tickers?instType=FUTURES"),
            okx("public/open-interest?instType=SWAP"),
            okx("public/open-interest?instType=FUTURES"),
            okx("public/mark-price?instType=SWAP"),
            okx("public/mark-price?instType=FUTURES"),
            okx("public/funding-rate?instId=ANY"),
            okx("market/index-tickers?quoteCcy=USDT"),
            okx("market/index-tickers?quoteCcy=USD"),
        ],
        Place::Hyperliquid => universes(),
        Place::Kraken => vec![format!("{KRAKEN}/tickers").into()],
        Place::Deribit => ["BTC", "ETH", "USDC"]
            .map(|c| {
                format!("{DERIBIT}/get_book_summary_by_currency?currency={c}&kind=future").into()
            })
            .into(),
    }
}

/// « 270326 » → échéance en ms.
pub(super) fn expiry(text: &str) -> Option<f64> {
    if text.len() != 6 || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let part = |i: usize| text.get(i..i + 2)?.parse::<u32>().ok();
    let day = day(2000 + part(0)?.cast_signed(), part(2)?, part(4)?);
    Some((i64::from(day) * DAY_MS + EXPIRY_MS) as f64)
}
/// « 26MAR27 » ou « 1JAN27 ».
fn worded(text: &str) -> Option<f64> {
    const MONTHS: &str = "JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC";
    let at = text.len().checked_sub(5)?;
    let (date, rest) = (text.get(..at)?, text.get(at..)?);
    let month = MONTHS.find(rest.get(..3)?).filter(|i| i % 3 == 0)? / 3 + 1;
    let year = 2000 + rest.get(3..)?.parse::<i32>().ok()?;
    let day = day(year, u32::try_from(month).ok()?, date.parse().ok()?);
    Some((i64::from(day) * DAY_MS + EXPIRY_MS) as f64)
}

pub fn okx_state(b: &[Vec<u8>]) -> Result<Vec<Derivative>, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Ticker {
        inst_id: String,
        last: String,
        vol_ccy24h: String,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct One {
        inst_id: String,
        #[serde(alias = "oiUsd", alias = "markPx", alias = "idxPx")]
        value: String,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Funding {
        inst_id: String,
        funding_rate: String,
        funding_time: String,
        next_funding_time: String,
    }
    let by_id = |bodies: &[Vec<u8>]| -> Result<HashMap<String, f64>, Error> {
        let mut all = HashMap::new();
        for body in bodies {
            let rows = rows::<One>(body)?.into_iter();
            all.extend(rows.filter_map(|r| Some((r.inst_id, r.value.parse().ok()?))));
        }
        Ok(all)
    };
    let (interest, mark) = (by_id(&b[2..4])?, by_id(&b[4..6])?);
    let index = by_id(&b[7..9])?;
    let funding: HashMap<_, _> = rows::<Funding>(&b[6])?
        .into_iter()
        .map(|f| (f.inst_id.clone(), f))
        .collect();
    let mut out = Vec::new();
    for body in &b[..2] {
        for t in rows::<Ticker>(body)? {
            // « BTC-USDT-SWAP » ou « BTC-USD-270326 ». Les contrats à cinq ans réservés à
            // l'Europe (« USD_UM_XPERP ») sont laissés de côté.
            let mut parts = t.inst_id.split('-');
            let (Some(base), Some(quote), Some(end)) = (parts.next(), parts.next(), parts.next())
            else {
                continue;
            };
            let expires = expiry(end);
            if quote.contains("XPERP") || end != "SWAP" && expires.is_none() {
                continue;
            }
            let quote = quote.trim_end_matches("_UM");
            let rate = funding.get(&t.inst_id).filter(|_| expires.is_none());
            let time = |text: &str| text.parse::<f64>().ok();
            let next = rate.and_then(|f| time(&f.funding_time));
            let after = rate.and_then(|f| time(&f.next_funding_time));
            out.push(Derivative {
                base: base.to_owned(),
                expires,
                mark: mark.get(&t.inst_id).copied(),
                index: index.get(&format!("{base}-{quote}")).copied(),
                interest: interest.get(&t.inst_id).copied(),
                volume: positive(&t.last)
                    .zip(t.vol_ccy24h.parse::<f64>().ok())
                    .map(|(p, v)| p * v),
                funding: rate.and_then(|f| f.funding_rate.parse().ok()),
                hours: next.zip(after).map_or(8.0, |(a, b)| (b - a) / HOUR_MS),
                next,
                symbol: t.inst_id.clone(),
            });
        }
    }
    Ok(out)
}

pub fn hyperliquid_state(bodies: &[Vec<u8>]) -> Result<Vec<Derivative>, Error> {
    let mut out = Vec::new();
    for body in bodies {
        for (n, c) in market(body)? {
            let mark = number(&c.mark_px);
            out.push(Derivative {
                symbol: symbol_of(&n.name),
                base: base_of(&n.name).to_owned(),
                index: number(&c.oracle_px),
                interest: number(&c.open_interest).zip(mark).map(|(q, p)| q * p),
                volume: number(&c.day_ntl_vlm),
                funding: number(&c.funding),
                // Payé chaque heure pleine.
                hours: 1.0,
                mark,
                ..Derivative::default()
            });
        }
    }
    Ok(out)
}

pub fn kraken_state(bodies: &[Vec<u8>]) -> Result<Vec<Derivative>, Error> {
    #[derive(Deserialize)]
    struct Answer {
        tickers: Vec<Ticker>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Ticker {
        symbol: String,
        pair: Option<String>,
        mark_price: Option<f64>,
        index_price: Option<f64>,
        open_interest: Option<f64>,
        volume_quote: Option<f64>,
        relative_funding_rate: Option<f64>,
        #[serde(default)]
        suspended: bool,
    }
    let read = |t: Ticker| {
        let base = t.pair.as_deref()?.split(':').next()?;
        // « P » : perpétuel, « F » : daté ; « F » : compté en sous-jacent, « I » : en dollars.
        let kind = t.symbol.get(..2)?;
        let expires = t.symbol.rsplit('_').next().and_then(expiry);
        let unit = match kind {
            "PF" | "FF" => t.mark_price?,
            "PI" | "FI" => 1.0,
            _ => return None,
        };
        Some(Derivative {
            base: if base == "XBT" { "BTC" } else { base }.to_owned(),
            expires,
            mark: t.mark_price,
            index: t.index_price,
            interest: t.open_interest.map(|q| q * unit),
            volume: t.volume_quote,
            funding: t.relative_funding_rate,
            hours: 1.0,
            next: None,
            symbol: t.symbol,
        })
    };
    let a: Answer = serde_json::from_slice(&bodies[0])?;
    let open = a.tickers.into_iter().filter(|t| !t.suspended);
    Ok(open.filter_map(read).collect())
}

pub fn deribit_state(bodies: &[Vec<u8>]) -> Result<Vec<Derivative>, Error> {
    #[derive(Deserialize)]
    struct Answer {
        result: Vec<Summary>,
    }
    #[derive(Deserialize)]
    struct Summary {
        instrument_name: String,
        base_currency: String,
        mark_price: Option<f64>,
        /// Indice au comptant.
        estimated_delivery_price: Option<f64>,
        open_interest: Option<f64>,
        volume_usd: Option<f64>,
        funding_8h: Option<f64>,
    }
    let mut out = Vec::new();
    for body in bodies {
        let a: Answer = serde_json::from_slice(body)?;
        for s in a.result {
            let Some((market, end)) = s.instrument_name.split_once('-') else {
                continue;
            };
            let expires = worded(end);
            if end != "PERPETUAL" && expires.is_none() {
                continue; // combinaison de deux échéances
            }
            // « BTC-… » se compte en dollars, « BTC_USDC-… » en sous-jacent.
            let unit = if market.contains('_') {
                s.mark_price
            } else {
                Some(1.0)
            };
            out.push(Derivative {
                base: s.base_currency,
                expires,
                mark: s.mark_price,
                index: s.estimated_delivery_price,
                interest: s.open_interest.zip(unit).map(|(q, u)| q * u),
                volume: s.volume_usd,
                funding: s.funding_8h,
                hours: 8.0,
                next: None,
                symbol: s.instrument_name,
            });
        }
    }
    Ok(out)
}

pub fn predicted_calls() -> Vec<Call> {
    vec![info(json!({ "type": "predictedFundings" }))]
}
pub fn predicted(bodies: &[Vec<u8>]) -> Result<Vec<Predicted>, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Rate {
        funding_rate: String,
        next_funding_time: Option<f64>,
        funding_interval_hours: Option<f64>,
    }
    type Row = (String, Vec<(String, Option<Rate>)>);
    let all: Vec<Row> = serde_json::from_slice(&bodies[0])?;
    let mut out = Vec::new();
    for (base, venues) in all {
        for (venue, rate) in venues {
            let Some(r) = rate else { continue };
            let Ok(funding) = r.funding_rate.parse() else {
                continue;
            };
            out.push(Predicted {
                base: base.clone(),
                venue,
                funding,
                hours: r.funding_interval_hours.unwrap_or(8.0),
                next: r.next_funding_time,
            });
        }
    }
    Ok(out)
}

// Clôtures quotidiennes

/// Jours d'un contrat, réduits à l'utile avant d'être gardés en mémoire.
#[derive(Serialize, Deserialize)]
struct Days {
    key: String,
    rows: Vec<Daily>,
}

pub fn okx_track_calls(bodies: &[Vec<u8>], today: i32) -> Result<Vec<Call>, Error> {
    let mut calls = Vec::new();
    // Le jour en cours occupe une place de la première page.
    let first = i64::from(today - PAGE + 1) * DAY_MS;
    for r in rows::<Rules>(&bodies[0])?.iter().filter(|r| r.is_plain()) {
        let page = |after: String| Call {
            key: r.inst_id.clone(),
            ..okx(&format!(
                "market/candles?instId={}&bar=1Dutc&limit={PAGE}&adjust=forward{after}",
                r.inst_id
            ))
        };
        calls.push(page(String::new()));
        if positive(&r.list_time).is_none_or(|t| t < first as f64) {
            calls.push(page(format!("&after={first}")));
        }
    }
    Ok(calls)
}
pub fn okx_days(call: &Call, body: &[u8], today: i32) -> Result<Vec<u8>, Error> {
    const WHAT: Error = Error::Unreadable("chandeliers d'OKX");
    let mut days = Vec::new();
    // Du plus récent au plus ancien : ouverture, o, h, l, c, contrats, sous-jacent, montant.
    for r in rows::<Vec<String>>(body)?.iter().rev() {
        let number =
            |i: usize| -> Result<f64, Error> { r.get(i).and_then(|t| t.parse().ok()).ok_or(WHAT) };
        let day = (number(0)? / DAY_MS as f64) as i32;
        if day < today {
            days.push(Daily {
                day,
                open: number(1)?,
                high: number(2)?,
                low: number(3)?,
                close: number(4)?,
                amount: number(7)?,
            });
        }
    }
    Ok(serde_json::to_vec(&Days {
        key: call.key.clone(),
        rows: days,
    })?)
}

pub fn hyperliquid_track_calls(bodies: &[Vec<u8>], today: i32) -> Result<Vec<Call>, Error> {
    let end = i64::from(today) * DAY_MS;
    let mut calls = Vec::new();
    for body in bodies {
        for (n, c) in market(body)? {
            let is_busy = number(&c.day_ntl_vlm).is_some_and(|v| v >= BUSY);
            if is_busy || KEPT.contains(&n.name.as_str()) {
                let request = json!({ "coin": n.name, "interval": "1d",
                    "startTime": end - PAST * DAY_MS, "endTime": end - 1 });
                calls.push(Call {
                    key: symbol_of(&n.name),
                    ..info(json!({ "type": "candleSnapshot", "req": request }))
                });
            }
        }
    }
    Ok(calls)
}
pub fn hyperliquid_days(call: &Call, body: &[u8], today: i32) -> Result<Vec<u8>, Error> {
    const WHAT: Error = Error::Unreadable("chandeliers d'Hyperliquid");
    #[derive(Deserialize)]
    struct Candle {
        t: i64,
        o: String,
        h: String,
        l: String,
        c: String,
        v: String,
    }
    let mut days = Vec::new();
    for c in serde_json::from_slice::<Vec<Candle>>(body)? {
        let number = |t: &str| t.parse::<f64>().map_err(|_| WHAT);
        let day = i32::try_from(c.t / DAY_MS).map_err(|_| WHAT)?;
        let close = number(&c.c)?;
        if day < today {
            days.push(Daily {
                day,
                open: number(&c.o)?,
                high: number(&c.h)?,
                low: number(&c.l)?,
                close,
                // La bourse ne donne que la quantité : le montant est au cours de clôture.
                amount: number(&c.v)? * close,
            });
        }
    }
    Ok(serde_json::to_vec(&Days {
        key: call.key.clone(),
        rows: days,
    })?)
}

/// `bodies` : réponses des contrats, déjà réduites, dans n'importe quel ordre.
pub fn tracks(bodies: &[Vec<u8>]) -> Result<Vec<Track>, Error> {
    let mut all: Vec<Days> = Vec::new();
    for body in bodies.iter().filter(|b| !b.is_empty()) {
        let new: Days = serde_json::from_slice(body)?;
        match all.last_mut().filter(|d| d.key == new.key) {
            Some(d) => d.rows.extend(new.rows),
            None => all.push(new),
        }
    }
    let mut out = Vec::with_capacity(all.len());
    for mut d in all {
        d.rows.sort_unstable_by_key(|r| r.day);
        d.rows.dedup_by_key(|r| r.day);
        let track = summary(&d.rows, Vec::new())?;
        if !track.is_empty() {
            out.push(track.named(d.key));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::*;

    const INSTRUMENTS: &str = r#"{"code":"0","msg":"","data":[
        {"instId":"XAU-USDT-SWAP","instCategory":"4","ctType":"linear","ctVal":"0.001","tickSz":"0.1","lotSz":"1","lever":"100","listTime":"1744192800563","state":"live"},
        {"instId":"BTC-USD-SWAP","instCategory":"1","ctType":"inverse","ctVal":"100","tickSz":"0.1","lotSz":"0.1","lever":"100","listTime":"1611916828000","state":"live"},
        {"instId":"CL-USDT-SWAP","instCategory":"4","ctType":"linear","ctVal":"0.1","tickSz":"0.01","lotSz":"1","lever":"50","listTime":"1797000000000","state":"live"}]}"#;
    const MARKET: &str = r#"[{"universe":[
        {"szDecimals":3,"name":"xyz:SP500","maxLeverage":50},
        {"szDecimals":2,"name":"xyz:VIX","maxLeverage":10,"isDelisted":true},
        {"szDecimals":1,"name":"xyz:EUR","maxLeverage":50}]},[
        {"funding":"0.00000625","openInterest":"59539.992","prevDayPx":"7345.7","dayNtlVlm":"277746006.87","premium":"-0.0002","oraclePx":"7322.0","markPx":"7320.3","midPx":"7320.15","impactPxs":["7320.1","7320.2"],"dayBaseVlm":"37956.008"},
        {"funding":"0.0","openInterest":"0.0","prevDayPx":"20.0","dayNtlVlm":"0.0","premium":null,"oraclePx":"20.0","markPx":"20.0","midPx":null,"impactPxs":null,"dayBaseVlm":"0.0"},
        {"funding":"0.0000125","openInterest":"100.0","prevDayPx":"1.07","dayNtlVlm":"900000.0","premium":null,"oraclePx":"1.0704","markPx":"1.0705","midPx":null,"impactPxs":null,"dayBaseVlm":"0.0"}]]"#;

    fn body(text: &str) -> Vec<u8> {
        text.as_bytes().to_vec()
    }

    #[test]
    fn rules_are_in_units_of_what_is_traded() {
        let all = okx_contracts(&[body(INSTRUMENTS)]).unwrap();
        assert_eq!(
            all.len(),
            2,
            "un contrat inverse n'a pas de quantité comparable"
        );
        let gold = &all[0];
        assert_eq!((gold.base.as_str(), gold.quote.as_str()), ("XAU", "USDT"));
        assert_eq!(
            (gold.group, gold.tick, gold.step),
            (Some("goods"), 0.1, 0.001)
        );
        let all = hyperliquid_contracts(&[body(MARKET)]).unwrap();
        assert_eq!(all.len(), 2, "un contrat retiré n'est pas proposé");
        assert_eq!(
            (all[0].symbol.as_str(), all[0].base.as_str()),
            ("xyz:SP500", "SP500")
        );
        assert_eq!((all[0].tick, all[0].step), (0.1, 0.001));
        // 1,0705 : cinq chiffres significatifs, et 6 − 1 = 5 décimales permises.
        assert_eq!(all[1].tick, 0.0001);
    }

    #[test]
    fn expiries_of_every_exchange() {
        // Vendredi 26 mars 2027, 8 h UTC.
        assert_eq!(expiry("270326"), Some(1_806_048_000_000.0));
        assert_eq!(worded("26MAR27"), Some(1_806_048_000_000.0));
        assert_eq!(worded("1JAN27"), Some(1_798_790_400_000.0));
        for text in ["SWAP", "PERPETUAL", "2703", "26ARM27", "FS-26MAR27"] {
            assert_eq!((expiry(text), worded(text)), (None, None), "{text}");
        }
    }

    #[test]
    fn state_of_okx_joins_its_answers() {
        let list = |rows: &str| body(&format!(r#"{{"code":"0","msg":"","data":[{rows}]}}"#));
        let bodies = [
            list(r#"{"instId":"BTC-USDT-SWAP","last":"47000","volCcy24h":"100"}"#),
            list(
                r#"{"instId":"BTC-USD-270326","last":"48000","volCcy24h":"2"},{"instId":"BTC-USD_UM_XPERP-310404","last":"1","volCcy24h":"1"}"#,
            ),
            list(r#"{"instId":"BTC-USDT-SWAP","oiUsd":"900"}"#),
            list(r#"{"instId":"BTC-USD-270326","oiUsd":"50"}"#),
            list(r#"{"instId":"BTC-USDT-SWAP","markPx":"47010"}"#),
            list(r#"{"instId":"BTC-USD-270326","markPx":"47990"}"#),
            list(
                r#"{"instId":"BTC-USDT-SWAP","fundingRate":"0.0001","fundingTime":"1798012800000","nextFundingTime":"1798027200000"}"#,
            ),
            list(r#"{"instId":"BTC-USDT","idxPx":"47005"}"#),
            list(r#"{"instId":"BTC-USD","idxPx":"47006"}"#),
        ];
        let all = okx_state(&bodies).unwrap();
        assert_eq!(all.len(), 2);
        let perp = &all[0];
        assert_eq!(
            (perp.mark, perp.index, perp.interest),
            (Some(47_010.0), Some(47_005.0), Some(900.0))
        );
        assert_eq!(
            (perp.volume, perp.funding, perp.hours),
            (Some(4_700_000.0), Some(0.0001), 4.0)
        );
        let dated = &all[1];
        assert_eq!(
            (dated.expires, dated.index),
            (expiry("270326"), Some(47_006.0))
        );
        assert_eq!(dated.funding, None);
        let refused = body(r#"{"code":"50011","msg":"Too Many Requests","data":[]}"#);
        assert!(okx_state(&vec![refused; 9]).is_err());
    }

    #[test]
    fn state_of_the_other_exchanges_is_in_dollars() {
        let all = hyperliquid_state(&[body(MARKET)]).unwrap();
        let interest = all[0].interest.unwrap();
        assert!((interest - 59_539.992 * 7320.3).abs() < 1e-3);
        assert_eq!((all[0].index, all[0].hours), (Some(7322.0), 1.0));

        let kraken = r#"{"result":"success","tickers":[
            {"symbol":"PF_XBTUSD","tag":"perpetual","pair":"XBT:USD","markPrice":47000.0,"indexPrice":46990.0,"openInterest":2.0,"volumeQuote":603.0,"relativeFundingRate":0.00001,"suspended":false},
            {"symbol":"PI_XBTUSD","tag":"perpetual","pair":"XBT:USD","markPrice":47000.0,"indexPrice":46990.0,"openInterest":500.0,"volumeQuote":3.0,"suspended":false},
            {"symbol":"FF_XBTUSD_270326","tag":"quarter","pair":"XBT:USD","markPrice":47500.0,"indexPrice":46990.0,"openInterest":1.0,"volumeQuote":3.0,"suspended":false},
            {"symbol":"in_xbtusd","last":1,"lastTime":"x"}]}"#;
        let all = kraken_state(&[body(kraken)]).unwrap();
        let read: Vec<_> = all
            .iter()
            .map(|d| (d.base.as_str(), d.interest, d.expires))
            .collect();
        assert_eq!(
            read,
            [
                ("BTC", Some(94_000.0), None),
                ("BTC", Some(500.0), None),
                ("BTC", Some(47_500.0), expiry("270326")),
            ]
        );

        let summary = |name: &str, base: &str, interest: f64| {
            format!(
                r#"{{"instrument_name":"{name}","base_currency":"{base}","mark_price":50.0,"estimated_delivery_price":49.0,"open_interest":{interest},"volume_usd":7.0,"funding_8h":0.0001}}"#
            )
        };
        let deribit = format!(
            r#"{{"result":[{},{},{},{}]}}"#,
            summary("BTC-PERPETUAL", "BTC", 700.0),
            summary("SOL_USDC-PERPETUAL", "SOL", 3.0),
            summary("BTC-26MAR27", "BTC", 20.0),
            summary("BTC-FS-26MAR27_PERP", "BTC", 1.0)
        );
        let all = deribit_state(&[body(&deribit)]).unwrap();
        let read: Vec<_> = all
            .iter()
            .map(|d| (d.symbol.as_str(), d.interest))
            .collect();
        assert_eq!(
            read,
            [
                ("BTC-PERPETUAL", Some(700.0)),
                ("SOL_USDC-PERPETUAL", Some(150.0)),
                ("BTC-26MAR27", Some(20.0))
            ]
        );
    }

    #[test]
    fn fundings_of_other_exchanges() {
        let text = r#"[["BTC",[["BinPerp",{"fundingRate":"0.00005","nextFundingTime":1797984000000,"fundingIntervalHours":4}],["HlPerp",{"fundingRate":"0.0000125","nextFundingTime":1797976800000,"fundingIntervalHours":1}],["BybitPerp",null]]]]"#;
        let all = predicted(&[body(text)]).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(
            (all[0].venue.as_str(), all[0].funding, all[0].hours),
            ("BinPerp", 0.000_05, 4.0)
        );
    }

    #[test]
    fn daily_closes_are_asked_in_pages_and_joined() {
        // 23 décembre 2026.
        let today = 20_810;
        let calls = okx_track_calls(&[body(INSTRUMENTS)], today).unwrap();
        let keys: Vec<_> = calls.iter().map(|c| c.key.as_str()).collect();
        assert_eq!(
            keys,
            ["XAU-USDT-SWAP", "XAU-USDT-SWAP", "CL-USDT-SWAP"],
            "une page suffit pour un contrat récent"
        );
        assert!(
            calls[1].url.ends_with("&after=1772150400000"),
            "{}",
            calls[1].url
        );
        let page = |days: &[(i64, &str)]| {
            let row = |(day, close): &(i64, &str)| {
                format!(
                    r#"["{}","10","12","8","{close}","1","1","500","1"]"#,
                    day * DAY_MS
                )
            };
            let rows: Vec<_> = days.iter().map(row).collect();
            body(&format!(
                r#"{{"code":"0","msg":"","data":[{}]}}"#,
                rows.join(",")
            ))
        };
        let newest = okx_days(
            &calls[0],
            &page(&[(20_810, "99"), (20_809, "11"), (20_808, "10")]),
            today,
        )
        .unwrap();
        let oldest = okx_days(&calls[1], &page(&[(20_807, "9")]), today).unwrap();
        let all = tracks(&[newest, oldest, Vec::new()]).unwrap();
        assert_eq!(all.len(), 1);
        let text = serde_json::to_value(&all[0]).unwrap();
        assert_eq!(
            (&text["key"], &text["first"]),
            (&json!("XAU-USDT-SWAP"), &json!(20_807))
        );
        assert_eq!(
            text["closes"],
            json!([9.0, 10.0, 11.0]),
            "le jour en cours vient du direct"
        );

        let calls = hyperliquid_track_calls(&[body(MARKET)], today).unwrap();
        assert_eq!(calls.len(), 1, "un contrat peu échangé n'est pas lu");
        assert_eq!(calls[0].key, "xyz:SP500");
        let pound = body(&MARKET.replace("xyz:EUR", "xyz:GBP"));
        assert_eq!(hyperliquid_track_calls(&[pound], today).unwrap().len(), 2);
        let candles = r#"[{"t":1797811200000,"T":1797897599999,"s":"xyz:SP500","i":"1d","o":"7300","c":"7345.7","h":"7350","l":"7290","v":"2","n":5}]"#;
        let days = hyperliquid_days(&calls[0], candles.as_bytes(), today).unwrap();
        let all = tracks(&[days]).unwrap();
        let text = serde_json::to_value(&all[0]).unwrap();
        assert_eq!(
            (&text["closes"], &text["volumes"]),
            (&json!([7345.7]), &json!([14_691.0]))
        );
    }

    #[test]
    fn every_exchange_has_its_calls() {
        for place in [
            Place::Okx,
            Place::Hyperliquid,
            Place::Kraken,
            Place::Deribit,
        ] {
            assert!(!state_calls(place).is_empty());
        }
        let bodies: HashSet<_> = universes()
            .iter()
            .map(|c| c.body.as_ref().unwrap().to_string())
            .collect();
        assert_eq!(bodies.len(), DEXES.len());
    }
}
