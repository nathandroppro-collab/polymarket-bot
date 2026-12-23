//! Liquidations d'OKX, notées tant qu'Orvane est ouvert.
//!
//! Documentation : <https://www.okx.com/docs-v5/en/>, « Liquidation orders channel ». La
//! plateforme prévient que ce canal « ne représente pas le total » de ses liquidations, et n'en
//! donne pas le passé : elles sont donc écrites sur le disque au fil de l'eau, avec les heures
//! d'écoute. Une heure sans écoute n'est pas une heure sans liquidation.

use std::collections::{HashMap, HashSet, VecDeque};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use orvane_core::now_ns;
use serde::{Deserialize, Serialize};
use tokio::time::{Instant, interval, sleep};

use crate::live::{Error, STABLE, client};
use crate::{backoff, explain, okx};

const DAY_MS: f64 = 86_400_000.0;
/// Jours relus à l'ouverture, et jours gardés sur le disque.
const READ_DAYS: f64 = 8.0;
const KEPT_DAYS: f64 = 60.0;
const MOST: usize = 100_000;
/// Deux écoutes séparées de moins que cela n'en font qu'une : la liaison s'est renouée.
const TOGETHER_MS: f64 = 90_000.0;
const BEAT: Duration = Duration::from_secs(30);
const LISTENED: &str = "ecoute.json";

/// Heure en ms, contrat, vrai si un acheteur est liquidé, prix, montant en dollars.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Liquidation(f64, String, bool, f64, f64);
impl Liquidation {
    pub fn ms(&self) -> f64 {
        self.0
    }
    pub fn symbol(&self) -> &str {
        &self.1
    }
    /// En dollars.
    pub fn amount(&self) -> f64 {
        self.4
    }
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Liquidated {
    /// À redonner pour ne recevoir que les suivantes.
    pub rank: u64,
    /// La liaison est vivante.
    pub live: bool,
    pub error: Option<String>,
    /// Début et fin de chaque écoute, en ms.
    pub listened: Vec<(f64, f64)>,
    pub rows: Vec<Liquidation>,
}

#[derive(Default)]
struct Desk {
    root: PathBuf,
    /// Numéro de la plus récente, à partir de 1.
    rank: u64,
    rows: VecDeque<Liquidation>,
    known: HashSet<String>,
    listened: Vec<(f64, f64)>,
    live: bool,
    error: Option<String>,
}

impl Desk {
    fn open(root: &Path, now: f64) -> Self {
        let mut desk = Self {
            root: root.to_owned(),
            ..Self::default()
        };
        desk.listened = std::fs::read(root.join(LISTENED))
            .ok()
            .and_then(|t| serde_json::from_slice(&t).ok())
            .unwrap_or_default();
        desk.listened
            .retain(|(_, to)| now - to < KEPT_DAYS * DAY_MS);
        for name in files(root) {
            let Some(age) = age_of(&name, now) else {
                continue;
            };
            let path = root.join(&name);
            if age > KEPT_DAYS {
                let _ = std::fs::remove_file(path);
            } else if age <= READ_DAYS {
                let text = std::fs::read_to_string(path).unwrap_or_default();
                // Une dernière ligne coupée par un arrêt brutal est ignorée.
                for row in text.lines().filter_map(|l| serde_json::from_str(l).ok()) {
                    desk.keep(row);
                }
            }
        }
        desk
    }

    /// Faux si elle est déjà connue : la plateforme renvoie les dernières à chaque liaison.
    fn keep(&mut self, row: Liquidation) -> bool {
        if !self.known.insert(key(&row)) {
            return false;
        }
        self.rank += 1;
        self.rows.push_back(row);
        if self.rows.len() > MOST
            && let Some(old) = self.rows.pop_front()
        {
            self.known.remove(&key(&old));
        }
        true
    }

    fn note(&mut self, row: Liquidation) {
        let line = serde_json::to_string(&row);
        let file = self.root.join(file_of(row.0));
        if !self.keep(row) {
            return;
        }
        let Ok(line) = line else { return };
        // Sans disque, elle reste en mémoire jusqu'à la fermeture.
        let written = std::fs::create_dir_all(&self.root).and_then(|()| {
            let mut file = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(file)?;
            file.write_all(format!("{line}\n").as_bytes())
        });
        if let Err(e) = written {
            self.error = Some(e.to_string());
        }
    }

    /// Prolonge l'écoute en cours, ou en commence une.
    fn listen(&mut self, now: f64) {
        match self.listened.last_mut() {
            Some((_, to)) if now - *to < TOGETHER_MS => *to = now,
            _ => self.listened.push((now, now)),
        }
        if let Ok(text) = serde_json::to_vec(&self.listened) {
            let half = self.root.join("ecoute.partiel");
            let _ = std::fs::create_dir_all(&self.root)
                .and_then(|()| std::fs::write(&half, text))
                .and_then(|()| std::fs::rename(&half, self.root.join(LISTENED)));
        }
    }

