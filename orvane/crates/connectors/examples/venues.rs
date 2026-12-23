//! Interroge chaque plateforme de contrats et dit ce qu'elle a répondu.
//!
//! `cargo run --release -p orvane-connectors --example venues -- BTC`

use std::time::{Duration, Instant};

use orvane_connectors::official::{Official, Place, Query};
use orvane_connectors::quotes::{Quotes, Venue};
use serde_json::Value;

type Failure = Box<dyn std::error::Error>;

/// Nombre de lignes, puis un exemple écourté.
fn summary(data: &Value) -> String {
    let list = data.as_object().and_then(|o| o.values().next());
    let Some(list) = list.and_then(Value::as_array) else {
        return "rien".into();
    };
    let one = |v: &Value| -> String {
        let text = match v.get("key") {
            Some(key) => format!("{key} × {}", v["ms"].as_array().map_or(0, Vec::len)),
            None => v.to_string(),
        };
        text.chars().take(230).collect()
    };
    let shown: Vec<_> = if list.iter().all(|v| v.get("ms").is_some()) {
        list.iter().map(one).collect()
    } else {
        list.iter().take(1).map(one).collect()
    };
    format!("{} lignes · {}", list.len(), shown.join(" ; "))
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Failure> {
    let coin = std::env::args().nth(1).unwrap_or_else(|| "BTC".into());
    let quotes = Quotes::default();
    for venue in [Venue::Okx, Venue::Hyperliquid] {
        let start = Instant::now();
        let mut board = quotes.ask(venue, 0);
        while board.quotes.is_empty() && start.elapsed() < Duration::from_secs(15) {
            tokio::time::sleep(Duration::from_millis(100)).await;
            board = quotes.ask(venue, 0);
        }
        let first = start.elapsed();
        tokio::time::sleep(Duration::from_secs(6)).await;
        let next = quotes.ask(venue, board.rank);
        println!(
            "cours {venue:?} : {} en {first:.1?}, {} changés en 6 s, erreur {:?}",
            board.quotes.len(),
            next.quotes.len(),
            next.error
        );
    }

    let root = std::env::temp_dir().join(format!("orvane-plateformes-{}", std::process::id()));
    let official = Official::new(root.clone());
    let name = || coin.clone();
    let queries = [
        Query::Contracts { venue: Place::Okx },
        Query::Contracts {
            venue: Place::Hyperliquid,
        },
        Query::Derivatives { venue: Place::Okx },
        Query::Derivatives {
            venue: Place::Hyperliquid,
        },
        Query::Derivatives {
            venue: Place::Kraken,
        },
        Query::Derivatives {
            venue: Place::Deribit,
        },
        Query::Predicted,
        Query::Interest { coin: name() },
        Query::Ratio { coin: name() },
        Query::Fundings { coin: name() },
        Query::Flows { coin: name() },
        Query::Basis { coin: name() },
        Query::Spots,
        Query::Depths { coin: name() },
        Query::Premium,
    ];
    for query in queries {
        let start = Instant::now();
        let mut page = official.ask(query.clone(), -1.0).await;
        while page.data.is_none() && page.error.is_none() {
            tokio::time::sleep(Duration::from_millis(100)).await;
            page = official.ask(query.clone(), -1.0).await;
        }
        let time = start.elapsed();
        match (page.data, page.error) {
            (Some(data), _) => {
                let value: Value = serde_json::from_str(data.get())?;
                let size = data.get().len() / 1000;
                println!("{query:?} : {time:.1?}, {size} ko, {}", summary(&value));
            }
            (None, error) => println!("{query:?} : ÉCHEC {error:?}"),
        }
    }
    std::fs::remove_dir_all(root)?;
    Ok(())
}
