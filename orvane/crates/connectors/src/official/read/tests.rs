//! Extraits de réponses réelles du 22 décembre 2026, coupés mais non modifiés.

use super::*;

macro_rules! sample {
    ($name:literal) => {
        include_bytes!(concat!("../samples/", $name)).as_slice()
    };
}
fn series<'a>(all: &'a [Series], key: &str) -> &'a Series {
    let found = all.iter().find(|s| s.key == key);
    found.unwrap_or_else(|| panic!("{key} absente"))
}
fn last(all: &[Series], key: &str) -> (i32, f64) {
    series(all, key).points().last().unwrap()
}

#[test]
fn days_since_1970() {
    assert_eq!(day(1970, 1, 1), 0);
    assert_eq!(day(2000, 2, 29), 11_016);
    assert_eq!(day(1962, 1, 2), -2921);
    for d in (-40_000..40_000).step_by(37) {
        let (y, m, date) = civil(d);
        assert_eq!(day(y, m, date), d);
    }
}
#[test]
fn a_period_ends_on_its_last_day() {
    assert_eq!(period("2026-12-14"), Some(day(2026, 12, 14)));
    assert_eq!(period("2026-12-14T00:00:00.000"), Some(day(2026, 12, 14)));
    assert_eq!(period("2024-02"), Some(day(2024, 2, 29)));
    assert_eq!(period("2026-Q2"), Some(day(2026, 6, 30)));
    assert_eq!(period("2025"), Some(day(2025, 12, 31)));
    for wrong in ["", "null", "2026-13", "2026-Q5", "2026-12-41", "Unit:"] {
        assert_eq!(period(wrong), None, "{wrong}");
    }
}

#[test]
fn federal_reserve_packages() {
    let yields = package(
        sample!("h15.csv"),
        &[
            ("RIFLGFCY10_N.B", "10Y", Turn::Keep),
            ("RIFLGFCM01_N.B", "1M", Turn::Keep),
        ],
    )
    .unwrap();
    assert_eq!(series(&yields, "10Y").values, [4.06, 4.98]);
    assert_eq!(series(&yields, "10Y").days[0], day(1962, 1, 2));
    // Pas encore d'échéance d'un mois en 1962 : une absence, pas un zéro.
    assert_eq!(series(&yields, "1M").days, [day(2026, 12, 18)]);
}
#[test]
fn currencies_are_all_in_dollars_per_unit() {
    let codes = [
        ("RXI$US_N.B.EU", "EUR", Turn::Keep),
        ("RXI_N.B.JA", "JPY", Turn::Invert),
    ];
    let rates = package(sample!("h10.csv"), &codes).unwrap();
    // Jour férié américain : la Fed écrit « ND ».
    assert_eq!(series(&rates, "EUR").days, [day(2026, 12, 18)]);
    assert_eq!(last(&rates, "EUR").1, 1.0693);
    assert!((last(&rates, "JPY").1 - 1.0 / 161.67).abs() < 1e-12);
}
#[test]
fn another_file_is_an_error() {
    let codes = [("RIFLGFCY10_N.B", "10Y", Turn::Keep)];
    for body in [&b"<html>Service unavailable</html>"[..], b""] {
        assert!(matches!(package(body, &codes), Err(Error::Unreadable(_))));
    }
}

