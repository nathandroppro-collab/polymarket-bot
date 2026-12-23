//! Paires et contrats ouverts à la demande. Chacun a sa liaison, son calcul et son état ; il se
//! ferme seul quand plus aucun panneau ne le lit. Ils ne sont pas enregistrés sur le disque.

use std::collections::HashMap;
use std::ops::RangeInclusive;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crossbeam_channel::{Receiver, RecvTimeoutError, bounded};
use orvane_connectors::{binance, hyperliquid, okx};
use orvane_core::{Event, InstrumentId, Source};
use tokio::sync::mpsc::{self, UnboundedSender};

use crate::trading::Trading;
use crate::{BATCH, CALM_SILENCE, State, lock};

/// Paires ouvertes en même temps, en plus de celles qui sont enregistrées : les alertes et le
/// compte simulé en tiennent chacun quatre au plus, les écrans gardent le reste.
pub const MOST: usize = 16;
/// Une paire reste prête ce temps après la dernière lecture.
const KEEP: Duration = Duration::from_secs(180);
/// Lue plus récemment, une paire ne laisse pas sa place.
const BUSY: Duration = Duration::from_secs(5);
const QUEUE: usize = 16_384;

struct Extra {
    state: Arc<Mutex<State>>,
    read: Arc<Mutex<Instant>>,
    closed: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct Extras {
    open: Mutex<HashMap<String, Extra>>,
    /// Un moteur alimenté à la main n'ouvre aucune liaison.
    allowed: bool,
    /// Compte simulé qui suit ces marchés.
    trading: Option<Trading>,
}

/// Bourse d'un nom, s'il peut en être un et aller dans une adresse.
pub fn source_of(symbol: &str) -> Option<Source> {
    let plain = |t: &str, extra: char, sizes: RangeInclusive<usize>| {
        sizes.contains(&t.chars().count()) && t.chars().all(|c| c.is_alphanumeric() || c == extra)
    };
    // « XAU-USDT-SWAP » chez OKX, « xyz:SP500 » chez Hyperliquid.
    if let Some(name) = symbol.strip_suffix("-SWAP") {
        plain(name, '-', 5..=24).then_some(Source::OkxSwap)
    } else if let Some((market, name)) = symbol.split_once(':') {
        let is_known = matches!(market, "hl" | "xyz") && plain(name, '_', 1..=20);
        is_known.then_some(Source::HyperliquidPerp)
    } else {
        // Binance a quelques noms en chinois.
        plain(symbol, 'A', 5..=24).then_some(Source::BinanceSpot)
    }
}

impl Extras {
    pub fn new(trading: Trading) -> Self {
        Self {
            allowed: true,
            trading: Some(trading),
            ..Self::default()
        }
    }

    /// État de cette paire, ouverte au besoin. `None` : nom impossible, ou plus de place.
    pub fn get(&self, symbol: &str) -> Option<Arc<Mutex<State>>> {
        let mut open = lock(&self.open);
        open.retain(|_, e| !e.closed.load(Ordering::Relaxed));
        if let Some(e) = open.get(symbol) {
            *lock(&e.read) = Instant::now();
            return Some(Arc::clone(&e.state));
        }
        let source = source_of(symbol).filter(|_| self.allowed)?;
        if open.len() >= MOST {
            let age = |e: &Extra| lock(&e.read).elapsed();
            let oldest = open.iter().max_by_key(|(_, e)| age(e))?;
            if age(oldest.1) < BUSY {
                return None;
            }
            let name = oldest.0.clone();
            if let Some(e) = open.remove(&name) {
                e.closed.store(true, Ordering::Relaxed);
            }
        }
        let extra = start(symbol.to_owned(), source, self.trading.clone()).ok()?;
        let state = Arc::clone(&extra.state);
        open.insert(symbol.to_owned(), extra);
        Some(state)
    }

    /// Paires encore ouvertes, dans l'ordre alphabétique.
    pub fn each(&self, mut f: impl FnMut(&str, &State)) {
        let open = lock(&self.open);
        let mut names: Vec<_> = open
            .iter()
            .filter(|(_, e)| !e.closed.load(Ordering::Relaxed))
            .collect();
        names.sort_unstable_by_key(|(name, _)| *name);
        for (name, e) in names {
            f(name, &lock(&e.state));
        }
    }

