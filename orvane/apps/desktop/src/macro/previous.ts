import { policyArea } from "./areas";
import type { Event } from "./calendar";
import { exact, last, shift } from "./math";
import type { Series, Source } from "./source";

type Known = Record<"prices" | "policy" | "labor", Source>;
/** Indices américains du BLS, corrigés ou non des variations saisonnières. */
const INDEXES = {
  inflation: ["CUUR0000SA0", "CUSR0000SA0"],
  core: ["CUUR0000SA0L1E", "CUSR0000SA0L1E"],
} as const;
const over = (s: Series | undefined, months: number): number | null => {
  const end = last(s);
  const before = end && exact(s, shift(end.day, -months));
  return end && before ? (end.value / before - 1) * 100 : null;
};
/**
 * Dernier chiffre publié de la même mesure, en %, avec la précision de la question. Une mesure
 * sans source n'en a pas : la case reste vide.
 */
export function previous(e: Event, known: Known): { value: number; digits: number } | null {
  const write = (value: number | null, digits: number) =>
    value === null ? null : { value, digits };
  if (e.kind === "bank" && e.expected)
    return write(last(known.policy.series.get(policyArea(e.area)))?.value ?? null, 2);
  const f = e.figure;
  if (!f) return null;
  const us = f.area === "US";
  switch (f.measure) {
    case "inflation":
    case "core": {
      const [plain, seasonal] = INDEXES[f.measure];
      if (us && f.basis === "month") return write(over(known.labor.series.get(seasonal), 1), 1);
      if (us) return write(over(known.labor.series.get(plain), 12), 1);
      return f.basis === "year" && f.measure === "inflation"
        ? write(last(known.prices.series.get(f.area))?.value ?? null, 1)
        : null;
    }
    case "jobless":
      return us ? write(last(known.labor.series.get("LNS14000000"))?.value ?? null, 1) : null;
    default:
      return null;
  }
}
