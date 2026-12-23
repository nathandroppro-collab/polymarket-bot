//! Replay : un enregistrement rejoué par le même moteur que le direct.
//!
//! Les transactions et le carnet repassent par [`State::on_event`], dans leur ordre d'arrivée et
//! à la vitesse voulue. Les barres, qui ne sont pas enregistrées, partent de l'historique de la
//! bourse puis se construisent transaction par transaction. Rien de ce qui suit l'instant rejoué
//! n'est donné sans qu'on le demande : voir la décision 0017.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crossbeam_channel::{Receiver, RecvTimeoutError, Sender, unbounded};
use orvane_core::{Bar, Instrument, InstrumentId, Interval, Price, Scale, now_ns};
use orvane_recorder::{Stretch, instruments, stretches};
use serde::{Deserialize, Serialize};

use crate::deck::{Deck, Subject, rebuilt};
use crate::options::Moment;
use crate::trading::{Markets, Trading};
use crate::{SECOND, State, bars, frame::ms, lock};

/// Un marché rejoué porte le nom du vrai, précédé de ceci.
pub const PREFIX: &str = "rejeu:";
const HIDDEN: &str = "rejeu:MASQUE";

const MINUTE: i64 = Interval::M1.nanos();
const DAY: i64 = Interval::D1.nanos();
const WEEK: i64 = 7 * DAY;
/// Pause du fil entre deux avancées, et temps qu'une seule avancée peut rattraper.
const TICK: Duration = Duration::from_millis(5);
const CATCH_UP: Duration = Duration::from_millis(50);
/// Rythme de l'enregistrement du compte, et du fil quand rien n'avance.
const IDLE: Duration = Duration::from_secs(1);
const SPEEDS: std::ops::RangeInclusive<f64> = 0.1..=100.0;
/// Une période se parcourt sans la rouvrir sur ce nombre de jours UTC.
const DAYS: i64 = 2;
/// Un saut en avant de moins que cela se joue ; au-delà, le moteur repart de l'instant voulu,
/// sauf si le compte a quelque chose en cours.
const NEAR: i64 = 10 * MINUTE;
/// Un long saut joué donne de ses nouvelles à ce rythme, en temps rejoué.
const SLICE: i64 = 5 * MINUTE;
/// Un enregistrement plus court ne se propose pas.
const SHORTEST: i64 = 10 * SECOND;
/// Un exercice à l'aveugle laisse voir ce temps avant lui, et laisse au moins ce temps à jouer.
const BLIND_PAST: i64 = 5 * MINUTE;
const BLIND_LEFT: i64 = 20 * MINUTE;
/// Les heures masquées tombent autour du lundi 1er janvier 2001, le même jour de la semaine et à
/// la même heure.
const MASKED_NS: i64 = 978_307_200 * SECOND;

/// Demande de l'interface. Les heures sont celles qu'elle affiche, en millisecondes.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Control {
    Open {
        at: f64,
    },
    /// Un marché et un moment tirés au hasard, dont le nom et la date sont cachés.
    Blind,
    /// Dit quel marché et quel jour étaient cachés.
    Reveal,
    Play,
    Pause,
    Speed {
        speed: f64,
    },
    Seek {
        at: f64,
    },
    /// Avance d'une durée, ou jusqu'à la énième transaction d'un marché.
    Step {
        #[serde(default)]
        seconds: f64,
        #[serde(default)]
        trades: u32,
        #[serde(default)]
        symbol: String,
    },
    Close,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Truth {
    symbol: String,
    /// À ajouter aux heures affichées pour retrouver les vraies.
    shift_ms: f64,
}
/// Ce que l'interface montre du replay.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playing {
    /// Marchés rejoués, tels que les écrans les demandent ; vide : aucun replay.
    symbols: Vec<String>,
    from_ms: f64,
    to_ms: f64,
    now_ms: f64,
    speed: f64,
    is_playing: bool,
    is_blind: bool,
    is_loading: bool,
    truth: Option<Truth>,
    error: Option<String>,
    /// Barres tirées de l'historique de la bourse ; sinon, de l'enregistrement seul.
    has_history: bool,
}
/// Enregistrement disponible.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    symbol: String,
    from_ms: f64,
    to_ms: f64,
}

