import type { Text } from "../screens/model";

/** Compte simulé du moteur : voir `crates/execution`. Aucun ordre ne part vers une bourse. */
export type Side = "buy" | "sell";
export type Kind = "market" | "limit" | "stop" | "stopLimit" | "trailing";
export type Origin =
  "ticket" | "chart" | "dom" | "exit" | "panic" | "liquidation" | { algo: number };

export interface Fee {
  maker: number;
  taker: number;
}
export interface Settings {
  capital: number;
  latencyMs: number;
  /** En %. */
  fees: { binance: Fee; okx: Fee; hyperliquid: Fee; markets: Fee };
  /** Intérêt d'une vente à découvert au comptant, en % par an. */
  borrow: number;
  limits: {
    dailyLoss: number;
    closes: boolean;
    order: number;
    /** En multiples du capital. */
    exposure: number;
    perSecond: number;
  };
}
export interface Held {
  symbol: string;
  /** Positive : acheteur. */
  qty: number;
  entry: number;
  /** Prix auquel elle se fermerait tout de suite. */
  mark: number;
  gain: number;
  amount: number;
  openedMs: number;
  stop: number | null;
  /** Premier stop posé, qui donne le risque du trade. */
  firstStop: number | null;
  worst: number;
  best: number;
  fees: number;
  carry: number;
  priceDigits: number;
  qtyDigits: number;
  isCut: boolean;
}
export interface Working {
  id: number;
  symbol: string;
  side: Side;
  kind: Kind;
  origin: Origin;
  role: "plain" | "target" | "protection";
  stage: "sent" | "working" | "changing";
  qty: number;
  filled: number;
  limit: number | null;
  stop: number | null;
  trail: number | null;
  breakEven: number | null;
  reduceOnly: boolean;
  triggered: boolean;
  group: number | null;
  /** Quantité devant lui au même prix. */
  ahead: number | null;
  sentMs: number;
  /** Stop, puis objectifs, posés à l'exécution. */
  exits: number[];
  priceDigits: number;
  qtyDigits: number;
}
export type Style = "twap" | "vwap" | "share" | "iceberg";
export interface Run {
  id: number;
  symbol: string;
  side: Side;
  style: Style;
  phase: "running" | "paused" | "done" | "stopped";
  reason: string | null;
  qty: number;
  filled: number;
  average: number | null;
  /** Prix moyen du marché depuis le départ, et milieu du carnet au départ. */
  vwap: number | null;
  arrival: number | null;
  fees: number;
  passive: boolean;
  share: number;
  shown: number;
  limit: number | null;
  startMs: number;
  endMs: number | null;
  /** Heure et part cumulée, prévues puis réalisées. */
  plan: (readonly [number, number])[];
  track: (readonly [number, number])[];
  qtyDigits: number;
  priceDigits: number;
}
interface Ranked {
  rank: number;
}
export interface Execution extends Ranked {
  order: number;
  symbol: string;
  side: Side;
  ms: number;
  price: number;
  qty: number;
  fee: number;
  maker: boolean;
  /** Reconstituée d'après des barres, après une coupure. */
  estimated: boolean;
}
export interface Finished extends Ranked {
  id: number;
  symbol: string;
  side: Side;
  kind: Kind;
  origin: Origin;
  end: "filled" | "cancelled" | "replaced" | "noPosition" | "depth" | "wouldTake";
  sentMs: number;
  arrivedMs: number;
  doneMs: number;
  qty: number;
  filled: number;
  /** Part exécutée au repos, de 0 à 1. */
  passive: number;
  limit: number | null;
  stop: number | null;
  /** Milieu du carnet à la décision, puis à l'arrivée ; meilleur prix d'en face à l'arrivée. */
  decided: number | null;
  arrived: number | null;
  touch: number | null;
  average: number | null;
  fees: number;
}
export interface Round extends Ranked {
  symbol: string;
  long: boolean;
  openedMs: number;
  closedMs: number;
  qty: number;
  entry: number;
  exit: number;
  stop: number | null;
  fees: number;
  carry: number;
  result: number;
  worst: number;
  best: number;
  estimated: boolean;
}
export interface Entry extends Ranked {
  ms: number;
  code: string;
  order?: number;
  symbol?: string;
  price?: number;
  qty?: number;
  amount?: number;
  detail?: string;
}
export interface RawAccount {
  rank: number;
  settings: Settings;
  /** Sans le gain latent. */
  cash: number;
  equity: number;
  open: number;
  /** Résultat depuis minuit UTC. */
  day: number;
  exposure: number;
  lock: { code: string; untilMs: number | null } | null;
  positions: Held[];
  orders: Working[];
  algos: Run[];
  executions: Execution[];
  finished: Finished[];
  rounds: Round[];
  entries: Entry[];
}

export interface Exits {
  stop: number | null;
  trail: number | null;
  breakEven: number | null;
  targets: { price: number; share: number }[];
}
export interface NewOrder {
  /** Un même envoi répété ne compte qu'une fois. */
  key: string;
  symbol: string;
  side: Side;
  kind: Kind;
  qty: number;
  limit?: number | null;
  stop?: number | null;
  trail?: number | null;
  postOnly?: boolean;
  reduceOnly?: boolean;
  exits?: Exits | null;
  origin?: Origin;
}
export interface NewAlgo {
  key: string;
  symbol: string;
  side: Side;
  style: Style;
  qty: number;
  minutes: number;
  slices: number;
  passive: boolean;
  limit: number | null;
  shown: number | null;
  share: number | null;
  reduceOnly: boolean;
}
export type Action =
  | { kind: "submit"; orders: NewOrder[]; linked?: boolean }
  | { kind: "change"; id: number; limit?: number; stop?: number; qty?: number }
  | { kind: "cancel"; id: number }
  | { kind: "cancelAll"; symbol?: string }
  | { kind: "close"; key: string; symbol: string; share: number }
  | { kind: "reverse"; key: string; symbol: string }
  | { kind: "breakEven"; symbol: string }
  | { kind: "panic" | "unlock" | "reset" }
  | { kind: "pause"; minutes: number }
  | { kind: "configure"; settings: Settings }
  | { kind: "startAlgo"; algo: NewAlgo }
  | { kind: "pauseAlgo" | "resumeAlgo" | "stopAlgo"; id: number };

