//! Des formats de chaque organisme aux séries datées. Un format changé est une erreur,
//! jamais une série vide.

use std::collections::HashMap;

use quick_xml::escape::resolve_html5_entity;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Error;
use super::chain::{Chains, Mempool, Mining, Placement, Protocols, Ranking, Stables};
use super::coins::{Coins, Pair, Track};
use super::crypto::{Curve, Depth, Spot};
use super::filings::Company;
use super::frames::{Companies, Release};
use super::goods::{Crop, Generation, Weather, Zone};
use super::outlook::Round;
use super::street::Shorts;
use super::venues::{Contract, Derivative, Predicted};

/// Une série datée. `days` compte les jours depuis 1970 et désigne la fin de la période :
/// le 31 octobre pour un mois d'octobre. Une valeur absente n'a pas de ligne.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Series {
    pub key: String,
    pub days: Vec<i32>,
    pub values: Vec<f64>,
}
impl Series {
    pub fn push(&mut self, day: i32, value: f64) {
        self.days.push(day);
        self.values.push(value);
    }
    fn points(&self) -> impl Iterator<Item = (i32, f64)> + '_ {
        self.days.iter().copied().zip(self.values.iter().copied())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Content {
    Series(Vec<Series>),
    Auctions(Vec<Auction>),
    Questions(Vec<Question>),
    Agenda(Agenda),
    News(Vec<News>),
    Pairs(Vec<Pair>),
    Tracks(Vec<Track>),
    Coins(Coins),
    Contracts(Vec<Contract>),
    Derivatives(Vec<Derivative>),
    Predicted(Vec<Predicted>),
    Curves(Vec<Curve>),
    Spots(Vec<Spot>),
    Depths(Vec<Depth>),
    Mempool(Mempool),
    Mining(Mining),
    Chains(Chains),
    Protocols(Protocols),
    Exchanges(Ranking),
    Stables(Stables),
    Placements(Vec<Placement>),
    Rounds(Vec<Round>),
    Shorts(Shorts),
    Zone(Zone),
    Generation(Generation),
    Crops(Vec<Crop>),
    Weather(Weather),
    Company(Box<Company>),
    Companies(Companies),
    Releases(Vec<Release>),
}

/// Une adjudication du Trésor américain. Parts en fraction de ce que les offres
/// compétitives ont obtenu.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Auction {
    pub day: i32,
    pub settles: Option<i32>,
    pub matures: Option<i32>,
    pub kind: String,
    pub term: String,
    pub linked: bool,
    pub floating: bool,
    pub reopening: bool,
    pub offered: Option<f64>,
    /// Rendement ou taux le plus haut accepté, en %.
    pub rate: Option<f64>,
    pub cover: Option<f64>,
    pub indirect: Option<f64>,
    pub direct: Option<f64>,
    pub dealers: Option<f64>,
}

/// Une question de Polymarket et ses réponses. Prix de 0 à 1, montants en dollars.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    pub id: String,
    pub title: String,
    pub slug: String,
    pub ends: Option<String>,
    pub volume: f64,
    pub volume_day: f64,
    pub liquidity: f64,
    pub answers: Vec<Choice>,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Choice {
    pub label: String,
    pub price: f64,
    pub bid: Option<f64>,
    pub ask: Option<f64>,
    /// Variations du dernier jour, de la semaine et du mois.
    pub day: Option<f64>,
    pub week: Option<f64>,
    pub month: Option<f64>,
    pub volume: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Agenda {
    pub meetings: Vec<Meeting>,
    pub events: Vec<Event>,
}
/// Une réunion du comité de la Fed.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Meeting {
    pub first: i32,
    pub last: i32,
    /// Accompagnée des projections économiques.
    pub projections: bool,
}
/// Un rendez-vous de la Fed ; `minute` : heure de Washington.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Event {
    pub day: i32,
    pub minute: Option<u32>,
    pub kind: String,
    pub title: String,
    pub detail: String,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct News {
    pub date: String,
    pub kind: &'static str,
    pub title: String,
    pub detail: String,
    pub link: String,
}

