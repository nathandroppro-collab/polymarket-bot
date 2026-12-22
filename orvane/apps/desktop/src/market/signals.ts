import type { Absorption } from "./bubbles";
import { divergence, extreme, zones, type Bar } from "./footprint";
import type { Order } from "./orders";

export const SIGNAL_KINDS = [
  "order",
  "absorption",
  "stack",
  "divergence",
  "spent",
  "fragile",
] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];

/** Un fait relevé dans les échanges ; ce n'est pas un conseil. */
export interface Signal {
  ms: number;
  kind: SignalKind;
  /** Côté mis en avant : l'acheteur ou le vendeur qui agit, tient ou reprend la main. */
  buy: boolean;
  /** Prix bas et haut, en ticks. */
  low: number;
  high: number;
  qty: number;
  /** Force d'une absorption, ou nombre de cellules d'une suite. */
  strength: number | null;
  /** Suite de déséquilibres où le prix n'est pas revenu. */
  open: boolean;
}

/**
 * Signaux du plus récent au plus ancien. La barre en cours n'en donne aucun, sauf les gros
 * ordres et les absorptions, qui ne dépendent pas des barres.
 */
export function signals(
  bars: readonly Bar[],
  orders: readonly Order[],
  absorptions: readonly Absorption[],
  kinds: readonly SignalKind[],
): Signal[] {
  const out: Signal[] = [];
  const wants = (kind: SignalKind) => kinds.includes(kind);
  const since = bars[0]?.start ?? Infinity;
  if (wants("order"))
    for (const o of orders)
      if (o.ms >= since)
        out.push({
          ...{ ms: o.ms, kind: "order", buy: o.buy, qty: o.qty, strength: null, open: false },
          ...{ low: Math.min(o.from, o.to), high: Math.max(o.from, o.to) },
        });
  if (wants("absorption"))
    for (const a of absorptions)
      if (a.ms >= since)
        out.push({
          // Des achats absorbés : ce sont les vendeurs qui ont tenu.
          ...{ ms: a.ms, kind: "absorption", buy: !a.bought, qty: a.qty },
          ...{ low: a.price, high: a.price, strength: a.strength, open: false },
        });
  const done = bars.slice(0, -1);
  /** Un signal de barre est connu à la dernière transaction de la barre. */
  const at = (b: Bar) => b.lastMs;
  if (wants("stack"))
    for (const z of zones(bars)) {
      const b = bars[z.from]!;
      const { low, high, buy } = z;
      const strength = Math.round((high - low) / b.group);
      out.push({
        ...{ ms: at(b), kind: "stack", buy, low, high, strength },
        ...{ qty: between(b, low, high, buy), open: z.to === null },
      });
    }
  done.forEach((b, i) => {
    const turn = wants("divergence") ? divergence(done[i - 1], b) : 0;
    if (turn) {
      const price = turn < 0 ? b.high : b.low;
      out.push({
        ...{ ms: at(b), kind: "divergence", buy: turn > 0, low: price, high: price },
        ...{ qty: b.buy - b.sell, strength: null, open: false },
      });
    }
    for (const top of [true, false]) {
      const kind = extreme(b, top);
      if (!kind || !wants(kind)) continue;
      const price = top ? b.high : b.low;
      const base = b.base + Math.floor((price - b.base) / b.group) * b.group;
      out.push({
        // Les acheteurs s'épuisent en haut : la main passe aux vendeurs. Un haut fragile,
        // au contraire, laisse des achats à finir.
        ...{ ms: at(b), kind, buy: kind === "spent" ? !top : top, low: price, high: price },
        ...{ qty: between(b, base, base + b.group, null), strength: null, open: false },
      });
    }
  });
  return out.sort((a, b) => b.ms - a.ms);
}

/** Écart entre le dernier prix et un signal, en part du prix ; 0 si le prix y est. */
export function distance(s: Pick<Signal, "low" | "high">, last: number): number {
  if (last > s.high) return s.high / last - 1;
  return last < s.low ? s.low / last - 1 : 0;
}

/** Volume échangé entre deux prix d'une barre, d'un côté ou des deux (`null`). */
function between(b: Bar, low: number, high: number, buy: boolean | null): number {
  let sum = 0;
  for (let i = 0; i < b.cells.length / 4; i++) {
    const price = b.base + i * b.group;
    if (price < low || price >= high) continue;
    if (buy !== false) sum += b.cells[i * 4]!;
    if (buy !== true) sum += b.cells[i * 4 + 1]!;
  }
  return sum;
}
