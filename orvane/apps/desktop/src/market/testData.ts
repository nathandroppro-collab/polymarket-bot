/**
 * Moteur de remplacement pour tester l'interface dans un navigateur, avec
 * « ?donnees-de-test » dans l'adresse. Tout est fabriqué et l'écran le dit en
 * permanence. L'application de bureau ne charge jamais ce fichier.
 */
import { INTERVALS, SYMBOL_LIST } from "./instruments";
import type { ViewRequest } from "./frame";
import type { MarketStatus } from "./status";

const MINUTES = [1, 5, 15, 60, 240, 1440];
const COUNT = 1000;
const start = Date.now();

/** Suite pseudo-aléatoire reproductible, de 0 à 1. */
function noise(n: number): number {
  const x = Math.sin(n * 12.9898 + 4.1414) * 43758.5453;
  return x - Math.floor(x);
}
function base(symbol: string): number {
  return symbol === "BTCUSDT" ? 10_000_000 : 400_000;
}
function priceAt(symbol: string, n: number): number {
  const wave = Math.sin(n / 37) * 0.012 + Math.sin(n / 11) * 0.004 + noise(n) * 0.002;
  return Math.round(base(symbol) * (1 + wave));
}
/** Une transaction toutes les 100 ms. */
const tick = () => Math.floor(Date.now() / 100);

function graph(v: Extract<ViewRequest, { kind: "graph" }>): number[] {
  const step = MINUTES[INTERVALS.findIndex((i) => i === v.interval)]! * 60_000;
  const current = Math.floor(Date.now() / step);
  const all = v.epoch !== 1;
  const out = [1, all ? 1 : 0];
  for (let n = current - COUNT + 1; n <= current; n++) {
    if (!all && n * step < v.from) continue;
    const open = priceAt(v.symbol, n);
    const close = n === current ? priceAt(v.symbol, n) + (tick() % 50) : priceAt(v.symbol, n + 1);
    const wick = Math.round(base(v.symbol) * 0.0015 * noise(n + 0.5));
    const high = Math.max(open, close) + wick;
    const low = Math.min(open, close) - wick;
    const buy = Math.round(noise(n + 0.1) * 900_000);
    const sell = Math.round(noise(n + 0.2) * 900_000);
    out.push(n * step, open, high, low, close, buy, sell, 100);
  }
  return out;
}
function tape(v: Extract<ViewRequest, { kind: "tape" }>): number[] {
  const out: number[] = [];
  const last = tick();
  for (let id = Math.max(v.after + 1, last - 400); id <= last; id++) {
    const qty = Math.ceil(noise(id) ** 8 * 2_000_000);
    const price = base(v.symbol) + Math.round(noise(id + 0.3) * 40);
    out.push(id, id * 100, price, qty, noise(id + 0.7) > 0.5 ? 1 : 0);
  }
  return out;
}
function dom(v: Extract<ViewRequest, { kind: "dom" }>): number[] {
  const bid = base(v.symbol);
  const ask = bid + 1;
  const floor = (p: number) => Math.floor(p / v.group) * v.group;
  const top = floor(v.top ?? bid + Math.floor(v.rows / 2) * v.group);
  const out = [top, v.group, bid, ask, bid, start];
  const beat = Math.floor(Date.now() / 200);
  for (let r = 0; r < v.rows; r++) {
    const price = top - r * v.group;
    const far = Math.abs(price - bid) > 60 * v.group;
    const size = Math.round(noise(price + (r % 3 ? 0 : beat)) * 500_000);
    const near = Math.abs(price - bid) < 6 * v.group;
    out.push(
      far ? NaN : price <= bid ? size : 0,
      far ? NaN : price > bid ? size : 0,
      near ? Math.round(noise(price) * 90_000) : 0,
      near ? Math.round(noise(price + 0.5) * 90_000) : 0,
    );
  }
  return out;
}

export function frame(views: ViewRequest[]): Float64Array {
  const out: number[] = [Date.now(), Date.now()];
  for (const v of views) {
    const body = v.kind === "graph" ? graph(v) : v.kind === "tape" ? tape(v) : dom(v);
    // Jamais « LIVE » : la qualité annoncée est « ESTIMÉ ».
    out.push(body.length + 3, 4, Date.now(), ...body);
  }
  return Float64Array.from(out);
}

export function status(): MarketStatus {
  return {
    source: "test",
    connection: "live",
    reason: null,
    sinceMs: start,
    lastMessageMs: Date.now(),
    messagesPerSecond: 10,
    delayP50Ms: null,
    delayP95Ms: null,
    events: tick(),
    interruptions: 0,
    lostTrades: 0,
    lostBookUpdates: 0,
    losses: [],
    markets: SYMBOL_LIST.map((symbol) => ({
      symbol,
      priceStep: 0.01,
      priceDecimals: 2,
      qtyStep: 0.00001,
      qtyDecimals: 5,
      bookSynced: true,
      bookSequence: tick(),
      bookLevels: 120,
    })),
    queue: 0,
    queueMax: 0,
    queueCapacity: 1,
    recorderQueue: 0,
    recording: {
      enabled: false,
      directory: "",
      bytes: 0,
      maxBytes: 0,
      events: 0,
      lost: 0,
      error: null,
    },
    memoryBytes: null,
  };
}
