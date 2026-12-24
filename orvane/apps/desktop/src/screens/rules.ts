import type { Text } from "./model";

/** Une mesure que les règles d'une recherche peuvent borner. */
export interface Measure {
  name: Text;
  unit: string;
  /** Valeur proposée pour une nouvelle règle. */
  usual: number;
}
export type Measures = Record<string, Measure>;
export interface Rule<K extends string = string> {
  field: K;
  above: boolean;
  value: number;
}
export const MOST_RULES = 6;

/** « rsi<30;volume>5 » ; une règle illisible est ignorée. */
export function parseRules<K extends string>(text: string, ids: readonly K[]): Rule<K>[] {
  return text
    .split(";")
    .flatMap((t): Rule<K>[] => {
      const m = /^([a-z0-9]+)([<>])(-?\d+(?:\.\d+)?)$/i.exec(t.trim());
      const field = ids.find((f) => f === m?.[1]);
      return m && field ? [{ field, above: m[2] === ">", value: Number(m[3]) }] : [];
    })
    .slice(0, MOST_RULES);
}
export const writeRules = (rules: readonly Rule[]) =>
  rules.map((r) => `${r.field}${r.above ? ">" : "<"}${r.value}`).join(";");

/** Valeurs lues par chaque règle, ou `null` si l'une n'est pas respectée. */
export function match<K extends string>(
  rules: readonly Rule<K>[],
  read: (field: K) => number | null,
): number[] | null {
  const out: number[] = [];
  for (const { field, above, value } of rules) {
    const v = read(field);
    // Une mesure inconnue ne respecte aucune règle.
    if (v === null || !(above ? v > value : v < value)) return null;
    out.push(v);
  }
  return out;
}
