//! Chiffres inventés, sous la forme exacte de chaque source.

use std::io::Write;

use calamine::{Cell, ExcelDateTime, ExcelDateTimeType};
use zip::write::SimpleFileOptions;

use super::*;

fn find<'a>(all: &'a [Series], key: &str) -> &'a Series {
    all.iter()
        .find(|s| s.key == key)
        .unwrap_or_else(|| panic!("{key} absent"))
}

#[test]
fn oil_joins_five_years_and_the_last_report() {
    let history = "Release_Date,Date,Region,Sourcekey,Value,Suppression_Flag\n\
        2026-12-23,2026-12-18,U.S.,WCESTUS1,423309.0,\n2026-12-23,2026-12-11,U.S.,WCESTUS1,422483.0,\n\
        2026-12-23,2026-12-18,PADD 3,WCESTP31,243247.0,\n";
    let latest = "Release_Date,Date,Description,Sourcekey,Frequency,Value,Units,Suppression_Flag\n\
        2026-12-23,2026-12-18,\"Stocks, brut\",WCESTUS1,Weekly,423309.0,thousand barrels,\n\
        2026-12-23,2026-12-18,\"Stocks, brut\",WCESTUS1,4-Week,423135.0,thousand barrels,\n\
        2026-12-23,2026-12-18,\"Stocks, brut\",WCESTUS1,Change from Prior Week,826.0,thousand barrels,\n\
        2026-12-23,2026-12-18,Inconnu,AUTRE,Weekly,1.0,thousand barrels,\n\
        2026-12-23,2026-12-18,Production,WCRFPUS2,Weekly,,thousand barrels per day,W\n";
    let read = oil(history.as_bytes(), latest.as_bytes()).unwrap();
    let keys: Vec<&str> = read.iter().map(|s| s.key.as_str()).collect();
    // Un chiffre retiré par la source n'a pas de ligne.
    assert_eq!(
        keys,
        [
            "A|WCESTUS1",
            "C|WCESTUS1",
            "H|PADD 3",
            "H|U.S.",
            "W|WCESTUS1"
        ]
    );
    let crude = find(&read, "H|U.S.");
    assert_eq!(crude.days, [day(2026, 12, 11), day(2026, 12, 18)]);
    assert_eq!(
        (crude.values[1], find(&read, "C|WCESTUS1").values[0]),
        (423_309.0, 826.0)
    );
    assert!(oil(history.as_bytes(), b"Date,Sourcekey,Value\n").is_err());
}

#[test]
fn gas_reads_the_sheet_by_its_titles() {
    let text = |r, c, t: &str| Cell::new((r, c), Data::String(t.into()));
    let mut cells = vec![
        text(0, 0, "NOTE"),
        text(2, 0, "Week ending"),
        text(2, 1, "Source"),
    ];
    // Un ordre qui n'est pas celui d'aujourd'hui.
    let titles = [
        "Salt",
        "NonSalt",
        "East Region",
        "Midwest Region",
        "Mountain Region",
        "Pacific Region",
        "South Central Region",
        "Total Lower 48",
    ];
    for (c, t) in titles.iter().enumerate() {
        cells.push(text(2, c as u32 + 2, t));
    }
    for (row, serial) in [(3, 46_367.0), (4, 46_374.0)] {
        let date = ExcelDateTime::new(serial, ExcelDateTimeType::DateTime, false);
        cells.push(Cell::new((row, 0), Data::DateTime(date)));
        for c in 0..8 {
            cells.push(Cell::new(
                (row, c + 2),
                Data::Float(f64::from(row * 100 + c)),
            ));
        }
    }
    let read = regions(&Range::from_sparse(cells).unwrap()).unwrap();
    assert_eq!(read.len(), 8);
    let total = find(&read, "total");
    assert_eq!(total.days, [day(2026, 12, 11), day(2026, 12, 18)]);
    assert_eq!(total.values, [307.0, 407.0]);
    assert_eq!(find(&read, "salt").values, [300.0, 400.0]);
    assert!(gas(b"pas un classeur").is_err());
}

#[test]
fn electricity_days_follow_brussels() {
    // 25 octobre 2026 : retour à l'heure d'hiver, un jour de 25 heures.
    let start = i64::from(day(2026, 10, 24)) * DAY_S - 2 * HOUR_S;
    let hours: Vec<i64> = (0..24 + 25 + 24).map(|h| start + h * HOUR_S).collect();
    let mut prices: Vec<Option<f64>> = hours.iter().map(|_| Some(50.0)).collect();
    prices[24..49].fill(Some(80.0));
    prices[30] = Some(-10.0);
    prices[31] = None;
    let body = serde_json::json!({ "unix_seconds": hours, "price": prices }).to_string();
    let read = super::prices(body.as_bytes()).unwrap();
    assert_eq!(read.days, [24, 25, 26].map(|d| day(2026, 10, d)));
    assert_eq!((read.means[0], read.means[2]), (50.0, 50.0));
    assert_eq!((read.lows[1], read.highs[1]), (-10.0, 80.0));
    assert_eq!(
        (read.hours.len(), read.hours[0]),
        (72, start as f64 * 1000.0)
    );
    assert!(super::prices(br#"{"unix_seconds":[],"price":[]}"#).is_err());
    assert_eq!(
        brussels(i64::from(day(2026, 3, 29)) * DAY_S + HOUR_S - 1),
        HOUR_S
    );
    assert_eq!(
        brussels(i64::from(day(2026, 3, 29)) * DAY_S + HOUR_S),
        2 * HOUR_S
    );
}

#[test]
fn generation_adds_sources_of_one_family() {
    let body = br#"{"unix_seconds":[3600,4500,7200],"production_types":[
        {"name":"Wind onshore","data":[1000,3000,2000]},{"name":"Wind offshore","data":[500,500,null]},
        {"name":"Nuclear","data":[40000,40000,41000]},{"name":"Load","data":[50000,54000,null]},
        {"name":"Cross border electricity trading","data":[-1,-1,-1]}]}"#;
    let read = generation(body).unwrap();
    assert_eq!(read.hours, [3_600_000.0, 7_200_000.0]);
    let wind = read.sources.iter().find(|s| s.0 == "wind").unwrap();
    assert_eq!(wind.1, [Some(2.5), Some(2.0)]);
    assert_eq!(
        (read.sources.len(), &read.load[..]),
        (2, &[Some(52.0), None][..])
    );
}

