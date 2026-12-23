//! Matières premières et énergie.
//!
//! | Organisme | Documentation |
//! |---|---|
//! | EIA (pétrole, gaz) | <https://ir.eia.gov/> |
//! | Energy-Charts (électricité) | <https://api.energy-charts.info/> |
//! | USDA, PSD (récoltes) | <https://apps.fas.usda.gov/psdonline/app/index.html#/app/downloads> |
//! | NOAA, Climate Prediction Center (degrés-jours) | <https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/cdus/degree_days/> |
//! | Open-Meteo (prévisions) | <https://open-meteo.com/en/docs> |

use std::collections::{BTreeMap, HashMap};
use std::io::Cursor;

use calamine::{Data, Range, Reader, Xls};
use serde::{Deserialize, Serialize};

use super::read::{Series, civil, day, number, period};
use super::{Call, Error};

const EIA: &str = "https://ir.eia.gov";
const POWER: &str = "https://api.energy-charts.info";
const USDA: &str = "https://apps.fas.usda.gov/psdonline/downloads";
const DEGREES: &str = "https://www.cpc.ncep.noaa.gov/products/analysis_monitoring/cdus/degree_days";
const METEO: &str = "https://api.open-meteo.com/v1/forecast";
const HOUR_S: i64 = 3600;
const DAY_S: i64 = 86_400;

/* ---------- Pétrole et gaz ---------- */

/// Stocks, puis production, échanges, raffinage et consommation.
const OIL: [&str; 24] = [
    "WCESTUS1",
    "W_EPC0_SAX_YCUOK_MBBL",
    "WCSSTUS1",
    "WGTSTUS1",
    "WDISTUS1",
    "WKJSTUS1",
    "WPRSTUS1",
    "WRESTUS1",
    "W_EPOOXE_SAE_NUS_MBBL",
    "WTTSTUS1",
    "WCESTP11",
    "WCESTP21",
    "WCESTP31",
    "WCESTP41",
    "WCESTP51",
    "WCRFPUS2",
    "WCRIMUS2",
    "WCREXUS2",
    "WCRRIUS2",
    "WPULEUS3",
    "WRPUPUS2",
    "WGFUPUS2",
    "WDIUPUS2",
    "WKJUPUS2",
];

pub fn oil_calls() -> Vec<Call> {
    ["psw00.csv", "psw02.2.csv"]
        .map(|f| format!("{EIA}/wpsr/{f}").into())
        .into()
}
#[derive(Deserialize)]
struct Barrels {
    #[serde(rename = "Date")]
    date: String,
    #[serde(rename = "Region", default)]
    region: String,
    #[serde(rename = "Sourcekey")]
    code: String,
    #[serde(rename = "Frequency", default)]
    frequency: String,
    #[serde(rename = "Value")]
    value: String,
}
/// Brut commercial sur cinq ans, « H|U.S. » ou « H|PADD 1 », puis le dernier relevé : niveau
/// « W|code », moyenne de quatre semaines « A|code », variation de la semaine « C|code ». En
/// milliers de barils, ou milliers par jour.
pub fn oil(history: &[u8], latest: &[u8]) -> Result<Vec<Series>, Error> {
    let mut all: BTreeMap<String, BTreeMap<i32, f64>> = BTreeMap::new();
    for (body, is_history) in [(history, true), (latest, false)] {
        for row in rows::<Barrels>(body, b',')? {
            let (Some(day), Some(value)) = (period(&row.date), number(&row.value)) else {
                continue;
            };
            let kind = match row.frequency.as_str() {
                _ if is_history => "H",
                "Weekly" => "W",
                "4-Week" => "A",
                "Change from Prior Week" => "C",
                _ => continue,
            };
            if is_history {
                all.entry(format!("H|{}", row.region))
                    .or_default()
                    .insert(day, value);
            } else if OIL.contains(&row.code.as_str()) {
                all.entry(format!("{kind}|{}", row.code))
                    .or_default()
                    .insert(day, value);
            }
        }
    }
    if !all.contains_key("H|U.S.") || !all.contains_key("W|WCESTUS1") {
        return Err(Error::Unreadable("stocks de pétrole"));
    }
    Ok(series(all))
}
fn series(all: BTreeMap<String, BTreeMap<i32, f64>>) -> Vec<Series> {
    let one = |(key, points): (String, BTreeMap<i32, f64>)| Series {
        key,
        days: points.keys().copied().collect(),
        values: points.values().copied().collect(),
    };
    all.into_iter().map(one).collect()
}
/// Lignes d'un tableau. Sont ignorées la marque d'ordre des octets, et une dernière ligne d'une
/// seule case, qui compte les autres.
pub(super) fn rows<T: for<'a> Deserialize<'a>>(body: &[u8], split: u8) -> Result<Vec<T>, Error> {
    const WRONG: Error = Error::Unreadable("tableau");
    let body = body.strip_prefix(b"\xef\xbb\xbf").unwrap_or(body);
    let mut table = csv::ReaderBuilder::new()
        .delimiter(split)
        .flexible(true)
        // Sans guillemets autour de ses titres, un fichier en a parfois dans un nom.
        .quoting(split == b',' || body.starts_with(b"\""))
        .from_reader(body);
    let head = table.headers().map_err(|_| WRONG)?.clone();
    let mut out = Vec::new();
    for line in table.records() {
        let line = line.map_err(|_| WRONG)?;
        if line.len() > 1 {
            out.push(line.deserialize(Some(&head)).map_err(|_| WRONG)?);
        }
    }
    Ok(out)
}

