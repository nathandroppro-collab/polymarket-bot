//! Paires de Binance, leurs clôtures, et capitalisations de CoinGecko.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{Call, Error};
use crate::binance::REST as BINANCE;

const COINGECKO: &str = "https://api.coingecko.com/api/v3";
const DAY_MS: i64 = 86_400_000;
/// Jours dont le montant échangé est gardé.
const VOLUMES: usize = 90;
/// Jours d'un an, pour les plus hauts et les plus bas.
const YEAR: usize = 365;
/// Jours de l'amplitude moyenne.
const RANGE: usize = 14;
/// Groupe de comptes que Binance n'ouvre qu'aux jetons d'actions. Relevé le 22 décembre 2026,
/// non documenté ; le nom de ces jetons finit toujours par « B ».
const SHARES: &str = "TRD_GRP_261";

/// Une paire en cotation et ses règles.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Pair {
    symbol: String,
    base: String,
    quote: String,
    tick: f64,
    step: f64,
    /// Montant minimal d'un ordre.
    least: Option<f64>,
    /// Jeton qui suit une action ou un fonds coté.
    share: bool,
    margin: bool,
}

/// Clôtures quotidiennes d'une paire contre USDT, un rang par jour depuis `first`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Track {
    #[serde(default)]
    key: String,
    first: i32,
    /// `null` : aucun échange ce jour-là.
    closes: Vec<Option<f64>>,
    /// Montants échangés les derniers jours, le plus récent à la fin.
    volumes: Vec<f64>,
    /// Amplitude quotidienne moyenne sur 14 jours, en % du cours.
    range: Option<f64>,
    high: f64,
    low: f64,
    /// Fractionnements dont l'effet a été retiré : jour, et facteur appliqué aux cours d'avant.
    splits: Vec<(i32, f64)>,
}

impl Track {
    pub fn is_empty(&self) -> bool {
        self.closes.is_empty()
    }
    pub fn named(self, key: String) -> Self {
        Self { key, ..self }
    }
}

/// Capitalisations, en dollars.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Coins {
    total: f64,
    volume: f64,
    /// Parts du bitcoin et de l'ether dans la capitalisation totale, en %.
    bitcoin: Option<f64>,
    ether: Option<f64>,
    list: Vec<Coin>,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Coin {
    id: String,
    symbol: String,
    name: String,
    /// Sert à vérifier qu'une paire de Binance porte bien sur cette cryptomonnaie.
    price: Option<f64>,
    cap: f64,
    supply: Option<f64>,
    /// Quantité qui existera au plus ; absente si elle n'est pas limitée.
    limit: Option<f64>,
    peak: Option<f64>,
    peak_day: Option<String>,
}
pub fn pairs_call() -> Call {
    format!("{BINANCE}/exchangeInfo?permissions=SPOT").into()
}
pub fn coins_calls(_: &[Vec<u8>], _: i32) -> Result<Vec<Call>, Error> {
    let page = |n| -> Call {
        format!("{COINGECKO}/coins/markets?vs_currency=usd&per_page=250&page={n}").into()
    };
    let mut calls: Vec<Call> = (1..=3).map(page).collect();
    calls.push(format!("{COINGECKO}/global").into());
    Ok(calls)
}
/// Paires contre USDT, dans l'ordre de la bourse.
fn quoted(body: &[u8]) -> Result<impl Iterator<Item = Pair>, Error> {
    Ok(pairs(body)?.into_iter().filter(|p| p.quote == "USDT"))
}
pub fn track_calls(bodies: &[Vec<u8>], _: i32) -> Result<Vec<Call>, Error> {
    let call = |p: Pair| -> Call {
        // Un nom peut être en chinois.
        let mut url = String::from("symbol=");
        for b in p.symbol.bytes() {
            if b.is_ascii_alphanumeric() {
                url.push(char::from(b));
            } else {
                url.push_str(&format!("%{b:02X}"));
            }
        }
        Call {
            share: p.share,
            ..format!("{BINANCE}/klines?{url}&interval=1d&limit=1000").into()
        }
    };
    Ok(quoted(&bodies[0])?.map(call).collect())
}

/// Mille jours de chandeliers, réduits à ce que l'interface utilise.
pub fn shorten(call: &Call, body: &[u8], today: i32) -> Result<Vec<u8>, Error> {
    Ok(serde_json::to_vec(&track(body, today, call.share)?)?)
}

