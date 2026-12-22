/**
 * Récessions américaines datées par le NBER : mois du sommet, mois du creux.
 * https://www.nber.org/research/data/us-business-cycle-expansions-and-contractions
 */
const DATES = `
  1960-04 1961-02
  1969-12 1970-11
  1973-11 1975-03
  1980-01 1980-07
  1981-07 1982-11
  1990-07 1991-03
  2001-03 2001-11
  2007-12 2009-06
  2020-02 2020-04
`;
/** Du mois qui suit le sommet jusqu'à la fin du mois du creux, comme le compte le NBER. */
export const RECESSIONS: readonly (readonly [number, number])[] = DATES.trim()
  .split("\n")
  .map((line) => {
    const [peak = "", trough = ""] = line.trim().split(" ");
    const month = (text: string) => {
      const [y = 0, m = 0] = text.split("-").map(Number);
      // Premier jour du mois suivant.
      return Date.UTC(y, m, 1) / 86_400_000;
    };
    return [month(peak), month(trough) - 1] as const;
  });
