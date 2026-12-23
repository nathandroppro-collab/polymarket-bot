import { DAY_MS, yearOf } from "../macro/math";
import type { Company } from "../macro/source";
import type { Text } from "../screens/model";
import type { Step, Values } from "./book";

/** « 2025 » pour un exercice, « T3 25 » pour un trimestre civil. */
export function labelOf(day: number, step: Step): Text {
  if (step === "years") {
    // Un exercice clos en janvier est celui de l'année d'avant.
    const isJanuary = new Date(day * DAY_MS).getUTCMonth() === 0;
    return String(isJanuary ? yearOf(day) - 1 : yearOf(day));
  }
  // Une clôture dans les premiers jours d'un mois appartient au mois d'avant.
  const date = new Date((day - 10) * DAY_MS);
  const year = String(date.getUTCFullYear()).slice(2);
  const quarter = Math.floor(date.getUTCMonth() / 3) + 1;
  return `T${quarter} ${year}|Q${quarter} ${year}`;
}
export const labels = (c: Company, step: Step, count: number): Text[] =>
  c[step].slice(-count).map((d) => labelOf(d, step));
export const scaled = (values: Values, by: number) =>
  values.map((v) => (v === null ? null : v / by));
export const billion = (v: number | null) => (v === null ? null : v / 1e9);
