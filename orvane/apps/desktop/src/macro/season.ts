import { at, DAY_MS } from "./math";
import type { Series } from "./source";

const date = (day: number) => new Date(day * DAY_MS);
const quantile = (sorted: readonly number[], p: number) => {
  const i = p * (sorted.length - 1);
  const low = Math.floor(i);
  return sorted[low]! + (sorted[Math.ceil(i)]! - sorted[low]!) * (i - low);
};
/** Résumé d'une liste de rendements, en %. */
export interface Summary {
  count: number;
  mean: number;
  median: number;
  /** Part des hausses, de 0 à 1. */
  up: number;
  best: number;
  worst: number;
}
export function summary(values: readonly number[]): Summary | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: values.length,
    mean: values.reduce((n, v) => n + v, 0) / values.length,
    median: quantile(sorted, 0.5),
    up: values.filter((v) => v > 0).length / values.length,
    best: sorted.at(-1)!,
    worst: sorted[0]!,
  };
}

export interface MonthReturn {
  year: number;
  /** De 0 à 11. */
  month: number;
  value: number;
  /** Le mois n'est pas fini : il se montre, il ne compte pas dans les moyennes. */
  open: boolean;
}
/**
 * Rendement de chaque mois, en % : dernière clôture du mois contre celle du mois d'avant. Le
 * premier mois connu n'en a pas : sa première clôture n'est pas une fin de mois.
 */
export function months(s: Series | undefined): MonthReturn[] {
  const ends: { key: number; value: number; day: number }[] = [];
  s?.days.forEach((day, i) => {
    const d = date(day);
    const key = d.getUTCFullYear() * 12 + d.getUTCMonth();
    const end = { key, value: s.values[i]!, day };
    if (ends.at(-1)?.key === key) ends[ends.length - 1] = end;
    else ends.push(end);
  });
  return ends.flatMap((e, i): MonthReturn[] => {
    const before = ends[i - 1];
    // Un mois sans clôture rompt la suite : deux mois ne font pas un rendement mensuel.
    if (before?.key !== e.key - 1) return [];
    const left = Date.UTC(Math.floor(e.key / 12), (e.key % 12) + 1, 0) / DAY_MS - e.day;
    return [
      {
        year: Math.floor(e.key / 12),
        month: e.key % 12,
        value: (e.value / before.value - 1) * 100,
        // Une fin de semaine ou un jour férié peut clore le mois quelques jours plus tôt.
        open: i === ends.length - 1 && left > 3,
      },
    ];
  });
}

/** Rendement de chaque jour, en %, contre la clôture précédente, avec sa date. */
export function dailyReturns(s: Series | undefined): { day: number; value: number }[] {
  return (
    s?.days.slice(1).map((day, i) => ({
      day,
      value: (s.values[i + 1]! / s.values[i]! - 1) * 100,
    })) ?? []
  );
}
/** 0 : lundi. Le 5 janvier 1970 était un lundi. */
export const weekday = (day: number) => (((day - 4) % 7) + 7) % 7;
export const monthDay = (day: number) => date(day).getUTCDate();

/** Jours d'une année de 365 jours : le 29 février rejoint le 28. */
export const YEAR_DAYS = 365;
const placeOf = (day: number) => {
  const d = date(day);
  const place = Math.floor(day - Date.UTC(d.getUTCFullYear(), 0, 1) / DAY_MS);
  const leap = new Date(Date.UTC(d.getUTCFullYear(), 1, 29)).getUTCMonth() === 1;
  return leap && place >= 59 ? place - 1 : place;
};
/**
 * Parcours d'une année, en % depuis la dernière clôture de l'année précédente. Un jour sans
 * clôture garde la valeur de la veille ; après la dernière clôture connue, rien.
 */
export function path(s: Series, year: number): (number | null)[] | null {
  const start = Date.UTC(year, 0, 1) / DAY_MS;
  const stop = Date.UTC(year + 1, 0, 1) / DAY_MS;
  const base = at(s, start - 1);
  const first = s.days.find((d) => d >= start && d < stop);
  // L'année a commencé avant l'historique : pas de point de départ.
  if (base === null || first === undefined || first - start > 7) return null;
  const out: (number | null)[] = Array.from({ length: YEAR_DAYS }, () => null);
  let lastPlace = -1;
  s.days.forEach((day, i) => {
    if (day < start || day >= stop) return;
    const place = placeOf(day);
    for (let k = lastPlace + 1; k < place; k++) out[k] = out[lastPlace] ?? 0;
    out[place] = (s.values[i]! / base - 1) * 100;
    lastPlace = place;
  });
  return out;
}
/** Années entières : connues de leur première à leur dernière semaine. */
export function fullYears(s: Series | undefined): number[] {
  if (!s?.days.length) return [];
  const [first, end] = [s.days[0]!, s.days.at(-1)!];
  const out: number[] = [];
  for (let y = date(first).getUTCFullYear(); y <= date(end).getUTCFullYear(); y++)
    if (first < Date.UTC(y, 0, 1) / DAY_MS && end >= Date.UTC(y, 11, 28) / DAY_MS) out.push(y);
  return out;
}
/**
 * Parcours moyen de plusieurs années : moyenne des logarithmes, pour qu'une année à +300 % ne
 * pèse pas plus qu'une année à −75 %.
 */
export function meanPath(s: Series, years: readonly number[]): (number | null)[] {
  const all = years.map((y) => path(s, y)).filter((p) => p !== null);
  return Array.from({ length: YEAR_DAYS }, (_, i) => {
    const logs = all.map((p) => p[i]).filter((v): v is number => v !== null && v !== undefined);
    if (!logs.length || logs.length < all.length) return null;
    const mean = logs.reduce((n, v) => n + Math.log1p(v / 100), 0) / logs.length;
    return Math.expm1(mean) * 100;
  });
}
/**
 * Ce qui a suivi cette date les années passées : variation en % sur `length` jours, année par
 * année, sans l'année en cours.
 */
export function following(
  s: Series | undefined,
  day: number,
  length: number,
): { year: number; value: number }[] {
  if (!s?.days.length) return [];
  const d = date(day);
  const out: { year: number; value: number }[] = [];
  for (let year = d.getUTCFullYear() - 1; ; year--) {
    const from = Date.UTC(year, d.getUTCMonth(), d.getUTCDate()) / DAY_MS;
    if (from < s.days[0]!) return out;
    const [a, b] = [at(s, from), at(s, from + length)];
    if (a && b && from + length <= s.days.at(-1)!) out.push({ year, value: (b / a - 1) * 100 });
  }
}
