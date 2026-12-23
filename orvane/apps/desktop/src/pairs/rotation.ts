import { mean, type Base } from "./stats";

/**
 * Force d'un groupe contre une référence : écart, en %, entre leur rapport et sa moyenne de
 * 60 jours. Élan : ce que la force a gagné en 10 jours, en points.
 */
export interface Place {
  strength: number;
  momentum: number;
}
export interface Rotation extends Place {
  /** Positions passées, une par semaine, de la plus ancienne à la plus récente. */
  trail: Place[];
  /** Rapport à la référence, 100 au début de la période. */
  ratio: number[];
}
const MEAN = 60;
const PACE = 10;
const WEEK = 7;

/** Indice d'un groupe : chaque jour, moyenne simple des rendements des membres connus. */
export function groupIndex(members: readonly Base[], end: number, length: number): number[] {
  const start = end - length + 1;
  const sums = new Float64Array(length);
  const counts = new Float64Array(length);
  for (const { first, closes } of members)
    for (let i = Math.max(1, start - first); i < closes.length; i++) {
      const at = first + i - start;
      if (at < 0 || at >= length) continue;
      sums[at]! += closes[i]! / closes[i - 1]! - 1;
      counts[at]! += 1;
    }
  let level = 100;
  return Array.from(sums, (s, i) => (level *= counts[i] ? 1 + s / counts[i] : 1));
}

export function rotation(
  group: readonly number[],
  reference: readonly number[],
  weeks = 8,
): Rotation | null {
  const count = Math.min(group.length, reference.length);
  if (count < MEAN + PACE + weeks * WEEK) return null;
  const ratio = Array.from({ length: count }, (_, i) => {
    const [a, b] = [group.at(i - count)!, reference.at(i - count)!];
    return a / b;
  });
  const strengthAt = (i: number) => (ratio[i]! / mean(ratio.slice(i - MEAN + 1, i + 1)) - 1) * 100;
  const at = (i: number): Place => {
    const strength = strengthAt(i);
    return { strength, momentum: strength - strengthAt(i - PACE) };
  };
  const last = count - 1;
  return {
    ...at(last),
    trail: Array.from({ length: weeks }, (_, k) => at(last - (weeks - k) * WEEK)),
    ratio: ratio.map((r) => (r / ratio[0]!) * 100),
  };
}
/** 0 : en tête, 1 : ralentit, 2 : en retard, 3 : s'améliore. */
export const quadrant = ({ strength, momentum }: Place) =>
  strength >= 0 ? (momentum >= 0 ? 0 : 1) : momentum >= 0 ? 3 : 2;
