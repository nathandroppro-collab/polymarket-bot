//! Comptes et publications des sociétés cotées aux États-Unis.
//!
//! | Organisme | Documentation |
//! |---|---|
//! | SEC, EDGAR (domaine public, dix demandes par seconde) | <https://www.sec.gov/search-filings/edgar-application-programming-interfaces> |
//!
//! La SEC demande aux programmes de se nommer, avec une adresse de contact : voir [`Hub::agent`].

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use serde::{Deserialize, Serialize};

use super::read::period;
use super::{Call, Error};

pub const DATA: &str = "https://data.sec.gov";

/// Une société, ses comptes ramenés aux mêmes postes, et ses publications.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Company {
    pub cik: u32,
    pub name: String,
    pub tickers: Vec<String>,
    pub exchanges: Vec<String>,
    /// Activité, selon la nomenclature SIC.
    pub activity: String,
    pub sic: String,
    /// Fin d'exercice, « 0925 » pour le 25 septembre.
    pub year_end: String,
    pub state: String,
    pub category: String,
    /// Anciens noms, et jour où chacun a cessé.
    pub former: Vec<(String, Option<i32>)>,
    pub currency: String,
    /// Fins d'exercice et de trimestre, de la plus ancienne à la plus récente.
    pub years: Vec<i32>,
    pub quarters: Vec<i32>,
    pub lines: BTreeMap<&'static str, Line>,
    /// Divisions d'actions déduites des comptes : jour de la première publication qui en tient
    /// compte, et nombre d'actions nouvelles pour une ancienne.
    pub splits: Vec<(i32, f64)>,
    /// Dernier nombre d'actions déclaré en couverture, et son jour.
    pub shares: Option<(i32, f64)>,
    pub filings: Vec<Filing>,
}
/// Un poste : une valeur par exercice et par trimestre.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Line {
    pub years: Vec<Option<f64>>,
    pub quarters: Vec<Option<f64>>,
}
/// Une publication : formulaire, instant de dépôt en ms, période décrite, rubriques d'un 8-K,
/// numéro, document et son intitulé.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Filing(
    pub String,
    pub f64,
    pub Option<i32>,
    pub String,
    pub String,
    pub String,
    pub String,
);

pub fn company_calls(cik: u32) -> Vec<Call> {
    vec![
        format!("{DATA}/submissions/CIK{cik:010}.json").into(),
        format!("{DATA}/api/xbrl/companyfacts/CIK{cik:010}.json").into(),
    ]
}
/// Sans comptes au format XBRL, restent la fiche et les publications.
pub fn company(bodies: &[Vec<u8>]) -> Result<Company, Error> {
    let [profile, facts] = bodies else {
        return Err(Error::Unreadable("fiche de la SEC"));
    };
    if profile.is_empty() {
        return Err(Error::Unreadable("fiche de la SEC"));
    }
    let mut company = read_profile(profile)?;
    if !facts.is_empty() {
        read_accounts(facts, &mut company)?;
    }
    Ok(company)
}

/* ---------- Fiche et publications ---------- */

