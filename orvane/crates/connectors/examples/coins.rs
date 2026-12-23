//! Lit toutes les paires de Binance, leurs cours en direct et CoinGecko, puis mesure.
//!
//! `cargo run --release -p orvane-connectors --example coins`

use std::time::{Duration, Instant};

use orvane_connectors::official::{Official, Query};
use orvane_connectors::quotes::{Quotes, Venue};
use serde_json::Value;

type Failure = Box<dyn std::error::Error>;

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Failure> {
    let root = std::env::temp_dir().join(format!("orvane-paires-{}", std::process::id()));
    let official = Official::new(root.clone());
    let quotes = Quotes::default();

    let start = Instant::now();
    let mut board = quotes.ask(Venue::Binance, 0);
    while board.quotes.is_empty() && start.elapsed() < Duration::from_secs(20) {
        tokio::time::sleep(Duration::from_millis(100)).await;
        board = quotes.ask(Venue::Binance, 0);
    }
    let first = start.elapsed();
    println!(
        "{} cours en {first:.1?}, erreur : {:?}",
        board.quotes.len(),
        board.error
    );
    for _ in 0..5 {
        tokio::time::sleep(Duration::from_secs(1)).await;
        let next = quotes.ask(Venue::Binance, board.rank);
        println!("  {} changés, rang {}", next.quotes.len(), next.rank);
        board.rank = next.rank;
    }

    let mut queries = vec![("paires", Query::Pairs), ("capitalisations", Query::Coins)];
    queries.push((
        "historique",
        Query::Tracks {
            venue: Venue::Binance,
        },
    ));
    for (name, query) in queries {
        let start = Instant::now();
        let mut page = official.ask(query.clone(), -1.0).await;
        while page.data.is_none() && page.error.is_none() {
            tokio::time::sleep(Duration::from_millis(500)).await;
            page = official.ask(query.clone(), -1.0).await;
        }
        let Some(data) = page.data else {
            println!("{name} : {:?}", page.error);
            continue;
        };
        let value: Value = serde_json::from_str(data.get())?;
        let list = value.as_object().and_then(|o| o.values().next());
        let count = list.and_then(|l| l.as_array().or_else(|| l.get("list")?.as_array()));
        println!(
            "{name} : {} lignes, {:.1} Mo, {:.1?}",
            count.map_or(0, Vec::len),
            data.get().len() as f64 / 1e6,
            start.elapsed()
        );
    }
    println!("gardé dans {}", root.display());
    Ok(())
}