/// État à lire, et son rang : il change à chaque saut, et l'interface oublie alors ce qu'elle
/// gardait du précédent.
#[derive(Default, Clone)]
pub struct Shown {
    pub rank: u64,
    pub state: Option<Arc<Mutex<State>>>,
}

#[derive(Default)]
struct Shared {
    status: Mutex<Playing>,
    shown: Mutex<Shown>,
    /// Barres d'une minute de la période, pour choisir un moment.
    minutes: Mutex<HashMap<String, (Instrument, Vec<Bar>)>>,
}
impl Shared {
    fn show(&self, state: Option<Arc<Mutex<State>>>) {
        let mut shown = lock(&self.shown);
        shown.rank += 1;
        shown.state = state;
    }
}

pub struct Replay {
    root: PathBuf,
    shared: Arc<Shared>,
    orders: Sender<Control>,
    pub trading: Trading,
}

impl Replay {
    /// `online` : les barres d'avant l'enregistrement peuvent être demandées à la bourse.
    pub fn new(root: PathBuf, trading: Trading, online: bool) -> std::io::Result<Self> {
        let (orders, wanted) = unbounded();
        let shared = Arc::new(Shared::default());
        let player = Player {
            root: root.clone(),
            shared: Arc::clone(&shared),
            saved: (trading.rank(), Instant::now()),
            trading: trading.clone(),
            online,
            deck: None,
            running: None,
            speed: 1.0,
        };
        std::thread::Builder::new()
            .name("replay".into())
            .spawn(move || player.run(&wanted))?;
        Ok(Self {
            root,
            shared,
            orders,
            trading,
        })
    }

    pub fn control(&self, wanted: Control) {
        if let Control::Open { .. } | Control::Blind | Control::Seek { .. } = wanted {
            let mut s = lock(&self.shared.status);
            (s.is_loading, s.error) = (true, None);
        }
        let _ = self.orders.send(wanted);
    }
    pub fn status(&self) -> Playing {
        lock(&self.shared.status).clone()
    }
    /// Instant rejoué, pour ce qui ne passe pas par le moteur. `None` : aucun replay, ou un
    /// exercice à l'aveugle.
    pub fn moment(&self) -> Option<Moment> {
        let s = self.status();
        (!s.symbols.is_empty() && !s.is_blind).then_some(Moment {
            now: s.now_ms as i64,
            from: s.from_ms as i64,
            to: s.to_ms as i64,
        })
    }
    pub fn shown(&self) -> Shown {
        lock(&self.shared.shown).clone()
    }
    /// Marchés rejoués, et heure du replay.
    pub fn markets(&self) -> Option<(Markets, i64)> {
        let state = self.shown().state?;
        let now = lock(&state).now();
        let extras = None;
        Some((Markets { state, extras }, now))
    }

    pub fn sessions(&self) -> Vec<Session> {
        let known = instruments(&self.root).unwrap_or_default();
        let of = |i: &Instrument| {
            let symbol = i.symbol.clone();
            let mut found = stretches(&self.root, i).unwrap_or_default();
            found.retain(|s| s.to_ns - s.from_ns >= SHORTEST);
            found.into_iter().map(move |s| Session {
                symbol: symbol.clone(),
                from_ms: ms(s.from_ns),
                to_ms: ms(s.to_ns),
            })
        };
        known.iter().flat_map(of).collect()
    }

    /// Barres d'une minute de la période, `[début, o, h, l, c, volume]`. Ce qui suit l'instant
    /// rejoué n'est donné que si `all` le demande, et jamais pendant un exercice à l'aveugle.
    pub fn minutes(&self, symbol: &str, all: bool) -> Vec<[f64; 6]> {
        let (all, now_ms) = {
            let s = lock(&self.shared.status);
            (all && (!s.is_blind || s.truth.is_some()), s.now_ms)
        };
        let known = lock(&self.shared.minutes);
        let Some((i, bars)) = known.get(symbol) else {
            return Vec::new();
        };
        let ended = |b: &&Bar| all || ms(b.start_ns + MINUTE) <= now_ms;
        let price = |p: Price| i.price.to_f64(p.0);
        let row = |b: &Bar| {
            let [o, h, l, c] = [b.open, b.high, b.low, b.close].map(price);
            [ms(b.start_ns), o, h, l, c, i.qty.to_f64(b.volume())]
        };
        bars.iter().filter(ended).map(row).collect()
    }
}

