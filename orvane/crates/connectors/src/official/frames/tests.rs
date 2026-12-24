//! Montants inventés, sous la forme exacte des réponses de la SEC, pour de vrais numéros de la liste.

use serde_json::json;

use super::*;

const APPLE: u32 = 320_193;
const COCA: u32 = 21_344;
const SOON: i32 = 20_811; // 24 décembre 2026

/// Réponses, déjà réduites, à toutes les demandes ; `value` donne le montant de chaque société.
fn answered(value: impl Fn(&str, &str, u32) -> Option<f64>) -> Vec<Vec<u8>> {
    let short = |c: &Call| {
        let mut parts = c.url.rsplit('/');
        let period = parts.next().unwrap().trim_end_matches(".json");
        let tag = parts.nth(1).unwrap();
        let of =
            |cik| Some(json!({"cik": cik, "entityName": "x", "val": value(tag, period, cik)?}));
        let data: Vec<_> = [APPLE, COCA, 1].into_iter().filter_map(of).collect();
        let body = serde_json::to_vec(&json!({"taxonomy": "us-gaap", "data": data})).unwrap();
        shorten(c, &body, SOON).unwrap()
    };
    calls(&[], SOON).unwrap().iter().map(short).collect()
}

#[test]
fn the_list_starts_with_the_largest_companies() {
    assert!(LISTED.len() > 5000);
    assert!(listed().take(5).any(|c| c == APPLE));
}

#[test]
fn old_years_are_kept_and_empty_ones_are_not_asked() {
    let all = calls(&[], SOON).unwrap();
    let has = |part: &str| all.iter().any(|c| c.url.contains(part));
    assert!(has("/Revenues/USD/CY2026.json") && has("/Assets/USD/CY2026Q3I.json"));
    assert!(!has("CY2027") && !has("Q4.json") && !has("CY2020.json"));
    let kept: Vec<_> = all.iter().filter(|c| !c.keep.is_empty()).collect();
    assert!(
        kept.iter()
            .all(|c| !c.url.contains("CY2026") && !c.url.contains("CY2025"))
    );
    assert!(kept.iter().any(|c| c.keep == "sec-Revenues-CY2021.json"));
    // Au premier janvier, l'exercice 2027 n'a encore rien.
    assert_eq!(last_year(day(2027, 1, 1)), 2026);
    assert_eq!(
        quarters(day(2027, 1, 1), 2).collect::<Vec<_>>(),
        [8106, 8105]
    );
    let ends = [8106, 8107].map(quarter_end);
    assert_eq!(ends, [day(2026, 9, 30), day(2026, 12, 31)]);
}

#[test]
fn names_complete_each_other_and_gross_margin_is_deduced() {
    let c = companies(&answered(|tag, period, cik| {
        Some(match (tag, period, cik) {
            (_, _, 1) => 9e12, // absente de la liste
            ("Revenues", "CY2025", APPLE) => 200e6,
            ("RevenueFromContractWithCustomerExcludingAssessedTax", "CY2025", APPLE) => 150e6,
            ("RevenueFromContractWithCustomerExcludingAssessedTax", "CY2025", COCA) => 100e6,
            ("CostOfRevenue", "CY2025", COCA) => 40e6,
            ("GrossProfit", "CY2025", APPLE) => 90e6,
            ("Assets", "CY2026Q2I", _) => 1_234_567_890.0,
            ("RevenueFromContractWithCustomerExcludingAssessedTax", "CY2026Q2", COCA) => 30e6,
            ("RevenueFromContractWithCustomerExcludingAssessedTax", "CY2025Q2", COCA) => 24e6,
            _ => return None,
        })
    }))
    .unwrap();
    assert_eq!(c.years, [2021, 2022, 2023, 2024, 2025, 2026]);
    let place = |cik| c.ciks.iter().position(|x| *x == cik).unwrap();
    let (a, k) = (place(APPLE), place(COCA));
    assert_eq!(c.ciks.len(), 2);
    let of = |line: &str, who: usize| c.lines[line][4][who];
    assert_eq!(
        (of("revenue", a), of("revenue", k)),
        (Some(200.0), Some(100.0))
    );
    assert_eq!((of("gross", a), of("gross", k)), (Some(90.0), Some(60.0)));
    assert_eq!(c.assets, [Some(1235.0); 2]);
    assert_eq!(c.lately[k], Some((day(2026, 6, 30), 25.0)));
    assert_eq!(c.lately[a], None);
    // Un poste secondaire n'est lu que pour les deux derniers exercices.
    assert_eq!(c.lines["capex"][3], Vec::<Option<f64>>::new());
}

