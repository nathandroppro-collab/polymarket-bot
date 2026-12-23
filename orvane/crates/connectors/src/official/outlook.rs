//! Prévisions des banques centrales et des prévisionnistes qu'elles interrogent.
//!
//! | Organisme | Documentation |
//! |---|---|
//! | Fed, projections des membres du comité | <https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm> |
//! | BCE, projections de ses services (MPD) | <https://data.ecb.europa.eu/data/datasets/MPD> |
//! | BCE, enquête auprès des prévisionnistes (SPF) | <https://data.ecb.europa.eu/data/datasets/SPF> |

use serde::{Deserialize, Serialize};

use super::read::{self, Series, civil, day, number, plain};
use super::{Call, Error, FED};

const ECB: &str = "https://data-api.ecb.europa.eu/service/data";

/* ---------- Fed ---------- */

/// Projections publiées après une réunion. « longer » : à plus long terme.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Round {
    pub day: i32,
    pub horizons: Vec<String>,
    pub lines: Vec<Projected>,
    /// Taux directeur jugé approprié, et nombre de membres par horizon.
    pub dots: Vec<(f64, Vec<u32>)>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Projected {
    pub key: String,
    pub median: Vec<Option<f64>>,
    /// Sans les trois plus hautes ni les trois plus basses, puis toutes : bas et haut.
    pub central: Vec<Option<(f64, f64)>>,
    pub range: Vec<Option<(f64, f64)>>,
}
const LINES: [(&str, &str); 5] = [
    ("Change in real GDP", "growth"),
    ("Unemployment rate", "jobless"),
    ("PCE inflation", "inflation"),
    ("Core PCE inflation", "core"),
    ("Federal funds rate", "rate"),
];
/// Une page par réunion, liée depuis le calendrier du comité. Elle ne change plus.
pub fn round_calls(calendar: &[Vec<u8>], _: i32) -> Result<Vec<Call>, Error> {
    let page = calendar
        .first()
        .map(|b| String::from_utf8_lossy(b))
        .unwrap_or_default();
    let mut names: Vec<&str> = page
        .split("/monetarypolicy/fomcprojtabl")
        .skip(1)
        .filter_map(|rest| rest.split_once(".htm").map(|(name, _)| name))
        .filter(|name| name.len() <= 9 && name.bytes().all(|b| b.is_ascii_alphanumeric()))
        .collect();
    names.sort_by_key(|n| n.get(n.len().saturating_sub(8)..));
    names.dedup();
    if names.is_empty() {
        return Err(Error::Unreadable("projections de la Fed"));
    }
    let call = |name: &str| Call {
        key: name[name.len().saturating_sub(8)..].to_owned(),
        keep: format!("fed-{name}"),
        ..format!("{FED}/monetarypolicy/fomcprojtabl{name}.htm").into()
    };
    Ok(names.into_iter().map(call).collect())
}
/// La page pèse deux cents fois ce qu'on en garde.
pub fn shorten_round(call: &Call, body: &[u8], _: i32) -> Result<Vec<u8>, Error> {
    let on = |from, to| call.key.get(from..to).and_then(|t| t.parse().ok());
    let date = on(0, 4).zip(on(4, 6)).zip(on(6, 8));
    let round = date.and_then(|((y, m), d): ((i32, i32), i32)| {
        round(day(y, m as u32, d as u32), &String::from_utf8_lossy(body))
    });
    let round = round.ok_or(Error::Unreadable("projections de la Fed"))?;
    Ok(serde_json::to_vec(&round)?)
}
/// Réunions, de la plus ancienne à la plus récente.
pub fn rounds(bodies: &[Vec<u8>]) -> Result<Vec<Round>, Error> {
    let read = bodies.iter().skip(1).filter(|b| !b.is_empty());
    let rounds: Vec<Round> = read
        .map(|b| serde_json::from_slice(b))
        .collect::<Result<_, _>>()?;
    if rounds.is_empty() {
        return Err(Error::Unreadable("projections de la Fed"));
    }
    Ok(rounds)
}
fn round(day: i32, page: &str) -> Option<Round> {
    let tables = tables(page);
    let first = |t: &&Vec<Vec<String>>, name: &str| {
        t.first()
            .and_then(|r| r.first())
            .is_some_and(|c| c.starts_with(name))
    };
    let main = tables
        .iter()
        .find(|t| first(t, "Variable") && t.first().is_some_and(|r| r.len() == 4))?;
    let count = main.get(1)?.len() / 3;
    let horizon = |c: &String| match c.as_str() {
        c if c.starts_with("Longer") => "longer".to_owned(),
        c => c.to_owned(),
    };
    let horizons: Vec<String> = main[1].iter().take(count).map(horizon).collect();
    let mut lines = Vec::new();
    for row in &main[2..] {
        let Some(name) = row.first() else { continue };
        // Un appel de note suit parfois le nom.
        let name = name
            .trim_end_matches(|c: char| c.is_ascii_digit())
            .trim_end();
        let Some((_, key)) = LINES.iter().find(|(n, _)| *n == name) else {
            continue;
        };
        let part = |k: usize| (0..count).map(move |i| row.get(1 + k * count + i));
        let both = |c: Option<&String>| {
            let c = c?.as_str();
            // Jusqu'en 2021, un trait d'union sépare les bornes ; en tête, c'est un signe moins.
            let mut dashes = c.char_indices().skip(1).filter(|(_, x)| "–-".contains(*x));
            let (a, b) = match dashes.next() {
                Some((i, x)) => (&c[..i], &c[i + x.len_utf8()..]),
                None => (c, c),
            };
            number(a).zip(number(b))
        };
        lines.push(Projected {
            key: (*key).into(),
            median: part(0).map(|c| c.and_then(|c| number(c))).collect(),
            central: part(1).map(both).collect(),
            range: part(2).map(both).collect(),
        });
    }
    if count == 0 || lines.len() != LINES.len() {
        return None;
    }
    let grid = tables
        .iter()
        .find(|t| first(t, "Midpoint of target range"))?;
    // Les colonnes du graphique sont celles du tableau.
    let same = grid[0]
        .iter()
        .skip(1)
        .map(horizon)
        .eq(horizons.iter().cloned());
    let dots = grid[1..].iter().filter(|_| same).filter_map(|r| {
        let counts = (1..=count).map(|i| r.get(i).and_then(|c| c.parse().ok()).unwrap_or(0));
        let counts: Vec<u32> = counts.collect();
        let rate = number(r.first()?)?;
        counts.iter().any(|n| *n > 0).then_some((rate, counts))
    });
    Some(Round {
        day,
        dots: dots.collect(),
        horizons,
        lines,
    })
}
/// Tableaux d'une page, en lignes de cellules sans balises.
fn tables(page: &str) -> Vec<Vec<Vec<String>>> {
    let cells = |row: &str| {
        let mut out = Vec::new();
        let mut rest = row;
        while let Some(at) = rest.find("<t") {
            rest = &rest[at + 2..];
            // « <th » ou « <td », mais ni « <thead » ni « <tbody ».
            if !rest.starts_with(['h', 'd']) || !rest[1..].starts_with([' ', '>', '\n', '\t']) {
                continue;
            }
            let Some((_, inside)) = rest.split_once('>') else {
                break;
            };
            let end = inside.find("</t").unwrap_or(inside.len());
            out.push(plain(&inside[..end]));
            rest = &inside[end..];
        }
        out
    };
    let table = |t: &str| {
        let t = t.split("</table>").next().unwrap_or(t);
        t.split("<tr").skip(1).map(cells).collect()
    };
    page.split("<table").skip(1).map(table).collect()
}

