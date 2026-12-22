import { exact, last, shift } from "./math";
import type { Series } from "./source";

/**
 * Séries mensuelles du BLS. Un mois peut manquer pour de bon : l'enquête auprès des ménages et
 * les prix d'octobre 2025 n'ont jamais paru. Une variation ne se calcule donc qu'entre deux mois
 * publiés, sans jamais remplacer l'un par son voisin.
 */
const apart = (s: Series, day: number, months: number) => {
  const [now, before] = [exact(s, day), exact(s, shift(day, -months))];
  return now === null || before === null ? null : ([now, before] as const);
};
/** Écart avec le mois d'il y a `months` mois, au dernier mois publié ou au jour donné. */
export function gap(s: Series | undefined, months: number, day = last(s)?.day): number | null {
  const pair = s && day !== undefined && apart(s, day, months);
  return pair ? pair[0] - pair[1] : null;
}
/** Variation en %, ramenée à un rythme annuel si `annual`. */
export function pace(
  s: Series | undefined,
  months: number,
  { day = last(s)?.day, annual = false } = {},
): number | null {
  const pair = s && day !== undefined && apart(s, day, months);
  if (!pair) return null;
  const ratio = pair[0] / pair[1];
  return ((annual ? ratio ** (12 / months) : ratio) - 1) * 100;
}
const each = (s: Series | undefined, f: (day: number) => number | null): Series => {
  const out: Series = { key: s?.key ?? "", days: [], values: [] };
  for (const day of s?.days ?? []) {
    const v = f(day);
    if (v === null) continue;
    out.days.push(day);
    out.values.push(v);
  }
  return out;
};
/** Hausse sur un an, aux seuls mois où les deux chiffres existent. */
export const paces = (s: Series | undefined, months = 12, annual = false): Series =>
  each(s, (day) => pace(s, months, { day, annual }));
export const gaps = (s: Series | undefined, months = 1): Series =>
  each(s, (day) => gap(s, months, day));
/** Moyenne des `count` dernières valeurs, chacune à un mois de la précédente. */
export function average(s: Series, count: number): Series {
  return each(s, (day) => {
    let total = 0;
    for (let k = 0; k < count; k++) {
      const v = exact(s, shift(day, -k));
      if (v === null) return null;
      total += v;
    }
    return total / count;
  });
}
/** Les `count` derniers mois jusqu'à `end`, avec leur valeur ou un trou. */
export const recent = (s: Series, end: number, count: number) =>
  Array.from({ length: count }, (_, i) => {
    const day = shift(end, i - count + 1);
    return { day, value: exact(s, day) };
  });

/** Postes du panier américain, indices non corrigés des variations saisonnières. */
export const ITEMS = [
  ["CUUR0000SA0", "Ensemble|All items"],
  ["CUUR0000SA0L1E", "Hors énergie et alimentation|Excluding food and energy"],
  ["CUUR0000SAF1", "Alimentation|Food"],
  ["CUUR0000SA0E", "Énergie|Energy"],
  ["CUUR0000SAH1", "Logement (loyers)|Shelter"],
  ["CUUR0000SETA01", "Voitures neuves|New vehicles"],
  ["CUUR0000SETA02", "Voitures d'occasion|Used cars and trucks"],
  ["CUUR0000SAA", "Habillement|Apparel"],
  ["CUUR0000SAM", "Santé|Medical care"],
  ["CUUR0000SAS4", "Services de transport|Transportation services"],
  ["CUUR0000SAR", "Loisirs|Recreation"],
] as const;