#[test]
fn bis_series() {
    let rates = sdmx(sample!("effective.csv"), &["EER_TYPE", "REF_AREA"]).unwrap();
    // La BRI écrit « NaN » les jours sans cotation.
    assert!(series(&rates, "N|BE").values.iter().all(|v| v.is_finite()));
    assert_eq!(last(&rates, "N|JP").0, day(2026, 12, 15));
    let homes = sdmx(
        sample!("housing.csv"),
        &["VALUE", "UNIT_MEASURE", "REF_AREA"],
    )
    .unwrap();
    assert_eq!(homes.len(), 4);
    assert_eq!(last(&homes, "R|771|FR").0, day(2026, 6, 30));
    assert!(sdmx(b"a,b\n1,2\n", &["REF_AREA"]).is_err());
}
#[test]
fn policy_rates_keep_the_exact_day_of_each_change() {
    let rates = policy(sample!("policy-months.csv"), sample!("policy-days.csv")).unwrap();
    let us = series(&rates, "US");
    let steps: Vec<_> = us.points().map(|(d, v)| (civil(d), v)).collect();
    // Deux hausses datées au jour près, puis le dernier jour connu.
    let n = steps.len();
    assert!(us.values.windows(2).filter(|w| w[0] == w[1]).count() <= 1);
    assert_eq!(steps[n - 1].1, 4.125);
    assert!(us.days.is_sorted());
    let last_change = steps.iter().rev().find(|s| s.1 != 4.125).unwrap();
    assert_eq!(last_change.1, 3.875);
}

#[test]
fn treasury_curves() {
    let nominal = curve(sample!("curve.xml")).unwrap();
    assert_eq!(nominal.len(), 14);
    assert_eq!(series(&nominal, "10Y").days[0], day(2026, 1, 2));
    assert_eq!(series(&nominal, "10Y").values[0], 4.19);
    assert_eq!(series(&nominal, "1.5M").values[0], 3.71);
    assert_eq!(last(&nominal, "30Y").0, day(2026, 12, 21));
    let real = curve(sample!("real.xml")).unwrap();
    assert_eq!(real.len(), 5);
    assert!(series(&real, "10Y").values.iter().all(|v| *v < 4.0));
}

#[test]
fn overnight_rates_and_reverse_repos() {
    let all = overnight(sample!("rates.json"), sample!("reverse.json")).unwrap();
    assert_eq!(last(&all, "EFFR"), (day(2026, 12, 21), 4.14));
    assert_eq!(last(&all, "target.low").1, 4.0);
    assert_eq!(last(&all, "target.high").1, 4.25);
    assert_eq!(last(&all, "SOFR").1, 4.17);
    assert_eq!(last(&all, "SOFRAI.30").1, 4.03936);
    // Du plus ancien au plus récent, alors que la source fait l'inverse.
    assert_eq!(series(&all, "EFFR").days[0], day(2016, 1, 4));
    let placed = series(&all, "RRP");
    assert_eq!(
        placed.days,
        [day(2026, 5, 13), day(2026, 12, 18), day(2026, 12, 21)]
    );
    assert_eq!(placed.values[0], 3_719_000_000.0);
}