/// Un jour de cotation ; `amount` : montant échangé.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Daily {
    pub day: i32,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub amount: f64,
}
/// Rapports usuels d'un fractionnement ou d'un regroupement.
const RATIOS: [f64; 17] = [
    1.5, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 10.0, 12.0, 15.0, 20.0, 25.0, 30.0, 40.0, 50.0, 100.0,
];
/// Ces jetons s'échangent sans pause : une clôture et l'ouverture suivante diffèrent de moins
/// de 3 %. Au-delà de ce saut, l'unité a changé.
const JUMP: f64 = 1.45;
/// Un fractionnement en pleine journée ne laisse pas de saut. Aucune action, même à levier, ne
/// varie autant d'un jour à l'autre.
const TOO_MUCH: f64 = 2.5;

/// Ramène les cours d'avant un fractionnement à l'unité d'après, comme le font les bourses.
/// Pour les jetons d'actions seulement : une cryptomonnaie peut vraiment varier autant.
fn unsplit(bars: &mut [Daily]) -> Vec<(i32, f64)> {
    let far = |ratio: f64, limit: f64| ratio.ln().abs() > limit.ln();
    let usual = |ratio: f64| {
        let size = ratio.ln().abs();
        let gap = |r: &&f64| (r.ln() - size).abs();
        let near = RATIOS.iter().min_by(|a, b| gap(a).total_cmp(&gap(b)));
        near.map_or(ratio, |r| if ratio > 1.0 { *r } else { 1.0 / r })
    };
    let mut splits = Vec::new();
    for i in (1..bars.len()).rev() {
        let before = bars[i - 1].close;
        let (jump, move_) = (bars[i].open / before, bars[i].close / before);
        let factor = if far(jump, JUMP) {
            usual(jump)
        } else if far(move_, TOO_MUCH) {
            // Les extrêmes du jour mêlent les deux unités.
            let factor = usual(move_);
            let (open, close) = (bars[i].open * factor, bars[i].close);
            (bars[i].open, bars[i].high, bars[i].low) = (open, open.max(close), open.min(close));
            factor
        } else {
            continue;
        };
        for b in &mut bars[..i] {
            for price in [&mut b.open, &mut b.high, &mut b.low, &mut b.close] {
                *price *= factor;
            }
        }
        splits.push((bars[i].day, factor));
    }
    splits.reverse();
    splits
}

fn track(body: &[u8], today: i32, share: bool) -> Result<Track, Error> {
    const WHAT: Error = Error::Unreadable("chandeliers de Binance");
    let rows: Vec<Value> = serde_json::from_slice(body)?;
    // Ouverture, puis o, h, l, c, volume, clôture et montant.
    let mut bars = Vec::with_capacity(rows.len());
    for row in &rows {
        let opened = row.get(0).and_then(Value::as_i64).ok_or(WHAT)?;
        let day = i32::try_from(opened / DAY_MS).map_err(|_| WHAT)?;
        let number = |i: usize| -> Result<f64, Error> {
            let text = row.get(i).and_then(Value::as_str).ok_or(WHAT)?;
            text.parse().map_err(|_| WHAT)
        };
        // Le jour en cours vient du flux.
        if day < today {
            bars.push(Daily {
                day,
                open: number(1)?,
                high: number(2)?,
                low: number(3)?,
                close: number(4)?,
                amount: number(7)?,
            });
        }
    }
    let splits = if share {
        unsplit(&mut bars)
    } else {
        Vec::new()
    };
    summary(&bars, splits)
}

/// Ce que l'interface utilise de jours consécutifs, du plus ancien au plus récent.
pub fn summary(bars: &[Daily], splits: Vec<(i32, f64)>) -> Result<Track, Error> {
    const WHAT: Error = Error::Unreadable("chandeliers dans le désordre");
    let Some(first) = bars.first().map(|b| b.day) else {
        return Ok(Track::default());
    };
    let mut out = Track {
        first,
        splits,
        ..Track::default()
    };
    // Un cours ajusté n'a pas plus de chiffres utiles que l'original.
    let short = |v: f64| format!("{v:.7e}").parse().unwrap_or(v);
    for b in bars {
        let place = usize::try_from(b.day - first).map_err(|_| WHAT)?;
        out.closes.resize(place, None);
        out.closes.push(Some(short(b.close)));
    }
    let last = |n: usize| &bars[bars.len().saturating_sub(n)..];
    out.volumes = last(VOLUMES).iter().map(|b| b.amount.round()).collect();
    out.high = last(YEAR).iter().map(|b| b.high).fold(0.0, f64::max);
    out.low = last(YEAR)
        .iter()
        .map(|b| b.low)
        .fold(f64::INFINITY, f64::min);
    (out.high, out.low) = (short(out.high), short(out.low));
    // Il faut aussi la clôture de la veille du premier des quatorze jours.
    let recent = last(RANGE + 1);
    if recent.len() == RANGE + 1 {
        let wide = |w: &[Daily]| w[1].high.max(w[0].close) - w[1].low.min(w[0].close);
        let sum: f64 = recent.windows(2).map(wide).sum();
        let close = recent[RANGE].close;
        out.range = (close > 0.0).then(|| (sum / RANGE as f64 / close * 1e6).round() / 1e4);
    }
    Ok(out)
}
/// Le premier texte donne les paires ; chacun des suivants, une paire déjà réduite.
pub fn tracks(bodies: &[Vec<u8>]) -> Result<Vec<Track>, Error> {
    let mut out = Vec::with_capacity(bodies.len());
    for (pair, body) in quoted(&bodies[0])?.zip(&bodies[1..]) {
        // Refus isolé, ou paire ouverte aujourd'hui.
        if body.is_empty() {
            continue;
        }
        let track: Track = serde_json::from_slice(body)?;
        if !track.is_empty() {
            out.push(track.named(pair.symbol));
        }
    }
    Ok(out)
}

