//! Marchés réglementés : volatilité, ventes à découvert, rendements des États, prévisions de
//! croissance et annonces.
//!
//! | Organisme | Documentation |
//! |---|---|
//! | Cboe (indices de volatilité, S&P 500) | <https://www.cboe.com/tradable-products/vix/vix-historical-data/> |
//! | FINRA (ventes à découvert), fichiers ajoutés par l'utilisateur : ses conditions interdisent les robots | <https://www.finra.org/finra-data/browse-catalog/equity-short-interest/files> |
//! | Bundesbank | <https://www.bundesbank.de/en/statistics/time-series-databases> |
//! | Ministère des Finances du Japon | <https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/> |
//! | Banque du Canada | <https://www.bankofcanada.ca/valet/docs> |
//! | Banque d'Angleterre | <https://www.bankofengland.co.uk/statistics/yield-curves> |
//! | Banque centrale européenne | <https://data.ecb.europa.eu/help/api/overview> |
//! | Banque mondiale, Global Economic Prospects | <https://datahelpdesk.worldbank.org/knowledgebase/articles/889392> |
//! | OKX, Deribit (annonces) | <https://www.okx.com/docs-v5/en/#announcement>, <https://docs.deribit.com/> |

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::goods::rows;
use super::read::{self, News, Series, civil, day, number, period};
use super::{Call, Error, iso};

const CBOE: &str = "https://cdn-api.cboe.com/api/global/us_indices/daily_prices";
const BUND: &str = "https://api.statistiken.bundesbank.de/rest/data/BBSIS";
const JAPAN: &str = "https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate";
const CANADA: &str = "https://www.bankofcanada.ca/valet/observations/group/bond_yields_benchmark";
const LONDON: &str = "https://www.bankofengland.co.uk";
const ECB: &str = "https://data-api.ecb.europa.eu/service/data";
const PROSPECTS: &str = "https://api.worldbank.org/v2/country/all/indicator/NYGDPMKTPKDZ";

/* ---------- Volatilité ---------- */

/// Le S&P 500 sert à mesurer la volatilité réalisée.
const INDICES: [&str; 10] = [
    "VIX", "VIX9D", "VIX3M", "VIX6M", "VVIX", "SKEW", "VXN", "OVX", "GVZ", "SPX",
];
pub fn volatility_calls() -> Vec<Call> {
    let call = |name: &str| Call {
        key: name.into(),
        ..format!("{CBOE}/{name}_History.csv").into()
    };
    INDICES.map(call).into()
}
/// Clôtures quotidiennes depuis 1990. La clôture est la dernière colonne, seule ou après
/// l'ouverture, le plus haut et le plus bas.
pub fn volatility(bodies: &[Vec<u8>]) -> Result<Vec<Series>, Error> {
    let first = day(1990, 1, 1);
    let mut out = Vec::new();
    for (name, body) in INDICES.into_iter().zip(bodies) {
        let mut s = Series {
            key: name.into(),
            ..Series::default()
        };
        let text = String::from_utf8_lossy(body);
        for line in text.lines().skip(1) {
            let mut cells = line.split(',');
            let date = cells.next().and_then(american);
            if let (Some(day), Some(close)) = (date, cells.next_back().and_then(number))
                && day >= first
                && close > 0.0
            {
                s.push(day, close);
            }
        }
        if s.days.len() < 100 {
            return Err(Error::Unreadable("indices de volatilité"));
        }
        out.push(s);
    }
    Ok(out)
}
/// « 12/22/2026 ».
fn american(text: &str) -> Option<i32> {
    let mut parts = text.trim().split('/');
    let (month, date, year) = (parts.next()?, parts.next()?, parts.next()?);
    Some(day(
        year.parse().ok()?,
        month.parse().ok()?,
        date.parse().ok()?,
    ))
}

/* ---------- Ventes à découvert ---------- */

/// Relevés montrés, deux par mois.
const REPORTS: usize = 24;
/// Séances dont le volume à découvert compte.
const SESSIONS: usize = 20;
/// En dessous, une position est sans intérêt.
const LEAST_SHARES: f64 = 100_000.0;

