//! Un contrat d'Hyperliquid en direct : carnet, transactions et barres.
//!
//! La bourse n'envoie que vingt niveaux par côté. Le même carnet est donc suivi deux fois : au
//! pas de cotation, puis un chiffre moins précis, donc dix fois plus loin. Les deux vues sont
//! réunies : au-delà des vingt premiers niveaux, les quantités sont exactes par groupe de prix.
//!
//! Les transactions n'ont pas de numéro. Orvane les numérote à leur arrivée ; après une
//! coupure, les trente dernières que la bourse renvoie disent s'il en manque.

use std::collections::{BTreeMap, VecDeque};

use crossbeam_channel::Sender;
use orvane_core::{
    Aggressor, Bar, BookDelta, BookSnapshot, ConnectionState, Event, Gap, Instrument, InstrumentId,
    Interval, Level, Meta, Price, Qty, Quality, Scale, ScaleError, Source, Stream, Trade, now_ns,
};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::mpsc;
use tokio::task::JoinSet;

use super::{Context, PING, STREAM, Universe, coin_of, decimals, info, universe_query, unpack};
use crate::live::{End, Error, Link, Sessions, persist, send};

const SOURCE: Source = Source::HyperliquidPerp;
/// Barres passées de chaque période ; la bourse en donne 5000 au plus.
const BARS: i64 = 1200;
/// Transactions dont on se souvient pour reconnaître celles que la bourse renvoie.
const SEEN: usize = 500;
/// Ticks réunis dans la vue éloignée du carnet.
const COARSE: i64 = 10;
const MS: i64 = 1_000_000;

fn step(decimals: i32) -> Result<Scale, ScaleError> {
    let width = usize::try_from(decimals).unwrap_or(0);
    Scale::from_step(&if width == 0 {
        "1".into()
    } else {
        format!("0.{:0>width$}", 1)
    })
}

#[derive(Debug, Clone)]
struct Contract {
    instrument: Instrument,
    /// Chiffres significatifs de la vue éloignée du carnet.
    figures: u32,
}
impl Contract {
    async fn read(http: &reqwest::Client, symbol: &str) -> Result<Self, Error> {
        let name = coin_of(symbol);
        let unknown = || Error::UnknownSymbol(symbol.to_owned());
        let dex = name.split_once(':').map_or("", |(dex, _)| dex);
        let answer: Value = info(http, universe_query(dex, true)).await?;
        // Un marché inconnu donne « null ».
        let (all, contexts): (Universe, Vec<Context>) =
            serde_json::from_value(answer).map_err(|_| unknown())?;
        let mut both = all.universe.iter().zip(&contexts);
        let (n, c) = both
            .find(|(n, _)| n.name == name && !n.is_delisted)
            .ok_or_else(unknown)?;
        Self::of(symbol, c.price().ok_or_else(unknown)?, n.sz_decimals)
    }

    fn of(symbol: &str, price: f64, size_decimals: i32) -> Result<Self, Error> {
        let digits = decimals(price, size_decimals);
        // Chiffres du cours, au pas de cotation : cinq, ou moins si les décimales manquent.
        let figures = (price.log10().floor() as i32 + 1 + digits).clamp(3, 5);
        Ok(Self {
            instrument: Instrument {
                id: InstrumentId(0),
                source: SOURCE,
                symbol: symbol.to_owned(),
                price: step(digits)?,
                qty: step(size_decimals)?,
                coarse: COARSE,
            },
            figures: figures.cast_unsigned() - 1,
        })
    }

    fn meta(&self, ts_exchange_ns: i64, ts_received_ns: i64, sequence: u64) -> Meta {
        Meta {
            instrument: self.instrument.id,
            source: SOURCE,
            ts_exchange_ns,
            ts_received_ns,
            sequence,
            quality: Quality::Live,
        }
    }

    fn bar(&self, c: &Candle, interval: Interval, received: i64) -> Result<Bar, Error> {
        let i = &self.instrument;
        let price = |text: &str| i.price.parse_nearest(text);
        let (high, low, close) = (price(&c.h)?, price(&c.l)?, price(&c.c)?);
        let volume = i.qty.parse_nearest(&c.v)?;
        let mean = (i128::from(high) + i128::from(low) + i128::from(close)) * i128::from(volume);
        let bar = Bar {
            meta: self.meta(received, received, 0),
            interval,
            start_ns: interval.start_of(c.t * MS),
            open: Price(price(&c.o)?),
            high: Price(high),
            low: Price(low),
            close: Price(close),
            buy: Qty(0),
            sell: Qty(0),
            split: false,
            // La bourse ne donne pas le montant échangé.
            notional: i64::try_from(mean / 3).map_err(|_| ScaleError::Overflow)?,
            valued: false,
            trades: c.n,
        };
        Ok(bar.unsplit(volume))
    }
}