/// Fil du replay : lui seul fait avancer le temps.
struct Player {
    root: PathBuf,
    shared: Arc<Shared>,
    trading: Trading,
    online: bool,
    deck: Option<Deck>,
    /// Depuis quand le temps s'écoule, et l'heure rejouée à cet instant.
    running: Option<(Instant, i64)>,
    speed: f64,
    saved: (u64, Instant),
}

impl Player {
    fn run(mut self, wanted: &Receiver<Control>) {
        loop {
            let wait = if self.running.is_some() { TICK } else { IDLE };
            match wanted.recv_timeout(wait) {
                Ok(control) => self.obey(control),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => break,
            }
            self.advance();
            self.save();
        }
        self.leave();
        let _ = self.trading.save();
    }
    fn tell(&self, change: impl FnOnce(&mut Playing)) {
        change(&mut lock(&self.shared.status));
    }

    fn obey(&mut self, control: Control) {
        let ns = |v: f64| (v * 1e6) as i64;
        let error = match control {
            Control::Open { at } => self.open(ns(at)).err(),
            Control::Blind => self.blind().err(),
            Control::Seek { at } => self.seek(ns(at)).err(),
            Control::Close => {
                self.clear();
                self.tell(|s| *s = Playing::default());
                None
            }
            other => {
                self.steer(other);
                None
            }
        };
        self.report();
        self.tell(|s| (s.is_loading, s.error) = (false, error));
    }

    fn steer(&mut self, control: Control) {
        let Some(d) = &mut self.deck else { return };
        match control {
            Control::Play if d.now < d.subject.to => {
                self.running = Some((Instant::now(), d.now));
            }
            Control::Pause => self.running = None,
            Control::Speed { speed } => {
                self.speed = speed.clamp(*SPEEDS.start(), *SPEEDS.end());
                self.running = self.running.map(|_| (Instant::now(), d.now));
            }
            Control::Step {
                seconds,
                trades,
                symbol,
            } => {
                self.running = None;
                if trades > 0 {
                    let shown = &d.subject.shown;
                    let of = shown.iter().find(|i| i.symbol == symbol).map(|i| i.id);
                    d.play_trades(trades, of);
                } else {
                    let until = d.now + (seconds.clamp(0.0, 86_400.0) * 1e9) as i64;
                    self.reach(until);
                }
            }
            Control::Reveal => {
                let truth = Truth {
                    symbol: d.subject.instruments[0].symbol.clone(),
                    shift_ms: ms(d.subject.shift),
                };
                self.tell(|s| s.truth = Some(truth));
            }
            _ => {}
        }
    }

    /// Joue tout jusqu'à `until`, d'une traite.
    fn reach(&mut self, until: i64) {
        while let Some(d) = &mut self.deck
            && d.now < until.min(d.subject.to)
        {
            d.play((d.now + SLICE).min(until));
            self.report();
        }
    }

    fn seek(&mut self, at: i64) -> Result<(), String> {
        let Some(d) = &mut self.deck else {
            return Ok(());
        };
        let (from, to) = (d.subject.from, d.subject.to);
        let at = (at + d.subject.shift).clamp(from, (to - SECOND).max(from));
        let ahead = at - d.now;
        if ahead >= 0 && (ahead <= NEAR || self.trading.is_busy()) {
            self.reach(at);
        } else {
            // Un compte ne revient pas en arrière : ce qu'il avait en cours est fermé.
            self.trading.leave(d.shown_now());
            d.load(at).map_err(|e| e.to_string())?;
            self.trading.arrive(d.shown_now());
            self.shared.show(Some(Arc::clone(&d.state)));
        }
        if let (Some(d), Some(_)) = (&self.deck, self.running) {
            self.running = Some((Instant::now(), d.now));
        }
        Ok(())
    }

