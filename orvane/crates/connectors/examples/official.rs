//! Lit chaque source officielle une fois, puis compare celles qui publient la même chose.
//!
//! `cargo run --release -p orvane-connectors --example official`

use std::collections::BTreeMap;
use std::time::Instant;

use orvane_connectors::official::{Official, Page, Query, Topic};
use serde::Deserialize;
use serde_json::Value;

type Failure = Box<dyn std::error::Error>;

#[derive(Deserialize)]
struct Series {
    key: String,
    days: Vec<i32>,
    values: Vec<f64>,
}

fn series(page: &Page) -> Result<BTreeMap<String, Series>, Failure> {
    #[derive(Deserialize)]
    struct Data {
        series: Vec<Series>,
    }
    let data = page.data.as_ref().ok_or("aucune donnée")?;
    let data: Data = serde_json::from_str(data.get())?;
    Ok(data
        .series
        .into_iter()
        .map(|s| (s.key.clone(), s))
        .collect())
}
/// Date ISO d'un nombre de jours depuis 1970.
fn date(day: i32) -> String {
    let days = i64::from(day) + 719_468;
    let era = days.div_euclid(146_097);
    let of_era = days.rem_euclid(146_097);
    let year = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year + year / 4 - year / 100);
    let shifted = (5 * of_year + 2) / 153;
    let month = if shifted < 10 {
        shifted + 3
    } else {
        shifted - 9
    };
    let year = year + era * 400 + i64::from(month <= 2);
    format!(
        "{year}-{month:02}-{:02}",
        of_year - (153 * shifted + 2) / 5 + 1
    )
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Failure> {
    let year = 1970
        + i32::try_from(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)?
                .as_secs()
                / 31_556_952,
        )?;
    let world = |i: &str| Query::World {
        indicator: i.into(),
    };
    let queries = [
        ("rendements", Query::Yields),
        ("courbe", Query::Curve { year, real: false }),
        ("courbe réelle", Query::Curve { year, real: true }),
        ("devises", Query::Currencies),
        ("monnaie", Query::Money),
        ("bilan", Query::Balance),
        ("jour le jour", Query::Overnight),
        ("directeurs", Query::Policy),
        ("prix", Query::Prices),
        ("effectifs", Query::Effective),
        ("logement", Query::Housing),
        ("crédit", Query::Credit),
        ("bilans", Query::Assets),
        ("chômage", world("SL.UEM.TOTL.ZS")),
        ("positions", Query::Positions),
        ("dette", Query::Debt),
        ("adjudications", Query::Auctions),
        ("agenda", Query::Agenda),
        ("discours", Query::News),
        ("emploi", Query::Labor),
        (
            "questions",
            Query::Questions {
                topic: Topic::Rates,
            },
        ),
    ];
    let root = std::env::temp_dir().join(format!("orvane-exemple-{}", std::process::id()));
    let official = Official::new(root.clone());
    let mut asked = tokio::task::JoinSet::new();
    let start = Instant::now();
    for (i, (_, query)) in queries.iter().enumerate() {
        let (official, query) = (official.clone(), query.clone());
        asked.spawn(async move { (i, official.ask(query, 0.0).await, start.elapsed()) });
    }
    let mut pages: Vec<Option<Page>> = vec![None; queries.len()];
    while let Some(done) = asked.join_next().await {
        let (i, page, elapsed) = done?;
        let name = queries[i].0;
        let size = page.data.as_ref().map_or(0, |d| d.get().len());
        let seconds = elapsed.as_secs_f64();
        print!(
            "{name:<14} {seconds:5.1} s  {:7.1} Ko  ",
            size as f64 / 1000.0
        );
        if let Some(e) = &page.error {
            println!("ERREUR {e}");
        } else if let Ok(all) = series(&page) {
            let last = all.values().filter_map(|s| s.days.last()).max();
            let first = all.values().filter_map(|s| s.days.first()).min();
            let points: usize = all.values().map(|s| s.values.len()).sum();
            let (a, b) = (first.map_or(0, |d| *d), last.map_or(0, |d| *d));
            println!(
                "{} séries, {points} points, {} → {}",
                all.len(),
                date(a),
                date(b)
            );
        } else {
            let data: Value = serde_json::from_str(page.data.as_ref().ok_or("vide")?.get())?;
            let (kind, list) = data
                .as_object()
                .and_then(|o| o.iter().next())
                .ok_or("vide")?;
            println!("{kind} : {}", list.as_array().map_or(0, Vec::len));
        }
        pages[i] = Some(page);
    }
    println!("tout lu en {:.1} s", start.elapsed().as_secs_f64());
    let page = |name: &str| {
        let at = queries.iter().position(|q| q.0 == name).ok_or("inconnue")?;
        series(pages[at].as_ref().ok_or("absente")?)
    };

    // La Fed et le Trésor publient la même courbe.
    let (fed, treasury) = (page("rendements")?, page("courbe")?);
    let (mut same, mut different) = (0, 0);
    for (key, t) in &treasury {
        let Some(f) = fed.get(key) else { continue };
        for (day, v) in t.days.iter().zip(&t.values) {
            if let Ok(at) = f.days.binary_search(day) {
                if (f.values[at] - v).abs() < 1e-9 {
                    same += 1;
                } else {
                    different += 1;
                    println!("  {key} {} : Trésor {v}, Fed {}", date(*day), f.values[at]);
                }
            }
        }
    }
    println!("Trésor et Fed : {same} rendements identiques, {different} différents");

    // La BRI retient le milieu de la fourchette que publie la Fed de New York.
    let (policy, daily) = (page("directeurs")?, page("jour le jour")?);
    let us = policy.get("US").ok_or("États-Unis absents")?;
    let (low, high) = (&daily["target.low"], &daily["target.high"]);
    for (day, v) in us.days.iter().zip(&us.values).rev().take(6) {
        let at = low.days.partition_point(|d| d <= day).saturating_sub(1);
        let middle = f64::midpoint(low.values[at], high.values[at]);
        println!("  {} : BRI {v}, New York {middle}", date(*day));
    }
    std::fs::remove_dir_all(root)?;
    Ok(())
}