/// Lundi : 0.
fn weekday(d: i32) -> i32 {
    (d + 3).rem_euclid(7)
}
/// Dimanche de Pâques (Meeus, Jones et Butcher).
fn easter(year: i32) -> i32 {
    let (a, b, c) = (year % 19, year / 100, year % 100);
    let h = (19 * a + b - b / 4 - (b - (b + 8) / 25 + 1) / 3 + 15) % 30;
    let l = (32 + 2 * (b % 4) + 2 * (c / 4) - h - c % 4) % 7;
    let m = (a + 11 * h + 22 * l) / 451;
    let n = h + l - 7 * m + 114;
    day(year, (n / 31) as u32, (n % 31 + 1) as u32)
}
/// Bourses américaines fermées ce jour-là.
fn is_closed(d: i32) -> bool {
    let (year, month, date) = civil(d);
    let nth = (date - 1) / 7 + 1;
    // Une fête fixe qui tombe un dimanche se reporte au lundi ; un samedi, au vendredi, sauf au
    // Nouvel An.
    let is_fixed = |m: u32, on: u32| {
        let day = day(year, m, on);
        match weekday(day) {
            5 => d == day - 1 && m != 1,
            6 => d == day + 1,
            _ => d == day,
        }
    };
    weekday(d) >= 5
        || matches!(
            (month, nth, weekday(d)),
            (1 | 2, 3, 0) | (9, 1, 0) | (11, 4, 3)
        )
        || (month == 5 && weekday(d) == 0 && civil(d + 7).1 != 5)
        || [(1, 1), (6, 19), (7, 4), (12, 25)]
            .into_iter()
            .any(|(m, on)| is_fixed(m, on))
        || d == easter(year) - 2
}
fn open_before(mut d: i32) -> i32 {
    while is_closed(d) {
        d -= 1;
    }
    d
}
/// Dates des relevés d'un mois : le 15 et le dernier jour, ou le jour ouvré d'avant.
fn settlements(year: i32, month: u32) -> [i32; 2] {
    let next = if month == 12 {
        day(year + 1, 1, 1)
    } else {
        day(year, month + 1, 1)
    };
    [open_before(day(year, month, 15)), open_before(next - 1)]
}