pub fn read_profile(body: &[u8]) -> Result<Company, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Profile {
        cik: String,
        name: String,
        #[serde(default)]
        tickers: Vec<Option<String>>,
        #[serde(default)]
        exchanges: Vec<Option<String>>,
        sic: Option<String>,
        sic_description: Option<String>,
        fiscal_year_end: Option<String>,
        state_of_incorporation_description: Option<String>,
        category: Option<String>,
        #[serde(default)]
        former_names: Vec<Former>,
        filings: Filings,
    }
    #[derive(Deserialize)]
    struct Former {
        name: String,
        to: Option<String>,
    }
    #[derive(Deserialize)]
    struct Filings {
        recent: Recent,
    }
    /// Une liste par colonne, toutes de même longueur.
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Recent {
        accession_number: Vec<String>,
        report_date: Vec<String>,
        acceptance_date_time: Vec<String>,
        form: Vec<String>,
        items: Vec<String>,
        primary_document: Vec<String>,
        primary_doc_description: Vec<String>,
    }
    let p: Profile = serde_json::from_slice(body)?;
    let r = p.filings.recent;
    let filings = r.form.into_iter().enumerate().filter_map(|(i, form)| {
        Some(Filing(
            form,
            instant(r.acceptance_date_time.get(i)?)?,
            r.report_date.get(i).and_then(|d| period(d)),
            r.items.get(i)?.clone(),
            r.accession_number.get(i)?.clone(),
            r.primary_document.get(i)?.clone(),
            r.primary_doc_description.get(i)?.clone(),
        ))
    });
    let known = |list: Vec<Option<String>>| list.into_iter().flatten().collect();
    Ok(Company {
        cik: p
            .cik
            .parse()
            .map_err(|_| Error::Unreadable("fiche de la SEC"))?,
        name: p.name,
        tickers: known(p.tickers),
        exchanges: known(p.exchanges),
        activity: p.sic_description.unwrap_or_default(),
        sic: p.sic.unwrap_or_default(),
        year_end: p.fiscal_year_end.unwrap_or_default(),
        state: p.state_of_incorporation_description.unwrap_or_default(),
        category: p.category.unwrap_or_default(),
        former: p
            .former_names
            .into_iter()
            .map(|f| (f.name, f.to.as_deref().and_then(|d| period(d.get(..10)?))))
            .collect(),
        filings: filings.collect(),
        ..Company::default()
    })
}
/// « 2026-12-17T23:33:55.000Z », en millisecondes.
fn instant(text: &str) -> Option<f64> {
    let day = period(text.get(..10)?)?;
    let part = |from: usize| text.get(from..from + 2).and_then(|t| t.parse::<f64>().ok());
    let seconds = part(11)? * 3600.0 + part(14)? * 60.0 + part(17)?;
    Some((f64::from(day) * 86_400.0 + seconds) * 1000.0)
}

/* ---------- Comptes ---------- */

