import type { Auction, Series } from "./source";

/** Grandes familles de titres du Trésor américain. */
export type Family = "bill" | "nominal" | "linked" | "floating";
const YEARS = [2, 3, 5, 7, 10, 20, 30];
/**
 * Échéance de référence : « 9-Year 10-Month » est la réouverture d'un titre à 10 ans.
 * Les bons gardent leur nombre de semaines ; un bon de gestion de trésorerie n'en a pas.
 */
export function benchmark(a: Pick<Auction, "term" | "kind">): string | null {
  const read = (unit: string) => Number(new RegExp(`(\\d+)-${unit}`).exec(a.term)?.[1] ?? 0);
  const weeks = read("Week");
  if (weeks) return `${weeks}W`;
  const years = read("Year") + read("Month") / 12;
  if (years < 1) return null;
  const near = YEARS.reduce((best, y) => (Math.abs(y - years) < Math.abs(best - years) ? y : best));
  return `${near}Y`;
}
export const family = (a: Pick<Auction, "kind" | "linked" | "floating">): Family =>
  a.linked ? "linked" : a.floating ? "floating" : /^(Bill|CMB)/.test(a.kind) ? "bill" : "nominal";

/** Titres comparables d'une adjudication à l'autre : même famille, même échéance. */
export interface Line {
  id: string;
  family: Family;
  term: string;
  /** De la plus récente à la plus ancienne ; toutes ont un résultat. */
  results: Auction[];
}
/** Lignes encore émises, de la plus courte à la plus longue, par famille. */
export function lines(all: readonly Auction[]): Line[] {
  const byId = new Map<string, Line>();
  for (const a of all) {
    const term = benchmark(a);
    if (!term || a.rate === null) continue;
    const id = `${family(a)}|${term}`;
    const line = byId.get(id) ?? { id, family: family(a), term, results: [] };
    line.results.push(a);
    byId.set(id, line);
  }
  const newest = Math.max(...all.filter((a) => a.rate !== null).map((a) => a.day));
  const order: Family[] = ["bill", "nominal", "linked", "floating"];
  const size = (term: string) => Number.parseInt(term) * (term.endsWith("W") ? 1 : 52);
  return [...byId.values()]
    .filter((l) => l.results.length > 2 && l.results[0]!.day > newest - 400)
    .sort(
      (a, b) => order.indexOf(a.family) - order.indexOf(b.family) || size(a.term) - size(b.term),
    );
}
type Measure = "rate" | "cover" | "indirect" | "direct" | "dealers" | "offered";
/** Une mesure au fil des adjudications d'une ligne. */
export function history(line: Line | undefined, what: Measure, by = 1): Series {
  const out: Series = { key: what, days: [], values: [] };
  for (const a of [...(line?.results ?? [])].reverse()) {
    const v = a[what];
    if (v === null) continue;
    out.days.push(a.day);
    out.values.push(v * by);
  }
  return out;
}
/** Moyenne des adjudications qui précèdent le rang `at` ; `null` s'il en manque. */
export function before(
  line: Line | undefined,
  at: number,
  what: Measure,
  count = 6,
): number | null {
  const values = (line?.results ?? [])
    .slice(at + 1, at + 1 + count)
    .map((a) => a[what])
    .filter((v): v is number => v !== null);
  return values.length === count ? values.reduce((n, v) => n + v, 0) / count : null;
}