#[test]
fn world_bank_indicator() {
    let all = world(sample!("world.json")).unwrap();
    assert_eq!(last(&all, "FR").0, day(2025, 12, 31));
    // « XM » : la zone euro, comme à la BRI, et non les pays à faible revenu (4,89 %).
    assert!((last(&all, "XM").1 - 6.2839).abs() < 1e-4);
    assert!(!all.iter().any(|s| s.key == "XC"));
    assert!(world(br#"[{"message":[{"id":"120"}]}]"#).is_err());
}

#[test]
fn trader_positions() {
    let bodies = [
        sample!("positions-all.json").to_vec(),
        sample!("positions-finance.json").to_vec(),
        sample!("positions-goods.json").to_vec(),
    ];
    let all = positions(&bodies).unwrap();
    assert_eq!(last(&all, "001626|open"), (day(2026, 12, 16), 69_000.0));
    assert_eq!(last(&all, "001626|large.short").1, 25_812.0);
    assert_eq!(last(&all, "020601|fund.short").1, 335_894.0);
    assert_eq!(last(&all, "088691|fund.long").1, 132_431.0);
    assert_eq!(last(&all, "088691|swap.short").1, 212_261.0);
}

#[test]
fn public_debt() {
    let all = debt(sample!("debt.json"), sample!("average.json")).unwrap();
    assert_eq!(series(&all, "total").values.len(), 2);
    // « null » en toutes lettres : la dette détenue par le public n'est pas connue en 2000.
    assert_eq!(series(&all, "public").days, [day(2026, 12, 18)]);
    assert_eq!(last(&all, "Treasury Bills"), (day(2026, 11, 30), 4.101));
}
#[test]
fn auctions_past_and_announced() {
    let bodies = [
        sample!("auctions.json").to_vec(),
        sample!("upcoming.json").to_vec(),
    ];
    let all = auctions(&bodies).unwrap();
    assert_eq!(all.len(), 4, "la même adjudication dans les deux listes");
    assert!(all.is_sorted_by_key(|a| std::cmp::Reverse(a.day)));
    let ten = all.iter().find(|a| a.term == "9-Year 10-Month").unwrap();
    assert_eq!((ten.rate, ten.cover), (Some(5.3), Some(2.77)));
    let shares = ten.indirect.unwrap() + ten.direct.unwrap() + ten.dealers.unwrap();
    assert!((shares - 1.0).abs() < 1e-3, "{shares}");
    let next = &all[0];
    assert_eq!((next.rate, next.indirect), (None, None));
    let bill = all.iter().find(|a| a.kind == "Bill").unwrap();
    assert!(bill.rate.is_some_and(|r| r > 3.0));
}

#[test]
fn prediction_markets() {
    let all = questions(sample!("questions.json")).unwrap();
    let january = &all[0];
    assert_eq!(january.title, "Fed Decision in January?");
    assert_eq!(january.answers.len(), 5);
    let hold = &january.answers[2];
    assert_eq!((hold.label.as_str(), hold.price), ("No change", 0.145));
    assert_eq!((hold.day, hold.week), (None, Some(-0.05)));
    let total: f64 = january.answers.iter().map(|a| a.price).sum();
    assert!((total - 1.0).abs() < 0.03, "{total}");
    assert!(questions(b"{}").is_err());
    // Acheteur à 0,30, vendeur à 0,89 : le dernier échange, à 0,31, dit plus que leur milieu.
    let wide = all[1].answers.iter().find(|a| a.label == "TeraWulf");
    let wide = wide.unwrap();
    assert_eq!(
        (wide.price, wide.bid, wide.ask),
        (0.31, Some(0.3), Some(0.89))
    );
    assert_eq!((wide.day, wide.week, wide.month), (None, None, None));
    // « Other » n'a ni offre ni échange : le 0,5 de la source n'est pas un prix.
    let names: Vec<_> = all[2].answers.iter().map(|a| a.label.as_str()).collect();
    assert_eq!(names, ["Apple", "NVIDIA"]);
}

#[test]
fn federal_reserve_agenda() {
    let page = sample!("fomc.html");
    let all = agenda(page, sample!("calendar.json"), day(2026, 12, 1)).unwrap();
    let dates: Vec<_> = all
        .meetings
        .iter()
        .map(|m| (civil(m.first), civil(m.last), m.projections))
        .collect();
    // Le vote par écrit d'août 2025 n'est pas une réunion.
    assert_eq!(
        dates,
        [
            ((2023, 1, 31), (2023, 2, 1), false),
            ((2026, 1, 27), (2026, 1, 28), false),
            ((2026, 12, 8), (2026, 12, 9), true),
            ((2027, 1, 26), (2027, 1, 27), false),
            ((2027, 3, 16), (2027, 3, 17), true),
        ]
    );
    let minutes = all.events.iter().find(|e| e.kind == "FOMC").unwrap();
    assert_eq!(
        (minutes.day, minutes.minute),
        (day(2026, 12, 30), Some(840))
    );
    assert_eq!(minutes.detail, "Meeting of December 8-9");
    let holiday = all.events.iter().find(|e| e.kind == "Other").unwrap();
    assert_eq!(holiday.title, "Holiday - New Year's Day");
    assert_eq!(holiday.minute, None);
    let balance = all.events.iter().filter(|e| e.title.starts_with("H.4.1"));
    assert_eq!(balance.count(), 4, "une ligne par jour annoncé");
    assert!(agenda(b"<html></html>", sample!("calendar.json"), 0).is_err());
}
#[test]
fn clock_times() {
    assert_eq!(minute("12:15 a.m."), Some(15));
    assert_eq!(minute("12:00 p.m."), Some(720));
    assert_eq!(minute("9:15 a.m."), Some(555));
    assert_eq!(minute(""), None);
}
#[test]
fn speeches() {
    let all = news(&[sample!("speeches.xml").to_vec()], &["speech"]).unwrap();
    assert_eq!(all.len(), 2);
    assert_eq!(all[0].date, "Fri, 18 Dec 2026 16:00:00 GMT");
    assert!(all[0].link.starts_with("https://www.federalreserve.gov/"));
    assert!(all[1].detail.contains("\"Balancing Innovation"));
}
#[test]
fn text_without_markup() {
    assert_eq!(plain("&lt;p&gt;A &amp;amp; B&lt;/p&gt;"), "A & B");
    assert_eq!(plain("R&D  &unknown; &#x2019;"), "R&D &unknown; ’");
    assert_eq!(
        plain("S&amp;P, Bras&amp;iacute;lia&nbsp;: 5&nbsp;%"),
        "S&P, Brasília : 5 %"
    );
}

#[test]
fn labor_statistics() {
    // Forme donnée par la documentation du BLS (version 1 de l'API publique).
    let body = br#"{"status":"REQUEST_SUCCEEDED","responseTime":87,"message":[],"Results":{
        "series":[{"seriesID":"LNS14000000","data":[
        {"year":"2026","period":"M11","periodName":"November","value":"4.4","footnotes":[{}]},
        {"year":"2026","period":"M10","periodName":"October","value":"-","footnotes":[{}]},
        {"year":"2025","period":"M13","periodName":"Annual","value":"4.2","footnotes":[{}]},
        {"year":"2025","period":"M12","periodName":"December","value":"4.1","footnotes":[{}]}]}]}}"#;
    let all = labor(body).unwrap();
    assert_eq!(series(&all, "LNS14000000").values, [4.1, 4.4]);
    assert_eq!(all[0].days[1], day(2026, 11, 30));
    assert!(matches!(
        labor(sample!("bls-quota.json")),
        Err(Error::Quota)
    ));
}

