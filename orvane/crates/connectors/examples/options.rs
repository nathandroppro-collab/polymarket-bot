//! Lit les options réelles de Deribit et contrôle leur cohérence.
//!
//! `cargo run --release -p orvane-connectors --example options`

use std::collections::HashSet;
use std::time::{Duration, Instant};

use orvane_connectors::deribit::{Answer, Chain, Currency, Deribit, Prints, Query, Reply};
use tokio::time::sleep;

type Failure = Box<dyn std::error::Error>;

async fn chain(deribit: &Deribit, currency: Currency) -> Result<Reply<Chain>, Failure> {
    match deribit.ask(Query::Chain { currency }).await {
        Answer::Chain(c) => Ok(c),
        _ => Err("chaîne attendue".into()),
    }
}
/// Attend que la période complète soit lue.
async fn trades(
    deribit: &Deribit,
    currency: Currency,
    after: u64,
) -> Result<Reply<Prints>, Failure> {
    for _ in 0..200 {
        match deribit.ask(Query::Trades { currency, after }).await {
            Answer::Trades(t) if t.received_ms > 0.0 => return Ok(t),
            Answer::Trades(_) => sleep(Duration::from_millis(100)).await,
            _ => return Err("transactions attendues".into()),
        }
    }
    Err("aucune transaction après 20 s".into())
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Failure> {
    let deribit = Deribit::default();
    for currency in [Currency::Btc, Currency::Eth] {
        let start = Instant::now();
        let first = chain(&deribit, currency).await?;
        println!(
            "{currency:?} : {} contrats en {:?}, indice {}, {} ouverts",
            first.data.contracts.len(),
            start.elapsed(),
            first.data.index,
            first.data.contracts.iter().map(|c| c.open).sum::<f64>()
        );
        let start = Instant::now();
        let day = trades(&deribit, currency, 0).await?;
        let last = day.data.last;
        println!(
            "  {} transactions en {:?}, depuis {:.1} h, {} de blocs, erreur {:?}",
            day.data.prints.len(),
            start.elapsed(),
            (day.received_ms - day.data.since) / 3.6e6,
            day.data.prints.iter().filter(|p| p.block).count(),
            day.error
        );
        let orders: HashSet<_> = day.data.prints.iter().map(|p| p.order).collect();
        assert_eq!(orders.len(), day.data.prints.len());

        // Entre deux instantanés, les prix de référence viennent du flux.
        sleep(Duration::from_secs(10)).await;
        let next = chain(&deribit, currency).await?;
        assert_eq!(next.received_ms, first.received_ms);
        let pairs = || first.data.contracts.iter().zip(&next.data.contracts);
        let moved = pairs().filter(|(a, b)| a.mark != b.mark).count();
        let widest = pairs()
            .filter(|(a, _)| a.mark > 0.01)
            .map(|(a, b)| (b.iv / a.iv - 1.0).abs())
            .fold(0.0, f64::max);
        println!(
            "  en 10 s : {moved} prix de référence changés, indice {}, volatilité au plus {:.1} %",
            next.data.index,
            widest * 100.0
        );
        assert!(moved > 0);
        // La volatilité du flux est bien dans la même unité que celle de l'instantané.
        assert!(widest < 0.2);

        sleep(Duration::from_secs(12)).await;
        let new = trades(&deribit, currency, last).await?;
        println!(
            "  {} nouvelles en 22 s, erreur {:?}",
            new.data.prints.len(),
            new.error
        );
        assert!(new.data.prints.iter().all(|p| p.order > last));
        assert!(new.received_ms > day.received_ms);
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
