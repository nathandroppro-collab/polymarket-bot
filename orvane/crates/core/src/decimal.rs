#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum ScaleError {
    #[error("nombre décimal illisible")]
    Invalid,
    #[error("valeur hors limites")]
    Overflow,
    #[error("valeur qui n'est pas un multiple du pas")]
    OffStep,
    #[error("pas nul")]
    ZeroStep,
}

/// Conversion exacte entre un texte décimal et un nombre entier de pas.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Scale {
    /// Pas exprimé en unités de 10^-decimals.
    step: i64,
    decimals: u32,
}

impl Scale {
    /// À partir du pas publié par la bourse, par exemple « 0.01000000 ».
    pub fn from_step(step: &str) -> Result<Self, ScaleError> {
        let text = if step.contains('.') {
            step.trim_end_matches('0').trim_end_matches('.')
        } else {
            step
        };
        let decimals = text.split_once('.').map_or(0, |(_, f)| f.len());
        let decimals = u32::try_from(decimals).map_err(|_| ScaleError::Overflow)?;
        match units(text, decimals)? {
            0 => Err(ScaleError::ZeroStep),
            step => Ok(Self { step, decimals }),
        }
    }

    /// Échelle d'un prix multiplié par une quantité.
    pub fn times(&self, other: &Self) -> Result<Self, ScaleError> {
        let step = self.step.checked_mul(other.step);
        Ok(Self {
            step: step.ok_or(ScaleError::Overflow)?,
            decimals: self.decimals + other.decimals,
        })
    }

    /// Même pas, écrit avec le moins de décimales possible.
    pub fn simplified(&self) -> Result<Self, ScaleError> {
        Self::from_step(&self.step_text())
    }

    pub fn parse(&self, text: &str) -> Result<i64, ScaleError> {
        let value = units(text, self.decimals)?;
        if value % self.step == 0 {
            Ok(value / self.step)
        } else {
            Err(ScaleError::OffStep)
        }
    }

    /// Au pas le plus proche. Réservé aux données agrégées anciennes, dont les
    /// volumes peuvent être plus fins que le pas actuel de l'instrument.
    pub fn parse_nearest(&self, text: &str) -> Result<i64, ScaleError> {
        let digits = text.split_once('.').map_or(0, |(_, f)| f.len());
        let fine = u32::try_from(digits)
            .map_err(|_| ScaleError::Overflow)?
            .max(self.decimals);
        let step = 10i64
            .checked_pow(fine - self.decimals)
            .and_then(|p| p.checked_mul(self.step))
            .ok_or(ScaleError::Overflow)?;
        let value = units(text, fine)?;
        Ok(value / step + i64::from(value % step >= step - value % step))
    }

    /// Le pas, sous forme décimale exacte.
    pub fn step_text(&self) -> String {
        let digits = format!("{:0>1$}", self.step, self.decimals as usize + 1);
        let (whole, fraction) = digits.split_at(digits.len() - self.decimals as usize);
        if fraction.is_empty() {
            whole.to_owned()
        } else {
            format!("{whole}.{fraction}")
        }
    }

    pub fn decimals(&self) -> u32 {
        self.decimals
    }

    /// Valeur approchée, réservée à l'affichage.
    pub fn to_f64(&self, steps: i64) -> f64 {
        (steps as f64 * self.step as f64) / 10f64.powi(self.decimals as i32)
    }
}

/// Lit un décimal positif en unités de 10^-decimals. Des décimales en trop ne
/// sont admises que si ce sont des zéros.
fn units(text: &str, decimals: u32) -> Result<i64, ScaleError> {
    let (whole, fraction) = text.split_once('.').unwrap_or((text, ""));
    if whole.is_empty()
        || !whole
            .bytes()
            .chain(fraction.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return Err(ScaleError::Invalid);
    }
    let kept = fraction.len().min(decimals as usize);
    if fraction.bytes().skip(kept).any(|b| b != b'0') {
        return Err(ScaleError::OffStep);
    }
    let padding = std::iter::repeat_n(b'0', decimals as usize - kept);
    whole
        .bytes()
        .chain(fraction.bytes().take(kept))
        .chain(padding)
        .try_fold(0i64, |acc, b| {
            acc.checked_mul(10)?.checked_add(i64::from(b - b'0'))
        })
        .ok_or(ScaleError::Overflow)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prices_convert_exactly() {
        let s = Scale::from_step("0.01000000").unwrap();
        assert_eq!(s.parse("67123.45000000"), Ok(6_712_345));
        assert_eq!(s.parse("67123"), Ok(6_712_300));
        assert_eq!(s.decimals(), 2);
        assert_eq!(s.to_f64(6_712_345), 67123.45);
    }

    #[test]
    fn steps_other_than_a_power_of_ten() {
        let s = Scale::from_step("0.25").unwrap();
        assert_eq!(s.parse("5000.75"), Ok(20_003));
        assert_eq!(s.parse("5000.80"), Err(ScaleError::OffStep));
        assert_eq!(Scale::from_step("10").unwrap().parse("120"), Ok(12));
    }

    #[test]
    fn the_step_survives_a_round_trip() {
        for step in ["0.01", "0.25", "10", "1", "0.00001", "2.5"] {
            assert_eq!(Scale::from_step(step).unwrap().step_text(), step);
        }
    }

    #[test]
    fn nearest_step() {
        let s = Scale::from_step("0.01").unwrap();
        for (text, want) in [("1.004", 100), ("1.005", 101), ("1.01", 101), ("7", 700)] {
            assert_eq!(s.parse_nearest(text), Ok(want), "{text}");
        }
        assert_eq!(
            Scale::from_step("0.25").unwrap().parse_nearest("1.13"),
            Ok(5)
        );
    }

    #[test]
    fn bad_text_is_refused() {
        let s = Scale::from_step("0.01").unwrap();
        for text in ["", ".", ".5", "-1", "1e5", "1,5", "1.2.3", " 1"] {
            assert_eq!(s.parse(text), Err(ScaleError::Invalid), "{text:?}");
        }
        assert_eq!(s.parse("1.001"), Err(ScaleError::OffStep));
        assert_eq!(s.parse("99999999999999999999"), Err(ScaleError::Overflow));
        assert_eq!(Scale::from_step("0.000"), Err(ScaleError::ZeroStep));
    }
}
