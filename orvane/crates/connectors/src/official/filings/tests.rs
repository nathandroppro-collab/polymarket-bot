//! Société inventée, sous la forme exacte des réponses de la SEC.

use serde_json::{Value, json};

use super::super::read::day;
use super::*;

fn profile() -> Value {
    json!({
        "cik": "0000001234", "name": "Société d'essai", "tickers": ["ESSAI"], "exchanges": ["NYSE", null],
        "sic": "3571", "sicDescription": "Electronic Computers", "fiscalYearEnd": "1231",
        "stateOfIncorporationDescription": "DE", "category": "Large accelerated filer",
        "formerNames": [{"name": "Ancien nom", "from": "2001-01-01T00:00:00.000Z",
            "to": "2010-06-30T04:00:00.000Z"}],
        "filings": {"recent": {
            "accessionNumber": ["0000001234-26-000002", "0000001234-26-000001"],
            "filingDate": ["2026-02-10", "2026-01-29"], "reportDate": ["2025-12-31", ""],
            "acceptanceDateTime": ["2026-02-10T21:05:30.000Z", "2026-01-29T21:30:00.000Z"],
            "form": ["10-K", "8-K"], "items": ["", "2.02,9.01"],
            "primaryDocument": ["essai-20251231.htm", "essai-8k.htm"],
            "primaryDocDescription": ["10-K", "8-K"]
        }, "files": []}
    })
}
fn read(facts: Value) -> Company {
    let bodies = [profile(), facts].map(|v| serde_json::to_vec(&v).unwrap());
    company(&bodies).unwrap()
}
/// Une valeur : début (vide pour une date), fin, montant, publication.
fn fact(start: &str, end: &str, val: f64, filed: &str) -> Value {
    // Un rapport annuel paraît au premier trimestre.
    let form = if filed.contains("-02-") {
        "10-K"
    } else {
        "10-Q"
    };
    let mut f = json!({"end": end, "val": val, "filed": filed, "form": form});
    if !start.is_empty() {
        f["start"] = start.into();
    }
    f
}
fn usd(facts: Vec<Value>) -> Value {
    json!({ "units": { "USD": facts } })
}

#[test]
fn a_company_without_accounts_keeps_its_filings() {
    let bodies = [serde_json::to_vec(&profile()).unwrap(), Vec::new()];
    let c = company(&bodies).unwrap();
    assert_eq!(
        (c.cik, c.tickers.as_slice()),
        (1234, &["ESSAI".to_owned()][..])
    );
    assert_eq!(c.exchanges, ["NYSE"]);
    assert_eq!(
        c.former,
        [("Ancien nom".to_owned(), Some(day(2010, 6, 30)))]
    );
    let Filing(form, filed, about, items, ..) = &c.filings[1];
    assert_eq!(
        (form.as_str(), items.as_str(), *about),
        ("8-K", "2.02,9.01", None)
    );
    let expected = f64::from(day(2026, 1, 29)) * 86_400_000.0 + 77_400_000.0;
    assert_eq!(*filed, expected);
    assert!(c.years.is_empty() && c.lines.is_empty());
    assert!(company(&[Vec::new(), Vec::new()]).is_err());
}

#[test]
fn quarters_come_from_differences_and_restatements_win() {
    let c = read(
        json!({"cik": 1234, "entityName": "x", "facts": {"us-gaap": {
            "Assets": usd(vec![fact("", "2025-12-31", 900.0, "2026-02-10")]),
            // Trésorerie cumulée depuis janvier : 10, 25, 45, puis 70 sur l'année.
            "NetCashProvidedByUsedInOperatingActivities": usd(vec![
                fact("2025-01-01", "2025-03-31", 10.0, "2025-05-01"),
                fact("2025-01-01", "2025-06-30", 25.0, "2025-08-01"),
                fact("2025-01-01", "2025-09-30", 45.0, "2025-11-01"),
                fact("2025-01-01", "2025-12-31", 70.0, "2026-02-10"),
            ]),
            // L'exercice 2024 a été corrigé un an plus tard.
            "NetIncomeLoss": usd(vec![
                fact("2024-01-01", "2024-12-31", 50.0, "2025-02-10"),
                fact("2024-01-01", "2024-12-31", 48.0, "2026-02-10"),
                fact("2025-01-01", "2025-12-31", 60.0, "2026-02-10"),
            // Douze mois glissants, dans un rapport trimestriel : ce n'est pas un exercice.
            fact("2024-10-01", "2025-09-30", 55.0, "2025-11-01"),
                fact("2025-07-01", "2025-09-30", 14.0, "2025-11-01"),
                fact("2025-01-01", "2025-09-30", 41.0, "2025-11-01"),
            ]),
            // Le poste a changé de nom : l'ancien donne 2024, le nouveau 2025.
            "SalesRevenueNet": usd(vec![fact("2024-01-01", "2024-12-31", 500.0, "2025-02-10")]),
            "Revenues": usd(vec![fact("2025-01-01", "2025-12-31", 600.0, "2026-02-10")]),
            "LongTermDebtNoncurrent": usd(vec![fact("", "2025-12-31", 80.0, "2026-02-10")]),
            "LongTermDebtCurrent": usd(vec![fact("", "2025-12-31", 5.0, "2026-02-10")]),
            "CommercialPaper": usd(vec![fact("", "2025-12-31", 3.0, "2026-02-10")]),
            // Clôture notée deux jours plus tôt : la même.
            "StockholdersEquity": usd(vec![fact("", "2025-12-29", 300.0, "2026-02-10")]),
        }}}),
    );
    assert_eq!(c.currency, "USD");
    assert_eq!(c.years, [day(2024, 12, 31), day(2025, 12, 31)]);
    let ends = [(3, 31), (6, 30), (9, 30), (12, 31)].map(|(m, d)| day(2025, m, d));
    assert_eq!(c.quarters, ends);
    let line = |key: &str| &c.lines[key];
    let four = [Some(10.0), Some(15.0), Some(20.0), Some(25.0)];
    assert_eq!(line("operations").quarters, four);
    assert_eq!(line("net").years, [Some(48.0), Some(60.0)]);
    assert_eq!(line("net").quarters, [None, None, Some(14.0), Some(19.0)]);
    assert_eq!(line("revenue").years, [Some(500.0), Some(600.0)]);
    assert_eq!(line("longDebt").years, [None, Some(80.0)]);
    assert_eq!(line("shortDebt").years, [None, Some(8.0)]);
    assert_eq!(line("equity").years, [None, Some(300.0)]);
    assert!(!c.lines.contains_key("research") && !c.lines.contains_key("anyDebt"));
}

