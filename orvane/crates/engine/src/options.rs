//! Options notées toutes les cinq minutes, pour qu'un replay les retrouve à leur heure.
//!
//! La bourse redonne les transactions et l'indice de volatilité d'un jour passé, mais jamais la
//! chaîne d'un instant passé : elle ne peut être que notée sur le moment. Rangement, à côté du
//! marché : `options/date=…/{chain,trades}-{BTC,ETH}-<heure en ms>.json.zst`.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use orvane_connectors::deribit::{
    Answer, Chain, Currency, Deribit, Past, Print, Prints, Query, Reply,
};
use orvane_core::now_ns;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tokio::time::sleep;

use crate::RecordingStatus;
use crate::lock;

const MINUTE: i64 = 60_000;
const EVERY: i64 = 5 * MINUTE;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;
/// Un bloc peut être publié en retard, avec son heure d'origine : la fin de la liste est
/// redemandée sur cette durée.
const LATE: i64 = 15 * MINUTE;
/// Une transaction plus ancienne que cela au relevé qui aurait dû la donner a été publiée après.
const SLOW: i64 = 5_000;
/// Au-delà, une chaîne est trop ancienne pour l'instant rejoué.
const STALE: i64 = 15 * MINUTE;

const CLOSED: &str = "REPLAY_CLOSED";
const NOTHING: &str = "REPLAY_NO_OPTIONS";

/// Transactions publiées entre deux relevés, chacune avec son identifiant.
#[derive(Debug, Serialize, Deserialize)]
struct Batch {
    since: i64,
    until: i64,
    trades: Vec<(String, Print)>,
}
/// Ce qui est connu d'une période : transactions, chacune avec l'heure où elle l'a été et dans cet
/// ordre, et tranches sans trou.
#[derive(Debug, Default)]
struct Known {
    prints: Vec<(i64, Print)>,
    spans: Vec<(i64, i64)>,
}
/// Instant rejoué et période que le replay parcourt, en millisecondes.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Moment {
    pub now: i64,
    pub from: i64,
    pub to: i64,
}

/// Dernière lecture et ce qu'elle a donné : un écran redemande la même chose chaque seconde.
type Read<K, T> = Option<(K, Arc<T>)>;
struct Inner {
    root: PathBuf,
    chain: Mutex<Read<PathBuf, Chain>>,
    trades: [Mutex<Read<(i64, i64), Known>>; 2],
    /// Demandée à la bourse : le verrou dure autant que la réponse.
    past: [tokio::sync::Mutex<Read<i64, Past>>; 2],
}
#[derive(Clone)]
pub struct Log(Arc<Inner>);

fn place(c: Currency) -> usize {
    usize::from(c == Currency::Eth)
}

impl Log {
    pub fn new(root: PathBuf) -> Self {
        Self(Arc::new(Inner {
            root,
            chain: Mutex::default(),
            trades: Default::default(),
            past: Default::default(),
        }))
    }

    /// Note les options tant que l'enregistrement est permis : tout de suite, puis à chaque
    /// multiple de cinq minutes.
    pub async fn run(self, source: Deribit, recording: Arc<Mutex<RecordingStatus>>) {
        let mut seen = [HashSet::new(), HashSet::new()];
        loop {
            if !lock(&recording).enabled {
                sleep(Duration::from_secs(5)).await;
                continue;
            }
            for c in Currency::ALL {
                self.note(&source, c, &mut seen[place(c)]).await;
            }
            let market = PathBuf::from(&lock(&recording).directory);
            if let Ok(Some(first_ns)) = orvane_recorder::oldest(&market) {
                self.forget(first_ns / 1_000_000);
            }
            let left = EVERY - (now_ns() / 1_000_000) % EVERY;
            sleep(Duration::from_millis(left as u64)).await;
        }
    }
    /// Un relevé. Manqué, il ne se rattrape que pour les transactions, au suivant.
    async fn note(&self, source: &Deribit, c: Currency, seen: &mut HashSet<String>) {
        let now = now_ns() / 1_000_000;
        let last = self.files("trades", c, now - DAY, now).pop();
        let since = last.map_or(now - DAY, |(ms, _)| ms - LATE);
        let Ok((chain, since, all)) = source.record(c, since).await else {
            return;
        };
        let ids = all.iter().map(|(id, _)| id.clone()).collect();
        let batch = Batch {
            since,
            until: now,
            trades: all
                .into_iter()
                .filter(|(id, _)| !seen.contains(id))
                .collect(),
        };
        *seen = ids;
        // La chaîne n'est connue qu'une fois reçue.
        let done = self
            .write("chain", c, now_ns() / 1_000_000, &chain)
            .and_then(|()| self.write("trades", c, now, &batch));
        if let Err(e) = done {
            eprintln!("Options non notées : {e}");
        }
    }

