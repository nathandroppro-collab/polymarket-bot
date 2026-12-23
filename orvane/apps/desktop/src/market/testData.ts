/**
 * Moteur de remplacement pour tester l'interface dans un navigateur, avec
 * « ?donnees-de-test » dans l'adresse. Tout est fabriqué et l'écran le dit en
 * permanence. L'application de bureau ne charge jamais ce fichier.
 */
import { MAIN } from "../pairs/registry";
import { contents } from "../pairs/testData";
import { HIDDEN, isReplay, trueOf } from "../pairs/venue";
import { rankOf, replayMs } from "../replay/testData";
import { INTERVALS } from "./instruments";
import type {
  DotsRequest,
  FlowRequest,
  GraphRequest,
  HeatRequest,
  OrdersRequest,
  ViewRequest,
} from "./frame";
import type { MarketStatus } from "./status";

const MINUTES = [1, 5, 15, 60, 240, 1440];
const COUNT = 1000;
const start = Date.now();
/** Heure du marché demandé : maintenant, ou celle du replay. */
const timeOf = (symbol: string) => (isReplay(symbol) ? replayMs() : Date.now());
let shown = start;
const now = () => shown;

/** Suite pseudo-aléatoire reproductible, de 0 à 1. */
function noise(n: number): number {
  const x = Math.sin(n * 12.9898 + 4.1414) * 43758.5453;
  return x - Math.floor(x);
}
/** Paires déjà demandées, avec leur cours en ticks et leurs pas. */
const opened = new Map<string, { base: number; tick: number; step: number }>([
  ["BTCUSDT", { base: 10_000_000, tick: 0.01, step: 0.00001 }],
  ["ETHUSDT", { base: 400_000, tick: 0.01, step: 0.00001 }],
]);
function open(symbol: string): boolean {
  if (opened.has(symbol)) return true;
  if (symbol === HIDDEN) {
    // Le même cours, à un autre ordre de grandeur.
    opened.set(symbol, { base: 10_000_000, tick: 0.00001, step: 0.01 });
    return true;
  }
  if (isReplay(symbol)) {
    const real = trueOf(symbol);
    return open(real) && !!opened.set(symbol, opened.get(real)!);
  }
  const pair = [...contents.pairs, ...contents.contracts].find((p) => p.symbol === symbol);
  const close = contents.tracks.find((t) => t.key === symbol)?.closes.at(-1);
  if (!pair || !close) return false;
  opened.set(symbol, { base: Math.round(close / pair.tick), tick: pair.tick, step: pair.step });
  return true;
}
const base = (symbol: string) => opened.get(symbol)!.base;
/** Prix à cet instant, le même pour tous les panneaux : une somme d'ondes, de la seconde à la semaine. */
function priceAt(symbol: string, ms: number): number {
  const wave =
    Math.sin(ms / 5e8) * 0.03 +
    Math.sin(ms / 5.4e7) * 0.012 +
    Math.sin(ms / 1.02e7) * 0.005 +
    Math.sin(ms / 2.2e6) * 0.0022 +
    Math.sin(ms / 6.6e5) * 0.0009 +
    Math.sin(ms / 9.1e4) * 0.0003 +
    Math.sin(ms / 1.3e4) * 0.00012 +
    Math.sin(ms / 2.3e3) * 0.00004;
  return Math.round(base(symbol) * (1 + wave));
}
/** Meilleurs prix fabriqués d'un marché, en dollars, et ses pas de cotation. */
export function bestOf(symbol: string, ms = timeOf(symbol)) {
  if (!open(symbol)) return null;
  const steps = opened.get(symbol)!;
  const middle = priceAt(symbol, ms);
  return {
    bid: (middle - 1) * steps.tick,
    ask: (middle + 1) * steps.tick,
    priceDigits: decimals(steps.tick),
    qtyDigits: decimals(steps.step),
    step: steps.step,
  };
}
/** Une transaction toutes les 100 ms. */
const tick = () => Math.floor(now() / 100);

