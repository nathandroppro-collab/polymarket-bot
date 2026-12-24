//! Toutes les sociétés cotées à la fois. Pour un poste et une période, la SEC donne en une seule
//! réponse le montant de chaque déclarant. S'y ajoutent les annonces de résultats des plus grandes.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::LazyLock;

use serde::{Deserialize, Serialize};

use super::filings::{DATA, read_profile};
use super::read::{civil, day};
use super::{Call, Error};

/// Sociétés cotées, de la plus grande à la plus petite : « AAPL|Apple Inc.|320193|3571|… ».
const LIST: &str = include_str!("../../../../apps/desktop/src/companies/list.txt");
fn listed() -> impl Iterator<Item = u32> {
    LIST.lines()
        .filter_map(|l| l.split('|').nth(2)?.parse().ok())
}
static LISTED: LazyLock<HashSet<u32>> = LazyLock::new(|| listed().collect());
/// Banques : leurs contrats avec des clients ne sont que des commissions, une part de leurs revenus.
static BANKS: LazyLock<HashSet<u32>> = LazyLock::new(|| {
    let banks = LIST.lines().filter_map(|l| {
        let mut parts = l.split('|').skip(2);
        let cik = parts.next()?.parse().ok()?;
        parts.next()?.starts_with("60").then_some(cik)
    });
    banks.collect()
});

/// Exercices comparés, le dernier compris.
const YEARS: i32 = 6;
/// Exercices qui peuvent encore être corrigés, donc relus.
const FRESH: i32 = 3;
/// Un exercice n'a de comptes qu'une fois passé sa moitié : avant, la SEC n'a rien pour lui.
const LATE: i32 = 200;
/// Délai donné aux sociétés pour publier un trimestre.
const FILED: i32 = 45;

