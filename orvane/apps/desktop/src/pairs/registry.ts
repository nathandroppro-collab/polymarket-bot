import type { Contract, Pair } from "../macro/source";
import type { Text } from "../screens/model";
import { baseOf, describeContract, goodOf } from "./contracts";
import { shareOf } from "./sectors";
import { HIDDEN, isReplay, trueOf, venueOf } from "./venue";

/**
 * Noms des paires de Binance et des contrats perpétuels, pour les titres, la barre de commande
 * et les réglages. Sans réponse des bourses, seuls sont reconnus les deux paires enregistrées
 * et les contrats d'indices, de matières premières et de devises.
 */
export const MAIN = ["BTCUSDT", "ETHUSDT"] as const;

const bySymbol = new Map<string, Pair>();
const byCode = new Map<string, string>();
/** Contrats par nom court : les paires de Binance passent avant, quel que soit l'ordre d'arrivée. */
const byContract = new Map<string, string>();
const contracts = new Map<string, Contract>();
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
export function learnContracts(list: readonly Contract[]): void {
  for (const c of list) {
    contracts.set(c.symbol, c);
    const code = c.base.toUpperCase();
    const known = byContract.get(code);
    // Le carnet d'OKX est plus profond que celui d'Hyperliquid.
    if (!known || (venueOf(known) === "hyperliquid" && venueOf(c.symbol) === "okx"))
      byContract.set(code, c.symbol);
  }
  for (const tell of watchers) tell();
}
/** Prévenu quand les noms arrivent : les titres sont alors à réécrire. */
export function onLearned(tell: () => void): () => void {
  watchers.add(tell);
  return () => void watchers.delete(tell);
}

export const pairOf = (symbol: string): Pair | undefined => bySymbol.get(symbol);
/** « BTC », « btcusdt », « NVDA », « XAU » ou « SP500 » → symbole. */
export function findSymbol(text: string): string | null {
  const wanted = text.toUpperCase();
  if (bySymbol.has(wanted) || MAIN.some((s) => s === wanted)) return wanted;
  if (contracts.has(text)) return text;
  return byCode.get(wanted) ?? goodOf(wanted) ?? byContract.get(wanted) ?? null;
}
/** Ce qui peut être un symbole, même si la bourse n'a pas encore répondu. */
export const isSymbolName = (v: unknown): v is string =>
  typeof v === "string" &&
  (/^[\p{L}\p{N}]{5,24}$/u.test(v) ||
    /^[\p{L}\p{N}-]{5,24}-SWAP$/u.test(v) ||
    /^(hl|xyz):[\p{L}\p{N}_]{1,20}$/u.test(v) ||
    (isReplay(v) && /^[\p{L}\p{N}]{5,24}$/u.test(trueOf(v))));
/** Nom d'un marché caché, le même dans toutes les langues. */
const UNKNOWN = "X";
/** Nom court d'un symbole, pour les titres. Un marché rejoué garde le nom du vrai. */
export function shortOf(symbol: string): string {
  if (symbol === HIDDEN) return UNKNOWN;
  if (isReplay(symbol)) return shortOf(trueOf(symbol));
  if (venueOf(symbol) !== "binance")
    return describeContract(symbol, contracts.get(symbol)?.group).code;
  const pair = bySymbol.get(symbol);
  if (pair) return codeOf(pair);
  return symbol.endsWith("USDT") ? symbol.slice(0, -4) : symbol;
}
/** Ce dans quoi se comptent les quantités : BTC, XAU, NVDA. */
export function unitOf(symbol: string): string {
  if (symbol === HIDDEN) return UNKNOWN;
  if (isReplay(symbol)) return unitOf(trueOf(symbol));
  if (venueOf(symbol) !== "binance") return baseOf(symbol);
  return bySymbol.get(symbol)?.base ?? symbol.replace(/USDT$/, "");
}
/** Marché en direct d'un marché rejoué. */
export const liveOf = (symbol: string): string => (symbol === HIDDEN ? MAIN[0] : trueOf(symbol));
export const isShare = (symbol: string) => bySymbol.get(symbol)?.share ?? false;
/** « BTC/USDT », et pour un jeton d'action « NVDA/USDT ». Un contrat garde son nom court. */
export function slashed(symbol: string): string {
  if (symbol === HIDDEN) return `${UNKNOWN}/USDT`;
  if (isReplay(symbol)) return slashed(trueOf(symbol));
  if (venueOf(symbol) !== "binance") return shortOf(symbol);
  const pair = bySymbol.get(symbol);
  if (pair) return `${pair.share ? pair.base.slice(0, -1) : pair.base}/${pair.quote}`;
  return symbol.endsWith("USDT") ? `${symbol.slice(0, -4)}/USDT` : symbol;
}
/** Nom en toutes lettres, s'il dit plus que le code. */
export function nameOf(symbol: string): Text | null {
  if (venueOf(symbol) !== "binance")
    return describeContract(symbol, contracts.get(symbol)?.group).name;
  const pair = bySymbol.get(symbol);
  return pair?.share ? shareOf(pair.base.slice(0, -1))[0] : null;
}