    /// Fait avancer le temps, puis les ordres simulés.
    fn advance(&mut self) {
        let Some(d) = &mut self.deck else { return };
        if let Some((since, from)) = self.running {
            let elapsed = |t: Duration| (t.as_nanos() as f64 * self.speed) as i64;
            let wanted = from + elapsed(since.elapsed());
            // Une machine trop lente rejoue moins vite, sans jamais prendre de retard à rattraper.
            let most = d.now + elapsed(CATCH_UP);
            let has_jumped = d.play(wanted.min(most));
            if has_jumped || wanted > most {
                self.running = Some((Instant::now(), d.now));
            }
            if d.now >= d.subject.to {
                self.running = None;
            }
        }
        let (state, now) = (Arc::clone(&d.state), d.shown_now());
        let extras = None;
        self.trading.step(&Markets { state, extras }, now);
        self.report();
    }
    fn report(&self) {
        let Some(d) = &self.deck else { return };
        let (shift, to) = (d.subject.shift, d.subject.to);
        self.tell(|s| {
            (s.now_ms, s.to_ms) = (ms(d.now - shift), ms(to - shift));
            s.is_playing = self.running.is_some();
            s.speed = self.speed;
        });
    }
    /// Le compte du replay a son propre dossier, écrit au plus une fois par seconde.
    fn save(&mut self) {
        let rank = self.trading.rank();
        if rank == self.saved.0 || self.saved.1.elapsed() < IDLE {
            return;
        }
        if let Err(e) = self.trading.save() {
            eprintln!("Compte du replay non enregistré : {e}");
        }
        self.saved = (rank, Instant::now());
    }
    fn leave(&self) {
        if let Some(d) = &self.deck {
            self.trading.leave(d.shown_now());
        }
    }
    /// Referme le replay en cours.
    fn clear(&mut self) {
        self.leave();
        (self.deck, self.running) = (None, None);
        self.shared.show(None);
        lock(&self.shared.minutes).clear();
    }

    /* ---------- Ouverture ---------- */

    /// Tous les instruments enregistrés à cet instant, sur la même période.
    fn open(&mut self, at: i64) -> Result<(), String> {
        let mut kept: Vec<Instrument> = Vec::new();
        let mut whole: Option<Stretch> = None;
        for i in instruments(&self.root).map_err(|e| e.to_string())? {
            let found = stretches(&self.root, &i).map_err(|e| e.to_string())?;
            let covers = |s: &&Stretch| (s.from_ns..s.to_ns).contains(&at);
            let Some(s) = found.iter().find(covers) else {
                continue;
            };
            whole = Some(whole.map_or(*s, |w| Stretch {
                from_ns: w.from_ns.min(s.from_ns),
                to_ns: w.to_ns.max(s.to_ns),
            }));
            let id = InstrumentId(kept.len() as u32);
            kept.push(Instrument { id, ..i });
        }
        let stretch = whole.ok_or("REPLAY_NOTHING")?;
        let named = |i: &Instrument| Instrument {
            symbol: format!("{PREFIX}{}", i.symbol),
            ..i.clone()
        };
        let shown = kept.iter().map(named).collect();
        self.start(kept, shown, stretch, 0, at)
    }