/// Relevé réduit.
#[derive(Serialize, Deserialize)]
struct Held {
    day: i32,
    rows: Vec<Holding>,
}
/// Symbole, nom, place, position, position au relevé d'avant, volume moyen, et vrai si une
/// division d'actions sépare les deux positions.
#[derive(Serialize, Deserialize)]
struct Holding(String, String, String, u64, u64, u64, bool);
/// Séance réduite : « symbole, volume à découvert, volume total ».
#[derive(Serialize, Deserialize)]
struct Sold {
    day: i32,
    rows: Vec<(String, f64, f64)>,
}
/// Début du nom des pages gardées.
pub const GIVEN: &str = "finra-";
/// Reconnaît un fichier de la FINRA à son en-tête, et n'en garde que les titres cotés en bourse
/// dont la position compte. Renvoie le nom de la page, le jour décrit et la page.
pub fn given(body: &[u8]) -> Result<(String, i32, Vec<u8>), Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Interest {
        symbol_code: String,
        issue_name: String,
        market_class_code: String,
        current_short_position_quantity: Option<f64>,
        previous_short_position_quantity: Option<f64>,
        average_daily_volume_quantity: Option<f64>,
        stock_split_flag: Option<String>,
        settlement_date: String,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Session {
        date: String,
        symbol: Option<String>,
        short_volume: Option<f64>,
        total_volume: Option<f64>,
    }
    const WRONG: Error = Error::Unreadable("fichier de la FINRA");
    let head = String::from_utf8_lossy(&body[..body.len().min(400)]);
    let head = head.trim_start_matches('\u{feff}').trim_start_matches('"');
    if head.starts_with("accountingYearMonthNumber") {
        let all = rows::<Interest>(body, b'|')?;
        let first = all.first().ok_or(WRONG)?;
        let day = period(&first.settlement_date).ok_or(WRONG)?;
        let kept = all.into_iter().filter_map(|r| {
            let now = r.current_short_position_quantity.unwrap_or(0.0);
            let before = r.previous_short_position_quantity.unwrap_or(0.0);
            let is_listed = r.market_class_code != "OTC" && now.max(before) >= LEAST_SHARES;
            is_listed.then(|| {
                let volume = r.average_daily_volume_quantity.unwrap_or(0.0);
                Holding(
                    r.symbol_code,
                    r.issue_name.trim().to_owned(),
                    r.market_class_code,
                    now as u64,
                    before as u64,
                    volume as u64,
                    r.stock_split_flag.is_some_and(|f| !f.trim().is_empty()),
                )
            })
        });
        let held = Held {
            day,
            rows: kept.collect(),
        };
        let name = format!("{GIVEN}releve-{}", iso(day));
        return Ok((name, day, serde_json::to_vec(&held)?));
    }
    if !head.starts_with("Date|Symbol|") {
        return Err(WRONG);
    }
    // La dernière ligne ne porte que le nombre de lignes.
    let all = rows::<Session>(body, b'|')?;
    let date = &all.first().ok_or(WRONG)?.date;
    let split = |from: usize, to: usize| date.get(from..to).ok_or(WRONG);
    let date = format!("{}-{}-{}", split(0, 4)?, split(4, 6)?, split(6, 8)?);
    let day = period(&date).ok_or(WRONG)?;
    let kept = all.into_iter().filter_map(|r| {
        let (short, total) = (r.short_volume?, r.total_volume?);
        (total >= LEAST_SHARES / 10.0).then_some((r.symbol?, short, total))
    });
    let sold = Sold {
        day,
        rows: kept.collect(),
    };
    let name = format!("{GIVEN}seance-{}", iso(day));
    Ok((name, day, serde_json::to_vec(&sold)?))
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Shorts {
    /// Dates des relevés, de la plus ancienne à la plus récente.
    pub days: Vec<i32>,
    /// Dernière séance dont le volume est connu.
    pub session: Option<i32>,
    pub rows: Vec<Shorted>,
}
/// Un titre vendu à découvert. Quantités en actions.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shorted {
    pub symbol: String,
    pub name: String,
    pub market: String,
    /// Une par date ; absente si elle n'a pas été relevée ou reste négligeable.
    pub positions: Vec<Option<u64>>,
    /// Rangs des relevés qui suivent une division d'actions : les positions d'avant, comptées
    /// en anciennes actions, ne s'y comparent pas.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub splits: Vec<usize>,
    /// Volume moyen d'une séance, selon le dernier relevé.
    pub volume: u64,
    /// Part des ventes à découvert dans les échanges hors bourse, que la FINRA reçoit : à la
    /// dernière séance, et sur vingt.
    pub day_share: Option<f64>,
    pub month_share: Option<f64>,
}
fn rounded(share: f64) -> f64 {
    (share * 1e4).round() / 1e4
}
/// Sans fichier, une liste vide : l'écran dit alors quoi télécharger.
pub fn shorts(bodies: &[Vec<u8>]) -> Result<Shorts, Error> {
    let mut held: BTreeMap<i32, Held> = BTreeMap::new();
    let mut sold: BTreeMap<i32, Sold> = BTreeMap::new();
    for body in bodies.iter().filter(|b| !b.is_empty()) {
        if let Ok(h) = serde_json::from_slice::<Held>(body) {
            held.insert(h.day, h);
        } else {
            let s: Sold = serde_json::from_slice(body)?;
            sold.insert(s.day, s);
        }
    }
    // Les plus récents suffisent, quel que soit le nombre de fichiers ajoutés.
    while held.len() > REPORTS {
        held.pop_first();
    }
    while sold.len() > SESSIONS {
        sold.pop_first();
    }
    let Some((_, last)) = held.last_key_value() else {
        return Ok(Shorts::default());
    };
    /// Relevé d'avant : le milieu du même mois, ou la fin du mois d'avant.
    fn before(d: i32) -> i32 {
        let (year, month, _) = civil(d);
        let [middle, _] = settlements(year, month);
        if d > middle {
            return middle;
        }
        let at = year * 12 + month as i32 - 2;
        settlements(at.div_euclid(12), at.rem_euclid(12) as u32 + 1)[1]
    }
    // Un relevé répète la position d'avant : un seul fichier donne déjà deux dates.
    let mut days: Vec<i32> = held.keys().flat_map(|d| [before(*d), *d]).collect();
    days.sort_unstable();
    days.dedup();
    let place: HashMap<i32, usize> = days.iter().enumerate().map(|(i, d)| (*d, i)).collect();
    let mut found: HashMap<&str, (Vec<Option<u64>>, Vec<usize>)> = HashMap::new();
    for (d, h) in &held {
        for Holding(symbol, _, _, now, previous, _, is_split) in &h.rows {
            let (line, splits) = found
                .entry(symbol)
                .or_insert_with(|| (vec![None; days.len()], Vec::new()));
            // Un relevé corrige parfois celui d'avant.
            line[place[&before(*d)]] = Some(*previous);
            line[place[d]] = Some(*now);
            if *is_split {
                splits.push(place[d]);
            }
        }
    }
    let mut shares: HashMap<&str, (f64, f64)> = HashMap::new();
    for (symbol, short, total) in sold.values().flat_map(|s| &s.rows) {
        let sum = shares.entry(symbol).or_default();
        *sum = (sum.0 + short, sum.1 + total);
    }
    let latest: HashMap<&str, f64> = sold.last_key_value().map_or_else(HashMap::new, |(_, s)| {
        s.rows
            .iter()
            .map(|(symbol, short, total)| (symbol.as_str(), short / total))
            .collect()
    });
    let rows = last
        .rows
        .iter()
        .map(|Holding(symbol, name, market, _, _, volume, _)| {
            // Une action de catégorie s'écrit « BRK.B » ou « BRK/B » selon le fichier.
            let other = symbol.replace(['.', ' '], "/");
            let (positions, splits) = found.get(symbol.as_str()).cloned().unwrap_or_default();
            Shorted {
                positions,
                splits,
                day_share: latest.get(other.as_str()).copied().map(rounded),
                month_share: shares.get(other.as_str()).map(|(s, t)| rounded(s / t)),
                symbol: symbol.clone(),
                name: name.clone(),
                market: market.clone(),
                volume: *volume,
            }
        });
    Ok(Shorts {
        rows: rows.collect(),
        session: sold.keys().next_back().copied(),
        days,
    })
}

