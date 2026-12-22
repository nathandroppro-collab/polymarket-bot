//! Lecture d'un volume par prix : POC, value area, nœuds, déséquilibres, TPO.

use orvane_core::Bar;

use crate::flow::Cell;

/// Position du POC et limites de la value area dans la suite des cellules.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Area {
    pub poc: usize,
    pub low: usize,
    pub high: usize,
}

/// POC : cellule au plus grand volume ; à égalité, la plus proche du milieu,
/// puis la plus haute.
///
/// Value area : à partir du POC, on ajoute la cellule voisine de plus grand
/// volume, au-dessus ou au-dessous, jusqu'à `percent` % du total. À égalité,
/// celle du dessus passe d'abord.
pub fn area(cells: &[Cell], percent: i64) -> Option<Area> {
    let total: i64 = cells.iter().map(Cell::volume).sum();
    if total == 0 {
        return None;
    }
    let far = |i: usize| (2 * i).abs_diff(cells.len() - 1);
    let poc =
        (0..cells.len()).max_by_key(|&i| (cells[i].volume(), std::cmp::Reverse(far(i)), i))?;
    let (mut low, mut high) = (poc, poc);
    let mut inside = cells[poc].volume();
    while i128::from(inside) * 100 < i128::from(total) * i128::from(percent) {
        let above = cells.get(high + 1).map(Cell::volume);
        let below = low.checked_sub(1).map(|i| cells[i].volume());
        match (above, below) {
            (Some(a), b) if b.is_none_or(|b| a >= b) => {
                high += 1;
                inside += a;
            }
            (_, Some(b)) => {
                low -= 1;
                inside += b;
            }
            _ => break,
        }
    }
    Some(Area { poc, low, high })
}

