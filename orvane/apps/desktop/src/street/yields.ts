import { DAY_MS } from "../macro/math";
import type { Series, Source } from "../macro/source";
import type { Text } from "../screens/model";

/** Pays dont la courbe est publiée chaque jour, puis ceux dont on n'a que dix ans, par mois. */
export const DAILY = ["US", "DE", "JP", "GB", "CA"] as const;
export const MONTHLY = ["FR", "IT", "ES", "NL", "BE", "AT", "PT", "GR", "IE", "FI"] as const;
export const TERMS = ["1Y", "2Y", "3Y", "5Y", "7Y", "10Y", "20Y", "30Y"] as const;
export type Term = (typeof TERMS)[number];
/** « 10 ans » ou « 10 y ». */
export const termName = (term: string): Text => {
  const years = Number.parseInt(term);
  return `${years} an${years > 1 ? "s" : ""}|${years}y`;
};

/** Rendement d'un pays à une échéance ; les États-Unis viennent de la Fed. */
export function yieldOf(
  [fed, others]: readonly [Source, Source],
  code: string,
  term: string,
): Series | undefined {
  if (code === "US") return fed.series.get(term);
  const daily = others.series.get(`${code}|${term}`);
  return daily ?? (term === "10Y" ? others.series.get(`M|${code}`) : undefined);
}
/** Moyenne de chaque mois, datée de son dernier jour ; le mois en cours n'y est pas. */
export function monthly(s: Series | undefined): Series | undefined {
  if (!s) return undefined;
  const out: Series = { key: s.key, days: [], values: [] };
  let [month, sum, count] = [-1, 0, 0];
  s.days.forEach((d, i) => {
    const date = new Date(d * DAY_MS);
    const m = date.getUTCFullYear() * 12 + date.getUTCMonth();
    if (m !== month && count) {
      out.days.push(Date.UTC(Math.floor(month / 12), (month % 12) + 1, 0) / DAY_MS);
      out.values.push(sum / count);
      [sum, count] = [0, 0];
    }
    month = m;
    sum += s.values[i]!;
    count += 1;
  });
  return out;
}
/** Écart à dix ans avec un pays de référence : jour contre jour, ou mois contre mois. */
export function spreadTo(sources: readonly [Source, Source], code: string, base: string): Series {
  const [a, b] = [yieldOf(sources, code, "10Y"), yieldOf(sources, base, "10Y")];
  const isDaily = (c: string) => (DAILY as readonly string[]).includes(c);
  if (isDaily(code) && isDaily(base)) return spread(a, b);
  const mean = (c: string, s: Series | undefined) =>
    isDaily(c) ? (sources[1].series.get(`M|${c}`) ?? monthly(s)) : s;
  return spread(mean(code, a), mean(base, b));
}
/** Écart de rendement entre deux pays, en points de base, aux jours où les deux sont connus. */
export function spread(a: Series | undefined, b: Series | undefined): Series {
  const out: Series = { key: "spread", days: [], values: [] };
  if (!a || !b) return out;
  let j = -1;
  a.days.forEach((d, i) => {
    while (j + 1 < b.days.length && b.days[j + 1]! <= d) j += 1;
    // Une fin de mois peut tomber un jour férié de l'autre pays.
    if (j < 0 || d - b.days[j]! > 7) return;
    out.days.push(d);
    out.values.push((a.values[i]! - b.values[j]!) * 100);
  });
  return out;
}