pub fn gas_calls() -> Vec<Call> {
    vec![format!("{EIA}/ngs/ngshistory.xls").into()]
}
/// Gaz en stock par région, chaque semaine depuis 2010, en milliards de pieds cubes.
pub fn gas(book: &[u8]) -> Result<Vec<Series>, Error> {
    let mut book: Xls<_> = Xls::new(Cursor::new(book)).map_err(|_| NO_GAS)?;
    let sheet = book.worksheet_range("html_report_history");
    let read = regions(&sheet.map_err(|_| NO_GAS)?)?;
    if read.iter().any(|s| s.days.len() < 100) {
        return Err(NO_GAS);
    }
    Ok(read)
}
const NO_GAS: Error = Error::Unreadable("stocks de gaz");
fn regions(sheet: &Range<Data>) -> Result<Vec<Series>, Error> {
    const REGIONS: [(&str, &str); 8] = [
        ("Total Lower 48", "total"),
        ("East Region", "east"),
        ("Midwest Region", "midwest"),
        ("Mountain Region", "mountain"),
        ("Pacific Region", "pacific"),
        ("South Central Region", "south"),
        ("Salt", "salt"),
        ("NonSalt", "nonsalt"),
    ];
    let mut lines = sheet.rows();
    let named = |c: &Data, name: &str| matches!(c, Data::String(s) if s.trim() == name);
    let head = lines
        .find(|r| r.first().is_some_and(|c| named(c, "Week ending")))
        .ok_or(NO_GAS)?;
    let mut out = Vec::new();
    for (name, key) in REGIONS {
        let column = head.iter().position(|c| named(c, name)).ok_or(NO_GAS)?;
        let mut s = Series {
            key: key.into(),
            ..Series::default()
        };
        for line in lines.clone() {
            // Un classeur compte les jours depuis le 30 décembre 1899.
            if let (Some(Data::DateTime(date)), Some(Data::Float(v))) =
                (line.first(), line.get(column))
            {
                s.push(date.as_f64() as i32 - 25_569, *v);
            }
        }
        out.push(s);
    }
    Ok(out)
}

/* ---------- Électricité ---------- */

/// Zones de prix à l'heure de Bruxelles.
const ZONES: [&str; 13] = [
    "FR", "DE-LU", "BE", "NL", "ES", "IT-North", "CH", "AT", "PL", "CZ", "DK1", "NO2", "SE4",
];
/// Pays dont la production par source est publiée.
const GRIDS: [&str; 13] = [
    "fr", "de", "be", "nl", "es", "it", "ch", "at", "pl", "cz", "dk", "no", "se",
];

pub fn is_zone(zone: &str) -> bool {
    ZONES.contains(&zone)
}
pub fn price_call(zone: &str, iso: impl Fn(i32) -> String, today: i32) -> Call {
    format!(
        "{POWER}/price?bzn={zone}&start={}&end={}",
        iso(today - 31),
        iso(today + 1)
    )
    .into()
}
pub fn is_grid(country: &str) -> bool {
    GRIDS.contains(&country)
}
pub fn power_call(country: &str, iso: impl Fn(i32) -> String, today: i32) -> Call {
    format!(
        "{POWER}/public_power?country={country}&start={}&end={}",
        iso(today - 2),
        iso(today)
    )
    .into()
}

