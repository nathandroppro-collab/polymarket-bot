//! Contrats perpétuels d'Hyperliquid, sans clé.
//!
//! Documentation : <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api>.
//! Le marché principal cote des cryptomonnaies ; le marché « xyz », des indices, des actions,
//! des matières premières et des devises.

use std::io::Read;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use flate2::read::DeflateDecoder;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use crate::live::{Error, read};

mod market;
pub use market::run;

pub(crate) const INFO: &str = "https://api.hyperliquid.xyz/info";
pub(crate) const STREAM: &str = "https://api.hyperliquid.xyz/ws";
pub(crate) const PING: &str = r#"{"method":"ping"}"#;
/// Marchés suivis ; le principal n'a pas de nom.
pub(crate) const DEXES: [&str; 2] = ["", "xyz"];
/// Les contrats du marché principal s'écrivent « hl:BTC » dans Orvane, « BTC » chez la bourse.
const MAIN: &str = "hl:";

pub(crate) fn symbol_of(name: &str) -> String {
    if name.contains(':') {
        name.to_owned()
    } else {
        format!("{MAIN}{name}")
    }
}
/// Nom de la bourse.
pub(crate) fn coin_of(symbol: &str) -> &str {
    symbol.strip_prefix(MAIN).unwrap_or(symbol)
}

pub(crate) async fn info<T: DeserializeOwned>(
    http: &reqwest::Client,
    query: Value,
) -> Result<T, Error> {
    read(http.post(INFO).json(&query)).await
}

/// Contrats d'un marché, dans l'ordre de la bourse.
#[derive(Debug, Deserialize)]
pub(crate) struct Universe {
    pub universe: Vec<Named>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Named {
    pub name: String,
    pub sz_decimals: i32,
    #[serde(default)]
    pub max_leverage: Option<f64>,
    #[serde(default)]
    pub is_delisted: bool,
}
/// Demande des contrats d'un marché ; `contexts` : avec leurs cours.
pub(crate) fn universe_query(dex: &str, contexts: bool) -> Value {
    let kind = if contexts { "metaAndAssetCtxs" } else { "meta" };
    json!({ "type": kind, "dex": dex })
}

/// Cours et mesures d'un contrat. Le flux n'envoie que ce qui a changé.
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct Context {
    /// Taux de l'heure en cours.
    pub funding: Option<String>,
    pub open_interest: Option<String>,
    /// Cours d'il y a 24 heures.
    pub prev_day_px: Option<String>,
    /// Montant échangé en 24 heures, en dollars.
    pub day_ntl_vlm: Option<String>,
    pub oracle_px: Option<String>,
    pub mark_px: Option<String>,
    pub mid_px: Option<String>,
}
impl Context {
    pub fn update(&mut self, new: Self) {
        for (old, new) in [
            (&mut self.funding, new.funding),
            (&mut self.open_interest, new.open_interest),
            (&mut self.prev_day_px, new.prev_day_px),
            (&mut self.day_ntl_vlm, new.day_ntl_vlm),
            (&mut self.oracle_px, new.oracle_px),
            (&mut self.mark_px, new.mark_px),
            (&mut self.mid_px, new.mid_px),
        ] {
            if new.is_some() {
                *old = new;
            }
        }
    }
    /// Milieu du carnet, ou cours de référence quand un côté est vide.
    pub fn price(&self) -> Option<f64> {
        number(&self.mid_px).or_else(|| number(&self.mark_px))
    }
}
/// Décimales d'un cours : cinq chiffres significatifs, et six décimales au plus dont une part
/// est réservée aux quantités.
pub(crate) fn decimals(price: f64, size_decimals: i32) -> i32 {
    let wanted = 4 - price.log10().floor() as i32;
    wanted.clamp(0, (6 - size_decimals).max(0))
}
pub(crate) fn number(text: &Option<String>) -> Option<f64> {
    text.as_deref()?.parse().ok()
}

/// Texte compressé puis encodé, comme la bourse envoie ses gros messages.
pub(crate) fn unpack<T: DeserializeOwned>(text: &str) -> Result<T, Error> {
    let unreadable = |_| Error::Refused("message compressé illisible".into());
    let packed = STANDARD.decode(text).map_err(|_| unreadable(()))?;
    let mut json = String::new();
    // Borne la place prise par un message abîmé.
    let mut reader = DeflateDecoder::new(packed.as_slice()).take(64 << 20);
    reader
        .read_to_string(&mut json)
        .map_err(|_| unreadable(()))?;
    Ok(serde_json::from_str(&json)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn prices_have_five_significant_figures() {
        assert_eq!(decimals(7320.3, 3), 1);
        assert_eq!(decimals(47_606.5, 5), 0);
        assert_eq!(decimals(0.053_78, 0), 6);
        // Trois décimales au plus quand la quantité en prend trois.
        assert_eq!(decimals(1.0705, 3), 3);
    }

    /// Exemple de la documentation, `fastAssetCtxs`.
    #[test]
    fn the_documented_message_is_read() {
        let text =
            "q1ZyCnFWsqpWyk0syg6oULJSsjQ3NTDQM1Wq1VFyDfFAkTI2MzXQMwJLVVRWWfmFuTiiyBuamOoZKdXWAgA=";
        let all: HashMap<String, Context> = unpack(text).unwrap();
        assert_eq!(all["BTC"].price(), Some(97_500.5));
        assert_eq!(all["xyz:NVDA"].price(), Some(145.2));
        assert!(unpack::<Value>("pas du base64").is_err());
        assert!(unpack::<Value>("AAAA").is_err());
    }

    #[test]
    fn only_changed_fields_replace_the_old_ones() {
        let read = |t| serde_json::from_str::<Context>(t).unwrap();
        let mut c = read(r#"{"funding":"0.0000125","markPx":"47593.0","midPx":"47606.5"}"#);
        c.update(read(r#"{"markPx":"47586.0"}"#));
        c.update(read("{}"));
        assert_eq!(number(&c.mark_px), Some(47_586.0));
        assert_eq!(number(&c.funding), Some(0.000_012_5));
        assert_eq!(c.price(), Some(47_606.5));
    }

    #[test]
    fn names_of_the_main_market_are_marked() {
        assert_eq!(symbol_of("BTC"), "hl:BTC");
        assert_eq!(symbol_of("xyz:SP500"), "xyz:SP500");
        assert_eq!(coin_of("hl:BTC"), "BTC");
        assert_eq!(coin_of("xyz:SP500"), "xyz:SP500");
    }
}
