import { COUNTRIES } from "../globe/countries";
import type { Text } from "../screens/model";
import { at, combine, noon, shift, yearOf } from "./math";
import type { Series } from "./source";

/** Les dix monnaies les plus échangées. */
export const G10 = "USD EUR JPY GBP CHF AUD CAD NZD SEK NOK".split(" ");
/** Monnaies que la Fed cote chaque semaine (H.10), le dollar compris. */
export const QUOTED =
  "USD AUD BRL CAD CHF CNY DKK EUR GBP HKD INR JPY KRW LKR MXN MYR NOK NZD SEK SGD THB TWD VES ZAR".split(
    " ",
  );
/** Dans une paire, la monnaie la plus haute dans cette liste vient en premier : EURUSD, USDJPY. */
const ORDER = "EUR GBP AUD NZD USD CAD CHF SGD".split(" ");
const place = (code: string) => (ORDER.includes(code) ? ORDER.indexOf(code) : ORDER.length);
/** Les deux monnaies dans l'ordre d'usage. */
export const usual = (a: string, b: string): [string, string] =>
  place(a) < place(b) || (place(a) === place(b) && b === "JPY") ? [a, b] : [b, a];
/** Cinq chiffres utiles : 1,0693 ; 161,67 ; 1 333,9. */
export const decimals = (rate: number) =>
  rate >= 1000 ? 1 : rate >= 50 ? 2 : rate >= 20 ? 3 : rate >= 0.1 ? 4 : 5;

/** Dollars par unité de chaque monnaie, le dollar compris. */
export function inDollars(source: ReadonlyMap<string, Series>): Map<string, Series> {
  const out = new Map([...source].filter(([key]) => /^[A-Z]{3}$/.test(key)));
  const days = out.get("EUR")?.days;
  if (days) out.set("USD", { key: "USD", days, values: days.map(() => 1) });
  return out;
}
/** Combien de `quote` vaut une unité de `base`. */
export const cross = (all: ReadonlyMap<string, Series>, base: string, quote: string): Series =>
  combine(`${base}${quote}`, [all.get(base), all.get(quote)], (a, b) => a / b);

/** Durées proposées pour une variation ; `start` : le jour auquel on compare. */
export const HORIZONS = [
  ["day", "1 séance|1 day"],
  ["week", "1 sem.|1 week"],
  ["1", "1M"],
  ["3", "3M"],
  ["year", "Année|YTD"],
  ["12", "1A|1Y"],
] as const satisfies readonly (readonly [string, Text])[];
export type Horizon = (typeof HORIZONS)[number][0];
export const HORIZON_IDS = HORIZONS.map(([id]) => id);
export function before(horizon: Horizon, end: number): number {
  if (horizon === "day") return end - 1;
  if (horizon === "week") return end - 7;
  if (horizon === "year") return Date.UTC(yearOf(end), 0, 1) / 86_400_000 - 1;
  return shift(end, -Number(horizon));
}
/** Variation en % depuis le jour de comparaison ; vide si la série commence après lui. */
export function moved(s: Series | undefined, horizon: Horizon, end: number): number | null {
  const [now, then] = [at(s, end), at(s, before(horizon, end))];
  return now === null || !then ? null : (now / then - 1) * 100;
}

/**
 * Force de chaque monnaie : sa variation moyenne contre toutes les autres. La moyenne est
 * géométrique : une hausse et la baisse qui l'annule donnent zéro.
 */
export function strength(moves: readonly (number | null)[]): (number | null)[] {
  const logs = moves.map((m) => (m === null ? null : Math.log(1 + m / 100)));
  const known = logs.filter((v) => v !== null);
  const sum = known.reduce((n, v) => n + v, 0);
  const others = known.length - 1;
  return logs.map((v) =>
    v === null || others < 1 ? null : (Math.exp(((others + 1) * v - sum) / others) - 1) * 100,
  );
}
/** La même force dans le temps, base 1 au premier jour commun. */
export function strengths(
  all: ReadonlyMap<string, Series>,
  codes: readonly string[],
): Map<string, Series> {
  const list = codes.map((c) => all.get(c));
  const [first] = list;
  if (!first || list.some((s) => s?.days.length !== first.days.length)) return new Map();
  const starts = list.map((s) => s!.values[0]!);
  const others = codes.length - 1;
  const out = codes.map((key): Series => ({ key, days: first.days, values: [] }));
  first.days.forEach((_, i) => {
    const logs = list.map((s, k) => Math.log(s!.values[i]! / starts[k]!));
    const sum = logs.reduce((n, v) => n + v, 0);
    logs.forEach((v, k) => out[k]!.values.push(Math.exp(((others + 1) * v - sum) / others)));
  });
  return new Map(codes.map((c, k) => [c, out[k]!]));
}