const decimals = (step: number) => Math.max(0, Math.round(-Math.log10(step)));
const minutes = (interval: string) => MINUTES[INTERVALS.findIndex((i) => i === interval)]!;
interface Bar {
  start: number;
  open: number;
  high: number;
  low: number;
  close: number;
  buy: number;
  sell: number;
}
function bar(symbol: string, step: number, n: number): Bar {
  const current = n === Math.floor(now() / step);
  const open = priceAt(symbol, n * step);
  const close = priceAt(symbol, current ? tick() * 100 : (n + 1) * step);
  const wick = Math.round(base(symbol) * 0.00004 * Math.sqrt(step / 1000) * noise(n + 0.5));
  return {
    start: n * step,
    open,
    high: Math.max(open, close) + wick,
    low: Math.min(open, close) - wick,
    close,
    buy: Math.round(noise(n + 0.1) * 900_000),
    sell: Math.round(noise(n + 0.2) * 900_000),
  };
}
/** Barres demandées, avec le VWAP et le CVD du jour. */
function bars(v: GraphRequest, more: (b: Bar, vwap: number, cvd: number) => number[]): number[] {
  const step = minutes(v.interval) * 60_000;
  const current = Math.floor(now() / step);
  const all = v.epoch !== v.anchor;
  const out: number[] = [];
  let [day, volume, notional, cvd] = [-1, 0, 0, 0];
  for (let n = current - COUNT + 1; n <= current; n++) {
    const b = bar(v.symbol, step, n);
    const today = Math.floor(b.start / 86_400_000);
    if (today !== day) [day, volume, notional, cvd] = [today, 0, 0, 0];
    volume += b.buy + b.sell;
    notional += ((b.high + b.low + b.close) / 3) * (b.buy + b.sell);
    cvd += b.buy - b.sell;
    if (all || b.start >= v.from)
      out.push(b.start, b.open, b.high, b.low, b.close, ...more(b, notional / volume, cvd));
  }
  return out;
}
const known = (v: GraphRequest) => [v.anchor, v.epoch === v.anchor ? 0 : 1];
function graph(v: GraphRequest): number[] {
  const p = priceAt(v.symbol, now());
  const none = v.anchor === 0;
  return [
    ...known(v),
    ...bars(v, (b, vwap) => [b.buy, b.sell, 100, none ? NaN : vwap, none ? NaN : p * 0.002]),
  ];
}
function cvd(v: GraphRequest): number[] {
  return [
    ...known(v),
    ...bars(v, (b, _, total) => {
      const d = b.buy - b.sell;
      const sizes = [0.15, 0.25, 0.35, 0.25].map((s) => Math.round(d * s));
      return [d, total, Math.min(0, d) - 60_000, Math.max(0, d) + 60_000, ...sizes];
    }),
  ];
}
function orders(o: OrdersRequest, symbol: string): number[] {
  const out: number[] = [];
  const last = Math.floor(now() / 20_000);
  for (let n = last - 600; n <= last; n++) {
    if (o.epoch === 1 && n < o.after) continue;
    const amount = 60_000 + noise(n) ** 6 * 2_000_000;
    if (amount < o.minimum) continue;
    const ms = n * 20_000;
    const b = bar(symbol, 60_000, Math.floor(ms / 60_000));
    const from = Math.round(b.low + noise(n + 0.4) * (b.high - b.low));
    const buy = noise(n + 0.6) > 0.5;
    const to = noise(n + 0.8) > 0.6 ? from + (buy ? 300 : -300) : from;
    out.push(n, ms, from, to, Math.round((amount / from) * 1e7), buy ? 1 : 0, n);
  }
  return [1, o.epoch === 1 ? 0 : 1, out.length / 7, ...out];
}
function flow(v: FlowRequest): number[] {
  const step = minutes(v.interval) * 60_000;
  const current = Math.floor(now() / step);
  const out: number[] = [];
  let count = 0;
  for (let n = Math.max(current - COUNT, Math.floor(v.from / step)); n <= current; n++) {
    if (v.revision && n < current) continue;
    const b = bar(v.symbol, step, n);
    const first = Math.floor(b.low / v.group);
    const cells = Math.floor(b.high / v.group) - first + 1;
    const rows = Array.from({ length: cells }, (_, i) => {
      const weight = Math.exp(-(((i / cells - 0.5) * 2.6) ** 2)) * 90_000;
      return [noise(n * 7 + i), noise(n * 5 + i + 0.3)].map((x) => Math.round(weight * x * x));
    });
    const volumes = rows.map(([x, y]) => x! + y!);
    const poc = volumes.indexOf(Math.max(...volumes));
    const edge = Math.floor(cells / 4);
    const marks = rows.map(([buy, sell], i) => {
      const up = buy! > 3 * (rows[i - 1]?.[1] ?? Infinity);
      const down = sell! > 3 * (rows[i + 1]?.[0] ?? Infinity);
      const stack = n % 9 === 0 && i >= poc && i < poc + 3 ? 16 : 0;
      return (up ? 1 : 0) + (down ? 2 : 0) + stack;
    });
    const delta = rows.reduce((sum, [x, y]) => sum + x! - y!, 0);
    const flags = 1 + (n % 7 === 0 ? 2 : 0) + (n % 11 === 0 ? 4 : 0);
    out.push(b.start, cells, flags, b.open, b.high, b.low, b.close);
    out.push(Math.min(0, delta) - 40_000, Math.max(0, delta) + 40_000, delta * (n % 13));
    out.push(b.start + 200, b.start + step - 300, poc);
    out.push(Math.max(0, poc - edge), Math.min(cells - 1, poc + edge), first * v.group);
    rows.forEach(([x, y], i) => out.push(x!, y!, 1 + ((x! + y!) % 40), marks[i]!));
    count += 1;
  }
  return [tick(), start - 86_400_000, count, ...out, ...orders(v.orders, v.symbol)];
}
function profile(v: Extract<ViewRequest, { kind: "profile" }>): number[] {
  const p = priceAt(v.symbol, start);
  const group = v.symbol === "BTCUSDT" ? 5000 : 200;
  const rows = Math.min(v.rows, 160);
  const low = Math.floor((p * 0.985) / group) * group;
  const lines = Array.from({ length: rows }, (_, i) => {
    const x = i / rows;
    const shape = Math.exp(-(((x - 0.35) * 6) ** 2)) + 0.7 * Math.exp(-(((x - 0.72) * 8) ** 2));
    const size = (shape + 0.05) * 3_000_000;
    return [noise(i) * size, noise(i + 0.5) * size].map(Math.round);
  });
  const volumes = lines.map(([a, b]) => a! + b!);
  const poc = volumes.indexOf(Math.max(...volumes));
  const [from, to] = v.range ?? [now() - 36_000_000, now()];
  const at = (i: number) => low + i * group;
  const head = [group, from, to, 1, poc, Math.floor(poc * 0.6), Math.min(rows - 1, poc + 30)];
  head.push(at(Math.floor(rows * 0.6)), at(Math.floor(rows * 0.3)));
  head.push(at(rows * 0.45), group * 22, 30, low);
  lines.forEach(([buy, sell], i) => {
    const tpo = Math.ceil((volumes[i]! / volumes[poc]!) * 14);
    head.push(buy!, sell!, 40 + i, tpo, i === poc ? 1 : i === Math.floor(rows * 0.55) ? -1 : 0);
  });
  return head;
}
function marks(v: Extract<ViewRequest, { kind: "marks" }>): number[] {
  const p = priceAt(v.symbol, start);
  const at = (list: number[]) => list.map((x) => Math.round(p * x));
  const today = Math.floor(now() / 86_400_000) * 86_400_000;
  const step = minutes(v.interval) * 60_000;
  const developing: number[] = [];
  for (let ms = today; ms <= now(); ms += step) {
    const slow = Math.floor((ms - today) / 5_400_000) * 5_400_000 + today;
    developing.push(ms, priceAt(v.symbol, slow));
  }
  return [
    ...at([1.002, 1.012, 0.988, 0.996, 1, 1.004, 1.008, 0.993]),
    0,
    ...at([0.99, 1.018, 0.981, 1.006, 0.998, 1.001, 1.01, 0.986]),
    1,
    ...[2, today - 3 * 86_400_000, p * 0.9915, 1, today - 86_400_000, p * 1.0065, 0],
    developing.length / 2,
    ...developing,
  ];
}
/** Bulles le long du prix, et absorptions à quelques extrêmes. */
function dots(d: DotsRequest, symbol: string, middle: (ms: number) => number, bin: number) {
  const step = Math.max(1, d.step) * 1000;
  const group = Math.ceil(d.group / bin) * bin;
  const out: number[] = [];
  const until = now();
  let count = 0;
  for (let n = Math.ceil(d.from / step); d.step > 0 && n * step < until && count < 20_000; n++) {
    const path = [0, 0.25, 0.5, 0.75, 1].map((x) => middle((n + x) * step) / group);
    const spread = 0.3 + noise(n) ** 3 * 2 + (base(symbol) * 0.00004) / group;
    const low = Math.floor(Math.min(...path) - spread * noise(n + 0.2));
    const high = Math.floor(Math.max(...path) + spread * noise(n + 0.4));
    for (let r = low; r <= high && r - low < 60; r++) {
      const size = noise(n * 3.7 + r) ** 5 * 900_000 * d.step;
      const share = noise(n * 1.3 + r * 0.7);
      out.push(
        n * step,
        (r + 0.1 + 0.8 * noise(n * 5.1 + r)) * group,
        size * share,
        size * (1 - share),
      );
      count += 1;
    }
  }
  const found: number[] = [];
  for (let n = Math.ceil(d.from / 60_000); d.strength > 0 && n * 60_000 < until - 20_000; n++) {
    const strength = 1 + noise(n * 1.9) ** 4 * 16;
    if (strength < d.strength) continue;
    const bought = noise(n * 2.3) > 0.5;
    const ms = (n + noise(n * 0.7)) * 60_000;
    const price = middle(ms) * (1 + (bought ? 1 : -1) * 0.00025);
    found.push(ms, price, strength * 400_000, bought ? 1 : 0, strength);
  }
  return [1, group, count, ...out, found.length / 5, ...found];
}
function heat(v: HeatRequest): number[] {
  const bin = v.symbol === "BTCUSDT" ? 100 : 10;
  const step = v.step * 1000;
  const until = now();
  const since = until - 8 * 3_600_000;
  const middle = (ms: number) => priceAt(v.symbol, ms);
  /** Un mur par tranche de prix, posé, retiré puis reposé ; il ne dépend pas du regroupement. */
  const slice = bin * 24;
  const walls = (ms: number, from: number, to: number) => {
    let sum = 0;
    for (let w = Math.floor(from / slice); w * slice < to; w++) {
      const price = (w + 0.9 * noise(w * 1.7)) * slice;
      if (price < from || price >= to) continue;
      const life = Math.floor(ms / (240_000 + 900_000 * noise(w * 2.9)) + noise(w) * 7);
      const strength = noise(w * 3.1 + life * 5.3);
      // Un mur que le prix vient de traverser n'est plus là.
      const crossed = Math.abs(price - middle(ms)) < bin * 3;
      if (strength > 0.45 && !crossed) sum += 6 + 60 * (strength - 0.45) ** 2 * 6;
    }
    return sum;
  };
  const size = (ms: number, price: number) => {
    const row = Math.floor(price / (bin * 2));
    const far = Math.abs(price - middle(ms)) / base(v.symbol);
    const slow = noise(row * 1.3 + Math.floor(ms / 90_000 + noise(row) * 9) * 17);
    const depth = Math.min(1, 0.15 + far * 900);
    return (
      ((0.4 + 1.6 * slow ** 3) * depth * (v.group / bin) ** 0.7 +
        walls(ms, price, price + v.group)) *
      20_000 *
      (1 + far * 30)
    );
  };
  const lines = (ms: number) => {
    const values = Float32Array.from({ length: v.rows }, (_, r) => size(ms, v.low + r * v.group));
    return [...new Float64Array(values.buffer)];
  };
  const columns: number[] = [];
  let count = 0;
  const first = Math.max(Math.ceil(v.from / step), Math.ceil(since / step));
  for (let n = first; n * step < Math.min(v.to, until) && count < 96; n++) {
    const p = Math.round(middle(n * step));
    columns.push(n * step, p - 1, p, 1, ...lines(n * step));
    count += 1;
  }
  const p = Math.round(middle(until));
  const head = [bin, v.group, v.low, v.rows, until - 3_600_000, since, 0, 420, p - 1, p, count];
  return [...head, ...columns, ...lines(until), ...dots(v.dots, v.symbol, middle, bin)];
}
function tape(v: Extract<ViewRequest, { kind: "tape" }>): number[] {
  const out: number[] = [];
  const last = tick();
  for (let id = Math.max(v.after + 1, last - 400); id <= last; id++) {
    const qty = Math.ceil(noise(id) ** 8 * 2_000_000);
    const price = priceAt(v.symbol, id * 100) + Math.round(noise(id + 0.3) * 40);
    out.push(id, id * 100, price, qty, noise(id + 0.7) > 0.5 ? 1 : 0);
  }
  return out;
}
function dom(v: Extract<ViewRequest, { kind: "dom" }>): number[] {
  const bid = priceAt(v.symbol, tick() * 100);
  const ask = bid + 1;
  const floor = (p: number) => Math.floor(p / v.group) * v.group;
  const top = floor(v.top ?? bid + Math.floor(v.rows / 2) * v.group);
  const out = [top, v.group, bid, ask, bid, start, 1];
  const beat = Math.floor(now() / 200);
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
      near ? Math.round(noise(price + beat) * 60_000) : 0,
      near ? Math.round(noise(price - beat) * 60_000) : 0,
    );
  }
  return out;
}

