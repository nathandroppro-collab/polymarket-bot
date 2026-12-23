/**
 * Paires fabriquées pour tester l'interface, avec « ?donnees-de-test » dans l'adresse.
 * L'écran porte en permanence le bandeau « DONNÉES DE TEST ».
 */
import { today } from "../macro/math";
import type { Coin, Contents, Pair } from "../macro/source";
import type { RawBoard, RawQuote } from "./quote";
import type { Track } from "./stats";

function noise(n: number): number {
  const x = Math.sin(n * 57.413 + 1.77) * 43758.5453;
  return x - Math.floor(x);
}
/** Approximation d'une loi normale. */
const bell = (n: number) => noise(n) + noise(n + 0.31) + noise(n + 0.62) - 1.5;

/** Code, cours, capitalisation en milliards, sensibilité au marché. */
const COINS =
  "BTC 103900 2050 1;ETH 4150 500 1.2;BNB 705 98 0.8;SOL 215 105 1.5;XRP 2.35 135 1.1;DOGE 0.38 56 1.7;ADA 0.98 35 1.4;TRX 0.25 22 0.5;AVAX 41 17 1.6;LINK 24 15 1.4;SHIB 0.0000241 14 1.7;SUI 4.4 13 1.8;DOT 7.6 11 1.4;LTC 108 8 1.1;UNI 14.2 8.5 1.6;PEPE 0.0000198 8.3 2.1;NEAR 5.6 6.8 1.7;AAVE 340 5.1 1.5;ARB 0.83 3.6 1.7;OP 2.1 2.8 1.7;RENDER 8.1 4.2 1.8;TAO 520 3.9 1.9;FET 1.42 3.6 1.9;WLD 2.4 2.1 1.8;ONDO 1.55 2.2 1.6;SAND 0.62 1.5 1.6;GALA 0.041 1.6 1.7;IMX 1.6 2.7 1.7;ZEC 58 0.9 1.2;DASH 41 0.5 1.1;CRV 0.95 1.1 1.8;ENA 1.05 3 2;FIL 5.6 3.4 1.5;STX 2.1 3.1 1.7;HBAR 0.27 10 1.5;XLM 0.36 11 1.2;BONK 0.000032 2.4 2.2;WIF 2.2 2.2 2.3;INJ 24 2.3 1.8;PAXG 2650 0.6 0.05;USDC 1 42 0;FDUSD 1 2 0"
    .split(";")
    .map((t) => t.split(" ") as [string, string, string, string]);
/** Actions fabriquées, sous de vrais codes : cours et sensibilité au marché. */
const SHARES =
  "NVDA 136 1.8;AAPL 342 0.9;MSFT 459 0.9;GOOGL 291 1;AMZN 273 1.1;META 732 1.2;TSLA 393 1.9;AVGO 390 1.6;AMD 160 1.8;INTC 38 1.5;MU 110 1.7;JPM 308 0.8;GS 813 1;COIN 281 2.2;MSTR 165 2.6;CRCL 80 2.2;LLY 780 0.5;MRNA 40 0.9;COST 930 0.6;NFLX 910 1.1;GEV 640 1.3;VST 170 1.5;BABA 150 1.1;TENCENT 44 0.9;SPY 729 0.8;QQQ 671 1;IWM 266 1.1;EWJ 89 0.6;SMH 330 1.6;TQQQ 95 3;SQQQ 22 -3;SOXL 39 4.4"
    .split(";")
    .map((t) => t.split(" ") as [string, string, string]);

const DAYS = 1000;
const end = today() - 1;
/** Facteur commun, pour que les paires se ressemblent un peu. */
const market = Array.from({ length: DAYS }, (_, i) => 0.0006 + 0.021 * bell(i));
const shares = Array.from(
  { length: DAYS },
  (_, i) => 0.0004 + 0.008 * bell(i + 0.5) + 0.1 * market[i]!,
);

