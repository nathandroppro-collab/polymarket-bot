//! Temps d'ouverture, de saut et débit d'un replay, sans réseau.
//!
//! `cargo run --release -p orvane-engine --example replay -- <dossier du marché> <heure UTC en secondes>`

use std::time::{Duration, Instant};

use orvane_engine::{Control, Engine, Recording};
use serde_json::{Value, json};

type Failure = Box<dyn std::error::Error>;

fn main() -> Result<(), Failure> {
    let mut args = std::env::args().skip(1);
    let root = args.next().ok_or("dossier attendu")?;
    let at: f64 = args.next().ok_or("heure attendue")?.parse()?;
    let (_tx, events) = crossbeam_channel::bounded(1);
    let (resync, _wanted) = tokio::sync::mpsc::unbounded_channel();
    let config = Recording {
        enabled: false,
        ..Recording::default()
    };
    let engine = Engine::run(events, resync, root.into(), config)?;
    for s in engine.sessions() {
        println!("{}", serde_json::to_string(&s)?);
    }
    let ask = |control: Value| -> Result<Value, Failure> {
        let wanted: Control = serde_json::from_value(control)?;
        let start = Instant::now();
        engine.replay(Some(wanted));
        // Une demande est faite quand le fil du replay a répondu à la suivante.
        std::thread::sleep(Duration::from_millis(2));
        loop {
            let s = serde_json::to_value(engine.replay(None))?;
            if s["isLoading"] == false {
                println!("  {:.0?}, {s}", start.elapsed());
                return Ok(s);
            }
            std::thread::sleep(Duration::from_millis(1));
        }
    };
    println!("Ouverture");
    ask(json!({ "kind": "open", "at": at * 1000.0 }))?;
    println!("Retour d'une minute");
    ask(json!({ "kind": "seek", "at": at * 1000.0 - 60_000.0 }))?;
    println!("Saut d'une heure");
    ask(json!({ "kind": "seek", "at": at * 1000.0 + 3_600_000.0 }))?;
    for speed in [1.0, 100.0] {
        println!("Vitesse {speed}, pendant cinq secondes");
        ask(json!({ "kind": "speed", "speed": speed }))?;
        let before = ask(json!({ "kind": "play" }))?["nowMs"].as_f64();
        std::thread::sleep(Duration::from_secs(5));
        let after = ask(json!({ "kind": "pause" }))?["nowMs"].as_f64();
        println!(
            "  {:?} s rejouées",
            after.zip(before).map(|(a, b)| (a - b) / 1000.0)
        );
    }
    let status = serde_json::to_value(engine.status())?;
    println!("Mémoire : {} octets", status["memoryBytes"]);
    engine.stop();
    Ok(())
}
