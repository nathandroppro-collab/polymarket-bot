import type { Coin, Contents, Contract, Pair } from "../macro/source";
import type { Text } from "../screens/model";
import { describeContract } from "./contracts";
import type { Quote } from "./quote";
import { coinSector, isShareSector, shareOf, type SectorId } from "./sectors";
import type { Base } from "./stats";
import type { Venue } from "./venue";

/** Une paire de Binance ou un contrat perpétuel, avec ce que l'on sait de ce qu'il cote. */
export interface Asset {
  symbol: string;
  venue: Venue;
  /** Code court : BTC, NVDA, XAU, S&P 500. */
  code: string;
  quote: string;
  name: Text;
  sector: SectorId;
  /** Suit une action ou un fonds. */
  share: boolean;
  /** Règles de la plateforme. */
  pair: Pair;
  /** Contrat perpétuel : effet de levier au plus. */
  lever: number | null;
  /** Décimales du cours. */
  digits: number;
  coin: Coin | null;
}
export interface Row {
  asset: Asset;
  quote: Quote;
  base: Base | null;
}

/** Unités groupées par les plateformes : 1000SATS et kPEPE valent mille SATS et mille PEPE. */
export function unit(base: string): readonly [string, number] {
  const m = /^(1000|1M|k)(?=[A-Z])/.exec(base);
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

function byTicker(coins: Contents["coins"] | undefined): ReadonlyMap<string, readonly Coin[]> {
  const bySymbol = new Map<string, Coin[]>();
  for (const c of coins?.list ?? []) {
    const same = bySymbol.get(c.symbol);
    if (same) same.push(c);
    else bySymbol.set(c.symbol, [c]);
  }
  return bySymbol;
}
export function describe(
  pairs: readonly Pair[],
  coins: Contents["coins"] | undefined,
  prices: ReadonlyMap<string, Quote>,
): Asset[] {
  const bySymbol = byTicker(coins);
  return pairs.map((pair): Asset => {
    const { symbol, base, quote } = pair;
    const common = {
      symbol,
      venue: "binance" as const,
      quote,
      pair,
      lever: null,
      digits: digitsOf(pair.tick),
    };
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

export function describeContracts(
  venue: Venue,
  contracts: readonly Contract[],
  coins: Contents["coins"] | undefined,
  prices: ReadonlyMap<string, Quote>,
): Asset[] {
  const bySymbol = byTicker(coins);
  return contracts.map(({ symbol, base, quote, group, tick, step, lever }): Asset => {
    const { code, name, sector } = describeContract(symbol, group);
    const share = sector !== null && isShareSector(sector);
    const pair = { symbol, base, quote, tick, step, least: null, share, margin: true };
    const common = { symbol, venue, quote, pair, lever, share, digits: digitsOf(tick), code };
    if (sector) return { ...common, name, sector, coin: null };
    const coin = coinOf(base, prices.get(symbol)?.last, bySymbol);
    return { ...common, name: coin?.name ?? base, sector: coinSector(unit(base)[0]), coin };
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
  goods: "Matières|Commodities",
  world: "Indices",
  forex: "Devises|Currencies",
} satisfies Record<string, Text>;
export type ClassId = keyof typeof CLASSES;
const FUNDS: readonly SectorId[] = ["index", "theme", "leverage"];
const GOODS: readonly SectorId[] = ["gold", "metal", "energy", "goods"];
export function inClass(a: Asset, wanted: ClassId): boolean {
  if (isCash(a)) return false;
  switch (wanted) {
    case "all":
      return true;
    case "coins":
      return !a.share && !GOODS.includes(a.sector) && a.sector !== "world" && a.sector !== "forex";
    case "goods":
      return GOODS.includes(a.sector);
    case "world":
    case "forex":
      return a.sector === wanted;
    case "funds":
      return FUNDS.includes(a.sector);
    case "shares":
      return isShareSector(a.sector) && !FUNDS.includes(a.sector);
  }
}
/** Classes qui ont au moins une paire ou un contrat ; « Tout » en tête. */
export const classesOf = (assets: readonly Asset[]): ClassId[] =>
  (Object.keys(CLASSES) as ClassId[]).filter(
    (k) => k === "all" || assets.some((a) => inClass(a, k)),
  );