#[test]
fn a_split_adjusts_what_was_published_before() {
    let shares = |list: Vec<Value>| json!({ "units": { "shares": list } });
    let c = read(json!({"facts": {
        "dei": {"EntityCommonStockSharesOutstanding":
            shares(vec![fact("", "2025-02-01", 101.0, "2025-02-10")])},
        "us-gaap": {
            "Assets": usd(vec![fact("", "2024-12-31", 900.0, "2025-02-10")]),
            "NetIncomeLoss": usd(vec![
                fact("2022-01-01", "2022-12-31", 100.0, "2023-02-10"),
                fact("2023-01-01", "2023-12-31", 200.0, "2024-02-10"),
                fact("2024-01-01", "2024-12-31", 300.0, "2025-02-10"),
            ]),
            // Dix actions pour une, en juin 2024 : 2023 est publié deux fois, 2022 une seule.
            "WeightedAverageNumberOfDilutedSharesOutstanding": shares(vec![
                fact("2022-01-01", "2022-12-31", 10.0, "2023-02-10"),
                fact("2023-01-01", "2023-12-31", 10.0, "2024-02-10"),
                fact("2023-01-01", "2023-12-31", 100.0, "2025-02-10"),
                fact("2024-01-01", "2024-12-31", 100.0, "2025-02-10"),
                fact("2023-04-01", "2023-06-30", 10.0, "2023-08-01"),
                fact("2023-04-01", "2023-06-30", 100.0, "2024-08-01"),
            ]),
            "EarningsPerShareDiluted": {"units": {"USD/shares": [
                fact("2022-01-01", "2022-12-31", 10.0, "2023-02-10"),
                fact("2023-01-01", "2023-12-31", 20.0, "2024-02-10"),
                fact("2023-01-01", "2023-12-31", 2.0, "2025-02-10"),
                fact("2024-01-01", "2024-12-31", 3.0, "2025-02-10"),
            ]}},
        }
    }}));
    // Le premier document qui en tient compte est celui d'août 2024.
    assert_eq!(c.splits, [(day(2024, 8, 1), 10.0)]);
    assert_eq!(c.lines["eps"].years, [Some(1.0), Some(2.0), Some(3.0)]);
    assert_eq!(
        c.lines["average"].years,
        [Some(100.0), Some(100.0), Some(100.0)]
    );
    assert_eq!(c.shares, Some((day(2025, 2, 1), 101.0)));
}

#[test]
fn earnings_per_share_alone_also_show_a_split() {
    // Plusieurs catégories d'actions : aucun nombre total avant la division de 2022.
    let c = read(json!({"facts": {"us-gaap": {
        "Assets": usd(vec![fact("", "2022-12-31", 900.0, "2023-02-02")]),
        "NetIncomeLoss": usd(vec![
            fact("2019-01-01", "2019-12-31", 34.0, "2020-02-04"),
            fact("2022-01-01", "2022-12-31", 60.0, "2023-02-02"),
        ]),
        "EarningsPerShareDiluted": {"units": {"USD/shares": [
            fact("2019-01-01", "2019-12-31", 49.16, "2020-02-04"),
            fact("2020-01-01", "2020-12-31", 58.61, "2021-02-03"),
            fact("2020-01-01", "2020-12-31", 2.93, "2023-02-02"),
            fact("2021-01-01", "2021-12-31", 112.2, "2022-02-02"),
            fact("2021-01-01", "2021-12-31", 5.61, "2023-02-02"),
            fact("2022-01-01", "2022-12-31", 4.56, "2023-02-02"),
        ]}},
    }}}));
    assert_eq!(c.splits, [(day(2023, 2, 2), 20.0)]);
    let eps: Vec<_> = c.lines["eps"].years.iter().flatten().collect();
    assert!((eps[0] - 2.458).abs() < 1e-9 && *eps[1] == 4.56);
}

