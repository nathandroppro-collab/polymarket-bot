/** Outils des données fabriquées : voir `testData.ts`. */
import { DAY_MS, shift, today } from "./math";
import type { Series } from "./source";

/** Suite pseudo-aléatoire reproductible, de 0 à 1. */
export function noise(n: number): number {
  const x = Math.sin(n * 71.913 + 3.31) * 43758.5453;
  return x - Math.floor(x);
}
export function seed(text: string): number {
  let n = 7;
  for (let i = 0; i < text.length; i++) n = (n * 31 + text.charCodeAt(i)) % 9973;
  return n;
}
/** Variation lente et continue autour d'un niveau. */
export const wave = (key: string, day: number, around: number, wide: number) => {
  const s = seed(key);
  const at = (days: number, phase: number) => Math.sin((day / days) * 2 * Math.PI + s * phase);
  return (
    around +
    wide * (0.6 * at(2600, 1) + 0.3 * at(610, 1.7) + 0.08 * at(97, 2.3) + 0.03 * at(13, 3.1))
  );
};

export const end = today() - 1;
export const isWeekend = (day: number) => [2, 3].includes(((day % 7) + 7) % 7);
export const daily = (years: number, stop = end) => {
  const out: number[] = [];
  for (let d = shift(stop, -12 * years); d <= stop; d++) if (!isWeekend(d)) out.push(d);
  return out;
};
/** Fins de période, `months` par `months`, jusqu'à `lag` mois avant aujourd'hui. */
export const periods = (years: number, months: number, lag: number) => {
  const out: number[] = [];
  const now = new Date(end * DAY_MS);
  let m = now.getUTCFullYear() * 12 + now.getUTCMonth() - lag;
  m -= ((m % months) + 1) % months;
  for (let k = Math.floor((years * 12) / months); k >= 0; k--)
    out.push(
      Date.UTC(Math.floor((m - k * months) / 12), ((m - k * months) % 12) + 1, 1) / DAY_MS - 1,
    );
  return out;
};
export const make = (
  key: string,
  days: number[],
  f: (day: number, i: number) => number,
): Series => ({
  key,
  days,
  values: days.map((d, i) => Number(f(d, i).toPrecision(7))),
});
