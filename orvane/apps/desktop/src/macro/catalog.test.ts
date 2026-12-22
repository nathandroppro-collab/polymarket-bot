import { describe, expect, it, vi } from "vitest";
import { before, CATALOG, FAMILIES, moved, offered, origin, parseCurve } from "./catalog";
import { average, gap, gaps, pace, paces, recent } from "./labor";
import { monthEnds, netLiquidity, scale, total } from "./liquidity";
import { answered, months, on, series } from "./testing";

vi.mock("../backend", () => ({ backend: {} }));

const indicator = (id: string) => CATALOG.find((i) => i.id === id)!;

describe("indicateurs", () => {
  it("ont chacun un nom, une famille et un identifiant à eux", () => {
    expect(new Set(CATALOG.map((i) => i.id)).size).toBe(CATALOG.length);
    for (const i of CATALOG) {
      expect(Object.keys(FAMILIES)).toContain(i.family);
      expect(i.name.length, i.id).toBeGreaterThan(2);
      expect(i.queries.length, i.id).toBeGreaterThan(0);
    }
  });
  it("ne proposent pas deux fois la même mesure pour un pays", () => {
    for (const code of ["US", "FR", "XM"]) {
      const names = offered(code).map((i) => i.name);
      expect(new Set(names).size, code).toBe(names.length);
    }
    const abroad = offered("JP").map((i) => i.id);
    expect(abroad).toContain("inflation");
    expect(abroad).not.toContain("jobs");
    expect(offered("US").map((i) => i.id)).not.toContain("inflation");
  });
  it("trouvent tous leur série américaine dans les réponses du moteur", () => {
    for (const i of offered("US")) {
      const s = i.read(i.queries.map(answered), "US");
      expect(s?.days.length, i.id).toBeGreaterThan(3);
      expect(s!.values.every(Number.isFinite), i.id).toBe(true);
    }
  });
  it("lisent le taux et le bilan de la BCE pour un pays de l'euro", () => {
    const read = (id: string, code: string) => {
      const i = indicator(id);
      return i.read(i.queries.map(answered), code)?.values.at(-1);
    };
    expect(read("policy", "FR")).toBe(read("policy", "XM"));
    expect(read("bank", "FR")).toBe(read("bank", "XM"));
    expect(read("dollar", "FR")).toBe(read("dollar", "XM"));
    expect(read("dollar", "JP")).toBeLessThan(0.05);
  });
  it("varient en % pour un niveau, en points pour un taux", () => {
    const s = months("2025-11", [100, ...Array.from({ length: 11 }, () => 0), 110]);
    expect(moved(indicator("m2"), s, 12)).toBeCloseTo(10);
    expect(moved(indicator("y10"), s, 12)).toBeCloseTo(10);
    expect(moved(indicator("y10"), months("2026-10", [4, 5]), 1)).toBeCloseTo(1);
    expect(moved(indicator("m2"), months("2026-10", [4, 5]), 1)).toBeCloseTo(25);
  });
  it("donnent le palier précédent d'un taux directeur, pas la veille", () => {
    const rate = series({ "2026-09-17": 3.875, "2026-12-10": 4.125, "2026-12-15": 4.125 });
    expect(before(indicator("policy"), rate)).toBe(3.875);
    expect(before(indicator("y10"), rate)).toBe(4.125);
    expect(before(indicator("policy"), series({ "2026-12-15": 4 }))).toBeNull();
  });
  it("se retrouvent dans l'explorateur", () => {
    expect(parseCurve("US|policy")).toMatchObject({ code: "US", indicator: { id: "policy" } });
    expect(parseCurve("XM|inflation")?.code).toBe("XM");
    expect([parseCurve("ZZ|policy"), parseCurve("US|rien"), parseCurve("")]).toEqual([
      ...[null, null, null],
    ]);
  });
  it("suivent le changement de pays quand l'indicateur y existe", () => {
    // L'inflation américaine a sa propre source, mais c'est bien la même mesure.
    expect(parseCurve("US|inflation")?.text).toBe("US|inflation-us");
    expect(parseCurve("JP|inflation-us")?.text).toBe("JP|inflation");
    expect(parseCurve("FR|real-us")?.text).toBe("FR|real");
    expect(parseCurve("JP|m2")).toBeNull();
    for (const code of ["US", "XM", "JP"])
      for (const i of offered(code)) expect(parseCurve(`${code}|${i.id}`)?.indicator).toBe(i);
  });
  it("nomment toutes leurs sources", () => {
    expect(origin(indicator("inflation-us"), "fr")).toBe("BRI, inflation + BLS");
    expect(origin(indicator("real-us"), "en")).toBe("BIS, inflation + BLS + BIS, policy rates");
    expect(origin(indicator("policy"), "fr")).toBe("BRI, taux directeurs");
  });
});

