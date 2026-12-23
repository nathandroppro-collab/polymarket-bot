/**
 * Réseaux, stablecoins et protocoles fabriqués pour tester l'interface, avec
 * « ?donnees-de-test » dans l'adresse. L'écran porte en permanence le bandeau « DONNÉES DE TEST ».
 */
import { today } from "../macro/math";
import type {
  Chains,
  Contents,
  Curve,
  Mempool,
  Mining,
  Network,
  Placement,
  Ranking,
  Series,
  Stables,
} from "../macro/source";

const DAY_MS = 86_400_000;
const now = today();
function noise(n: number): number {
  const x = Math.sin(n * 57.31 + 4.77) * 43758.5453;
  return x - Math.floor(x);
}
/** Marche au hasard qui revient vers son niveau ; `rise` : croissance par an. */
function walk(count: number, around: number, wide: number, seed: number, rise = 0): number[] {
  let v = 0;
  return Array.from({ length: count }, (_, i) => {
    v = v * 0.985 + (noise(seed + i * 0.31) - 0.5) * 0.3;
    return around * (1 + wide * v) * (1 + rise) ** ((i - count) / 365);
  });
}
const DAYS = 2600;
const daily = (key: string, values: number[]): Series => ({
  key,
  days: values.map((_, i) => now - values.length + i),
  values,
});
const curve = (key: string, values: number[]): Curve => ({
  key,
  ms: values.map((_, i) => (now - values.length + 1 + i) * DAY_MS),
  values,
});

export function network(chain: Network): Series[] {
  const k = chain === "btc" ? 1 : 2;
  const price = walk(DAYS, chain === "btc" ? 95_000 : 3900, 0.5, 100 * k, 0.45);
  const held = walk(DAYS, chain === "btc" ? 2.4e6 : 16e6, 0.05, 110 * k, -0.04);
  const inflow = walk(DAYS, chain === "btc" ? 32_000 : 210_000, 0.7, 120 * k);
  const all = {
    price,
    mvrv: walk(DAYS, 1.7, 0.6, 130 * k),
    addresses: walk(DAYS, 780_000, 0.2, 140 * k),
    transactions: walk(DAYS, chain === "btc" ? 420_000 : 1.4e6, 0.3, 150 * k),
    fees: walk(DAYS, chain === "btc" ? 18 : 240, 1, 160 * k),
    issued: walk(DAYS, chain === "btc" ? 450 : 2700, 0.1, 170 * k),
    in: inflow,
    out: inflow.map((v, i) => v * (0.93 + 0.14 * noise(k * 1000 + i))),
    held,
    supply: walk(DAYS, chain === "btc" ? 19.9e6 : 120.6e6, 0.0001, 180 * k, 0.01),
    ...(chain === "btc" && { hash: walk(DAYS, 9.4e8, 0.08, 190, 0.5) }),
  };
  return Object.entries(all).map(([key, values]) => daily(key, values));
}
export const fear: Series[] = [
  daily(
    "fear",
    walk(DAYS, 50, 1.3, 200).map((v) => Math.round(Math.min(95, Math.max(5, v)))),
  ),
];
export const mempool: Mempool = {
  advised: [9, 6, 4],
  waiting: 84_210,
  size: 61_300_000,
  next: Array.from({ length: 8 }, (_, i) => ({
    transactions: Math.round(2400 + 2000 * noise(210 + i)),
    fees: Math.round(1.4e7 / (i + 1)),
    median: 9 / (i + 1),
    range: [7 / (i + 1), 8 / (i + 1), 60 / (i + 1)],
  })),
  adjustment: {
    progress: 62.4,
    change: 2.31,
    previous: -1.12,
    blocks: 758,
    ms: Date.now() + 5.2 * DAY_MS,
    average: 586_000,
  },
};
export const mining: Mining = {
  curves: [
    curve("hash", walk(1096, 940, 0.08, 220, 0.5)),
    curve("difficulty", walk(1096, 130, 0.02, 221, 0.5)),
  ],
  pools: ["A", "B", "C", "D", "E", "F"].map((n, i) => ({
    name: `Groupe ${n}`,
    blocks: Math.round(320 / (i + 1.2)),
  })),
};

