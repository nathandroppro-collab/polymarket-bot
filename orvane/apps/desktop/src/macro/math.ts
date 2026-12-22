import type { Series } from "./source";

export const DAY_MS = 86_400_000;
export const today = () => Math.floor(Date.now() / DAY_MS);
/** Midi à Greenwich : la date reste la même dans presque tous les fuseaux. */
export const noon = (day: number) => day * DAY_MS + DAY_MS / 2;
export const yearOf = (day: number) => new Date(noon(day)).getUTCFullYear();
/** « 12/2026 » : le jour exact n'est pas connu ou n'a pas de sens. */
export function monthOf(day: number): string {
  const d = new Date(noon(day));
  return `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCFullYear())}`;
}
/**
 * Même jour du mois, `months` mois plus tôt ou plus tard. Une fin de mois donne une fin de
 * mois : les chiffres mensuels portent cette date, et 30 avril moins trois mois doit
 * tomber sur celui du 31 janvier, pas sur celui de décembre.
 */
export function shift(day: number, months: number): number {
  const d = new Date(noon(day));
  const [y, m] = [d.getUTCFullYear(), d.getUTCMonth()];
  const length = (month: number) => new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
  const [date, most] = [d.getUTCDate(), length(m + months)];
  return Date.UTC(y, m + months, date === length(m) ? most : Math.min(date, most)) / DAY_MS;
}

/** Rang de la dernière observation à cette date ou avant ; −1 : aucune. */
export function rank(days: readonly number[], day: number): number {
  let [low, high] = [0, days.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (days[middle]! <= day) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}
/** Valeur connue ce jour-là : la dernière publiée jusque-là. */
export function at(s: Series | undefined, day: number): number | null {
  return s?.values[rank(s.days, day)] ?? null;
}
/** Valeur de ce jour précis : un mois jamais publié ne prend pas celle du mois d'avant. */
export function exact(s: Series | undefined, day: number): number | null {
  const i = s ? rank(s.days, day) : -1;
  return s && s.days[i] === day ? s.values[i]! : null;
}
export function last(s: Series | undefined): { day: number; value: number } | null {
  const i = (s?.days.length ?? 0) - 1;
  return s && i >= 0 ? { day: s.days[i]!, value: s.values[i]! } : null;
}
/** Dernière valeur moins celle d'il y a `months` mois. */
export function change(s: Series | undefined, months: number): number | null {
  const end = last(s);
  const before = end && at(s, shift(end.day, -months));
  return end && before !== null ? end.value - before : null;
}
/** Même calcul en %. */
export function growth(s: Series | undefined, months: number): number | null {
  const end = last(s);
  const before = end && at(s, shift(end.day, -months));
  return end && before ? (end.value / before - 1) * 100 : null;
}
export function since(s: Series, day: number): Series {
  const i = rank(s.days, day - 1) + 1;
  return i === 0 ? s : { key: s.key, days: s.days.slice(i), values: s.values.slice(i) };
}
/** `f` appliquée aux jours où toutes les séries ont une observation. */
export function combine(
  key: string,
  all: readonly (Series | undefined)[],
  f: (...values: number[]) => number | null,
): Series {
  const out: Series = { key, days: [], values: [] };
  const [first, ...others] = all;
  if (!first || others.some((s) => !s)) return out;
  const places = others.map(() => 0);
  first.days.forEach((day, i) => {
    const values = [first.values[i]!];
    for (const [k, s] of others.entries()) {
      while (s!.days[places[k]!]! < day) places[k]! += 1;
      if (s!.days[places[k]!] !== day) return;
      values.push(s!.values[places[k]!]!);
    }
    const v = f(...values);
    if (v === null || !Number.isFinite(v)) return;
    out.days.push(day);
    out.values.push(v);
  });
  return out;
}
/** Variation sur `months` mois, en %, à chaque observation. */
export function yearly(s: Series | undefined, months = 12): Series {
  const out: Series = { key: s?.key ?? "", days: [], values: [] };
  s?.days.forEach((day, i) => {
    const before = at(s, shift(day, -months));
    if (!before || s.days[0]! > shift(day, -months)) return;
    out.days.push(day);
    out.values.push((s.values[i]! / before - 1) * 100);
  });
  return out;
}
/** Place de la dernière valeur entre le plus bas et le plus haut de la période, de 0 à 1. */
export function position(s: Series | undefined, months: number): number | null {
  const end = last(s);
  if (!s || !end) return null;
  const { values } = since(s, shift(end.day, -months));
  const [low, high] = [Math.min(...values), Math.max(...values)];
  return high > low ? (end.value - low) / (high - low) : 0.5;
}
/** Une série courte pour une petite courbe : au plus `count` points. */
export function outline(s: Series | undefined, months: number, count = 60): number[] | null {
  const end = last(s);
  if (!s || !end) return null;
  const start = Math.max(s.days[0]!, shift(end.day, -months));
  if (end.day <= start) return null;
  return Array.from({ length: count }, (_, i) =>
    at(s, Math.round(start + ((end.day - start) * i) / (count - 1)))!,
  );
}

/** Dernier changement d'un taux : jour, et écart avec le niveau précédent. */
export function lastMove(s: Series | undefined): { day: number; by: number } | null {
  if (!s) return null;
  for (let i = s.values.length - 1; i > 0; i--) {
    const by = s.values[i]! - s.values[i - 1]!;
    if (Math.abs(by) > 1e-9) return { day: s.days[i]!, by };
  }
  return null;
}
/** Une source plus fraîche prolonge l'autre, sans jamais la modifier. */
export function extend(long: Series | undefined, fresh: Series | undefined): Series | undefined {
  if (!long || !fresh) return long ?? fresh;
  const from = rank(fresh.days, long.days.at(-1) ?? -Infinity) + 1;
  if (from >= fresh.days.length) return long;
  return {
    key: long.key,
    days: [...long.days, ...fresh.days.slice(from)],
    values: [...long.values, ...fresh.values.slice(from)],
  };
}
/** Années lues une à une, mises bout à bout. */
export function joinYears(parts: readonly ReadonlyMap<string, Series>[], key: string): Series {
  const known = parts.map((p) => p.get(key)).filter((s): s is Series => s !== undefined);
  known.sort((a, b) => (a.days[0] ?? 0) - (b.days[0] ?? 0));
  return {
    key,
    days: known.flatMap((s) => s.days),
    values: known.flatMap((s) => s.values),
  };
}
/** Taux directeur moins inflation, à chaque publication, puis au dernier taux connu. */
export function realRate(rate: Series | undefined, inflation: Series | undefined): Series {
  const out: Series = { key: "real", days: [], values: [] };
  if (!rate || !inflation) return out;
  const add = (day: number, price: number) => {
    if (day < rate.days[0]!) return;
    out.days.push(day);
    out.values.push(at(rate, day)! - price);
  };
  inflation.days.forEach((day, i) => add(day, inflation.values[i]!));
  const end = rate.days.at(-1)!;
  if (end > inflation.days.at(-1)!) add(end, inflation.values.at(-1)!);
  return out;
}
