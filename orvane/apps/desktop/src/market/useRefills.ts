import { useEffect, useState } from "react";
import { onReplayJump, subscribe } from "./feed";
import type { Quality } from "./frame";
import { Refills } from "./refills";

const EVERY_MS = 1000;
export interface RefillsSeen {
  symbol: string;
  list: Refills["list"];
  spans: Refills["spans"];
  isReading: boolean;
  quality: Quality;
  updatedMs: number;
}
/** Niveaux rechargés d'un marché, relus chaque seconde ; `null` : pas encore reçus. */
export function useRefills(symbol: string): RefillsSeen | null {
  const [seen, setSeen] = useState<RefillsSeen | null>(null);
  useEffect(() => {
    const known = new Refills();
    let asked = -Infinity;
    const leave = [
      onReplayJump(() => {
        known.forget();
        asked = -Infinity;
      }),
      subscribe({
        dirty: false,
        draw: () => undefined,
        request() {
          const now = performance.now();
          if (now - asked < EVERY_MS) return null;
          asked = now;
          return { kind: "hidden", symbol, after: known.rank };
        },
        receive({ body, quality, updatedMs }) {
          if (quality === "none") {
            setSeen(null);
            return;
          }
          known.receive(body);
          const { list, spans, isReading } = known;
          setSeen({ symbol, list, spans, isReading, quality, updatedMs });
        },
      }),
    ];
    return () => leave.forEach((end) => end());
  }, [symbol]);
  return seen?.symbol === symbol ? seen : null;
}
