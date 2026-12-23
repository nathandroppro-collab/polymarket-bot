//! Niveaux qui se rechargent : on y échange plus que ce qui y a jamais été affiché.
//!
//! Un ordre caché, dit « iceberg », ne montre qu'une partie de sa quantité et la renouvelle quand
//! elle est servie. Le carnet public ne dit pas à qui sont les ordres : ce qui suit reste une
//! estimation, avec un score. Règle :
//! 1. l'heure de la bourse rattache chaque transaction à la mise à jour du carnet qui la contient ;
//! 2. un niveau est suivi depuis sa première exécution, tant que sa quantité affichée ne tombe
//!    jamais à zéro ;
//! 3. il se recharge quand, entamé pendant une mise à jour, il finit plus haut que ce que les
//!    transactions lui laissaient, d'au moins un cinquième du plus gros montant affiché ;
//! 4. il est signalé à partir de deux recharges, de [`LEAST`] échangés, et de [`RATIO`] fois le
//!    plus gros montant affiché, qui vaut lui-même au moins [`SHOWN`].
//!
//! Un volume démesuré face à l'affiché trahit plutôt un gros ordre posé et servi entre deux mises
//! à jour : au-delà de [`MOST`], il ne compte plus dans le score. Binance limite d'ailleurs un
//! iceberg à dix parts.

use std::collections::{BTreeMap, VecDeque};

use orvane_core::{Aggressor, Trade};

/// Montant échangé minimal, en monnaie de cotation.
pub const LEAST: f64 = 10_000.0;
pub const RATIO: f64 = 1.5;
pub const MOST: f64 = 10.0;
/// Montant affiché minimal : en dessous, ce n'est que de la poussière.
pub const SHOWN: f64 = 1_000.0;
/// Silence du carnet au-delà duquel la période suivie est coupée.
const HOLE_NS: i64 = 10 * 1_000_000_000;
/// Un niveau qui n'a plus été touché pendant ce temps n'est plus suivi.
const QUIET_NS: i64 = 900 * 1_000_000_000;
const KEPT: usize = 2000;
const SIZES: usize = 64;

/// Côté du carnet et prix : vrai pour un achat au repos.
type Key = (bool, i64);

/// Ce que devient un niveau.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Standing,
    /// Servi jusqu'au bout.
    Eaten,
    /// Annulé sans être servi.
    Pulled,
    /// Plus touché depuis un quart d'heure.
    Quiet,
    /// Le carnet a été perdu de vue.
    Lost,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Refilled {
    /// Rang de sa fin ; 0 tant qu'il tient.
    pub rank: u64,
    pub first_ns: i64,
    pub last_ns: i64,
    pub price: i64,
    /// Vrai si des acheteurs au repos ont absorbé des ventes.
    pub buys: bool,
    /// Plus grande quantité jamais affichée à ce prix.
    pub most: i64,
    pub executed: i64,
    /// Mises à jour pendant lesquelles il a été entamé.
    pub hits: u32,
    pub refills: u32,
    /// Quantité affichée habituelle après une recharge, et recharges qui en sont proches.
    pub usual: i64,
    pub alike: u32,
    pub state: State,
}

impl Refilled {
    /// De 0 à 1 : nombre de recharges, volume rapporté à l'affiché, régularité des recharges.
    pub fn score(&self) -> f64 {
        let n = f64::from(self.refills);
        let ratio = self.executed as f64 / self.most.max(1) as f64;
        let volume = if ratio > MOST {
            0.0
        } else {
            ((ratio - 1.0) / 3.0).clamp(0.0, 1.0)
        };
        let regular = f64::from(self.alike.saturating_sub(1)) / (n - 1.0).max(1.0);
        0.45 * n / (n + 2.0) + 0.35 * volume + 0.2 * regular
    }
}

#[derive(Debug)]
struct Level {
    first_ns: i64,
    last_ns: i64,
    most: i64,
    executed: i64,
    hits: u32,
    refills: u32,
    /// Quantités affichées après les premières recharges.
    sizes: Vec<i64>,
}

