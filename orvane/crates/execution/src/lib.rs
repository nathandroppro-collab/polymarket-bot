//! Compte simulé : ordres, position, risque et frais, exécutés contre le vrai carnet.
//!
//! Rien ici ne parle à une bourse : aucun ordre réel ne peut partir.

mod algo;
mod desk;
mod ledger;
mod order;
mod place;
mod view;

pub use algo::{NewAlgo, Phase, Style};
pub use desk::{Action, Desk, Lock, Refusal};
pub use ledger::{Entry, Fee, Fees, Limits, Settings};
pub use order::{Exits, Kind, NewOrder, Origin, Side, Target};
pub use place::{Depth, Span};
pub use view::Account;

#[cfg(test)]
mod tests;
