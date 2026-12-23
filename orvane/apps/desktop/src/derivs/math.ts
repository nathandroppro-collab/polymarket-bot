import { DAY_MS } from "../macro/math";
import {
  PLACES,
  SPOT_VENUES,
  type Curve,
  type Derivative,
  type Place,
  type Series,
  type Spot,
  type SpotVenue,
} from "../macro/source";
import { unit } from "../pairs/assets";

const YEAR_HOURS = 8760;
const YEAR_DAYS = 365;
const HOUR_MS = DAY_MS / 24;

/** Taux annuel d'un financement payé pour `hours` heures, en %. */
export const yearly = (rate: number, hours: number) => ((rate * YEAR_HOURS) / hours) * 100;
/** Le même, pour huit heures, en %. */
export const perEight = (rate: number, hours: number) => ((rate * 8) / hours) * 100;
/** kPEPE et 1000PEPE sont PEPE. */
export const nameOf = (base: string) => unit(base)[0];

/** Une courbe datée en jours, fractions comprises. */
export const seriesOf = (curves: readonly Curve[] | undefined, key: string): Series | undefined => {
  const c = curves?.find((x) => x.key === key);
  return c && { key, days: c.ms.map((ms) => ms / DAY_MS), values: c.values };
};

/** Monnaie dans laquelle un future daté se règle, d'après son nom. */
export function settles(place: Place, symbol: string, base: string): string {
  if (place === "deribit") return /_([A-Z]+)-/.exec(symbol)?.[1] ?? base;
  if (place === "kraken") return symbol.startsWith("FI") ? base : "USD";
  return symbol.includes("_UM") || symbol.includes("-USDT") ? "USD" : base;
}

/** Tous les contrats perpétuels d'une même chose, sur une ou plusieurs plateformes. */
export interface Sum {
  interest: number;
  volume: number;
  /** Taux annuel et base, en %, pondérés par la position ouverte. */
  funding: number | null;
  basis: number | null;
  mark: number | null;
  count: number;
}
export function sum(list: readonly Derivative[]): Sum | null {
  const out: Sum = { interest: 0, volume: 0, funding: null, basis: null, mark: null, count: 0 };
  let [rates, rated, gaps, gapped, largest] = [0, 0, 0, 0, -1];
  for (const d of list) {
    const interest = d.interest ?? 0;
    out.count += 1;
    out.interest += interest;
    out.volume += d.volume ?? 0;
    // Sans position ouverte, un contrat compte encore un peu : son taux peut être le seul.
    const weight = interest + 1;
    if (d.funding !== null) {
      rates += yearly(d.funding, d.hours) * weight;
      rated += weight;
    }
    if (d.mark && d.index) {
      gaps += (d.mark / d.index - 1) * 100 * weight;
      gapped += weight;
    }
    if (d.mark && interest > largest) [out.mark, largest] = [d.mark, interest];
  }
  if (!out.count) return null;
  if (rated) out.funding = rates / rated;
  if (gapped) out.basis = gaps / gapped;
  return out;
}
export type States = Readonly<Record<Place, readonly Derivative[]>>;
export interface Coin {
  name: string;
  all: Sum;
  by: Partial<Record<Place, Sum>>;
}
/** Une ligne par chose cotée en perpétuel, la plus grosse position ouverte en tête. */
export function coins(states: States): Coin[] {
  const found = new Map<string, Partial<Record<Place, Derivative[]>>>();
  for (const place of PLACES)
    for (const d of states[place]) {
      if (d.expires !== null) continue;
      const name = nameOf(d.base);
      const known = found.get(name) ?? {};
      found.set(name, { ...known, [place]: [...(known[place] ?? []), d] });
    }
  return [...found]
    .flatMap(([name, by]): Coin[] => {
      const all = sum(Object.values(by).flat());
      if (!all) return [];
      const parts: Coin["by"] = {};
      for (const place of PLACES) {
        const own = by[place] && sum(by[place]);
        if (own) parts[place] = own;
      }
      return [{ name, all, by: parts }];
    })
    .sort((a, b) => b.all.interest - a.all.interest);
}

/** Moyenne des `hours` dernières heures : des taux payés à des rythmes différents se comparent. */
export function smooth(s: Series | undefined, hours: number): Series | undefined {
  if (!s) return undefined;
  const wide = hours / 24;
  let [first, total] = [0, 0];
  const values = s.values.map((v, i) => {
    total += v;
    while (s.days[first]! <= s.days[i]! - wide + 1e-6) total -= s.values[first++]!;
    return total / (i - first + 1);
  });
  return { ...s, values };
}

