import type { Interval } from "../market/instruments";
import { shortOf } from "../pairs/registry";
import { venueOf, type Venue } from "../pairs/venue";
import type { Text } from "../screens/model";

/** Ce que lit le moteur : voir `crates/alerts/src/measure.rs`. */
export type Measure =
  | "price"
  | "day"
  | "bar"
  | "rsi"
  | "volume"
  | "delta"
  | "vwap"
  | "top"
  | "bottom"
  | "order"
  | "book"
  | "spread"
  | "liquidated"
  | "funding"
  | "fed";
export type Compare = "above" | "below" | "up" | "down";

export interface Condition {
  symbol: string;
  measure: Measure;
  interval: Interval;
  compare: Compare;
  value: number;
}
export interface Alert {
  /** 0 : pas encore enregistrée. */
  id: number;
  name: string;
  enabled: boolean;
  /** Toutes les conditions à la fois ; sinon, une seule suffit. */
  all: boolean;
  conditions: Condition[];
  /** Minutes de silence après un déclenchement ; `null` : une seule fois. */
  repeat: number | null;
  expires: number | null;
  sound: boolean;
  desktop: boolean;
}
export type AlertState = "watching" | "paused" | "done" | "expired";
export interface Watched extends Alert {
  state: AlertState;
  /** Dernière valeur lue pour chaque condition, et si elle est remplie. */
  values: (number | null)[];
  met: boolean[];
  firedMs: number | null;
}
/** Ce que l'utilisateur a réglé, sans ce que le moteur en dit. */
export const settingsOf = (a: Watched): Alert => ({
  id: a.id,
  name: a.name,
  enabled: a.enabled,
  all: a.all,
  conditions: a.conditions,
  repeat: a.repeat,
  expires: a.expires,
  sound: a.sound,
  desktop: a.desktop,
});
/** Début en ms, ouverture, plus haut, plus bas, clôture. */
export type Bar = readonly [number, number, number, number, number];
export interface Fired {
  id: number;
  rank: number;
  alert: number;
  name: string;
  ms: number;
  sound: boolean;
  desktop: boolean;
  conditions: Condition[];
  values: (number | null)[];
  /** Cours du premier marché, et sa variation un quart d'heure plus tard, en %. */
  price: number | null;
  later: number | null;
  interval: Interval;
  /** Barres qui ont précédé le déclenchement. */
  bars: Bar[];
}
export interface RawWatched {
  /** Heure de démarrage du moteur : ses rangs repartent de zéro avec lui. */
  start: number;
  rank: number;
  alerts: Watched[];
  fired: Fired[];
  error: string | null;
}
export interface Hit {
  ms: number;
  price: number;
  /** Variation une heure, quatre heures et un jour plus tard, en %. */
  after: (number | null)[];
}
export interface Tested {
  interval: Interval;
  fromMs: number;
  toMs: number;
  /** Fin et clôture de chaque barre. */
  closes: (readonly [number, number])[];
  hits: Hit[];
  /** Rangs des conditions que le passé ne permet pas de juger. */
  blind: number[];
}

interface Described {
  name: Text;
  unit: Text;
  /** Décimales ; -1 : celles du cours. */
  digits: number;
  /** Seuil proposé. */
  usual: number;
  compare?: Compare;
  /** Dépend de la période des barres. */
  interval?: true;
  /** Lue en direct seulement : l'essai sur le passé ne la juge pas. */
  live?: true;
  /** Seules plateformes qui la donnent. */
  venues?: readonly Venue[];
}
export const MEASURES: Record<Measure, Described> = {
  price: { name: "Cours|Price", unit: "", digits: -1, usual: 0 },
  day: { name: "Variation sur 24 h|24h change", unit: "%", digits: 2, usual: 5 },
  vwap: { name: "Écart au VWAP du jour|Gap to the day's VWAP", unit: "%", digits: 2, usual: 1 },
  bar: {
    name: "Variation de la barre|Change of the bar",
    unit: "%",
    digits: 2,
    usual: 1,
    interval: true,
  },
  rsi: { name: "RSI 14", unit: "", digits: 1, usual: 70, interval: true },
  volume: {
    name: "Volume, contre l'habitude|Volume, versus usual",
    unit: "×",
    digits: 1,
    usual: 3,
    interval: true,
  },
  delta: {
    name: "Delta, part du volume|Delta, share of volume",
    unit: "%",
    digits: 0,
    usual: 30,
    interval: true,
  },
  top: {
    name: "Écart au plus haut de 20 barres|Gap to the 20-bar high",
    unit: "%",
    digits: 2,
    usual: 0,
    interval: true,
  },
  bottom: {
    name: "Écart au plus bas de 20 barres|Gap to the 20-bar low",
    unit: "%",
    digits: 2,
    usual: 0,
    compare: "below",
    interval: true,
  },
  order: {
    name: "Plus gros ordre en une minute|Largest order in a minute",
    unit: "$",
    digits: 0,
    usual: 1_000_000,
    live: true,
  },
  book: {
    name: "Part des achats dans le carnet|Bid share of the book",
    unit: "%",
    digits: 0,
    usual: 65,
    live: true,
  },
  spread: {
    name: "Écart entre achat et vente|Bid-ask spread",
    unit: "pb|bp",
    digits: 2,
    usual: 5,
    live: true,
  },
  liquidated: {
    name: "Liquidé en cinq minutes|Liquidated in five minutes",
    unit: "$",
    digits: 0,
    usual: 1_000_000,
    live: true,
    venues: ["okx"],
  },
  funding: {
    name: "Financement, par an|Funding, per year",
    unit: "%",
    digits: 1,
    usual: 30,
    live: true,
    venues: ["okx", "hyperliquid"],
  },
  fed: {
    name: "Minutes avant la Fed|Minutes before the Fed",
    unit: "min",
    digits: 0,
    usual: 60,
    compare: "below",
    live: true,
  },
};
export const MEASURE_IDS = Object.keys(MEASURES) as Measure[];
/** Mesures qui existent pour ce marché. */
export const measuresOf = (symbol: string): Measure[] =>
  MEASURE_IDS.filter((m) => MEASURES[m].venues?.includes(venueOf(symbol)) ?? true);