/// Jours depuis 1970, d'après l'algorithme de Howard Hinnant.
pub fn day(year: i32, month: u32, date: u32) -> i32 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let of_era = y.rem_euclid(400);
    let shifted = (month as i32 + 9) % 12;
    let of_year = (153 * shifted + 2) / 5 + date as i32 - 1;
    era * 146_097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719_468
}
pub fn civil(day: i32) -> (i32, u32, u32) {
    let z = day + 719_468;
    let era = z.div_euclid(146_097);
    let of_era = z.rem_euclid(146_097);
    let year = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year + year / 4 - year / 100);
    let shifted = (5 * of_year + 2) / 153;
    let date = of_year - (153 * shifted + 2) / 5 + 1;
    let month = if shifted < 10 {
        shifted + 3
    } else {
        shifted - 9
    };
    let y = year + era * 400 + i32::from(month <= 2);
    (y, month as u32, date as u32)
}
fn month_end(year: i32, month: u32) -> i32 {
    let (y, m) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    day(y, m, 1) - 1
}
/// Fin de « 2026-12-14 », « 2026-10 », « 2026-Q3 » ou « 2026 ».
pub fn period(text: &str) -> Option<i32> {
    let year: i32 = text.get(..4)?.parse().ok()?;
    let rest = text.get(5..).unwrap_or_default();
    match rest.as_bytes() {
        [] => Some(month_end(year, 12)),
        [b'Q', q @ b'1'..=b'4'] => Some(month_end(year, u32::from(q - b'0') * 3)),
        [_, _] => rest
            .parse()
            .ok()
            .filter(|m| (1..=12).contains(m))
            .map(|m| month_end(year, m)),
        _ => {
            let month = rest.get(..2)?.parse().ok()?;
            let date = rest.get(3..5)?.parse().ok()?;
            ((1..=12).contains(&month) && (1..=31).contains(&date)).then(|| day(year, month, date))
        }
    }
}

/// Séries dans l'ordre de leur première apparition.
#[derive(Default)]
struct Bag {
    series: Vec<Series>,
    places: HashMap<String, usize>,
}
impl Bag {
    fn push(&mut self, key: &str, day: i32, value: f64) {
        let place = match self.places.get(key) {
            Some(p) => *p,
            None => {
                self.places.insert(key.to_owned(), self.series.len());
                self.series.push(Series {
                    key: key.to_owned(),
                    ..Series::default()
                });
                self.series.len() - 1
            }
        };
        self.series[place].push(day, value);
    }
    /// Du plus ancien au plus récent, quel que soit l'ordre de la source.
    fn sorted(mut self, what: &'static str) -> Result<Vec<Series>, Error> {
        if self.series.is_empty() {
            return Err(Error::Unreadable(what));
        }
        for s in &mut self.series {
            if s.days.is_sorted() {
                continue;
            }
            let mut points: Vec<_> = s.points().collect();
            points.sort_by_key(|p| p.0);
            (s.days, s.values) = points.into_iter().unzip();
        }
        Ok(self.series)
    }
}
pub fn number(text: &str) -> Option<f64> {
    text.trim().parse::<f64>().ok().filter(|v| v.is_finite())
}

/// Fichiers de la Fed (Data Download Program) : une série par colonne, son code sur la
/// ligne « Time Period ». `codes` donne le nom de chaque code retenu et son traitement.
pub fn package(body: &[u8], codes: &[(&str, &str, Turn)]) -> Result<Vec<Series>, Error> {
    let mut rows = csv::ReaderBuilder::new()
        .has_headers(false)
        .flexible(true)
        .from_reader(body.strip_prefix(b"\xef\xbb\xbf").unwrap_or(body));
    let mut columns: Vec<(usize, &str, Turn)> = Vec::new();
    let mut bag = Bag::default();
    for row in rows.records() {
        let row = row.map_err(|_| Error::Unreadable("fichier de la Fed"))?;
        let first = row.get(0).unwrap_or_default();
        if first == "Time Period" {
            for (code, name, turn) in codes {
                if let Some(at) = row.iter().position(|c| c == *code) {
                    columns.push((at, name, *turn));
                }
            }
        } else if let Some(day) = period(first) {
            for (at, name, turn) in &columns {
                if let Some(v) = row.get(*at).and_then(number) {
                    match turn {
                        Turn::Keep => bag.push(name, day, v),
                        Turn::Invert if v > 0.0 => bag.push(name, day, 1.0 / v),
                        Turn::Invert => {}
                    }
                }
            }
        }
    }
    bag.sorted("fichier de la Fed")
}
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Turn {
    Keep,
    Invert,
}

