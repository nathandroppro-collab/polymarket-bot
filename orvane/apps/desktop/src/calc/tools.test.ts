import { describe, expect, it } from "vitest";
import { option } from "./finance";
import {
  altman,
  breakEven,
  capitalCost,
  expiries,
  forward,
  impliedVolatility,
  isOpen,
  kelly,
  lastOf,
  nextChange,
  nth,
  pivots,
  projection,
  quantile,
  savings,
  taylor,
  valueAtRisk,
  VENUES,
} from "./tools";

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

describe("taux et prix", () => {
  it("inverse de la loi normale", () => {
    expect(quantile(0.975)).toBeCloseTo(1.959963985, 8);
    expect(quantile(0.5)).toBeCloseTo(0, 10);
  });
  it("la volatilité implicite redonne la volatilité de départ", () => {
    const o = {
      call: true,
      spot: 100,
      strike: 120,
      time: 0.25,
      rate: 0.03,
      yield: 0.01,
      volatility: 0.42,
    };
    expect(impliedVolatility(o, option(o).price)).toBeCloseTo(0.42, 9);
    expect(impliedVolatility(o, 101)).toBeNull();
    expect(impliedVolatility({ ...o, time: 0 }, 3)).toBeNull();
  });
  it("prix à terme : 100 à 5 % pendant un an", () =>
    expect(forward(100, 0.05, 1)).toBeCloseTo(105.127109638, 8));
  it("Taylor : 2 + 3 + 0,5 × 1 + 0,5 × 1 = 6 %", () =>
    expect(
      taylor({
        neutral: 0.02,
        inflation: 0.03,
        target: 0.02,
        gap: 0.01,
        weightInflation: 0.5,
        weightGap: 0.5,
      }),
    ).toBeCloseTo(0.06, 12));
});

describe("entreprise", () => {
  it("coût du capital : 0,8 × 9,5 % + 0,2 × 4,125 %", () => {
    const c = capitalCost({
      equity: 800,
      debt: 200,
      riskFree: 0.04,
      beta: 1.1,
      premium: 0.05,
      debtRate: 0.055,
      tax: 0.25,
    });
    expect(c.equityCost).toBeCloseTo(0.095, 12);
    expect(c.total).toBeCloseTo(0.08425, 12);
  });
  it("Z d'Altman : 0,18 + 0,42 + 0,396 + 1,08 + 0,95", () =>
    expect(
      altman({
        assets: 1000,
        workingCapital: 150,
        retained: 300,
        ebit: 120,
        marketCap: 900,
        liabilities: 500,
        sales: 950,
      }).z,
    ).toBeCloseTo(3.026, 12));
});

describe("trading", () => {
  it("pivots pour H 110, B 95, C 104", () => {
    const p = pivots(110, 95, 104);
    expect(p.classic).toEqual([126, 118, 111, 103, 96, 88, 81]);
    expect(p.fibonacci[2]).toBeCloseTo(103 + 0.382 * 15, 12);
    expect(p.camarilla[0]).toBeCloseTo(108.125, 12);
    expect(p.woodie[3]).toBeCloseTo(103.25, 12);
  });
  it("Kelly : 60 % de gains à un contre un donnent 20 %", () => {
    const k = kelly(0.6, 1, 0.2, 0.5);
    expect(k.best).toBeCloseTo(0.2, 12);
    expect(k.expectancy).toBeCloseTo(0.2, 12);
    expect(k.growth).toBeGreaterThan(kelly(0.6, 1, 0.1, 0.5).growth);
    expect(k.growth).toBeGreaterThan(kelly(0.6, 1, 0.3, 0.5).growth);
    expect(k.ruin).toBeGreaterThan(kelly(0.6, 1, 0.1, 0.5).ruin);
    expect(kelly(0.4, 1, 0.1, 0.5).ruin).toBe(1);
  });
  it("au seuil de rentabilité, le résultat net est nul", () => {
    const long = breakEven(true, 100, 0.001, 0.002);
    expect(long * (1 - 0.002) - 100 * 1.001).toBeCloseTo(0, 10);
    const short = breakEven(false, 100, 0.001, 0.002);
    expect(100 * 0.999 - short * 1.002).toBeCloseTo(0, 10);
  });
  it("VaR d'un an à 95 %, volatilité 20 %", () => {
    const v = valueAtRisk(10_000, 0.2, 0, 1, 0.95);
    expect(v.loss).toBeCloseTo(3289.707, 2);
    expect(v.beyond).toBeCloseTo(4125.426, 2);
  });
  it("cône de prix : médiane, symétrie et probabilité de toucher", () => {
    const p = projection(100, 0.08, 0.4, 0.5); // tendance du logarithme nulle
    expect(p.percentile(0.5)).toBeCloseTo(100, 8);
    expect(p.above(100)).toBeCloseTo(0.5, 10);
    // Sans tendance, toucher est deux fois plus probable que finir au-delà.
    expect(p.touch(130)).toBeCloseTo(2 * p.above(130), 8);
    expect(p.touch(80)).toBeCloseTo(2 * (1 - p.above(80)), 8);
    expect(p.touch(100)).toBe(1);
  });
  it("intérêts composés", () => {
    expect(savings(1000, 0, 0.1, 2).map((x) => Math.round(x))).toEqual([1000, 1100, 1210]);
    expect(savings(0, 100, 0, 1)).toEqual([0, 1200]);
  });
});

describe("calendrier", () => {
  it("échéances de décembre 2026", () => {
    expect(day(nth(2026, 11, 5, 3))).toBe("2026-12-18");
    expect(day(nth(2026, 11, 3, 3))).toBe("2026-12-16");
    expect(day(lastOf(2026, 11, 5))).toBe("2026-12-25");
  });
  it("la liste commence aujourd'hui et passe l'année", () => {
    const list = expiries(Date.UTC(2026, 11, 22, 15), 3);
    expect(list.map((e) => `${day(e.ms)} ${e.kind}`).slice(0, 4)).toEqual([
      "2026-12-25 deribit",
      "2027-01-15 options",
      "2027-01-20 vix",
      "2027-01-29 deribit",
    ]);
    expect(list.some((e) => e.kind === "imm" && day(e.ms) === "2027-03-17")).toBe(true);
  });
  it("séances : ouverture, pause, week-end, heure d'été", () => {
    const at = (name: string) => VENUES.find((v) => v.name.startsWith(name))!;
    const ms = (s: string) => Date.parse(s);
    expect(isOpen(at("New York"), ms("2026-12-22T14:29:59Z"))).toBe(false);
    expect(isOpen(at("New York"), ms("2026-12-22T14:30:00Z"))).toBe(true);
    expect(isOpen(at("New York"), ms("2026-07-22T13:30:00Z"))).toBe(true);
    expect(isOpen(at("Tokyo"), ms("2026-12-22T03:00:00Z"))).toBe(false);
    expect(nextChange(at("Tokyo"), ms("2026-12-22T03:00:20Z"))).toBe(ms("2026-12-22T03:30:00Z"));
    // Du vendredi soir au lundi matin.
    expect(nextChange(at("Paris"), ms("2026-12-18T16:30:00Z"))).toBe(ms("2026-12-21T08:00:00Z"));
  });
});