/** Niveaux rechargés : un toutes les vingt minutes environ, le dernier tient encore. */
function hidden(v: Extract<ViewRequest, { kind: "hidden" }>): number[] {
  const until = now();
  const every = 20 * 60_000;
  const last = Math.floor(until / every);
  const first = last - 71;
  // Orvane a été fermé deux heures.
  const [closed, open] = [until - 15 * 3_600_000, until - 13 * 3_600_000];
  const out = [0, last, 2, until - 24 * 3_600_000, closed, open, until];
  for (let n = first; n <= last; n++) {
    const isStanding = n === last;
    if (!isStanding && n <= v.after) continue;
    const from = isStanding ? until - 90_000 : (n + noise(n)) * every;
    if ((from > closed && from < open) || from > until - 10_000) continue;
    const refills = 2 + Math.floor(noise(n * 1.7) ** 2 * 11);
    const buys = noise(n * 2.3) > 0.5;
    const most = Math.round(40_000 + noise(n * 3.1) * 160_000);
    const ratio = 1.5 + noise(n * 4.7) ** 2 * 5;
    const alike = Math.max(1, Math.round(refills * noise(n * 5.3)));
    const score =
      (0.45 * refills) / (refills + 2) +
      0.35 * Math.min(1, (ratio - 1) / 3) +
      (0.2 * (alike - 1)) / Math.max(1, refills - 1);
    const price = priceAt(v.symbol, from) + (buys ? -1 : 1) * Math.round(base(v.symbol) * 0.0001);
    const till = isStanding
      ? until - 2000
      : Math.min(until - 5000, from + 3000 + noise(n * 6.1) * 240_000);
    out.push(isStanding ? 0 : n, from, till, price, buys ? 1 : 0, most, Math.round(most * ratio));
    out.push(refills + 2, refills, Math.round(most * 0.6), alike);
    out.push(isStanding ? 0 : 1 + Math.floor(noise(n * 7.7) * 3), score);
  }
  return out;
}

