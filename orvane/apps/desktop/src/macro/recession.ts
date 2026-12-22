import { RECESSIONS } from "./cycle";
import { DAY_MS, at, shift } from "./math";
import type { Series } from "./source";

/** Mois comptés depuis l'an 0 : la distance entre deux mois est une soustraction. */
export const monthIndex = (day: number) => {
  const d = new Date(day * DAY_MS);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
};
/** Dernier jour d'un mois ainsi compté. */
export const monthEnd = (m: number) => Date.UTC(Math.floor(m / 12), (m % 12) + 1, 0) / DAY_MS;

/** Moyenne des observations de chaque mois, datée de la fin du mois ; le mois en cours compte. */
export function monthly(s: Series | undefined): Series {
  const out: Series = { key: s?.key ?? "", days: [], values: [] };
  let [month, total, count] = [-1, 0, 0];
  const close = () => {
    if (!count) return;
    out.days.push(monthEnd(month));
    out.values.push(total / count);
  };
  s?.days.forEach((day, i) => {
    const m = monthIndex(day);
    if (m !== month) {
      close();
      [month, total, count] = [m, 0, 0];
    }
    total += s.values[i]!;
    count += 1;
  });
  close();
  return out;
}
/** Valeur connue à la fin de chaque mois, pour une série qui ne publie que ses changements. */
export function sampled(s: Series | undefined, end: number): Series {
  const out: Series = { key: s?.key ?? "", days: [], values: [] };
  if (!s?.days.length) return out;
  for (let m = monthIndex(s.days[0]!); m <= monthIndex(end); m++) {
    out.days.push(monthEnd(m));
    out.values.push(at(s, monthEnd(m))!);
  }
  return out;
}
/** Écart avec la valeur d'il y a `months` mois, sur une série de fins de mois sans trou. */
export function over(s: Series, months: number): Series {
  return {
    key: s.key,
    days: s.days.slice(months),
    values: s.values.slice(months).map((v, i) => v - s.values[i]!),
  };
}
/** Règle de Sahm : moyenne de trois mois moins son plus bas des douze mois précédents. */
export function sahm(jobless: Series): Series {
  const out: Series = { key: "sahm", days: [], values: [] };
  const mean = new Map<number, number>();
  const known = new Map(jobless.days.map((d, i) => [monthIndex(d), jobless.values[i]!]));
  for (const m of known.keys()) {
    const values = [m, m - 1, m - 2].map((k) => known.get(k)).filter((v) => v !== undefined);
    if (values.length === 3) mean.set(m, values.reduce((n, v) => n + v, 0) / 3);
  }
  for (const [m, now] of mean) {
    const before = Array.from({ length: 12 }, (_, k) => mean.get(m - 1 - k)).filter(
      (v) => v !== undefined,
    );
    // Un mois jamais publié creuse un trou de trois mois : il en reste assez pour un plus bas.
    if (before.length < 9) continue;
    out.days.push(monthEnd(m));
    out.values.push(now - Math.min(...before));
  }
  return out;
}

/** Récessions, en mois : du premier au dernier compris. */
export const SPANS = RECESSIONS.map(
  ([first, end]) => [monthIndex(first), monthIndex(end)] as const,
);
export const inRecession = (m: number) => SPANS.some(([a, b]) => m >= a && m <= b);