/* ---------- Rendements des États ---------- */

/// Pays de la zone euro : un taux par mois, à dix ans, celui des critères de convergence.
const EURO: &str = "FR+IT+ES+NL+BE+PT+GR+AT+FI+IE+DE";

pub fn sovereign_calls(since: &str) -> Vec<Call> {
    let (year, month, date) = (&since[..4], &since[5..7], &since[8..]);
    const NAMES: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    let month: usize = month.parse().unwrap_or(1);
    vec![
        format!("{JAPAN}/historical/jgbcme_all.csv").into(),
        format!("{JAPAN}/jgbcme.csv").into(),
        format!(
            "{BUND}/D.I.ZST.ZI.EUR.S1311.B.A604.R01XX+R02XX+R05XX+R07XX+R10XX+R20XX+R30XX.R.A.A._Z\
             ._Z.A?format=csv&startPeriod={since}"
        )
        .into(),
        format!("{CANADA}/json?start_date={since}").into(),
        format!(
            "{LONDON}/boeapps/database/_iadb-fromshowcolumns.asp?csv.x=yes&Datefrom={date}/{}/{year}\
             &Dateto=now&SeriesCodes=IUDSNPY,IUDMNPY,IUDLNPY&CSVF=TN&UsingCodes=Y&VPD=Y&VFD=N",
            NAMES[month.clamp(1, 12) - 1]
        )
        .into(),
        format!(
            "{ECB}/IRS/M.{EURO}.L.L40.CI.0000.EUR.N.Z?format=csvdata&startPeriod={}",
            &since[..7]
        )
        .into(),
    ]
}
/// Rendements quotidiens « JP|10Y », et mensuels « M|FR ». Un organisme muet laisse son pays vide.
pub fn sovereigns(bodies: &[Vec<u8>], since: i32) -> Result<Vec<Series>, Error> {
    const WRONG: Error = Error::Unreadable("rendements des États");
    let mut all: BTreeMap<String, BTreeMap<i32, f64>> = BTreeMap::new();
    let mut put = |key: String, day: i32, value: f64| {
        if day >= since {
            all.entry(key).or_default().insert(day, value);
        }
    };
    for body in &bodies[..2] {
        let text = String::from_utf8_lossy(body);
        let mut lines = text.lines().skip_while(|l| !l.starts_with("Date,"));
        let head: Vec<&str> = lines
            .next()
            .unwrap_or_default()
            .split(',')
            .skip(1)
            .collect();
        for line in lines {
            let mut cells = line.split(',');
            let mut date = cells.next().unwrap_or_default().split('/');
            let mut next = || date.next()?.trim().parse::<u32>().ok();
            let (Some(y), Some(m), Some(d)) = (next(), next(), next()) else {
                continue;
            };
            for (term, value) in head.iter().zip(cells) {
                if let Some(v) = number(value) {
                    put(format!("JP|{}", term.trim()), day(y as i32, m, d), v);
                }
            }
        }
    }
    // Une colonne de drapeaux suit chaque colonne de chiffres ; la virgule est décimale.
    let text = String::from_utf8_lossy(&bodies[2]);
    let mut lines = text.lines();
    let term = |code: &str| {
        let years: u32 = code.split(".R").nth(1)?.get(..2)?.parse().ok()?;
        (!code.ends_with("_FLAGS")).then(|| format!("DE|{years}Y"))
    };
    let head: Vec<_> = lines
        .next()
        .unwrap_or_default()
        .split(';')
        .map(term)
        .collect();
    for line in lines {
        let cells: Vec<&str> = line.split(';').collect();
        let Some(day) = cells
            .first()
            .filter(|c| c.len() == 10)
            .and_then(|c| period(c))
        else {
            continue;
        };
        for (term, value) in head.iter().zip(&cells) {
            if let (Some(term), Some(v)) = (term, number(&value.replace(',', "."))) {
                put(term.clone(), day, v);
            }
        }
    }
    if !bodies[3].is_empty() {
        let read: Value = serde_json::from_slice(&bodies[3])?;
        for o in read["observations"].as_array().ok_or(WRONG)? {
            let Some(day) = o["d"].as_str().and_then(period) else {
                continue;
            };
            for (code, term) in [
                ("2YR", "2Y"),
                ("3YR", "3Y"),
                ("5YR", "5Y"),
                ("7YR", "7Y"),
                ("10YR", "10Y"),
                ("LONG", "30Y"),
            ] {
                let v = o[format!("BD.CDN.{code}.DQ.YLD")]["v"].as_str();
                if let Some(v) = v.and_then(number) {
                    put(format!("CA|{term}"), day, v);
                }
            }
        }
    }
    let text = String::from_utf8_lossy(&bodies[4]);
    for line in text.lines().skip(1) {
        let cells: Vec<&str> = line.split(',').collect();
        let Some(day) = cells.first().and_then(|c| british(c)) else {
            continue;
        };
        for (term, value) in ["5Y", "10Y", "20Y"].iter().zip(&cells[1..]) {
            if let Some(v) = number(value) {
                put(format!("GB|{term}"), day, v);
            }
        }
    }
    if !bodies[5].is_empty() {
        for s in read::sdmx(&bodies[5], &["REF_AREA"])? {
            for (day, v) in s.days.iter().zip(&s.values) {
                put(format!("M|{}", s.key), *day, *v);
            }
        }
    }
    if all.is_empty() {
        return Err(WRONG);
    }
    let one = |(key, points): (String, BTreeMap<i32, f64>)| Series {
        key,
        days: points.keys().copied().collect(),
        values: points.into_values().collect(),
    };
    Ok(all.into_iter().map(one).collect())
}
/// « 01 Dec 2026 ».
fn british(text: &str) -> Option<i32> {
    let mut words = text.split_whitespace();
    let (date, month, year) = (words.next()?, words.next()?, words.next()?);
    const NAMES: &str = "JanFebMarAprMayJunJulAugSepOctNovDec";
    let month = NAMES.find(month)? as u32 / 3 + 1;
    Some(day(year.parse().ok()?, month, date.parse().ok()?))
}