/// Prix du lendemain d'une zone, en euros par mégawattheure.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Zone {
    /// Moyenne, plus bas et plus haut de chaque jour, à l'heure de Bruxelles.
    pub days: Vec<i32>,
    pub means: Vec<f64>,
    pub lows: Vec<f64>,
    pub highs: Vec<f64>,
    /// Trois derniers jours connus, heure par heure.
    pub hours: Vec<f64>,
    pub prices: Vec<f64>,
}
/// Décalage de l'heure de Bruxelles, en secondes : l'heure d'été va du dernier dimanche de mars à
/// celui d'octobre, à 1 h UTC.
fn brussels(at: i64) -> i64 {
    let (year, ..) = civil((at / DAY_S) as i32);
    let sunday = |month: u32| {
        let last = day(year, month, 31);
        i64::from(last - (last + 4).rem_euclid(7)) * DAY_S + HOUR_S
    };
    let is_summer = (sunday(3)..sunday(10)).contains(&at);
    HOUR_S * if is_summer { 2 } else { 1 }
}
fn mean(v: &[f64]) -> f64 {
    v.iter().sum::<f64>() / v.len().max(1) as f64
}

pub fn prices(body: &[u8]) -> Result<Zone, Error> {
    #[derive(Deserialize)]
    struct Prices {
        unix_seconds: Vec<i64>,
        price: Vec<Option<f64>>,
    }
    let read: Prices = serde_json::from_slice(body)?;
    let mut days: BTreeMap<i32, Vec<f64>> = BTreeMap::new();
    let mut hours: BTreeMap<i64, Vec<f64>> = BTreeMap::new();
    let local = |at: i64| (at + brussels(at)).div_euclid(DAY_S) as i32;
    for (at, price) in read.unix_seconds.into_iter().zip(read.price) {
        let Some(price) = price else { continue };
        days.entry(local(at)).or_default().push(price);
        hours.entry(at.div_euclid(HOUR_S)).or_default().push(price);
    }
    let last = days.last_key_value().map(|(d, _)| *d);
    let last = last.ok_or(Error::Unreadable("prix de l'électricité"))?;
    let least = |v: &Vec<f64>| v.iter().copied().fold(f64::INFINITY, f64::min);
    let most = |v: &Vec<f64>| v.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    hours.retain(|h, _| local(h * HOUR_S) > last - 3);
    Ok(Zone {
        means: days.values().map(|v| mean(v)).collect(),
        lows: days.values().map(least).collect(),
        highs: days.values().map(most).collect(),
        days: days.into_keys().collect(),
        prices: hours.values().map(|v| mean(v)).collect(),
        hours: hours
            .into_keys()
            .map(|h| (h * HOUR_S * 1000) as f64)
            .collect(),
    })
}

