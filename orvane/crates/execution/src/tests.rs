//! Chaque cas est vérifié à la main : pas de prix 0,1, pas de quantité 0,01, donc un tick fois
//! un pas vaut 0,001 dollar.

use orvane_book::Book;
use orvane_core::{
    Aggressor, BookSnapshot, Instrument, InstrumentId, Level, Meta, Price, Qty, Quality, Scale,
    Source, Trade,
};

use crate::order::Target;
use crate::*;

const S: i64 = 1_000_000_000;
const MIN: i64 = 60 * S;
/// Midi, un jour quelconque.
const T0: i64 = 20_000 * 86_400 * S + 43_200 * S;
const SYMBOL: &str = "BTC-USDT-SWAP";

fn meta(ts: i64) -> Meta {
    Meta {
        instrument: InstrumentId(0),
        source: Source::OkxSwap,
        ts_exchange_ns: ts,
        ts_received_ns: ts,
        sequence: 1,
        quality: Quality::Live,
    }
}
/// Prix en dollars et quantités, du meilleur au plus éloigné.
fn book(bids: &[(f64, f64)], asks: &[(f64, f64)]) -> Book {
    let side = |l: &[(f64, f64)]| {
        l.iter()
            .map(|(p, q)| Level {
                price: Price((p * 10.0).round() as i64),
                qty: Qty((q * 100.0).round() as i64),
            })
            .collect()
    };
    Book::from_snapshot(&BookSnapshot {
        meta: meta(0),
        bids: side(bids),
        asks: side(asks),
    })
    .unwrap()
}
fn usual() -> Book {
    book(
        &[(99.9, 5.0), (99.8, 10.0), (99.0, 100.0), (90.0, 500.0)],
        &[(100.0, 5.0), (100.1, 10.0), (101.0, 100.0), (110.0, 500.0)],
    )
}
fn trade(ts: i64, price: f64, qty: f64, aggressor: Aggressor) -> Trade {
    Trade {
        meta: meta(ts),
        price: Price((price * 10.0).round() as i64),
        qty: Qty((qty * 100.0).round() as i64),
        aggressor,
    }
}
use Aggressor::{Buy as Bought, Sell as Sold};

/// Un compte, un marché, et l'heure qu'il est.
struct Lab {
    desk: Desk,
    book: Book,
    now: i64,
    keys: u32,
}
impl Lab {
    fn new() -> Self {
        Self::with(|_| {})
    }
    fn with(change: impl Fn(&mut Settings)) -> Self {
        let mut settings = Settings {
            capital: 100_000.0,
            ..Settings::default()
        };
        settings.limits.order = 1e6;
        settings.limits.exposure = 50.0;
        settings.limits.daily_loss = 50_000.0;
        settings.limits.per_second = 50;
        change(&mut settings);
        let mut lab = Self {
            desk: Desk::new(settings, T0),
            book: usual(),
            now: T0,
            keys: 0,
        };
        lab.meet();
        lab
    }
    fn meet(&mut self) {
        let instrument = Instrument {
            id: InstrumentId(0),
            source: Source::OkxSwap,
            symbol: SYMBOL.into(),
            price: Scale::from_step("0.1").unwrap(),
            qty: Scale::from_step("0.01").unwrap(),
            coarse: 1,
        };
        let depth = Depth {
            book: &self.book,
            ts_ns: self.now,
        };
        self.desk.meet(&instrument, Some(depth), None);
    }
    fn order(&mut self, side: Side, kind: Kind, qty: f64) -> NewOrder {
        self.keys += 1;
        NewOrder {
            key: format!("k{}", self.keys),
            symbol: SYMBOL.into(),
            side,
            kind,
            qty,
            limit: None,
            stop: None,
            trail: None,
            post_only: false,
            reduce_only: false,
            exits: None,
            origin: Origin::Ticket,
        }
    }
    fn act(&mut self, action: Action) -> Result<Vec<u64>, Refusal> {
        self.meet();
        self.desk.act(action, self.now)
    }
    fn send(&mut self, order: NewOrder) -> u64 {
        let orders = vec![order];
        self.act(Action::Submit {
            orders,
            linked: false,
        })
        .unwrap()[0]
    }
    /// Le temps passe, sans événement.
    fn wait(&mut self, ns: i64) {
        self.now += ns;
        let depth = Depth {
            book: &self.book,
            ts_ns: self.now,
        };
        self.desk.on_time(SYMBOL, self.now, Some(depth));
    }
    fn trades(&mut self, price: f64, qty: f64, aggressor: Aggressor) {
        self.now += 1_000_000;
        // Le carnet date d'avant la transaction, comme chez les bourses.
        let depth = Depth {
            book: &self.book,
            ts_ns: self.now - 1_000_000,
        };
        self.desk.on_time(SYMBOL, self.now, Some(depth));
        let t = trade(self.now, price, qty, aggressor);
        self.desk.on_trade(SYMBOL, &t, Some(depth));
    }
    fn quotes(&mut self, book: Book) {
        self.now += 1_000_000;
        self.book = book;
        let depth = Depth {
            book: &self.book,
            ts_ns: self.now,
        };
        self.desk.on_book(SYMBOL, depth, self.now);
    }
    fn view(&self) -> serde_json::Value {
        serde_json::to_value(self.desk.view(0)).unwrap()
    }
    /// Quantité, puis prix d'entrée.
    fn position(&self) -> (f64, f64) {
        let v = self.view();
        let p = &v["positions"][0];
        (
            p["qty"].as_f64().unwrap_or(0.0),
            p["entry"].as_f64().unwrap_or(0.0),
        )
    }
    /// Prix limite ou stop, quantité et rôle des ordres en cours.
    fn orders(&self) -> Vec<(f64, f64, String)> {
        let v = self.view();
        let of = |o: &serde_json::Value| {
            let price = o["limit"].as_f64().or(o["stop"].as_f64()).unwrap_or(0.0);
            let left = o["qty"].as_f64().unwrap() - o["filled"].as_f64().unwrap();
            (
                price,
                (left * 100.0).round() / 100.0,
                o["role"].as_str().unwrap().to_owned(),
            )
        };
        v["orders"].as_array().unwrap().iter().map(of).collect()
    }
    fn ends(&self) -> Vec<String> {
        let v = self.view();
        let list = v["finished"].as_array().unwrap();
        list.iter()
            .map(|f| f["end"].as_str().unwrap().to_owned())
            .collect()
    }
}
fn close(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-6, "{a} au lieu de {b}");
}
fn exits(stop: f64, targets: &[(f64, f64)]) -> Option<Exits> {
    Some(Exits {
        stop: Some(stop),
        targets: targets
            .iter()
            .map(|(price, share)| Target {
                price: *price,
                share: *share,
            })
            .collect(),
        ..Exits::default()
    })
}

