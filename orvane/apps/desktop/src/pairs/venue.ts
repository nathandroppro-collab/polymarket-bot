import type { Text } from "../screens/model";

/** Plateformes dont Orvane lit toutes les paires, ou tous les contrats perpétuels. */
export const VENUES = ["binance", "okx", "hyperliquid"] as const;
export type Venue = (typeof VENUES)[number];

/** « XAU-USDT-SWAP » chez OKX, « xyz:SP500 » ou « hl:BTC » chez Hyperliquid, « BTCUSDT » chez Binance. */
export const venueOf = (symbol: string): Venue =>
  symbol.endsWith("-SWAP") ? "okx" : symbol.includes(":") ? "hyperliquid" : "binance";

export const VENUE_NAMES: Record<Venue, string> = {
  binance: "Binance",
  okx: "OKX",
  hyperliquid: "Hyperliquid",
};
/** Ce que la plateforme cote, pour les filtres. */
export const VENUE_KINDS: Record<Venue, Text> = {
  binance: "Binance comptant|Binance spot",
  okx: "OKX perpétuels|OKX perpetuals",
  hyperliquid: "Hyperliquid perpétuels|Hyperliquid perpetuals",
};
/** Plateformes de ces symboles, dans l'ordre habituel. */
export const venuesOf = (symbols: readonly string[]): Venue[] => {
  const found = new Set(symbols.map(venueOf));
  return VENUES.filter((v) => found.has(v));
};
