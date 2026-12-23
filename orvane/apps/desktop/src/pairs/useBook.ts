import { useEffect, useState } from "react";
import { subscribe } from "../market/feed";
import { DOM_HEADER, ROW } from "../market/frame";
import { instrument } from "../market/status";

const EVERY_MS = 500;
const ROWS = 200;
/** Part du cours, de chaque côté, où la profondeur est additionnée. */
export const DEPTH = 0.005;

export interface Top {
  bid: number;
  ask: number;
  /** Montants au repos à moins de 0,5 % du cours ; `null` au-delà de ce que la bourse a montré. */
  bids: number | null;
  asks: number | null;
}
/** Meilleurs prix et profondeur d'une paire, lus deux fois par seconde. */
export function useBook(symbol: string): Top | null {
  const [top, setTop] = useState<{ symbol: string; value: Top } | null>(null);
  useEffect(() => {
    let asked = 0;
    let group = 1;
    return subscribe({
      dirty: false,
      draw: () => undefined,
      request() {
        const now = performance.now();
        if (now - asked < EVERY_MS) return null;
        asked = now;
        return { kind: "dom", symbol, rows: ROWS, group, top: null };
      },
      receive({ body, quality }) {
        const info = instrument(symbol);
        if (quality === "none" || !info || body.length < DOM_HEADER) return;
        const [first, step, bid, ask] = [body[0]!, body[1]!, body[2]!, body[3]!];
        if (!(bid > 0 && ask > 0)) return;
        // Cent lignes de chaque côté couvrent la profondeur voulue.
        const wanted = Math.max(1, Math.ceil((bid * DEPTH) / (ROWS * 0.45)));
        const ready = step === group && group === wanted;
        group = wanted;
        const sums = [0, 0];
        for (let r = 0; r < (body.length - DOM_HEADER) / ROW; r++) {
          const price = first - r * step;
          [bid * (1 - DEPTH), ask * (1 + DEPTH)].forEach((edge, side) => {
            const inside = side ? price <= edge && price >= ask : price >= edge && price <= bid;
            if (inside) sums[side]! += body[DOM_HEADER + r * ROW + side]! * price;
          });
        }
        const money = info.priceStep * info.qtyStep;
        const amount = (v: number) => (ready && Number.isFinite(v) ? v * money : null);
        setTop({
          symbol,
          value: {
            bid: bid * info.priceStep,
            ask: ask * info.priceStep,
            bids: amount(sums[0]!),
            asks: amount(sums[1]!),
          },
        });
      },
    });
  }, [symbol]);
  return top?.symbol === symbol ? top.value : null;
}