#[derive(Debug, Deserialize)]
struct Candle {
    t: i64,
    i: String,
    o: String,
    c: String,
    h: String,
    l: String,
    v: String,
    n: u64,
}
#[derive(Debug, Deserialize)]
struct Fill {
    side: String,
    px: String,
    sz: String,
    time: i64,
    tid: u64,
}

/// Du meilleur prix au plus éloigné : prix en ticks, quantité. Les prix des ventes changent de
/// signe, pour que les deux côtés se lisent pareil.
type Side = Vec<(i64, i64)>;

/// Le carnet vu à une précision.
#[derive(Debug, Default)]
struct View {
    sides: [Side; 2],
}
#[derive(Deserialize)]
struct Snapshot {
    levels: [Vec<SnapshotLevel>; 2],
    time: i64,
    /// N'accompagne que la vue éloignée. Relevé le 23 décembre 2026, non documenté.
    spread: Option<String>,
}
#[derive(Deserialize)]
struct SnapshotLevel {
    px: String,
    sz: String,
}
#[derive(Deserialize)]
struct Diff {
    t: i64,
    l: [Vec<DiffLevel>; 2],
    /// Rangs, dans la vue précédente, des niveaux retirés.
    r: [Vec<usize>; 2],
    /// Voir [`Snapshot::spread`].
    s: Option<String>,
}
#[derive(Deserialize)]
struct DiffLevel {
    p: String,
    s: String,
}
#[derive(Deserialize)]
struct Packed {
    s: Option<Snapshot>,
    u: Option<Diff>,
    c: Option<String>,
}

impl View {
    fn reset(&mut self, i: &Instrument, new: [Vec<SnapshotLevel>; 2]) -> Result<(), ScaleError> {
        for (at, levels) in new.into_iter().enumerate() {
            let side = levels
                .iter()
                .map(|l| Ok((signed(at, i.price.parse(&l.px)?), total(i, &l.sz)?)));
            self.sides[at] = side.collect::<Result<_, ScaleError>>()?;
        }
        Ok(())
    }
    fn update(&mut self, i: &Instrument, d: Diff) -> Result<(), ScaleError> {
        for (at, (new, removed)) in d.l.into_iter().zip(d.r).enumerate() {
            let side = &mut self.sides[at];
            let mut rank = 0;
            side.retain(|_| {
                rank += 1;
                !removed.contains(&(rank - 1))
            });
            for l in new {
                let price = signed(at, i.price.parse(&l.p)?);
                let quantity = total(i, &l.s)?;
                match side.binary_search_by(|(p, _)| price.cmp(p)) {
                    Ok(at) => side[at].1 = quantity,
                    Err(at) => side.insert(at, (price, quantity)),
                }
            }
        }
        Ok(())
    }
}
/// Quantité d'un niveau. La bourse additionne les ordres en virgule flottante et envoie
/// parfois « 1104708.6000000001 ».
fn total(i: &Instrument, text: &str) -> Result<i64, ScaleError> {
    i.qty.parse_nearest(text)
}
/// `at` : 0 pour les achats, 1 pour les ventes.
fn signed(at: usize, price: i64) -> i64 {
    if at == 0 { price } else { -price }
}

/// Ticks réunis autour d'un prix, à tant de chiffres significatifs.
fn group(price: i64, figures: u32) -> i64 {
    let digits = price.abs().max(1).ilog10() + 1;
    10i64.pow(digits.saturating_sub(figures))
}

