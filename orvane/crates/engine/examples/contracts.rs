//! Ouvre des contrats perpétuels d'OKX dans le moteur et dit ce qu'il en connaît.
//!
//! `cargo run --release -p orvane-engine --example contracts -- 60 XAU-USDT-SWAP CL-USDT-SWAP`

use std::time::{Duration, Instant};

use orvane_core::Interval;
use orvane_engine::{Engine, View};

type Failure = Box<dyn std::error::Error>;

fn read(engine: &Engine, view: View) -> Vec<f64> {
    let bytes = engine.frame(&[view]);
    let (numbers, _) = bytes.as_chunks::<8>();
    numbers.iter().map(|b| f64::from_le_bytes(*b)).collect()
}

fn main() -> Result<(), Failure> {
    let mut args = std::env::args().skip(1);
    let seconds: u64 = args.next().ok_or("durée en secondes attendue")?.parse()?;
    let symbols: Vec<String> = args.collect();
    let root = std::env::temp_dir().join(format!("orvane-contrats-{}", std::process::id()));
    let engine = Engine::start(root.join("marche"), orvane_engine::Recording::default())?;
    let start = Instant::now();
    let mut first = vec![None; symbols.len()];
    while start.elapsed() < Duration::from_secs(seconds) {
        for (s, first) in symbols.iter().zip(&mut first) {
            let dom = View::Dom {
                symbol: s.clone(),
                rows: 10,
                group: 1,
                top: None,
            };
            if first.is_none() && read(&engine, dom).len() > 20 {
                *first = Some(start.elapsed());
            }
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    for (s, first) in symbols.iter().zip(first) {
        println!("{s} : carnet affiché après {first:.1?}");
        for interval in Interval::ALL {
            let graph = View::Graph {
                symbol: s.clone(),
                interval: interval.code().into(),
                epoch: -1.0,
                from: 0.0,
                anchor: 1.0,
            };
            // En-tête d'image, en-tête de vue, puis `[époque, tout]` et dix nombres par barre.
            let all = read(&engine, graph);
            let (bars, _) = all[all.len() % 10..].as_chunks::<10>();
            let split = bars.iter().filter(|b| !b[6].is_nan()).count();
            println!(
                "  {:>3} : {} barres, dont {split} avec achats et ventes ; dernière {:?}",
                interval.code(),
                bars.len(),
                bars.last()
            );
        }
    }
    println!("{}", serde_json::to_string_pretty(&engine.status())?);
    engine.stop();
    std::fs::remove_dir_all(root)?;
    Ok(())
}
