//! Fil d'enregistrement : le disque ne ralentit jamais les calculs.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::JoinHandle;

use crossbeam_channel::{Receiver, Sender, bounded};
use orvane_core::{BookSnapshot, Event, Instrument, now_ns};
use orvane_recorder::{Recorder, enforce_limit, usage};
use serde::{Deserialize, Serialize};

use crate::QUEUE;

const CHECK_NS: i64 = 60 * 1_000_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recording {
    pub enabled: bool,
    pub max_gigabytes: f64,
}

impl Default for Recording {
    fn default() -> Self {
        Self {
            enabled: true,
            max_gigabytes: 50.0,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStatus {
    pub enabled: bool,
    pub directory: String,
    pub bytes: u64,
    pub max_bytes: u64,
    pub events: u64,
    /// Événements qui n'ont pas pu être écrits.
    pub lost: u64,
    pub error: Option<String>,
}

pub enum Order {
    Start(Vec<Instrument>),
    Record(Event),
    /// Carnet entier du moment : voir [`Recorder::mark`].
    Mark(BookSnapshot),
    Configure(Recording),
    Stop,
}

pub struct Writer {
    pub orders: Sender<Order>,
    pub status: Arc<Mutex<RecordingStatus>>,
    pub thread: JoinHandle<()>,
}

pub fn spawn(root: PathBuf, config: Recording) -> std::io::Result<Writer> {
    let (orders, rx) = bounded(QUEUE);
    let status = Arc::new(Mutex::new(RecordingStatus {
        directory: root.display().to_string(),
        ..RecordingStatus::default()
    }));
    let shared = Arc::clone(&status);
    let thread = std::thread::Builder::new()
        .name("enregistrement".into())
        .spawn(move || work(&root, config, &rx, &shared))?;
    Ok(Writer {
        orders,
        status,
        thread,
    })
}

struct Job<'a> {
    root: &'a PathBuf,
    config: Recording,
    instruments: Vec<Instrument>,
    recorder: Option<Recorder>,
    /// Événements encore en mémoire dans l'enregistreur.
    pending: u64,
    status: &'a Mutex<RecordingStatus>,
}

impl Job<'_> {
    fn update(&self, change: impl FnOnce(&mut RecordingStatus)) {
        change(&mut self.status.lock().unwrap_or_else(PoisonError::into_inner));
    }

    fn open(&mut self) {
        let ready = self.config.enabled && !self.instruments.is_empty();
        self.recorder = ready.then(|| Recorder::new(self.root, &self.instruments));
        self.pending = 0;
    }

    fn close(&mut self) {
        if let Some(mut r) = self.recorder.take()
            && let Err(e) = r.flush()
        {
            self.failed(&e);
        }
    }

    /// Les lignes en mémoire sont perdues, et le disent.
    fn failed(&mut self, e: &orvane_recorder::Error) {
        let lost = self.pending;
        self.update(|s| {
            s.error = Some(e.to_string());
            s.lost += lost;
        });
    }

    fn check_space(&self) {
        let max_bytes = (self.config.max_gigabytes.max(0.0) * 1e9) as u64;
        let checked = enforce_limit(self.root, max_bytes).and_then(|()| usage(self.root));
        self.update(|s| {
            s.enabled = self.config.enabled;
            s.max_bytes = max_bytes;
            match checked {
                Ok(bytes) => s.bytes = bytes,
                Err(e) => s.error = Some(e.to_string()),
            }
        });
    }
}

fn work(
    root: &PathBuf,
    config: Recording,
    orders: &Receiver<Order>,
    status: &Mutex<RecordingStatus>,
) {
    let mut job = Job {
        root,
        config,
        instruments: Vec::new(),
        recorder: None,
        pending: 0,
        status,
    };
    job.check_space();
    let mut checked = now_ns();
    for order in orders {
        match order {
            Order::Stop => break,
            Order::Start(instruments) => {
                job.close();
                job.instruments = instruments;
                job.open();
            }
            Order::Configure(config) if config == job.config => {}
            Order::Configure(config) => {
                if config.enabled != job.config.enabled {
                    job.close();
                    job.config = config;
                    job.open();
                }
                job.config = config;
                job.check_space();
            }
            Order::Mark(book) => {
                if let Some(r) = &mut job.recorder {
                    r.mark(&book);
                }
            }
            Order::Record(event) => {
                let Some(r) = &mut job.recorder else { continue };
                match r.record(&event, now_ns()) {
                    Ok(flushed) => {
                        job.pending = if flushed { 1 } else { job.pending + 1 };
                        job.update(|s| {
                            s.events += 1;
                            if flushed {
                                s.error = None;
                            }
                        });
                    }
                    Err(e) => {
                        job.pending += 1;
                        job.failed(&e);
                        job.open();
                    }
                }
            }
        }
        if now_ns() - checked >= CHECK_NS {
            job.check_space();
            checked = now_ns();
        }
    }
    job.close();
}
