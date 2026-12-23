import { describe, expect, it } from "vitest";
import { squarify } from "../screens/treemap";
import {
  bond,
  bondYield,
  cumulative,
  dcf,
  impliedGrowth,
  option,
  outcome,
  profit,
  size,
  statistics,
  type Leg,
} from "./finance";

describe("options", () => {
  it("loi normale", () => {
    expect(cumulative(0)).toBeCloseTo(0.5, 14);
    expect(cumulative(1.96)).toBeCloseTo(0.9750021048517795, 12);
    expect(cumulative(-4)).toBeCloseTo(3.167124183311986e-5, 15);
    expect(cumulative(2.9999) + cumulative(-2.9999)).toBeCloseTo(1, 14);
  });
  it("exemple de Hull : S 42, K 40, r 10 %, σ 20 %, 6 mois", () => {
    const base = { spot: 42, strike: 40, time: 0.5, rate: 0.1, yield: 0, volatility: 0.2 };
    expect(option({ ...base, call: true }).price).toBeCloseTo(4.7594, 4);
    expect(option({ ...base, call: false }).price).toBeCloseTo(0.8086, 4);
  });
  it("grecques égales aux dérivées numériques et parité call-put", () => {
    for (const call of [true, false]) {
      const o = {
        call,
        spot: 100,
        strike: 105,
        time: 0.4,
        rate: 0.03,
        yield: 0.01,
        volatility: 0.35,
      };
      const g = option(o);
      const slope = (key: "spot" | "time" | "volatility" | "rate", h: number) =>
        (option({ ...o, [key]: o[key] + h }).price - option({ ...o, [key]: o[key] - h }).price) /
        (2 * h);
      expect(g.delta).toBeCloseTo(slope("spot", 1e-3), 7);
      expect(g.vega).toBeCloseTo(slope("volatility", 1e-5) / 100, 7);
      expect(g.rho).toBeCloseTo(slope("rate", 1e-5) / 100, 7);
      expect(g.theta).toBeCloseTo(-slope("time", 1e-5) / 365, 7);
      const bent =
        (option({ ...o, spot: 100.01 }).price - 2 * g.price + option({ ...o, spot: 99.99 }).price) /
        1e-4;
      expect(g.gamma).toBeCloseTo(bent, 5);
    }
  });
  const m = { spot: 100, days: 30, rate: 0, yield: 0, multiplier: 1 };
  const leg = (kind: Leg["kind"], quantity: number, strike: number, premium: number): Leg => ({
    kind,
    quantity,
    strike,
    premium,
    volatility: 0.3,
  });
  it("écart haussier 100/110 payé 4 : seuil 104, gain 6, perte 4", () => {
    const o = outcome([leg("call", 1, 100, 6), leg("call", -1, 110, 2)], m);
    expect(o).toMatchObject({ breakevens: [104], best: 6, worst: -4 });
    expect(o.chance).toBeGreaterThan(0.2);
    expect(o.chance).toBeLessThan(0.5);
  });
  it("straddle vendu : deux seuils, perte sans limite", () => {
    const o = outcome([leg("call", -1, 100, 5), leg("put", -1, 100, 5)], m);
    expect(o).toMatchObject({ breakevens: [90, 110], best: 10, worst: -Infinity });
  });
  it("call acheté : seuil au-delà des strikes, action couverte limitée", () => {
    expect(outcome([leg("call", 1, 100, 150)], m).breakevens).toEqual([250]);
    const covered = outcome([leg("stock", 1, 0, 100), leg("call", -1, 110, 3)], m);
    expect(covered).toMatchObject({ breakevens: [97], best: 13, worst: -97 });
    expect(profit([leg("stock", 2, 0, 100)], 105, 0, m)).toBe(10);
  });
});

