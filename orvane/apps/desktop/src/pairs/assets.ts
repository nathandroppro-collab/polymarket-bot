import type { Coin, Contents, Pair } from "../macro/source";
import type { Text } from "../screens/model";
import type { Quote } from "./quote";
import { coinSector, isShareSector, shareOf, type SectorId } from "./sectors";
import type { Base } from "./stats";

/** Une paire de Binance, avec ce que l'on sait de ce qu'elle cote. */
export interface Asset {
  symbol: string;
  /** Code court : BTC, NVDA. */
  code: string;
  quote: string;
  name: Text;
  sector: SectorId;
  /** Jeton d'une action ou d'un fonds. */
  share: boolean;
  pair: Pair;
  /** Décimales du cours. */
  digits: number;
  coin: Coin | null;
}
export interface Row {
  asset: Asset;
  quote: Quote;
  base: Base | null;
}

/** Unités groupées par Binance : 1000SATS vaut mille SATS. */
export function unit(base: string): readonly [string, number] {
  const m = /^(1000|1M)(?=[A-Z])/.exec(base);
  return m ? [base.slice(m[0].length), m[0] === "1M" ? 1e6 : 1000] : [base, 1];
}
/** Codes que CoinGecko écrit autrement. */
const ALIASES: Record<string, string> = { BTTC: "BTT", RONIN: "RON", BEAMX: "BEAM", MANTRA: "OM" };
/** 0,00001 → 5 décimales. */
export const digitsOf = (tick: number) => Math.max(0, Math.round(-Math.log10(tick)));

/**
 * Cryptomonnaie que cote une paire. Des centaines de codes sont partagés : le cours doit
 * aussi concorder, à un cinquième près.
 */
export function coinOf(
  base: string,
  price: number | undefined,
  bySymbol: ReadonlyMap<string, readonly Coin[]>,
): Coin | null {
  const [code, count] = unit(base);
  const found = bySymbol.get(ALIASES[code] ?? code) ?? [];
  return (
    found.find(
      (c) => c.price && price && Math.abs(Math.log(price / (c.price * count))) < Math.log(1.2),
    ) ?? null
  );
}

export function describe(
  pairs: readonly Pair[],
  coins: Contents["coins"] | undefined,
  prices: ReadonlyMap<string, Quote>,
): Asset[] {
  const bySymbol = new Map<string, Coin[]>();
  for (const c of coins?.list ?? []) {
    const same = bySymbol.get(c.symbol);
    if (same) same.push(c);
    else bySymbol.set(c.symbol, [c]);
  }
  return pairs.map((pair): Asset => {
    const { symbol, base, quote } = pair;
    const common = { symbol, quote, pair, digits: digitsOf(pair.tick) };
    if (pair.share) {
      const code = base.slice(0, -1);
      const [name, sector] = shareOf(code);
      return { ...common, code, name, sector, share: true, coin: null };
    }
    const dollars = quote === "USDT" ? prices.get(symbol) : prices.get(`${base}USDT`);
    const coin = coinOf(base, dollars?.last, bySymbol);
    const sector = coinSector(base);
    return { ...common, code: base, name: coin?.name ?? base, sector, share: false, coin };
  });
}

/** Paires sans intérêt dans un classement : un dollar contre un dollar, un bitcoin en double. */
export const isCash = (a: Asset) => a.sector === "stable" || a.sector === "wrapped";

/** Classe large d'une paire, pour les filtres. */
export const CLASSES = {
  all: "Tout|All",
  coins: "Cryptos|Coins",
  shares: "Actions|Shares",
  funds: "Fonds|Funds",
  gold: "Or|Gold",
} satisfies Record<string, Text>;
export type ClassId = keyof typeof CLASSES;
const FUNDS: readonly SectorId[] = ["index", "theme", "leverage"];
export function inClass(a: Asset, wanted: ClassId): boolean {
  if (isCash(a)) return false;
  switch (wanted) {
    case "all":
      return true;
    case "coins":
      return !a.share && a.sector !== "gold";
    case "gold":
      return a.sector === "gold";
    case "funds":
      return FUNDS.includes(a.sector);
    case "shares":
      return isShareSector(a.sector) && !FUNDS.includes(a.sector);
  }
}
