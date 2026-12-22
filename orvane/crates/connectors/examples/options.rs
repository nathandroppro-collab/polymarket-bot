//! Lit les options réelles de Deribit et contrôle leur cohérence.
//!
//! `cargo run --release -p orvane-connectors --example options`

use std::collections::HashSet;
use std::time::{Duration, Instant};

use orvane_connectors::deribit::{Answer, Currency, Deribit, Query};

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let deribit = Deribit::default();
    for currency in [Currency::Btc, Currency::Eth] {
        let start = Instant::now();
        let Answer::Chain(c) = deribit.ask(Query::Chain { currency }).await else {
            return Err("chaîne attendue".into());
        };
        let c = &c.data;
        println!(
            "{currency:?} : {} contrats en {:?}, indice {}, {} ouverts",
            c.contracts.len(),
            start.elapsed(),
            c.index,
            c.contracts.iter().map(|c| c.open).sum::<f64>()
        );
        let start = Instant::now();
        let Answer::Trades(t) = deribit.ask(Query::Trades { currency, after: 0 }).await else {
            return Err("transactions attendues".into());
        };
        let last = t.data.prints.iter().map(|p| p.order).max().unwrap_or(0);
        println!(
            "  {} transactions en {:?}, depuis {:.1} h, {} de blocs, erreur {:?}",
            t.data.prints.len(),
            start.elapsed(),
            (t.received_ms - t.data.since) / 3.6e6,
            t.data.prints.iter().filter(|p| p.block).count(),
            t.error
        );
        let orders: HashSet<_> = t.data.prints.iter().map(|p| p.order).collect();
        assert_eq!(orders.len(), t.data.prints.len());
        tokio::time::sleep(Duration::from_secs(20)).await;
        let after = last;
        let Answer::Trades(t) = deribit.ask(Query::Trades { currency, after }).await else {
            return Err("transactions attendues".into());
        };
        println!(
            "  {} nouvelles en 20 s, erreur {:?}",
            t.data.prints.len(),
            t.error
        );
        assert!(t.data.prints.iter().all(|p| p.order > last));
        let Answer::Past(p) = deribit.ask(Query::Past { currency }).await else {
            return Err("historique attendu".into());
        };
        println!(
            "  historique : {} jours et {} heures de DVOL, {} clôtures, erreur {:?}",
            p.data.index_days.len(),
            p.data.index_hours.len(),
            p.data.closes.len(),
            p.error
        );
    }
    Ok(())
}