#[test]
fn a_market_order_walks_the_book() {
    let mut lab = Lab::new();
    let order = lab.order(Side::Buy, Kind::Market, 8.0);
    lab.send(order);
    lab.wait(99_000_000);
    assert_eq!(lab.position().0, 0.0, "encore en route");
    lab.wait(1_000_000);
    // 5 à 100, puis 3 à 100,1.
    let (qty, entry) = lab.position();
    close(qty, 8.0);
    close(entry, 800.3 / 8.0);
    // Frais immédiats d'OKX : 0,05 % de 800,3.
    let fee = 800.3 * 0.0005;
    close(lab.desk.ledger.cash, 100_000.0 - fee);
    // Fermer tout de suite rapporterait 99,9 pièce.
    close(lab.desk.equity(), 100_000.0 - fee + 8.0 * 99.9 - 800.3);
    let v = lab.view();
    assert_eq!(v["finished"][0]["end"], "filled");
    close(v["finished"][0]["touch"].as_f64().unwrap(), 100.0);
    close(v["finished"][0]["decided"].as_f64().unwrap(), 99.95);
}

#[test]
fn what_was_taken_is_not_taken_twice() {
    let mut lab = Lab::new();
    for _ in 0..2 {
        let order = lab.order(Side::Buy, Kind::Market, 5.0);
        lab.send(order);
        lab.wait(200_000_000);
    }
    close(lab.position().1, (500.0 + 500.5) / 10.0);
    // Une seconde plus tard, le carnet s'est regarni.
    lab.wait(S);
    let order = lab.order(Side::Buy, Kind::Market, 5.0);
    lab.send(order);
    lab.wait(200_000_000);
    close(lab.position().1, (500.0 + 500.5 + 500.0) / 15.0);
}

#[test]
fn beyond_the_known_book_the_rest_is_dropped() {
    let mut lab = Lab::new();
    lab.quotes(book(&[(99.9, 5.0)], &[(100.0, 2.0)]));
    let order = lab.order(Side::Buy, Kind::Market, 3.0);
    lab.send(order);
    lab.wait(S);
    close(lab.position().0, 2.0);
    assert_eq!(lab.ends(), ["depth"]);
}

#[test]
fn a_limit_order_waits_for_its_turn() {
    let mut lab = Lab::new();
    let mut order = lab.order(Side::Buy, Kind::Limit, 2.0);
    order.limit = Some(99.9);
    lab.send(order);
    lab.wait(S);
    // Cinq attendent devant nous. Un achat agressif ne nous sert pas.
    lab.trades(100.0, 50.0, Bought);
    lab.trades(99.9, 3.0, Sold);
    assert_eq!(lab.position().0, 0.0);
    // Il en reste deux devant ; trois arrivent : une pour nous.
    lab.trades(99.9, 3.0, Sold);
    close(lab.position().0, 1.0);
    close(lab.orders()[0].1, 1.0);
    // Frais au repos : 0,02 %.
    close(lab.desk.ledger.cash, 100_000.0 - 99.9 * 0.0002);
    // Un cours plus bas prouve que tout notre prix a été servi.
    lab.trades(99.8, 0.01, Sold);
    close(lab.position().0, 2.0);
    assert_eq!(lab.ends(), ["filled"]);
}

#[test]
fn the_queue_is_never_longer_than_what_is_shown() {
    let mut lab = Lab::new();
    let mut order = lab.order(Side::Buy, Kind::Limit, 2.0);
    order.limit = Some(99.9);
    lab.send(order);
    lab.wait(S);
    lab.quotes(book(&[(99.9, 1.0), (99.0, 9.0)], &[(100.0, 5.0)]));
    lab.trades(99.9, 2.0, Sold);
    close(lab.position().0, 1.0);
    // Une vente affichée à notre prix nous aurait rencontrés.
    lab.quotes(book(&[(99.0, 9.0)], &[(99.9, 5.0)]));
    close(lab.position().0, 2.0);
    close(lab.position().1, 99.9);
}

#[test]
fn a_crossing_limit_takes_then_rests() {
    let mut lab = Lab::new();
    let mut order = lab.order(Side::Buy, Kind::Limit, 7.0);
    order.limit = Some(100.0);
    let mut passive = order.clone();
    lab.send(order);
    lab.wait(S / 5);
    close(lab.position().0, 5.0);
    assert_eq!(lab.orders(), [(100.0, 2.0, "plain".into())]);
    // Un ordre « passif seulement » est refusé à son arrivée.
    passive.key = "passif".into();
    passive.limit = Some(100.1);
    passive.post_only = true;
    lab.send(passive);
    lab.wait(S / 5);
    assert_eq!(lab.ends(), ["wouldTake"]);
}