    fn after(&self, rank: u64) -> Liquidated {
        let first = self.rank - self.rows.len() as u64;
        let skip = usize::try_from(rank.saturating_sub(first)).unwrap_or(usize::MAX);
        // Un moteur redémarré repart de zéro : tout est renvoyé.
        let skip = if rank > self.rank { 0 } else { skip };
        Liquidated {
            rank: self.rank,
            live: self.live,
            error: self.error.clone(),
            listened: self.listened.clone(),
            rows: self.rows.iter().skip(skip).cloned().collect(),
        }
    }
}
fn key(l: &Liquidation) -> String {
    format!("{}{}{}{}{}", l.0, l.1, l.2, l.3, l.4)
}
fn files(root: &Path) -> Vec<String> {
    let mut names: Vec<_> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .filter_map(|f| f.ok()?.file_name().into_string().ok())
        .filter(|n| n.ends_with(".jsonl"))
        .collect();
    names.sort_unstable();
    names
}
/// Un fichier par jour universel, nommé par son rang depuis 1970.
fn file_of(ms: f64) -> String {
    format!("{:.0}.jsonl", (ms / DAY_MS).floor())
}
fn age_of(name: &str, now: f64) -> Option<f64> {
    let day: f64 = name.strip_suffix(".jsonl")?.parse().ok()?;
    Some((now / DAY_MS).floor() - day)
}

#[derive(Clone, Default)]
pub struct Liquidations(Arc<Mutex<Desk>>);

impl Liquidations {
    /// Relit le disque ; `root` : dossier des liquidations.
    pub fn open(root: &Path) -> Self {
        let now = now_ns() as f64 / 1e6;
        Self(Arc::new(Mutex::new(Desk::open(root, now))))
    }
    /// Liquidations notées après `rank` ; 0 : toutes celles des derniers jours.
    pub fn ask(&self, rank: u64) -> Liquidated {
        self.desk().after(rank)
    }
    fn desk(&self) -> MutexGuard<'_, Desk> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Écoute sans fin, en se reconnectant seul.
    pub async fn run(self) {
        let mut failures = 0;
        loop {
            let start = Instant::now();
            let Err(e) = self.session().await;
            {
                let mut desk = self.desk();
                desk.live = false;
                desk.error = Some(explain(&e));
            }
            failures = if start.elapsed() > STABLE {
                0
            } else {
                failures + 1
            };
            sleep(backoff(failures)).await;
        }
    }

    async fn session(&self) -> Result<std::convert::Infallible, Error> {
        let http = client()?;
        let host = okx::reachable(&http).await?;
        let sizes = sizes(&http, host).await?;
        let mut link = okx::link(&http, host, "public").await?;
        let wish =
            r#"{"op":"subscribe","args":[{"channel":"liquidation-orders","instType":"SWAP"}]}"#;
        link.say(wish.into()).await?;
        let mut watch = interval(Duration::from_secs(1));
        let mut beat = interval(BEAT);
        loop {
            tokio::select! {
                text = link.next() => {
                    let text = text?;
                    let is_data = text.starts_with('{');
                    for row in if is_data { parse(&text, &sizes)? } else { Vec::new() } {
                        self.desk().note(row);
                    }
                    let mut desk = self.desk();
                    (desk.live, desk.error) = (true, None);
                }
                _ = watch.tick() => link.check().await?,
                _ = beat.tick() => {
                    let mut desk = self.desk();
                    if desk.live {
                        desk.listen(now_ns() as f64 / 1e6);
                    }
                }
            }
        }
    }
}

/// Valeur d'un contrat : une quantité à multiplier par le prix, ou des dollars.
struct Size {
    value: f64,
    is_dollars: bool,
}
async fn sizes(http: &reqwest::Client, host: okx::Host) -> Result<HashMap<String, Size>, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Row {
        inst_id: String,
        ct_type: String,
        ct_val: String,
    }
    let query = [("instType", "SWAP")];
    let rows: Vec<Row> = okx::get(http, host, "public/instruments", &query).await?;
    let read = |r: Row| {
        let size = Size {
            value: r.ct_val.parse().ok()?,
            is_dollars: r.ct_type == "inverse",
        };
        Some((r.inst_id, size))
    };
    Ok(rows.into_iter().filter_map(read).collect())
}