/// Les niveaux précis, puis au-delà ceux de la vue éloignée.
fn merged(fine: &Side, coarse: &Side, figures: u32) -> BTreeMap<i64, i64> {
    let mut all: BTreeMap<i64, i64> = fine.iter().copied().collect();
    let last = fine.last().map_or(i64::MAX, |l| l.0);
    for &(price, total) in coarse.iter().filter(|(p, _)| *p < last) {
        // Un prix d'achat est le bas de son groupe ; un prix de vente, le haut.
        let group = price..price + group(price, figures);
        let known: i64 = fine
            .iter()
            .filter(|(p, _)| group.contains(p))
            .map(|l| l.1)
            .sum();
        // Le bord exact du groupe des ventes appartient déjà au groupe suivant de la heatmap.
        let inside = price + i64::from(price < 0 && group.end - group.start > 1);
        let at = if inside < last { inside } else { price };
        if total > known {
            all.insert(at, total - known);
        }
    }
    all
}
fn levels(at: usize, changed: impl Iterator<Item = (i64, i64)>) -> Vec<Level> {
    let level = |(price, qty)| Level {
        price: Price(signed(at, price)),
        qty: Qty(qty),
    };
    changed.map(level).collect()
}

/// Les deux vues, et ce qui en a déjà été envoyé au moteur.
#[derive(Default)]
struct Desk {
    fine: View,
    coarse: View,
    shown: Option<[BTreeMap<i64, i64>; 2]>,
    sequence: u64,
}
impl Desk {
    fn read(&mut self, data: Value, c: &Contract, received: i64) -> Result<Option<Event>, Error> {
        let i = &c.instrument;
        let p: Packed = serde_json::from_value(data)?;
        let diff = match p.c {
            Some(text) => Some(unpack::<Diff>(&text)?),
            None => p.u,
        };
        let time = if let Some(s) = p.s {
            let view = self.view(s.spread.is_some());
            view.reset(i, s.levels)?;
            s.time
        } else if let Some(d) = diff {
            let time = d.t;
            self.view(d.s.is_some()).update(i, d)?;
            time
        } else {
            return Ok(None);
        };
        // Les deux vues sont d'abord attendues : l'une seule donnerait un faux bord.
        if self.fine.sides[0].is_empty() || self.coarse.sides[0].is_empty() {
            return Ok(None);
        }
        let now = [0, 1].map(|at| {
            let (fine, coarse) = (&self.fine.sides[at], &self.coarse.sides[at]);
            merged(fine, coarse, c.figures)
        });
        self.sequence += 1;
        let meta = c.meta(time * MS, received, self.sequence);
        let event = match &self.shown {
            None => {
                let [bids, asks] = [0, 1].map(|at| {
                    let all = now[at].iter().rev().map(|(p, q)| (*p, *q));
                    levels(at, all)
                });
                Event::BookSnapshot(BookSnapshot { meta, bids, asks })
            }
            Some(old) => {
                let [bids, asks] = [0, 1].map(|at| {
                    let (old, now) = (&old[at], &now[at]);
                    let gone = old.keys().filter(|p| !now.contains_key(p)).map(|p| (*p, 0));
                    let new = now.iter().filter(|(p, q)| old.get(p) != Some(q));
                    levels(at, gone.chain(new.map(|(p, q)| (*p, *q))))
                });
                if bids.is_empty() && asks.is_empty() {
                    return Ok(None);
                }
                Event::BookDelta(BookDelta {
                    meta,
                    first_sequence: self.sequence,
                    bids,
                    asks,
                })
            }
        };
        self.shown = Some(now);
        Ok(Some(event))
    }
    fn view(&mut self, is_coarse: bool) -> &mut View {
        if is_coarse {
            &mut self.coarse
        } else {
            &mut self.fine
        }
    }
}

/// Numéros donnés aux transactions, dans l'ordre d'arrivée.
#[derive(Default)]
struct Numbers {
    last: u64,
    seen: VecDeque<(i64, u64)>,
    /// Le prochain message est le premier d'une liaison : il répète des transactions.
    is_first: bool,
}
impl Numbers {
    /// Transactions nouvelles, et vrai s'il en manque avant elles.
    fn take(&mut self, batch: Vec<Fill>) -> (Vec<(u64, Fill)>, bool) {
        let count = batch.len();
        let new: Vec<_> = batch
            .into_iter()
            .filter(|f| !self.seen.contains(&(f.time, f.tid)))
            .collect();
        let is_lost = self.is_first && !self.seen.is_empty() && new.len() == count && count > 0;
        self.is_first = false;
        // Un numéro sauté dit au moteur que la suite est interrompue.
        self.last += u64::from(is_lost);
        let number = |f: Fill| {
            self.last += 1;
            if self.seen.len() == SEEN {
                self.seen.pop_front();
            }
            self.seen.push_back((f.time, f.tid));
            (self.last, f)
        };
        (new.into_iter().map(number).collect(), is_lost)
    }
}