/// SDMX en CSV (BRI). La clé réunit les colonnes demandées : « P|US ».
pub fn sdmx(body: &[u8], key: &[&str]) -> Result<Vec<Series>, Error> {
    const WHAT: &str = "réponse de la BRI";
    let mut rows = csv::Reader::from_reader(body);
    let head = rows.headers().map_err(|_| Error::Unreadable(WHAT))?;
    let place = |name: &str| {
        head.iter()
            .position(|h| h == name)
            .ok_or(Error::Unreadable(WHAT))
    };
    let parts = key
        .iter()
        .map(|k| place(k))
        .collect::<Result<Vec<_>, _>>()?;
    let (time, value) = (place("TIME_PERIOD")?, place("OBS_VALUE")?);
    let mut bag = Bag::default();
    let mut name = String::new();
    let mut row = csv::StringRecord::new();
    while rows
        .read_record(&mut row)
        .map_err(|_| Error::Unreadable(WHAT))?
    {
        let day = row.get(time).and_then(period);
        let (Some(day), Some(v)) = (day, row.get(value).and_then(number)) else {
            continue;
        };
        name.clear();
        for (i, at) in parts.iter().enumerate() {
            if i > 0 {
                name.push('|');
            }
            name.push_str(row.get(*at).unwrap_or_default());
        }
        bag.push(&name, day, v);
    }
    bag.sorted(WHAT)
}

/// Taux directeurs : seuls comptent les jours où le taux change, et le dernier connu.
/// Les mois donnent l'histoire, les jours donnent la date exacte des derniers changements.
pub fn policy(months: &[u8], days: &[u8]) -> Result<Vec<Series>, Error> {
    let recent = sdmx(days, &["REF_AREA"])?;
    let mut all = sdmx(months, &["REF_AREA"])?;
    for r in recent {
        match all.iter_mut().find(|s| s.key == r.key) {
            Some(s) => {
                let start = r.days.first().copied().unwrap_or(i32::MAX);
                let kept = s.days.partition_point(|d| *d < start);
                s.days.truncate(kept);
                s.values.truncate(kept);
                s.days.extend(&r.days);
                s.values.extend(&r.values);
            }
            None => all.push(r),
        }
    }
    Ok(all.iter().map(steps).collect())
}
fn steps(s: &Series) -> Series {
    let mut out = Series {
        key: s.key.clone(),
        ..Series::default()
    };
    for (day, v) in s.points() {
        if out.values.last() != Some(&v) {
            out.push(day, v);
        }
    }
    if let Some((day, v)) = s.points().last()
        && out.days.last() != Some(&day)
    {
        out.push(day, v);
    }
    out
}

/// Courbe quotidienne du Trésor américain. Noms : « 1M », « 10Y ».
pub fn curve(body: &[u8]) -> Result<Vec<Series>, Error> {
    const WHAT: &str = "courbe du Trésor américain";
    #[derive(Deserialize)]
    struct Feed {
        #[serde(default)]
        entry: Vec<Entry>,
    }
    #[derive(Deserialize)]
    struct Entry {
        content: Body,
    }
    #[derive(Deserialize)]
    struct Body {
        properties: HashMap<String, Cell>,
    }
    #[derive(Deserialize)]
    struct Cell {
        #[serde(rename = "$text", default)]
        text: String,
    }
    let feed: Feed = xml(body, WHAT)?;
    let mut bag = Bag::default();
    for e in feed.entry {
        let Some(day) = e
            .content
            .properties
            .get("NEW_DATE")
            .and_then(|c| period(&c.text))
        else {
            continue;
        };
        for (name, cell) in &e.content.properties {
            let Some(rest) = name
                .strip_prefix("BC_")
                .or_else(|| name.strip_prefix("TC_"))
            else {
                continue;
            };
            let short = if let Some(n) = rest.strip_suffix("MONTH") {
                format!("{}M", n.replace('_', "."))
            } else if let Some(n) = rest.strip_suffix("YEAR") {
                format!("{n}Y")
            } else {
                continue;
            };
            if let Some(v) = number(&cell.text) {
                bag.push(&short, day, v);
            }
        }
    }
    bag.sorted(WHAT)
}
fn xml<T: for<'a> Deserialize<'a>>(body: &[u8], what: &'static str) -> Result<T, Error> {
    let text = std::str::from_utf8(body).map_err(|_| Error::Unreadable(what))?;
    quick_xml::de::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|_| Error::Unreadable(what))
}

