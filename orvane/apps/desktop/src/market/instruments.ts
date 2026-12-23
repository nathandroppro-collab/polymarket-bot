import { findSymbol, isSymbolName } from "../pairs/registry";
import { SPANS, type Span } from "./frame";
import { SIGNAL_KINDS, type SignalKind } from "./signals";

export const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
export type Interval = (typeof INTERVALS)[number];
/** Durée de chaque période, en minutes. */
export const MINUTES = [1, 5, 15, 60, 240, 1440] as const;

/** Réglages d'un panneau de marché, enregistrés avec la disposition. */
export interface MarketParams {
  /** Paire de Binance ; le moteur l'ouvre à la demande. */
  symbol: string;
  interval: Interval;
  /** 0 : indépendant. 1 à 3 : suit les panneaux du même groupe. */
  link: number;
  /** Regroupement des prix du carnet, en ticks ; 0 : adapté au cours. */
  group: number;
  /** Montant minimal affiché dans le tape, en monnaie de cotation. */
  minimum: number;
  /** Départ du VWAP et du CVD : 0 aucun, 1 jour, 2 semaine, 3 mois ; au-delà, une heure fixe. */
  anchor: number;
  /** Niveaux de la veille et de la semaine précédente. */
  levels: boolean;
  /** POC du jour en développement et POC vierges. */
  pocs: boolean;
  /** Zone du graphique dont le profil est affiché, en ms ; fin nulle : jusqu'à maintenant. */
  zone: readonly [number, number] | null;
  /** Extrêmes fragiles, épuisements et absorptions du footprint. */
  signals: boolean;
  /** Colonnes du footprint, quatre au plus. */
  columns: readonly Column[];
  /** Regroupement des prix du footprint, en ticks ; 0 : adapté au zoom. */
  cells: number;
  imbalance: (typeof IMBALANCES)[number];
  ratio: number;
  /** Montant minimal d'un déséquilibre ; -1 : volume moyen des cellules de la barre. */
  least: number;
  /** Déséquilibres voisins qui forment une suite. */
  stack: number;
  /** Part du volume dans la value area, en %. */
  area: number;
  /** Montant à partir duquel un ordre agressif est signalé. */
  big: number;
  stats: boolean;
  span: Span;
  profile: (typeof PROFILES)[number];
  /** CVD détaillé par taille d'ordre. */
  split: boolean;
  scale: (typeof SCALES)[number];
  contrast: number;
  /** Couleurs de la heatmap. */
  heatColors: (typeof HEAT_COLORS)[number];
  /** Part des cases laissée sombre, et part à partir de laquelle la couleur est la plus vive, en %. */
  floor: number;
  ceiling: number;
  /** Montant au repos minimal d'une case de la heatmap. */
  resting: number;
  /** Lissage entre cases voisines, en cases. */
  smooth: number;
  /** Hauteur et largeur minimales d'une case, en pixels. */
  detail: (typeof DETAILS)[number];
  bubbleStyle: (typeof BUBBLE_STYLES)[number];
  /** Montant minimal d'une bulle, et écart entre deux bulles en pixels. */
  dust: number;
  spacing: number;
  /** Montants écrits dans les grandes bulles. */
  amounts: boolean;
  /** Lignes et colonnes de la heatmap. */
  quotes: boolean;
  last: boolean;
  vwap: boolean;
  candles: boolean;
  book: boolean;
  depth: boolean;
  traded: boolean;
  /** Fond des cellules du footprint. */
  tint: (typeof TINTS)[number];
  /** Profil de volume des barres visibles, à droite du footprint. */
  visible: boolean;
  /** Une ligne du carnet est un mur à partir de ce multiple de la moyenne ; 0 : aucun. */
  wall: (typeof WALLS)[number];
  /** Cumul du carnet à partir du meilleur prix. */
  cumulative: boolean;
  /** Un clic dans le carnet y pose un ordre du compte simulé. */
  clicks: boolean;
  /** Côté gardé dans les transactions. */
  side: (typeof SIDES)[number];
  /** Signaux listés. */
  kinds: readonly SignalKind[];
  /** Bandeau du bas de la heatmap. */
  strip: (typeof STRIPS)[number];
  /** Exécutions simultanées réunies en un seul ordre. */
  grouped: boolean;
  /** Taille des bulles de volume de la heatmap ; 0 : aucune. */
  bubbles: number;
  /** Force minimale d'une absorption ; 0 : aucune. */
  absorption: number;
  /** Niveaux rechargés sur la heatmap, et leur score minimal dans la liste, en %. */
  refills: boolean;
  score: (typeof SCORES)[number];
  sound: boolean;
}
export const COLUMNS = ["bidask", "delta", "volume", "percent", "trades", "profile"] as const;
export type Column = (typeof COLUMNS)[number];
export const MOST_COLUMNS = 4;
export const IMBALANCES = ["diagonal", "horizontal", "off"] as const;
export const PROFILES = ["volume", "delta", "bidask", "trades", "tpo"] as const;
export const SCALES = ["log", "percentile", "linear"] as const;
export const GROUPS = [0, 1, 10, 100, 1000, 10_000] as const;
export const CELLS = [0, 1, 10, 50, 100, 500, 1000, 5000, 10_000] as const;
export const MINIMUMS = [0, 1000, 10_000, 100_000, 1_000_000] as const;
export const LEAST = [-1, 0, 1000, 10_000, 50_000, 250_000] as const;
export const RATIOS = [2, 3, 4, 5, 10] as const;
export const STACKS = [2, 3, 4, 5] as const;
export const AREAS = [60, 68, 70, 80] as const;
/** Le moteur ne garde un par un que les ordres d'au moins 10 000. */
export const BIGS = [10_000, 25_000, 50_000, 100_000, 250_000, 500_000, 1_000_000] as const;
export const HEAT_COLORS = ["thermal", "violet", "copper", "gray"] as const;
export const DETAILS = [1.6, 4, 8] as const;
export const SMOOTHS = [0, 1, 2] as const;
export const RESTING = [0, 10_000, 50_000, 100_000, 250_000, 500_000, 1_000_000] as const;
export const BUBBLES = [0, 0.7, 1, 1.5, 2.2] as const;
export const BUBBLE_STYLES = ["net", "pie", "ring"] as const;
export const DUSTS = [0, 1000, 10_000, 50_000, 100_000, 500_000, 1_000_000] as const;
export const SPACINGS = [10, 15, 25, 40] as const;
export const TINTS = ["sides", "delta", "volume", "none"] as const;
export const WALLS = [0, 3, 5, 10] as const;
export const SIDES = ["both", "buy", "sell"] as const;
export const STRIPS = ["off", "volume", "delta", "cvd"] as const;
export const ABSORPTIONS = [0, 3, 5, 8, 12] as const;
export const SCORES = [0, 40, 60, 75] as const;
export const LINKS = [0, 1, 2, 3] as const;

