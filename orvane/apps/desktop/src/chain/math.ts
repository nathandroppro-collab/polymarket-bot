import { at, combine, last, shift } from "../macro/math";
import type { Series } from "../macro/source";
import { median } from "../options/math";
import type { Text } from "../screens/model";

/** Moyenne des `days` jours qui finissent à chaque date ; rien tant qu'ils ne sont pas connus. */
export function average(s: Series | undefined, days: number): Series | undefined {
  if (!s) return undefined;
  const out: Series = { key: s.key, days: [], values: [] };
  let [sum, first] = [0, 0];
  s.days.forEach((day, i) => {
    sum += s.values[i]!;
    while (s.days[first]! <= day - days) sum -= s.values[first++]!;
    if (day - s.days[0]! < days - 1) return;
    out.days.push(day);
    out.values.push(sum / (i - first + 1));
  });
  return out;
}

/** Part des avoirs des plateformes qui, déplacée en un jour, trahit un remaniement. */
const SHUFFLE = 0.012;
/**
 * Jours où les avoirs des plateformes ou leur flux net bougent d'un coup : le plus souvent, une
 * plateforme change de portefeuille et Coin Metrics ne reconnaît pas encore le nouveau.
 */
export function shuffles(held: Series | undefined, net: Series): Set<number> {
  const out = new Set<number>();
  if (!held) return out;
  held.values.forEach((v, i) => {
    const before = held.values[i - 1];
    if (before && Math.abs(v / before - 1) > SHUFFLE) out.add(held.days[i]!);
  });
  net.values.forEach((v, i) => {
    const own = at(held, net.days[i]!);
    if (own && Math.abs(v) > own * SHUFFLE) out.add(net.days[i]!);
  });
  return out;
}

/** Ce que Coin Metrics publie d'un réseau, et ce qu'Orvane en déduit. */
export function network(all: ReadonlyMap<string, Series>) {
  const of = (key: string) => all.get(key);
  const [price, mvrv, held] = [of("price"), of("mvrv"), of("held")];
  const flows = combine("net", [of("in"), of("out")], (a, b) => a - b);
  const shuffled = shuffles(held, flows);
  const calm = flows.days.map((d) => !shuffled.has(d));
  const paid = combine("paid", [of("fees"), of("issued"), price], (f, i, p) => (f + i) * p);
  const issued = combine("issuedUsd", [of("issued"), price], (i, p) => i * p);
  return {
    price,
    mvrv,
    /** Prix moyen auquel les pièces ont bougé pour la dernière fois. */
    realised: combine("realised", [price, mvrv], (p, m) => (m > 0 ? p / m : null)),
    /** Part de la capitalisation qui est un gain latent, en % ; négative : une perte. */
    latent: combine("latent", [mvrv], (m) => (m > 0 ? (1 - 1 / m) * 100 : null)),
    addresses: average(of("addresses"), 7),
    transactions: average(of("transactions"), 7),
    held,
    /** Entrées moins sorties des plateformes, chaque jour, hors remaniements. */
    net: {
      key: "net",
      days: flows.days.filter((_, i) => calm[i]),
      values: flows.values.filter((_, i) => calm[i]),
    },
    shuffled,
    /** Émission du jour contre sa moyenne d'un an (multiple de Puell). */
    puell: combine("puell", [issued, average(issued, 365)], (v, m) => (m ? v / m : null)),
    /** Revenu des mineurs, en dollars par PH/s et par jour. */
    revenue: combine("revenue", [paid, of("hash")], (usd, th) => (th ? usd / (th / 1000) : null)),
    supply: of("supply"),
    fees: of("fees"),
    issued: of("issued"),
  };
}

/** Somme des `days` derniers jours connus. */
export function total(s: Series | undefined, days: number): number | null {
  const end = last(s);
  if (!s || !end || s.days[0]! > end.day - days + 1) return null;
  return s.days.reduce((n, d, i) => (d > end.day - days ? n + s.values[i]! : n), 0);
}
/** Variation en % sur `days` jours, contre la dernière valeur connue à cette date. */
export function moved(s: Series | undefined, days: number): number | null {
  const end = last(s);
  const before = end && at(s, end.day - days);
  return end && before ? (end.value / before - 1) * 100 : null;
}
/** Écart avec la valeur d'il y a `days` jours, à chaque date. */
export function added(s: Series | undefined, days: number): Series | undefined {
  if (!s) return undefined;
  const out: Series = { key: s.key, days: [], values: [] };
  s.days.forEach((day, i) => {
    const before = day - days < s.days[0]! ? null : at(s, day - days);
    if (before === null) return;
    out.days.push(day);
    out.values.push(s.values[i]! - before);
  });
  return out;
}
/** Part des valeurs de la période au plus égales à la dernière, de 0 à 1. */
export function percentile(s: Series | undefined, months: number): number | null {
  const end = last(s);
  if (!s || !end) return null;
  const from = months ? shift(end.day, -months) : -Infinity;
  const known = s.values.filter((_, i) => s.days[i]! > from);
  if (known.length < 30) return null;
  return known.filter((v) => v <= end.value).length / known.length;
}

/** Zones de l'indice « peur et avidité », telles qu'alternative.me les nomme. */
export const ZONES: readonly { most: number; name: Text }[] = [
  { most: 25, name: "Peur extrême|Extreme fear" },
  { most: 46, name: "Peur|Fear" },
  { most: 54, name: "Neutre|Neutral" },
  { most: 75, name: "Avidité|Greed" },
  { most: 100, name: "Avidité extrême|Extreme greed" },
];
export const zoneOf = (value: number) => ZONES.findIndex((z) => value <= z.most);
/** Jours d'affilée dans la zone du dernier jour. */
export function streak(s: Series | undefined): number {
  const end = last(s);
  if (!s || !end) return 0;
  let n = 0;
  while (n < s.values.length && zoneOf(s.values.at(-1 - n)!) === zoneOf(end.value)) n += 1;
  return n;
}
export interface Followed {
  days: number;
  /** Variation médiane, en %, et part de hausses, `after` jours plus tard. */
  outcomes: ({ median: number; up: number } | null)[];
}
/** Ce que le cours a fait après les jours passés dans chaque zone. */
export function followed(
  mood: Series | undefined,
  price: Series | undefined,
  after: readonly number[],
): Followed[] {
  const moves = ZONES.map(() => after.map((): number[] => []));
  const days = ZONES.map(() => 0);
  const end = last(price)?.day ?? -Infinity;
  mood?.days.forEach((day, i) => {
    const start = price && price.days[0]! <= day ? at(price, day) : null;
    const zone = zoneOf(mood.values[i]!);
    if (!start || zone < 0) return;
    days[zone]! += 1;
    after.forEach((n, k) => {
      if (day + n <= end) moves[zone]![k]!.push((at(price, day + n)! / start - 1) * 100);
    });
  });
  return moves.map((zone, z) => ({
    days: days[z]!,
    outcomes: zone.map((list) =>
      list.length
        ? { median: median(list), up: list.filter((v) => v > 0).length / list.length }
        : null,
    ),
  }));
}