/** Clé d'un envoi : la même si la réponse se perd et que l'interface renvoie. */
export const newKey = () => crypto.randomUUID();

export const SIDES: Record<Side, Text> = { buy: "Achat|Buy", sell: "Vente|Sell" };
export const KINDS: Record<Kind, Text> = {
  market: "Marché|Market",
  limit: "Limite|Limit",
  stop: "Stop",
  stopLimit: "Stop-limite|Stop-limit",
  trailing: "Suiveur|Trailing",
};
export const ENDS: Record<Finished["end"], Text> = {
  filled: "Exécuté|Filled",
  cancelled: "Annulé|Cancelled",
  replaced: "Annulé par l'autre|Cancelled by the other",
  noPosition: "Plus de position|No position left",
  depth: "Carnet trop court|Book too thin",
  wouldTake: "Refusé, non passif|Refused, not passive",
};
export function originText(o: Origin): Text {
  if (typeof o !== "string") return `Algo ${o.algo}`;
  return {
    ticket: "Ticket",
    chart: "Graphique|Chart",
    dom: "Carnet|Book",
    exit: "Sortie|Exit",
    panic: "Arrêt d'urgence|Emergency stop",
    liquidation: "Liquidation",
  }[o];
}
export const LOCKS: Record<string, Text> = {
  panic: "Arrêt d'urgence|Emergency stop",
  dailyLoss: "Perte du jour atteinte|Daily loss reached",
  liquidation: "Compte liquidé|Account liquidated",
  pause: "En pause|Paused",
};

/** Frais d'un marché, en %. */
export const feeOf = (s: Settings, symbol: string): Fee =>
  symbol.endsWith("-SWAP")
    ? s.fees.okx
    : symbol.startsWith("hl:")
      ? s.fees.hyperliquid
      : symbol.includes(":")
        ? s.fees.markets
        : s.fees.binance;

/** Comment la taille d'un ordre est choisie. */
export interface Sizing {
  mode: "qty" | "amount" | "risk";
  qty: number;
  /** En dollars. */
  amount: number;
  /** En % du capital, perdu si le stop est touché. */
  risk: number;
}
/** Arrondie au pas vers le bas : jamais plus que voulu. `null` : il manque un prix ou un stop. */
export function sizeOf(
  s: Sizing,
  at: { price: number | null; stop: number | null; equity: number; step: number; fee: Fee },
): number | null {
  const { price, stop, fee } = at;
  const down = (v: number) => Number((Math.floor(v / at.step + 1e-6) * at.step).toPrecision(12));
  if (s.mode === "qty") return s.qty > 0 ? down(s.qty) : null;
  if (!price || price <= 0) return null;
  if (s.mode === "amount") return down(s.amount / price);
  if (!stop || stop === price) return null;
  // Une perte au stop paie aussi les frais d'entrée et de sortie.
  const each = Math.abs(price - stop) + ((price + stop) * fee.taker) / 100;
  return down((at.equity * s.risk) / 100 / each);
}

/** Ce que coûte un ordre fini, en points de base du cours de décision. */
export interface Cost {
  /** Cours perdu pendant l'envoi. */
  delay: number;
  /** Du milieu au meilleur prix d'en face, puis au-delà. */
  spread: number;
  depth: number;
  /** Ordre au repos : ce que l'attente a coûté ou rapporté. */
  waiting: number;
  fees: number;
  total: number;
}
export function costOf(o: Finished): Cost | null {
  const { decided, arrived, touch, average } = o;
  if (!decided || !average || !o.filled) return null;
  const way = o.side === "buy" ? 1 : -1;
  const part = (to: number, from: number) => (way * (to - from) * 10_000) / decided;
  const start = arrived ?? decided;
  const waits = o.passive > 0.5 || o.kind !== "market";
  const at = touch ?? start;
  const cost = {
    delay: part(start, decided),
    spread: waits ? 0 : part(at, start),
    depth: waits ? 0 : part(average, at),
    waiting: waits ? part(average, start) : 0,
    fees: (o.fees / (average * o.filled)) * 10_000,
  };
  return { ...cost, total: Object.values(cost).reduce((n, v) => n + v, 0) };
}

/** Ce que coûterait un ordre immédiat, contre le milieu du carnet, en points de base. */
export interface Costs {
  symbol: string;
  bid: number;
  ask: number;
  /** Par montant ; `null` : la partie connue du carnet ne suffit pas. */
  buy: (number | null)[];
  sell: (number | null)[];
}

/** Risque du trade en dollars, d'après son premier stop, et résultat en multiples de ce risque. */
export function multipleOf(r: Pick<Round, "entry" | "stop" | "qty" | "result">): number | null {
  const risk = r.stop === null ? 0 : Math.abs(r.entry - r.stop) * r.qty;
  return risk > 0 ? r.result / risk : null;
}