const SESSIONS = 252;
/** Volatilité annualisée des `count` dernières séances, en %. */
export function volatility(s: Series | undefined, count: number): number | null {
  const values = s?.values.slice(-count - 1) ?? [];
  if (values.length < count + 1) return null;
  const moves = values.slice(1).map((v, i) => Math.log(v / values[i]!));
  const mean = moves.reduce((n, v) => n + v, 0) / count;
  const spread = moves.reduce((n, v) => n + (v - mean) ** 2, 0) / (count - 1);
  return Math.sqrt(spread * SESSIONS) * 100;
}
/** La même, à chaque séance. */
export function volatilities(s: Series, count: number): Series {
  const out: Series = { key: s.key, days: [], values: [] };
  let [sum, squares] = [0, 0];
  const moves = s.values.map((v, i) => (i ? Math.log(v / s.values[i - 1]!) : 0));
  for (let i = 1; i < moves.length; i++) {
    sum += moves[i]!;
    squares += moves[i]! ** 2;
    if (i > count) {
      sum -= moves[i - count]!;
      squares -= moves[i - count]! ** 2;
    }
    if (i < count) continue;
    out.days.push(s.days[i]!);
    const spread = Math.max(0, squares - (sum * sum) / count) / (count - 1);
    out.values.push(Math.sqrt(spread * SESSIONS) * 100);
  }
  return out;
}

/** Zone dont la banque centrale fixe le taux d'une monnaie. */
export const areaOf = (currency: string): string | null =>
  currency === "EUR"
    ? "XM"
    : (COUNTRIES.find((c) => c.currency === currency && c.code === currency.slice(0, 2))?.code ??
      null);

/**
 * Cours à terme tiré des deux taux : le prêt dans une monnaie et l'emprunt dans l'autre
 * doivent se valoir. `years` : durée ; taux en % par an.
 */
export const forward = (spot: number, base: number, quote: number, years: number) =>
  (spot * (1 + (quote / 100) * years)) / (1 + (base / 100) * years);
/** Taille d'un point : 0,0001, ou 0,01 quand la monnaie cotée est faible. */
export const pip = (spot: number) => (spot >= 50 ? 0.01 : 0.0001);

/** Fins de mois couvertes par une série, la première après son début. */
function monthEnds(s: Series): number[] {
  const out: number[] = [];
  const start = new Date(noon(s.days[0]!));
  const end = s.days.at(-1)!;
  for (let m = start.getUTCFullYear() * 12 + start.getUTCMonth() + 1; ; m += 1) {
    const day = Date.UTC(Math.floor(m / 12), m % 12, 1) / 86_400_000 - 1;
    if (day > end) return out;
    out.push(day);
  }
}
export interface Basket {
  series: Series;
  /** Monnaies achetées et vendues pour le mois en cours. */
  bought: string[];
  sold: string[];
}
/**
 * Panier de portage : chaque fin de mois, acheter à parts égales les `count` monnaies aux taux
 * directeurs les plus hauts et vendre les `count` plus basses, en dollars, sans frais.
 */
export function basket(
  all: ReadonlyMap<string, Series>,
  rate: (currency: string) => Series | undefined,
  codes: readonly string[],
  count: number,
): Basket | null {
  const known = codes.filter((c) => all.has(c) && rate(c)?.days.length);
  const first = all.get(known[0] ?? "");
  if (!first || known.length < 2 * count) return null;
  const ends = monthEnds(first);
  const end = first.days.at(-1)!;
  if (ends.length < 2) return null;
  const series: Series = { key: "basket", days: [ends[0]!], values: [100] };
  let [bought, sold]: string[][] = [[], []];
  let level = 100;
  ends.forEach((day, i) => {
    const rates = known.map((c) => ({ c, rate: at(rate(c), day) })).filter((r) => r.rate !== null);
    if (rates.length < 2 * count) return;
    const sorted = rates.sort((a, b) => b.rate! - a.rate!).map((r) => r.c);
    [bought, sold] = [sorted.slice(0, count), sorted.slice(-count)];
    const next = ends[i + 1] ?? end;
    if (next <= day) return;
    const gain = (c: string) => {
      const s = all.get(c)!;
      const interest = (at(rate(c), day)! / 100) * ((next - day) / 365);
      return (at(s, next)! / at(s, day)!) * (1 + interest) - 1;
    };
    const mean = (list: readonly string[]) => list.reduce((n, c) => n + gain(c), 0) / count;
    level *= 1 + mean(bought) - mean(sold);
    series.days.push(next);
    series.values.push(level);
  });
  return { series, bought: bought!, sold: sold! };
}
/** Plus forte baisse depuis un sommet, en %. */
export function worstFall(s: Series): number {
  let [top, worst] = [-Infinity, 0];
  for (const v of s.values) {
    top = Math.max(top, v);
    worst = Math.min(worst, v / top - 1);
  }
  return worst * 100;
}