/** Achats moins ventes, cumulés depuis `from`, en jours. */
export function cumulative(
  buys: Series | undefined,
  sells: Series | undefined,
  from: number,
): Series | undefined {
  if (!buys || !sells) return undefined;
  const sold = new Map(sells.days.map((d, i) => [d, sells.values[i]!]));
  const out: Series = { key: buys.key, days: [], values: [] };
  let total = 0;
  buys.days.forEach((day, i) => {
    const sale = sold.get(day);
    if (day < from || sale === undefined) return;
    total += buys.values[i]! - sale;
    // Le cumul vaut à la fin de l'heure.
    out.days.push(day + 1 / 24);
    out.values.push(total);
  });
  return out.days.length ? out : undefined;
}
/** Somme de séries aux mêmes dates ; une série absente ce jour-là compte pour zéro. */
export function added(list: readonly (Series | undefined)[], key: string): Series | undefined {
  const known = list.filter((s) => s !== undefined);
  if (!known.length) return undefined;
  const totals = new Map<number, number>();
  for (const s of known)
    s.days.forEach((d, i) => totals.set(d, (totals.get(d) ?? 0) + s.values[i]!));
  const days = [...totals.keys()].sort((a, b) => a - b);
  return { key, days, values: days.map((d) => totals.get(d)!) };
}

/** Jours avant l'échéance en deçà desquels une base ramenée à l'année n'a plus de sens. */
const TOO_CLOSE = 7;
/** Base annuelle d'un contrat daté, en % ; `null` à moins d'une semaine de l'échéance. */
export function annualBasis(
  price: number | null,
  index: number | null,
  expires: number,
  now: number,
): number | null {
  const days = (expires - now) / DAY_MS;
  if (!price || !index || days < TOO_CLOSE) return null;
  return (price / index - 1) * (YEAR_DAYS / days) * 100;
}

/**
 * Base d'une échéance constante de `days` jours : chaque jour, entre les deux futures qui
 * l'encadrent, au prorata de leur distance. Rien si une seule échéance reste d'un côté.
 */
export function constantBasis(curves: readonly Curve[] | undefined, days: number): Series {
  const out: Series = { key: "basis", days: [], values: [] };
  const index = curves?.find((c) => c.key === "index");
  const dated = (curves ?? [])
    .filter((c) => c.key !== "index")
    .map((c) => ({ end: Number(c.key), closes: new Map(c.ms.map((ms, i) => [ms, c.values[i]!])) }))
    .sort((a, b) => a.end - b.end);
  index?.ms.forEach((ms, i) => {
    const close = ms + DAY_MS;
    const wanted = close + days * DAY_MS;
    const read = (d: (typeof dated)[number] | undefined) => {
      const price = d?.closes.get(ms);
      const basis = price && d ? annualBasis(price, index.values[i]!, d.end, close) : null;
      return basis === null || !d ? null : { end: d.end, basis };
    };
    const [before, after] = [
      dated.filter((d) => d.end <= wanted && d.closes.has(ms)).at(-1),
      dated.find((d) => d.end > wanted && d.closes.has(ms)),
    ].map(read);
    if (!before || !after) return;
    const share = (wanted - before.end) / (after.end - before.end);
    out.days.push(close / DAY_MS);
    out.values.push(before.basis + (after.basis - before.basis) * share);
  });
  return out;
}

/** Frais d'un ordre immédiat sur chaque plateforme, en %. */
export type Fees = Readonly<Record<SpotVenue, number>>;
export interface Priced {
  venue: SpotVenue;
  bid: number;
  ask: number;
}
/** Un USDT en dollars : milieu de Kraken et de Coinbase. */
export function tether(spots: readonly Spot[]): number | null {
  const known = spots.filter((s) => s.base === "USDT" && s.quote === "USD");
  if (!known.length) return null;
  return known.reduce((n, s) => n + (s.bid + s.ask) / 2, 0) / known.length;
}
/** Prix d'une cryptomonnaie en dollars sur chaque plateforme, dans l'ordre habituel. */
export function priced(spots: readonly Spot[], coin: string): Priced[] {
  const dollar = tether(spots);
  return SPOT_VENUES.flatMap((venue): Priced[] => {
    const s = spots.find((x) => x.venue === venue && x.base === coin);
    if (!s) return [];
    const rate = s.quote === "USD" ? 1 : dollar;
    return rate === null ? [] : [{ venue, bid: s.bid * rate, ask: s.ask * rate }];
  });
}
/** Écart du bitcoin chez Coinbase avec Binance, heure par heure, en points de base. */
export function premium(curves: readonly Curve[] | undefined, until: number): Series | undefined {
  const [coinbase, binance, usdt] = ["coinbase", "binance", "usdt"].map((k) => seriesOf(curves, k));
  if (!coinbase || !binance || !usdt) return undefined;
  const read = (s: Series) => new Map(s.days.map((d, i) => [Math.round(d * 24), s.values[i]!]));
  const [b, u] = [read(binance), read(usdt)];
  const out: Series = { key: "premium", days: [], values: [] };
  coinbase.days.forEach((day, i) => {
    const hour = Math.round(day * 24);
    const [price, dollar] = [b.get(hour), u.get(hour)];
    // Coinbase publie l'heure en cours avec retard : elle donnerait un faux écart.
    if (price === undefined || dollar === undefined || (hour + 1) / 24 > until + 1e-6) return;
    out.days.push((hour + 1) / 24);
    out.values.push((coinbase.values[i]! / (price * dollar) - 1) * 10_000);
  });
  return out;
}
/** Gain de l'achat chez `a` et de la vente chez `b`, en points de base, avant et après frais. */
export function gap(a: Priced, b: Priced, fees: Fees): { gross: number; net: number } {
  const paid = a.ask * (1 + fees[a.venue] / 100);
  const got = b.bid * (1 - fees[b.venue] / 100);
  return { gross: (b.bid / a.ask - 1) * 10_000, net: (got / paid - 1) * 10_000 };
}