export const DEFAULTS: MarketParams = {
  symbol: "BTCUSDT",
  interval: "1m",
  link: 0,
  group: 0,
  minimum: 0,
  anchor: 1,
  levels: false,
  pocs: false,
  zone: null,
  signals: true,
  columns: ["bidask"],
  cells: 0,
  imbalance: "diagonal",
  ratio: 3,
  least: -1,
  stack: 3,
  area: 70,
  big: 100_000,
  stats: true,
  span: "day",
  profile: "volume",
  split: false,
  scale: "log",
  contrast: 1.3,
  heatColors: "thermal",
  floor: 65,
  ceiling: 99.6,
  resting: 0,
  smooth: 1,
  detail: 4,
  bubbleStyle: "net",
  dust: 0,
  spacing: 15,
  amounts: false,
  quotes: true,
  last: true,
  vwap: false,
  candles: false,
  book: true,
  depth: false,
  traded: true,
  strip: "volume",
  tint: "sides",
  visible: true,
  wall: 5,
  cumulative: true,
  clicks: false,
  side: "both",
  kinds: SIGNAL_KINDS,
  grouped: false,
  bubbles: 1,
  absorption: 5,
  refills: true,
  score: 0,
  sound: false,
};
const CHOICES: { [K in keyof MarketParams]?: readonly MarketParams[K][] } = {
  interval: INTERVALS,
  link: LINKS,
  group: GROUPS,
  minimum: MINIMUMS,
  levels: [true, false],
  pocs: [true, false],
  signals: [true, false],
  cells: CELLS,
  imbalance: IMBALANCES,
  ratio: RATIOS,
  least: LEAST,
  stack: STACKS,
  area: AREAS,
  big: BIGS,
  stats: [true, false],
  span: SPANS,
  profile: PROFILES,
  split: [true, false],
  scale: SCALES,
  heatColors: HEAT_COLORS,
  resting: RESTING,
  smooth: SMOOTHS,
  detail: DETAILS,
  bubbleStyle: BUBBLE_STYLES,
  dust: DUSTS,
  spacing: SPACINGS,
  amounts: [true, false],
  quotes: [true, false],
  last: [true, false],
  vwap: [true, false],
  candles: [true, false],
  book: [true, false],
  depth: [true, false],
  traded: [true, false],
  strip: STRIPS,
  tint: TINTS,
  visible: [true, false],
  wall: WALLS,
  cumulative: [true, false],
  clicks: [true, false],
  side: SIDES,
  bubbles: BUBBLES,
  absorption: ABSORPTIONS,
  refills: [true, false],
  score: SCORES,
  grouped: [true, false],
  sound: [true, false],
};

