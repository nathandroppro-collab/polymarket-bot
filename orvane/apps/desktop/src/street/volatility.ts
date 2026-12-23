import type { Series } from "../macro/source";

/** Séances d'une année. */
const YEAR = 252;

/** Volatilité annualisée des `n` dernières variations quotidiennes, en %. */
export function realised(s: Series | undefined, n = 20): Series {
  const out: Series = { key: "realised", days: [], values: [] };
  if (!s) return out;
  const moves = s.values.map((v, i) => (i ? Math.log(v / s.values[i - 1]!) : 0));
  let [sum, squares] = [0, 0];
  for (let i = 1; i < moves.length; i++) {
    const [enters, leaves] = [moves[i]!, i > n ? moves[i - n]! : 0];
    sum += enters - leaves;
    squares += enters ** 2 - leaves ** 2;
    if (i < n) continue;
    const variance = Math.max(0, (squares - sum ** 2 / n) / (n - 1));
    out.days.push(s.days[i]!);
    out.values.push(Math.sqrt(variance * YEAR) * 100);
  }
  return out;
}

/** Part des valeurs passées au-dessous de la dernière, sur `count` séances ; 0 : toutes. */
export function rankOf(s: Series | undefined, count = 0): number | null {
  const last = s?.values.at(-1);
  if (!s || last === undefined || s.values.length < 20) return null;
  const past = s.values.slice(count ? -count : 0, -1);
  return past.filter((v) => v < last).length / past.length;
}

/** Rapport de deux séries, aux jours communs. */
export function ratio(a: Series | undefined, b: Series | undefined): Series {
  const out: Series = { key: "ratio", days: [], values: [] };
  if (!a || !b) return out;
  const under = new Map(b.days.map((d, i) => [d, b.values[i]!]));
  a.days.forEach((d, i) => {
    const v = under.get(d);
    if (!v) return;
    out.days.push(d);
    out.values.push(a.values[i]! / v);
  });
  return out;
}

/** Limites des tranches du VIX. */
export const BOUNDS = [13, 16, 20, 25, 30, 40] as const;
/** Séances d'un mois, de trois mois et d'un an. */
const AFTER = [21, 63, 252] as const;
export interface Bucket {
  /** Bornes de la tranche ; `null` : ouverte de ce côté. */
  from: number | null;
  to: number | null;
  /** Part des séances passées dans la tranche. */
  share: number;
  /** Variation moyenne de l'indice ensuite, en %, et part des hausses ; à un, trois et douze mois. */
  means: (number | null)[];
  ups: (number | null)[];
  /** Pire variation à douze mois. */
  worst: number | null;
}
/** Ce que l'indice a fait après chaque séance, selon le niveau du VIX ce jour-là. */
export function afterwards(vix: Series | undefined, index: Series | undefined): Bucket[] {
  if (!vix || !index) return [];
  const place = new Map(index.days.map((d, i) => [d, i]));
  const edges = [null, ...BOUNDS, null];
  let total = 0;
  const buckets = edges.slice(0, -1).map((from, k) => {
    const to = edges[k + 1] ?? null;
    const moves: number[][] = AFTER.map(() => []);
    let count = 0;
    vix.days.forEach((d, i) => {
      const v = vix.values[i]!;
      const start = place.get(d);
      if (start === undefined || (from !== null && v < from) || (to !== null && v >= to)) return;
      count += 1;
      AFTER.forEach((n, a) => {
        const later = index.values[start + n];
        if (later !== undefined) moves[a]!.push((later / index.values[start]! - 1) * 100);
      });
    });
    total += count;
    const mean = (v: number[]) => (v.length ? v.reduce((n, x) => n + x, 0) / v.length : null);
    const up = (v: number[]) => (v.length ? v.filter((x) => x > 0).length / v.length : null);
    const year = moves[2]!;
    return {
      ...{ from, to, share: count, means: moves.map(mean), ups: moves.map(up) },
      worst: year.length ? year.reduce((a, b) => Math.min(a, b)) : null,
    };
  });
  return buckets.map((b) => ({ ...b, share: total ? b.share / total : 0 }));
}

/** Un point sur trois : une année de séances en 85 points. */
export const STEPS = Array.from({ length: YEAR / 3 + 1 }, (_, i) => i * 3);
/** Trajectoire moyenne de l'indice, en %, dans l'année qui suit un niveau du VIX. */
export function path(
  vix: Series | undefined,
  index: Series | undefined,
  { from, to }: Pick<Bucket, "from" | "to">,
): (number | null)[] {
  if (!vix || !index) return STEPS.map(() => null);
  const place = new Map(index.days.map((d, i) => [d, i]));
  const sums = STEPS.map(() => 0);
  const counts = STEPS.map(() => 0);
  vix.days.forEach((d, i) => {
    const v = vix.values[i]!;
    const start = place.get(d);
    if (start === undefined || (from !== null && v < from) || (to !== null && v >= to)) return;
    // Une séance trop récente fausserait la fin de la courbe : elle n'y entre pas du tout.
    if (start + YEAR >= index.values.length) return;
    STEPS.forEach((n, k) => {
      sums[k]! += index.values[start + n]! / index.values[start]! - 1;
      counts[k]! += 1;
    });
  });
  return sums.map((s, k) => (counts[k] ? (s / counts[k]) * 100 : null));
}

export interface Spike {
  day: number;
  value: number;
  /** Baisse de l'indice depuis son plus haut des trois mois d'avant, en %. */
  fall: number | null;
  /** Variation de l'indice sur les douze mois suivants, en % ; `null` : pas encore connue. */
  after: number | null;
}
/** Pics du VIX séparés d'au moins six mois, du plus haut au plus bas. */
export function spikes(vix: Series | undefined, index: Series | undefined, count = 12): Spike[] {
  if (!vix || !index) return [];
  const place = new Map(index.days.map((d, i) => [d, i]));
  const order = vix.values.map((_, i) => i).sort((a, b) => vix.values[b]! - vix.values[a]!);
  const kept: Spike[] = [];
  for (const i of order) {
    if (kept.length === count) break;
    const day = vix.days[i]!;
    if (kept.some((k) => Math.abs(k.day - day) < 183)) continue;
    const at = place.get(day);
    const now = at === undefined ? undefined : index.values[at];
    const before = at === undefined ? [] : index.values.slice(Math.max(0, at - 63), at + 1);
    const later = at === undefined ? undefined : index.values[at + YEAR];
    kept.push({
      ...{ day, value: vix.values[i]! },
      fall: now === undefined ? null : (now / Math.max(...before) - 1) * 100,
      after: now === undefined || later === undefined ? null : (later / now - 1) * 100,
    });
  }
  return kept;
}