/** Répartition supposée des positions par levier : part, levier. */
export const MIXES = {
  low: [
    [0.45, 5],
    [0.35, 10],
    [0.15, 25],
    [0.05, 50],
  ],
  usual: [
    [0.25, 5],
    [0.35, 10],
    [0.25, 25],
    [0.1, 50],
    [0.05, 100],
  ],
  high: [
    [0.1, 5],
    [0.25, 10],
    [0.3, 25],
    [0.2, 50],
    [0.15, 100],
  ],
} as const satisfies Record<string, readonly (readonly [number, number])[]>;
export type Mix = keyof typeof MIXES;
/** Marge de maintien supposée, en part du cours. */
const MAINTENANCE = 0.005;

export interface Levels {
  /** Distance au cours, en %, du bas de la première tranche. */
  low: number;
  step: number;
  longs: number[];
  shorts: number[];
}
/**
 * Où seraient liquidées les positions ouvertes ces dernières semaines. Chaque hausse des
 * positions ouvertes est supposée prise au cours de l'heure, pour moitié à l'achat et pour
 * moitié à la vente, selon une répartition de leviers. Une baisse ferme toutes les positions au
 * même prorata ; un niveau déjà franchi disparaît. C'est un modèle, pas une mesure.
 */
export function liquidationLevels(
  interest: Series | undefined,
  price: Series | undefined,
  now: number,
  mix: Mix,
  wide = 15,
  bins = 60,
): Levels | null {
  if (!interest || !price || interest.days.length < 2) return null;
  const closes = new Map(price.days.map((d, i) => [Math.round(d * 24), price.values[i]!]));
  let open: { long: boolean; level: number; amount: number }[] = [];
  let before: number | null = null;
  interest.days.forEach((day, i) => {
    const close = closes.get(Math.round(day * 24));
    const amount = interest.values[i]!;
    if (close === undefined) return;
    open = open.filter((p) => (p.long ? close > p.level : close < p.level));
    if (before !== null) {
      const more = amount - before;
      if (more > 0)
        for (const [share, leverage] of MIXES[mix])
          for (const long of [true, false]) {
            const far = 1 / leverage - MAINTENANCE;
            const level = close * (long ? 1 - far : 1 + far);
            open.push({ long, level, amount: (more * share) / 2 });
          }
      else for (const p of open) p.amount *= amount / before;
    }
    before = amount;
  });
  const step = (2 * wide) / bins;
  const out: Levels = {
    low: -wide,
    step,
    longs: Array.from({ length: bins }, () => 0),
    shorts: Array.from({ length: bins }, () => 0),
  };
  for (const p of open) {
    const far = (p.level / now - 1) * 100;
    const at = Math.floor((far + wide) / step);
    const side = p.long ? out.longs : out.shorts;
    // Un niveau du mauvais côté du cours a été franchi depuis la dernière heure close.
    if (at >= 0 && at < bins && p.long === far < 0) side[at]! += p.amount;
  }
  return out;
}

/** Heures entières couvertes par une écoute, de `from` à `to`, en ms. */
export function heard(
  listened: readonly (readonly [number, number])[],
  from: number,
  to: number,
): number {
  let total = 0;
  for (const [a, b] of listened) total += Math.max(0, Math.min(b, to) - Math.max(a, from));
  return total / HOUR_MS;
}