    /// Efface les jours que plus aucun replay ne peut montrer : ceux d'avant la veille du plus
    /// ancien enregistrement gardé, que la limite d'espace a effacés.
    fn forget(&self, first_ms: i64) {
        let kept = self.folder(first_ms - DAY);
        let days = std::fs::read_dir(&self.0.root).into_iter().flatten();
        for path in days.filter_map(|d| Some(d.ok()?.path())) {
            let is_day = path
                .file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with("date="));
            // « date=2026-12-23 » : l'ordre des noms est celui des jours.
            if is_day
                && path < kept
                && let Err(e) = std::fs::remove_dir_all(&path)
            {
                eprintln!("Options anciennes non effacées : {e}");
            }
        }
    }

    fn folder(&self, ms: i64) -> PathBuf {
        let day = orvane_recorder::day(ms * 1_000_000)
            .map_or_else(|_| "inconnu".into(), |d| d.to_string());
        self.0.root.join(format!("date={day}"))
    }
    fn write(
        &self,
        kind: &str,
        c: Currency,
        ms: i64,
        value: &impl Serialize,
    ) -> std::io::Result<()> {
        let dir = self.folder(ms);
        std::fs::create_dir_all(&dir)?;
        let path = dir.join(format!("{kind}-{}-{ms}.json.zst", c.code()));
        let bytes = zstd::encode_all(serde_json::to_vec(value)?.as_slice(), 9)?;
        let half = path.with_extension("partiel");
        std::fs::write(&half, bytes)?;
        std::fs::rename(half, path)
    }
    /// Relevés de `[from, to]`, du plus ancien au plus récent.
    fn files(&self, kind: &str, c: Currency, from: i64, to: i64) -> Vec<(i64, PathBuf)> {
        let prefix = format!("{kind}-{}-", c.code());
        let mut out = Vec::new();
        for day in from.div_euclid(DAY)..=to.div_euclid(DAY) {
            let Ok(entries) = std::fs::read_dir(self.folder(day * DAY)) else {
                continue;
            };
            for path in entries.filter_map(|e| Some(e.ok()?.path())) {
                let name = path.file_name().unwrap_or_default().to_string_lossy();
                let ms = name
                    .strip_prefix(&prefix)
                    .and_then(|n| n.strip_suffix(".json.zst"));
                if let Some(ms) = ms.and_then(|n| n.parse().ok())
                    && (from..=to).contains(&ms)
                {
                    out.push((ms, path));
                }
            }
        }
        out.sort();
        out
    }

    /// Chaîne du dernier relevé avant `now`, et son heure.
    fn chain(&self, c: Currency, now: i64) -> Option<(i64, Arc<Chain>)> {
        let (ms, path) = self.files("chain", c, now - STALE, now).pop()?;
        let mut kept = lock(&self.0.chain);
        if let Some((known, chain)) = &*kept
            && *known == path
        {
            return Some((ms, Arc::clone(chain)));
        }
        let chain = Arc::new(read::<Chain>(&path)?);
        *kept = Some((path, Arc::clone(&chain)));
        Some((ms, chain))
    }
    fn trades(&self, c: Currency, from: i64, to: i64) -> Arc<Known> {
        let mut kept = lock(&self.0.trades[place(c)]);
        if let Some((key, known)) = &*kept
            && *key == (from, to)
        {
            return Arc::clone(known);
        }
        let mut known = Known::default();
        let mut ids = HashSet::new();
        // Un relevé remonte au précédent, d'un jour au plus : après une absence, celui qui contient
        // la période peut donc être bien plus tardif qu'elle.
        for (_, path) in self.files("trades", c, from, to + DAY) {
            let Some(batch) = read::<Batch>(&path) else {
                continue;
            };
            let before = match known.spans.last_mut() {
                Some(s) if batch.since <= s.1 => std::mem::replace(&mut s.1, batch.until),
                _ => {
                    known.spans.push((batch.since, batch.until));
                    i64::MIN
                }
            };
            for (id, p) in batch.trades {
                if ids.insert(id) {
                    let ms = p.ms as i64;
                    // Publiée en retard, elle ne se voit pas avant : ce serait connaître l'avenir.
                    let is_late = ms < before.saturating_sub(SLOW);
                    known
                        .prints
                        .push((if is_late { batch.until } else { ms }, p));
                }
            }
        }
        known.prints.sort_by_key(|(at, _)| *at);
        for ((_, p), order) in known.prints.iter_mut().zip(1..) {
            p.order = order;
        }
        let known = Arc::new(known);
        *kept = Some(((from, to), Arc::clone(&known)));
        known
    }

    /// Même réponse que la bourse aurait donnée à l'instant rejoué. `None` : aucun replay ouvert,
    /// ou un exercice à l'aveugle, dont les échéances trahiraient la date.
    pub async fn answer(&self, source: &Deribit, query: Query, at: Option<Moment>) -> Answer {
        fn failed<T: Default>(error: impl Into<String>) -> Reply<T> {
            Reply {
                received_ms: 0.0,
                error: Some(error.into()),
                data: T::default(),
            }
        }
        fn given<T>(ms: i64, data: T) -> Reply<T> {
            Reply {
                received_ms: ms as f64,
                error: None,
                data,
            }
        }
        match (query, at) {
            (Query::Chain { currency }, Some(at)) => {
                let found = self.chain(currency, at.now);
                Answer::Chain(found.map_or_else(
                    || failed(NOTHING),
                    |(ms, chain)| given(ms, Chain::clone(&chain)),
                ))
            }
            (Query::Trades { currency, after }, Some(at)) => {
                let known = self.trades(currency, at.from - DAY, at.to);
                let Some((since, _)) = known.spans.iter().find(|s| s.0 <= at.now && at.now <= s.1)
                else {
                    return Answer::Trades(failed(NOTHING));
                };
                let since = (*since).max(at.now - DAY);
                let last = known.prints.partition_point(|(seen, _)| *seen <= at.now);
                let new = known.prints[..last].iter().map(|(_, p)| p);
                let new = new.filter(|p| p.order > after && p.ms >= since as f64);
                Answer::Trades(given(
                    at.now,
                    Prints {
                        since: since as f64,
                        last: last as u64,
                        prints: new.cloned().collect(),
                    },
                ))
            }
            (Query::Past { currency }, Some(at)) => {
                let mut kept = self.0.past[place(currency)].lock().await;
                let end = (at.to.div_euclid(DAY) + 1) * DAY;
                let whole = match &*kept {
                    Some((known, past)) if *known == end => Arc::clone(past),
                    _ => match source.past_until(currency, end).await {
                        Ok(past) => {
                            let past = Arc::new(past);
                            *kept = Some((end, Arc::clone(&past)));
                            past
                        }
                        Err(e) => return Answer::Past(Arc::new(failed(e))),
                    },
                };
                Answer::Past(Arc::new(given(at.now, closed(&whole, at.now))))
            }
            (Query::Chain { .. }, None) => Answer::Chain(failed(CLOSED)),
            (Query::Trades { .. }, None) => Answer::Trades(failed(CLOSED)),
            (Query::Past { .. }, None) => Answer::Past(Arc::new(failed(CLOSED))),
        }
    }
}

