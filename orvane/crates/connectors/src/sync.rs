//! Raccord entre l'instantané du carnet et le flux de mises à jour.

use orvane_core::{BookDelta, BookSnapshot};

#[derive(Debug)]
enum Phase {
    /// En attente d'un instantané ; les mises à jour s'accumulent.
    Waiting {
        pending: Vec<BookDelta>,
    },
    Live {
        sequence: u64,
    },
}

#[derive(Debug, PartialEq, Eq)]
pub enum Step {
    /// Rien à transmettre.
    Hold,
    /// Demander un instantané : la mise à jour est gardée en attente.
    NeedSnapshot,
    Forward(BookDelta),
    /// Trou constaté : `missing` numéros perdus, nouvel instantané requis.
    Lost {
        missing: u64,
    },
}

#[derive(Debug)]
pub struct BookSync {
    phase: Phase,
}

impl BookSync {
    pub fn new() -> Self {
        Self {
            phase: Phase::Waiting {
                pending: Vec::new(),
            },
        }
    }

    /// Aucune mise à jour n'est encore arrivée : rien n'a demandé d'instantané.
    pub fn is_idle(&self) -> bool {
        matches!(&self.phase, Phase::Waiting { pending } if pending.is_empty())
    }

    /// Le carnet n'est plus sûr : la prochaine mise à jour demandera un instantané.
    pub fn restart(&mut self) {
        *self = Self::new();
    }

    pub fn on_delta(&mut self, d: BookDelta) -> Step {
        match &mut self.phase {
            Phase::Waiting { pending } => {
                // L'instantané doit être demandé après la première mise à jour.
                let first = pending.is_empty();
                pending.push(d);
                if first {
                    Step::NeedSnapshot
                } else {
                    Step::Hold
                }
            }
            Phase::Live { sequence } => {
                if d.meta.sequence <= *sequence {
                    Step::Hold
                } else if d.first_sequence > *sequence + 1 {
                    let missing = d.first_sequence - *sequence - 1;
                    self.phase = Phase::Waiting { pending: vec![d] };
                    Step::Lost { missing }
                } else {
                    *sequence = d.meta.sequence;
                    Step::Forward(d)
                }
            }
        }
    }

    /// Mises à jour à appliquer après l'instantané, ou `None` s'il est trop
    /// ancien et doit être redemandé.
    pub fn on_snapshot(&mut self, s: &BookSnapshot) -> Option<Vec<BookDelta>> {
        let Phase::Waiting { pending } = &mut self.phase else {
            return Some(Vec::new());
        };
        let mut sequence = s.meta.sequence;
        let mut next = Vec::new();
        for d in pending.iter() {
            if d.meta.sequence <= sequence {
                continue;
            }
            if d.first_sequence > sequence + 1 {
                return None;
            }
            sequence = d.meta.sequence;
            next.push(d.clone());
        }
        self.phase = Phase::Live { sequence };
        Some(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use orvane_core::{InstrumentId, Meta, Quality, Source};

    fn meta(sequence: u64) -> Meta {
        Meta {
            instrument: InstrumentId(0),
            source: Source::BinanceSpot,
            ts_exchange_ns: 0,
            ts_received_ns: 0,
            sequence,
            quality: Quality::Live,
        }
    }
    fn delta(first: u64, last: u64) -> BookDelta {
        BookDelta {
            meta: meta(last),
            first_sequence: first,
            bids: vec![],
            asks: vec![],
        }
    }
    fn snapshot(sequence: u64) -> BookSnapshot {
        BookSnapshot {
            meta: meta(sequence),
            bids: vec![],
            asks: vec![],
        }
    }

    #[test]
    fn documented_procedure() {
        let mut s = BookSync::new();
        assert_eq!(s.on_delta(delta(10, 12)), Step::NeedSnapshot);
        assert_eq!(s.on_delta(delta(13, 15)), Step::Hold);
        assert_eq!(s.on_delta(delta(16, 18)), Step::Hold);
        // Trop ancien : 8 et 9 manquent.
        assert_eq!(s.on_snapshot(&snapshot(7)), None);
        // 10-12 est déjà dedans, 13-15 le chevauche.
        let next = s.on_snapshot(&snapshot(14)).unwrap();
        assert_eq!(next, [delta(13, 15), delta(16, 18)]);
        assert_eq!(s.on_delta(delta(19, 20)), Step::Forward(delta(19, 20)));
    }

    #[test]
    fn a_hole_restarts_the_procedure() {
        let mut s = BookSync::new();
        s.on_delta(delta(1, 2));
        s.on_snapshot(&snapshot(2)).unwrap();
        assert_eq!(s.on_delta(delta(6, 7)), Step::Lost { missing: 3 });
        assert_eq!(s.on_delta(delta(8, 9)), Step::Hold);
        let next = s.on_snapshot(&snapshot(6)).unwrap();
        assert_eq!(next, [delta(6, 7), delta(8, 9)]);
    }
}