/** Réglages continus, avec leurs bornes. */
export const RANGES = {
  contrast: [0.3, 3],
  floor: [0, 95],
  ceiling: [90, 100],
} as const satisfies { [K in keyof MarketParams]?: readonly [number, number] };

/** Relit des réglages enregistrés : une valeur invalide reprend sa valeur d'origine. */
export function parseParams(raw: unknown): MarketParams {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const params = { ...DEFAULTS };
  for (const [key, values] of Object.entries(CHOICES)) {
    const found = (values as readonly unknown[]).find((v) => v === r[key]);
    if (found !== undefined) Object.assign(params, { [key]: found });
  }
  for (const [key, [low, high]] of Object.entries(RANGES)) {
    const value = r[key];
    if (typeof value === "number" && value >= low && value <= high)
      Object.assign(params, { [key]: value });
  }
  const { anchor, columns, zone, kinds, symbol } = r;
  if (isSymbolName(symbol)) params.symbol = symbol;
  if (Array.isArray(kinds)) params.kinds = SIGNAL_KINDS.filter((k) => kinds.includes(k));
  if (Array.isArray(zone) && zone.length === 2 && zone.every((n) => Number.isSafeInteger(n))) {
    const [from, to] = zone as [number, number];
    if (from > 0 && (to === 0 || to > from)) params.zone = [from, to];
  }
  if (Number.isSafeInteger(anchor) && (anchor as number) >= 0) params.anchor = anchor as number;
  if (Array.isArray(columns)) {
    const known = COLUMNS.filter((c) => columns.includes(c)).slice(0, MOST_COLUMNS);
    if (known.length) params.columns = known;
  }
  return params;
}

/** « ETH 5m » → symbole et période. `null` si un mot n'est ni l'un ni l'autre. */
export function parseMarketArgs(args: string): Partial<MarketParams> | null {
  const found: Partial<MarketParams> = {};
  for (const word of args.split(/\s+/).filter(Boolean)) {
    const symbol = findSymbol(word);
    const interval = INTERVALS.find((i) => i === word.toLowerCase());
    if (symbol && !found.symbol) found.symbol = symbol;
    else if (interval && !found.interval) found.interval = interval;
    else return null;
  }
  return found;
}