impl Level {
    fn see(&self, (buys, price): Key, state: State, rank: u64) -> Refilled {
        let mut sizes = self.sizes.clone();
        sizes.sort_unstable();
        let usual = sizes.get(sizes.len() / 2).copied().unwrap_or(0);
        let alike = |s: &&i64| (**s - usual).abs() * 100 <= usual * 15;
        Refilled {
            rank,
            first_ns: self.first_ns,
            last_ns: self.last_ns,
            price,
            buys,
            most: self.most,
            executed: self.executed,
            hits: self.hits,
            refills: self.refills,
            usual,
            alike: sizes.iter().filter(alike).count() as u32,
            state,
        }
    }
    fn is_found(&self, price: i64, unit: f64) -> bool {
        let money = |qty: i64| qty as f64 * price as f64 * unit;
        self.refills >= 2
            && self.executed as f64 >= RATIO * self.most as f64
            && money(self.executed) >= LEAST
            && money(self.most) >= SHOWN
    }
}

#[derive(Debug)]
pub struct Hidden {
    /// Valeur d'un tick × un pas de quantité, en monnaie de cotation.
    unit: f64,
    /// Transactions qui attendent leur mise à jour : côté touché, heure, prix, quantité.
    waiting: VecDeque<(Key, i64, i64)>,
    /// Quantités d'avant la dernière mise à jour, là où elle a changé quelque chose.
    before: Vec<(Key, i64)>,
    /// Heure de la dernière mise à jour ; `None` : le carnet vient d'un instantané.
    end_ns: Option<i64>,
    /// Rangés : deux relectures donnent la même suite.
    open: BTreeMap<Key, Level>,
    ended: VecDeque<Refilled>,
    rank: u64,
    /// Périodes suivies, de la plus ancienne à la plus récente.
    spans: Vec<(i64, i64)>,
}

impl Hidden {
    pub fn new(unit: f64) -> Self {
        Self {
            unit,
            waiting: VecDeque::new(),
            before: Vec::new(),
            end_ns: None,
            open: BTreeMap::new(),
            ended: VecDeque::new(),
            rank: 0,
            spans: Vec::new(),
        }
    }

    pub fn on_trade(&mut self, t: &Trade) {
        // Un achat agressif sert des ventes au repos.
        let key = (t.aggressor == Aggressor::Sell, t.price.0);
        self.waiting
            .push_back((key, t.meta.ts_exchange_ns, t.qty.0));
    }

    /// Une mise à jour arrive : toutes les transactions de la précédente sont là. `shown` donne la
    /// quantité affichée d'un côté à un prix, avant cette arrivée.
    pub fn settle(&mut self, shown: impl Fn(bool, i64) -> i64) {
        let end = self.end_ns.unwrap_or(i64::MIN);
        let mut hits: Vec<(Key, i64)> = Vec::new();
        while self.waiting.front().is_some_and(|(_, ts, _)| *ts <= end)
            && let Some((key, _, qty)) = self.waiting.pop_front()
        {
            match hits.iter_mut().rev().find(|(k, _)| *k == key) {
                Some((_, sum)) => *sum += qty,
                None => hits.push((key, qty)),
            }
        }
        for (key, qty) in hits {
            let after = shown(key.0, key.1);
            let known = self.before.iter().find(|(k, _)| *k == key);
            let before = known.map_or(after, |(_, q)| *q);
            if after == 0 && !self.open.contains_key(&key) {
                continue; // vidé du premier coup
            }
            let l = self.open.entry(key).or_insert_with(|| Level {
                first_ns: end,
                last_ns: end,
                most: before,
                executed: 0,
                hits: 0,
                refills: 0,
                sizes: Vec::new(),
            });
            l.last_ns = end;
            l.executed += qty;
            l.hits += 1;
            l.most = l.most.max(before).max(after);
            let added = after - (before - qty).max(0);
            if after > 0 && added * 5 >= l.most {
                l.refills += 1;
                if l.sizes.len() < SIZES {
                    l.sizes.push(after);
                }
            }
            if after == 0 {
                self.close(key, State::Eaten);
            }
        }
        let mut gone = Vec::new();
        for (key, l) in &mut self.open {
            let after = shown(key.0, key.1);
            l.most = l.most.max(after);
            if after == 0 {
                gone.push((*key, State::Pulled));
            } else if end - l.last_ns > QUIET_NS {
                gone.push((*key, State::Quiet));
            }
        }
        for (key, state) in gone {
            self.close(key, state);
        }
        self.before.clear();
    }
    /// Quantité qu'une mise à jour remplace.
    pub fn change(&mut self, buys: bool, price: i64, before: i64) {
        self.before.push(((buys, price), before));
    }
    /// La mise à jour est appliquée.
    pub fn advance(&mut self, ts_ns: i64) {
        self.end_ns = Some(ts_ns);
        match self.spans.last_mut() {
            Some(s) if ts_ns - s.1 <= HOLE_NS => s.1 = ts_ns,
            _ => self.spans.push((ts_ns, ts_ns)),
        }
    }

