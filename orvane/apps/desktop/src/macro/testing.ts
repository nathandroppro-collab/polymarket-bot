import type { Query, Series, Source } from "./source";
import { statistics } from "./testData";

/** Outils communs aux tests des calculs macro ; l'application ne s'en sert pas. */
export const on = (text: string) => Date.parse(`${text}T00:00:00Z`) / 86_400_000;
export const series = (points: Record<string, number>, key = "x"): Series => ({
  key,
  days: Object.keys(points).map(on),
  values: Object.values(points),
});
/** Fins de mois consécutives à partir de `first` (« 2024-01 »). */
export function months(first: string, values: readonly number[], key = "x"): Series {
  const [year = 0, month = 0] = first.split("-").map(Number);
  return {
    key,
    days: values.map((_, i) => Date.UTC(year, month + i, 0) / 86_400_000),
    values: [...values],
  };
}
export const source = (query: Query, all: Record<string, Series> = {}): Source => ({
  ...{ query, receivedMs: 1, error: null, pending: false, contents: {}, last: null },
  series: new Map(Object.entries(all)),
});
/** Réponse de test à une demande, telle que l'écran la reçoit. */
export function answered(query: Query): Source {
  const data = statistics(query, 0).data!;
  const all = data.series ?? [];
  return {
    ...source(query),
    contents: data,
    series: new Map(all.map((s) => [s.key, s])),
    last: Math.max(...all.map((s) => s.days.at(-1) ?? 0)),
  };
}