#[test]
fn crops_sum_the_world_and_rank_growers() {
    let head = "Commodity_Code,Commodity_Description,Country_Code,Country_Name,Market_Year,\
        Calendar_Year,Month,Attribute_ID,Attribute_Description,Unit_ID,Unit_Description,Value\n";
    let file = |crops: &[&str], used: &str| {
        let mut text = head.to_owned();
        for crop in crops {
            for year in 1999..=2006 {
                for (code, name, made) in [("US", "United States", 300), ("BR", "Brazil", 100)] {
                    for (what, v) in [
                        ("Production", made),
                        (used, made / 2),
                        ("Ending Stocks", 30),
                        ("Exports", 20),
                    ] {
                        let v = if year == 2005 && what == "Production" {
                            v * 2
                        } else {
                            v
                        };
                        text += &format!(
                            "{crop},X,{code},{name},{year},2006,12,1,{what},8,(1000 MT),{v}000.0000\n"
                        );
                    }
                }
            }
        }
        let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
        out.start_file(
            "psd.csv",
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored),
        )
        .unwrap();
        out.write_all(text.as_bytes()).unwrap();
        out.finish().unwrap().into_inner()
    };
    let files = [
        file(
            &["0410000", "0440000", "0422110", "0430000"],
            "Domestic Consumption",
        ),
        file(&["2222000", "4243000"], "Domestic Consumption"),
        file(&["2631000"], "Domestic Use"),
        file(&["0612000"], "Human Dom. Consumption"),
        file(&["0711100"], "Domestic Consumption"),
    ];
    let read = crops(&files).unwrap();
    assert_eq!(read.len(), CROPS.len());
    let wheat = &read[0];
    assert_eq!(
        (wheat.key, wheat.years[0], wheat.years.len()),
        ("wheat", 2000, 7)
    );
    assert_eq!(
        (wheat.made[6], wheat.used[6], wheat.stocks[6]),
        (400.0, 200.0, 60.0)
    );
    let first = &wheat.leaders[0];
    assert_eq!(
        (first.code.as_str(), first.made, first.before),
        ("US", 300.0, 600.0)
    );
    // Le coton se compte en balles de 480 livres, le café en sacs de 60 kg.
    let of = |key: &str| read.iter().find(|c| c.key == key).unwrap().made[6];
    assert!((of("cotton") - 400.0 * 0.217_724).abs() < 1e-6 && (of("coffee") - 24.0).abs() < 1e-9);
    assert!(crops(&files[..3]).is_err());
}

#[test]
fn degree_days_know_their_region_and_weight() {
    let text = "              HEATING DEGREE DAY DATA WEEKLY FORECAST\n\
        \x20            LAST DATE OF FORECAST WEEK IS DEC 26, 2026\n\
        \x20     LAST DATE OF OBSERVED WEEKLY LAST YR IS DEC 26, 2025\n\
        \x20ALABAMA           114  -30   46     689  -177  -170   -20   -20\n\
        \x20W N CENTRAL       205  -93    1    1521  -656  -402   -30   -21\n\
        \x20UNITED STATES     141  -55   -1    1066  -332  -238   -24   -18\n\
        \x20             GAS HOME HEATING CUSTOMER WEIGHTED\n\
        \x20UNITED STATES     151  -62 -999    1154  -376  -260   -25   -18\n";
    let read = weather(&[text.into(), Vec::new(), Vec::new()], 0)
        .unwrap()
        .degrees;
    assert_eq!(read.len(), 4);
    let (region, gas) = (&read[1], &read[3]);
    assert_eq!(
        (region.area.as_str(), region.weight),
        ("W N CENTRAL", "people")
    );
    assert_eq!(
        (region.ends, region.season[1]),
        (day(2026, 12, 26), Some(-656.0))
    );
    assert_eq!(
        (gas.weight, gas.week),
        ("gas", [Some(151.0), Some(-62.0), None])
    );
    assert!(weather(&[b"panne".to_vec(), Vec::new(), Vec::new()], 0).is_err());
}
#[test]
fn forecasts_need_every_place() {
    let one = serde_json::json!({ "daily": {
        "time": ["2026-12-22", "2026-12-24"], "temperature_2m_mean": [3.5, null],
        "precipitation_sum": [0.0, 1.2] } });
    let body = |n: usize| serde_json::to_vec(&vec![one.clone(); n]).unwrap();
    let read = |n, today| weather(&[Vec::new(), Vec::new(), body(n)], today);
    let places = read(PLACES.len(), day(2026, 12, 23)).unwrap().places;
    assert_eq!((places[0].place, places[0].warmth[1]), ("newyork", None));
    assert!(read(3, 0).is_err());
    // Une prévision déjà passée n'en est plus une.
    assert!(read(PLACES.len(), day(2026, 12, 25)).is_err());
}
