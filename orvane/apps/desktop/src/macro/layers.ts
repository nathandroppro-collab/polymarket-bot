import { COUNTRIES } from "../globe/countries";
import type { Shade } from "../globe/GlobeView";
import { last } from "./math";
import type { Measure } from "./measures";
import type { Source } from "./source";

export interface Layer {
  values: ReadonlyMap<string, { value: number; day: number }>;
  shades: ReadonlyMap<string, Shade>;
  /** Valeurs où la teinte s'arrête : un seul pays extrême n'éteint pas les autres. */
  low: number;
  high: number;
  /** Valeur dont la teinte est à mi-échelle. */
  middle: number;
}
/** Au-delà, le chiffre d'un pays ne se compare plus à ceux des autres. */
const [OLD, OLD_YEARLY] = [400, 3 * 366];

const quantile = (sorted: readonly number[], part: number) =>
  sorted[Math.round(part * (sorted.length - 1))] ?? 0;

export function layer(measure: Measure, sources: readonly Source[]): Layer {
  const known = COUNTRIES.flatMap(({ code }) => {
    const end = last(measure.read(sources, code));
    return end ? [{ code, ...end }] : [];
  });
  const newest = Math.max(...known.map((k) => k.day));
  const fresh = known.filter((k) => k.day >= newest - (measure.yearly ? OLD_YEARLY : OLD));
  const signed = measure.colors === "signed";
  const sorted = fresh.map((k) => (signed ? Math.abs(k.value) : k.value)).sort((a, b) => a - b);
  const high = quantile(sorted, 0.95);
  const low = signed ? -high : quantile(sorted, 0.05);
  const part = (v: number) => {
    const p = signed ? Math.abs(v) / (high || 1) : (v - low) / (high - low || 1);
    const q = Math.min(1, Math.max(0, p));
    if (measure.colors !== "log") return Math.sqrt(q);
    // Un pays cent fois plus riche qu'un autre : seule la proportion se voit.
    const f = (x: number) => Math.log(Math.max(x, 1e-9));
    return Math.min(1, Math.max(0, (f(v) - f(low)) / (f(high) - f(low) || 1)));
  };
  return {
    values: new Map(fresh.map(({ code, value, day }) => [code, { value, day }])),
    shades: new Map(
      fresh.map(({ code, value }) => [
        code,
        { ink: signed ? (value >= 0 ? "buy" : "sell") : "accent", part: part(value) },
      ]),
    ),
    low,
    high,
    // La teinte suit la racine : de petits écarts se voient malgré de grands extrêmes.
    middle: signed
      ? 0
      : measure.colors === "log"
        ? Math.sqrt(Math.max(low, 0) * high)
        : low + (high - low) / 4,
  };
}