/// Façon dont un poste se compte.
#[derive(Clone, Copy, PartialEq)]
enum Kind {
    /// Montant d'une période : le trimestre manquant est une différence.
    Flow,
    /// Montant par action d'une période : ajusté des divisions.
    PerShare,
    /// Nombre moyen d'actions : il ne se soustrait pas.
    Average,
    /// Montant à une date.
    Balance,
}
/// Un poste, et les noms qu'il porte selon les normes américaines puis internationales. Le premier
/// nom qui a une valeur l'emporte, période par période : une société en change au fil des ans.
type Item = (
    &'static str,
    Kind,
    &'static [&'static str],
    &'static [&'static str],
);
#[rustfmt::skip]
const ITEMS: &[Item] = &[
    ("revenue", Kind::Flow,
        &["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet",
          "RevenuesNetOfInterestExpense", "RevenueFromContractWithCustomerIncludingAssessedTax",
          "SalesRevenueGoodsNet"],
        &["Revenue", "RevenueFromContractsWithCustomers"]),
    ("cost", Kind::Flow,
        &["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"], &["CostOfSales"]),
    ("gross", Kind::Flow, &["GrossProfit"], &["GrossProfit"]),
    ("research", Kind::Flow,
        &["ResearchAndDevelopmentExpense",
          "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"],
        &["ResearchAndDevelopmentExpense"]),
    ("overhead", Kind::Flow, &["SellingGeneralAndAdministrativeExpense"],
        &["SellingGeneralAndAdministrativeExpense"]),
    ("selling", Kind::Flow, &["SellingAndMarketingExpense"],
        &["SalesAndMarketingExpense", "DistributionCosts"]),
    ("general", Kind::Flow, &["GeneralAndAdministrativeExpense"], &["AdministrativeExpense"]),
    ("operating", Kind::Flow, &["OperatingIncomeLoss"], &["ProfitLossFromOperatingActivities"]),
    ("interest", Kind::Flow,
        &["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt",
          "InterestAndDebtExpense"],
        &["InterestExpense", "FinanceCosts"]),
    ("pretax", Kind::Flow,
        &["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
          "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"],
        &["ProfitLossBeforeTax"]),
    ("tax", Kind::Flow, &["IncomeTaxExpenseBenefit"], &["IncomeTaxExpenseContinuingOperations"]),
    ("net", Kind::Flow,
        &["NetIncomeLoss", "NetIncomeLossAvailableToCommonStockholdersBasic", "ProfitLoss"],
        &["ProfitLossAttributableToOwnersOfParent", "ProfitLoss"]),
    ("eps", Kind::PerShare,
        &["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic"],
        &["DilutedEarningsLossPerShare", "BasicEarningsLossPerShare"]),
    ("average", Kind::Average,
        &["WeightedAverageNumberOfDilutedSharesOutstanding",
          "WeightedAverageNumberOfShareOutstandingBasicAndDiluted",
          "WeightedAverageNumberOfSharesOutstandingBasic"],
        &["AdjustedWeightedAverageShares", "WeightedAverageShares"]),
    ("dividend", Kind::PerShare,
        &["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"],
        &["DividendsRecognisedAsDistributionsToOwnersPerShare"]),
    ("operations", Kind::Flow,
        &["NetCashProvidedByUsedInOperatingActivities",
          "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
        &["CashFlowsFromUsedInOperatingActivities"]),
    ("investing", Kind::Flow,
        &["NetCashProvidedByUsedInInvestingActivities",
          "NetCashProvidedByUsedInInvestingActivitiesContinuingOperations"],
        &["CashFlowsFromUsedInInvestingActivities"]),
    ("financing", Kind::Flow,
        &["NetCashProvidedByUsedInFinancingActivities",
          "NetCashProvidedByUsedInFinancingActivitiesContinuingOperations"],
        &["CashFlowsFromUsedInFinancingActivities"]),
    ("capex", Kind::Flow,
        &["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets",
          "PaymentsForCapitalImprovements", "PaymentsToAcquireRealEstateInvestmentProperty"],
        &["PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities",
          "PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsOtherThanGoodwillInvestmentPropertyAndOtherNoncurrentAssets"]),
    ("depreciation", Kind::Flow,
        &["DepreciationDepletionAndAmortization", "DepreciationAmortizationAndAccretionNet",
          "DepreciationAndAmortization", "DepreciationAmortizationAndOther", "Depreciation"],
        &["AdjustmentsForDepreciationAndAmortisationExpense",
          "AdjustmentsForDepreciationAndAmortisationExpenseAndImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLoss",
          "DepreciationAndAmortisationExpense"]),
    ("sharePay", Kind::Flow,
        &["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"],
        &["AdjustmentsForSharebasedPayments", "ExpenseFromSharebasedPaymentTransactionsWithEmployees"]),
    ("dividends", Kind::Flow,
        &["PaymentsOfDividendsCommonStock", "PaymentsOfDividends", "PaymentsOfOrdinaryDividends"],
        &["DividendsPaidClassifiedAsFinancingActivities", "DividendsPaid"]),
    ("buybacks", Kind::Flow,
        &["PaymentsForRepurchaseOfCommonStock", "PaymentsForRepurchaseOfEquity"],
        &["PaymentsToAcquireOrRedeemEntitysShares", "PurchaseOfTreasuryShares"]),
    ("issued", Kind::Flow,
        &["ProceedsFromIssuanceOfCommonStock", "ProceedsFromIssuanceOrSaleOfEquity",
          "ProceedsFromStockOptionsExercised",
          "ProceedsFromIssuanceOfSharesUnderIncentiveAndShareBasedCompensationPlansIncludingStockOptions"],
        &["ProceedsFromIssuingShares"]),
    ("acquisitions", Kind::Flow,
        &["PaymentsToAcquireBusinessesNetOfCashAcquired"],
        &["CashFlowsUsedInObtainingControlOfSubsidiariesOrOtherBusinessesClassifiedAsInvestingActivities"]),
    ("borrowed", Kind::Flow,
        &["ProceedsFromIssuanceOfLongTermDebt", "ProceedsFromIssuanceOfDebt",
          "ProceedsFromDebtMaturingInMoreThanThreeMonths",
          "ProceedsFromIssuanceOfSeniorLongTermDebt"],
        &["ProceedsFromBorrowingsClassifiedAsFinancingActivities"]),
    ("repaid", Kind::Flow,
        &["RepaymentsOfLongTermDebt", "RepaymentsOfDebt",
          "RepaymentsOfDebtMaturingInMoreThanThreeMonths", "RepaymentsOfSeniorDebt"],
        &["RepaymentsOfBorrowingsClassifiedAsFinancingActivities"]),
    ("cash", Kind::Balance,
        &["CashAndCashEquivalentsAtCarryingValue",
          "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "CashAndDueFromBanks",
          "Cash"],
        &["CashAndCashEquivalents"]),
    ("securities", Kind::Balance,
        &["MarketableSecuritiesCurrent", "ShortTermInvestments",
          "AvailableForSaleSecuritiesDebtSecuritiesCurrent", "AvailableForSaleSecuritiesCurrent",
          "DebtSecuritiesCurrent"],
        &["CurrentFinancialAssetsAtFairValueThroughProfitOrLoss", "CurrentInvestments",
          "OtherCurrentFinancialAssets"]),
    ("longSecurities", Kind::Balance,
        &["MarketableSecuritiesNoncurrent", "LongTermInvestments"], &[]),
    ("receivables", Kind::Balance,
        &["AccountsReceivableNetCurrent", "ReceivablesNetCurrent",
          "AccountsNotesAndLoansReceivableNetCurrent"],
        &["TradeAndOtherCurrentReceivables", "CurrentTradeReceivables"]),
    ("inventory", Kind::Balance, &["InventoryNet"], &["Inventories"]),
    ("currentAssets", Kind::Balance, &["AssetsCurrent"], &["CurrentAssets"]),
    ("property", Kind::Balance,
        &["PropertyPlantAndEquipmentNet",
          "PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization",
          "RealEstateInvestmentPropertyNet"],
        &["PropertyPlantAndEquipment"]),
    ("goodwill", Kind::Balance, &["Goodwill"], &["Goodwill"]),
    ("intangibles", Kind::Balance,
        &["IntangibleAssetsNetExcludingGoodwill", "FiniteLivedIntangibleAssetsNet"],
        &["IntangibleAssetsOtherThanGoodwill"]),
    ("assets", Kind::Balance, &["Assets"], &["Assets"]),
    ("payables", Kind::Balance,
        &["AccountsPayableCurrent", "AccountsPayableAndAccruedLiabilitiesCurrent"],
        &["TradeAndOtherCurrentPayables", "TradeAndOtherCurrentPayablesToTradeSuppliers"]),
    ("currentLiabilities", Kind::Balance, &["LiabilitiesCurrent"], &["CurrentLiabilities"]),
    ("liabilities", Kind::Balance, &["Liabilities"], &["Liabilities"]),
    ("equity", Kind::Balance,
        &["StockholdersEquity",
          "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
        &["EquityAttributableToOwnersOfParent", "Equity"]),
    ("everything", Kind::Balance, &["LiabilitiesAndStockholdersEquity"], &["EquityAndLiabilities"]),
    ("retained", Kind::Balance,
        &["RetainedEarningsAccumulatedDeficit"], &["RetainedEarnings"]),
    ("deposits", Kind::Balance, &["Deposits"], &["DepositsFromCustomers"]),
    ("due1", Kind::Balance,
        &["LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths",
          "LongTermDebtMaturitiesRepaymentsOfPrincipalRemainderOfFiscalYear"], &[]),
    ("due2", Kind::Balance, &["LongTermDebtMaturitiesRepaymentsOfPrincipalInYearTwo"], &[]),
    ("due3", Kind::Balance, &["LongTermDebtMaturitiesRepaymentsOfPrincipalInYearThree"], &[]),
    ("due4", Kind::Balance, &["LongTermDebtMaturitiesRepaymentsOfPrincipalInYearFour"], &[]),
    ("due5", Kind::Balance, &["LongTermDebtMaturitiesRepaymentsOfPrincipalInYearFive"], &[]),
    ("later", Kind::Balance, &["LongTermDebtMaturitiesRepaymentsOfPrincipalAfterYearFive"], &[]),
    // La dette se compose ensuite : voir `debt`.
    ("longDebt", Kind::Balance,
        &["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations",
          "UnsecuredLongTermDebt"],
        &["NoncurrentPortionOfNoncurrentBorrowings", "LongtermBorrowings"]),
    ("anyDebt", Kind::Balance,
        &["LongTermDebt", "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities"],
        &["Borrowings"]),
    // Sans total publié, la somme de natures qui ne se recouvrent pas.
    ("notes", Kind::Balance, &["NotesPayable", "SeniorLongTermNotes"], &[]),
    ("loans", Kind::Balance, &["LoansPayable", "LongTermLoansFromBank"], &[]),
    ("convertible", Kind::Balance, &["ConvertibleDebtNoncurrent"], &[]),
    ("nearDebt", Kind::Balance,
        &["LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent"],
        &["CurrentPortionOfLongtermBorrowings", "CurrentPortionOfNoncurrentBorrowings"]),
    ("shortDebt", Kind::Balance,
        &["ShortTermBorrowings", "CommercialPaper", "OtherShortTermBorrowings"],
        &["ShorttermBorrowings"]),
    ("currentDebt", Kind::Balance, &["DebtCurrent"],
        &["CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings"]),
];
/// Nombre d'actions, publiés de nouveau après une division.
const COUNTS: [&str; 6] = [
    "WeightedAverageNumberOfDilutedSharesOutstanding",
    "WeightedAverageNumberOfSharesOutstandingBasic",
    "WeightedAverageNumberOfShareOutstandingBasicAndDiluted",
    "CommonStockSharesOutstanding",
    "WeightedAverageShares",
    "AdjustedWeightedAverageShares",
];
const EARNINGS: [&str; 4] = [
    "EarningsPerShareDiluted",
    "EarningsPerShareBasic",
    "DilutedEarningsLossPerShare",
    "BasicEarningsLossPerShare",
];
const MOST_YEARS: usize = 20;
const MOST_QUARTERS: usize = 48;

#[derive(Deserialize)]
struct Facts<'a> {
    #[serde(borrow)]
    facts: HashMap<String, HashMap<String, Concept<'a>>>,
}
#[derive(Deserialize)]
struct Concept<'a> {
    #[serde(borrow)]
    units: HashMap<String, Vec<Fact<'a>>>,
}
#[derive(Deserialize)]
struct Fact<'a> {
    start: Option<&'a str>,
    end: &'a str,
    val: Option<f64>,
    filed: &'a str,
    form: Option<&'a str>,
}
/// Une valeur : début s'il s'agit d'une période, fin, montant, jour de publication, et vrai si
/// elle vient d'un rapport annuel.
#[derive(Clone, Copy)]
struct Point {
    start: Option<i32>,
    end: i32,
    value: f64,
    filed: i32,
    is_annual: bool,
}
fn points(facts: &[Fact<'_>]) -> Vec<Point> {
    let read = |f: &Fact<'_>| {
        Some(Point {
            start: match f.start {
                Some(s) => Some(period(s)?),
                None => None,
            },
            end: period(f.end)?,
            value: f.val?,
            filed: period(f.filed)?,
            is_annual: f
                .form
                .is_some_and(|f| ["10-K", "20-F", "40-F"].iter().any(|a| f.starts_with(a))),
        })
    };
    facts
        .iter()
        .filter(|f| is_report(f))
        .filter_map(read)
        .collect()
}
/// Une convocation à l'assemblée redonne le résultat de cinq années, parfois en millions sans le
/// dire : elle ne compte pas.
fn is_report(fact: &Fact<'_>) -> bool {
    fact.form
        .is_none_or(|f| !["14A", "14C"].iter().any(|proxy| f.contains(proxy)))
}

