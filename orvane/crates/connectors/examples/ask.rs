//! Pose une ou plusieurs questions au connecteur et dit ce qu'il a reçu.
//!
//! `cargo run --release -p orvane-connectors --example ask -- '{"kind":"fear"}' '{"kind":"network","chain":"btc"}'`

use std::time::{Duration, Instant};

use orvane_connectors::official::{Official, Query};
use serde_json::Value;

type Failure = Box<dyn std::error::Error>;

/// Forme d'une réponse : tailles des listes, premiers éléments, sur `depth` niveaux.
fn shape(v: &Value, depth: usize) -> String {
    let cut = |s: String| s.chars().take(160).collect::<String>();
    match v {
        Value::Array(list) if depth > 0 => {
            let first = list.first().map_or(String::new(), |f| shape(f, depth - 1));
            format!("[{} × {first}]", list.len())
        }
        Value::Object(o) if depth > 0 => {
            let parts: Vec<_> = o
                .iter()
                .map(|(k, v)| format!("{k}: {}", shape(v, depth - 1)))
                .collect();
            format!("{{{}}}", parts.join(", "))
        }
        other => cut(other.to_string()),
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Failure> {
    let root = std::env::temp_dir().join(format!("orvane-questions-{}", std::process::id()));
    let official = Official::new(root.clone());
    for text in std::env::args().skip(1) {
        let query: Query = serde_json::from_str(&text)?;
        let start = Instant::now();
        let page = loop {
            let page = official.ask(query.clone(), -1.0).await;
            if !page.pending || start.elapsed() > Duration::from_secs(60) {
                break page;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        };
        let size = page.data.as_ref().map_or(0, |d| d.get().len());
        println!(
            "{text} : {:.1?}, {size} octets, erreur {:?}",
            start.elapsed(),
            page.error
        );
        if let Some(data) = page.data {
            // ORVANE_REPONSES : dossier où garder les réponses entières.
            if let Ok(folder) = std::env::var("ORVANE_REPONSES") {
                let name: String = text.chars().filter(|c| c.is_alphanumeric()).collect();
                std::fs::write(format!("{folder}/{name}.json"), data.get())?;
            }
            println!("   {}", shape(&serde_json::from_str(data.get())?, 4));
        }
    }
    let _ = std::fs::remove_dir_all(root);
    Ok(())
}