    fn close(&mut self, key: Key, state: State) {
        let Some(l) = self.open.remove(&key) else {
            return;
        };
        if l.is_found(key.1, self.unit) {
            self.keep(l.see(key, state, 0));
        }
    }
    fn keep(&mut self, mut r: Refilled) {
        self.rank += 1;
        r.rank = self.rank;
        if self.ended.len() == KEPT {
            self.ended.pop_front();
        }
        self.ended.push_back(r);
    }
    /// Ajoute ce qu'une relecture a trouvé avant l'ouverture. Les rangs disent l'ordre d'arrivée,
    /// et non celui des heures.
    pub fn absorb(&mut self, past: Self) {
        for r in past.ended {
            self.keep(r);
        }
        self.spans.extend(past.spans);
        self.spans.sort_unstable();
    }
    /// Le carnet n'est plus connu, ou repart d'un instantané.
    pub fn stop(&mut self) {
        for key in self.open.keys().copied().collect::<Vec<_>>() {
            self.close(key, State::Lost);
        }
        self.waiting.clear();
        self.before.clear();
        self.end_ns = None;
    }

    pub fn rank(&self) -> u64 {
        self.rank
    }
    /// Périodes suivies : hors d'elles, rien n'a pu être trouvé.
    pub fn spans(&self) -> &[(i64, i64)] {
        &self.spans
    }
    /// Niveaux terminés après `rank`, puis ceux qui tiennent encore.
    pub fn list(&self, rank: u64) -> Vec<Refilled> {
        let ended = self.ended.iter().filter(|r| r.rank > rank).cloned();
        let mut out: Vec<Refilled> = ended.collect();
        let found = |(key, l): &(&Key, &Level)| l.is_found(key.1, self.unit);
        let standing = self.open.iter().filter(found);
        let first = out.len();
        out.extend(standing.map(|(key, l)| l.see(*key, State::Standing, 0)));
        out[first..].sort_by_key(|r| (r.first_ns, r.price));
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::trade;

    const MS: i64 = 1_000_000;

    /// Un carnet d'un seul niveau de vente à 100, et des transactions au même prix.
    struct Lab {
        hidden: Hidden,
        shown: i64,
        now: i64,
        id: u64,
    }
    impl Lab {
        fn new(shown: i64) -> Self {
            let mut lab = Self {
                hidden: Hidden::new(1.0),
                shown,
                now: 0,
                id: 0,
            };
            lab.update(shown);
            lab
        }
        fn buy(&mut self, qty: i64) {
            self.id += 1;
            let t = trade(self.id, self.now + 50 * MS, 100, qty, Aggressor::Buy);
            self.hidden.on_trade(&t);
        }
        /// Cent millisecondes plus tard, le niveau affiche `shown`.
        fn update(&mut self, shown: i64) {
            let old = self.shown;
            self.hidden.settle(|buys, price| {
                assert_eq!((buys, price), (false, 100));
                old
            });
            self.now += 100 * MS;
            if shown != old {
                self.hidden.change(false, 100, old);
            }
            self.shown = shown;
            self.hidden.advance(self.now);
        }
    }

    #[test]
    fn a_level_that_refills_is_found() {
        let mut lab = Lab::new(50);
        // Trois fois servi de 60 en tout ou partie, trois fois revenu à 50.
        for round in 0..3 {
            lab.buy(40);
            lab.buy(20);
            lab.update(50);
            // Chaque recharge attend la mise à jour suivante ; il en faut deux.
            assert_eq!(lab.hidden.list(0).len(), usize::from(round == 2));
        }
        lab.update(50);
        let all = lab.hidden.list(0);
        assert_eq!(all.len(), 1);
        let r = &all[0];
        assert_eq!(
            (r.price, r.buys, r.state, r.rank),
            (100, false, State::Standing, 0)
        );
        assert_eq!((r.executed, r.most, r.hits, r.refills), (180, 50, 3, 3));
        assert_eq!((r.usual, r.alike), (50, 3));
        // 0,45 × 3/5 + 0,35 × 2,6/3 + 0,2.
        assert!((r.score() - 0.773_333).abs() < 1e-5, "{}", r.score());
        assert_eq!((r.first_ns, r.last_ns), (200 * MS, 400 * MS));
        // Servi jusqu'au bout, il est classé.
        lab.buy(50);
        lab.update(0);
        lab.update(0);
        let all = lab.hidden.list(0);
        assert_eq!(
            (all[0].state, all[0].rank, all[0].executed),
            (State::Eaten, 1, 230)
        );
        assert!(lab.hidden.list(1).is_empty());
    }

    #[test]
    fn an_ordinary_level_is_not() {
        // Il baisse de ce qui s'échange ; un ajout sans échange n'est pas une recharge.
        let mut lab = Lab::new(500);
        for shown in [400, 300, 200, 100] {
            lab.buy(100);
            lab.update(shown);
        }
        lab.update(500);
        lab.buy(300);
        lab.update(200);
        lab.update(0);
        lab.update(0);
        assert!(lab.hidden.list(0).is_empty());
        // Deux recharges, mais jamais plus échangé qu'affiché.
        let mut lab = Lab::new(500);
        for _ in 0..2 {
            lab.buy(200);
            lab.update(500);
        }
        lab.update(500);
        assert!(lab.hidden.list(0).is_empty());
    }

    #[test]
    fn dust_and_flashes_are_not_trusted() {
        // Neuf dollars affichés, vingt mille échangés : de la poussière.
        let mut lab = Lab::new(9);
        for _ in 0..3 {
            lab.buy(200);
            lab.update(9);
        }
        lab.update(9);
        assert!(lab.hidden.list(0).is_empty());
        // Quinze fois l'affiché : le volume ne compte plus dans le score.
        let mut lab = Lab::new(20);
        for _ in 0..2 {
            lab.buy(150);
            lab.update(20);
        }
        lab.update(20);
        let score = lab.hidden.list(0)[0].score();
        assert!((score - (0.45 / 2.0 + 0.2)).abs() < 1e-9, "{score}");
    }

    #[test]
    fn a_late_trade_joins_its_own_update() {
        let mut lab = Lab::new(50);
        for _ in 0..3 {
            // La mise à jour arrive avant la transaction qu'elle contient déjà.
            let at = lab.now + 50 * MS;
            lab.update(50);
            lab.id += 1;
            lab.hidden
                .on_trade(&trade(lab.id, at, 100, 60, Aggressor::Buy));
        }
        lab.update(50);
        let all = lab.hidden.list(0);
        assert_eq!((all[0].executed, all[0].refills), (180, 3));
    }

    #[test]
    fn a_lost_book_ends_everything() {
        let mut lab = Lab::new(50);
        for _ in 0..2 {
            lab.buy(60);
            lab.update(50);
        }
        lab.update(50);
        lab.hidden.stop();
        let all = lab.hidden.list(0);
        assert_eq!((all[0].state, all[0].refills), (State::Lost, 2));
        assert_eq!(lab.hidden.spans(), [(100 * MS, 400 * MS)]);
        // Ce qu'une relecture ajoute arrive après, même s'il est plus ancien.
        let mut later = Lab::new(50);
        later
            .hidden
            .absorb(std::mem::replace(&mut lab.hidden, Hidden::new(1.0)));
        assert_eq!((later.hidden.rank(), later.hidden.list(0).len()), (1, 1));
        assert_eq!(later.hidden.spans().len(), 2);
        // Rien n'est rattaché avant la mise à jour qui suit un nouvel instantané.
        lab.buy(60);
        lab.hidden.settle(|_, _| 50);
        assert!(lab.hidden.open.is_empty() && lab.hidden.waiting.len() == 1);
    }
}