fn read_accounts(body: &[u8], company: &mut Company) -> Result<(), Error> {
    let all: Facts<'_> = serde_json::from_slice(body)?;
    let none = HashMap::new();
    let us = all.facts.get("us-gaap").unwrap_or(&none);
    let world = all.facts.get("ifrs-full").unwrap_or(&none);
    // Une société passée d'une norme à l'autre garde les deux ; la plus récente compte.
    let latest = |book: &HashMap<String, Concept<'_>>| {
        let assets = book.get("Assets")?.units.values().flatten();
        assets.map(|f| f.end.to_owned()).max()
    };
    let is_us = latest(us) >= latest(world);
    let book = if is_us { us } else { world };
    // La monnaie des comptes : une conversion en dollars, pour la commodité, n'en est pas une.
    let currency = book
        .get("Assets")
        .or_else(|| book.get("StockholdersEquity"))
        .and_then(|c| c.units.iter().max_by_key(|(_, f)| f.len()))
        .map(|(u, _)| u.clone())
        .unwrap_or_else(|| "USD".into());
    let per_share = format!("{currency}/shares");
    let of = |name: &str, unit: &str| {
        book.get(name)
            .and_then(|c| c.units.get(unit))
            .map(|f| points(f))
            .unwrap_or_default()
    };
    // Le bénéfice par action, publié de nouveau, se divise quand les actions se multiplient.
    let per_action = EARNINGS.iter().map(|name| {
        let mut list = of(name, &per_share);
        // Au-dessous d'un dollar, l'arrondi au centime cacherait le rapport.
        list.retain(|p| p.value.abs() >= 1.0);
        list.iter_mut().for_each(|p| p.value = 1.0 / p.value);
        list
    });
    let counts = COUNTS.iter().map(|name| of(name, "shares"));
    company.splits = splits(counts.chain(per_action));
    let parts = |filed: i32| {
        let after = company.splits.iter().filter(|(day, _)| *day > filed);
        after.map(|(_, ratio)| ratio).product::<f64>()
    };

    // Des sociétés publient aussi douze mois glissants : un exercice finit avec un rapport annuel.
    let mut closings: BTreeSet<i32> = BTreeSet::new();
    let mut flows: BTreeMap<&'static str, [BTreeMap<i32, f64>; 2]> = BTreeMap::new();
    let mut balances: BTreeMap<&'static str, BTreeMap<i32, f64>> = BTreeMap::new();
    for (key, kind, american, international) in ITEMS {
        let unit = match kind {
            Kind::Flow | Kind::Balance => currency.as_str(),
            Kind::PerShare => per_share.as_str(),
            Kind::Average => "shares",
        };
        for name in if is_us { *american } else { *international } {
            // Les contrats d'une banque avec ses clients ne sont que des commissions.
            if company.sic.starts_with("60") && name.starts_with("RevenueFromContract") {
                continue;
            }
            let mut list = of(name, unit);
            for p in &mut list {
                match kind {
                    Kind::PerShare => p.value /= parts(p.filed),
                    Kind::Average => p.value *= parts(p.filed),
                    _ => {}
                }
            }
            if *kind == Kind::Balance {
                let line = balances.entry(key).or_default();
                for (day, value) in at_dates(&list) {
                    line.entry(day).or_insert(value);
                }
                continue;
            }
            let whole = |p: &&Point| p.start.is_some_and(|s| YEAR.contains(&(p.end - s)));
            let reported = list.iter().filter(whole).filter(|p| p.is_annual);
            let audited: HashSet<_> = reported.map(|p| (p.start, p.end)).collect();
            closings.extend(audited.iter().map(|(_, end)| end));
            // Un rapport trimestriel donne parfois à un trimestre les dates de l'année entière.
            list.retain(|p| p.is_annual || !audited.contains(&(p.start, p.end)));
            let spans = over_spans(&list);
            let found = [yearly(&spans), quarterly(&spans, *kind != Kind::Average)];
            for (line, found) in flows.entry(key).or_default().iter_mut().zip(found) {
                for (day, value) in found {
                    line.entry(day).or_insert(value);
                }
            }
        }
    }

    // Un exercice ou un trimestre existe s'il a un résultat, un chiffre d'affaires ou une trésorerie.
    let ends = |which: usize, most: usize| {
        let main = ["net", "revenue", "operations"];
        let mut days: Vec<i32> = main
            .iter()
            .filter_map(|k| flows.get(k))
            .flat_map(|f| f[which].keys().copied())
            .filter(|day| which == 1 || closings.contains(day))
            .collect();
        days.sort_unstable();
        days.dedup_by(|b, a| *b - *a <= NEAR);
        days.split_off(days.len().saturating_sub(most))
    };
    company.years = ends(0, MOST_YEARS);
    company.quarters = ends(1, MOST_QUARTERS);
    let near = |line: &BTreeMap<i32, f64>, day: &i32| {
        line.get(day).copied().or_else(|| {
            let around = line.range(day - NEAR..=day + NEAR);
            around.min_by_key(|(d, _)| (*d - day).abs()).map(|p| *p.1)
        })
    };
    let axes = [&company.years, &company.quarters];
    let place = |lines: [&BTreeMap<i32, f64>; 2]| {
        let [years, quarters] = [0, 1].map(|i| {
            let line = lines[i];
            axes[i].iter().map(|day| near(line, day)).collect()
        });
        Line { years, quarters }
    };
    let mut lines: BTreeMap<&'static str, Line> = BTreeMap::new();
    for (key, [years, quarters]) in &flows {
        lines.insert(key, place([years, quarters]));
    }
    for (key, line) in &balances {
        lines.insert(key, place([line, line]));
    }
    debt(&mut lines);
    lines.retain(|_, l| l.years.iter().chain(&l.quarters).any(Option::is_some));
    company.lines = lines;
    company.currency = currency;

    let cover = all
        .facts
        .get("dei")
        .and_then(|d| d.get("EntityCommonStockSharesOutstanding"))
        .and_then(|c| c.units.get("shares"))
        .map(|f| points(f))
        .unwrap_or_default();
    // Plusieurs catégories d'actions n'ont pas de total en couverture : le bilan le donne.
    let counted = of("CommonStockSharesOutstanding", "shares");
    let last = |list: &[Point]| {
        let last = list.iter().max_by_key(|p| (p.end, p.filed))?;
        Some((last.end, last.value * parts(last.filed)))
    };
    company.shares = [last(&cover), last(&counted)]
        .into_iter()
        .flatten()
        .filter(|(_, count)| *count > 0.0)
        .max_by_key(|(day, _)| *day);
    // Une société qui a cessé d'en donner le total n'a plus de nombre d'actions connu.
    let close = company.quarters.last().max(company.years.last());
    if let (Some((day, _)), Some(close)) = (company.shares, close)
        && day < close - 400
    {
        company.shares = None;
    }
    Ok(())
}
/// Deux dates plus proches décrivent la même clôture.
const NEAR: i32 = 5;

