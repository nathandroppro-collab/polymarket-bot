//! Un module par source. Chaque connecteur envoie des événements normalisés
//! et signale lui-même ses pertes et ses coupures.

pub mod binance;
pub mod deribit;
pub mod hyperliquid;
pub mod liquidations;
mod live;
pub mod official;
pub mod okx;
pub mod quotes;
mod sync;

pub use live::{client, past_start};

use std::time::Duration;

const MAX_BACKOFF_S: f64 = 60.0;

/// Le message et sa cause première : « réseau : connexion refusée ».
pub(crate) fn explain(e: &dyn std::error::Error) -> String {
    let text = e.to_string();
    let mut first = e;
    while let Some(cause) = first.source() {
        first = cause;
    }
    let cause = first.to_string();
    // Une bibliothèque y ajoute l'adresse de sa documentation.
    let cause = cause.split(": https://").next().unwrap_or_default();
    if text.contains(cause) {
        text
    } else {
        format!("{text} : {cause}")
    }
}

/// 1 s, 2 s, 4 s… jusqu'à 60 s, réduit au hasard de moitié au plus.
pub(crate) fn backoff(failures: i32) -> Duration {
    let max = 2f64.powi(failures.min(10)).min(MAX_BACKOFF_S);
    Duration::from_secs_f64(max * (0.5 + 0.5 * fastrand::f64()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Debug, thiserror::Error)]
    enum Cut {
        #[error("liaison coupée")]
        Link(#[source] Box<Cut>),
        #[error("intermédiaire")]
        Middle(#[source] std::io::Error),
    }

    #[test]
    fn a_failure_names_its_first_cause_without_address() {
        let io = std::io::Error::other("fermée sans prévenir: https://exemple.org/aide");
        let e = Cut::Link(Box::new(Cut::Middle(io)));
        assert_eq!(explain(&e), "liaison coupée : fermée sans prévenir");
        assert_eq!(explain(&std::io::Error::other("seule")), "seule");
    }

    #[test]
    fn backoff_grows_and_stays_bounded() {
        for _ in 0..100 {
            assert!((0.5..=1.0).contains(&backoff(0).as_secs_f64()));
            assert!((4.0..=8.0).contains(&backoff(3).as_secs_f64()));
            assert!((30.0..=60.0).contains(&backoff(99).as_secs_f64()));
        }
    }
}
