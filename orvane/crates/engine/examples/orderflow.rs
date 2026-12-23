//! Compare l'order flow à la bourse, sur la journée réelle en cours.
//!
//! `cargo run --release -p orvane-engine --example orderflow -- <secondes au plus>`
//!
//! - attend que les transactions du jour soient relues ;
//! - compare chaque minute complète (volumes, delta, nombre, o, h, l, c) à la barre
//!   officielle de la bourse, reçue par un autre chemin ;
//! - compare le VWAP du jour calculé par transaction à celui des barres ;
//! - mesure la durée de chaque vue.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use orvane_core::now_ns;
use orvane_engine::{Engine, Recording, SYMBOLS, View};

const DAY_MS: f64 = 86_400_000.0;

fn view(json: String) -> Result<View, serde_json::Error> {
    serde_json::from_str(&json)
}
/// Contenu d'une seule vue, et durée de sa préparation.
fn ask(engine: &Engine, json: String) -> Result<(Vec<f64>, Duration), serde_json::Error> {
    let v = view(json)?;
    let start = Instant::now();
    let bytes = engine.frame(&[v]);
    let took = start.elapsed();
    let mut numbers = bytes
        .as_chunks::<8>()
        .0
        .iter()
        .map(|b| f64::from_le_bytes(*b));
    Ok((numbers.by_ref().skip(6).collect(), took))
}
fn flow(symbol: &str, interval: &str, from: f64, revision: f64, group: i64) -> String {
    format!(
        r#"{{"kind":"flow","symbol":"{symbol}","interval":"{interval}","from":{from},"to":1e15,
        "revision":{revision},"group":{group},"ratio":3,"minimum":-1,"stack":3,"area":70,
        "orders":{{"epoch":-1,"after":0,"minimum":100000}}}}"#
    )
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let seconds: u64 = std::env::args().nth(1).map_or(Ok(300), |s| s.parse())?;
    let dir = std::env::temp_dir().join(format!("orvane-orderflow-{}", std::process::id()));
    let engine = Engine::start(dir.clone(), Recording::default())?;
    let start = Instant::now();
    let midnight = (now_ns() as f64 / 1e6 / DAY_MS).floor() * DAY_MS;
    let mut ready = HashMap::new();
    while ready.len() < SYMBOLS.len() && start.elapsed().as_secs() < seconds {
        std::thread::sleep(Duration::from_secs(1));
        for s in SYMBOLS {
            let (v, _) = ask(&engine, flow(s, "1h", 1e14, 0.0, 1000))?;
            if v.get(1).is_some_and(|since| *since < midnight) {
                ready.entry(s).or_insert_with(|| start.elapsed());
            }
        }
    }
    let mut bad = 0;
    for s in SYMBOLS {
        println!("{s} : journée relue en {:?}", ready.get(s));
        let bars = format!(
            r#"{{"kind":"graph","symbol":"{s}","interval":"1m","epoch":-1,"from":0,"anchor":1}}"#
        );
        let (graph, graph_time) = ask(&engine, bars)?;
        // Époque et « tout », puis dix nombres par barre.
        let bars = &graph[2..];
        let official: HashMap<u64, &[f64]> = bars.chunks(10).map(|b| (b[0] as u64, b)).collect();
        let (v, all_time) = ask(&engine, flow(s, "1m", midnight, 0.0, 1))?;
        let (mut at, mut same, mut skipped, mut cells) = (3, 0, 0, 0);
        for _ in 0..v[2] as usize {
            let (b, n) = (&v[at..at + 16], v[at + 1] as usize);
            let inside = &v[at + 16..at + 16 + 4 * n];
            at += 16 + 4 * n;
            cells += n;
            let total = |k: usize| inside.chunks(4).map(|c| c[k]).sum::<f64>();
            let ours = [b[3], b[4], b[5], b[6], total(0), total(1), total(2)];
            match official.get(&(b[0] as u64)) {
                Some(o) if b[2] as u64 & 1 == 1 && o[1..8] == ours => same += 1,
                Some(o) if b[2] as u64 & 1 == 1 => {
                    bad += 1;
                    println!("  écart à {} : bourse {:?}, ici {ours:?}", b[0], &o[1..8]);
                }
                _ => skipped += 1,
            }
        }
        println!(
            "  minutes identiques : {same} ; sans barre officielle ou incomplètes : {skipped}"
        );
        let last = bars.chunks(10).last().ok_or("aucune barre")?;
        let profile =
            format!(r#"{{"kind":"profile","symbol":"{s}","span":"day","rows":200,"area":70}}"#);
        let (p, profile_time) = ask(&engine, profile)?;
        println!(
            "  VWAP du jour : barres {:.6}, transactions {:.6} ticks",
            last[8], p[9]
        );
        println!("  écart type : {:.6} et {:.6} ticks", last[9], p[10]);
        let (_, tail_time) = ask(&engine, flow(s, "1m", midnight, v[0], 100))?;
        let (_, day_time) = ask(&engine, flow(s, "1d", midnight, 0.0, 100))?;
        println!(
            "  {cells} cellules d'un tick ; durées : journée footprint {all_time:?}, suite {tail_time:?}, barre 1d {day_time:?}, profil {profile_time:?}, graphique {graph_time:?}"
        );
    }
    let status = engine.status();
    println!("{}", serde_json::to_string(&status)?);
    engine.stop();
    std::fs::remove_dir_all(dir)?;
    if bad > 0 || ready.len() < SYMBOLS.len() {
        return Err("order flow non conforme ou incomplet".into());
    }
    Ok(())
}