/// Valeur à chaque date, selon la dernière publication qui en parle.
fn at_dates(points: &[Point]) -> BTreeMap<i32, f64> {
    let mut kept: BTreeMap<i32, Point> = BTreeMap::new();
    for p in points.iter().filter(|p| p.start.is_none()) {
        let known = kept.entry(p.end).or_insert(*p);
        if p.filed >= known.filed {
            *known = *p;
        }
    }
    kept.into_iter().map(|(day, p)| (day, p.value)).collect()
}
type Spans = BTreeMap<(i32, i32), f64>;
/// Valeur de chaque période, selon la dernière publication qui en parle.
fn over_spans(points: &[Point]) -> Spans {
    let mut kept: BTreeMap<(i32, i32), Point> = BTreeMap::new();
    for p in points {
        let Some(start) = p.start else { continue };
        let known = kept.entry((start, p.end)).or_insert(*p);
        if p.filed >= known.filed {
            *known = *p;
        }
    }
    kept.into_iter().map(|(span, p)| (span, p.value)).collect()
}
const YEAR: std::ops::RangeInclusive<i32> = 340..=380;
const QUARTER: std::ops::RangeInclusive<i32> = 75..=105;
fn yearly(spans: &Spans) -> BTreeMap<i32, f64> {
    let whole = spans.iter().filter(|((s, e), _)| YEAR.contains(&(e - s)));
    whole.map(|((_, end), v)| (*end, *v)).collect()
}
/// Trimestres publiés, puis ceux qui se déduisent : les flux de trésorerie sont cumulés depuis le
/// début de l'exercice, et le quatrième trimestre n'est jamais publié seul.
fn quarterly(spans: &Spans, can_subtract: bool) -> BTreeMap<i32, f64> {
    let own = spans
        .iter()
        .filter(|((s, e), _)| QUARTER.contains(&(e - s)));
    let mut found: BTreeMap<i32, f64> = own.map(|((_, end), v)| (*end, *v)).collect();
    if can_subtract {
        let list: Vec<_> = spans.iter().collect();
        for pair in list.windows(2) {
            let [((s0, e0), v0), ((s1, e1), v1)] = [pair[0], pair[1]];
            if s0 == s1 && QUARTER.contains(&(e1 - e0)) {
                found.entry(*e1).or_insert(*v1 - *v0);
            }
        }
    }
    found
}
/// Une division se voit quand une même période est publiée de nouveau avec un nombre d'actions
/// multiplié par un nombre simple. Deux indices au moins, pour ne pas suivre une faute de frappe.
fn splits(counts: impl Iterator<Item = Vec<Point>>) -> Vec<(i32, f64)> {
    let mut hints: Vec<(i32, f64)> = Vec::new();
    for list in counts {
        let mut same: BTreeMap<(Option<i32>, i32), Vec<Point>> = BTreeMap::new();
        for p in list {
            same.entry((p.start, p.end)).or_default().push(p);
        }
        for mut versions in same.into_values() {
            versions.sort_by_key(|p| p.filed);
            for pair in versions.windows(2) {
                if let Some(ratio) = simple(pair[1].value / pair[0].value) {
                    hints.push((pair[1].filed, ratio));
                }
            }
        }
    }
    hints.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));
    let mut found: Vec<(i32, f64, usize)> = Vec::new();
    for (day, ratio) in hints {
        // Les comparaisons d'un an plus tôt la montrent encore pendant quatre trimestres.
        let known = found
            .iter_mut()
            .find(|(first, r, _)| *r == ratio && day - *first < 500);
        match known {
            Some((_, _, count)) => *count += 1,
            None => found.push((day, ratio, 1)),
        }
    }
    found.retain(|(_, _, count)| *count > 1);
    found
        .into_iter()
        .map(|(day, ratio, _)| (day, ratio))
        .collect()
}
/// Trois pour deux, deux pour un… cinquante pour un, ou l'inverse.
fn simple(ratio: f64) -> Option<f64> {
    let whole = (2..=50).map(f64::from).chain([1.5, 2.5]);
    whole
        .flat_map(|n| [n, 1.0 / n])
        .find(|n| (ratio / n - 1.0).abs() < 0.004)
}
/// Dette à long terme, puis à court terme : part à rembourser dans l'année et emprunts courts.
fn debt(lines: &mut BTreeMap<&'static str, Line>) {
    const PARTS: [&str; 8] = [
        "longDebt",
        "anyDebt",
        "nearDebt",
        "shortDebt",
        "currentDebt",
        "notes",
        "loans",
        "convertible",
    ];
    let parts = PARTS.map(|key| lines.remove(key).unwrap_or_default());
    let make = |of: fn(&Line) -> &Vec<Option<f64>>| {
        let count = parts.iter().map(|l| of(l).len()).max().unwrap_or(0);
        let one = |i: usize| {
            let [long, any, near, short, current, others @ ..] =
                [0, 1, 2, 3, 4, 5, 6, 7].map(|k| of(&parts[k]).get(i).copied().flatten());
            let sum = |list: &[Option<f64>]| {
                let known: Vec<f64> = list.iter().flatten().copied().collect();
                (!known.is_empty()).then(|| known.iter().sum::<f64>())
            };
            // Le total d'une dette longue comprend sa part à rembourser dans l'année.
            let far = long
                .or_else(|| any.map(|all| all - near.unwrap_or(0.0)))
                .or_else(|| sum(&others));
            (far, current.or_else(|| sum(&[near, short])))
        };
        (0..count).map(one).unzip::<_, _, Vec<_>, Vec<_>>()
    };
    let (years, near_years) = make(|l| &l.years);
    let (quarters, near_quarters) = make(|l| &l.quarters);
    lines.insert("longDebt", Line { years, quarters });
    lines.insert(
        "shortDebt",
        Line {
            years: near_years,
            quarters: near_quarters,
        },
    );
}

#[cfg(test)]
mod tests;
