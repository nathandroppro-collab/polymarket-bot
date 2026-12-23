import { DAY_MS, yearOf } from "../macro/math";
import type { Projected, Round, Series, Source } from "../macro/source";

/* ---------- Fed ---------- */

/** Médiane de la Fed pour une année, réunion après réunion. */
export function medians(rounds: readonly Round[], key: Projected["key"], horizon: string): Series {
  const out: Series = { key: horizon, days: [], values: [] };
  for (const r of rounds) {
    const v = r.lines.find((l) => l.key === key)?.median[r.horizons.indexOf(horizon)];
    if (v === null || v === undefined) continue;
    out.days.push(r.day);
    out.values.push(v);
  }
  return out;
}

/** Colonnes du graphique à points : un horizon, sa médiane, et les membres par taux. */
export function columns(round: Round) {
  const rate = round.lines.find((l) => l.key === "rate");
  return round.horizons.map((name, k) => ({
    name,
    median: rate?.median[k] ?? null,
    dots: round.dots.flatMap(([v, counts]) => (counts[k] ? [[v, counts[k]] as const] : [])),
  }));
}

/**
 * Rayon des points et nombre par rangée : les plus gros qui tiennent dans une colonne, quitte à
 * les ranger sur plusieurs lignes, sans déborder sur le taux voisin. `scale` : pixels par point de
 * taux.
 */
export function packing(
  dots: readonly (readonly (readonly [number, number])[])[],
  width: number,
  scale: number,
): { size: number; wide: number } {
  const gaps = dots.flatMap((column) =>
    column.slice(1).map(([rate], i) => Math.abs(rate - column[i]![0])),
  );
  const room = Math.min(0.25, ...gaps) * scale;
  const most = Math.max(1, ...dots.flatMap((column) => column.map(([, count]) => count)));
  for (let size = 6; size > 1.5; size -= 0.25) {
    const wide = Math.max(1, Math.floor(width / (2 * size + 1)));
    if (Math.ceil(most / wide) * (2 * size + 1) <= room) return { size, wide };
  }
  return { size: 1.5, wide: Math.max(1, Math.floor(width / 4)) };
}

/* ---------- Banque centrale européenne ---------- */

/** Un exercice de projection : « A26 » est celui de décembre 2026. */
const MONTHS: Record<string, number> = { W: 2, G: 5, S: 8, A: 11 };
export function exerciseDay(code: string): number {
  const month = MONTHS[code[0] ?? ""] ?? 0;
  // Les projections paraissent avec la décision, vers le 10 du mois.
  return Date.UTC(2000 + Number(code.slice(1)), month, 10) / DAY_MS;
}
/** Exercices connus, du plus ancien au plus récent. */
export function exercises(source: Source): string[] {
  const codes = [...source.series.keys()].flatMap((k) =>
    k.startsWith("P|") ? [k.split("|")[1]!] : [],
  );
  return [...new Set(codes)].sort((a, b) => exerciseDay(a) - exerciseDay(b));
}
const inYear = (s: Series | undefined, year: number): number | null => {
  const i = s?.days.findIndex((d) => yearOf(d) === year) ?? -1;
  return i < 0 ? null : s!.values[i]!;
};
/** Projection d'un poste pour une année, selon un exercice. */
export const projected = (source: Source, code: string, item: string, year: number) =>
  inYear(source.series.get(`P|${code}|${item}`), year);
/** Projection d'un poste pour une année, exercice après exercice. */
export function revisions(source: Source, item: string, year: number): Series {
  const out: Series = { key: item, days: [], values: [] };
  for (const code of exercises(source)) {
    const v = projected(source, code, item, year);
    if (v === null) continue;
    out.days.push(exerciseDay(code));
    out.values.push(v);
  }
  return out;
}

/* ---------- Banque mondiale ---------- */

/** Croissance d'un pays pour une année. */
export const growthIn = (source: Source, code: string, year: number) =>
  inYear(source.series.get(code), year);
/** Première année prévue, et non mesurée : celle de la mise à jour. */
export function firstForecast(source: Source): number | null {
  const day = source.series.get("updated")?.days[0];
  return day === undefined ? null : yearOf(day);
}
