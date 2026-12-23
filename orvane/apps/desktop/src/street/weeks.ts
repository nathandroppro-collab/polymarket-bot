import { DAY_MS, yearOf } from "../macro/math";
import type { Series } from "../macro/source";

const WEEKS = 52;
const firstDay = (year: number) => Date.UTC(year, 0, 1) / DAY_MS;
/** Semaine de l'année, de 0 à 51 ; la dernière peut compter deux relevés. */
export const weekOf = (day: number) =>
  Math.min(WEEKS - 1, Math.floor((day - firstDay(yearOf(day))) / 7));

/** Habitude de saison : moyenne, plus haut et plus bas de chaque semaine sur cinq ans. */
export interface Season {
  mean: Series;
  low: Series;
  high: Series;
  /** Années comparées. */
  years: readonly [number, number];
}
/**
 * Les cinq années pleines d'avant la dernière connue, répétées sur cette année et la précédente.
 * Une semaine que les cinq années ne couvrent pas toutes reste sans habitude.
 */
export function season(s: Series | undefined, count = 5): Season | null {
  const end = s?.days.at(-1);
  if (!s || end === undefined) return null;
  const year = yearOf(end);
  const past: { years: Set<number>; values: number[] }[] = Array.from({ length: WEEKS }, () => ({
    years: new Set(),
    values: [],
  }));
  s.days.forEach((d, i) => {
    const y = yearOf(d);
    if (y >= year || y < year - count) return;
    const week = past[weekOf(d)]!;
    week.years.add(y);
    week.values.push(s.values[i]!);
  });
  const known = past.flatMap(({ years, values }, w) =>
    years.size === count ? [[w, values] as const] : [],
  );
  if (!known.length) return null;
  const made = (key: string, f: (v: readonly number[]) => number): Series => {
    const out: Series = { key, days: [], values: [] };
    for (const y of [year - 1, year])
      for (const [w, values] of known) {
        out.days.push(firstDay(y) + w * 7 + 3);
        out.values.push(f(values));
      }
    return out;
  };
  return {
    mean: made("mean", (v) => v.reduce((n, x) => n + x, 0) / v.length),
    low: made("low", (v) => Math.min(...v)),
    high: made("high", (v) => Math.max(...v)),
    years: [year - count, year - 1],
  };
}
/** Écart du dernier relevé à l'habitude de la même semaine, en %. */
export function gap(s: Series | undefined): number | null {
  const end = s?.days.at(-1);
  const usual = season(s)?.mean;
  if (!s || end === undefined || !usual) return null;
  const at = usual.days.indexOf(firstDay(yearOf(end)) + weekOf(end) * 7 + 3);
  return at < 0 ? null : (s.values.at(-1)! / usual.values[at]! - 1) * 100;
}
/** Variation entre les deux derniers relevés. */
export const step = (s: Series | undefined): number | null =>
  s && s.values.length > 1 ? s.values.at(-1)! - s.values.at(-2)! : null;