/// Taux au jour le jour de la Fed de New York, puis montants placés auprès d'elle.
/// « SOFR », « SOFR.p99 », « SOFR.volume » (milliards), « target.low », « RRP » (dollars).
pub fn overnight(rates: &[u8], placed: &[u8]) -> Result<Vec<Series>, Error> {
    const WHAT: &str = "taux de la Fed de New York";
    const FIELDS: [(&str, &str); 12] = [
        ("percentRate", ""),
        ("percentPercentile1", ".p1"),
        ("percentPercentile25", ".p25"),
        ("percentPercentile75", ".p75"),
        ("percentPercentile99", ".p99"),
        ("volumeInBillions", ".volume"),
        ("average30day", ".30"),
        ("average90day", ".90"),
        ("average180day", ".180"),
        ("index", ".index"),
        ("targetRateFrom", "target.low"),
        ("targetRateTo", "target.high"),
    ];
    let reply: Value = serde_json::from_slice(rates)?;
    let mut bag = Bag::default();
    for r in list(&reply, "/refRates", WHAT)? {
        let (Some(kind), Some(day)) = (text(r, "type"), text(r, "effectiveDate").and_then(period))
        else {
            continue;
        };
        for (field, name) in FIELDS {
            if let Some(v) = r.get(field).and_then(Value::as_f64) {
                if name.starts_with('.') || name.is_empty() {
                    bag.push(&format!("{kind}{name}"), day, v);
                } else {
                    bag.push(name, day, v);
                }
            }
        }
    }
    let reply: Value = serde_json::from_slice(placed)?;
    // Plusieurs opérations le même jour s'ajoutent.
    let mut total: Vec<(i32, f64)> = Vec::new();
    for o in list(&reply, "/repo/operations", WHAT)? {
        let day = text(o, "operationDate").and_then(period);
        let amount = o.get("totalAmtAccepted").and_then(Value::as_f64);
        if let (Some(day), Some(amount)) = (day, amount) {
            match total.last_mut() {
                Some((d, sum)) if *d == day => *sum += amount,
                _ => total.push((day, amount)),
            }
        }
    }
    for (day, amount) in total {
        bag.push("RRP", day, amount);
    }
    bag.sorted(WHAT)
}

fn list<'a>(v: &'a Value, path: &str, what: &'static str) -> Result<&'a Vec<Value>, Error> {
    v.pointer(path)
        .and_then(Value::as_array)
        .ok_or(Error::Unreadable(what))
}
fn text<'a>(v: &'a Value, name: &str) -> Option<&'a str> {
    v.get(name).and_then(Value::as_str)
}
/// Nombre écrit en chiffres ou entre guillemets ; « null » en texte vaut absence.
fn amount(v: &Value, name: &str) -> Option<f64> {
    let v = v.get(name)?;
    v.as_f64().or_else(|| v.as_str().and_then(number))
}

/// Un indicateur de la Banque mondiale, par pays (code ISO à deux lettres) et par année. La zone
/// euro s'y nomme « XC » : elle prend le « XM » de la BRI, qui désigne ici les pays à faible revenu.
pub fn world(body: &[u8]) -> Result<Vec<Series>, Error> {
    const WHAT: &str = "réponse de la Banque mondiale";
    let reply: Value = serde_json::from_slice(body)?;
    let mut bag = Bag::default();
    for r in list(&reply, "/1", WHAT)? {
        let country = match r.pointer("/country/id").and_then(Value::as_str) {
            Some("XC") => Some("XM"),
            Some("XM") => None,
            other => other,
        };
        let day = text(r, "date").and_then(period);
        let value = r.get("value").and_then(Value::as_f64);
        if let (Some(country), Some(day), Some(v)) = (country, day, value) {
            bag.push(country, day, v);
        }
    }
    bag.sorted(WHAT)
}