/// Production d'un pays heure par heure, en gigawatts, par famille de sources.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Generation {
    pub hours: Vec<f64>,
    pub sources: Vec<(&'static str, Vec<Option<f64>>)>,
    pub load: Vec<Option<f64>>,
}
pub fn generation(body: &[u8]) -> Result<Generation, Error> {
    #[derive(Deserialize)]
    struct Kind {
        name: String,
        data: Vec<Option<f64>>,
    }
    #[derive(Deserialize)]
    struct Produced {
        unix_seconds: Vec<i64>,
        production_types: Vec<Kind>,
    }
    const FAMILIES: [(&str, &[&str]); 8] = [
        ("nuclear", &["Nuclear"]),
        ("wind", &["Wind offshore", "Wind onshore"]),
        ("solar", &["Solar"]),
        (
            "hydro",
            &[
                "Hydro Run-of-River",
                "Hydro water reservoir",
                "Hydro pumped storage",
            ],
        ),
        ("bio", &["Biomass", "Waste", "Geothermal"]),
        ("gas", &["Fossil gas", "Fossil coal-derived gas"]),
        (
            "coal",
            &[
                "Fossil hard coal",
                "Fossil brown coal / lignite",
                "Fossil peat",
            ],
        ),
        ("oil", &["Fossil oil", "Fossil oil shale", "Others"]),
    ];
    let read: Produced = serde_json::from_slice(body)?;
    // Moyenne de chaque heure : les pas vont de quinze minutes à une heure selon le pays.
    let hourly = |names: &[&str]| -> BTreeMap<i64, f64> {
        let mut all: BTreeMap<i64, f64> = BTreeMap::new();
        for kind in read
            .production_types
            .iter()
            .filter(|k| names.contains(&k.name.as_str()))
        {
            let mut hours: BTreeMap<i64, Vec<f64>> = BTreeMap::new();
            for (at, v) in read.unix_seconds.iter().zip(&kind.data) {
                if let Some(v) = v {
                    hours.entry(at.div_euclid(HOUR_S)).or_default().push(*v);
                }
            }
            for (hour, v) in hours {
                *all.entry(hour).or_default() += mean(&v) / 1000.0;
            }
        }
        all
    };
    let families = FAMILIES.map(|(key, names)| (key, hourly(names)));
    let load = hourly(&["Load"]);
    let mut hours: Vec<i64> = families
        .iter()
        .flat_map(|(_, v)| v.keys().copied())
        .collect();
    hours.sort_unstable();
    hours.dedup();
    if hours.is_empty() {
        return Err(Error::Unreadable("production d'électricité"));
    }
    let along = |v: &BTreeMap<i64, f64>| hours.iter().map(|h| v.get(h).copied()).collect();
    Ok(Generation {
        sources: families
            .iter()
            .filter(|(_, v)| !v.is_empty())
            .map(|(key, v)| (*key, along(v)))
            .collect(),
        load: along(&load),
        hours: hours.iter().map(|h| (h * HOUR_S * 1000) as f64).collect(),
    })
}

/* ---------- Récoltes ---------- */

/// Récoltes suivies : fichier, code de l'USDA, et poids d'une unité en millions de tonnes.
const CROPS: [(usize, &str, &str, f64); 9] = [
    (0, "0410000", "wheat", 1e-3),
    (0, "0440000", "corn", 1e-3),
    (0, "0422110", "rice", 1e-3),
    (1, "2222000", "soybeans", 1e-3),
    (1, "4243000", "palm", 1e-3),
    (2, "2631000", "cotton", 0.217_724e-3),
    (3, "0612000", "sugar", 1e-3),
    (4, "0711100", "coffee", 0.06e-3),
    (0, "0430000", "barley", 1e-3),
];
/// Consommation, sous le nom que lui donne chaque fichier.
const USED: [&str; 3] = [
    "Domestic Consumption",
    "Domestic Use",
    "Human Dom. Consumption",
];
const FIRST_CROP: i32 = 2000;