function walk(price: number, beta: number, seed: number, common: number[], own: number): number[] {
  const out = [price];
  for (let i = common.length - 1; i > 0; i--)
    out.push(out.at(-1)! / Math.exp(beta * common[i]! + own * bell(seed * 1000 + i)));
  return out.reverse().map((v) => Number(v.toPrecision(7)));
}
function track(key: string, closes: number[], volume: number, seed: number): Track {
  const recent = closes.slice(-365);
  return {
    key,
    first: end - closes.length + 1,
    closes,
    volumes: Array.from({ length: Math.min(90, closes.length) }, (_, i) =>
      Math.round(volume * (0.6 + 0.8 * noise(seed + i))),
    ),
    range: 3 + 4 * noise(seed),
    high: Math.max(...recent) * 1.02,
    low: Math.min(...recent) * 0.98,
    splits: seed === 107 ? [[end - 20, 8]] : [],
  };
}
const tickOf = (price: number) => 10 ** Math.min(-2, Math.floor(Math.log10(price)) - 4);
const pair = (base: string, price: number, share: boolean): Pair => ({
  symbol: `${base}USDT`,
  base,
  quote: "USDT",
  tick: tickOf(price),
  step: 10 ** -Math.min(5, Math.max(0, Math.ceil(Math.log10(price)))),
  least: 5,
  share,
  margin: true,
});

const pairs: Pair[] = [];
const tracks: Track[] = [];
const list: Coin[] = [];
const live = new Map<string, { quote: RawQuote; rank: number }>();
let rank = 1;

function open(p: Pair, closes: number[], volume: number, seed: number): void {
  pairs.push(p);
  tracks.push(track(p.symbol, closes, volume, seed));
  const last = closes.at(-1)!;
  const before = closes.at(-2) ?? last;
  const price = last * (1 + 0.02 * bell(seed + 0.2));
  const quote: RawQuote = [
    p.symbol,
    Number(price.toPrecision(7)),
    before,
    Math.max(price, before) * 1.01,
    Math.min(price, before) * 0.99,
    volume * (0.5 + noise(seed + 0.4)),
    Date.now(),
  ];
  live.set(p.symbol, { quote, rank });
}
COINS.forEach(([code, price, cap, beta], i) => {
  const [p, b, c] = [Number(price), Number(beta), Number(cap) * 1e9];
  // Quelques paires récentes, pour voir les écrans avec un historique court.
  const age = i % 11 === 10 ? 150 : DAYS;
  const closes = walk(p, b, i + 1, market.slice(-age), b ? 0.02 : 0.0002);
  open(pair(code, p, false), closes, c * 0.02, i + 1);
  const id = code.toLowerCase();
  const peak = Math.max(...closes) * 1.1;
  list.push({
    id,
    symbol: code,
    name: `${code} de test`,
    price: p,
    cap: c,
    supply: c / p,
    limit: i % 3 ? null : (c / p) * 1.2,
    peak,
    peakDay: "2025-10-06",
  });
});
SHARES.forEach(([code, price, beta], i) => {
  const [p, b] = [Number(price), Number(beta)];
  const closes = walk(p, b, i + 101, shares.slice(-170), 0.008);
  open(pair(`${code}B`, p, true), closes, 4e6 * (1 + 9 * noise(i)), i + 101);
});

export const contents = {
  pairs,
  tracks,
  coins: {
    total: list.reduce((n, c) => n + c.cap, 0) * 1.05,
    volume: list.reduce((n, c) => n + c.cap, 0) * 0.03,
    bitcoin: 56.2,
    ether: 13.7,
    list,
  },
} satisfies Partial<Contents>;

export function quotes(after: number): Promise<RawBoard> {
  rank += 1;
  for (const [symbol, { quote }] of live) {
    if (Math.random() < 0.6) continue;
    const [, last, open, high, low, volume] = quote;
    const next = Number((last * (1 + 0.0004 * (Math.random() - 0.5))).toPrecision(7));
    live.set(symbol, {
      quote: [
        symbol,
        next,
        open,
        Math.max(high, next),
        Math.min(low, next),
        volume * 1.00001,
        Date.now(),
      ],
      rank,
    });
  }
  return Promise.resolve({
    rank,
    receivedMs: Date.now(),
    error: null,
    quotes: [...live.values()].filter((q) => q.rank > after).map((q) => q.quote),
  });
}
