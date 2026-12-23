//! Débit du moteur complet (carnet, barres, enregistrement) sur des événements
//! fabriqués pour cette mesure. Ce ne sont pas des données de marché.
//!
//! `cargo run --release -p orvane-engine --example throughput -- <dossier vide>`

use std::path::PathBuf;
use std::time::Instant;

use orvane_core::{
    Aggressor, BookDelta, BookSnapshot, ConnectionState, Event, Instrument, InstrumentId, Level,
    Meta, Price, Qty, Quality, Scale, Source, Trade, now_ns,
};
use orvane_engine::{Engine, Recording, View};

const EVENTS: u64 = 4_000_000;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = PathBuf::from(std::env::args().nth(1).ok_or("dossier ?")?);
    let (tx, rx) = crossbeam_channel::bounded(65_536);
    let (resync, _wanted) = tokio::sync::mpsc::unbounded_channel();
    let engine = Engine::run(rx, resync, root, Recording::default())?;
    let id = InstrumentId(0);
    let meta = |sequence| Meta {
        instrument: id,
        source: Source::BinanceSpot,
        ts_exchange_ns: now_ns(),
        ts_received_ns: now_ns(),
        sequence,
        quality: Quality::Live,
    };
    let level = |price: i64, qty: i64| Level {
        price: Price(price),
        qty: Qty(qty),
    };
    tx.send(Event::Instruments(vec![Instrument {
        id,
        source: Source::BinanceSpot,
        symbol: "BTCUSDT".into(),
        price: Scale::from_step("0.01")?,
        qty: Scale::from_step("0.00001")?,
        coarse: 1,
    }]))?;
    tx.send(Event::Connection(
        Source::BinanceSpot,
        ConnectionState::Live,
    ))?;
    tx.send(Event::BookSnapshot(BookSnapshot {
        meta: meta(0),
        bids: (0..5000).map(|n| level(1_000_000 - n, 100 + n)).collect(),
        asks: (0..5000).map(|n| level(1_000_001 + n, 100 + n)).collect(),
    }))?;
    let start = Instant::now();
    let mut frames = Vec::new();
    for n in 1..=EVENTS {
        let k = n as i64;
        tx.send(if n % 2 == 0 {
            Event::Trade(Trade {
                meta: meta(n / 2),
                price: Price(1_000_000 + k / 2 % 7),
                qty: Qty(1 + k % 1000),
                aggressor: if n % 4 == 0 {
                    Aggressor::Buy
                } else {
                    Aggressor::Sell
                },
            })
        } else {
            Event::BookDelta(BookDelta {
                meta: meta(n / 2 + 1),
                first_sequence: n / 2 + 1,
                bids: (0..4)
                    .map(|j| level(999_990 - (k * 7 + j) % 900, k % 500))
                    .collect(),
                asks: (0..4)
                    .map(|j| level(1_000_010 + (k * 7 + j) % 900, k % 500))
                    .collect(),
            })
        })?;
        // Une image d'état demandée régulièrement, comme le fait l'interface.
        if n % 4000 == 0 {
            let t = Instant::now();
            let view = View::Dom {
                symbol: "BTCUSDT".into(),
                rows: 60,
                group: 10,
                top: None,
            };
            std::hint::black_box(engine.frame(&[view]));
            frames.push(t.elapsed().as_secs_f64() * 1000.0);
        }
    }
    engine.stop();
    let seconds = start.elapsed().as_secs_f64();
    let status = engine.status();
    frames.sort_by(f64::total_cmp);
    println!(
        "{EVENTS} événements en {seconds:.1} s, écriture comprise : {:.0} événements/s",
        EVENTS as f64 / seconds
    );
    println!(
        "image d'état : médiane {:.2} ms, p99 {:.2} ms",
        frames[frames.len() / 2],
        frames[frames.len() * 99 / 100]
    );
    println!("enregistrement : {:?}", status.recording_status());
    Ok(())
}
