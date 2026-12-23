//! Ce que partagent les connecteurs en direct : erreurs, requêtes, reconnexion.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use crossbeam_channel::Sender;
use futures_util::{SinkExt, StreamExt};
use orvane_core::{
    ConnectionState, Event, Fill, InstrumentId, Interval, ScaleError, Source, now_ns,
};
use reqwest_websocket::{Message, Upgrade, WebSocket};
use serde::de::DeserializeOwned;
use tokio::sync::mpsc;
use tokio::time::{Instant, sleep, sleep_until, timeout};

use crate::{backoff, explain};

pub(crate) const CONNECT: Duration = Duration::from_secs(10);
/// Une liaison plus courte compte comme un échec : l'attente continue de croître.
pub(crate) const STABLE: Duration = Duration::from_secs(60);

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("réseau")]
    Http(#[source] reqwest::Error),
    #[error("liaison coupée")]
    WebSocket(#[from] reqwest_websocket::Error),
    #[error("message illisible : {0}")]
    Json(#[from] serde_json::Error),
    #[error("nombre inattendu : {0}")]
    Number(#[from] ScaleError),
    #[error("la bourse demande d'attendre {seconds} s")]
    RateLimited { seconds: u64 },
    #[error("délai dépassé")]
    Timeout,
    #[error("aucun message depuis {0} s")]
    Silence(u64),
    #[error("liaison fermée par la bourse")]
    Closed,
    #[error("instrument inconnu : {0}")]
    UnknownSymbol(String),
    #[error("refus : {0}")]
    Refused(String),
}

impl From<reqwest::Error> for Error {
    /// L'adresse complète rendrait le message illisible dans un panneau.
    fn from(e: reqwest::Error) -> Self {
        Self::Http(e.without_url())
    }
}

pub fn client() -> Result<reqwest::Client, Error> {
    Ok(reqwest::Client::builder()
        .user_agent(concat!("orvane/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(CONNECT)
        .http1_only()
        .build()?)
}

pub(crate) async fn read<T: DeserializeOwned>(
    request: reqwest::RequestBuilder,
) -> Result<T, Error> {
    let response = request.timeout(Duration::from_secs(15)).send().await?;
    // 429 : trop de requêtes. 418 : adresse bloquée pour avoir insisté.
    if matches!(response.status().as_u16(), 418 | 429) {
        let wait = response.headers().get("retry-after");
        let seconds = wait.and_then(|v| v.to_str().ok()?.parse().ok());
        return Err(Error::RateLimited {
            seconds: seconds.unwrap_or(60),
        });
    }
    Ok(response.error_for_status()?.json().await?)
}

/// Répète une requête jusqu'au succès, sans couper le flux en direct.
pub(crate) async fn persist<T, F: Future<Output = Result<T, Error>>>(request: impl Fn() -> F) -> T {
    let mut failures = 1;
    loop {
        match request().await {
            Ok(value) => return value,
            Err(Error::RateLimited { seconds }) => {
                sleep(Duration::from_secs(seconds) + backoff(1)).await;
            }
            Err(_) => sleep(backoff(failures)).await,
        }
        failures += 1;
    }
}

/// Le destinataire a disparu : l'application se ferme.
pub(crate) struct Stopped;

pub(crate) enum End {
    Stopped,
    Failed(Error),
}
impl From<Stopped> for End {
    fn from(_: Stopped) -> Self {
        Self::Stopped
    }
}
impl<E: Into<Error>> From<E> for End {
    fn from(e: E) -> Self {
        Self::Failed(e.into())
    }
}

pub(crate) fn send(tx: &Sender<Event>, e: Event) -> Result<(), Stopped> {
    tx.send(e).map_err(|_| Stopped)
}

/// Une liaison qui doit donner signe de vie.
pub(crate) struct Link {
    ws: WebSocket,
    heard: Instant,
    /// Message auquel la bourse répond toujours.
    ping: &'static str,
}
impl Link {
    /// Sans message depuis ce temps, la bourse est priée de répondre.
    const IDLE: Duration = Duration::from_secs(5);
    const SILENCE: Duration = Duration::from_secs(15);

    pub async fn open(
        http: &reqwest::Client,
        url: &str,
        ping: &'static str,
    ) -> Result<Self, Error> {
        let connect = async { http.get(url).upgrade().send().await?.into_websocket().await };
        let ws = timeout(CONNECT, connect)
            .await
            .map_err(|_| Error::Timeout)??;
        let heard = Instant::now();
        Ok(Self { ws, heard, ping })
    }
    pub async fn say(&mut self, text: String) -> Result<(), Error> {
        Ok(self.ws.send(Message::Text(text)).await?)
    }
    /// Texte reçu ; vide pour un message de service.
    pub async fn next(&mut self) -> Result<String, Error> {
        let message = self.ws.next().await.ok_or(Error::Closed)??;
        self.heard = Instant::now();
        match message {
            Message::Text(text) => Ok(text),
            Message::Close { .. } => Err(Error::Closed),
            _ => Ok(String::new()),
        }
    }
    /// À appeler chaque seconde.
    pub async fn check(&mut self) -> Result<(), Error> {
        let silence = self.heard.elapsed();
        if silence > Self::SILENCE {
            return Err(Error::Silence(Self::SILENCE.as_secs()));
        }
        if silence > Self::IDLE {
            self.say(self.ping.to_owned()).await?;
        }
        Ok(())
    }
}

/// Suite de sessions d'un connecteur : chaque échec allonge l'attente avant la suivante.
pub(crate) struct Sessions<'a> {
    source: Source,
    tx: &'a Sender<Event>,
    failures: i32,
    start: Instant,
}

impl<'a> Sessions<'a> {
    pub fn new(source: Source, tx: &'a Sender<Event>) -> Self {
        Self {
            source,
            tx,
            failures: 0,
            start: Instant::now(),
        }
    }

    /// Faux si le destinataire a disparu.
    pub fn begin(&mut self) -> bool {
        self.start = Instant::now();
        send(
            self.tx,
            Event::Connection(self.source, ConnectionState::Connecting),
        )
        .is_ok()
    }

    /// Annonce la coupure, puis attend. Faux si le destinataire a disparu.
    pub async fn pause(&mut self, end: Result<(), End>) -> bool {
        let Err(End::Failed(e)) = end else {
            return false;
        };
        self.failures = if self.start.elapsed() > STABLE {
            0
        } else {
            self.failures + 1
        };
        let mut wait = backoff(self.failures);
        if let Error::RateLimited { seconds } = e {
            wait += Duration::from_secs(seconds);
        }
        let state = ConnectionState::Interrupted {
            reason: explain(&e),
        };
        let told = send(self.tx, Event::Connection(self.source, state)).is_ok();
        if told {
            sleep(wait).await;
        }
        told
    }
}

/// Transactions absentes du direct, à relire en remontant le temps.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Hole {
    /// Première transaction du direct qui suit le trou.
    pub until: u64,
    /// Dernière page lue, par son premier numéro ; `None` au départ.
    pub cursor: Option<u64>,
    /// Dernière transaction connue avant le trou.
    pub after: Option<u64>,
    /// Rien n'est demandé avant cette heure.
    pub since_ns: i64,
    /// Pages qu'il reste permis de lire.
    pub pages: u32,
}
impl Hole {
    pub fn new(after: Option<u64>, until: u64, pages: u32) -> Self {
        Self {
            until,
            cursor: None,
            after,
            since_ns: past_start(now_ns()),
            pages,
        }
    }
}
/// Trous de chaque instrument, le plus récent à la fin. Ils survivent à une coupure.
#[derive(Clone, Default)]
pub(crate) struct Holes(Arc<Mutex<HashMap<InstrumentId, Vec<Hole>>>>);

impl Holes {
    fn with<T>(&self, f: impl FnOnce(&mut HashMap<InstrumentId, Vec<Hole>>) -> T) -> T {
        f(&mut self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }
    pub fn add(&self, id: InstrumentId, hole: Hole) {
        self.with(|all| all.entry(id).or_default().push(hole));
    }

    /// Comble les trous d'un instrument, du plus récent au plus ancien. `page` lit une page
    /// d'un trou et renvoie ses transactions, puis ce qu'il en reste.
    pub async fn fill<P, F>(self, id: InstrumentId, out: mpsc::UnboundedSender<Event>, page: P)
    where
        P: Fn(Hole) -> F,
        F: Future<Output = Result<(Vec<Fill>, Option<Hole>), Error>>,
    {
        loop {
            let next = self.with(|all| all.get(&id).and_then(|h| h.last().copied()));
            let Some(hole) = next else {
                sleep(Duration::from_secs(1)).await;
                continue;
            };
            let (fills, rest) = persist(|| page(hole)).await;
            if !fills.is_empty() && out.send(Event::Backfill(id, fills)).is_err() {
                return;
            }
            let rest = rest.map(|r| Hole {
                pages: hole.pages.saturating_sub(1),
                ..r
            });
            self.with(|all| {
                if let Some(list) = all.get_mut(&id)
                    && let Some(at) = list.iter().position(|h| *h == hole)
                {
                    match rest.filter(|r| r.pages > 0) {
                        Some(rest) => list[at] = rest,
                        None => drop(list.remove(at)),
                    }
                }
            });
        }
    }
}

/// Juste après minuit UTC, les transactions des dernières heures restent utiles.
const LEAST_PAST: i64 = 4 * Interval::H1.nanos();
/// Début de ce que l'on relit : minuit UTC, ou quatre heures plus tôt juste après.
pub fn past_start(now_ns: i64) -> i64 {
    Interval::D1.start_of(now_ns).min(now_ns - LEAST_PAST)
}

/// Coupe le début d'une page là où commence un ordre agressif entier : la page précédente
/// rendra le reste. `key` : ce que partagent les exécutions d'un même ordre.
pub(crate) fn whole_orders<T, K: PartialEq>(page: &mut Vec<T>, key: impl Fn(&T) -> K) {
    let Some(first) = page.first().map(&key) else {
        return;
    };
    if let Some(n) = page.iter().position(|a| key(a) != first) {
        page.drain(..n);
    }
}

/// Fait passer des demandes une à une, à intervalle fixe, toutes sessions confondues.
pub(crate) struct Lane(Mutex<Option<Instant>>, Duration);
impl Lane {
    pub const fn new(pause: Duration) -> Self {
        Self(Mutex::new(None), pause)
    }
    pub async fn turn(&self) {
        let at = {
            let mut next = self.0.lock().unwrap_or_else(PoisonError::into_inner);
            let at = next.map_or_else(Instant::now, |n| n.max(Instant::now()));
            *next = Some(at + self.1);
            at
        };
        sleep_until(at).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_starts_with_a_whole_order() {
        let mut page = vec![(1, 5, true), (2, 5, true), (3, 5, false), (4, 6, false)];
        whole_orders(&mut page, |a| (a.1, a.2));
        assert_eq!(page.iter().map(|a| a.0).collect::<Vec<_>>(), [3, 4]);
        // Une page faite d'un seul ordre est gardée : il faut bien avancer.
        let mut one = vec![(1, 5, true), (2, 5, true)];
        whole_orders(&mut one, |a| (a.1, a.2));
        assert_eq!(one.len(), 2);
    }

    #[test]
    fn the_past_starts_at_midnight_or_four_hours_ago() {
        let hour = Interval::H1.nanos();
        let day = 20_000 * Interval::D1.nanos();
        assert_eq!(past_start(day + 9 * hour), day);
        assert_eq!(past_start(day + hour), day - 3 * hour);
    }

    #[tokio::test]
    async fn a_hole_is_filled_page_by_page_until_its_limit() {
        let holes = Holes::default();
        let id = InstrumentId(0);
        holes.add(id, Hole::new(None, 100, 3));
        let (out, _kept) = mpsc::unbounded_channel();
        let asked = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&asked);
        let page = move |h: Hole| {
            seen.lock().unwrap().push((h.cursor, h.pages));
            let cursor = Some(h.cursor.unwrap_or(h.until) - 10);
            async move { Ok((Vec::new(), Some(Hole { cursor, ..h }))) }
        };
        let work = holes.fill(id, out, page);
        assert!(
            tokio::time::timeout(Duration::from_millis(200), work)
                .await
                .is_err()
        );
        assert_eq!(
            *asked.lock().unwrap(),
            [(None, 3), (Some(90), 2), (Some(80), 1)]
        );
    }
}