#[test]
fn a_stop_never_gets_more_than_the_trade_that_hit_it() {
    let mut lab = Lab::new();
    let order = lab.order(Side::Buy, Kind::Market, 2.0);
    lab.send(order);
    lab.wait(S);
    let mut stop = lab.order(Side::Sell, Kind::Stop, 2.0);
    (stop.stop, stop.reduce_only) = (Some(99.0), true);
    lab.send(stop);
    lab.wait(S);
    lab.trades(99.1, 1.0, Sold);
    close(lab.position().0, 2.0);
    // Le carnet connu montre encore 99,9, mais le marché vient de traiter à 98,5.
    lab.trades(98.5, 1.0, Sold);
    let v = lab.view();
    let round = &v["rounds"][0];
    close(round["exit"].as_f64().unwrap(), 98.5);
    close(round["worst"].as_f64().unwrap(), 98.5);
    close(round["stop"].as_f64().unwrap(), 99.0);
    let fees = 200.0 * 0.0005 + 197.0 * 0.0005;
    close(round["result"].as_f64().unwrap(), -3.0 - fees);
    close(lab.desk.equity(), 100_000.0 - 3.0 - fees);
}

#[test]
fn a_stop_limit_may_miss() {
    let mut lab = Lab::new();
    let mut order = lab.order(Side::Buy, Kind::StopLimit, 1.0);
    (order.stop, order.limit) = (Some(101.0), Some(101.5));
    lab.send(order);
    lab.wait(S);
    lab.quotes(book(&[(102.0, 5.0)], &[(103.0, 5.0)]));
    lab.trades(103.0, 1.0, Bought);
    // Déclenché, mais plus cher que sa limite : il attend.
    assert_eq!((lab.position().0, lab.orders().len()), (0.0, 1));
    lab.trades(101.4, 1.0, Sold);
    close(lab.position().1, 101.5);
}

#[test]
fn exits_follow_a_partial_entry() {
    let mut lab = Lab::new();
    let mut entry = lab.order(Side::Buy, Kind::Limit, 4.0);
    entry.limit = Some(99.9);
    entry.exits = exits(98.0, &[(101.0, 0.5), (103.0, 0.5)]);
    lab.send(entry);
    lab.wait(S);
    // Cinq devant nous : 6 vendus, un pour nous.
    lab.trades(99.9, 6.0, Sold);
    let plain = |p, q| (p, q, "plain".to_owned());
    let target = |p, q| (p, q, "target".to_owned());
    let stop = |p, q| (p, q, "protection".to_owned());
    assert_eq!(
        lab.orders(),
        [
            plain(99.9, 3.0),
            stop(98.0, 1.0),
            target(101.0, 0.5),
            target(103.0, 0.5)
        ]
    );
    lab.trades(99.9, 3.0, Sold);
    assert_eq!(
        lab.orders(),
        [stop(98.0, 4.0), target(101.0, 2.0), target(103.0, 2.0)]
    );
    // Le premier objectif sort la moitié, et le stop ne couvre plus que le reste.
    lab.trades(101.1, 1.0, Bought);
    assert_eq!(lab.orders(), [stop(98.0, 2.0), target(103.0, 2.0)]);
    close(lab.position().0, 2.0);
    // Le stop ferme le reste et annule le second objectif.
    lab.quotes(book(&[(97.9, 50.0)], &[(98.1, 50.0)]));
    lab.trades(97.9, 1.0, Sold);
    assert_eq!((lab.position().0, lab.orders().len()), (0.0, 0));
    let v = lab.view();
    let round = &v["rounds"][0];
    close(round["qty"].as_f64().unwrap(), 4.0);
    close(round["exit"].as_f64().unwrap(), (101.0 + 97.9) / 2.0);
    let gain = 2.0 * (101.0 - 99.9) + 2.0 * (97.9 - 99.9);
    let fees = 4.0 * 99.9 * 0.0002 + 202.0 * 0.0002 + 195.8 * 0.0005;
    close(round["result"].as_f64().unwrap(), gain - fees);
}

#[test]
fn a_partly_filled_target_shrinks_the_stop() {
    let mut lab = Lab::new();
    let mut entry = lab.order(Side::Buy, Kind::Market, 5.0);
    entry.exits = exits(98.0, &[(101.0, 1.0)]);
    lab.send(entry);
    lab.wait(S);
    // Cent attendent devant nous à 101.
    lab.trades(101.0, 102.0, Bought);
    close(lab.position().0, 3.0);
    let left: Vec<f64> = lab.orders().iter().map(|o| o.1).collect();
    assert_eq!(left, [3.0, 3.0]);
    // Fermer à la main annule les sorties.
    let (key, symbol) = ("ferme".into(), SYMBOL.into());
    lab.act(Action::Close {
        key,
        symbol,
        share: 1.0,
    })
    .unwrap();
    lab.wait(S);
    assert_eq!((lab.position().0, lab.orders().len()), (0.0, 0));
}

