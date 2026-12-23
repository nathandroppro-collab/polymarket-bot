import { useMemo } from "react";
import {
  useSources,
  type Contents,
  type Contract,
  type Pair,
  type Query,
  type Source,
} from "../macro/source";
import { describe, describeContracts, type Asset, type Row } from "./assets";
import type { Quote } from "./quote";
import { useQuotes, type Board } from "./quotes";
import { prepare, type Base, type Track } from "./stats";
import type { Venue } from "./venue";

export interface Universe {
  /** Toutes les paires et tous les contrats en cotation. */
  assets: readonly Asset[];
  bySymbol: ReadonlyMap<string, Asset>;
  bases: ReadonlyMap<string, Base>;
  /** Cours de chaque plateforme lue. */
  boards: readonly (readonly [Venue, Board])[];
  sources: readonly Source[];
  /** Capitalisation totale et parts, si CoinGecko a répondu. */
  coins: Contents["coins"] | null;
  /** Une ligne par paire cotée en dollars, ou par contrat, qui a un cours. */
  rows: readonly Row[];
}
const QUERIES: Record<Venue, readonly Query[]> = {
  binance: [{ kind: "pairs" }, { kind: "tracks", venue: "binance" }, { kind: "coins" }],
  okx: [{ kind: "contracts", venue: "okx" }, { kind: "tracks", venue: "okx" }, { kind: "coins" }],
  hyperliquid: [
    { kind: "contracts", venue: "hyperliquid" },
    { kind: "tracks", venue: "hyperliquid" },
    { kind: "coins" },
  ],
};
const NONE: readonly never[] = [];
const ONLY_BINANCE: readonly Venue[] = ["binance"];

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
/** Ce qui est calculé une fois par plateforme. */
class Desk {
  /** Gardées pour les écrans qui n'ont pas demandé l'historique. */
  private tracks: readonly Track[] = NONE;
  private readonly bases = new Shared<ReadonlyMap<string, Base>>();
  private readonly assets = new Shared<readonly Asset[]>();
  private readonly rows = new Shared<readonly Row[]>();

  constructor(private readonly venue: Venue) {}

  read(sources: readonly Source[], quotes: ReadonlyMap<string, Quote>) {
    const contents = sources.reduce<Partial<Contents>>((all, s) => ({ ...all, ...s.contents }), {});
    if (contents.tracks) this.tracks = contents.tracks;
    const { tracks } = this;
    const bases = this.bases.get([tracks], () => new Map(tracks.map((t) => [t.key, prepare(t)])));
    const listed: readonly (Pair | Contract)[] =
      (this.venue === "binance" ? contents.pairs : contents.contracts) ?? NONE;
    const { coins } = contents;
    // Les cours ne servent qu'à reconnaître les cryptomonnaies : le premier relevé suffit.
    const assets = this.assets.get([listed, coins, quotes.size > 0], () =>
      this.venue === "binance"
        ? describe(listed as readonly Pair[], coins, quotes)
        : describeContracts(this.venue, listed as readonly Contract[], coins, quotes),
    );
    const rows = this.rows.get([assets, bases, quotes], () => {
      const out: Row[] = [];
      for (const asset of assets) {
        const quote =
          (this.venue !== "binance" || asset.quote === "USDT") && quotes.get(asset.symbol);
        if (quote) out.push({ asset, quote, base: bases.get(asset.symbol) ?? null });
      }
      return out;
    });
    return { assets, bases, rows, coins: coins ?? null };
  }
}
const desks: Record<Venue, Desk> = {
  binance: new Desk("binance"),
  okx: new Desk("okx"),
  hyperliquid: new Desk("hyperliquid"),
};

function useVenue(venue: Venue, wanted: boolean, history: boolean) {
  const queries = QUERIES[venue].filter((q) => history || q.kind !== "tracks");
  const sources = useSources(wanted ? queries : NONE);
  const board = useQuotes(wanted ? venue : null);
  return wanted ? { venue, sources, board, ...desks[venue].read(sources, board.quotes) } : null;
}

/**
 * Paires et contrats de ces plateformes, avec leurs cours en direct. `history` : demande aussi
 * leurs clôtures quotidiennes, longues à lire la première fois.
 */
export function useUniverse(venues: readonly Venue[] = ONLY_BINANCE, history = true): Universe {
  const a = useVenue("binance", venues.includes("binance"), history);
  const b = useVenue("okx", venues.includes("okx"), history);
  const c = useVenue("hyperliquid", venues.includes("hyperliquid"), history);
  const assets = useJoined(a?.assets, b?.assets, c?.assets);
  const rows = useJoined(a?.rows, b?.rows, c?.rows);
  const [x, y, z] = [a?.bases, b?.bases, c?.bases];
  const bases = useMemo((): ReadonlyMap<string, Base> => {
    const known = [x, y, z].filter((m) => m !== undefined);
    return known.length === 1 ? known[0]! : new Map(known.flatMap((m) => [...m]));
  }, [x, y, z]);
  const bySymbol = useMemo(() => new Map(assets.map((a) => [a.symbol, a])), [assets]);
  const read = [a, b, c].filter((v) => v !== null);
  return {
    assets,
    bySymbol,
    bases,
    boards: read.map((v) => [v.venue, v.board] as const),
    sources: [...new Set(read.flatMap((v) => v.sources))],
    coins: read.find((v) => v.coins)?.coins ?? null,
    rows,
  };
}
function useJoined<T>(a?: readonly T[], b?: readonly T[], c?: readonly T[]): readonly T[] {
  return useMemo(() => {
    const known = [a, b, c].filter((l) => l !== undefined);
    return known.length === 1 ? known[0]! : known.flat();
  }, [a, b, c]);
}
