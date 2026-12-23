use super::*;

const EACH_HOUR: Rhythm = Rhythm::Every(HOUR);

fn every_query() -> Vec<Query> {
    let world = |i: &str| Query::World {
        indicator: i.into(),
    };
    let mut all = vec![
        Query::Yields,
        Query::Curve {
            year: civil(today()).0,
            real: false,
        },
        Query::Curve {
            year: 2003,
            real: true,
        },
        Query::Currencies,
        Query::Money,
        Query::Balance,
        Query::Overnight,
        Query::Policy,
        Query::Prices,
        Query::Effective,
        Query::Housing,
        Query::Credit,
        Query::Assets,
        world("SL.UEM.TOTL.ZS"),
        Query::Positions,
        Query::Debt,
        Query::Auctions,
        Query::Agenda,
        Query::News,
        Query::Labor,
        Query::Pairs,
        Query::Tracks {
            venue: Venue::Binance,
        },
        Query::Coins,
        Query::Predicted,
    ];
    for venue in [Place::Okx, Place::Hyperliquid] {
        all.push(Query::Contracts { venue });
    }
    let coin = || "BTC".to_owned();
    all.extend([
        Query::Interest { coin: coin() },
        Query::Ratio { coin: coin() },
        Query::Fundings { coin: coin() },
        Query::Flows { coin: coin() },
        Query::Depths { coin: coin() },
        Query::Spots,
        Query::Premium,
        Query::Network { chain: Chain::Btc },
        Query::Network { chain: Chain::Eth },
        Query::Fear,
        Query::Mempool,
        Query::Mining,
        Query::Chains,
        Query::Volatility,
        Query::Shorts,
        Query::Sovereigns,
        Query::Prospects,
        Query::Rounds,
        Query::Projections,
        Query::Headlines,
        Query::Oil,
        Query::Gas,
        Query::Electricity { zone: "FR".into() },
        Query::Generation {
            country: "fr".into(),
        },
        Query::Crops,
        Query::Weather,
        Query::Company { cik: 320_193 },
        Query::Protocols,
        Query::Exchanges,
        Query::Stables,
        Query::Placements,
    ]);
    for venue in [
        Place::Okx,
        Place::Hyperliquid,
        Place::Kraken,
        Place::Deribit,
    ] {
        all.push(Query::Derivatives { venue });
    }
    for topic in [
        Topic::Rates,
        Topic::Economy,
        Topic::Finance,
        Topic::Crypto,
        Topic::Geopolitics,
        Topic::Politics,
    ] {
        all.push(Query::Questions { topic });
    }
    for symbol in ["BTCUSDT", "1INCHUSDT"] {
        all.push(Query::Closes {
            symbol: symbol.into(),
        });
    }
    all
}