#[test]
fn a_trailing_stop_only_moves_forward() {
    let mut lab = Lab::new();
    let mut entry = lab.order(Side::Buy, Kind::Market, 1.0);
    entry.exits = Some(Exits {
        trail: Some(1.0),
        ..Exits::default()
    });
    lab.send(entry);
    lab.trades(100.0, 1.0, Bought);
    lab.wait(S);
    lab.trades(100.0, 1.0, Bought);
    assert_eq!(lab.orders()[0].0, 99.0);
    lab.trades(103.0, 1.0, Bought);
    assert_eq!(lab.orders()[0].0, 102.0);
    lab.trades(102.5, 1.0, Sold);
    assert_eq!(lab.orders()[0].0, 102.0);
    lab.quotes(book(&[(101.8, 9.0)], &[(102.2, 9.0)]));
    lab.trades(102.0, 1.0, Sold);
    assert_eq!(lab.position().0, 0.0);
    close(lab.view()["rounds"][0]["exit"].as_f64().unwrap(), 101.8);
}

#[test]
fn a_stop_moves_to_the_entry_price() {
    let mut lab = Lab::new();
    let mut entry = lab.order(Side::Sell, Kind::Market, 1.0);
    entry.exits = Some(Exits {
        stop: Some(102.0),
        break_even: Some(98.9),
        ..Exits::default()
    });
    lab.send(entry);
    lab.wait(S);
    lab.trades(99.0, 1.0, Sold);
    assert_eq!(lab.orders()[0].0, 102.0);
    lab.trades(98.9, 1.0, Sold);
    assert_eq!(lab.orders()[0].0, 99.9);
}

#[test]
fn one_cancels_the_other() {
    let mut lab = Lab::new();
    let mut high = lab.order(Side::Buy, Kind::Stop, 1.0);
    high.stop = Some(101.0);
    let mut low = lab.order(Side::Sell, Kind::Stop, 1.0);
    low.stop = Some(99.0);
    let orders = vec![high, low];
    lab.act(Action::Submit {
        orders,
        linked: true,
    })
    .unwrap();
    lab.wait(S);
    lab.trades(101.0, 1.0, Bought);
    close(lab.position().0, 1.0);
    assert!(lab.orders().is_empty());
    assert_eq!(lab.ends(), ["filled", "replaced"]);
}

#[test]
fn changes_take_as_long_as_orders() {
    let mut lab = Lab::new();
    let mut order = lab.order(Side::Buy, Kind::Limit, 1.0);
    order.limit = Some(99.0);
    let id = lab.send(order);
    lab.wait(S);
    let change = Action::Change {
        id,
        limit: Some(98.0),
        stop: None,
        qty: Some(2.0),
    };
    lab.act(change).unwrap();
    // Avant l'arrivée de la modification, l'ancien prix tient toujours.
    lab.wait(S / 20);
    assert_eq!(lab.orders()[0], (99.0, 1.0, "plain".into()));
    lab.wait(S / 10);
    assert_eq!(lab.orders()[0], (98.0, 2.0, "plain".into()));
    lab.act(Action::Cancel { id }).unwrap();
    lab.wait(S);
    assert_eq!(lab.ends(), ["cancelled"]);
    assert_eq!(lab.act(Action::Cancel { id }), Err(Refusal::Unknown));
    // Rapproché jusqu'à traverser l'écart, il s'exécute tout de suite.
    let mut order = lab.order(Side::Buy, Kind::Limit, 1.0);
    order.limit = Some(99.0);
    let id = lab.send(order);
    lab.wait(S);
    lab.act(Action::Change {
        id,
        limit: Some(100.5),
        stop: None,
        qty: None,
    })
    .unwrap();
    lab.wait(S);
    close(lab.position().1, 100.0);
}

#[test]
fn a_repeated_request_counts_once() {
    let mut lab = Lab::new();
    let order = lab.order(Side::Buy, Kind::Market, 1.0);
    let first = lab.send(order.clone());
    assert_eq!(lab.send(order), first);
    lab.wait(S);
    close(lab.position().0, 1.0);
}

#[test]
fn a_reversal_ends_one_trade_and_starts_another() {
    let mut lab = Lab::new();
    let mut order = lab.order(Side::Buy, Kind::Market, 2.0);
    order.exits = exits(98.0, &[]);
    lab.send(order);
    lab.wait(2 * S);
    lab.act(Action::Reverse {
        key: "r".into(),
        symbol: SYMBOL.into(),
    })
    .unwrap();
    lab.wait(2 * S);
    close(lab.position().0, -2.0);
    close(lab.position().1, 99.9);
    assert!(
        lab.orders().is_empty(),
        "le stop de l'achat n'a plus d'objet"
    );
    let v = lab.view();
    assert_eq!(v["rounds"].as_array().unwrap().len(), 1);
    close(v["rounds"][0]["exit"].as_f64().unwrap(), 99.9);
}