/// Barres déjà closes à cet instant : la suivante dirait l'avenir.
fn closed(past: &Past, now: i64) -> Past {
    let until = |bars: &[(f64, f64)], length: i64| -> Vec<(f64, f64)> {
        let ended = bars
            .iter()
            .filter(|(ms, _)| *ms + length as f64 <= now as f64);
        ended.copied().collect()
    };
    Past {
        index_days: until(&past.index_days, DAY),
        index_hours: until(&past.index_hours, HOUR),
        closes: until(&past.closes, DAY),
    }
}

fn read<T: DeserializeOwned>(path: &Path) -> Option<T> {
    let bytes = zstd::decode_all(std::fs::read(path).ok()?.as_slice()).ok()?;
    serde_json::from_slice(&bytes).ok()
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    const START: i64 = 20_000 * DAY + 23 * HOUR;

    fn print(ms: i64, amount: f64) -> Print {
        let print = json!({
            "order": 0, "ms": ms, "name": "BTC-26MAR27-82000-C", "expiry": 0.0, "strike": 82_000.0,
            "call": true, "bought": true, "price": 0.01, "mark": 0.01, "amount": amount, "iv": 50.0,
            "index": 80_000.0, "block": false, "group": null, "liquidation": false,
        });
        serde_json::from_value(print).unwrap()
    }
    fn chain(index: f64) -> Chain {
        Chain {
            index,
            ..Chain::default()
        }
    }
    async fn ask(log: &Log, query: Value, now: Option<i64>) -> Value {
        let query = serde_json::from_value(query).unwrap();
        let at = now.map(|now| Moment {
            now,
            from: START,
            to: START + 3 * HOUR,
        });
        serde_json::to_value(log.answer(&Deribit::default(), query, at).await).unwrap()
    }

    #[tokio::test]
    async fn a_replay_finds_the_options_of_its_moment() {
        let dir = tempfile::tempdir().unwrap();
        let log = Log::new(dir.path().join("options"));
        let c = Currency::Btc;
        // Un relevé toutes les cinq minutes, de part et d'autre de minuit ; chacun reprend la fin
        // du précédent.
        for n in 0..24 {
            let until = START + n * 5 * MINUTE;
            log.write("chain", c, until, &chain(n as f64)).unwrap();
            let since = until - LATE;
            let trades = (0..4).map(|k| since + k * 5 * MINUTE + 1);
            let trades = trades
                .map(|ms| (format!("t{ms}"), print(ms, 1.0)))
                .collect();
            let batch = Batch {
                since,
                until,
                trades,
            };
            log.write("trades", c, until, &batch).unwrap();
        }
        let asked = |kind: &str| json!({ "kind": kind, "currency": "BTC", "after": 0 });
        let now = START + 63 * MINUTE;
        let v = ask(&log, asked("chain"), Some(now)).await;
        assert_eq!(
            (v["index"].as_f64(), v["error"].is_null()),
            (Some(12.0), true)
        );
        assert_eq!(v["receivedMs"], (START + HOUR) as f64);
        // Trop loin du dernier relevé, ou avant le premier : rien plutôt qu'une chaîne périmée.
        let late = Some(START + 23 * 5 * MINUTE + STALE + 1);
        for at in [late, Some(START - 1)] {
            let v = ask(&log, asked("chain"), at).await;
            assert_eq!(
                (v["error"].as_str(), v["receivedMs"].as_f64()),
                (Some(NOTHING), Some(0.0))
            );
        }
        // Une transaction ne compte qu'une fois, et aucune ne vient de l'avenir.
        let v = ask(&log, asked("trades"), Some(now)).await;
        let prints = v["prints"].as_array().unwrap();
        assert_eq!((prints.len(), v["last"].as_u64()), (16, Some(16)));
        assert!(
            prints
                .iter()
                .all(|p| p["ms"].as_f64().unwrap() <= now as f64)
        );
        assert_eq!(v["since"], (START - LATE) as f64);
        let next = json!({ "kind": "trades", "currency": "BTC", "after": 14 });
        let v = ask(&log, next, Some(now)).await;
        assert_eq!(v["prints"].as_array().unwrap().len(), 2);
        // Un bloc exécuté à 23 h 31 mais publié entre 23 h 40 et 23 h 45 ne se voit qu'alors.
        let (executed, seen) = (START + 31 * MINUTE, START + 45 * MINUTE);
        let batch = Batch {
            since: seen - LATE,
            until: seen,
            trades: vec![("bloc".into(), print(executed, 500.0))],
        };
        log.write("trades", c, seen, &batch).unwrap();
        let log = Log::new(dir.path().join("options"));
        for (at, is_seen) in [(executed, false), (seen - 1, false), (seen, true)] {
            let v = ask(&log, asked("trades"), Some(at)).await;
            let mut prints = v["prints"].as_array().unwrap().iter();
            assert_eq!(prints.any(|p| p["amount"] == 500.0), is_seen, "{at}");
        }
        // L'ether n'a pas été noté.
        let v = ask(
            &log,
            json!({ "kind": "chain", "currency": "ETH" }),
            Some(now),
        )
        .await;
        assert_eq!(v["error"], NOTHING);
        let v = ask(&log, asked("chain"), None).await;
        assert_eq!(v["error"], CLOSED);
    }

    #[tokio::test]
    async fn one_batch_covers_an_absence_and_old_days_are_forgotten() {
        let dir = tempfile::tempdir().unwrap();
        let log = Log::new(dir.path().join("options"));
        // Orvane était fermé : son premier relevé d'après remonte à vingt heures.
        let until = START + 10 * HOUR;
        let batch = Batch {
            since: START - 10 * HOUR,
            until,
            trades: vec![("t".into(), print(START + HOUR, 2.0))],
        };
        log.write("trades", Currency::Btc, until, &batch).unwrap();
        let asked = json!({ "kind": "trades", "currency": "BTC", "after": 0 });
        let v = ask(&log, asked.clone(), Some(START + 2 * HOUR)).await;
        assert_eq!(v["prints"].as_array().unwrap().len(), 1);
        // Le jour reste tant que le marché de son lendemain est gardé.
        for (first, is_kept) in [(until + DAY, true), (until + 2 * DAY, false)] {
            log.forget(first);
            let log = Log::new(dir.path().join("options"));
            let v = ask(&log, asked.clone(), Some(START + 2 * HOUR)).await;
            assert_eq!(v["error"].is_null(), is_kept);
        }
    }

    #[test]
    fn only_closed_bars_are_given() {
        let bars = |length: i64| (0..5).map(|n| ((n * length) as f64, n as f64)).collect();
        let past = Past {
            index_days: bars(DAY),
            index_hours: bars(HOUR),
            closes: bars(DAY),
        };
        let seen = closed(&past, 3 * DAY - 1);
        assert_eq!((seen.index_days.len(), seen.closes.len()), (2, 2));
        assert_eq!(seen.index_hours.len(), 5);
        assert_eq!(closed(&past, HOUR).index_hours, [(0.0, 0.0)]);
    }
}