fn trade(c: &Contract, number: u64, f: &Fill, received: i64) -> Result<Trade, Error> {
    Ok(Trade {
        meta: c.meta(f.time * MS, received, number),
        price: Price(c.instrument.price.parse(&f.px)?),
        qty: Qty(c.instrument.qty.parse(&f.sz)?),
        // « B » : l'acheteur est l'agresseur.
        aggressor: if f.side == "B" {
            Aggressor::Buy
        } else {
            Aggressor::Sell
        },
    })
}

/// Barres closes, puis la barre en cours.
async fn history(
    http: &reqwest::Client,
    c: &Contract,
    interval: Interval,
) -> Result<(Vec<Bar>, Option<Bar>), Error> {
    let now = now_ns();
    let request = json!({
        "coin": coin_of(&c.instrument.symbol),
        "interval": interval.code(),
        "startTime": (interval.start_of(now) - BARS * interval.nanos()) / MS,
        "endTime": now / MS,
    });
    let rows: Vec<Candle> = info(http, json!({ "type": "candleSnapshot", "req": request })).await?;
    let read = |r| c.bar(r, interval, now);
    let mut bars: Vec<Bar> = rows.iter().map(read).collect::<Result<_, _>>()?;
    let open = bars.pop_if(|b| b.start_ns >= interval.start_of(now));
    Ok((bars, open))
}

/// Tourne jusqu'à ce que le destinataire disparaisse, en se reconnectant seul.
/// `resync` demande un carnet neuf.
pub async fn run(
    http: reqwest::Client,
    symbol: &str,
    tx: Sender<Event>,
    mut resync: mpsc::UnboundedReceiver<InstrumentId>,
) {
    let mut contract: Option<Contract> = None;
    let mut numbers = Numbers::default();
    let mut sessions = Sessions::new(SOURCE, &tx);
    while sessions.begin() {
        let end = async {
            let c = match &contract {
                Some(c) => c,
                None => {
                    let c = Contract::read(&http, symbol).await?;
                    send(&tx, Event::Instruments(vec![c.instrument.clone()]))?;
                    contract.insert(c)
                }
            };
            session(&http, c, &tx, &mut numbers, &mut resync).await
        };
        let end = end.await;
        if matches!(end, Err(End::Failed(Error::Number(_)))) {
            // Le cours a changé d'ordre de grandeur : le pas de cotation aussi.
            (contract, numbers) = (None, Numbers::default());
        }
        if !sessions.pause(end).await {
            return;
        }
    }
}

