import { describe, expect, it, vi } from "vitest";
import { merge } from "./desk";
import { outlook, price, type Plan } from "./plan";
import { costOf, multipleOf, sizeOf, type Finished, type RawAccount } from "./model";

vi.mock("../backend", () => ({ backend: {} }));

const fee = { maker: 0.02, taker: 0.05 };
const at = { price: 100, stop: 98, equity: 10_000, step: 0.01, fee };
const sizing = { mode: "qty", qty: 1.239, amount: 500, risk: 1 } as const;

describe("taille", () => {
  it("rounds down to the step", () => {
    expect(sizeOf(sizing, at)).toBe(1.23);
    expect(sizeOf({ ...sizing, qty: 0.3 }, { ...at, step: 0.1 })).toBe(0.3);
    expect(sizeOf({ ...sizing, mode: "amount" }, { ...at, price: 3 })).toBe(166.66);
    expect(sizeOf({ ...sizing, mode: "amount" }, { ...at, price: null })).toBeNull();
  });
  it("loses exactly the wanted part of the capital at the stop, fees included", () => {
    const qty = sizeOf({ ...sizing, mode: "risk" }, { ...at, step: 1e-6 })!;
    const loss = qty * 2 + (qty * (100 + 98) * 0.05) / 100;
    expect(loss).toBeCloseTo(100, 3);
    // Le même risque avec un stop deux fois plus loin : environ deux fois moins.
    const far = sizeOf({ ...sizing, mode: "risk" }, { ...at, step: 1e-6, stop: 96 })!;
    expect(far / qty).toBeCloseTo(2.099 / 4.098, 3);
    expect(sizeOf({ ...sizing, mode: "risk" }, { ...at, stop: null })).toBeNull();
  });
});

const order: Finished = {
  rank: 1,
  id: 1,
  symbol: "BTCUSDT",
  side: "buy",
  kind: "market",
  origin: "ticket",
  end: "filled",
  sentMs: 0,
  arrivedMs: 100,
  doneMs: 100,
  qty: 2,
  filled: 2,
  passive: 0,
  limit: null,
  stop: null,
  decided: 100,
  arrived: 100.1,
  touch: 100.15,
  average: 100.25,
  fees: 0.1,
};
describe("coût d'un ordre", () => {
  it("adds up from the decision to the last fill", () => {
    const c = costOf(order)!;
    expect(c.delay).toBeCloseTo(10);
    expect(c.spread).toBeCloseTo(5);
    expect(c.depth).toBeCloseTo(10);
    expect(c.fees).toBeCloseTo((0.1 / 200.5) * 10_000);
    expect(c.total).toBeCloseTo(25 + c.fees);
  });
  it("is mirrored for a sale, and negative when waiting paid", () => {
    const sale = costOf({ ...order, side: "sell", average: 100.05, touch: 100.05 })!;
    expect(sale.delay).toBeCloseTo(-10);
    expect(sale.spread).toBeCloseTo(5);
    const passive = costOf({ ...order, kind: "limit", passive: 1, average: 99.9 })!;
    expect(passive.waiting).toBeCloseTo(-20);
    expect(passive.spread + passive.depth).toBe(0);
    expect(costOf({ ...order, filled: 0, average: null })).toBeNull();
  });
});

describe("lecture du compte", () => {
  const line = (rank: number, code = "sent") => ({ rank, ms: rank, code });
  const page = (rank: number, entries: ReturnType<typeof line>[]) =>
    ({ rank, entries, executions: [], finished: [], rounds: [] }) as unknown as RawAccount;
  it("keeps the old lines and adds the new ones", () => {
    const first = { rank: 2, ...merge(null, page(2, [line(1), line(2)])) };
    const next = merge(first, page(3, [line(3)]));
    expect(next.entries.map((e) => e.rank)).toEqual([1, 2, 3]);
    // Rien de neuf : la même liste, pour ne rien redessiner.
    expect(merge({ rank: 3, ...next }, page(3, [])).entries).toBe(next.entries);
  });
  it("forgets everything after a reset or an older engine", () => {
    const known = { rank: 3, ...merge(null, page(3, [line(1), line(2), line(3)])) };
    expect(merge(known, page(5, [line(4, "reset"), line(5)])).entries).toHaveLength(2);
    expect(merge(known, page(2, [line(1), line(2)])).entries).toHaveLength(2);
  });
});

it("measures a trade against its first stop", () => {
  expect(multipleOf({ entry: 100, stop: 98, qty: 3, result: 12 })).toBe(2);
  expect(multipleOf({ entry: 100, stop: null, qty: 3, result: 12 })).toBeNull();
});

const plan: Plan = {
  side: "buy",
  kind: "market",
  limit: 0,
  stop: 0,
  trail: 1,
  guard: { unit: "percent", value: 2 },
  follows: false,
  breakEven: 1,
  targets: [
    { unit: "multiple", value: 2, share: 0.5 },
    { unit: "price", value: 107, share: 0.5 },
  ],
  postOnly: false,
  reduceOnly: false,
};
describe("plan d'un ordre", () => {
  it("prices a purchase and its exits", () => {
    expect(price(plan, 100, 0.1)).toEqual({
      entry: 100,
      limit: null,
      stop: null,
      trail: null,
      exits: {
        stop: 98,
        trail: null,
        breakEven: 102,
        targets: [
          { price: 104, share: 0.5 },
          { price: 107, share: 0.5 },
        ],
      },
    });
  });
  it("mirrors a sale, from its limit price", () => {
    const sale: Plan = { ...plan, side: "sell", kind: "limit", limit: 200, follows: true };
    const x = price(sale, 100, 0.5);
    expect([x.entry, x.exits!.stop, x.exits!.trail, x.exits!.breakEven]).toEqual([
      200, 204, 4, 196,
    ]);
    expect(x.exits!.targets[0]!.price).toBe(192);
  });
  it("puts no exits on an order that only reduces", () => {
    expect(price({ ...plan, reduceOnly: true }, 100, 0.1).exits).toBeNull();
    expect(price({ ...plan, guard: null, targets: [] }, 100, 0.1).exits).toBeNull();
    expect(price({ ...plan, kind: "trailing" }, 100, 0.1).trail).toBe(1);
  });
  it("counts fees in the loss, the gain and the break-even price", () => {
    const x = price(plan, 100, 0.1);
    const o = outlook(plan, x, 10, fee);
    expect(o.amount).toBe(1000);
    expect(o.loss).toBeCloseTo(20 + 0.5 + 0.49);
    // 5 sorties à 104 et 5 à 107, au repos.
    expect(o.gain).toBeCloseTo(20 + 35 - (520 + 535) * 0.0002 - 0.5);
    expect(o.ratio).toBeCloseTo(o.gain! / o.loss!);
    expect(o.even).toBeCloseTo(100.1);
  });
});