#[test]
fn addresses_are_valid_and_encrypted() {
    let mut names = Vec::new();
    for query in every_query() {
        let plan = query.plan().unwrap();
        let mut calls = plan.calls;
        if let Some(follow) = plan.follow {
            let rules = r#""status":"TRADING","quoteAsset":"USDT","isMarginTradingAllowed":true,
                "filters":[{"filterType":"PRICE_FILTER","tickSize":"1"},
                {"filterType":"LOT_SIZE","stepSize":"1"}]"#;
            let named = ["BTC", "币安人生"]
                .map(|b| format!(r#"{{"symbol":"{b}USDT","baseAsset":"{b}",{rules}}}"#));
            let first = match query {
                Query::Chains => {
                    r#"[{"name":"Hyperliquid L1","tokenSymbol":"HYPE","tvl":2e9}]"#.into()
                }
                Query::Rounds => "/monetarypolicy/fomcprojtabl20261209.htm".into(),
                Query::Stables => r#"{"peggedAssets":[{"id":"1","name":"Tether","symbol":"USDT",
                    "pegType":"peggedUSD","circulating":{"peggedUSD":1e9}}]}"#
                    .into(),
                _ => format!(r#"{{"symbols":[{}]}}"#, named.join(",")),
            };
            let more = (follow.calls)(&[first.into_bytes()], today()).unwrap();
            assert!(!more.is_empty());
            calls.extend(more);
        }
        // Un fichier que la source interdit de demander vient de l'utilisateur.
        assert_eq!(calls.is_empty(), !plan.given.is_empty());
        for call in &calls {
            let url = reqwest::Url::parse(&call.url).unwrap();
            assert_eq!(url.scheme(), "https", "{url}");
            assert!(!call.url.contains([' ', '[', ']', '\n']), "{}", call.url);
        }
        if !plan.name.is_empty() {
            names.push(plan.name);
        }
    }
    let count = names.len();
    names.sort();
    names.dedup();
    assert_eq!(names.len(), count, "deux demandes dans le même fichier");
}
#[test]
fn only_known_requests_leave() {
    let world = |i: &str| {
        Query::World {
            indicator: i.into(),
        }
        .plan()
    };
    for wrong in [
        "",
        "../../etc/passwd",
        "a",
        "NY?x=1",
        "SL.UEM/..",
        &"A".repeat(40),
    ] {
        assert!(world(wrong).is_none(), "{wrong}");
    }
    for wrong in ["", "btcusdt", "BTC/USDT", "BTC&limit=1", &"A".repeat(21)] {
        let symbol = wrong.to_owned();
        assert!(Query::Closes { symbol }.plan().is_none(), "{wrong}");
    }
    for wrong in ["", "btc", "BTC/USD", "BTC&a=1"] {
        let coin = wrong.to_owned();
        assert!(Query::Flows { coin }.plan().is_none(), "{wrong}");
    }
    let curve = |year, real| Query::Curve { year, real }.plan();
    assert!(curve(1989, false).is_none());
    assert!(curve(2002, true).is_none());
    assert!(curve(civil(today()).0 + 1, false).is_none());
    assert!(curve(1990, false).is_some());
}
#[test]
fn queries_from_the_interface() {
    let read = |t: &str| serde_json::from_str::<Query>(t).unwrap();
    assert_eq!(read(r#"{"kind":"yields"}"#), Query::Yields);
    assert_eq!(
        read(r#"{"kind":"curve","year":2026,"real":true}"#),
        Query::Curve {
            year: 2026,
            real: true
        }
    );
    assert_eq!(
        read(r#"{"kind":"tracks","venue":"okx"}"#),
        Query::Tracks { venue: Venue::Okx }
    );
    assert_eq!(
        read(r#"{"kind":"questions","topic":"rates"}"#),
        Query::Questions {
            topic: Topic::Rates
        }
    );
}

#[test]
fn a_failure_keeps_the_last_answer_and_waits() {
    let mut kept = Kept::default();
    assert!(kept.due(EACH_HOUR));
    kept.settle(Err(Error::Status(503)));
    assert!(
        !kept.due(EACH_HOUR),
        "pas de nouvelle demande avant une minute"
    );
    assert_eq!(kept.page().error.as_deref(), Some("la source répond 503"));
    kept.settle(Ok(to_raw_value(&[1]).unwrap().into()));
    assert!(!kept.due(EACH_HOUR));
    assert!(kept.due(Rhythm::Every(Duration::ZERO)) || kept.received_ms >= now_ms());
    kept.settle(Err(Error::Quota));
    let page = kept.page();
    assert_eq!(page.data.unwrap().get(), "[1]");
    assert!(page.error.unwrap().contains("nombre de demandes"));
    assert!(kept.not_before_ms - now_ms() > 7_000_000.0);
}
#[test]
fn daily_closes_are_asked_once_after_midnight() {
    let mut kept = Kept::default();
    assert!(kept.due(Rhythm::Close));
    kept.settle(Ok(to_raw_value(&[1]).unwrap().into()));
    assert!(!kept.due(Rhythm::Close));
    kept.received_ms -= 86_400_000.0;
    assert!(kept.due(Rhythm::Close));
}
#[test]
fn answers_survive_a_restart() {
    let root = std::env::temp_dir().join(format!("orvane-officiel-{}", now_ns()));
    let hub = |root: &PathBuf| Official::new(root.clone()).0;
    let data = to_raw_value(&json!({"series": [{"key": "10Y"}]})).unwrap();
    hub(&root).save("rendements", &data).unwrap();
    let saved = hub(&root).saved("rendements").unwrap();
    assert_eq!(saved.data.get(), data.get());
    assert!(now_ms() - saved.received_ms < 10_000.0);
    // Écrit par une autre version : à relire à la source.
    std::fs::write(
        root.join("autre.json"),
        r#"{"format":0,"receivedMs":1,"data":[]}"#,
    )
    .unwrap();
    std::fs::write(root.join("coupé.json"), r#"{"format":1,"rec"#).unwrap();
    assert!(hub(&root).saved("autre").is_none());
    assert!(hub(&root).saved("coupé").is_none());
    std::fs::remove_dir_all(root).unwrap();
}
#[tokio::test]
async fn a_known_answer_is_not_sent_again() {
    let root = std::env::temp_dir().join(format!("orvane-connue-{}", now_ns()));
    let official = Official::new(root.clone());
    let data = to_raw_value(&[1]).unwrap();
    official.0.save("rendements", &data).unwrap();
    let first = official.ask(Query::Yields, 0.0).await;
    assert_eq!(first.data.unwrap().get(), "[1]");
    let second = official.ask(Query::Yields, first.received_ms).await;
    assert!(second.data.is_none());
    assert_eq!(second.received_ms, first.received_ms);
    std::fs::remove_dir_all(root).unwrap();
}
#[tokio::test]
async fn files_added_by_hand_are_read_and_never_asked() {
    let root = std::env::temp_dir().join(format!("orvane-donnes-{}", now_ns()));
    let official = Official::new(root.clone());
    let days = |page: &Page| {
        let data: Value = serde_json::from_str(page.data.as_ref().unwrap().get()).unwrap();
        data["shorts"]["days"].as_array().unwrap().len()
    };
    let none = official.ask(Query::Shorts, 0.0).await;
    assert_eq!((days(&none), none.error), (0, None));
    assert!(official.give("un autre fichier".into()).await.is_err());
    let text = "accountingYearMonthNumber|symbolCode|issueName|issuerServicesGroupExchangeCode|\
        marketClassCode|currentShortPositionQuantity|previousShortPositionQuantity|\
        stockSplitFlag|averageDailyVolumeQuantity|settlementDate\n\
        1|AAA|Une société|A|NYSE|2000000|1000000||500000|2026-11-30\n";
    // Une réponse se reconnaît à son heure, à la milliseconde.
    sleep(Duration::from_millis(3)).await;
    assert_eq!(official.give(text.into()).await, Ok(day(2026, 11, 30)));
    // La réponse d'avant est oubliée, et le fichier relu après un redémarrage.
    assert_eq!(
        days(&official.ask(Query::Shorts, none.received_ms).await),
        2
    );
    let again = Official::new(root.clone());
    assert_eq!(days(&again.ask(Query::Shorts, 0.0).await), 2);
    std::fs::remove_dir_all(root).unwrap();
}
#[test]
fn the_contact_goes_to_the_sec_and_nowhere_else() {
    let official = Official::new(std::env::temp_dir().join("orvane-contact"));
    let agent = |url: &str| official.0.agent(url);
    assert_eq!(agent("https://data.sec.gov/submissions/x.json"), None);
    official.sign("  Essai\nadresse d'essai \u{e9}");
    let named = Some("Orvane Essaiadresse d'essai ".to_owned());
    assert_eq!(agent("https://data.sec.gov/submissions/x.json"), named);
    assert_eq!(agent("https://www.sec.gov/files/x.json"), named);
    for other in [
        "https://api.worldbank.org/v2/x",
        "https://sec.gov.exemple.org/x",
        "https://exemple.org/www.sec.gov/x",
        "http://www.sec.gov/x",
    ] {
        assert_eq!(agent(other), None, "{other}");
    }
}