const CHAINS = ["Ethereum", "Solana", "BSC", "Tron", "Base", "Arbitrum", "Bitcoin", "Sui"];
export const chains: Chains = {
  list: CHAINS.map((name, i) => ({
    name,
    code: ["ETH", "SOL", "BNB", "TRX", null, "ARB", "BTC", "SUI"][i] ?? null,
    tvl: (62e9 / (i + 1) ** 1.6) * (0.8 + 0.4 * noise(230 + i)),
  })),
  curves: [
    curve("total", walk(1500, 118e9, 0.35, 240, 0.2)),
    ...CHAINS.map((name, i) => curve(name, walk(1500, 62e9 / (i + 1) ** 1.6, 0.4, 241 + i, 0.2))),
  ],
};
const CATEGORIES = ["Lending", "Dexs", "Liquid Staking", "Derivatives", "RWA", "Yield", "CDP"];
const ranking = (around: number, seed: number): Ranking => ({
  total: [around, around * 7.2, around * 29],
  curve: curve("total", walk(1500, around, 0.6, seed, 0.3)),
  list: Array.from({ length: 40 }, (_, i) => {
    const month = ((around * 29) / (i + 2) ** 1.3) * (0.7 + 0.6 * noise(seed + i));
    return {
      name: `Protocole ${i + 1}`,
      category: CATEGORIES[i % CATEGORIES.length]!,
      chain: CHAINS[i % 5]!,
      chains: 1 + (i % 7),
      day: month / 31,
      week: month / 4.4,
      month,
      before: month * (0.7 + 0.6 * noise(seed + i + 0.5)),
    };
  }).sort((a, b) => b.month - a.month),
});
export const protocols: Contents["protocols"] = {
  list: Array.from({ length: 60 }, (_, i) => {
    const month = i % 4 ? (9e7 / (i + 1)) * noise(260 + i) : null;
    return {
      name: `Protocole ${i + 1}`,
      category: CATEGORIES[i % CATEGORIES.length]!,
      chain: CHAINS[i % 5]!,
      chains: 1 + (i % 9),
      tvl: 24e9 / (i + 1) ** 1.2,
      day: (noise(270 + i) - 0.5) * 6,
      week: (noise(280 + i) - 0.45) * 20,
      cap: i % 3 ? (6e9 / (i + 1)) * noise(290 + i) : null,
      fees: month && month / 30,
      fees_month: month,
      kept_month: month && month * 0.3,
    };
  }),
  fees: ranking(6.2e7, 300),
};
export const exchanges = ranking(9.4e9, 310);
const STABLES = ["USDT", "USDC", "USDe", "DAI", "FDUSD", "PYUSD", "EURC"];
export const stables: Stables = {
  list: STABLES.map((code, i) => {
    const amount = 184e9 / (i + 1) ** 1.9;
    return {
      code,
      name: `${code} de test`,
      peg: code === "EURC" ? "EUR" : "USD",
      backing: code === "USDe" || code === "DAI" ? "crypto" : "fiat",
      price: code === "EURC" ? 1.08 : 1 + (noise(320 + i) - 0.5) * 0.012,
      now: amount,
      day: amount * (1 + (noise(330 + i) - 0.5) * 0.004),
      week: amount * (1 + (noise(340 + i) - 0.5) * 0.02),
      month: amount * (1 + (noise(350 + i) - 0.6) * 0.06),
      chains: CHAINS.slice(0, 6).map((c, n): [string, number] => [c, (amount * 0.5) / 2 ** n]),
    };
  }),
  chains: CHAINS.map((c, n): [string, number] => [c, 150e9 / 2 ** n]),
  curves: [
    curve("total", walk(1500, 295e9, 0.06, 360, 0.35)),
    ...STABLES.slice(0, 4).map((code, i) =>
      curve(code, walk(1500, 184e9 / (i + 1) ** 1.9, 0.08, 361 + i, 0.3)),
    ),
  ],
};
export const placements: Placement[] = Array.from({ length: 90 }, (_, i) => {
  const stable = i % 3 === 0;
  const [base, reward] = [noise(370 + i) * 7, i % 4 ? null : noise(380 + i) * 6];
  return {
    project: `protocole-${(i % 12) + 1}`,
    chain: CHAINS[i % 6]!,
    symbol: stable ? "USDC" : i % 2 ? "WETH-USDC" : "STETH",
    tvl: 9e9 / (i + 1) ** 1.3,
    base,
    reward,
    total: base + (reward ?? 0),
    mean: base * 0.9 + (reward ?? 0),
    stable,
    exposure: !stable && i % 2 ? "multi" : "single",
  };
});