/// Rapports de la CFTC, dans l'ordre des requêtes : toutes catégories, puis le détail des
/// marchés financiers et celui des matières premières.
pub const REPORTS: [&[(&str, &str)]; 3] = [
    &[
        ("open_interest_all", "open"),
        ("noncomm_positions_long_all", "large.long"),
        ("noncomm_positions_short_all", "large.short"),
        ("comm_positions_long_all", "commercial.long"),
        ("comm_positions_short_all", "commercial.short"),
        ("nonrept_positions_long_all", "small.long"),
        ("nonrept_positions_short_all", "small.short"),
        ("traders_tot_all", "traders"),
    ],
    &[
        ("dealer_positions_long_all", "dealer.long"),
        ("dealer_positions_short_all", "dealer.short"),
        ("asset_mgr_positions_long", "manager.long"),
        ("asset_mgr_positions_short", "manager.short"),
        ("lev_money_positions_long", "fund.long"),
        ("lev_money_positions_short", "fund.short"),
        ("other_rept_positions_long", "other.long"),
        ("other_rept_positions_short", "other.short"),
    ],
    &[
        ("prod_merc_positions_long", "producer.long"),
        ("prod_merc_positions_short", "producer.short"),
        ("swap_positions_long_all", "swap.long"),
        // Double trait : le nom publié par la CFTC.
        ("swap__positions_short_all", "swap.short"),
        ("m_money_positions_long_all", "fund.long"),
        ("m_money_positions_short_all", "fund.short"),
        ("other_rept_positions_long", "other.long"),
        ("other_rept_positions_short", "other.short"),
    ],
];
pub const CONTRACT: &str = "cftc_contract_market_code";
pub const REPORTED: &str = "report_date_as_yyyy_mm_dd";

/// Positions des intervenants : « 088691|open », « 088691|fund.long »…
pub fn positions(bodies: &[Vec<u8>]) -> Result<Vec<Series>, Error> {
    const WHAT: &str = "rapport de la CFTC";
    let mut bag = Bag::default();
    for (body, fields) in bodies.iter().zip(REPORTS) {
        let reply: Value = serde_json::from_slice(body)?;
        for r in list(&reply, "", WHAT)? {
            let day = text(r, REPORTED).and_then(period);
            let (Some(code), Some(day)) = (text(r, CONTRACT), day) else {
                continue;
            };
            for (field, name) in fields {
                if let Some(v) = amount(r, field) {
                    bag.push(&format!("{code}|{name}"), day, v);
                }
            }
        }
    }
    bag.sorted(WHAT)
}

/// Dette publique américaine en dollars, puis taux moyen payé en %.
pub fn debt(amounts: &[u8], rates: &[u8]) -> Result<Vec<Series>, Error> {
    const WHAT: &str = "dette du Trésor américain";
    let mut bag = Bag::default();
    let reply: Value = serde_json::from_slice(amounts)?;
    for r in list(&reply, "/data", WHAT)? {
        let Some(day) = text(r, "record_date").and_then(period) else {
            continue;
        };
        for (field, name) in [
            ("tot_pub_debt_out_amt", "total"),
            ("debt_held_public_amt", "public"),
        ] {
            if let Some(v) = amount(r, field) {
                bag.push(name, day, v);
            }
        }
    }
    let reply: Value = serde_json::from_slice(rates)?;
    for r in list(&reply, "/data", WHAT)? {
        let day = text(r, "record_date").and_then(period);
        let name = text(r, "security_desc");
        if let (Some(day), Some(name), Some(v)) = (day, name, amount(r, "avg_interest_rate_amt")) {
            bag.push(name, day, v);
        }
    }
    bag.sorted(WHAT)
}