describe("séries mensuelles du BLS", () => {
  const whole = months("2025-08", [100, 101, 102, 103, 104, 105]);
  const keep = (_: unknown, i: number) => i !== 2;
  // Octobre 2025 n'a jamais paru.
  const holed = { ...whole, days: whole.days.filter(keep), values: whole.values.filter(keep) };
  it("ne remplacent jamais un mois absent par son voisin", () => {
    expect(gap(holed, 1, on("2025-11-30"))).toBeNull();
    expect(gap(holed, 2, on("2025-11-30"))).toBe(2);
    expect(pace(holed, 3)).toBeNull();
    expect(pace(holed, 1)).toBeCloseTo((105 / 104 - 1) * 100);
    expect(gaps(holed).days).toEqual(["2025-09-30", "2025-12-31", "2026-01-31"].map(on));
    expect(average(holed, 3).days).toEqual([on("2026-01-31")]);
    expect(average(holed, 3).values[0]).toBeCloseTo(104);
    expect(recent(holed, on("2025-11-30"), 3).map((r) => r.value)).toEqual([101, null, 103]);
  });
  it("ramènent une hausse de quelques mois à un rythme annuel", () => {
    const s = months("2026-01", [100, 101, 102.01, 103.0301]);
    expect(pace(s, 3, { annual: true })).toBeCloseTo((1.01 ** 12 - 1) * 100);
    expect(paces(s, 1).values.every((v) => Math.abs(v - 1) < 1e-9)).toBe(true);
    expect(pace(undefined, 12)).toBeNull();
  });
});

describe("liquidité", () => {
  it("retire du bilan le compte du Trésor et les dépôts du jour", () => {
    const net = netLiquidity(
      series({ "2026-12-09": 6700, "2026-12-16": 6750 }),
      series({ "2026-12-09": 800, "2026-12-16": 924 }),
      // Publié chaque jour : la valeur du mercredi, sinon la dernière connue.
      series({ "2026-12-08": 5, "2026-12-16": 1, "2026-12-17": 99 }),
    );
    expect(net.values).toEqual([5895, 5825]);
    expect(netLiquidity(undefined, undefined, undefined).days).toEqual([]);
    expect(scale(series({ "2026-12-16": 2 }), 1e-3)!.values).toEqual([0.002]);
  });
  it("n'additionne que les mois où toutes les banques ont publié", () => {
    const all = new Map([
      ["US", months("2026-08", [1, 2, 3])],
      ["JP", months("2026-08", [10, 20])],
    ]);
    expect(total(all, ["US", "JP"]).values).toEqual([11, 22]);
    expect(total(all, ["US", "ZZ"]).days).toEqual([]);
  });
  it("ne retient que les mois terminés d'un relevé hebdomadaire", () => {
    const s = series({ "2026-10-28": 1, "2026-11-18": 2, "2026-11-25": 3, "2026-12-16": 4 });
    const m = monthEnds(s);
    expect(m.days).toEqual([on("2026-10-31"), on("2026-11-30")]);
    expect(m.values).toEqual([1, 3]);
  });
});