async fn session(
    http: &reqwest::Client,
    c: &Contract,
    tx: &Sender<Event>,
    numbers: &mut Numbers,
    resync: &mut mpsc::UnboundedReceiver<InstrumentId>,
) -> Result<(), End> {
    #[derive(Deserialize)]
    struct Envelope {
        channel: String,
        #[serde(default)]
        data: Value,
    }
    let (id, coin) = (c.instrument.id, coin_of(&c.instrument.symbol));
    let mut link = Link::open(http, STREAM, PING).await?;
    let mut wishes = vec![
        json!({ "type": "l2", "c": coin }),
        json!({ "type": "l2", "c": coin, "s": c.figures }),
        json!({ "type": "trades", "coin": coin }),
    ];
    wishes.extend(
        Interval::ALL.map(|i| json!({ "type": "candle", "coin": coin, "interval": i.code() })),
    );
    for wish in wishes {
        let order = json!({ "method": "subscribe", "subscription": wish });
        link.say(order.to_string()).await?;
    }
    let (loaded_tx, mut loaded) = mpsc::unbounded_channel::<Event>();
    // Abandonner l'ensemble à la fin de la session arrête les requêtes en cours.
    let mut tasks = JoinSet::new();
    let (http, contract) = (http.clone(), c.clone());
    tasks.spawn(async move {
        for interval in Interval::ALL {
            let (closed, open) = persist(|| history(&http, &contract, interval)).await;
            let _ = loaded_tx.send(Event::History(id, interval, closed));
            let _ = open.map(|b| loaded_tx.send(Event::Bar(b)));
        }
        // Garde le canal ouvert.
        std::future::pending::<()>().await;
    });

    let mut desk = Desk::default();
    let mut live = false;
    numbers.is_first = true;
    let mut watch = tokio::time::interval(std::time::Duration::from_secs(1));
    loop {
        let text = tokio::select! {
            text = link.next() => text?,
            _ = watch.tick() => {
                link.check().await?;
                continue;
            }
            Some(_) = resync.recv() => {
                desk.shown = None;
                continue;
            }
            Some(event) = loaded.recv() => {
                send(tx, event)?;
                continue;
            }
        };
        if text.is_empty() {
            continue;
        }
        let m: Envelope = serde_json::from_str(&text).map_err(Error::from)?;
        let now = now_ns();
        let mut events = Vec::new();
        match m.channel.as_str() {
            "pong" if live => events.push(Event::Connection(SOURCE, ConnectionState::Live)),
            "error" => return Err(Error::Refused(m.data.to_string()).into()),
            "l2" => events.extend(desk.read(m.data, c, now)?),
            "trades" => {
                let batch: Vec<Fill> = serde_json::from_value(m.data).map_err(Error::from)?;
                let (new, is_lost) = numbers.take(batch);
                if is_lost {
                    events.push(Event::Gap(Gap {
                        instrument: id,
                        stream: Stream::Trades,
                        // La bourse ne dit pas combien.
                        missing: 1,
                    }));
                }
                for (number, f) in &new {
                    events.push(Event::Trade(trade(c, *number, f, now)?));
                }
            }
            "candle" => {
                let one: Candle = serde_json::from_value(m.data).map_err(Error::from)?;
                if let Some(interval) = Interval::from_code(&one.i) {
                    events.push(Event::Bar(c.bar(&one, interval, now)?));
                }
            }
            _ => {}
        }
        for event in events {
            if !live {
                live = true;
                send(tx, Event::Connection(SOURCE, ConnectionState::Live))?;
            }
            send(tx, event)?;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn index() -> Contract {
        Contract::of("xyz:SP500", 7320.3, 3).unwrap()
    }

    #[test]
    fn scales_follow_the_price() {
        let c = index();
        assert_eq!(c.instrument.price.step_text(), "0.1");
        assert_eq!(c.instrument.qty.step_text(), "0.001");
        assert_eq!(c.figures, 4);
        let coin = Contract::of("hl:BTC", 47_606.5, 5).unwrap();
        assert_eq!(coin.instrument.price.step_text(), "1");
        // Cinq décimales au plus pour un cours de 0,05 : quatre chiffres, puis trois.
        let small = Contract::of("hl:X", 0.053_78, 1).unwrap();
        assert_eq!(
            (small.instrument.price.step_text().as_str(), small.figures),
            ("0.00001", 3)
        );
    }

    #[test]
    fn far_levels_complete_the_twenty_first() {
        let list = |all: BTreeMap<i64, i64>| all.into_iter().collect::<Vec<_>>();
        // Achats à 200,3 et 199,8 ; au-delà, des groupes de dix ticks.
        let fine = vec![(2003, 5), (1998, 2)];
        let coarse = vec![(2000, 5), (1990, 9), (1980, 4)];
        // Le groupe 1990 à 1999 contient déjà les 2 du prix 1998 : il en reste 7.
        assert_eq!(
            list(merged(&fine, &coarse, 3)),
            [(1980, 4), (1990, 7), (1998, 2), (2003, 5)]
        );
        // Ventes à 200,4 et 200,9 ; le groupe 201,0 couvre de 200,1 à 201,0.
        let fine = vec![(-2004, 5), (-2009, 2)];
        let coarse = vec![(-2010, 8), (-2020, 6)];
        assert_eq!(
            list(merged(&fine, &coarse, 3)),
            [(-2019, 6), (-2010, 1), (-2009, 2), (-2004, 5)]
        );
        assert_eq!(group(9_999, 4), 1);
        assert_eq!(group(73_203, 4), 10);
        assert_eq!(group(-100_010, 4), 100);
    }

    #[test]
    fn a_book_is_sent_once_then_by_changes() {
        let c = index();
        let mut desk = Desk::default();
        let fine = json!({"s": {"coin": "xyz:SP500", "time": 1000, "levels": [
            [{"px": "7320.1", "sz": "18.71", "n": 3}, {"px": "7320.0", "sz": "1.586", "n": 2}],
            [{"px": "7320.2", "sz": "1.583", "n": 2}, {"px": "7320.3", "sz": "3.415", "n": 2}]]}});
        assert!(
            desk.read(fine, &c, 7).unwrap().is_none(),
            "une seule vue ne suffit pas"
        );
        // Les sommes de la bourse portent parfois une erreur d'arrondi, comme ici sur 291,216.
        let coarse = json!({"s": {"coin": "xyz:SP500", "time": 1000, "spread": "0.1", "levels": [
            [{"px": "7320.0", "sz": "20.296", "n": 5}, {"px": "7319.0", "sz": "291.21600000000001", "n": 25}],
            [{"px": "7321.0", "sz": "14.953", "n": 22}]]}});
        let Some(Event::BookSnapshot(s)) = desk.read(coarse, &c, 7).unwrap() else {
            panic!("carnet attendu")
        };
        let read = |l: &[Level]| l.iter().map(|l| (l.price.0, l.qty.0)).collect::<Vec<_>>();
        assert_eq!(
            read(&s.bids),
            [(73_201, 18_710), (73_200, 1_586), (73_190, 291_216)]
        );
        // 14,953 dans le groupe, dont 4,998 déjà connus.
        assert_eq!(
            read(&s.asks),
            [(73_202, 1_583), (73_203, 3_415), (73_209, 9_955)]
        );
        // Le premier achat disparaît, le second grossit.
        let diff = json!({"u": {"c": "xyz:SP500", "t": 1500, "l": [[{"p": "7320.0", "s": "1.9999999999999998"}], []], "r": [[0], []]}});
        let Some(Event::BookDelta(d)) = desk.read(diff, &c, 8).unwrap() else {
            panic!("mise à jour attendue")
        };
        assert_eq!((d.first_sequence, d.meta.sequence), (2, 2));
        assert_eq!(read(&d.bids), [(73_201, 0), (73_200, 2_000)]);
        assert!(d.asks.is_empty());
    }

    fn fill(time: i64, tid: u64) -> Fill {
        Fill {
            side: "B".into(),
            px: "7320.2".into(),
            sz: "0.273".into(),
            time,
            tid,
        }
    }

    #[test]
    fn repeated_trades_say_whether_some_are_missing() {
        let mut n = Numbers {
            is_first: true,
            ..Numbers::default()
        };
        let ids = |new: &[(u64, Fill)]| new.iter().map(|(n, f)| (*n, f.tid)).collect::<Vec<_>>();
        let (new, lost) = n.take(vec![fill(1, 10), fill(2, 11)]);
        assert_eq!((ids(&new), lost), (vec![(1, 10), (2, 11)], false));
        let (new, lost) = n.take(vec![fill(3, 12)]);
        assert_eq!((ids(&new), lost), (vec![(3, 12)], false));
        // Nouvelle liaison : deux transactions connues, une nouvelle.
        n.is_first = true;
        let (new, lost) = n.take(vec![fill(2, 11), fill(3, 12), fill(4, 13)]);
        assert_eq!((ids(&new), lost), (vec![(4, 13)], false));
        // Rien de connu : des transactions ont été manquées, un numéro est sauté.
        n.is_first = true;
        let (new, lost) = n.take(vec![fill(9, 20)]);
        assert_eq!((ids(&new), lost), (vec![(6, 20)], true));
    }

    // Messages reçus de la bourse le 23 décembre 2026.
    #[test]
    fn trades_and_bars_of_the_index() {
        let c = index();
        let t = trade(&c, 4, &fill(1_797_986_050_224, 1), 5).unwrap();
        assert_eq!(
            (t.price, t.qty, t.aggressor),
            (Price(73_202), Qty(273), Aggressor::Buy)
        );
        assert_eq!(
            (t.meta.ts_exchange_ns, t.meta.sequence),
            (1_797_986_050_224 * MS, 4)
        );
        let candle: Candle = serde_json::from_str(r#"{"t":1797986040000,"T":1797986099999,"s":"xyz:SP500","i":"1m","o":"7320.2","c":"7320.2","h":"7320.2","l":"7320.2","v":"3.099","n":3}"#).unwrap();
        let b = c.bar(&candle, Interval::M1, 5).unwrap();
        assert_eq!(
            (b.volume(), b.trades, b.split, b.valued),
            (3099, 3, false, false)
        );
        assert_eq!(b.notional, 73_202 * 3099);
    }
}