/// Un poste, ses noms du préféré au dernier recours, et vrai s'il est lu pour toutes les années.
type Item = (&'static str, &'static [&'static str], bool);
#[rustfmt::skip]
const FLOWS: &[Item] = &[
    ("revenue", &["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax",
        "RevenuesNetOfInterestExpense", "RevenueFromContractWithCustomerIncludingAssessedTax"], true),
    ("cost", &["CostOfRevenue", "CostOfGoodsAndServicesSold"], true),
    ("gross", &["GrossProfit"], true),
    ("operating", &["OperatingIncomeLoss"], true),
    ("net", &["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"],
        true),
    ("operations", &["NetCashProvidedByUsedInOperatingActivities"], false),
    ("capex", &["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
        false),
    ("research", &["ResearchAndDevelopmentExpense"], false),
    ("dividends", &["PaymentsOfDividendsCommonStock", "PaymentsOfDividends"], false),
    ("buybacks", &["PaymentsForRepurchaseOfCommonStock"], false),
];
const BALANCES: &[(&str, &[&str])] = &[
    ("assets", &["Assets"]),
    (
        "equity",
        &[
            "StockholdersEquity",
            "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
        ],
    ),
];

/// Tableau comparatif, en millions de dollars. Les montants suivent l'ordre de `ciks`.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Companies {
    pub years: Vec<i32>,
    pub ciks: Vec<u32>,
    /// Montants de chaque année ; vide pour une année qui n'est pas lue.
    pub lines: BTreeMap<&'static str, Vec<Vec<Option<f64>>>>,
    /// Derniers bilans connus.
    pub assets: Vec<Option<f64>>,
    pub equity: Vec<Option<f64>>,
    /// Fin du dernier trimestre publié, et ses ventes contre celles d'un an avant, en %.
    pub lately: Vec<Option<(i32, f64)>>,
}

#[derive(Deserialize)]
struct Frame {
    data: Vec<Fact>,
}
#[derive(Deserialize)]
struct Fact {
    cik: u32,
    val: Option<f64>,
}
/// Une réponse réduite : ce qu'elle décrit, puis chaque société et son montant.
#[derive(Serialize, Deserialize)]
struct Short {
    line: String,
    /// Rang du nom employé ; le plus petit l'emporte.
    rank: usize,
    /// Année, ou rang du trimestre depuis l'an zéro.
    at: i32,
    data: Vec<(u32, f64)>,
}

fn call(tag: &str, period: &str, line: &str, rank: usize, at: i32, forever: bool) -> Call {
    Call {
        key: format!("{line}|{rank}|{at}"),
        keep: if forever {
            format!("sec-{tag}-{period}.json")
        } else {
            String::new()
        },
        ..format!("{DATA}/api/xbrl/frames/us-gaap/{tag}/USD/{period}.json").into()
    }
}
/// Derniers trimestres que les sociétés ont eu le temps de publier, du plus récent au plus ancien.
fn quarters(now: i32, count: i32) -> impl Iterator<Item = i32> {
    let (year, month, _) = civil(now - FILED);
    let last = year * 4 + (month as i32 - 1) / 3 - 1;
    (0..count).map(move |back| last - back)
}
fn quarter_end(quarter: i32) -> i32 {
    let (year, next) = (quarter.div_euclid(4), quarter.rem_euclid(4) + 1);
    if next == 4 {
        day(year + 1, 1, 1) - 1
    } else {
        day(year, next as u32 * 3 + 1, 1) - 1
    }
}
fn last_year(now: i32) -> i32 {
    civil(now - LATE).0
}

pub fn calls(_: &[Vec<u8>], now: i32) -> Result<Vec<Call>, Error> {
    let last = last_year(now);
    let mut out = Vec::new();
    for year in last - YEARS + 1..=last {
        for (line, tags, always) in FLOWS {
            if *always || year > last - 2 {
                for (rank, tag) in tags.iter().enumerate() {
                    let forever = year <= last - FRESH;
                    out.push(call(tag, &format!("CY{year}"), line, rank, year, forever));
                }
            }
        }
    }
    let name = |q: i32| format!("CY{}Q{}", q.div_euclid(4), q.rem_euclid(4) + 1);
    for quarter in quarters(now, 3) {
        for (line, tags) in BALANCES {
            for (rank, tag) in tags.iter().enumerate() {
                let period = format!("{}I", name(quarter));
                out.push(call(tag, &period, line, rank, quarter, false));
            }
        }
    }
    for quarter in quarters(now, 2).flat_map(|q| [q, q - 4]) {
        for (rank, tag) in FLOWS[0].1.iter().enumerate() {
            out.push(call(tag, &name(quarter), "quarter", rank, quarter, false));
        }
    }
    Ok(out)
}
/// Garde les seules sociétés cotées. Un poste que personne n'a publié laisse une page vide.
pub fn shorten(call: &Call, body: &[u8], _: i32) -> Result<Vec<u8>, Error> {
    let frame: Frame = serde_json::from_slice(body)?;
    let mut parts = call.key.split('|');
    let mut part = || parts.next().ok_or(Error::Unreadable("poste"));
    let line = part()?.to_owned();
    let mut number = || {
        part()?
            .parse::<i32>()
            .map_err(|_| Error::Unreadable("période"))
    };
    let (rank, at) = (number()? as usize, number()?);
    let is_partial = call.url.contains("/RevenueFromContractWithCustomer");
    let known = frame
        .data
        .iter()
        .filter(|f| LISTED.contains(&f.cik) && !(is_partial && BANKS.contains(&f.cik)));
    let data = known.filter_map(|f| Some((f.cik, f.val?))).collect();
    Ok(serde_json::to_vec(&Short {
        line,
        rank,
        at,
        data,
    })?)
}

/// Quatre chiffres utiles, en millions : assez pour comparer, et une réponse deux fois plus légère.
fn million(value: f64) -> f64 {
    format!("{:.3e}", value / 1e6).parse().unwrap_or_default()
}
type Amounts = HashMap<u32, f64>;
/// Un montant par poste, rang du nom, et période.
type Book = HashMap<(String, i32), BTreeMap<usize, Amounts>>;
fn first(book: &Book, line: &str, at: i32, cik: u32) -> Option<f64> {
    let names = book.get(&(line.to_owned(), at))?;
    names.values().find_map(|m| m.get(&cik).copied())
}
/// Résultat net. Une convocation à l'assemblée le redonne parfois en milliers ou en millions sans le
/// dire : un montant hors de proportion avec les ventes et le résultat opérationnel est écarté, et
/// l'autre nom du poste le remplace.
fn net(book: &Book, at: i32, cik: u32) -> Option<f64> {
    let size = |line| first(book, line, at, cik).unwrap_or(0.0).abs();
    let (sales, operating) = (size("revenue"), size("operating"));
    let is_sound = |v: &f64| {
        let v = v.abs();
        let too_small = v < sales / 1e5 || v < operating / 250.0;
        let too_big = operating > 0.0 && v > 20.0 * sales.max(operating);
        v == 0.0 || !(too_small || too_big)
    };
    let names = book.get(&("net".to_owned(), at))?;
    let own = names.values().filter_map(|m| m.get(&cik).copied());
    let sound: Vec<f64> = own.filter(is_sound).collect();
    let first = *sound.first()?;
    // Deux montants trois cents fois différents : le plus grand est écrit dans la bonne unité.
    let larger = sound
        .iter()
        .find(|v| first != 0.0 && v.abs() > 300.0 * first.abs());
    Some(larger.copied().unwrap_or(first))
}
/// Ventes d'un exercice. Un rapport trimestriel donne parfois à un trimestre les dates de l'année :
/// une chute de plus de 60 %, que le dernier trimestre publié ne montre pas, est écartée.
fn sales(book: &Book, at: i32, cik: u32, lately: Option<f64>) -> Option<f64> {
    let now = first(book, "revenue", at, cik)?;
    let before = first(book, "revenue", at - 1, cik).unwrap_or(0.0);
    let is_quarter = now < 0.4 * before && lately.is_some_and(|change| change > -40.0);
    // Une banque qui gagnerait plus de 60 % de ses revenus n'en a publié qu'une partie.
    let is_part = BANKS.contains(&cik) && net(book, at, cik).is_some_and(|n| n > 0.6 * now);
    (!is_quarter && !is_part).then_some(now)
}

/// Ventes, ou actifs, en deçà desquels une société n'est pas comparée, en dollars.
const SMALL_SALES: f64 = 5e6;
const SMALL_ASSETS: f64 = 5e7;

pub fn companies(bodies: &[Vec<u8>]) -> Result<Companies, Error> {
    let mut book = Book::new();
    for body in bodies.iter().filter(|b| !b.is_empty()) {
        let page: Short = serde_json::from_slice(body)?;
        let names = book.entry((page.line, page.at)).or_default();
        names.insert(page.rank, page.data.into_iter().collect());
    }
    let at = |line: &str| {
        let mut all: Vec<i32> = book.keys().filter(|k| k.0 == line).map(|k| k.1).collect();
        all.sort_unstable();
        all
    };
    let (years, balances, recent) = (at("revenue"), at("assets"), at("quarter"));
    let last = *years.last().ok_or(Error::Unreadable("aucun exercice"))?;
    let latest = |line: &str, cik| {
        balances
            .iter()
            .rev()
            .find_map(|q| first(&book, line, *q, cik))
    };
    let known = |cik: &u32| {
        let sales = [last, last - 1].map(|y| first(&book, "revenue", y, *cik).unwrap_or(0.0));
        sales.iter().any(|s| *s >= SMALL_SALES)
            || latest("assets", *cik).is_some_and(|a| a >= SMALL_ASSETS)
                && (net(&book, last, *cik).or_else(|| net(&book, last - 1, *cik))).is_some()
    };
    let ciks: Vec<u32> = listed().filter(known).collect();
    let lately = |cik: &u32| {
        recent.iter().rev().find_map(|q| {
            let now = first(&book, "quarter", *q, *cik)?;
            let before = first(&book, "quarter", q - 4, *cik)?;
            let change = (now / before - 1.0) * 100.0;
            (before > 0.0 && change.is_finite())
                .then(|| (quarter_end(*q), (change * 10.0).round() / 10.0))
        })
    };
    let row = |line: &'static str, year: i32| -> Vec<Option<f64>> {
        let value = |cik: &u32| match line {
            "revenue" => sales(&book, year, *cik, lately(cik).map(|l| l.1)),
            "net" => net(&book, year, *cik),
            "gross" => first(&book, "gross", year, *cik).or_else(|| {
                Some(first(&book, "revenue", year, *cik)? - first(&book, "cost", year, *cik)?)
            }),
            _ => first(&book, line, year, *cik),
        };
        ciks.iter().map(|c| value(c).map(million)).collect()
    };
    let lines = FLOWS
        .iter()
        .filter(|(line, ..)| *line != "cost")
        .map(|(line, _, always)| {
            let of = |y: &i32| {
                if *always || *y > last - 2 {
                    row(line, *y)
                } else {
                    Vec::new()
                }
            };
            (*line, years.iter().map(of).collect())
        })
        .collect();
    Ok(Companies {
        lines,
        assets: ciks
            .iter()
            .map(|c| latest("assets", *c).map(million))
            .collect(),
        equity: ciks
            .iter()
            .map(|c| latest("equity", *c).map(million))
            .collect(),
        lately: ciks.iter().map(lately).collect(),
        years,
        ciks,
    })
}

/* ---------- Annonces de résultats ---------- */

/// Sociétés suivies par le calendrier.
const FOLLOWED: usize = 200;
/// Trois ans d'annonces : de quoi reconnaître l'habitude d'une société.
const PAST: i32 = 1100;

pub fn release_calls(_: &[Vec<u8>], _: i32) -> Result<Vec<Call>, Error> {
    let page = |cik| format!("{DATA}/submissions/CIK{cik:010}.json").into();
    Ok(listed().take(FOLLOWED).map(page).collect())
}
/// Un trimestre clos, et l'instant où ses résultats ont été annoncés, en millisecondes.
type Told = (i32, f64);
/// Annonce d'un trimestre : le premier rapport 8-K, rubrique 2.02, des quatre-vingts jours suivants.
/// Dans les huit premiers jours, c'est plutôt un chiffre provisoire, comme les livraisons de Tesla :
/// l'annonce qui suit compte.
fn told(end: i32, sent: &[f64]) -> Option<Told> {
    let day = |ms: f64| (ms / 86_400_000.0).floor() as i32;
    let near: Vec<f64> = sent
        .iter()
        .copied()
        .filter(|ms| (end + 1..end + 80).contains(&day(*ms)))
        .collect();
    let is_early = |ms: f64| day(ms) <= end + 8;
    let first = near.iter().copied().find(|ms| !is_early(*ms));
    first.or_else(|| near.first().copied()).map(|ms| (end, ms))
}
/// Ne garde que les trimestres clos et le moment de leur annonce, du plus ancien au plus récent.
pub fn shorten_releases(_: &Call, body: &[u8], now: i32) -> Result<Vec<u8>, Error> {
    let company = read_profile(body)?;
    let since = now - PAST;
    let mut sent: Vec<f64> = company
        .filings
        .iter()
        .filter(|f| f.0 == "8-K" && f.3.contains("2.02"))
        .map(|f| f.1)
        .collect();
    sent.sort_unstable_by(f64::total_cmp);
    let is_report = |form: &str| form == "10-Q" || form == "10-K";
    let mut ends: Vec<i32> = company
        .filings
        .iter()
        .filter(|f| is_report(&f.0))
        .filter_map(|f| f.2.filter(|end| *end >= since))
        .collect();
    ends.sort_unstable();
    ends.dedup();
    // Le rapport suit parfois l'annonce de plusieurs jours : le trimestre suivant est déduit.
    if let Some(last) = ends.last().copied() {
        ends.push(last + 91);
    }
    let all: Vec<Told> = ends.iter().filter_map(|end| told(*end, &sent)).collect();
    Ok(serde_json::to_vec(&(company.cik, all))?)
}
/// Numéro de la société, et ses annonces.
pub type Release = (u32, Vec<Told>);
pub fn releases(bodies: &[Vec<u8>]) -> Result<Vec<Release>, Error> {
    let pages = bodies.iter().filter(|b| !b.is_empty());
    let all: Result<Vec<Release>, _> = pages.map(|b| serde_json::from_slice(b)).collect();
    let mut all = all?;
    // Une société étrangère n'emploie pas ce formulaire.
    all.retain(|r| !r.1.is_empty());
    Ok(all)
}

#[cfg(test)]
mod tests;