    pub fn stop(&self) {
        for e in lock(&self.open).values() {
            e.closed.store(true, Ordering::Relaxed);
        }
    }
}

fn start(symbol: String, source: Source, trading: Option<Trading>) -> std::io::Result<Extra> {
    let (tx, events) = bounded(QUEUE);
    let (resync, wanted) = mpsc::unbounded_channel();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let extra = Extra {
        state: Arc::new(Mutex::new(State {
            trading,
            ..State::new(CALM_SILENCE)
        })),
        read: Arc::new(Mutex::new(Instant::now())),
        closed: Arc::new(AtomicBool::new(false)),
    };
    let (state, read, closed) = (
        Arc::clone(&extra.state),
        Arc::clone(&extra.read),
        Arc::clone(&extra.closed),
    );
    let name = symbol.to_lowercase();
    // Ce fil s'arrête seul quand le suivant ne lit plus.
    std::thread::Builder::new().name(name).spawn(move || {
        let Ok(http) = orvane_connectors::client() else {
            return;
        };
        match source {
            Source::BinanceSpot => runtime.block_on(binance::run(http, &[&symbol], tx, wanted)),
            Source::OkxSwap => runtime.block_on(okx::run(http, &symbol, tx, wanted)),
            Source::HyperliquidPerp => {
                runtime.block_on(hyperliquid::run(http, &symbol, tx, wanted));
            }
        }
    })?;
    std::thread::Builder::new()
        .name("calcul-paire".into())
        .spawn(move || {
            work(&state, &events, &resync, || {
                closed.load(Ordering::Relaxed) || lock(&read).elapsed() > KEEP
            });
            closed.store(true, Ordering::Relaxed);
        })?;
    Ok(extra)
}

fn work(
    state: &Mutex<State>,
    events: &Receiver<Event>,
    resync: &UnboundedSender<InstrumentId>,
    is_over: impl Fn() -> bool,
) {
    while !is_over() {
        let first = match events.recv_timeout(Duration::from_millis(200)) {
            Ok(e) => e,
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        let mut s = lock(state);
        for e in std::iter::once(first).chain(events.try_iter().take(BATCH)) {
            if let Some(id) = s.on_event(&e) {
                let _ = resync.send(id);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_names_of_pairs_are_opened() {
        for (name, source) in [
            ("SOLUSDT", Source::BinanceSpot),
            ("1INCHUSDT", Source::BinanceSpot),
            ("币安人生USDT", Source::BinanceSpot),
            ("XAU-USDT-SWAP", Source::OkxSwap),
            ("xyz:SP500", Source::HyperliquidPerp),
            ("hl:BTC", Source::HyperliquidPerp),
        ] {
            assert_eq!(source_of(name), Some(source), "{name}");
        }
        let long = "A".repeat(25);
        for name in [
            "",
            "BTC",
            "BTC/USDT",
            "BTC USDT",
            "A&b=cUSDT",
            "../USDT",
            "XAU-USDT",
            "A/B-USDT-SWAP",
            "-SWAP",
            "xyz:",
            "autre:SP500",
            "xyz:SP/500",
            &long,
        ] {
            assert_eq!(source_of(name), None, "{name}");
        }
        assert!(Extras::default().get("SOLUSDT").is_none());
        assert!(Extras::new(Trading::blank()).get("BTC/USDT").is_none());
    }

    #[test]
    fn events_are_absorbed_until_the_pair_is_closed() {
        let state = Mutex::new(State::new(CALM_SILENCE));
        let (tx, rx) = bounded(4);
        let (resync, _wanted) = mpsc::unbounded_channel();
        let live = orvane_core::ConnectionState::Live;
        tx.send(Event::Connection(orvane_core::Source::BinanceSpot, live))
            .unwrap();
        drop(tx);
        work(&state, &rx, &resync, || false);
        assert_eq!(lock(&state).connection, orvane_core::ConnectionState::Live);
    }
}
