//! Prépare un enregistrement de 24 heures en répétant de vrais enregistrements plus courts,
//! pour mesurer la heatmap d'une journée sans attendre un jour.
//!
//! `cargo run --release -p orvane-recorder --example repeat -- <sortie> <dossier>...`
//!
//! Les carnets sont réels, mais décalés dans le temps : la sortie sert à mesurer des durées,
//! jamais à lire un marché.

use std::path::{Path, PathBuf};

use orvane_connectors::binance;
use orvane_core::{Event, Instrument, now_ns};
use orvane_recorder::{Recorder, list, read_book, usage};

type AnyError = Box<dyn std::error::Error>;
const HOUR_NS: i64 = 3_600_000_000_000;

fn read(root: &Path, i: &Instrument) -> Result<Vec<Event>, AnyError> {
    let mut all = Vec::new();
    for path in list(root, i, "book")? {
        all.extend(read_book(&path, i)?);
    }
    Ok(all)
}

fn time(e: &Event) -> i64 {
    match e {
        Event::BookSnapshot(s) => s.meta.ts_received_ns,
        Event::BookDelta(d) => d.meta.ts_received_ns,
        _ => 0,
    }
}

fn moved(e: &Event, by: i64) -> Event {
    let mut e = e.clone();
    let meta = match &mut e {
        Event::BookSnapshot(s) => &mut s.meta,
        Event::BookDelta(d) => &mut d.meta,
        _ => return e,
    };
    meta.ts_exchange_ns += by;
    meta.ts_received_ns += by;
    e
}

#[tokio::main]
async fn main() -> Result<(), AnyError> {
    let mut args = std::env::args().skip(1).map(PathBuf::from);
    let out = args.next().ok_or("dossier de sortie attendu")?;
    if out.exists() {
        return Err("le dossier de sortie existe déjà".into());
    }
    let sources: Vec<PathBuf> = args.collect();
    let http = orvane_connectors::client()?;
    let instruments = binance::instruments(&http, &["BTCUSDT", "ETHUSDT"]).await?;
    let until = now_ns();
    for i in &instruments {
        let parts: Vec<_> = sources
            .iter()
            .map(|s| read(s, i))
            .collect::<Result<_, _>>()?;
        let mut at = until - 24 * HOUR_NS;
        for events in parts.iter().cycle() {
            let (Some(first), Some(last)) = (events.first(), events.last()) else {
                return Err("enregistrement vide".into());
            };
            let by = at - time(first);
            let mut recorder = Recorder::new(&out, std::slice::from_ref(i));
            for e in events.iter().take_while(|e| time(e) + by < until) {
                let e = moved(e, by);
                recorder.record(&e, time(&e))?;
            }
            recorder.flush()?;
            at = time(last) + by + 1_000_000_000;
            if at >= until {
                break;
            }
        }
    }
    println!("24 h préparées, {} Mo", usage(&out)? / 1_000_000);
    Ok(())
}