#[test]
fn daily_closes_leave_out_the_day_in_progress() {
    // Forme documentée par Binance : douze champs par bougie, prix en texte.
    let row = |day: i64, close: &str| {
        let ms = day * 86_400_000;
        format!(
            r#"[{ms},"1.0","2.0","0.5","{close}","10",{},"20",5,"4","8","0"]"#,
            ms + 86_399_999
        )
    };
    let page = |rows: &[String]| format!("[{}]", rows.join(",")).into_bytes();
    let pages = [
        page(&[row(17_395, "4285.08"), row(17_396, "4108.37")]),
        page(&[]),
        page(&[row(20_800, "45000.5"), row(20_801, "45100")]),
    ];
    let read = closes(&pages, 20_801).unwrap();
    assert_eq!(read.len(), 1);
    assert_eq!(read[0].key, "close");
    assert_eq!(read[0].days, [17_395, 17_396, 20_800]);
    assert_eq!(read[0].values, [4285.08, 4108.37, 45000.5]);
    assert!(
        closes(&[page(&[])], 20_801).is_err(),
        "paire sans historique"
    );
    assert!(
        closes(
            &[br#"{"code":-1121,"msg":"Invalid symbol."}"#.to_vec()],
            20_801
        )
        .is_err()
    );
    assert!(closes(&[b"[[1]]".to_vec()], 20_801).is_err());
}