/* ---------- Prévisions de croissance ---------- */

pub fn prospect_calls() -> Vec<Call> {
    vec![format!("{PROSPECTS}?source=27&format=json&per_page=20000").into()]
}
/// Croissance du PIB par pays et par année, mesurée puis prévue. « updated » : jour de la mise à
/// jour ; la source note toutes les années de la même façon.
pub fn prospects(body: &[u8]) -> Result<Vec<Series>, Error> {
    #[derive(Deserialize)]
    struct Page {
        lastupdated: String,
    }
    #[derive(Deserialize)]
    struct Code {
        id: String,
    }
    #[derive(Deserialize)]
    struct Row {
        country: Code,
        date: String,
        value: Option<f64>,
    }
    let (page, read): (Page, Vec<Row>) = serde_json::from_slice(body)?;
    let mut all: BTreeMap<String, BTreeMap<i32, f64>> = BTreeMap::new();
    for row in read {
        let (Some(day), Some(value)) = (period(&row.date), row.value) else {
            continue;
        };
        // La zone euro, le monde et les économies avancées prennent les codes de la BRI.
        let code = match row.country.id.as_str() {
            "XM" => continue,
            "XC" => "XM",
            "1T" => "XW",
            "1E" => "5R",
            code => code,
        };
        all.entry(code.to_owned()).or_default().insert(day, value);
    }
    let updated = period(&page.lastupdated).filter(|_| all.contains_key("US"));
    let updated = updated.ok_or(Error::Unreadable("prévisions de croissance"))?;
    all.insert("updated".into(), BTreeMap::from([(updated, 1.0)]));
    let one = |(key, points): (String, BTreeMap<i32, f64>)| Series {
        key,
        days: points.keys().copied().collect(),
        values: points.into_values().collect(),
    };
    Ok(all.into_iter().map(one).collect())
}