/* ---------- Banque centrale européenne ---------- */

/// Projections retenues : prix, activité, emploi, hypothèses de marché et finances publiques.
const ITEMS: &str = "HIC+HEF+HEG+HIF+HSE+YER+PCR+GCR+ITR+XTR+MTR+URX+LNN+CEX+ULA+STN+LTN+EERB\
    +GAS+ELEC+ETS+SED+MAL";
pub fn projection_calls() -> Vec<Call> {
    let tail = "format=csvdata&detail=dataonly";
    vec![
        format!("{ECB}/MPD/A.U2.{ITEMS}...?startPeriod=2021&{tail}").into(),
        format!("{ECB}/SPF/Q.U2.HICP+CORE+RGDP+UNEM.POINT..Q.AVG?startPeriod=2015&{tail}").into(),
    ]
}
/// « P|A26|HIC » : inflation par année civile, selon l'exercice de décembre 2026 (W mars, G juin,
/// S septembre, A décembre). « S|HICP|2027 » : inflation attendue pour 2027, enquête après
/// enquête ; « LT » : à long terme.
pub fn projections(bodies: &[Vec<u8>]) -> Result<Vec<Series>, Error> {
    let [staff, survey] = bodies else {
        return Err(Error::Unreadable("projections de la BCE"));
    };
    let mut out = Vec::new();
    let named = |kind: char| {
        move |s: Series| Series {
            key: format!("{kind}|{}", s.key),
            ..s
        }
    };
    if !staff.is_empty() {
        let read = read::sdmx(staff, &["PD_SEAS_EX", "PD_ITEM"])?;
        out.extend(read.into_iter().map(named('P')));
    }
    if !survey.is_empty() {
        let read = read::sdmx(survey, &["FCT_TOPIC", "FCT_HORIZON"])?;
        // Les horizons glissants sont datés du trimestre visé, et non de l'enquête.
        let kept = |s: &Series| {
            let horizon = s.key.split_once('|').map_or("", |k| k.1);
            horizon == "LT" || (horizon.len() == 4 && horizon.bytes().all(|b| b.is_ascii_digit()))
        };
        out.extend(read.into_iter().filter(kept).map(|mut s| {
            // Une enquête paraît vers la fin du premier mois de son trimestre.
            for d in &mut s.days {
                let (y, m, _) = civil(*d);
                *d = day(y, m - 1, 1) - 1;
            }
            named('S')(s)
        }));
    }
    if out.is_empty() {
        return Err(Error::Unreadable("projections de la BCE"));
    }
    Ok(out)
}

#[cfg(test)]
mod tests;