#[test]
fn a_net_income_in_the_wrong_unit_is_ignored() {
    let c = companies(&answered(|tag, period, cik| {
        Some(match (tag, period, cik) {
            ("Revenues", "CY2025", _) => 9e9,
            ("OperatingIncomeLoss", "CY2025", _) => 3.8e9,
            // Écrit en millions, sans autre source : rien ; écrit en milliers : l'autre nom.
            ("NetIncomeLoss", "CY2025", APPLE) => 3511.0,
            ("NetIncomeLoss", "CY2025", COCA) => 3_511_000.0,
            ("ProfitLoss", "CY2025", COCA) => 3_520_000_000.0,
            // Écrit mille fois trop grand.
            ("NetIncomeLoss", "CY2024", APPLE) => 3.5e12,
            ("Revenues", "CY2024", APPLE) => 8e9,
            ("OperatingIncomeLoss", "CY2024", APPLE) => 3e9,
            // Sans résultat opérationnel, l'autre nom tranche.
            ("Revenues", "CY2023", _) => 23e9,
            ("NetIncomeLoss", "CY2023", _) => 8.8e6,
            ("NetIncomeLossAvailableToCommonStockholdersBasic", "CY2023", _) => 8.4e9,
            _ => return None,
        })
    }))
    .unwrap();
    let place = |cik| c.ciks.iter().position(|x| *x == cik).unwrap();
    assert_eq!(c.lines["net"][4][place(APPLE)], None);
    assert_eq!(c.lines["net"][3][place(APPLE)], None);
    assert_eq!(c.lines["net"][2][place(APPLE)], Some(8400.0));
    assert_eq!(c.lines["net"][4][place(COCA)], Some(3520.0));
}

#[test]
fn a_quarter_taken_for_a_year_is_left_out() {
    let c = companies(&answered(|tag, period, cik| {
        Some(match (tag, period, cik) {
            ("Revenues", "CY2024", _) => 7e9,
            ("Revenues", "CY2025", _) => 1.8e9,
            ("Revenues", "CY2025Q3", _) => 1e9,
            // Coca-Cola aurait vraiment perdu l'essentiel de ses ventes ; pas Apple.
            ("Revenues", "CY2026Q3", APPLE) => 1.3e9,
            ("Revenues", "CY2026Q3", COCA) => 0.2e9,
            _ => return None,
        })
    }))
    .unwrap();
    let of = |cik| c.lines["revenue"][4][c.ciks.iter().position(|x| *x == cik).unwrap()];
    assert_eq!((of(APPLE), of(COCA)), (None, Some(1800.0)));
}

#[test]
fn the_fees_of_a_bank_are_not_its_revenue() {
    let call = |tag: &str| call(tag, "CY2025", "revenue", 0, 2025, false);
    let body = br#"{"data": [{"cik": 19617, "val": 5e9}, {"cik": 320193, "val": 4e11}]}"#;
    let count = |tag: &str| {
        let page: Short =
            serde_json::from_slice(&shorten(&call(tag), body, SOON).unwrap()).unwrap();
        page.data.len()
    };
    assert_eq!(count("Revenues"), 2);
    assert_eq!(
        count("RevenueFromContractWithCustomerExcludingAssessedTax"),
        1
    );
}

#[test]
fn nothing_received_is_an_error_not_an_empty_table() {
    assert!(companies(&[Vec::new()]).is_err());
}

#[test]
fn each_quarter_finds_the_hour_of_its_results() {
    let filing = |form: &'static str, items: &'static str, end: &'static str, at: &'static str| {
        (form, items, end, at)
    };
    let all = [
        // Annoncé, mais pas encore déposé : le trimestre se déduit du précédent.
        filing("8-K", "2.02,9.01", "", "2026-10-29T20:30:00.000Z"),
        filing("10-Q", "", "2026-06-30", "2026-08-01T20:30:00.000Z"),
        filing("8-K", "2.02", "", "2026-07-22T20:30:00.000Z"),
        // Livraisons, deux jours après la clôture : ce ne sont pas les résultats.
        filing("8-K", "2.02", "", "2026-07-02T13:00:00.000Z"),
        filing("8-K", "5.02", "", "2026-05-01T20:30:00.000Z"),
        filing("10-Q", "", "2026-03-31", "2026-05-02T20:30:00.000Z"),
        filing("10-K", "", "2019-12-31", "2020-02-01T20:30:00.000Z"),
        filing("8-K", "2.02", "", "2020-01-29T20:30:00.000Z"),
    ];
    let blank = vec![""; all.len()];
    let body = json!({"cik": "0000320193", "name": "x", "filings": {"recent": {
        "accessionNumber": blank, "primaryDocument": blank, "primaryDocDescription": blank,
        "form": all.map(|f| f.0), "items": all.map(|f| f.1), "reportDate": all.map(|f| f.2),
        "acceptanceDateTime": all.map(|f| f.3)
    }}});
    let call: Call = String::new().into();
    let page = shorten_releases(&call, &serde_json::to_vec(&body).unwrap(), SOON).unwrap();
    let at = |d: i32| f64::from(d) * 86_400_000.0 + 73_800_000.0;
    let expected = vec![
        (day(2026, 6, 30), at(day(2026, 7, 22))),
        (day(2026, 6, 30) + 91, at(day(2026, 10, 29))),
    ];
    let read = releases(&[page, b"[1,[]]".to_vec(), Vec::new()]).unwrap();
    assert_eq!(read, [(APPLE, expected)]);
}
