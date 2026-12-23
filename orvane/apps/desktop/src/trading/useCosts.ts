import { useEffect, useState } from "react";
import { backend } from "../backend";
import type { Costs } from "./model";

const EVERY_MS = 1000;

/** Coût d'un ordre immédiat sur chaque marché, relu chaque seconde. */
export function useCosts(symbols: readonly string[], amounts: readonly number[]): Costs[] {
  const [costs, setCosts] = useState<{ key: string; list: Costs[] }>({ key: "", list: [] });
  const key = JSON.stringify([symbols, amounts]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const [names, sizes] = JSON.parse(key) as [string[], number[]];
    const read = async () => {
      const list = await backend.costs(names, sizes).catch(() => null);
      if (stopped) return;
      if (list) setCosts({ key, list });
      timer = setTimeout(() => void read(), EVERY_MS);
    };
    void read();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [key]);
  return costs.key === key ? costs.list : [];
}
