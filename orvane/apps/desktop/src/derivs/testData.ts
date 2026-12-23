/**
 * Contrats à terme fabriqués pour tester l'interface, avec « ?donnees-de-test » dans l'adresse.
 * L'écran porte en permanence le bandeau « DONNÉES DE TEST ».
 */
import { DAY_MS } from "../macro/math";
import {
  SPOT_VENUES,
  type Curve,
  type Depth,
  type Derivative,
  type Place,
  type Predicted,
  type Query,
  type Spot,
} from "../macro/source";
import { contents } from "../pairs/testData";
import type { Liquidation, RawLiquidated } from "./liquidations";

function noise(n: number): number {
  const x = Math.sin(n * 91.713 + 2.17) * 43758.5453;
  return x - Math.floor(x);
}
const HOUR = 3_600_000;
const now = Math.floor(Date.now() / HOUR) * HOUR;
const COINS = ["BTC", "ETH", "SOL", "XRP", "DOGE", "HYPE", "AVAX", "LINK", "SUI", "PEPE"];
const priceOf = (coin: string) =>
  contents.tracks.find((t) => t.key === `${coin}USDT`)?.closes.at(-1) ?? 28.4;
/** Vendredis de fin de trimestre et de fin de mois, fabriqués. */
const EXPIRIES = [9, 37, 93, 184, 275].map(
  (d) => (Math.floor(now / DAY_MS) + d) * DAY_MS + 8 * HOUR,
);

export function derivatives(place: Place): Derivative[] {
  const seed = { okx: 1, hyperliquid: 2, kraken: 3, deribit: 4 }[place];
  const out: Derivative[] = [];
  COINS.forEach((base, i) => {
    if (place === "deribit" && i > 6) return;
    const index = priceOf(base);
    const size = (2.4e9 / (i + 1) ** 1.4) * (0.3 + noise(seed * 10 + i));
    out.push({
      symbol: `${place}:${base}`,
      base,
      expires: null,
      mark: index * (1 + (noise(seed + i) - 0.5) * 0.0012),
      index,
      interest: size,
      volume: size * (1 + 3 * noise(seed + i + 0.5)),
      funding: (noise(seed * 3 + i) - 0.3) * 0.0002,
      hours: place === "okx" || place === "deribit" ? 8 : 1,
      next: now + HOUR,
    });
    if (place !== "hyperliquid" && i < 2)
      for (const [k, expires] of EXPIRIES.entries()) {
        const years = (expires - now) / (365 * DAY_MS);
        const rate = 0.045 + 0.02 * noise(seed + i + k);
        out.push({
          symbol: `${place}:${base}-${k}`,
          base,
          expires,
          mark: index * (1 + rate * years),
          index,
          interest: 3e8 * noise(seed + k + i),
          volume: 6e7 * noise(seed + k + i + 0.3),
          funding: null,
          hours: 8,
          next: null,
        });
      }
  });
  return out;
}
export const predicted: Predicted[] = COINS.flatMap((base, i) =>
  ["BinPerp", "HlPerp", "BybitPerp"].map((venue, k) => ({
    base,
    venue,
    funding: (noise(i + k * 7) - 0.3) * 0.0002,
    hours: venue === "HlPerp" ? 1 : 8,
    next: now + HOUR,
  })),
);