/* ---------- Annonces ---------- */

const FEEDS: [(&str, &str); 6] = [
    ("fed", "https://www.federalreserve.gov/feeds/press_all.xml"),
    ("ecb", "https://www.ecb.europa.eu/rss/press.html"),
    ("boe", "https://www.bankofengland.co.uk/rss/news"),
    (
        "boc",
        "https://www.bankofcanada.ca/content_type/press-releases/feed/",
    ),
    (
        "okx",
        "https://openapi.okx.com/api/v5/support/announcements",
    ),
    (
        "deribit",
        "https://www.deribit.com/api/v2/public/get_announcements",
    ),
];
pub fn headline_calls() -> Vec<Call> {
    FEEDS.map(|(_, url)| url.to_owned().into()).into()
}
/// Annonces de quatre banques centrales et de deux plateformes. Une source muette ou illisible
/// n'empêche pas de lire les autres.
pub fn headlines(bodies: &[Vec<u8>]) -> Result<Vec<News>, Error> {
    let mut out = Vec::new();
    for ((source, _), body) in FEEDS.into_iter().zip(bodies) {
        if body.is_empty() {
            continue;
        }
        let read = match source {
            "okx" => okx(body),
            "deribit" => deribit(body),
            _ => read::news(std::slice::from_ref(body), &[source]),
        };
        out.extend(read.unwrap_or_default());
    }
    if out.is_empty() {
        return Err(Error::Unreadable("annonces"));
    }
    Ok(out)
}
/// « 2026-12-15T09:36:00Z ».
fn moment(ms: i64) -> String {
    let (d, second) = (ms.div_euclid(86_400_000), ms.rem_euclid(86_400_000) / 1000);
    format!(
        "{}T{:02}:{:02}:{:02}Z",
        iso(d as i32),
        second / 3600,
        second / 60 % 60,
        second % 60
    )
}
fn okx(body: &[u8]) -> Result<Vec<News>, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Notice {
        ann_type: String,
        title: String,
        url: String,
        p_time: String,
    }
    #[derive(Deserialize)]
    struct Page {
        details: Vec<Notice>,
    }
    #[derive(Deserialize)]
    struct Answer {
        data: Vec<Page>,
    }
    let read: Answer = serde_json::from_slice(body)?;
    let one = |n: Notice| News {
        date: moment(n.p_time.parse().unwrap_or(0)),
        kind: "okx",
        title: n.title,
        detail: n
            .ann_type
            .trim_start_matches("announcements-")
            .replace('-', " "),
        link: n.url,
    };
    Ok(read
        .data
        .into_iter()
        .flat_map(|p| p.details)
        .map(one)
        .collect())
}
fn deribit(body: &[u8]) -> Result<Vec<News>, Error> {
    #[derive(Deserialize)]
    struct Notice {
        title: String,
        body: String,
        publication_timestamp: i64,
    }
    #[derive(Deserialize)]
    struct Answer {
        result: Vec<Notice>,
    }
    let read: Answer = serde_json::from_slice(body)?;
    let one = |n: Notice| News {
        date: moment(n.publication_timestamp),
        kind: "deribit",
        title: n.title,
        detail: read::plain(&n.body),
        link: "https://www.deribit.com/".into(),
    };
    Ok(read.result.into_iter().map(one).collect())
}

#[cfg(test)]
mod tests;