function content(v: ViewRequest): number[] {
  switch (v.kind) {
    case "graph":
      return graph(v);
    case "cvd":
      return cvd(v);
    case "flow":
      return flow(v);
    case "profile":
      return profile(v);
    case "heat":
      return heat(v);
    case "marks":
      return marks(v);
    case "dots": {
      const middle = (ms: number) => priceAt(v.symbol, ms);
      return dots(v.dots, v.symbol, middle, v.symbol === "BTCUSDT" ? 100 : 10);
    }
    case "hidden":
      return hidden(v);
    case "tape":
      return tape(v);
    case "dom":
      return dom(v);
  }
}
export function frame(views: ViewRequest[]): Float64Array {
  const out: number[] = [replayMs(), Date.now(), rankOf()];
  for (const v of views) {
    const isClosed = isReplay(v.symbol) && !replayMs();
    if (isClosed || !open(v.symbol)) {
      out.push(3, 0, 0);
      continue;
    }
    shown = timeOf(v.symbol);
    const body = content(v);
    // Jamais « LIVE » : la qualité annoncée est « ESTIMÉ », ou « REPLAY ».
    out.push(body.length + 3, isReplay(v.symbol) ? 6 : 4, now(), ...body);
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
    events: Math.floor(Date.now() / 100),
    interruptions: 0,
    lostTrades: 0,
    lostBookUpdates: 0,
    losses: [],
    opened: [],
    markets: [...opened].map(([symbol, steps]) => ({
      symbol,
      recorded: MAIN.some((s) => s === symbol),
      priceStep: steps.tick,
      priceDecimals: decimals(steps.tick),
      qtyStep: steps.step,
      qtyDecimals: decimals(steps.step),
      bookSynced: true,
      bookSequence: Math.floor(Date.now() / 100),
      bookLevels: 120,
      coarse: 1,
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