/** Au-delà de deux ans, une récession n'est plus mise au compte du signal. */
const WINDOW = 24;
/** Deux alertes séparées par si peu de mois n'en font qu'une. */
const PAUSE = 6;
export interface Alert {
  first: number;
  last: number;
  /** Valeur la plus extrême pendant l'alerte. */
  peak: number;
  /** Mois entre l'alerte et la récession qui l'a suivie. */
  lead: number | null;
  /** `late` : née pendant une récession ; `open` : il est trop tôt pour juger. */
  result: "recession" | "false" | "late" | "open";
}
/** Alertes d'un signal mensuel, et ce qui les a suivies. */
export function alerts(s: Series, on: (v: number) => boolean): Alert[] {
  const out: Alert[] = [];
  s.days.forEach((day, i) => {
    const [m, v] = [monthIndex(day), s.values[i]!];
    if (!on(v)) return;
    const open = out.at(-1);
    // Interrompue, puis reprise après le début ou la fin d'une récession : la seconde alerte
    // n'annonce que la prochaine.
    const past =
      open &&
      m - open.last > 1 &&
      SPANS.some((span) => span.some((edge) => edge > open.first && edge < m));
    if (open && !past && m - open.last <= PAUSE) {
      open.last = m;
      if (Math.abs(v) > Math.abs(open.peak)) open.peak = v;
    } else out.push({ first: m, last: m, peak: v, lead: null, result: "open" });
  });
  const end = s.days.length ? monthIndex(s.days.at(-1)!) : 0;
  for (const a of out) {
    const next = SPANS.find(([start]) => start > a.first);
    // Une alerte longue compte aussi si elle dure encore quand la récession commence.
    const announced = next && (next[0] - a.first <= WINDOW || next[0] - a.last <= PAUSE);
    if (inRecession(a.first)) a.result = "late";
    else if (announced) {
      a.result = "recession";
      a.lead = next[0] - a.first;
    } else if (end - a.first > WINDOW) a.result = "false";
  }
  return out;
}
/** Récessions que le signal pouvait annoncer, compte tenu de son historique. */
export const reachable = (s: Series) =>
  s.days.length
    ? SPANS.filter(
        ([start]) => start > monthIndex(s.days[0]!) + 6 && start <= monthIndex(s.days.at(-1)!),
      )
    : [];

/* ---------- Modèle ---------- */

const density = (z: number) => Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);
/** Fonction de répartition de la loi normale (Abramowitz et Stegun, 26.2.17). */
export function normal(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const tail =
    density(z) *
    t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - tail : tail;
}
export interface Probit {
  /** Probabilité = N(constant + slope × x). */
  constant: number;
  slope: number;
  count: number;
}
/** Probit à une variable, ajusté par maximum de vraisemblance (scores de Fisher). */
export function probit(x: readonly number[], y: readonly boolean[]): Probit | null {
  const events = y.filter(Boolean).length;
  if (x.length < 60 || !events || events === y.length) return null;
  let [a, b] = [0, 0];
  for (let round = 0; round < 60; round++) {
    let [ga, gb, aa, ab, bb] = [0, 0, 0, 0, 0];
    x.forEach((v, i) => {
      const z = a + b * v;
      const p = Math.min(1 - 1e-9, Math.max(1e-9, normal(z)));
      const d = density(z);
      const weight = d / (p * (1 - p));
      const pull = weight * ((y[i] ? 1 : 0) - p);
      const info = weight * d;
      ga += pull;
      gb += pull * v;
      aa += info;
      ab += info * v;
      bb += info * v * v;
    });
    const det = aa * bb - ab * ab;
    if (!(Math.abs(det) > 1e-12)) return null;
    const [da, db] = [(bb * ga - ab * gb) / det, (aa * gb - ab * ga) / det];
    a += da;
    b += db;
    if (Math.abs(da) + Math.abs(db) < 1e-9) return { constant: a, slope: b, count: x.length };
  }
  return null;
}
/** Délai entre la pente observée et le mois dont on estime le risque. */
export const AHEAD = 12;
/** Le NBER peut dater une récession un an après son début : ces mois-là ne sont pas jugés. */
const UNSURE = 12;
export interface Outlook {
  model: Probit;
  /** Probabilité de récession, datée du mois estimé et non du mois observé. */
  odds: Series;
}
export function outlook(slope: Series, now: number): Outlook | null {
  const settled = monthIndex(now) - AHEAD - UNSURE;
  const known = slope.days
    .map((day, i) => ({ m: monthIndex(day), x: slope.values[i]! }))
    .filter(({ m }) => m <= settled);
  const model = probit(
    known.map((k) => k.x),
    known.map((k) => inRecession(k.m + AHEAD)),
  );
  return (
    model && {
      model,
      odds: {
        key: "odds",
        days: slope.days.map((day) => shift(day, AHEAD)),
        values: slope.values.map((x) => 100 * normal(model.constant + model.slope * x)),
      },
    }
  );
}
