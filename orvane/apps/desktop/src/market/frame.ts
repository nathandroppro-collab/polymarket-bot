/**
 * Lecture des images d'état du moteur. Le format est décrit et écrit par
 * `crates/engine/src/frame.rs`.
 */
export type ViewRequest =
  | GraphRequest
  | FlowRequest
  | ProfileRequest
  | { kind: "marks"; symbol: string; interval: string; area: number }
  | { kind: "dots"; symbol: string; to: number; dots: DotsRequest }
  | { kind: "hidden"; symbol: string; after: number }
  | HeatRequest
  | { kind: "tape"; symbol: string; after: number }
  | { kind: "dom"; symbol: string; rows: number; group: number; top: number | null };

export interface GraphRequest {
  kind: "graph" | "cvd";
  symbol: string;
  interval: string;
  epoch: number;
  from: number;
  /** 0 aucune, 1 jour, 2 semaine, 3 mois ; au-delà, une heure fixe. */
  anchor: number;
}
export interface ProfileRequest {
  kind: "profile";
  symbol: string;
  span: Span;
  rows: number;
  area: number;
  /** Période libre à la place de `span` ; fin nulle : jusqu'à maintenant. */
  range?: readonly [number, number];
}
export interface FlowRequest {
  kind: "flow";
  symbol: string;
  interval: string;
  from: number;
  to: number;
  revision: number;
  group: number;
  ratio: number;
  minimum: number;
  stack: number;
  area: number;
  orders: OrdersRequest;
}
export interface HeatRequest {
  kind: "heat";
  symbol: string;
  step: number;
  group: number;
  low: number;
  rows: number;
  from: number;
  to: number;
  dots: DotsRequest;
}
/** Bulles voulues : pas en secondes (0 : aucune), groupe en ticks, force minimale d'une absorption. */
export interface DotsRequest {
  step: number;
  group: number;
  from: number;
  strength: number;
}
export interface OrdersRequest {
  epoch: number;
  after: number;
  minimum: number;
}
export const SPANS = [
  "hour",
  "hours4",
  "day",
  "yesterday",
  "week",
  "days5",
  "days20",
  "month",
] as const;
export type Span = (typeof SPANS)[number];

export const QUALITIES = [
  "none",
  "live",
  "delayed",
  "endOfDay",
  "estimated",
  "interrupted",
  "replay",
] as const;
export type Quality = (typeof QUALITIES)[number];

export interface ViewData {
  quality: Quality;
  /** Heure de la dernière mise à jour ; 0 si rien n'a été reçu. */
  updatedMs: number;
  body: Float64Array;
}
export interface Frame {
  /** Heure du replay ; 0 s'il n'y en a pas. */
  replayMs: number;
  /** Il change à chaque saut du replay : ce que l'on savait de lui est à oublier. */
  rank: number;
  /** Réception du plus ancien événement que cette image montre pour la première fois ; 0 si aucun. */
  oldestMs: number;
  views: ViewData[];
}

export function parseFrame(numbers: Float64Array): Frame {
  const views: ViewData[] = [];
  let at = 3;
  while (at < numbers.length) {
    const length = numbers[at]!;
    if (!(length >= 3) || at + length > numbers.length) throw new Error("FRAME_FORMAT");
    views.push({
      quality: QUALITIES[numbers[at + 1]!] ?? "none",
      updatedMs: numbers[at + 2]!,
      body: numbers.subarray(at + 3, at + length),
    });
    at += length;
  }
  const [replayMs = 0, oldestMs = 0, rank = 0] = numbers;
  return { replayMs, oldestMs, rank, views };
}

/** Champs d'une barre : début, ouverture, haut, bas, clôture, achats, ventes, transactions, VWAP, écart type. */
export const BAR = 10;
/** Champs d'une barre de CVD : début, o, h, l, c, delta, CVD, delta le plus bas et le plus haut, delta par taille × 4. */
export const CVD = 13;

/** Barres connues de l'interface, complétées image après image. */
export class Bars {
  epoch = -1;
  data = new Float64Array(0);
  /** Un VWAP est calculé au cours moyen des barres, faute du montant échangé. */
  estimated = false;

  constructor(private readonly stride = BAR) {}

  get length(): number {
    return this.data.length / this.stride;
  }
  get lastStart(): number {
    return this.length ? this.data[this.data.length - this.stride]! : 0;
  }
  at(index: number, field: number): number {
    return this.data[index * this.stride + field]!;
  }
  /** Renvoie le nombre de barres plus récentes que la dernière déjà connue. */
  receive(body: Float64Array): number {
    if (body.length < 2) return 0;
    const before = this.length;
    const last = this.lastStart;
    const incoming = body.subarray(2);
    this.epoch = body[0]!;
    const flags = body[1]!;
    this.estimated = flags >= 2;
    let keep = 0;
    if (flags % 2 === 0) {
      keep = before;
      while (keep > 0 && this.at(keep - 1, 0) >= (incoming[0] ?? Infinity)) keep -= 1;
    }
    const kept = keep * this.stride;
    if (kept + incoming.length === this.data.length) {
      this.data.set(incoming, kept);
    } else {
      const next = new Float64Array(kept + incoming.length);
      next.set(this.data.subarray(0, kept));
      next.set(incoming, kept);
      this.data = next;
    }
    let added = 0;
    while (added < this.length && this.at(this.length - 1 - added, 0) > last) added += 1;
    return added;
  }
}

/** Champs d'une transaction : numéro, heure, prix, quantité, achat. */
export const TRADE = 5;
/** Champs d'une ligne du carnet : achat, vente, achats échangés, ventes échangées, ajouts, retraits. */
export const ROW = 6;
export const DOM_HEADER = 7;