/// Marques d'une cellule, à combiner.
pub mod mark {
    pub const BUY_DIAGONAL: u8 = 1;
    pub const SELL_DIAGONAL: u8 = 2;
    pub const BUY_HORIZONTAL: u8 = 4;
    pub const SELL_HORIZONTAL: u8 = 8;
    /// La cellule appartient à une suite de déséquilibres du même côté.
    pub const BUY_STACK: u8 = 16;
    pub const SELL_STACK: u8 = 32;
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Imbalance {
    /// Rapport minimal, 3 pour « trois fois plus ».
    pub ratio: f64,
    /// Volume minimal du côté dominant.
    pub minimum: i64,
    /// Longueur minimale d'une suite.
    pub stack: usize,
}

/// Déséquilibre diagonal d'achat : `ask[p] / bid[p - 1] ≥ ratio` ; de vente :
/// `bid[p] / ask[p + 1] ≥ ratio`. L'horizontal compare les deux côtés de la même
/// cellule. Un dénominateur nul compte comme un déséquilibre si le volume
/// minimal est atteint ; hors de la barre, il n'y a pas de comparaison.
pub fn imbalances(cells: &[Cell], rule: Imbalance) -> Vec<u8> {
    let wins = |a: i64, b: i64| a > 0 && a >= rule.minimum && a as f64 >= rule.ratio * b as f64;
    let mut marks: Vec<u8> = (0..cells.len())
        .map(|i| {
            let c = &cells[i];
            let mut m = 0;
            if i > 0 && wins(c.buy, cells[i - 1].sell) {
                m |= mark::BUY_DIAGONAL;
            }
            if cells.get(i + 1).is_some_and(|up| wins(c.sell, up.buy)) {
                m |= mark::SELL_DIAGONAL;
            }
            if wins(c.buy, c.sell) {
                m |= mark::BUY_HORIZONTAL;
            }
            if wins(c.sell, c.buy) {
                m |= mark::SELL_HORIZONTAL;
            }
            m
        })
        .collect();
    for (one, all) in [
        (mark::BUY_DIAGONAL, mark::BUY_STACK),
        (mark::SELL_DIAGONAL, mark::SELL_STACK),
    ] {
        let mut start = 0;
        for i in 0..=marks.len() {
            if marks.get(i).is_some_and(|m| m & one != 0) {
                continue;
            }
            if i - start >= rule.stack.max(1) {
                marks[start..i].iter_mut().for_each(|m| *m |= all);
            }
            start = i + 1;
        }
    }
    marks
}

/// Nœuds de volume : `1` pour un sommet (HVN), `-1` pour un creux (LVN).
///
/// Une cellule est un sommet si elle dépasse ou égale toutes les cellules à
/// `reach` rangs autour d'elle et la moyenne du profil ; un creux si elle est
/// inférieure ou égale à toutes et à la moitié de la moyenne. Les bords, dont le
/// voisinage est incomplet, ne sont jamais des nœuds. Sur un plateau, seule la
/// première cellule est retenue.
pub fn nodes(cells: &[Cell], reach: usize) -> Vec<i8> {
    let v: Vec<i64> = cells.iter().map(Cell::volume).collect();
    let mut out = vec![0; v.len()];
    let total: i64 = v.iter().sum();
    let (n, reach) = (v.len() as i64, reach.max(1));
    for i in reach..v.len().saturating_sub(reach) {
        let (before, after) = (&v[i - reach..i], &v[i + 1..=i + reach]);
        if before.iter().all(|x| *x < v[i]) && after.iter().all(|x| *x <= v[i]) {
            out[i] = i8::from(v[i] * n >= total);
        } else if before.iter().all(|x| *x > v[i]) && after.iter().all(|x| *x >= v[i]) {
            out[i] = -i8::from(2 * v[i] * n <= total);
        }
    }
    out
}

/// Nombre de périodes de `period_ns` pendant lesquelles chaque groupe de prix
/// a été touché, à partir du haut et du bas exacts des barres.
pub fn tpo(
    bars: impl Iterator<Item = Bar>,
    period_ns: i64,
    low: i64,
    rows: usize,
    group: i64,
) -> Vec<u32> {
    let mut counts = vec![0; rows];
    let mut add = |(lo, hi): (i64, i64)| {
        let row = |p: i64| p.div_euclid(group) - low.div_euclid(group);
        for r in row(lo).max(0)..=row(hi).min(rows as i64 - 1) {
            counts[r as usize] += 1;
        }
    };
    let mut current: Option<(i64, (i64, i64))> = None;
    for b in bars {
        let period = b.start_ns.div_euclid(period_ns);
        match &mut current {
            Some((p, (lo, hi))) if *p == period => {
                *lo = (*lo).min(b.low.0);
                *hi = (*hi).max(b.high.0);
            }
            _ => {
                if let Some((_, span)) = current.replace((period, (b.low.0, b.high.0))) {
                    add(span);
                }
            }
        }
    }
    if let Some((_, span)) = current {
        add(span);
    }
    counts
}

/// Profil reconstitué à partir de barres : le volume de chaque barre est
/// réparti également entre son bas et son haut. C'est une estimation.
pub fn estimate(bars: impl Iterator<Item = Bar> + Clone, group: i64) -> Vec<Cell> {
    let row = |p: i64| p.div_euclid(group);
    let low = bars.clone().map(|b| row(b.low.0)).min();
    let high = bars.clone().map(|b| row(b.high.0)).max();
    let (Some(low), Some(high)) = (low, high) else {
        return Vec::new();
    };
    let mut cells: Vec<Cell> = (low..=high)
        .map(|r| Cell {
            price: r * group,
            ..Cell::default()
        })
        .collect();
    for b in bars {
        let (from, to) = (row(b.low.0), row(b.high.0));
        let n = to - from + 1;
        // Le reste de la division va aux premières cellules : le total est conservé.
        let share = |total: i64, i: i64| total / n + i64::from(i < total % n);
        for i in 0..n {
            let c = &mut cells[(from + i - low) as usize];
            c.buy += share(b.buy.0, i);
            c.sell += share(b.sell.0, i);
        }
    }
    cells
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{MINUTE, bar};

    /// Du prix le plus bas au plus haut : (achats au ask, ventes au bid).
    fn cells(rows: &[(i64, i64)]) -> Vec<Cell> {
        let cell = |(i, &(buy, sell)): (usize, &(i64, i64))| Cell {
            price: 100 + i as i64,
            buy,
            sell,
            trades: 1,
        };
        rows.iter().enumerate().map(cell).collect()
    }
    fn volumes(v: &[i64]) -> Vec<Cell> {
        cells(&v.iter().map(|&v| (v, 0)).collect::<Vec<_>>())
    }
    fn found(v: &[i64], percent: i64) -> (usize, usize, usize) {
        let a = area(&volumes(v), percent).unwrap();
        (a.low, a.poc, a.high)
    }

    #[test]
    fn value_area_checked_by_hand() {
        // Total 100, cible 70. POC 40 ; puis 20 (dessus) = 60 ; puis 15 (dessous) = 75.
        assert_eq!(found(&[5, 15, 40, 20, 12, 8], 70), (1, 2, 3));
        // Égalité 10/10 : le dessus d'abord. 60 + 10 = 70 suffit.
        assert_eq!(found(&[10, 10, 60, 10, 10], 70), (2, 2, 3));
        // Tout le profil, et un seul prix.
        assert_eq!(found(&[1, 2, 1], 100), (0, 1, 2));
        assert_eq!(found(&[9], 70), (0, 0, 0));
        assert_eq!(area(&volumes(&[0, 0]), 70), None);
    }

    #[test]
    fn poc_ties_go_to_the_middle_then_up() {
        assert_eq!(found(&[7, 1, 7, 1, 1], 1).1, 2);
        assert_eq!(found(&[7, 1, 1, 7], 1).1, 3);
    }

    #[test]
    fn imbalances_checked_by_hand() {
        let rule = Imbalance {
            ratio: 3.0,
            minimum: 5,
            stack: 3,
        };
        //             prix 100    101      102      103      104
        let c = cells(&[(0, 10), (30, 2), (6, 1), (5, 0), (4, 40)]);
        let m = imbalances(&c, rule);
        use mark::*;
        // 101 : 30 ≥ 3 × 10. 102 : 6 ≥ 3 × 2. 103 : 5 ≥ 3 × 1. 104 : 4 < minimum.
        for (i, want) in [false, true, true, true, false].into_iter().enumerate() {
            assert_eq!(m[i] & BUY_DIAGONAL != 0, want, "achat {i}");
            assert_eq!(m[i] & BUY_STACK != 0, want, "suite {i}");
        }
        // 100 : 10 < 3 × 30. 104 n'a rien au-dessus : pas de comparaison.
        assert!(m.iter().all(|m| m & (SELL_DIAGONAL | SELL_STACK) == 0));
        // 103 : 5 contre 0, dénominateur nul. 104 : 40 ≥ 3 × 4 à la vente.
        assert_ne!(m[3] & BUY_HORIZONTAL, 0);
        assert_ne!(m[4] & SELL_HORIZONTAL, 0);
        assert_eq!(m[2] & BUY_HORIZONTAL, BUY_HORIZONTAL);
        assert_eq!(m[0], SELL_HORIZONTAL);
    }

    #[test]
    fn sell_imbalance_looks_one_tick_up() {
        let rule = Imbalance {
            ratio: 2.0,
            minimum: 1,
            stack: 2,
        };
        // bid[100] = 8 contre ask[101] = 4 : exactement 2. bid[101] = 1 contre ask[102] = 1.
        let m = imbalances(&cells(&[(0, 8), (4, 1), (1, 0)]), rule);
        assert_eq!(m[0] & mark::SELL_DIAGONAL, mark::SELL_DIAGONAL);
        assert_eq!(m[1] & mark::SELL_DIAGONAL, 0);
        assert_eq!(m[0] & mark::SELL_STACK, 0, "une seule : pas une suite");
    }

    #[test]
    fn nodes_checked_by_hand() {
        // Moyenne 54 / 9 = 6 : sommets 12 et 14, creux 2 (≤ 3).
        let n = nodes(&volumes(&[1, 5, 12, 6, 2, 7, 14, 6, 1]), 2);
        assert_eq!(n, [0, 0, 1, 0, -1, 0, 1, 0, 0]);
        assert_eq!(nodes(&volumes(&[3, 3, 3, 3, 3]), 1), [0; 5]);
    }

    #[test]
    fn tpo_counts_each_period_once() {
        let b = |m: i64, low, high| bar(1, m * MINUTE, [low, high, low, high], 1, 1, 1);
        // Période 0 : 100-103 en deux barres. Période 1 : 102-104.
        let bars = [b(0, 100, 102), b(1, 101, 103), b(30, 102, 104)];
        let counts = tpo(bars.into_iter(), 30 * MINUTE, 100, 5, 1);
        assert_eq!(counts, [1, 1, 2, 2, 1]);
    }

    #[test]
    fn an_estimate_keeps_the_total() {
        let bars = [
            bar(1, 0, [100, 102, 100, 101], 10, 3, 1),
            bar(2, MINUTE, [102, 103, 102, 103], 4, 0, 1),
        ];
        let c = estimate(bars.into_iter(), 1);
        let rows: Vec<_> = c.iter().map(|c| (c.price, c.buy, c.sell)).collect();
        assert_eq!(rows, [(100, 4, 1), (101, 3, 1), (102, 5, 1), (103, 2, 0)]);
    }
}