describe("obligations", () => {
  it("au pair quand le rendement égale le coupon ; deux ans vérifiés à la main", () => {
    expect(
      bond({ face: 100, coupon: 0.05, yield: 0.05, years: 10, frequency: 2 }).price,
    ).toBeCloseTo(100, 10);
    const b = bond({ face: 100, coupon: 0.06, yield: 0.05, years: 2, frequency: 1 });
    // 6/1,05 + 106/1,05² = 5,714286 + 96,145125
    expect(b.price).toBeCloseTo(101.85941, 6);
    expect(b.macaulay).toBeCloseTo((5.7142857 + 2 * 96.1451247) / 101.8594104, 6);
    const near = (y: number) =>
      bond({ face: 100, coupon: 0.06, yield: y, years: 2, frequency: 1 }).price;
    expect(b.dv01).toBeCloseTo((near(0.0499) - near(0.0501)) / 2, 6);
    expect(b.convexity).toBeCloseTo((near(0.051) - 2 * b.price + near(0.049)) / 1e-6 / b.price, 3);
  });
  it("retrouve le rendement", () => {
    const b = { face: 1000, coupon: 0.03, years: 7, frequency: 2 };
    expect(bondYield(b, bond({ ...b, yield: 0.0412 }).price)).toBeCloseTo(0.0412, 10);
    expect(bondYield(b, -5)).toBeNull();
  });
});

it("DCF : un an puis rente, à la main", () => {
  // 110/1,1 = 100 ; rente 110×1,02/0,08 = 1402,5 ; /1,1 = 1275
  const d = dcf({
    flow: 100,
    growth: 0.1,
    years: 1,
    terminal: 0.02,
    discount: 0.1,
    netDebt: 375,
    shares: 10,
  })!;
  expect(d.near).toBeCloseTo(100, 10);
  expect(d.terminal).toBeCloseTo(1275, 10);
  expect(d.perShare).toBeCloseTo(100, 10);
  expect(
    dcf({ flow: 1, growth: 0, years: 5, terminal: 0.1, discount: 0.1, netDebt: 0, shares: 1 }),
  ).toBeNull();
});

it("croissance que suppose un cours : l'actualisation à l'envers", () => {
  const d = {
    ...{ flow: 100, growth: 0.07, years: 10, terminal: 0.02, discount: 0.09 },
    ...{ netDebt: 50, shares: 10 },
  };
  expect(impliedGrowth(d, dcf(d)!.perShare)).toBeCloseTo(0.07, 8);
  // Un flux négatif ou un cours hors de portée n'en suppose aucune.
  expect(impliedGrowth({ ...d, flow: -1 }, 100)).toBeNull();
  expect(impliedGrowth(d, 1e12)).toBeNull();
  expect(impliedGrowth({ ...d, terminal: 0.1 }, 100)).toBeNull();
});

it("taille de position : arrondie sous le risque choisi", () => {
  const r = size({
    capital: 10_000,
    risk: 0.01,
    entry: 100,
    stop: 97,
    target: 109,
    pointValue: 1,
    step: 1,
    fees: 0,
  })!;
  expect(r).toMatchObject({
    long: true,
    quantity: 33,
    loss: 99,
    gain: 297,
    ratio: 3,
    exposure: 3300,
  });
  const short = size({
    capital: 1000,
    risk: 0.05,
    entry: 10,
    stop: 12,
    target: 6,
    pointValue: 5,
    step: 0.1,
    fees: 0,
  })!;
  expect(short.long).toBe(false);
  expect(short.quantity).toBeCloseTo(5, 10);
  expect(short.ratio).toBeCloseTo(2, 10);
  expect(
    size({
      capital: 1000,
      risk: 0.05,
      entry: 10,
      stop: 10,
      target: 6,
      pointValue: 5,
      step: 0.1,
      fees: 1,
    }),
  ).toBeNull();
});

it("statistiques de trades", () => {
  const t = (exit: number, long = true, fees = 0) => ({
    long,
    entry: 100,
    exit,
    quantity: 1,
    stop: long ? 95 : 105,
    fees,
  });
  // +10, −5, −5, +19 : total 19, repli 10, facteur 29/10
  const s = statistics([t(110), t(95), t(105, false), t(120, true, 1)]);
  expect(s).toMatchObject({
    count: 4,
    total: 19,
    winRate: 0.5,
    factor: 2.9,
    drawdown: 10,
    expectancy: 4.75,
  });
  expect(s.averageR).toBeCloseTo((2 - 1 - 1 + 3.8) / 4, 12);
  expect(statistics([]).winRate).toBeNull();
});

it("la carte occupe toute la place, sans chevauchement d'aire", () => {
  const boxes = squarify(
    [5, 3, 1, 1].map((s) => ({ size: s })),
    { x: 0, y: 0, w: 200, h: 100 },
  );
  expect(boxes.reduce((n, b) => n + b.w * b.h, 0)).toBeCloseTo(20_000, 6);
  for (const b of boxes) expect((b.w * b.h) / b.item.size).toBeCloseTo(2000, 6);
});
