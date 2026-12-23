import type { Pair } from "../macro/source";
import { shareOf } from "./sectors";

/**
 * Noms des paires de Binance, pour les titres, la barre de commande et les réglages. Sans
 * réponse de la bourse, seules les deux paires enregistrées sont reconnues.
 */
export const MAIN = ["BTCUSDT", "ETHUSDT"] as const;

const bySymbol = new Map<string, Pair>();
const byCode = new Map<string, string>();
const watchers = new Set<() => void>();
for (const symbol of MAIN) byCode.set(symbol.slice(0, -4), symbol);

/** Code d'une paire sans sa monnaie : BTC, NVDA, ETHBTC reste entier. */
const codeOf = (p: Pair) =>
  p.quote !== "USDT" ? p.symbol : p.share ? p.base.slice(0, -1) : p.base;

export function learn(pairs: readonly Pair[]): void {
  for (const p of pairs) {
    bySymbol.set(p.symbol, p);
    // Une cryptomonnaie garde son nom si une action porte le même.
    if (!p.share || !byCode.has(codeOf(p))) byCode.set(codeOf(p), p.symbol);
  }
  for (const tell of watchers) tell();
}
/** Prévenu quand les noms arrivent : les titres sont alors à réécrire. */
export function onLearned(tell: () => void): () => void {
  watchers.add(tell);
  return () => void watchers.delete(tell);
}

export const pairOf = (symbol: string): Pair | undefined => bySymbol.get(symbol);
/** « BTC », « btcusdt » ou « NVDA » → symbole de Binance. */
export function findSymbol(text: string): string | null {
  const wanted = text.toUpperCase();
  if (bySymbol.has(wanted) || MAIN.some((s) => s === wanted)) return wanted;
  return byCode.get(wanted) ?? null;
}
/** Ce qui peut être un symbole, même si la bourse n'a pas encore répondu. */
export const isSymbolName = (v: unknown): v is string =>
  typeof v === "string" && /^[\p{L}\p{N}]{5,24}$/u.test(v);
/** Nom court d'un symbole, pour les titres. */
export function shortOf(symbol: string): string {
  const pair = bySymbol.get(symbol);
  if (pair) return codeOf(pair);
  return symbol.endsWith("USDT") ? symbol.slice(0, -4) : symbol;
}
export const isShare = (symbol: string) => bySymbol.get(symbol)?.share ?? false;
/** « BTC/USDT », et pour un jeton d'action « NVDA/USDT ». */
export function slashed(symbol: string): string {
  const pair = bySymbol.get(symbol);
  if (pair) return `${pair.share ? pair.base.slice(0, -1) : pair.base}/${pair.quote}`;
  return symbol.endsWith("USDT") ? `${symbol.slice(0, -4)}/USDT` : symbol;
}
export const nameOf = (symbol: string): string | null => {
  const pair = bySymbol.get(symbol);
  return pair?.share ? shareOf(pair.base.slice(0, -1))[0] : null;
};
