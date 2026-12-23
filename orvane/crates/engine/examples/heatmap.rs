//! Mesure la relecture de l'enregistrement local et la préparation de la heatmap.
//!
//! `cargo run --release -p orvane-engine --example heatmap -- <dossier d'enregistrement> [secondes]`
//!
//! Les secondes laissent arriver les transactions de la journée. Le dossier est lu, et le direct s'y ajoute comme dans l'application.

use std::path::PathBuf;
use std::time::{Duration, Instant};

use orvane_core::now_ns;
use orvane_engine::{Engine, Recording, SYMBOLS, View};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = PathBuf::from(std::env::args().nth(1).ok_or("dossier attendu")?);
    let engine = Engine::start(root, Recording::default())?;
    let start = Instant::now();
    let now = now_ns() as f64 / 1e6;
    let ask = |symbol: &str, step: i64, low: f64, from: f64| {
        let json = format!(
            r#"{{"kind":"heat","symbol":"{symbol}","step":{step},"group":1,"low":{low},"rows":1024,
            "from":{from},"to":1e15,
            "dots":{{"step":{step},"group":1,"from":1e15,"strength":0}}}}"#
        );
        let view: View = serde_json::from_str(&json)?;
        let start = Instant::now();
        let bytes = engine.frame(&[view]);
        let took = start.elapsed();
        let numbers: Vec<f64> = bytes
            .as_chunks::<8>()
            .0
            .iter()
            .skip(6)
            .map(|b| f64::from_le_bytes(*b))
            .collect();
        Ok::<_, serde_json::Error>((numbers, took))
    };
    for symbol in SYMBOLS {
        loop {
            std::thread::sleep(Duration::from_millis(200));
            let (v, _) = ask(symbol, 1, 0.0, now)?;
            if v.get(6) == Some(&0.0) && v[8] > 0.0 || start.elapsed().as_secs() > 100 {
                break;
            }
        }
        println!("{symbol} : relu {:?} après l'ouverture", start.elapsed());
        for step in [1, 10, 60] {
            let (v, _) = ask(symbol, step, 0.0, now - 86_400_000.0)?;
            let low = v[8] - v[0] * 512.0;
            // Comme l'écran : toutes les colonnes d'une journée, par paquets.
            let (mut from, mut columns, mut known, mut worst) =
                (now - 86_400_000.0, 0, 0.0, Duration::ZERO);
            let begin = Instant::now();
            loop {
                let (v, took) = ask(symbol, step, low, from)?;
                worst = worst.max(took);
                let n = v[10] as usize;
                let width = 4 + v[3] as usize / 2;
                columns += n;
                known += v[11..11 + n * width]
                    .chunks(width)
                    .map(|c| c[3])
                    .sum::<f64>();
                if n < 96 {
                    break;
                }
                from = v[11 + (n - 1) * width] + step as f64 * 1000.0;
            }
            println!(
                "  pas {step} s : {columns} colonnes de 1024 lignes en {:?}, au pire {worst:?} par image ; {:.2} h connues",
                begin.elapsed(),
                known * step as f64 / 3600.0
            );
        }
    }
    // Bulles et absorptions de la journée, une fois tout l'historique reçu.
    let day = |symbol: &str, step: i64, strength: f64| {
        let json = format!(
            r#"{{"kind":"heat","symbol":"{symbol}","step":1,"group":1,"low":0,"rows":2,"from":1e15,"to":1e15,
            "dots":{{"step":{step},"group":1,"from":{},"strength":{strength}}}}}"#,
            now - 86_400_000.0
        );
        let view: View = serde_json::from_str(&json)?;
        let start = Instant::now();
        let bytes = engine.frame(&[view]);
        let took = start.elapsed();
        let v = bytes.as_chunks::<8>().0.iter().skip(6);
        let v: Vec<f64> = v.map(|b| f64::from_le_bytes(*b)).collect();
        // Les bulles suivent l'en-tête et le carnet du moment.
        let at = 11 + 1;
        let bubbles = v[at + 2] as usize;
        let found = v[at + 3 + bubbles * 4] as usize;
        Ok::<_, serde_json::Error>((bubbles, found, took))
    };
    let wait = std::env::args().nth(2).map_or(Ok(0), |s| s.parse())?;
    std::thread::sleep(Duration::from_secs(wait).saturating_sub(start.elapsed()));
    for symbol in SYMBOLS {
        for step in [1, 10, 600] {
            let (n, _, took) = day(symbol, step, 0.0)?;
            println!("{symbol} : bulles de {step} s sur la journée : {n} en {took:?}");
        }
        for strength in [3.0, 5.0, 8.0, 12.0] {
            let (_, n, took) = day(symbol, 600, strength)?;
            println!("{symbol} : {n} absorptions de force {strength} en {took:?}");
        }
    }
    println!(
        "mémoire : {:?}",
        serde_json::to_value(engine.status())?["memoryBytes"]
    );
    engine.stop();
    Ok(())
}
