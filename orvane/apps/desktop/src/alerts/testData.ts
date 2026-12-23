/**
 * Moteur d'alertes fabriqué pour tester l'interface, avec « ?donnees-de-test » dans l'adresse.
 * L'écran porte en permanence le bandeau « DONNÉES DE TEST ».
 */
import { INTERVALS, MINUTES } from "../market/instruments";
import { lastOf } from "../pairs/testData";
import {
  fresh,
  MEASURES,
  type Alert,
  type Bar,
  type Compare,
  type Condition,
  type Fired,
  type Hit,
  type RawWatched,
  type Tested,
  type Watched,
} from "./model";

function noise(n: number): number {
  const x = Math.sin(n * 43.117 + 5.31) * 43758.5453;
  return x - Math.floor(x);
}
const HOUR = 3_600_000;
const start = Date.now();

const priceOf = (symbol: string) => lastOf(symbol) ?? 100;
/** Clôtures fabriquées, de la plus ancienne à `last`. */
function walk(last: number, count: number, seed: number): number[] {
  const out = [last];
  for (let i = 1; i < count; i++) out.push(out.at(-1)! * (1 - (noise(seed + i) - 0.499) * 0.012));
  return out.reverse();
}
function barsOf(last: number, end: number, minutes: number, seed: number): Bar[] {
  const closes = walk(last, 61, seed);
  const step = minutes * 60_000;
  const first = Math.floor(end / step) * step - 59 * step;
  return closes.slice(1).map((close, i) => {
    const open = closes[i]!;
    const wide = Math.abs(open - close) + last * 0.002 * noise(seed + i + 0.5);
    return [
      first + i * step,
      open,
      Math.max(open, close) + wide * 0.4,
      Math.min(open, close) - wide * 0.4,
      close,
    ];
  });
}
function valueOf(c: Condition): number {
  if (c.measure === "price") return priceOf(c.symbol);
  if (c.measure === "fed") return 51_840;
  const { usual } = MEASURES[c.measure];
  return usual * (0.35 + 0.2 * noise(c.symbol.length + c.measure.length)) + 0.2;
}
const meets = (compare: Compare, v: number, wanted: number) =>
  compare === "above" ? v > wanted : compare === "below" ? v < wanted : false;

const list: Watched[] = [];
const fired: Fired[] = [];
let rank = 0;

function add(alert: Alert, firedMs: number | null): Watched {
  const values = alert.conditions.map(valueOf);
  const done = !alert.enabled && firedMs !== null && alert.repeat === null;
  const kept: Watched = {
    ...alert,
    state: alert.enabled ? "watching" : done ? "done" : "paused",
    values,
    met: alert.conditions.map((c, i) => meets(c.compare, values[i]!, c.value)),
    firedMs,
  };
  const at = list.findIndex((a) => a.id === alert.id);
  if (at < 0) list.push(kept);
  else list[at] = kept;
  return kept;
}
function fire(a: Watched, ms: number, later: number | null): void {
  const symbol = a.conditions.find((c) => c.measure !== "fed")?.symbol;
  const price = symbol ? priceOf(symbol) * (1 - ((start - ms) / HOUR) * 0.0004) : null;
  rank += 1;
  const { name, sound, desktop, conditions } = a;
  // Avant l'ouverture, chaque seuil avait été dépassé de peu.
  const past = conditions.map((c) => c.value * 1.04 || 0.21);
  const values = later === null ? a.values : past;
  const interval = conditions.find((c) => MEASURES[c.measure].interval)?.interval ?? "5m";
  const bars =
    price === null ? [] : barsOf(price, ms, MINUTES[INTERVALS.indexOf(interval)]!, rank * 100);
  fired.push({
    ...{ id: rank, rank, alert: a.id, name, ms, sound, desktop, conditions, values },
    ...{ price, later, interval, bars },
  });
  a.firedMs = ms;
}