pub fn crop_calls() -> Vec<Call> {
    ["grains_pulses", "oilseeds", "cotton", "sugar", "coffee"]
        .map(|f| format!("{USDA}/psd_{f}_csv.zip").into())
        .into()
}
/// Bilan mondial d'une récolte par campagne, en millions de tonnes.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Crop {
    pub key: &'static str,
    pub years: Vec<i32>,
    pub made: Vec<f64>,
    pub used: Vec<f64>,
    pub stocks: Vec<f64>,
    pub exports: Vec<f64>,
    /// Pays qui produisent et exportent le plus, lors de la dernière campagne.
    pub leaders: Vec<Grower>,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Grower {
    pub code: String,
    pub name: String,
    pub made: f64,
    /// Production de la campagne d'avant.
    pub before: f64,
    pub used: f64,
    pub exports: f64,
    pub stocks: f64,
}
#[derive(Deserialize)]
struct Harvest<'a> {
    #[serde(rename = "Commodity_Code")]
    crop: &'a str,
    #[serde(rename = "Country_Code")]
    country: &'a str,
    #[serde(rename = "Country_Name")]
    name: &'a str,
    #[serde(rename = "Market_Year")]
    year: i32,
    #[serde(rename = "Attribute_Description")]
    what: &'a str,
    #[serde(rename = "Value")]
    value: f64,
}
/// Production, consommation, stocks et exportations.
type Balance = [f64; 4];
pub fn crops(files: &[Vec<u8>]) -> Result<Vec<Crop>, Error> {
    const WRONG: Error = Error::Unreadable("récoltes");
    /// Bilan de chaque campagne et de chaque pays.
    type Book = BTreeMap<i32, HashMap<String, Balance>>;
    let mut books: HashMap<&str, Book> = HashMap::new();
    let mut names: HashMap<String, String> = HashMap::new();
    for (f, file) in files.iter().enumerate() {
        let mut archive = zip::ZipArchive::new(Cursor::new(file)).map_err(|_| WRONG)?;
        let inside = archive.by_index(0).map_err(|_| WRONG)?;
        let mut table = csv::Reader::from_reader(inside);
        let head = table.headers().map_err(|_| WRONG)?.clone();
        let mut line = csv::StringRecord::new();
        while table.read_record(&mut line).map_err(|_| WRONG)? {
            let row: Harvest = line.deserialize(Some(&head)).map_err(|_| WRONG)?;
            if row.year < FIRST_CROP {
                continue;
            }
            let Some((_, code, ..)) = CROPS.iter().find(|c| c.0 == f && c.1 == row.crop) else {
                continue;
            };
            let column = match row.what {
                "Production" => 0,
                "Ending Stocks" => 2,
                "Exports" => 3,
                what if USED.contains(&what) => 1,
                _ => continue,
            };
            let year = books.entry(code).or_default().entry(row.year).or_default();
            year.entry(row.country.to_owned()).or_default()[column] += row.value;
            names
                .entry(row.country.to_owned())
                .or_insert_with(|| row.name.to_owned());
        }
    }
    let crop = |(_, code, key, unit): (usize, &str, &'static str, f64)| {
        let book = books.get(code).filter(|b| b.len() > 5).ok_or(WRONG)?;
        let world = |column: usize| -> Vec<f64> {
            let sum =
                |year: &HashMap<String, Balance>| year.values().map(|b| b[column]).sum::<f64>();
            book.values().map(|y| sum(y) * unit).collect()
        };
        let mut last = book.values().rev();
        let (now, before) = (last.next().ok_or(WRONG)?, last.next().ok_or(WRONG)?);
        let mut leaders: Vec<Grower> = now
            .iter()
            .map(|(country, b)| Grower {
                code: country.clone(),
                name: names.get(country).cloned().unwrap_or_default(),
                made: b[0] * unit,
                before: before.get(country).map_or(0.0, |b| b[0] * unit),
                used: b[1] * unit,
                exports: b[3] * unit,
                stocks: b[2] * unit,
            })
            .collect();
        leaders.sort_by(|a, b| (b.made + b.exports).total_cmp(&(a.made + a.exports)));
        leaders.truncate(12);
        Ok(Crop {
            key,
            years: book.keys().copied().collect(),
            made: world(0),
            used: world(1),
            stocks: world(2),
            exports: world(3),
            leaders,
        })
    };
    CROPS.into_iter().map(crop).collect()
}

/* ---------- Météo ---------- */