#[test]
fn a_single_strange_count_is_not_a_split() {
    let point = |end, value, filed| Point {
        start: None,
        end,
        value,
        filed,
        is_annual: false,
    };
    let typo = vec![point(1, 10.0, 5), point(1, 20.0, 9)];
    assert!(splits([typo].into_iter()).is_empty());
    let both = vec![
        point(1, 10.0, 5),
        point(1, 20.0, 9),
        point(2, 10.0, 6),
        point(2, 20.0, 10),
    ];
    assert_eq!(splits([both].into_iter()), [(9, 2.0)]);
    assert_eq!(
        (simple(3.001), simple(0.125), simple(1.5)),
        (Some(3.0), Some(0.125), Some(1.5))
    );
    assert_eq!(
        (simple(1.02), simple(1000.0), simple(0.0)),
        (None, None, None)
    );
}

#[test]
fn international_accounts_keep_their_currency() {
    let eur = |list: Vec<Value>| json!({ "units": { "EUR": list, "USD": [] } });
    let c = read(json!({"facts": {"ifrs-full": {
        "Assets": eur(vec![fact("", "2025-12-31", 70.0, "2026-02-26")]),
        "Revenue": eur(vec![fact("2025-01-01", "2025-12-31", 36.0, "2026-02-26")]),
        "ProfitLoss": eur(vec![fact("2025-01-01", "2025-12-31", 8.0, "2026-02-26")]),
        "ProfitLossAttributableToOwnersOfParent":
            eur(vec![fact("2025-01-01", "2025-12-31", 7.0, "2026-02-26")]),
        "Borrowings": eur(vec![fact("", "2025-12-31", 9.0, "2026-02-26")]),
    }}}));
    assert_eq!((c.currency.as_str(), c.years.len()), ("EUR", 1));
    assert_eq!(c.lines["net"].years, [Some(7.0)]);
    assert_eq!(c.lines["longDebt"].years, [Some(9.0)]);
    assert!(c.quarters.is_empty());
}

#[test]
fn a_proxy_statement_never_replaces_the_accounts() {
    let mut proxy = fact("2025-01-01", "2025-12-31", 351.0, "2026-04-16");
    proxy["form"] = "DEF 14A".into();
    let c = read(
        json!({"cik": 1234, "entityName": "x", "facts": {"us-gaap": {
            "Assets": usd(vec![fact("", "2025-12-31", 900.0, "2026-02-10")]),
            "NetIncomeLoss": usd(vec![
                fact("2025-01-01", "2025-12-31", 351_000_000.0, "2026-02-10"),
                proxy,
            ]),
        }}}),
    );
    assert_eq!(c.lines["net"].years, [Some(351_000_000.0)]);
}

#[test]
fn a_quarter_filed_with_the_dates_of_the_year_changes_nothing() {
    let c = read(
        json!({"cik": 1234, "entityName": "x", "facts": {"us-gaap": {
            "Assets": usd(vec![fact("", "2025-12-31", 900.0, "2026-02-10")]),
            "Revenues": usd(vec![
                fact("2025-01-01", "2025-12-31", 9_101.0, "2026-02-19"),
                fact("2025-01-01", "2025-12-31", 1_831.0, "2026-04-23"),
            ]),
        }}}),
    );
    assert_eq!(c.lines["revenue"].years, [Some(9_101.0)]);
}

#[test]
fn the_fees_of_a_bank_are_not_its_sales() {
    let accounts = json!({"cik": 1234, "entityName": "x", "facts": {"us-gaap": {
        "Assets": usd(vec![fact("", "2025-12-31", 900.0, "2026-02-10")]),
        "NetIncomeLoss": usd(vec![fact("2025-01-01", "2025-12-31", 80.0, "2026-02-10")]),
        "RevenueFromContractWithCustomerExcludingAssessedTax":
            usd(vec![fact("2025-01-01", "2025-12-31", 30.0, "2026-02-10")]),
    }}});
    let mut bank = profile();
    bank["sic"] = "6022".into();
    let read = |p: Value| {
        company(&[p, accounts.clone()].map(|v| serde_json::to_vec(&v).unwrap())).unwrap()
    };
    assert!(!read(bank).lines.contains_key("revenue"));
    assert_eq!(read(profile()).lines["revenue"].years, [Some(30.0)]);
}