    fn blind(&mut self) -> Result<(), String> {
        let mut choices = Vec::new();
        for i in instruments(&self.root).map_err(|e| e.to_string())? {
            for s in stretches(&self.root, &i).map_err(|e| e.to_string())? {
                let room = (s.to_ns - s.from_ns - BLIND_PAST - BLIND_LEFT) / SECOND;
                if room > 0 {
                    choices.push((i.clone(), s, room));
                }
            }
        }
        let total: i64 = choices.iter().map(|(.., room)| room).sum();
        if total == 0 {
            return Err("REPLAY_SHORT".into());
        }
        // L'heure de la demande, brassée, suffit : personne ne la choisit au milliardième près.
        let seed = (now_ns() as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 20;
        let mut pick = (seed % total as u64) as i64;
        for (i, stretch, room) in choices {
            if pick >= room {
                pick -= room;
                continue;
            }
            let at = stretch.from_ns + BLIND_PAST + pick * SECOND;
            let shift = (at - MASKED_NS).div_euclid(WEEK) * WEEK;
            let hidden = Instrument {
                id: InstrumentId(0),
                symbol: HIDDEN.into(),
                ..i.clone()
            };
            return self.start(vec![i], vec![hidden], stretch, shift, at);
        }
        Err("REPLAY_SHORT".into())
    }

    fn start(
        &mut self,
        mut instruments: Vec<Instrument>,
        mut shown: Vec<Instrument>,
        stretch: Stretch,
        shift: i64,
        at: i64,
    ) -> Result<(), String> {
        let is_blind = shown[0].symbol == HIDDEN;
        self.clear();
        self.tell(|s| {
            *s = Playing {
                is_loading: true,
                is_blind,
                ..Playing::default()
            };
        });
        for (k, i) in instruments.iter_mut().enumerate() {
            i.id = InstrumentId(k as u32);
        }
        let first = Interval::D1.start_of(at);
        let from = first.max(stretch.from_ns);
        let to = (first + DAYS * DAY).min(stretch.to_ns);
        let online = self.online.then(|| bars::download(&instruments, from, to));
        let online = online.flatten();
        let has_history = online.is_some();
        let known = online.unwrap_or_else(|| {
            let all = instruments.iter();
            all.map(|i| rebuilt(&self.root, i, from, to)).collect()
        });
        if is_blind {
            let last = known[0].closed(Interval::M1, at).last();
            shown[0] = masked(&shown[0], last.map_or(0, |b| b.close.0));
        }
        let subject = Subject {
            root: self.root.clone(),
            instruments,
            shown,
            stretch,
            from,
            to,
            shift,
            known,
        };
        let deck = Deck::open(subject, self.trading.clone(), at).map_err(|e| e.to_string())?;
        let s = &deck.subject;
        self.trading.arrive(deck.shown_now());
        {
            let mut minutes = lock(&self.shared.minutes);
            for (i, known) in s.shown.iter().zip(&s.known) {
                minutes.insert(i.symbol.clone(), (i.clone(), s.minutes(known)));
            }
        }
        self.tell(|p| {
            p.symbols = s.shown.iter().map(|i| i.symbol.clone()).collect();
            p.from_ms = ms(s.from - shift);
            p.has_history = has_history;
        });
        self.shared.show(Some(Arc::clone(&deck.state)));
        self.deck = Some(deck);
        Ok(())
    }
}

/// Le prix affiché tombe entre 100 et 1 000, et la quantité change d'autant : les montants
/// restent les vrais, et le marché ne se reconnaît pas à son cours.
fn masked(i: &Instrument, ticks: i64) -> Instrument {
    let amount = i.price.to_f64(1) * i.qty.to_f64(1);
    let step = |digits: i32| {
        let text = if digits > 0 {
            format!("0.{}1", "0".repeat(digits as usize - 1))
        } else {
            format!("1{}", "0".repeat(digits.unsigned_abs() as usize))
        };
        Scale::from_step(&text).ok()
    };
    let digits = ticks.max(1).ilog10() as i32 - 2;
    let found = step(digits).and_then(|price| {
        let qty = step(-(amount / price.to_f64(1)).log10().round() as i32)?;
        // Un pas qui n'est pas une puissance de dix fausserait les montants.
        let is_exact = (price.to_f64(1) * qty.to_f64(1) / amount - 1.0).abs() < 1e-9;
        is_exact.then_some((price, qty))
    });
    let (price, qty) = found.unwrap_or((i.price, i.qty));
    Instrument {
        price,
        qty,
        ..i.clone()
    }
}

#[cfg(test)]
mod tests {
    use orvane_core::{Aggressor, Event, Meta, Qty, Quality, Source, Trade};
    use orvane_recorder::Recorder;

    use super::*;

    const START: i64 = 1_798_000_000 * SECOND;