pub fn pairs(body: &[u8]) -> Result<Vec<Pair>, Error> {
    #[derive(Deserialize)]
    struct Info {
        symbols: Vec<Symbol>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Symbol {
        symbol: String,
        status: String,
        base_asset: String,
        quote_asset: String,
        is_margin_trading_allowed: bool,
        filters: Vec<Filter>,
        #[serde(default)]
        permission_sets: Vec<Vec<String>>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Filter {
        tick_size: Option<String>,
        step_size: Option<String>,
        min_notional: Option<String>,
        filter_type: String,
    }
    let info: Info = serde_json::from_slice(body)?;
    let mut out = Vec::new();
    for s in info.symbols.into_iter().filter(|s| s.status == "TRADING") {
        let find = |kind: &str, field: fn(&Filter) -> &Option<String>| {
            let filter = s.filters.iter().find(|f| f.filter_type == kind)?;
            field(filter).as_ref()?.parse::<f64>().ok()
        };
        let sizes = (
            find("PRICE_FILTER", |f| &f.tick_size),
            find("LOT_SIZE", |f| &f.step_size),
        );
        let (Some(tick), Some(step)) = sizes else {
            return Err(Error::Unreadable("règles des paires de Binance"));
        };
        let least = find("NOTIONAL", |f| &f.min_notional);
        let share =
            s.base_asset.ends_with('B') && s.permission_sets.iter().flatten().any(|g| g == SHARES);
        out.push(Pair {
            least,
            share,
            tick,
            step,
            symbol: s.symbol,
            base: s.base_asset,
            quote: s.quote_asset,
            margin: s.is_margin_trading_allowed,
        });
    }
    if out.is_empty() {
        return Err(Error::Unreadable("paires de Binance"));
    }
    Ok(out)
}

#[derive(Deserialize)]
struct Listed {
    id: String,
    symbol: String,
    name: String,
    #[serde(default)]
    current_price: Option<f64>,
    market_cap: Option<f64>,
    circulating_supply: Option<f64>,
    max_supply: Option<f64>,
    ath: Option<f64>,
    ath_date: Option<String>,
}
pub fn coins(bodies: &[Vec<u8>]) -> Result<Coins, Error> {
    #[derive(Deserialize)]
    struct Global {
        data: Totals,
    }
    #[derive(Deserialize)]
    struct Totals {
        total_market_cap: Dollars,
        total_volume: Dollars,
        market_cap_percentage: Value,
    }
    #[derive(Deserialize)]
    struct Dollars {
        usd: f64,
    }
    let (global, pages) = bodies
        .split_last()
        .ok_or(Error::Unreadable("capitalisations de CoinGecko"))?;
    let totals = serde_json::from_slice::<Global>(global)?.data;
    let part = |c: &str| totals.market_cap_percentage.get(c).and_then(Value::as_f64);
    let mut out = Coins {
        total: totals.total_market_cap.usd,
        volume: totals.total_volume.usd,
        bitcoin: part("btc"),
        ether: part("eth"),
        list: Vec::new(),
    };
    for page in pages {
        for c in serde_json::from_slice::<Vec<Listed>>(page)? {
            let Some(cap) = c.market_cap.filter(|v| *v > 0.0) else {
                continue;
            };
            out.list.push(Coin {
                cap,
                id: c.id,
                symbol: c.symbol.to_uppercase(),
                name: c.name,
                price: c.current_price,
                supply: c.circulating_supply,
                limit: c.max_supply,
                peak: c.ath,
                // « 2025-10-06T10:57:42.000Z » : le jour suffit.
                peak_day: c.ath_date.and_then(|d| d.get(..10).map(str::to_owned)),
            });
        }
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;

    const TODAY: i32 = 20_000;

    /// Un chandelier par jour jusqu'à la veille : cours de 100, 101, 102…
    fn bars(days: std::ops::Range<i32>) -> String {
        let row = |(i, day): (usize, i32)| {
            let close = 100 + i;
            format!(
                r#"[{},"{}","{}","{}","{close}","1",0,"{}",1,"0","0","0"]"#,
                i64::from(day) * DAY_MS,
                close - 1,
                close + 2,
                close - 3,
                close * 10
            )
        };
        let all: Vec<_> = days.enumerate().map(row).collect();
        format!("[{}]", all.join(","))
    }

    #[test]
    fn a_pair_keeps_closes_range_and_yearly_extremes() {
        // Vingt jours finis et le jour en cours.
        let read = |text: &str| track(text.as_bytes(), TODAY, false);
        let t = read(&bars(TODAY - 20..TODAY + 1)).unwrap();
        assert_eq!((t.first, t.closes.len()), (TODAY - 20, 20));
        assert_eq!(t.closes[19], Some(119.0));
        assert_eq!((t.high, t.low), (121.0, 97.0));
        assert_eq!(t.volumes.len(), 20);
        // Chaque jour va de c − 3 à c + 2 : amplitude 5, sur un cours de 119.
        assert_eq!(t.range, Some(4.2017));
        // Un jour sans échange garde son rang, vide.
        let (old, new) = (bars(TODAY - 5..TODAY - 4), bars(TODAY - 2..TODAY - 1));
        let holed = format!("{},{}", old.trim_end_matches(']'), &new[1..]);
        let holed = holed.replacen(",[", "],[", 1);
        let t = read(&holed).unwrap();
        assert_eq!(t.closes, [Some(100.0), None, None, Some(100.0)]);
        // Trop jeune pour une amplitude moyenne.
        assert_eq!(read(&bars(TODAY - 3..TODAY)).unwrap().range, None);
        assert_eq!(read("[]").unwrap(), Track::default());
        assert!(read("[[1]]").is_err());
    }

    /// Ouverture, plus haut, plus bas et clôture de quelques jours, jusqu'à la veille.
    fn days(rows: &[[f64; 4]]) -> String {
        let first = i64::from(TODAY) - rows.len() as i64;
        let row = |(i, [o, h, l, c]): (usize, &[f64; 4])| {
            let ms = (first + i as i64) * DAY_MS;
            format!(r#"[{ms},"{o}","{h}","{l}","{c}","1",0,"9",1,"0","0","0"]"#)
        };
        let all: Vec<_> = rows.iter().enumerate().map(row).collect();
        format!("[{}]", all.join(","))
    }

    // Cours relevés le 22 décembre 2026.
    #[test]
    fn a_reverse_split_between_two_days_is_removed() {
        // SNXX, regroupé par huit le 8 décembre ; CYPH, par dix le 11.
        let snxx = days(&[[2.76, 2.77, 1.98, 2.02], [16.8, 17.37, 14.92, 15.62]]);
        let t = track(snxx.as_bytes(), TODAY, true).unwrap();
        assert_eq!(t.closes, [Some(16.16), Some(15.62)]);
        assert_eq!(t.splits, [(TODAY - 1, 8.0)]);
        assert_eq!((t.high, t.low), (22.16, 14.92));
        let cyph = days(&[[1.2, 1.2, 1.1, 1.18], [11.8, 11.9, 10.0, 10.19]]);
        let t = track(cyph.as_bytes(), TODAY, true).unwrap();
        assert_eq!(t.splits, [(TODAY - 1, 10.0)]);
    }
    #[test]
    fn a_split_during_the_day_is_removed_for_shares_only() {
        // SNDK, divisé par dix en pleine journée le 20 novembre.
        let sndk = days(&[[760.0, 770.0, 740.0, 748.96], [748.9, 755.0, 74.0, 81.01]]);
        let t = track(sndk.as_bytes(), TODAY, true).unwrap();
        assert_eq!(t.closes, [Some(74.896), Some(81.01)]);
        assert_eq!((t.high, t.low), (81.01, 74.0));
        // Une cryptomonnaie peut perdre 90 % en un jour : son histoire ne change pas.
        let t = track(sndk.as_bytes(), TODAY, false).unwrap();
        assert_eq!((t.closes[0], t.splits.len()), (Some(748.96), 0));
        // SCR rouvre à 0,80 après sa pré-cotation, et revient à 1,25 dans l'heure.
        let scr = days(&[[1.35, 1.44, 1.35, 1.397], [0.8, 1.45, 0.8, 1.161]]);
        let t = track(scr.as_bytes(), TODAY, false).unwrap();
        assert_eq!((t.closes[0], t.splits.len()), (Some(1.397), 0));
        // INTW, fonds à levier : une vraie chute de 47 %.
        let intw = days(&[[18.0, 18.5, 17.5, 18.06], [18.05, 18.1, 9.2, 9.6]]);
        assert!(
            track(intw.as_bytes(), TODAY, true)
                .unwrap()
                .splits
                .is_empty()
        );
    }

    #[test]
    fn a_refused_pair_is_left_out_without_shifting_the_others() {
        let listed = ["ETH", "A", "B", "C"].map(|b| symbol(b, "TRADING", "SPOT"));
        let listed = listed.join(",").replacen("USDT", "BTC", 2);
        let call = Call::from(String::new());
        let short = |from: i32| shorten(&call, bars(from..TODAY).as_bytes(), TODAY).unwrap();
        let bodies = [
            format!(r#"{{"symbols":[{listed}]}}"#).into_bytes(),
            short(TODAY - 2),
            Vec::new(),
            short(TODAY - 4),
        ];
        let all = tracks(&bodies).unwrap();
        let seen: Vec<_> = all
            .iter()
            .map(|t| (t.key.as_str(), t.closes.len()))
            .collect();
        assert_eq!(seen, [("AUSDT", 2), ("CUSDT", 4)]);
        assert_eq!(track_calls(&bodies, TODAY).unwrap().len(), 3);
        assert!(track_calls(&[br#"{"symbols":[]}"#.to_vec()], TODAY).is_err());
    }

    fn symbol(base: &str, status: &str, group: &str) -> String {
        format!(
            r#"{{"symbol":"{base}USDT","status":"{status}","baseAsset":"{base}",
            "quoteAsset":"USDT","isMarginTradingAllowed":true,
            "filters":[{{"filterType":"PRICE_FILTER","tickSize":"0.01000000"}},
            {{"filterType":"LOT_SIZE","stepSize":"0.00100000"}},
            {{"filterType":"NOTIONAL","minNotional":"5.00000000"}}],
            "permissionSets":[["SPOT","{group}"]]}}"#
        )
    }

    #[test]
    fn shares_are_told_from_coins() {
        let body = format!(
            r#"{{"symbols":[{},{},{},{}]}}"#,
            symbol("NVDAB", "TRADING", SHARES),
            symbol("ARB", "TRADING", "TRD_GRP_016"),
            symbol("SOL", "TRADING", SHARES),
            symbol("OLD", "BREAK", "TRD_GRP_016"),
        );
        let all = pairs(body.as_bytes()).unwrap();
        let seen: Vec<_> = all.iter().map(|p| (p.base.as_str(), p.share)).collect();
        assert_eq!(seen, [("NVDAB", true), ("ARB", false), ("SOL", false)]);
        assert_eq!(
            (all[0].tick, all[0].step, all[0].least),
            (0.01, 0.001, Some(5.0))
        );
        assert!(pairs(br#"{"symbols":[]}"#).is_err());
    }

    #[test]
    fn capitalisations_are_read() {
        let page = br#"[{"id":"bitcoin","symbol":"btc","name":"Bitcoin","current_price":48486,"market_cap":975756311689,
            "circulating_supply":20124390.625,"max_supply":21000000.0,"ath":126080,
            "ath_date":"2025-10-06T10:57:42.000Z"},
            {"id":"vide","symbol":"v","name":"Vide","market_cap":null,"circulating_supply":null,
            "max_supply":null,"ath":null,"ath_date":null}]"#;
        let global = br#"{"data":{"total_market_cap":{"usd":1808516491981.36},
            "total_volume":{"usd":5.0},"market_cap_percentage":{"btc":53.9}}}"#;
        let all = coins(&[page.to_vec(), global.to_vec()]).unwrap();
        assert_eq!(all.list.len(), 1);
        assert_eq!(all.list[0].symbol, "BTC");
        assert_eq!(all.list[0].price, Some(48_486.0));
        assert_eq!(all.list[0].peak_day.as_deref(), Some("2025-10-06"));
        assert_eq!((all.bitcoin, all.ether), (Some(53.9), None));
    }
}