const example = (
  id: number,
  name: string,
  conditions: Condition[],
  more: Partial<Alert> = {},
): Alert => ({
  ...{ id, name, conditions, enabled: true, all: true, repeat: null, expires: null },
  ...{ sound: true, desktop: false },
  ...more,
});
const wall = Math.round((priceOf("BTCUSDT") * 1.02) / 500) * 500;
add(example(1, "BTC, sommet de la semaine", [{ ...fresh("BTCUSDT"), value: wall }]), null);
add(
  example(
    2,
    "Or en surchauffe",
    [
      { ...fresh("XAU-USDT-SWAP", "rsi"), value: 72 },
      { ...fresh("XAU-USDT-SWAP", "vwap"), value: 0.8 },
    ],
    { repeat: 240, desktop: true, expires: start + 168 * HOUR },
  ),
  start - 5 * HOUR,
);
add(
  example(
    3,
    "Vague de liquidations",
    [
      { ...fresh("BTC-USDT-SWAP", "liquidated"), value: 2_000_000 },
      { ...fresh("ETH-USDT-SWAP", "liquidated"), value: 1_500_000 },
    ],
    { all: false, repeat: 60 },
  ),
  start - 26 * HOUR,
);
add(example(4, "Décision de la Fed", [fresh("BTCUSDT", "fed")]), null);
add(
  example(5, "SOL, cassure", [{ ...fresh("SOLUSDT", "top"), interval: "4h" }], { enabled: false }),
  start - 49 * HOUR,
);
for (const [id, hours, later] of [
  [5, 49, 1.36],
  [3, 26, -0.42],
  [2, 21, 0.08],
  [3, 9, 0.55],
  [2, 5, -0.11],
] as const)
  fire(
    list.find((a) => a.id === id)!,
    start - hours * HOUR,
    later,
  );

export async function ask(after: number, wait: boolean): Promise<RawWatched> {
  if (wait)
    for (let i = 0; i < 125 && rank === after; i++)
      await new Promise((resolve) => setTimeout(resolve, 200));
  for (const a of list) {
    if (a.state !== "watching") continue;
    const was = a.all ? a.met.every(Boolean) : a.met.some(Boolean);
    const values = a.conditions.map(valueOf);
    const met = a.conditions.map((c, i) => meets(c.compare, values[i]!, c.value));
    Object.assign(a, { values, met });
    const is = a.all ? met.every(Boolean) : met.some(Boolean);
    if (!is || (was && a.firedMs !== null)) continue;
    fire(a, Date.now(), null);
    if (a.repeat === null) Object.assign(a, { state: "done", enabled: false });
  }
  return {
    start,
    rank,
    alerts: list.map((a) => ({ ...a })),
    fired: fired.filter((f) => f.rank > after),
    error: null,
  };
}
export function save(alert: Alert): number {
  if (!alert.name.trim()) throw new Error("ALERT_NAME");
  if (alert.conditions.some((c) => c.measure === "order" && c.value < 10_000))
    throw new Error("ALERT_SMALL");
  const id = alert.id || Math.max(0, ...list.map((a) => a.id)) + 1;
  const kept = add({ ...alert, id }, null);
  // Le vrai moteur juge à la lecture suivante.
  kept.met = kept.met.map(() => false);
  return id;
}
export function remove(id: number): void {
  const at = list.findIndex((a) => a.id === id);
  if (at < 0) throw new Error("ALERT_UNKNOWN");
  list.splice(at, 1);
}

export function test(alert: Alert): Tested {
  const past = alert.conditions.filter((c) => !MEASURES[c.measure].live);
  const blind = alert.conditions.flatMap((c, i) => (MEASURES[c.measure].live ? [i] : []));
  const interval =
    past
      .filter((c) => MEASURES[c.measure].interval)
      .map((c) => c.interval)
      .sort((a, b) => INTERVALS.indexOf(a) - INTERVALS.indexOf(b))[0] ?? "1h";
  const step = MINUTES[INTERVALS.indexOf(interval)]! * 60_000;
  const first = past[0];
  const values = first ? walk(priceOf(first.symbol), 900, 7) : [];
  const end = Math.floor(start / step) * step;
  const closes = values.map((v, i) => [end - (values.length - 1 - i) * step, v] as const);
  const hits: Hit[] = [];
  const isMet = (i: number) =>
    past.every((c) =>
      c.measure === "price" ? meets(c.compare, values[i]!, c.value) : noise(i * 3.7) > 0.985,
    );
  if (!(alert.all && blind.length))
    for (let i = 1; i < closes.length; i++) {
      if (!isMet(i) || isMet(i - 1)) continue;
      const [ms, price] = closes[i]!;
      const after = [1, 4, 24].map((h) => {
        const later = closes[i + Math.max(1, Math.round((h * HOUR) / step))];
        return later ? (later[1] / price - 1) * 100 : null;
      });
      hits.push({ ms, price, after });
    }
  return {
    interval,
    fromMs: closes[0]?.[0] ?? 0,
    toMs: closes.at(-1)?.[0] ?? 0,
    closes,
    hits,
    blind,
  };
}
