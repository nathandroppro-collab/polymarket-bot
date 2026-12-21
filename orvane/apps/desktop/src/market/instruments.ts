export const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
export type Interval = (typeof INTERVALS)[number];

/** Instruments ouverts par le moteur, avec leurs noms courts. */
export const SYMBOLS = { BTCUSDT: ["BTC"], ETHUSDT: ["ETH"] } as const;
export type MarketSymbol = keyof typeof SYMBOLS;
export const SYMBOL_LIST = Object.keys(SYMBOLS) as MarketSymbol[];

export function findSymbol(text: string): MarketSymbol | null {
  const wanted = text.toUpperCase();
  return (
    SYMBOL_LIST.find((s) => s === wanted || SYMBOLS[s].some((alias) => alias === wanted)) ?? null
  );
}

/** Réglages d'un panneau de marché, enregistrés avec la disposition. */
export interface MarketParams {
  symbol: MarketSymbol;
  interval: Interval;
  /** 0 : indépendant. 1 à 3 : suit les panneaux du même groupe. */
  link: number;
  /** Regroupement des prix du carnet, en ticks. */
  group: number;
  /** Montant minimal affiché dans le tape, en monnaie de cotation. */
  minimum: number;
}
export const GROUPS = [1, 10, 100, 1000, 10_000] as const;
export const MINIMUMS = [0, 1000, 10_000, 100_000, 1_000_000] as const;
export const LINKS = [0, 1, 2, 3] as const;

const DEFAULTS: MarketParams = {
  symbol: "BTCUSDT",
  interval: "1m",
  link: 0,
  group: 100,
  minimum: 0,
};

/** Relit des réglages enregistrés : une valeur invalide reprend sa valeur d'origine. */
export function parseParams(raw: unknown): MarketParams {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const pick = <T>(values: readonly T[], key: keyof MarketParams): T =>
    values.find((v) => v === r[key]) ?? (DEFAULTS[key] as T);
  return {
    symbol: pick(SYMBOL_LIST, "symbol"),
    interval: pick(INTERVALS, "interval"),
    link: pick<number>(LINKS, "link"),
    group: pick<number>(GROUPS, "group"),
    minimum: pick<number>(MINIMUMS, "minimum"),
  };
}

/** « ETH 5m » → symbole et période. `null` si un mot n'est ni l'un ni l'autre. */
export function parseMarketArgs(args: string): Partial<MarketParams> | null {
  const found: Partial<MarketParams> = {};
  for (const word of args.split(/\s+/).filter(Boolean)) {
    const symbol = findSymbol(word);
    const interval = INTERVALS.find((i) => i === word.toLowerCase());
    if (symbol && !found.symbol) found.symbol = symbol;
    else if (interval && !found.interval) found.interval = interval;
    else return null;
  }
  return found;
}