/// Adjudications, de la plus récente à la plus ancienne.
pub fn auctions(bodies: &[Vec<u8>]) -> Result<Vec<Auction>, Error> {
    const WHAT: &str = "adjudications du Trésor américain";
    let mut out: Vec<Auction> = Vec::new();
    let mut known: HashMap<(String, i32), ()> = HashMap::new();
    for body in bodies {
        let reply: Value = serde_json::from_slice(body)?;
        for r in list(&reply, "/data", WHAT)? {
            let Some(day) = text(r, "auction_date").and_then(period) else {
                continue;
            };
            let word = |name: &str| text(r, name).unwrap_or_default().to_owned();
            if known.insert((word("cusip"), day), ()).is_some() {
                continue;
            }
            let accepted = amount(r, "comp_accepted").filter(|v| *v > 0.0);
            let part = |name: &str| Some(amount(r, name)? / accepted?);
            out.push(Auction {
                day,
                settles: text(r, "issue_date").and_then(period),
                matures: text(r, "maturity_date").and_then(period),
                kind: word("security_type"),
                term: word("security_term"),
                linked: text(r, "inflation_index_security") == Some("Yes"),
                floating: text(r, "floating_rate") == Some("Yes"),
                reopening: text(r, "reopening") == Some("Yes"),
                offered: amount(r, "offering_amt"),
                rate: ["high_yield", "high_investment_rate", "high_discnt_margin"]
                    .iter()
                    .find_map(|n| amount(r, n)),
                cover: amount(r, "bid_to_cover_ratio"),
                indirect: part("indirect_bidder_accepted"),
                direct: part("direct_bidder_accepted"),
                dealers: part("primary_dealer_accepted"),
            });
        }
    }
    if out.is_empty() {
        return Err(Error::Unreadable(WHAT));
    }
    out.sort_by_key(|a| std::cmp::Reverse(a.day));
    Ok(out)
}

/// Clôtures quotidiennes de Binance ; la journée en cours n'est pas une clôture.
pub fn closes(bodies: &[Vec<u8>], today: i32) -> Result<Vec<Series>, Error> {
    const WHAT: &str = "clôtures de Binance";
    let mut bag = Bag::default();
    for body in bodies {
        let reply: Value = serde_json::from_slice(body)?;
        // Ouverture, puis o, h, l, c en texte.
        for row in list(&reply, "", WHAT)? {
            let opened = row.get(0).and_then(Value::as_i64);
            let day = opened.and_then(|ms| i32::try_from(ms / 86_400_000).ok());
            let close = row.get(4).and_then(Value::as_str).and_then(number);
            let (Some(day), Some(close)) = (day, close) else {
                return Err(Error::Unreadable(WHAT));
            };
            if day < today {
                bag.push("close", day, close);
            }
        }
    }
    bag.sorted(WHAT)
}

/// Questions ouvertes de Polymarket ; le prix de « Oui » tient lieu de probabilité.
pub fn questions(body: &[u8]) -> Result<Vec<Question>, Error> {
    let reply: Value = serde_json::from_slice(body)?;
    let mut out = Vec::new();
    for e in list(&reply, "", "questions de Polymarket")? {
        let word = |name: &str| text(e, name).unwrap_or_default().to_owned();
        let mut answers = Vec::new();
        for m in e
            .get("markets")
            .and_then(Value::as_array)
            .unwrap_or(&vec![])
        {
            if m.get("closed").and_then(Value::as_bool) == Some(true) {
                continue;
            }
            // Deux listes écrites en texte ; la première réponse est « Oui ».
            let prices = text(m, "outcomePrices")
                .and_then(|t| serde_json::from_str::<Vec<String>>(t).ok())
                .unwrap_or_default();
            let names = text(m, "outcomes")
                .and_then(|t| serde_json::from_str::<Vec<String>>(t).ok())
                .unwrap_or_default();
            // Comme Polymarket : le milieu de l'achat et de la vente, ou le dernier échange quand
            // plus de 10 points les séparent. Sans échange non plus, il n'y a pas de prix : la
            // source écrit alors 0,5, une valeur par défaut.
            let [bid, ask, last] = ["bestBid", "bestAsk", "lastTradePrice"].map(|n| amount(m, n));
            let tight = ask.unwrap_or(1.0) - bid.unwrap_or(0.0) < 0.1 + 1e-9;
            let price = if tight {
                prices.first().and_then(|p| number(p))
            } else {
                last.filter(|p| *p > 0.0)
            };
            let Some(price) = price else {
                continue;
            };
            // Les variations sont celles du prix de la source : elles ne valent que pour lui.
            let change = |name| tight.then(|| amount(m, name)).flatten();
            let label = [text(m, "groupItemTitle"), names.first().map(String::as_str)]
                .into_iter()
                .flatten()
                .find(|t| !t.is_empty())
                .unwrap_or_default();
            answers.push(Choice {
                label: label.to_owned(),
                price,
                bid,
                ask,
                day: change("oneDayPriceChange"),
                week: change("oneWeekPriceChange"),
                month: change("oneMonthPriceChange"),
                volume: amount(m, "volumeNum").unwrap_or(0.0),
            });
        }
        if answers.is_empty() {
            continue;
        }
        out.push(Question {
            id: word("id"),
            title: word("title"),
            slug: word("slug"),
            ends: text(e, "endDate").map(str::to_owned),
            volume: amount(e, "volume").unwrap_or(0.0),
            volume_day: amount(e, "volume24hr").unwrap_or(0.0),
            liquidity: amount(e, "liquidity").unwrap_or(0.0),
            answers,
        });
    }
    Ok(out)
}

