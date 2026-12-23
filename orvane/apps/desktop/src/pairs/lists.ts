import { isSymbolName } from "./registry";

/** Listes de surveillance de l'utilisateur, enregistrées dans la base. */
export interface WatchList {
  name: string;
  symbols: string[];
}
export interface Watch {
  lists: WatchList[];
  current: number;
}
export const MOST_LISTS = 12;
export const MOST_SYMBOLS = 100;
/** Première liste : cryptomonnaies, or et fonds indiciels. */
const FIRST =
  "BTC ETH SOL BNB XRP DOGE ADA LINK AVAX SUI PAXG XAUT SPYB QQQB IWMB NVDAB TSLAB AAPLB MSFTB GOOGLB AMZNB METAB";
const start = (): Watch => ({
  lists: [{ name: "Principale", symbols: FIRST.split(" ").map((c) => `${c}USDT`) }],
  current: 0,
});

/** Un document abîmé garde ce qui est lisible ; vide, il reprend la première liste. */
export function parseWatch(raw: unknown): Watch {
  const given = (raw ?? {}) as { lists?: unknown; current?: unknown };
  if (!Array.isArray(given.lists)) return start();
  const lists = given.lists.slice(0, MOST_LISTS).flatMap((l: unknown): WatchList[] => {
    const { name, symbols } = (l ?? {}) as { name?: unknown; symbols?: unknown };
    if (typeof name !== "string" || !name.trim() || !Array.isArray(symbols)) return [];
    const kept = [...new Set(symbols.filter(isSymbolName))].slice(0, MOST_SYMBOLS);
    return [{ name: name.trim().slice(0, 40), symbols: kept }];
  });
  if (!lists.length) return start();
  const current = Number.isSafeInteger(given.current) ? (given.current as number) : 0;
  return { lists, current: Math.min(Math.max(0, current), lists.length - 1) };
}
