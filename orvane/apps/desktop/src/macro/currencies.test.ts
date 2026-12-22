import { describe, expect, it, vi } from "vitest";
import {
  areaOf,
  basket,
  before,
  cross,
  decimals,
  forward,
  G10,
  inDollars,
  moved,
  pip,
  QUOTED,
  strength,
  strengths,
  usual,
  volatilities,
  volatility,
  worstFall,
} from "./currencies";
import { answered, months, on, series } from "./testing";

vi.mock("../backend", () => ({ backend: {} }));

const quotes = new Map(
  [
    series({ "2026-12-17": 1.07, "2026-12-18": 1.07 }, "EUR"),
    series({ "2026-12-17": 0.00625, "2026-12-18": 0.0062 }, "JPY"),
    series({ "2026-12-17": 125, "2026-12-18": 126 }, "broad"),
  ].map((s) => [s.key, s]),
);

describe("paires", () => {
  it("suit l'ordre d'usage des marchés", () => {
    expect(usual("USD", "EUR").join("")).toBe("EURUSD");
    expect(usual("JPY", "USD").join("")).toBe("USDJPY");
    expect(usual("EUR", "GBP").join("")).toBe("EURGBP");
    expect(usual("JPY", "SEK").join("")).toBe("SEKJPY");
    expect(usual("CHF", "CAD").join("")).toBe("CADCHF");
  });
  it("calcule un taux croisé par le dollar, sans prendre un indice pour une monnaie", () => {
    const all = inDollars(quotes);
    expect([...all.keys()].sort()).toEqual(["EUR", "JPY", "USD"]);
    expect(cross(all, "EUR", "JPY").values[0]).toBeCloseTo(171.2);
    expect(cross(all, "USD", "JPY").values[1]).toBeCloseTo(161.29, 2);
    expect(cross(all, "EUR", "ZZZ").days).toEqual([]);
  });
  it("cote toutes les monnaies annoncées", () => {
    const real = answered({ kind: "currencies" }).series;
    for (const code of [...G10, "CNY", "MXN"]) expect(QUOTED).toContain(code);
    for (const code of G10.slice(1)) expect(real.has(code), code).toBe(true);
    expect(new Set(QUOTED).size).toBe(QUOTED.length);
  });
  it("garde cinq chiffres utiles", () => {
    expect([1333.9, 161.67, 20.064, 1.0693, 0.0062].map(decimals)).toEqual([1, 2, 3, 4, 5]);
    expect([pip(1.07), pip(161)]).toEqual([0.0001, 0.01]);
  });
  it("trouve la banque centrale d'une monnaie", () => {
    expect(["EUR", "USD", "JPY", "GBP", "CHF"].map(areaOf)).toEqual(["XM", "US", "JP", "GB", "CH"]);
    expect(areaOf("ZZZ")).toBeNull();
  });
});

describe("variations", () => {
  const end = on("2026-12-18");
  it("compare au jour d'usage", () => {
    expect(before("day", end)).toBe(end - 1);
    expect(before("week", end)).toBe(end - 7);
    expect(before("year", end)).toBe(on("2025-12-31"));
    expect(before("3", end)).toBe(on("2026-09-18"));
  });
  it("reste vide si la série commence trop tard", () => {
    const s = series({ "2026-12-11": 1, "2026-12-18": 1.1 });
    expect(moved(s, "week", end)).toBeCloseTo(10);
    expect(moved(s, "1", end)).toBeNull();
    expect(moved(undefined, "day", end)).toBeNull();
  });
});

describe("force d'une monnaie", () => {
  it("est la même quelle que soit la monnaie de compte", () => {
    // Le yen perd la moitié de sa valeur : les deux autres montent d'autant contre lui.
    const [a, b, c] = strength([0, 0, -50]);
    expect(a).toBeCloseTo((2 ** 0.5 - 1) * 100);
    expect(b).toBeCloseTo(a!);
    expect(c).toBeCloseTo(-50);
    const other = strength([100, 100, 0]);
    expect(other[2]).toBeCloseTo(c!);
    expect(strength([1, null, 2])[1]).toBeNull();
    expect(strength([1])).toEqual([null]);
  });
  it("se suit dans le temps depuis 1", () => {
    const all = inDollars(quotes);
    const s = strengths(all, ["EUR", "USD", "JPY"]);
    expect([...s.values()].map((x) => x.values[0])).toEqual([1, 1, 1]);
    const product = [...s.values()].reduce((n, x) => n * x.values[1]!, 1);
    expect(product).toBeCloseTo(1);
    expect(s.get("JPY")!.values[1]).toBeCloseTo(0.0062 / 0.00625);
    expect(strengths(all, ["EUR", "ZZZ"]).size).toBe(0);
  });
});

describe("volatilité", () => {
  it("annualise l'écart type des rendements, au dernier jour comme à chaque jour", () => {
    const values = Array.from({ length: 80 }, (_, i) => 100 * Math.exp(0.01 * Math.sin(i * 1.7)));
    const s = { key: "x", days: values.map((_, i) => i), values };
    const all = volatilities(s, 30);
    expect(all.days[0]).toBe(30);
    expect(all.values.at(-1)).toBeCloseTo(volatility(s, 30)!, 8);
    const early = { ...s, days: s.days.slice(0, 41), values: values.slice(0, 41) };
    expect(all.values[10]).toBeCloseTo(volatility(early, 30)!, 8);
    // Une hausse et une baisse de 1 % en alternance.
    const swing = Array.from({ length: 31 }, (_, i) => (i % 2 ? Math.exp(0.01) : 1));
    expect(volatility({ key: "", days: swing.map((_, i) => i), values: swing }, 30)).toBeCloseTo(
      Math.sqrt((30 / 29) * 252) * 1,
      6,
    );
    expect(volatility(s, 200)).toBeNull();
  });
});

describe("portage", () => {
  it("rend égaux un prêt dans une monnaie et un emprunt dans l'autre", () => {
    const price = forward(1.07, 2.5, 4.125, 1);
    expect(price).toBeCloseTo((1.07 * 1.04125) / 1.025);
    expect((1 * 1.025 * price) / 1.04125).toBeCloseTo(1.07);
    expect(forward(1.07, 3, 3, 0.5)).toBeCloseTo(1.07);
  });
  it("achète les taux hauts, vend les taux bas et touche les intérêts", () => {
    const flat = (key: string) => [key, months("2025-12", [1, 1, 1, 1], key)] as const;
    const all = new Map(["AAA", "BBB", "CCC", "DDD"].map(flat));
    const RATES: Record<string, number> = { AAA: 12, BBB: 6, CCC: 3, DDD: 0 };
    const b = basket(all, (c) => series({ "2020-01-01": RATES[c]! }), [...all.keys()], 1)!;
    expect([b.bought, b.sold]).toEqual([["AAA"], ["DDD"]]);
    // Cours fixes : il ne reste que l'intérêt, 12 % par an au prorata des jours.
    expect(b.series.days.at(-1)).toBe(on("2026-03-31"));
    expect(b.series.values.at(-1)).toBeCloseTo(
      100 * (1 + (0.12 * 31) / 365) * (1 + (0.12 * 28) / 365) * (1 + (0.12 * 31) / 365),
    );
    expect(basket(all, () => undefined, [...all.keys()], 1)).toBeNull();
  });
  it("mesure la pire baisse depuis un sommet", () => {
    expect(worstFall(months("2025-01", [100, 120, 90, 130, 117]))).toBeCloseTo(-25);
    expect(worstFall(months("2025-01", [1, 2, 3]))).toBe(0);
  });
});