/// Réunions (page officielle du comité) et rendez-vous publiés par la Fed depuis `since`.
pub fn agenda(page: &[u8], calendar: &[u8], since: i32) -> Result<Agenda, Error> {
    let meetings = meetings(&String::from_utf8_lossy(page));
    if meetings.is_empty() {
        return Err(Error::Unreadable("calendrier du comité de la Fed"));
    }
    let calendar = calendar.strip_prefix(b"\xef\xbb\xbf").unwrap_or(calendar);
    let reply: Value = serde_json::from_slice(calendar)?;
    let mut events = Vec::new();
    for e in list(&reply, "/events", "calendrier de la Fed")? {
        let month = text(e, "month").unwrap_or_default();
        let (Some(year), Some(m)) = (
            month.get(..4).and_then(|y| y.parse().ok()),
            month.get(5..).and_then(|m| m.parse::<u32>().ok()),
        ) else {
            continue;
        };
        if !(1..=12).contains(&m) {
            continue;
        }
        let minute = text(e, "time").and_then(minute);
        let detail: Vec<_> = ["description", "location"]
            .iter()
            .filter_map(|n| text(e, n))
            .map(plain)
            .filter(|t| !t.is_empty())
            .collect();
        for date in text(e, "days").unwrap_or_default().split(',') {
            let day = date.trim().parse().map(|d| day(year, m, d));
            let Ok(day) = day else { continue };
            if day < since {
                continue;
            }
            events.push(Event {
                day,
                minute,
                kind: text(e, "type").unwrap_or_default().to_owned(),
                title: plain(text(e, "title").unwrap_or_default()),
                detail: detail.join(" · "),
            });
        }
    }
    events.sort_by_key(|e| (e.day, e.minute));
    Ok(Agenda { meetings, events })
}
/// « 2:30 p.m. »
fn minute(text: &str) -> Option<u32> {
    let (clock, half) = text.trim().split_once(' ')?;
    let (h, m) = clock.split_once(':')?;
    let (h, m): (u32, u32) = (h.parse().ok()?, m.parse().ok()?);
    let afternoon = half.starts_with('p');
    Some((h % 12 + if afternoon { 12 } else { 0 }) * 60 + m)
}
fn meetings(page: &str) -> Vec<Meeting> {
    const MONTHS: [&str; 12] = [
        "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec",
    ];
    let month = |t: &str| {
        let t = t.trim().get(..3)?.to_lowercase();
        MONTHS
            .iter()
            .position(|m| *m == t)
            .and_then(|i| u32::try_from(i + 1).ok())
    };
    /// Texte entre la fin de la première balise et le début de la suivante.
    fn inside<'a>(after: &'a str, mark: &str) -> Option<&'a str> {
        let from = after.split_once(mark)?.1.split_once('>')?.1;
        Some(from.split_once('<')?.0.trim())
    }
    let mut out = Vec::new();
    let panels: Vec<_> = page.split(" FOMC Meetings").collect();
    for pair in panels.windows(2) {
        let year = pair[0].get(pair[0].len().saturating_sub(4)..);
        let Some(year) = year.and_then(|y| y.parse::<i32>().ok()) else {
            continue;
        };
        for part in pair[1].split("fomc-meeting__month").skip(1) {
            let (Some(name), Some(dates)) =
                (inside(part, "<strong"), inside(part, "fomc-meeting__date"))
            else {
                continue;
            };
            // Un vote par écrit n'est pas une réunion.
            if dates.contains("vote") {
                continue;
            }
            let numbers: Vec<u32> = dates
                .split(|c: char| !c.is_ascii_digit())
                .filter_map(|n| n.parse().ok())
                .collect();
            let mut names = name.split('/').map(month);
            let start = names.next().flatten();
            let end = names.next().unwrap_or(start);
            if let (Some(a), Some(b), Some(first), Some(last)) = (
                start,
                end,
                numbers.first(),
                numbers.get(1).or(numbers.first()),
            ) {
                out.push(Meeting {
                    first: day(year, a, *first),
                    last: day(if b < a { year + 1 } else { year }, b, *last),
                    projections: dates.contains('*'),
                });
            }
        }
    }
    out.sort_by_key(|m| m.first);
    out
}
/// Texte sans balise ni entité. La source écrit ses balises en entités.
pub fn plain(text: &str) -> String {
    let text = entities(&entities(text));
    let mut out = String::with_capacity(text.len());
    let mut tag = false;
    for c in text.chars() {
        match c {
            '<' => tag = true,
            '>' if tag => {
                tag = false;
                out.push(' ');
            }
            c if !tag => out.push(if c.is_whitespace() { ' ' } else { c }),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}
fn entities(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let after = &rest[at + 1..];
        let end = after.find(';').filter(|e| *e <= 32);
        let Some((name, next)) = end.map(|e| (&after[..e], &after[e + 1..])) else {
            out.push('&');
            rest = after;
            continue;
        };
        if let Some(code) = name.strip_prefix('#') {
            let code = match code.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok(),
                None => code.parse().ok(),
            };
            out.extend(code.and_then(char::from_u32));
        } else if let Some(text) = resolve_html5_entity(name) {
            out.push_str(text);
        } else {
            // Une esperluette ordinaire : le texte reste tel quel.
            out.push('&');
            rest = after;
            continue;
        }
        rest = next;
    }
    out.push_str(rest);
    out
}