/// Lieux suivis : nom, latitude et longitude. Demande de gaz, puis régions agricoles.
const PLACES: [(&str, f64, f64); 12] = [
    ("newyork", 40.71, -74.01),
    ("chicago", 41.88, -87.63),
    ("houston", 29.76, -95.37),
    ("paris", 48.85, 2.35),
    ("berlin", 52.52, 13.41),
    ("tokyo", 35.68, 139.69),
    ("iowa", 42.03, -93.62),
    ("kansas", 38.5, -98.0),
    ("matogrosso", -12.55, -55.72),
    ("pampa", -33.0, -61.5),
    ("odessa", 46.48, 30.73),
    ("punjab", 30.9, 75.85),
];
pub fn weather_calls() -> Vec<Call> {
    let list = |of: fn(&(&str, f64, f64)) -> f64| {
        PLACES
            .iter()
            .map(|p| of(p).to_string())
            .collect::<Vec<_>>()
            .join(",")
    };
    vec![
        format!("{DEGREES}/hfstwpws.txt").into(),
        format!("{DEGREES}/cfstwpws.txt").into(),
        format!(
            "{METEO}?latitude={}&longitude={}&daily=temperature_2m_mean,precipitation_sum\
             &past_days=30&forecast_days=14&timezone=GMT",
            list(|p| p.1),
            list(|p| p.2)
        )
        .into(),
    ]
}
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Weather {
    pub degrees: Vec<Degrees>,
    pub places: Vec<Forecast>,
}
/// Degrés-jours d'une région américaine : semaine prévue, puis saison écoulée, avec leurs écarts à
/// la normale et à l'an dernier.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Degrees {
    pub is_heating: bool,
    /// Qui pèse dans la moyenne : « people », « gas », « oil » ou « electric ».
    pub weight: &'static str,
    pub area: String,
    /// Dernier jour de la semaine prévue.
    pub ends: i32,
    pub week: [Option<f64>; 3],
    pub season: [Option<f64>; 3],
}
/// Température moyenne et pluie de chaque jour, prévision comprise.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Forecast {
    pub place: &'static str,
    pub days: Vec<i32>,
    pub warmth: Vec<Option<f64>>,
    pub rain: Vec<Option<f64>>,
}
pub fn weather(bodies: &[Vec<u8>], today: i32) -> Result<Weather, Error> {
    let mut out = Weather::default();
    for (body, is_heating) in [(&bodies[0], true), (&bodies[1], false)] {
        if !body.is_empty() {
            out.degrees
                .extend(degrees(&String::from_utf8_lossy(body), is_heating)?);
        }
    }
    if !bodies[2].is_empty() {
        out.places = forecasts(&bodies[2], today)?;
    }
    Ok(out)
}
/// Tableau à colonnes fixes : un nom, puis huit entiers. -999 : sans objet.
fn degrees(text: &str, is_heating: bool) -> Result<Vec<Degrees>, Error> {
    let ends = text
        .lines()
        .find_map(|l| l.trim().strip_prefix("LAST DATE OF FORECAST WEEK IS "))
        .and_then(written)
        .ok_or(Error::Unreadable("degrés-jours"))?;
    let mut weight = "people";
    let mut out = Vec::new();
    for line in text.lines() {
        for (title, kind) in [
            ("GAS HOME HEATING", "gas"),
            ("OIL HOME HEATING", "oil"),
            ("ELECTRIC HOME HEATING", "electric"),
        ] {
            if line.contains(title) {
                weight = kind;
            }
        }
        let words: Vec<&str> = line.split_whitespace().collect();
        let Some(split) = words.len().checked_sub(8).filter(|n| *n > 0) else {
            continue;
        };
        let read: Vec<Option<f64>> = words[split..].iter().map(|w| w.parse().ok()).collect();
        if read.iter().any(Option::is_none) {
            continue;
        }
        let known = |i: usize| read[i].filter(|v| *v != -999.0);
        out.push(Degrees {
            is_heating,
            weight,
            area: words[..split].join(" "),
            ends,
            week: [known(0), known(1), known(2)],
            season: [known(3), known(4), known(5)],
        });
    }
    if !out.iter().any(|d| d.area == "UNITED STATES") {
        return Err(Error::Unreadable("degrés-jours"));
    }
    Ok(out)
}
/// « DEC 26, 2026 ».
fn written(text: &str) -> Option<i32> {
    let mut words = text.split([' ', ',']).filter(|w| !w.is_empty());
    let (month, date, year) = (words.next()?, words.next()?, words.next()?);
    const MONTHS: &str = "JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC";
    let month = MONTHS.find(month)? as u32 / 3 + 1;
    Some(day(year.parse().ok()?, month, date.parse().ok()?))
}
fn forecasts(body: &[u8], today: i32) -> Result<Vec<Forecast>, Error> {
    #[derive(Deserialize)]
    struct Daily {
        time: Vec<String>,
        temperature_2m_mean: Vec<Option<f64>>,
        precipitation_sum: Vec<Option<f64>>,
    }
    #[derive(Deserialize)]
    struct Read {
        daily: Daily,
    }
    let all: Vec<Read> = serde_json::from_slice(body)?;
    if all.len() != PLACES.len() {
        return Err(Error::Unreadable("prévisions météo"));
    }
    let one = |((place, ..), read): ((&'static str, f64, f64), Read)| {
        let days: Vec<i32> = read.daily.time.iter().filter_map(|t| period(t)).collect();
        let is_whole = days.last().is_some_and(|d| *d > today);
        is_whole.then_some(Forecast {
            place,
            days,
            warmth: read.daily.temperature_2m_mean,
            rain: read.daily.precipitation_sum,
        })
    };
    let read: Option<Vec<_>> = PLACES.into_iter().zip(all).map(one).collect();
    read.ok_or(Error::Unreadable("prévisions météo"))
}

#[cfg(test)]
mod tests;