/** Marche au hasard qui revient vers son niveau. */
function walk(count: number, around: number, wide: number, seed: number): number[] {
  let v = 0;
  return Array.from({ length: count }, (_, i) => {
    v = v * 0.98 + (noise(seed + i * 0.37) - 0.5) * 0.3;
    return around * (1 + wide * v);
  });
}
const hourly = (key: string, values: number[], step = 1): Curve => ({
  key,
  ms: values.map((_, i) => now - (values.length - i) * step * HOUR),
  values,
});
export function curves(q: Query): Curve[] {
  const price = "coin" in q ? priceOf(q.coin) : priceOf("BTC");
  switch (q.kind) {
    case "interest":
      return [
        hourly("interest.1h", walk(720, 2.3e9, 0.2, 11)),
        hourly("volume.1h", walk(720, 3e8, 0.5, 12)),
        hourly("interest.1d", walk(180, 2.4e9, 0.3, 13), 24),
        hourly("volume.1d", walk(180, 7e9, 0.5, 14), 24),
      ];
    case "ratio":
      return [hourly("accounts", walk(720, 1.6, 0.3, 21))];
    case "fundings":
      return [
        hourly("okx", walk(270, 7, 0.9, 31), 8),
        hourly("kraken", walk(2160, 6, 1.1, 32)),
        hourly("deribit", walk(2160, 5, 1.2, 33)),
        hourly("hyperliquid", walk(2160, 9, 0.8, 34)),
      ];
    case "flows":
      return ["binance.spot", "okx.spot", "okx.perp"]
        .flatMap((name, k) => [
          hourly(`${name}.buy`, walk(500, 900 * (k + 1), 0.6, 41 + k)),
          hourly(`${name}.sell`, walk(500, 905 * (k + 1), 0.6, 51 + k)),
        ])
        .concat([hourly("binance.close", walk(500, price, 0.06, 61))]);
    case "basis": {
      const index = walk(100, price, 0.15, 71);
      return [
        hourly("index", index, 24),
        ...EXPIRIES.map((end, k): Curve => {
          const line = hourly(String(end), index, 24);
          const values = line.values.map(
            (v, i) =>
              v * (1 + (0.05 + 0.01 * noise(k + i)) * ((end - line.ms[i]!) / (365 * DAY_MS))),
          );
          return { ...line, values };
        }),
      ];
    }
    default: {
      const binance = walk(350, price, 0.06, 81);
      return [
        hourly("binance", binance),
        hourly(
          "coinbase",
          binance.map((v, i) => v * (0.9995 + 0.001 * noise(i))),
        ),
        hourly("usdt", walk(350, 0.9995, 0.0004, 83)),
      ];
    }
  }
}
export const spots: Spot[] = SPOT_VENUES.flatMap((venue, k) =>
  ["BTC", "ETH", "SOL", "XRP", "DOGE", "ADA", "LINK", "LTC", "AVAX", "BCH", "USDT"].flatMap(
    (base, i): Spot[] => {
      const isDollar = venue === "coinbase" || venue === "kraken";
      if (base === "USDT" && !isDollar) return [];
      const price =
        base === "USDT" ? 0.9992 : priceOf(base) * (1 + (noise(k * 5 + i) - 0.5) * 0.0008);
      return [
        {
          venue,
          base,
          quote: isDollar ? "USD" : "USDT",
          bid: price * 0.99998,
          ask: price * 1.00002,
          volume: (4e8 / price) * noise(k + i),
        },
      ];
    },
  ),
);
export const depths = (coin: string): Depth[] =>
  SPOT_VENUES.map((venue, k) => {
    const price = priceOf(coin);
    const side = (seed: number) =>
      [0.1, 0.5, 1, 2].map((far, i) =>
        venue === "okx" && i === 3 ? null : 8e6 * far * (0.5 + noise(k + seed)),
      );
    return { venue, bid: price * 0.99999, ask: price * 1.00001, bids: side(1), asks: side(2) };
  });

const rows: Liquidation[] = Array.from({ length: 900 }, (_, i): Liquidation => {
  const coin = COINS[Math.floor(noise(i + 0.2) ** 2 * COINS.length)]!;
  const ms = now + HOUR - (900 - i) * 95_000;
  return [
    ms,
    `${coin}-USDT-SWAP`,
    noise(i) > 0.45,
    priceOf(coin),
    400 * 60 ** (2 * noise(i + 0.6)),
  ];
});
export const liquidations = (after: number): Promise<RawLiquidated> =>
  Promise.resolve({
    rank: rows.length,
    live: true,
    error: null,
    // Une nuit sans écoute, pour voir comment elle se montre.
    listened: [
      [now - 30 * HOUR, now - 17 * HOUR],
      [now - 11 * HOUR, Date.now()],
    ],
    rows: rows.slice(after),
  });
