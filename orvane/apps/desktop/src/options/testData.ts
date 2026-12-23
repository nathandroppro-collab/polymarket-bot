/**
 * Options fabriquées pour tester l'interface, avec « ?donnees-de-test » dans l'adresse.
 * L'écran porte en permanence le bandeau « DONNÉES DE TEST ».
 */
import { cumulative } from "../calc/finance";
import { replayMs } from "../replay/testData";
import type { Answers, Contract, Currency, Past, Print, Query, Trades } from "./source";

const DAY = 86_400_000;
const start = Date.now();

/** Suite pseudo-aléatoire reproductible, de 0 à 1. */
function noise(n: number): number {
  const x = Math.sin(n * 91.3458 + 7.77) * 47453.5453;
  return x - Math.floor(x);
}
const base = (c: Currency) => (c === "BTC" ? 100_000 : 4_000);
const step = (c: Currency) => (c === "BTC" ? 2_000 : 100);
const price = (c: Currency, ms: number) =>
  base(c) * (1 + 0.015 * Math.sin(ms / 1.9e7) + 0.004 * Math.sin(ms / 3.1e6));
const EXPIRY_DAYS = [1, 2, 9, 16, 37, 65, 93, 184, 275];
const expiry = (days: number) => Math.floor(start / DAY) * DAY + days * DAY + 8 * 3_600_000;

function contract(c: Currency, days: number, strike: number, call: boolean, now: number): Contract {
  const end = expiry(days);
  const time = (end - now) / (365 * DAY);
  const forward = price(c, now) * (1 + 0.05 * time);
  const x = Math.log(strike / forward);
  const iv = 52 - 14 * x * Math.min(2, 0.3 / Math.sqrt(time)) + 60 * x * x + 4 * noise(days);
  const root = (iv / 100) * Math.sqrt(time);
  const d1 = -x / root + root / 2;
  const value = call
    ? forward * cumulative(d1) - strike * cumulative(d1 - root)
    : strike * cumulative(root - d1) - forward * cumulative(-d1);
  const mark = value / forward;
  const seed = strike / step(c) + days * 13 + (call ? 0.5 : 0);
  const near = Math.exp(-((x * 4) ** 2));
  return {
    name: `${c}-TEST-${days}-${strike}-${call ? "C" : "P"}`,
    expiry: end,
    strike,
    call,
    bid: mark > 0.0004 ? mark * 0.985 : null,
    ask: mark * 1.015 + 0.0001,
    mark,
    iv,
    open: Math.round(3000 * noise(seed) * near * (strike % (step(c) * 5) ? 0.4 : 1.6)),
    volume: Math.round(400 * noise(seed + 0.3) * near),
    forward,
  };
}
const strikes = (c: Currency) =>
  Array.from({ length: 41 }, (_, i) => base(c) + (i - 20) * step(c) * (i % 40 ? 1 : 2));

function print(c: Currency, n: number, order: number): Print[] {
  const ms = n * 20_000;
  const days = EXPIRY_DAYS[Math.floor(noise(n) ** 2 * EXPIRY_DAYS.length)]!;
  const list = strikes(c);
  const middle = Math.floor(list.length / 2 + (noise(n + 0.1) - 0.5) * 18);
  const call = noise(n + 0.2) > 0.46;
  const amount = Math.max(0.1, Math.round(400 * noise(n + 0.3) ** 9 * 10) / 10);
  const legs = noise(n + 0.4) > 0.95 ? 2 : 1;
  const block = legs === 2 && noise(n + 0.5) > 0.4;
  return Array.from({ length: legs }, (_, i) => {
    const o = contract(c, days, list[middle + i * 3]!, call, ms);
    return {
      order: order + i,
      ms,
      name: o.name,
      expiry: o.expiry,
      strike: o.strike,
      call,
      bought: noise(n + 0.6) > 0.48 !== (i === 1),
      price: o.mark * (0.99 + 0.02 * noise(n + 0.7)),
      mark: o.mark,
      amount: block ? 25 + amount : amount,
      iv: o.iv,
      index: price(c, ms),
      block,
      group: legs === 2 ? `TEST-${n}` : null,
      liquidation: legs === 1 && noise(n + 0.8) > 0.995,
    };
  });
}

function trades(c: Currency, after: number, now: number): Trades {
  const prints: Print[] = [];
  const last = Math.floor(now / 20_000);
  // Deux numéros par tranche de vingt secondes : ils ne dépendent pas de l'heure demandée.
  for (let n = Math.floor((now - DAY) / 20_000); n <= last; n++)
    prints.push(...print(c, n, n * 2).filter((p) => p.order > after));
  return { receivedMs: now, error: null, since: now - DAY, last: last * 2 + 1, prints };
}

function past(c: Currency, now: number): Past {
  const today = Math.floor(now / DAY);
  const day = (i: number) => (today - 400 + i) * DAY;
  const eight = 8 * 3_600_000;
  let close = base(c) * 0.7;
  const closes = Array.from({ length: 401 }, (_, i): [number, number] => [
    day(i) + eight,
    (close *= 1 + (noise(i + 0.15) - 0.49) * 0.06),
  ]);
  const level = (n: number) => 50 + 9 * Math.sin(n / 40) + 4 * Math.sin(n / 7) + 2 * noise(n);
  return {
    receivedMs: now,
    error: null,
    closes,
    indexDays: Array.from({ length: 401 }, (_, i) => [day(i), level(i)]),
    indexHours: Array.from({ length: 721 }, (_, i) => [
      now - (720 - i) * 3_600_000,
      level(370 + i / 24),
    ]),
  };
}

export function options(query: Query, replayed: boolean): Answers[keyof Answers] {
  const { currency } = query;
  const now = replayed ? replayMs() : Date.now();
  if (replayed && !now)
    return {
      ...{ receivedMs: 0, error: "REPLAY_CLOSED", index: 0, contracts: [], since: 0, last: 0 },
      ...{ prints: [], indexDays: [], indexHours: [], closes: [] },
    };
  if (query.kind === "past") return past(currency, now);
  if (query.kind === "trades") return trades(currency, query.after, now);
  return {
    receivedMs: now,
    error: null,
    index: price(currency, now),
    contracts: EXPIRY_DAYS.flatMap((d) =>
      strikes(currency).flatMap((k) => [
        contract(currency, d, k, true, now),
        contract(currency, d, k, false, now),
      ]),
    ),
  };
}