    /// Une transaction par demi-seconde pendant `seconds`, puis l'arrêt du programme.
    fn record(root: &std::path::Path, seconds: i64) {
        let i = Instrument {
            id: InstrumentId(0),
            source: Source::BinanceSpot,
            symbol: "BTCUSDT".into(),
            price: Scale::from_step("0.01").unwrap(),
            qty: Scale::from_step("0.001").unwrap(),
            coarse: 1,
        };
        let mut recorder = Recorder::new(root, &[i]);
        for n in 0..=seconds * 2 {
            let at = START + n * SECOND / 2;
            let trade = Trade {
                meta: Meta {
                    instrument: InstrumentId(0),
                    source: Source::BinanceSpot,
                    ts_exchange_ns: at,
                    ts_received_ns: at,
                    sequence: n as u64 + 1,
                    quality: Quality::Live,
                },
                price: Price(10_000 + n % 3),
                qty: Qty(1000),
                aggressor: Aggressor::Buy,
            };
            recorder.record(&Event::Trade(trade), at).unwrap();
        }
        recorder.flush().unwrap();
    }
    fn wait(replay: &Replay, what: impl Fn(&Playing) -> bool) -> Playing {
        let limit = Instant::now() + Duration::from_secs(10);
        loop {
            let s = replay.status();
            if !s.is_loading && what(&s) {
                return s;
            }
            assert!(Instant::now() < limit, "{s:?}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }
    fn is_at(ms: f64) -> impl Fn(&Playing) -> bool {
        move |s| !s.symbols.is_empty() && (s.now_ms - ms).abs() < 1.0
    }

    #[test]
    fn a_short_recording_is_played_to_its_true_end() {
        let dir = tempfile::tempdir().unwrap();
        record(dir.path(), 40);
        let replay = Replay::new(dir.path().into(), Trading::blank(), false).unwrap();
        let sessions = replay.sessions();
        assert_eq!(sessions.len(), 1);
        let (from, to) = (sessions[0].from_ms, sessions[0].to_ms);
        assert_eq!((from, to.floor()), (ms(START), ms(START + 40 * SECOND)));

        let step = |seconds: f64, trades: u32| Control::Step {
            seconds,
            trades,
            symbol: "rejeu:BTCUSDT".into(),
        };
        replay.control(Control::Open { at: to - 1500.0 });
        wait(&replay, is_at(to - 1500.0));
        replay.control(step(1.0, 0));
        wait(&replay, is_at(to - 500.0));
        // Au-delà de la fin, il n'y a rien à jouer.
        replay.control(step(60.0, 0));
        wait(&replay, is_at(to));
        replay.control(Control::Play);
        assert!(!wait(&replay, is_at(to)).is_playing);
        // Une transaction à la fois, après un retour en arrière.
        replay.control(Control::Seek { at: from + 5100.0 });
        wait(&replay, is_at(from + 5100.0));
        replay.control(step(0.0, 1));
        wait(&replay, is_at(from + 5500.0));
        replay.control(step(0.0, 3));
        wait(&replay, is_at(from + 7000.0));
        // Trop court pour un exercice : ce qui était ouvert le reste.
        replay.control(Control::Blind);
        let s = wait(&replay, |s| s.error.is_some());
        assert_eq!(s.error.as_deref(), Some("REPLAY_SHORT"));
        assert_eq!(s.symbols, ["rejeu:BTCUSDT"]);
        replay.control(Control::Close);
        wait(&replay, |s| s.symbols.is_empty());
    }

    #[test]
    fn a_few_seconds_are_not_offered() {
        let dir = tempfile::tempdir().unwrap();
        record(dir.path(), 1);
        let replay = Replay::new(dir.path().into(), Trading::blank(), false).unwrap();
        assert_eq!(replay.sessions(), []);
        // Demandés par leur heure, ils s'ouvrent sans faire tomber le fil du replay.
        replay.control(Control::Open { at: ms(START) });
        wait(&replay, is_at(ms(START)));
        replay.control(Control::Seek {
            at: ms(START + 9 * SECOND),
        });
        let s = wait(&replay, |s| !s.symbols.is_empty());
        assert!(s.now_ms <= s.to_ms);
    }
}
