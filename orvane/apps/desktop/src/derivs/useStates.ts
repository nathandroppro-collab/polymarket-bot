import { useMemo } from "react";
import { PLACES, useSources, type Contract, type Query, type Source } from "../macro/source";
import { goodOf } from "../pairs/contracts";
import { hasShare } from "../pairs/sectors";
import { coins, nameOf, type Coin, type States } from "./math";

const QUERIES: readonly Query[] = PLACES.map((venue) => ({ kind: "derivatives", venue }));
const RULES: readonly Query[] = [
  { kind: "contracts", venue: "okx" },
  { kind: "contracts", venue: "hyperliquid" },
];

export const GROUPS = {
  coins: "Cryptos|Coins",
  shares: "Actions et fonds|Shares and funds",
  goods: "Indices, matières, devises|Indices, commodities, FX",
} as const;
export type GroupId = keyof typeof GROUPS;

/** Famille de chaque chose cotée, d'après OKX et le marché où Hyperliquid la range. */
export function families(rules: readonly (readonly Contract[])[]): ReadonlyMap<string, GroupId> {
  const out = new Map<string, GroupId>();
  for (const { symbol, base, group } of rules.flat()) {
    const isCoin = group === "coin" || symbol.startsWith("hl:");
    out.set(
      nameOf(base),
      isCoin ? "coins" : goodOf(base) || group === "goods" ? "goods" : "shares",
    );
  }
  return out;
}

/** Contrats à terme de toutes les plateformes, relus toutes les trente secondes. */
export function useStates(): {
  states: States;
  list: readonly Coin[];
  sources: readonly Source[];
  familyOf: (name: string) => GroupId;
} {
  const sources = useSources(QUERIES);
  const rules = useSources(RULES);
  const [okx, hyperliquid, kraken, deribit] = sources.map((s) => s.contents.derivatives);
  const [a, b] = rules.map((s) => s.contents.contracts);
  const states = useMemo(
    () => ({
      okx: okx ?? [],
      hyperliquid: hyperliquid ?? [],
      kraken: kraken ?? [],
      deribit: deribit ?? [],
    }),
    [okx, hyperliquid, kraken, deribit],
  );
  const list = useMemo(() => coins(states), [states]);
  const known = useMemo(() => families([a ?? [], b ?? []]), [a, b]);
  // Kraken et Deribit ne disent pas ce que leurs contrats cotent.
  const familyOf = (name: string): GroupId =>
    known.get(name) ?? (goodOf(name) ? "goods" : hasShare(name) ? "shares" : "coins");
  return { states, list, sources, familyOf };
}
