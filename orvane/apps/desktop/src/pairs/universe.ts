import { useMemo } from "react";
import { useSources, type Contents, type Pair, type Source } from "../macro/source";
import { describe, type Asset, type Row } from "./assets";
import type { Quote } from "./quote";
import { useQuotes, type Board } from "./quotes";
import { prepare, type Base, type Track } from "./stats";

const QUERIES = [{ kind: "pairs" }, { kind: "tracks" }, { kind: "coins" }] as const;
export interface Universe {
  /** Toutes les paires en cotation. */
  assets: readonly Asset[];
  bySymbol: ReadonlyMap<string, Asset>;
  bases: ReadonlyMap<string, Base>;
  board: Board;
  sources: readonly Source[];
  /** Capitalisation totale et parts, si CoinGecko a répondu. */
  coins: Contents["coins"] | null;
  /** Une ligne par paire cotée en dollars qui a un cours. */
  rows: readonly Row[];
}

/** Dernier calcul, partagé par tous les panneaux : il ne reprend que si sa clé change. */
class Shared<R> {
  private key: readonly unknown[] | null = null;
  private value: R | undefined;
  get(key: readonly unknown[], compute: () => R): R {
    if (!this.key?.every((v, i) => v === key[i])) {
      this.value = compute();
      this.key = key;
    }
    return this.value as R;
  }
}
const NONE: readonly never[] = [];
const bases = new Shared<ReadonlyMap<string, Base>>();
const known = new Shared<Pick<Universe, "assets" | "bySymbol">>();
const basesOf = (tracks: readonly Track[]) =>
  bases.get([tracks], () => new Map(tracks.map((t) => [t.key, prepare(t)])));
/** Les cours ne servent qu'à reconnaître les cryptomonnaies : le premier relevé suffit. */
const assetsOf = (
  pairs: readonly Pair[],
  coins: Contents["coins"] | undefined,
  quotes: ReadonlyMap<string, Quote>,
) =>
  known.get([pairs, coins, quotes.size > 0], () => {
    const assets = describe(pairs, coins, quotes);
    return { assets, bySymbol: new Map(assets.map((a) => [a.symbol, a])) };
  });

export function useUniverse(): Universe {
  const sources = useSources(QUERIES);
  const board = useQuotes();
  const contents = sources.reduce<Partial<Contents>>((all, s) => ({ ...all, ...s.contents }), {});
  const bases = basesOf(contents.tracks ?? NONE);
  const { assets, bySymbol } = assetsOf(contents.pairs ?? NONE, contents.coins, board.quotes);
  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const asset of assets) {
      const quote = asset.quote === "USDT" && board.quotes.get(asset.symbol);
      if (quote) out.push({ asset, quote, base: bases.get(asset.symbol) ?? null });
    }
    return out;
  }, [assets, bases, board.quotes]);
  return { assets, bySymbol, bases, board, sources, coins: contents.coins ?? null, rows };
}