export const COMPARES: Record<Compare, Text> = {
  above: "au-dessus de|above",
  below: "en dessous de|below",
  up: "franchit vers le haut|crosses above",
  down: "franchit vers le bas|crosses below",
};
const SIGNS: Record<Compare, string> = { above: ">", below: "<", up: "↗", down: "↘" };

export const STATES: Record<AlertState, Text> = {
  watching: "Surveillée|Watching",
  paused: "En pause|Paused",
  done: "Déclenchée|Triggered",
  expired: "Expirée|Expired",
};
/** Silence après un déclenchement, en minutes. */
export const REPEATS: readonly (readonly [number | null, Text])[] = [
  [null, "Une seule fois|Only once"],
  [5, "Répétée, 5 min au moins|Repeats, 5 min apart"],
  [15, "Répétée, 15 min au moins|Repeats, 15 min apart"],
  [60, "Répétée, 1 h au moins|Repeats, 1h apart"],
  [240, "Répétée, 4 h au moins|Repeats, 4h apart"],
  [1440, "Répétée, 1 jour au moins|Repeats, 1 day apart"],
];
/** Durée de vie d'une alerte, en heures. */
export const LIVES: readonly (readonly [number, Text])[] = [
  [0, "Sans fin|Never expires"],
  [1, "Finit dans 1 h|Expires in 1h"],
  [4, "Finit dans 4 h|Expires in 4h"],
  [24, "Finit dans 1 jour|Expires in 1 day"],
  [168, "Finit dans 7 jours|Expires in 7 days"],
  [720, "Finit dans 30 jours|Expires in 30 days"],
];
export const MOST_CONDITIONS = 6;

/** Décimales d'un cours : assez pour lire un dix-millième de sa valeur. */
export const priceDigits = (v: number) =>
  v === 0 ? 2 : Math.min(10, Math.max(2, 3 - Math.floor(Math.log10(Math.abs(v)))));

/** Une condition neuve, au seuil habituel de la mesure ; un cours nul est à proposer. */
export function fresh(symbol: string, measure: Measure = "price"): Condition {
  const { usual, compare = "above" } = MEASURES[measure];
  return { symbol, measure, interval: "1h", compare, value: usual };
}
/** Seuil proposé à 1 % du cours, du côté où il n'est pas encore atteint, en trois chiffres. */
export const propose = (price: number, compare: Compare) =>
  Number((price * (compare === "above" || compare === "up" ? 1.01 : 0.99)).toPrecision(3));
/** Conditions d'une alerte, en quelques mots : « BTC RSI 14 1h > 70 ». */
export function phrase(
  c: Condition,
  tr: (t: Text) => string,
  number: (v: number, digits: number) => string,
): string {
  const { name, unit, digits, interval } = MEASURES[c.measure];
  const parts = [
    c.measure !== "fed" && shortOf(c.symbol),
    tr(name),
    interval && c.interval,
    SIGNS[c.compare],
    number(c.value, digits < 0 ? priceDigits(c.value) : digits),
    tr(unit),
  ];
  return parts.filter(Boolean).join(" ");
}
/** Ce qui sépare le cours d'un seuil, en %. */
export const gapOf = (c: Condition, now: number | null | undefined) =>
  c.measure === "price" && now ? (c.value / now - 1) * 100 : null;

/** Chaque délai après un déclenchement : variation moyenne, et part de hausses. */
export function outcomes(hits: readonly Hit[]) {
  return [0, 1, 2].map((k) => {
    const known = hits.map((h) => h.after[k]).filter((v): v is number => typeof v === "number");
    if (!known.length) return { count: 0, mean: null, rises: null };
    return {
      count: known.length,
      mean: known.reduce((n, v) => n + v, 0) / known.length,
      rises: known.filter((v) => v > 0).length / known.length,
    };
  });
}