#[test]
fn limits_are_checked_before_anything_is_sent() {
    let mut lab = Lab::with(|s| {
        s.limits.order = 1000.0;
        s.limits.exposure = 0.02;
        s.limits.per_second = 3;
    });
    let submit = |lab: &mut Lab, side, qty| {
        let order = lab.order(side, Kind::Market, qty);
        lab.act(Action::Submit {
            orders: vec![order],
            linked: false,
        })
    };
    assert_eq!(submit(&mut lab, Side::Buy, 11.0), Err(Refusal::Size));
    assert_eq!(submit(&mut lab, Side::Buy, 0.01), Err(Refusal::Small));
    assert_eq!(submit(&mut lab, Side::Buy, 0.001), Err(Refusal::Quantity));
    submit(&mut lab, Side::Buy, 9.0).unwrap();
    submit(&mut lab, Side::Buy, 9.0).unwrap();
    // 1 800 en route : 300 de plus dépasseraient 2 % du capital.
    assert_eq!(submit(&mut lab, Side::Buy, 3.0), Err(Refusal::Exposure));
    lab.wait(S / 2);
    submit(&mut lab, Side::Sell, 9.0).unwrap();
    assert_eq!(submit(&mut lab, Side::Sell, 1.0), Err(Refusal::Rate));
    lab.wait(S);
    close(lab.position().0, 9.0);
    // Fermer reste permis, même un compte bloqué.
    lab.act(Action::Pause { minutes: 5.0 }).unwrap();
    assert_eq!(submit(&mut lab, Side::Buy, 1.0), Err(Refusal::Locked));
    submit(&mut lab, Side::Sell, 9.0).unwrap();
    lab.wait(5 * MIN);
    assert_eq!(lab.desk.lock, None);
    close(lab.position().0, 0.0);
    let v = lab.view();
    let codes = v["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["code"] == "refused");
    assert_eq!(codes.count(), 6);
}

#[test]
fn exits_must_be_on_the_right_side() {
    let mut lab = Lab::new();
    let mut with = |e: Exits| {
        let mut order = lab.order(Side::Buy, Kind::Limit, 1.0);
        (order.limit, order.exits) = (Some(99.0), Some(e));
        lab.act(Action::Submit {
            orders: vec![order],
            linked: false,
        })
    };
    assert_eq!(with(exits(99.0, &[]).unwrap()), Err(Refusal::Exits));
    assert_eq!(
        with(exits(98.0, &[(98.5, 1.0)]).unwrap()),
        Err(Refusal::Exits)
    );
    assert_eq!(
        with(exits(98.0, &[(100.0, 0.7), (101.0, 0.7)]).unwrap()),
        Err(Refusal::Exits)
    );
    assert!(with(exits(98.0, &[(100.0, 0.7), (101.0, 0.3)]).unwrap()).is_ok());
    // Rien à remonter sans stop.
    let alone = Exits {
        break_even: Some(100.0),
        ..Exits::default()
    };
    assert_eq!(with(alone), Err(Refusal::Exits));
}

#[test]
fn the_daily_loss_closes_everything_until_midnight() {
    let mut lab = Lab::with(|s| {
        s.limits.daily_loss = 40.0;
        s.latency_ms = 0.0;
    });
    let order = lab.order(Side::Buy, Kind::Market, 50.0);
    lab.send(order);
    lab.wait(S);
    // Payé 100,72 en moyenne, revendu 99,9 : 41 dollars, et les frais en plus.
    assert_eq!(lab.desk.lock.as_ref().unwrap().code, "dailyLoss");
    lab.wait(S);
    assert_eq!(lab.position().0, 0.0);
    let order = lab.order(Side::Buy, Kind::Market, 1.0);
    let again = Action::Submit {
        orders: vec![order],
        linked: false,
    };
    assert_eq!(lab.act(again.clone()), Err(Refusal::Locked));
    // Lever le blocage ne sert à rien tant que la perte est là.
    lab.act(Action::Unlock).unwrap();
    assert_eq!(lab.act(again.clone()), Err(Refusal::DailyLoss));
    lab.wait(12 * 60 * MIN);
    assert!(lab.desk.lock.is_none());
    lab.act(again).unwrap();
}

#[test]
fn a_market_order_on_its_way_cannot_be_recalled() {
    let mut lab = Lab::new();
    let order = lab.order(Side::Buy, Kind::Market, 1.0);
    lab.send(order);
    let mut resting = lab.order(Side::Buy, Kind::Limit, 1.0);
    resting.limit = Some(95.0);
    lab.send(resting);
    lab.act(Action::CancelAll { symbol: None }).unwrap();
    lab.wait(S);
    close(lab.position().0, 1.0);
    assert_eq!(lab.ends(), ["filled", "cancelled"]);
}

#[test]
fn the_emergency_stop_leaves_nothing_behind() {
    let mut lab = Lab::new();
    let order = lab.order(Side::Sell, Kind::Market, 3.0);
    lab.send(order);
    let mut resting = lab.order(Side::Buy, Kind::Limit, 1.0);
    resting.limit = Some(95.0);
    lab.send(resting);
    lab.wait(S);
    lab.act(Action::Panic).unwrap();
    lab.wait(S);
    assert_eq!((lab.position().0, lab.orders().len()), (0.0, 0));
    let order = lab.order(Side::Buy, Kind::Market, 1.0);
    let more = Action::Submit {
        orders: vec![order],
        linked: false,
    };
    assert_eq!(lab.act(more.clone()), Err(Refusal::Locked));
    lab.act(Action::Unlock).unwrap();
    lab.act(more).unwrap();
}

#[test]
fn a_ruined_account_is_liquidated() {
    let mut lab = Lab::with(|s| {
        s.capital = 1000.0;
        s.limits.exposure = 100.0;
        s.limits.daily_loss = 1e6;
    });
    let order = lab.order(Side::Buy, Kind::Market, 90.0);
    lab.send(order);
    lab.wait(S);
    lab.quotes(book(&[(89.0, 500.0)], &[(89.1, 500.0)]));
    lab.wait(S);
    lab.wait(S);
    assert_eq!(lab.position().0, 0.0);
    assert_eq!(lab.desk.lock.as_ref().unwrap().code, "liquidation");
}

#[test]
fn a_jump_in_time_leaves_nothing_open() {
    let mut lab = Lab::new();
    let mut order = lab.order(Side::Buy, Kind::Market, 2.0);
    order.exits = exits(98.0, &[]);
    lab.send(order);
    lab.wait(S);
    lab.desk.leave(lab.now);
    lab.desk.arrive(lab.now - 90 * 24 * 60 * MIN);
    let v = lab.view();
    assert_eq!(v["positions"].as_array().unwrap().len(), 0);
    close(v["rounds"][0]["exit"].as_f64().unwrap(), 99.9);
    assert_eq!(v["rounds"][0]["estimated"], true);
    close(v["day"].as_f64().unwrap(), 0.0);
    // Le compte sert encore, à une date plus ancienne.
    lab.now -= 90 * 24 * 60 * MIN;
    let order = lab.order(Side::Sell, Kind::Market, 1.0);
    lab.send(order);
    lab.wait(S);
    close(lab.position().0, -1.0);
}

/// Barre d'une minute, `at` minutes après midi.
fn bar(at: i64, open: f64, high: f64, low: f64) -> Span {
    let t = |p: f64| (p * 10.0).round() as i64;
    Span {
        start_ns: T0 + at * MIN,
        end_ns: T0 + (at + 1) * MIN,
        open: t(open),
        high: t(high),
        low: t(low),
    }
}

#[test]
fn a_cut_is_filled_in_with_the_worst_case() {
    let mut lab = Lab::new();
    let mut order = lab.order(Side::Buy, Kind::Market, 1.0);
    order.exits = exits(98.0, &[(102.0, 1.0)]);
    lab.send(order);
    lab.wait(30 * S);
    lab.desk.cut(SYMBOL);
    let mut other = lab.order(Side::Buy, Kind::Market, 1.0);
    other.key = "pendant".into();
    let blind = Action::Submit {
        orders: vec![other],
        linked: false,
    };
    assert_eq!(lab.desk.act(blind, lab.now), Err(Refusal::Market));
    // La barre de la coupure contient un creux d'avant l'achat : elle ne prouve rien.
    let bars = [
        bar(0, 100.0, 100.0, 97.0),
        bar(1, 100.0, 101.0, 99.0),
        // Le stop et l'objectif dans la même barre : le stop est supposé d'abord.
        bar(2, 100.0, 103.0, 97.5),
    ];
    lab.now = T0 + 4 * MIN;
    lab.desk.reconcile(SYMBOL, &bars, lab.now);
    assert_eq!((lab.position().0, lab.orders().len()), (0.0, 0));
    let v = lab.view();
    let round = &v["rounds"][0];
    close(round["exit"].as_f64().unwrap(), 98.0);
    assert_eq!(round["estimated"], true);
    assert_eq!(v["executions"][1]["estimated"], true);
}

#[test]
fn a_gap_executes_a_stop_at_the_open() {
    let mut lab = Lab::new();
    let mut order = lab.order(Side::Buy, Kind::Market, 1.0);
    order.exits = exits(98.0, &[]);
    lab.send(order);
    let mut limit = lab.order(Side::Buy, Kind::Limit, 1.0);
    (limit.limit, limit.exits) = (Some(96.0), exits(94.0, &[]));
    lab.send(limit);
    lab.wait(30 * S);
    lab.desk.cut(SYMBOL);
    let touched = [bar(1, 97.0, 97.5, 96.0)];
    lab.now = T0 + 3 * MIN;
    lab.desk.reconcile(SYMBOL, &touched, lab.now);
    close(lab.view()["rounds"][0]["exit"].as_f64().unwrap(), 97.0);
    // 96 tout juste touché : rien ne prouve que notre tour est venu.
    assert_eq!(lab.orders(), [(96.0, 1.0, "plain".into())]);
    lab.desk.cut(SYMBOL);
    let through = [bar(4, 96.5, 96.6, 93.0)];
    lab.now = T0 + 6 * MIN;
    lab.desk.reconcile(SYMBOL, &through, lab.now);
    // Entré à 96, et le stop tout neuf à 94 dans la même barre.
    let v = lab.view();
    close(v["rounds"][1]["entry"].as_f64().unwrap(), 96.0);
    close(v["rounds"][1]["exit"].as_f64().unwrap(), 94.0);
}

#[test]
fn funding_is_paid_once_at_its_time() {
    let mut lab = Lab::new();
    let order = lab.order(Side::Sell, Kind::Market, 2.0);
    lab.send(order);
    lab.wait(S);
    let cash = lab.desk.ledger.cash;
    let due = lab.now + MIN;
    lab.desk
        .carry(SYMBOL, "funding", Some((due, 0.0001)), lab.now);
    // Le taux est relu jusqu'au paiement.
    lab.desk
        .carry(SYMBOL, "funding", Some((due, 0.0003)), lab.now + S);
    close(lab.desk.ledger.cash, cash);
    let next = (due + 480 * MIN, 0.0001);
    lab.desk.carry(SYMBOL, "funding", Some(next), due);
    lab.desk.carry(SYMBOL, "funding", Some(next), due + S);
    // Un taux positif rapporte au vendeur : 200 dollars, au prix de rachat.
    close(lab.desk.ledger.cash, cash + 200.0 * 0.0003);
    close(lab.view()["positions"][0]["carry"].as_f64().unwrap(), -0.06);
}

fn algo(style: Style, qty: f64) -> NewAlgo {
    NewAlgo {
        key: format!("{style:?}"),
        symbol: SYMBOL.into(),
        side: Side::Buy,
        style,
        qty,
        minutes: 10.0,
        slices: 10,
        passive: false,
        limit: None,
        shown: None,
        share: None,
        reduce_only: false,
    }
}

#[test]
fn a_twap_is_spread_over_its_time() {
    let mut lab = Lab::new();
    lab.meet();
    lab.desk
        .start(&algo(Style::Twap, 20.0), &[], lab.now)
        .unwrap();
    let mut seen = Vec::new();
    for _ in 0..620 {
        lab.wait(S);
        seen.push(lab.position().0);
    }
    close(seen[5], 2.0);
    // À mi-chemin, à une tranche près.
    assert!((seen[300] - 10.0).abs() <= 2.0, "{}", seen[300]);
    close(seen[619], 20.0);
    let v = lab.view();
    assert_eq!(v["algos"][0]["phase"], "done");
    close(v["algos"][0]["average"].as_f64().unwrap(), 100.0);
    assert_eq!(v["finished"].as_array().unwrap().len(), 10);
}

#[test]
fn a_paused_algorithm_waits_and_resumes() {
    let mut lab = Lab::new();
    lab.desk
        .start(&algo(Style::Twap, 20.0), &[], lab.now)
        .unwrap();
    for _ in 0..200 {
        lab.wait(S);
    }
    let held = lab.position().0;
    lab.act(Action::PauseAlgo { id: 1 }).unwrap();
    for _ in 0..600 {
        lab.wait(S);
    }
    close(lab.position().0, held);
    lab.act(Action::ResumeAlgo { id: 1 }).unwrap();
    for _ in 0..200 {
        lab.wait(S);
    }
    assert!(
        lab.position().0 < 16.0,
        "le retard n'est pas rattrapé d'un coup"
    );
    for _ in 0..230 {
        lab.wait(S);
    }
    close(lab.position().0, 20.0);
}

#[test]
fn a_share_of_the_volume_follows_the_market() {
    let mut lab = Lab::new();
    let wanted = NewAlgo {
        share: Some(0.1),
        slices: 0,
        ..algo(Style::Share, 50.0)
    };
    lab.desk.start(&wanted, &[], lab.now).unwrap();
    for _ in 0..30 {
        lab.trades(100.0, 10.0, Bought);
        lab.wait(S);
    }
    let held = lab.position().0;
    assert!((held - 30.0).abs() <= 1.0, "{held}");
}

#[test]
fn an_iceberg_shows_one_part_at_a_time() {
    let mut lab = Lab::new();
    let wanted = NewAlgo {
        limit: Some(99.9),
        shown: Some(1.0),
        ..algo(Style::Iceberg, 3.0)
    };
    lab.desk.start(&wanted, &[], lab.now).unwrap();
    lab.wait(S);
    lab.wait(S);
    assert_eq!(lab.orders(), [(99.9, 1.0, "plain".into())]);
    lab.trades(99.9, 5.5, Sold);
    assert_eq!(
        lab.orders(),
        [(99.9, 0.5, "plain".into())],
        "servi à moitié, pas renouvelé"
    );
    lab.trades(99.9, 0.5, Sold);
    lab.wait(2 * S);
    lab.wait(S);
    // La partie suivante repart au bout de la file.
    assert_eq!(lab.orders(), [(99.9, 1.0, "plain".into())]);
    lab.trades(99.9, 5.0, Sold);
    close(lab.position().0, 1.0);
    for _ in 0..3 {
        lab.trades(99.8, 1.0, Sold);
        lab.wait(2 * S);
        lab.wait(S);
    }
    close(lab.position().0, 3.0);
    assert_eq!(lab.view()["algos"][0]["phase"], "done");
}

#[test]
fn a_passive_twap_crosses_at_the_end_of_each_part() {
    let mut lab = Lab::new();
    let wanted = NewAlgo {
        passive: true,
        slices: 2,
        minutes: 1.0,
        ..algo(Style::Twap, 2.0)
    };
    lab.desk.start(&wanted, &[], lab.now).unwrap();
    lab.wait(S);
    lab.wait(S);
    assert_eq!(lab.orders(), [(99.9, 1.0, "plain".into())]);
    for _ in 0..40 {
        lab.wait(S);
    }
    // La première part a traversé l'écart, la seconde attend à son tour.
    close(lab.position().0, 1.0);
    assert_eq!(lab.orders(), [(99.9, 1.0, "plain".into())]);
    for _ in 0..25 {
        lab.wait(S);
    }
    close(lab.position().0, 2.0);
    assert_eq!(lab.view()["algos"][0]["phase"], "done");
}

#[test]
fn an_account_survives_a_restart() {
    let mut lab = Lab::new();
    let mut order = lab.order(Side::Buy, Kind::Market, 2.0);
    order.exits = exits(98.0, &[(103.0, 1.0)]);
    lab.send(order.clone());
    lab.wait(S);
    lab.desk
        .start(&algo(Style::Twap, 20.0), &[], lab.now)
        .unwrap();
    let text = serde_json::to_string(&lab.desk).unwrap();
    let mut again: Desk = serde_json::from_str(&text).unwrap();
    assert_eq!(serde_json::to_value(again.view(0)).unwrap(), lab.view());
    again.wake(lab.now);
    let v = serde_json::to_value(again.view(0)).unwrap();
    assert_eq!(
        (&v["positions"][0]["isCut"], &v["algos"][0]["phase"]),
        (&true.into(), &"paused".into())
    );
    // Le même envoi, répété après le redémarrage, ne compte toujours qu'une fois.
    lab.desk = again;
    let bars = [bar(1, 100.0, 100.5, 99.5)];
    lab.desk.reconcile(SYMBOL, &bars, T0 + 2 * MIN);
    lab.now = T0 + 2 * MIN;
    lab.send(order);
    lab.wait(S);
    close(lab.position().0, 2.0);
}

#[test]
fn a_new_tick_size_keeps_the_same_prices() {
    let mut lab = Lab::new();
    let mut order = lab.order(Side::Buy, Kind::Market, 2.0);
    order.exits = exits(98.0, &[(103.0, 1.0)]);
    lab.send(order);
    lab.wait(S);
    let before = lab.view();
    let place = lab.desk.places.get_mut(SYMBOL).unwrap();
    place.rescale(
        Scale::from_step("0.01").unwrap(),
        Scale::from_step("0.001").unwrap(),
    );
    let after = lab.view();
    for (a, b) in [
        ("positions", "entry"),
        ("positions", "qty"),
        ("orders", "qty"),
    ] {
        close(
            after[a][0][b].as_f64().unwrap(),
            before[a][0][b].as_f64().unwrap(),
        );
    }
    close(after["orders"][0]["stop"].as_f64().unwrap(), 98.0);
    close(after["orders"][1]["limit"].as_f64().unwrap(), 103.0);
}

mod always {
    use proptest::prelude::*;

    use super::*;

    #[derive(Debug, Clone)]
    enum Step {
        Order(bool, u8, f64, f64, bool),
        Trade(f64, f64, bool),
        Book(f64),
        Wait(i64),
        Cancel,
        Close,
        Cut(f64, f64),
    }
    fn step() -> impl Strategy<Value = Step> {
        let price = || (950i64..1050).prop_map(|p| p as f64 / 10.0);
        prop_oneof![
            3 => (any::<bool>(), 0u8..4, 0.1..9.0f64, price(), any::<bool>())
                .prop_map(|(b, k, q, p, e)| Step::Order(b, k, q, p, e)),
            5 => (price(), 0.01..20.0f64, any::<bool>()).prop_map(|(p, q, b)| Step::Trade(p, q, b)),
            3 => price().prop_map(Step::Book),
            2 => (0..3i64).prop_map(Step::Wait),
            1 => Just(Step::Cancel),
            1 => Just(Step::Close),
            1 => (price(), price()).prop_map(|(a, b)| Step::Cut(a, b)),
        ]
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(400))]
        /// Quoi qu'il arrive : l'argent se retrouve, la position est la somme des exécutions, et
        /// aucun ordre de sortie ne survit à sa position.
        #[test]
        fn the_books_balance(steps in proptest::collection::vec(step(), 1..80)) {
            let mut lab = Lab::new();
            for s in steps {
                match s {
                    Step::Order(buy, kind, qty, price, with_exits) => {
                        let side = if buy { Side::Buy } else { Side::Sell };
                        let kind = [Kind::Market, Kind::Limit, Kind::Stop, Kind::Trailing][kind as usize];
                        let mut o = lab.order(side, kind, qty);
                        (o.limit, o.stop, o.trail) = (Some(price), Some(price), Some(1.5));
                        if with_exits && kind == Kind::Limit {
                            let way = side.sign() as f64;
                            o.exits = exits(price - way, &[(price + way, 0.4), (price + 2.0 * way, 0.6)]);
                        }
                        let _ = lab.act(Action::Submit { orders: vec![o], linked: false });
                    }
                    Step::Trade(p, q, b) => lab.trades(p, q, if b { Bought } else { Sold }),
                    Step::Book(p) => lab.quotes(book(
                        &[(p - 0.1, 3.0), (p - 1.0, 40.0), (p - 20.0, 900.0)],
                        &[(p + 0.1, 3.0), (p + 1.0, 40.0), (p + 20.0, 900.0)],
                    )),
                    Step::Wait(s) => lab.wait(s * S / 2),
                    Step::Cancel => drop(lab.act(Action::CancelAll { symbol: None })),
                    Step::Close => {
                        lab.keys += 1;
                        let key = format!("c{}", lab.keys);
                        let symbol = SYMBOL.to_owned();
                        drop(lab.act(Action::Close { key, symbol, share: 0.5 }));
                    }
                    Step::Cut(a, b) => {
                        lab.desk.cut(SYMBOL);
                        let from = lab.now;
                        lab.now += 2 * MIN;
                        let t = |p: f64| (p * 10.0).round() as i64;
                        let (low, high) = (t(a.min(b)), t(a.max(b)));
                        let span = Span { start_ns: from, end_ns: from + MIN, open: t(a), high, low };
                        lab.desk.reconcile(SYMBOL, &[span], lab.now);
                    }
                }
                let Some(place) = lab.desk.places.get(SYMBOL) else { continue };
                let v = lab.view();
                let sum = |list: &str, field: &str| -> f64 {
                    v[list].as_array().unwrap().iter().map(|r| r[field].as_f64().unwrap()).sum()
                };
                let signed: f64 = v["executions"].as_array().unwrap().iter()
                    .map(|e| e["qty"].as_f64().unwrap() * if e["side"] == "buy" { 1.0 } else { -1.0 })
                    .sum();
                let held = v["positions"][0]["qty"].as_f64().unwrap_or(0.0);
                prop_assert!((signed - held).abs() < 1e-6, "position {held}, exécutions {signed}");
                // Résultats finis, gain déjà pris et frais de la position ouverte.
                if place.position.qty == 0 {
                    let cash = 100_000.0 + sum("rounds", "result");
                    prop_assert!((cash - lab.desk.ledger.cash).abs() < 1e-6);
                    prop_assert!(place.orders.iter().all(|o| !o.reduce_only));
                }
                let fees = sum("executions", "fee");
                let known = sum("rounds", "fees") + v["positions"][0]["fees"].as_f64().unwrap_or(0.0);
                prop_assert!((fees - known).abs() < 1e-6);
                for o in &place.orders {
                    prop_assert!(o.left() > 0 && o.filled >= 0, "{o:?}");
                }
            }
        }
    }
}
