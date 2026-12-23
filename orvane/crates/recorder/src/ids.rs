//! Suites de numéros de transactions : ce qui est déjà enregistré ne l'est pas deux fois.

/// Suites disjointes, dans l'ordre.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Ids(Vec<(u64, u64)>);

impl Ids {
    pub fn add(&mut self, first: u64, last: u64) {
        // Le direct prolonge presque toujours la dernière suite.
        if let Some(r) = self.0.last_mut()
            && r.1 + 1 == first
        {
            r.1 = last;
            return;
        }
        let from = self.0.partition_point(|r| r.1 + 1 < first);
        let to = self.0.partition_point(|r| r.0 <= last + 1);
        let joined = self.0[from..to]
            .iter()
            .fold((first, last), |a, r| (a.0.min(r.0), a.1.max(r.1)));
        self.0.splice(from..to, [joined]);
    }
    pub fn covers(&self, first: u64, last: u64) -> bool {
        let at = self.0.partition_point(|r| r.1 < first);
        self.0.get(at).is_some_and(|r| r.0 <= first && last <= r.1)
    }
    pub fn iter(&self) -> impl Iterator<Item = (u64, u64)> + '_ {
        self.0.iter().copied()
    }
    /// « 12-40,45-90 ».
    pub fn text(&self) -> String {
        let one = |(first, last): &(u64, u64)| format!("{first}-{last}");
        self.0.iter().map(one).collect::<Vec<_>>().join(",")
    }
    pub fn parse(text: &str) -> Option<Self> {
        let one = |part: &str| {
            let (first, last) = part.split_once('-')?;
            Some((first.parse().ok()?, last.parse().ok()?))
        };
        let parts = text.split(',').filter(|p| !p.is_empty());
        parts.map(one).collect::<Option<_>>().map(Self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runs_join_when_they_touch() {
        let mut ids = Ids::default();
        for (first, last) in [(10, 12), (13, 13), (20, 25), (1, 3), (30, 30)] {
            ids.add(first, last);
        }
        assert_eq!(ids.text(), "1-3,10-13,20-25,30-30");
        assert!(ids.covers(11, 13) && !ids.covers(12, 14) && !ids.covers(4, 4));
        // Comble deux trous et recouvre une suite entière.
        ids.add(12, 27);
        assert_eq!(ids.text(), "1-3,10-27,30-30");
        ids.add(28, 29);
        ids.add(4, 9);
        assert_eq!(ids.text(), "1-30");
        assert_eq!(Ids::parse("1-3,10-27"), Some(Ids(vec![(1, 3), (10, 27)])));
        assert_eq!(Ids::parse(""), Some(Ids::default()));
        assert_eq!(Ids::parse("1-x"), None);
    }
}