/// Flux RSS de la Fed : discours, auditions, communiqués de politique monétaire.
pub fn news(bodies: &[Vec<u8>], kinds: &[&'static str]) -> Result<Vec<News>, Error> {
    const WHAT: &str = "flux de la Fed";
    #[derive(Deserialize)]
    struct Rss {
        channel: Channel,
        /// En RSS 1.0, les articles suivent le canal au lieu d'y être.
        #[serde(default)]
        item: Vec<Item>,
    }
    #[derive(Deserialize)]
    struct Channel {
        #[serde(default)]
        item: Vec<Item>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase", default)]
    #[derive(Default)]
    struct Item {
        title: String,
        link: String,
        description: String,
        #[serde(alias = "date")]
        pub_date: String,
    }
    let mut out = Vec::new();
    for (body, kind) in bodies.iter().zip(kinds) {
        let rss: Rss = xml(body, WHAT)?;
        for i in rss.channel.item.into_iter().chain(rss.item) {
            let title = plain(&i.title);
            let detail = plain(&i.description);
            out.push(News {
                date: i.pub_date.trim().to_owned(),
                kind,
                detail: if detail == title {
                    String::new()
                } else {
                    detail
                },
                title,
                link: i.link.trim().to_owned(),
            });
        }
    }
    if out.is_empty() {
        return Err(Error::Unreadable(WHAT));
    }
    Ok(out)
}

/// Séries mensuelles du BLS (API publique, version 1).
pub fn labor(body: &[u8]) -> Result<Vec<Series>, Error> {
    const WHAT: &str = "réponse du BLS";
    let reply: Value = serde_json::from_slice(body)?;
    if text(&reply, "status") != Some("REQUEST_SUCCEEDED") {
        let why = reply.pointer("/message/0").and_then(Value::as_str);
        return Err(match why {
            Some(w) if w.contains("threshold") => Error::Quota,
            Some(w) => Error::Refused(w.to_owned()),
            None => Error::Unreadable(WHAT),
        });
    }
    let mut bag = Bag::default();
    for s in list(&reply, "/Results/series", WHAT)? {
        let Some(key) = text(s, "seriesID") else {
            continue;
        };
        for r in s.get("data").and_then(Value::as_array).unwrap_or(&vec![]) {
            let year = text(r, "year").and_then(|y| y.parse().ok());
            // « M13 » est la moyenne de l'année.
            let month = text(r, "period")
                .and_then(|p| p.strip_prefix('M'))
                .and_then(|m| m.parse().ok())
                .filter(|m| (1..=12).contains(m));
            if let (Some(year), Some(month), Some(v)) = (year, month, amount(r, "value")) {
                bag.push(key, month_end(year, month), v);
            }
        }
    }
    bag.sorted(WHAT)
}

#[cfg(test)]
mod tests;