fn parse(text: &str, sizes: &HashMap<String, Size>) -> Result<Vec<Liquidation>, Error> {
    #[derive(Deserialize)]
    struct Push {
        event: Option<String>,
        msg: Option<String>,
        #[serde(default)]
        data: Vec<Row>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Row {
        inst_id: String,
        details: Vec<Detail>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Detail {
        side: String,
        bk_px: String,
        sz: String,
        ts: String,
    }
    let push: Push = serde_json::from_str(text)?;
    match push.event.as_deref() {
        Some("error") => return Err(Error::Refused(push.msg.unwrap_or_default())),
        Some("notice") => return Err(Error::Closed),
        _ => {}
    }
    let mut out = Vec::new();
    for row in push.data {
        // Un contrat ouvert depuis la connexion n'a pas encore de taille connue.
        let Some(size) = sizes.get(&row.inst_id) else {
            continue;
        };
        for d in row.details {
            let read = |t: &str| t.parse::<f64>().ok();
            if let (Some(ms), Some(price), Some(count)) = (read(&d.ts), read(&d.bk_px), read(&d.sz))
            {
                let unit = if size.is_dollars { 1.0 } else { price };
                // La plateforme vend la position d'un acheteur liquidé.
                let is_long = d.side == "sell";
                let amount = (count * size.value * unit * 100.0).round() / 100.0;
                out.push(Liquidation(ms, row.inst_id.clone(), is_long, price, amount));
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sizes() -> HashMap<String, Size> {
        let size = |value, is_dollars| Size { value, is_dollars };
        HashMap::from([
            ("ZEC-USDT-SWAP".into(), size(0.1, false)),
            ("BTC-USD-SWAP".into(), size(100.0, true)),
        ])
    }

    // Premier message reçu de la bourse le 23 décembre 2026.
    #[test]
    fn a_liquidation_is_read_in_dollars() {
        let text = r#"{"arg":{"channel":"liquidation-orders","instType":"SWAP"},"data":[{"details":[{"bkLoss":"0","bkPx":"786.41","ccy":"","posSide":"short","side":"buy","sz":"2","ts":"1797982301172"}],"instFamily":"ZEC-USDT","instId":"ZEC-USDT-SWAP","instType":"SWAP","uly":"ZEC-USDT"}]}"#;
        let all = parse(text, &sizes()).unwrap();
        let wanted = Liquidation(
            1_797_982_301_172.0,
            "ZEC-USDT-SWAP".into(),
            false,
            786.41,
            157.28,
        );
        assert_eq!(all, [wanted]);
        let inverse = text
            .replace("ZEC-USDT", "BTC-USD")
            .replace(r#""buy""#, r#""sell""#);
        let all = parse(&inverse, &sizes()).unwrap();
        assert_eq!((all[0].2, all[0].4), (true, 200.0));
        let unknown = text.replace("ZEC-USDT", "NEW-USDT");
        assert!(parse(&unknown, &sizes()).unwrap().is_empty());
        assert!(parse(r#"{"event":"error","msg":"non"}"#, &sizes()).is_err());
    }

    #[test]
    fn they_survive_a_restart_once_each() {
        let root = std::env::temp_dir().join(format!("orvane-liquidations-{}", now_ns()));
        let day = 20_810.0 * DAY_MS;
        let row = |ms: f64, amount: f64| Liquidation(day + ms, "A".into(), true, 1.0, amount);
        let mut desk = Desk::open(&root, day);
        desk.listen(day + 1.0);
        desk.note(row(10.0, 5.0));
        desk.note(row(10.0, 5.0));
        desk.note(row(20.0, 7.0));
        assert_eq!((desk.rank, desk.rows.len()), (2, 2));
        assert_eq!(desk.after(1).rows, [row(20.0, 7.0)]);
        assert!(desk.after(2).rows.is_empty());
        // Moins de 90 s : la même écoute. Au-delà, une autre.
        desk.listen(day + 60_000.0);
        desk.listen(day + 600_000.0);
        let mut again = Desk::open(&root, day + 700_000.0);
        assert_eq!(again.after(0).rows, [row(10.0, 5.0), row(20.0, 7.0)]);
        assert_eq!(
            again.listened,
            [
                (day + 1.0, day + 60_000.0),
                (day + 600_000.0, day + 600_000.0)
            ]
        );
        // Un numéro venu d'une exécution plus longue : tout est renvoyé.
        assert_eq!(again.after(99).rows.len(), 2);
        assert!(!again.keep(row(20.0, 7.0)));
        // Relues huit jours, gardées soixante.
        assert!(Desk::open(&root, day + 9.0 * DAY_MS).rows.is_empty());
        assert_eq!(files(&root).len(), 1);
        Desk::open(&root, day + 61.0 * DAY_MS);
        assert!(files(&root).is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }
}
