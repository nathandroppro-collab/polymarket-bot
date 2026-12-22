import { describe, expect, it, vi } from "vitest";
import {
  alerts,
  inRecession,
  monthEnd,
  monthIndex,
  monthly,
  normal,
  outlook,
  over,
  probit,
  reachable,
  sahm,
  sampled,
} from "./recession";
import { months, on, series } from "./testing";

vi.mock("../backend", () => ({ backend: {} }));

const month = (text: string) => monthIndex(on(`${text}-01`));
/** Série mensuelle nulle, sauf entre les mois donnés. */
function signal(first: string, end: string, spans: readonly (readonly [string, string])[]) {
  const count = month(end) - month(first) + 1;
  const lit = spans.map(([a, b]) => [month(a), month(b)] as const);
  return months(
    first,
    Array.from({ length: count }, (_, i) =>
      lit.some(([a, b]) => month(first) + i >= a && month(first) + i <= b) ? -1 : 1,
    ),
  );
}
const read = (s: ReturnType<typeof signal>) =>
  alerts(s, (v) => v < 0).map((a) => [monthEnd(a.first), a.result, a.lead] as const);

describe("mois", () => {
  it("compte les mois et retrouve leur dernier jour", () => {
    expect(month("2020-03") - month("2019-12")).toBe(3);
    expect(monthEnd(month("2024-02"))).toBe(on("2024-02-29"));
    expect(monthEnd(month("2026-12"))).toBe(on("2026-12-31"));
  });
  it("fait la moyenne d'un mois, y compris celui qui n'est pas fini", () => {
    const m = monthly(series({ "2026-11-02": 1, "2026-11-30": 3, "2026-12-01": 7 }));
    expect(m.days).toEqual([on("2026-11-30"), on("2026-12-31")]);
    expect(m.values).toEqual([2, 7]);
    expect(monthly(undefined).days).toEqual([]);
  });
  it("prolonge un taux qui ne publie que ses changements", () => {
    const s = sampled(series({ "2026-08-15": 4, "2026-11-10": 5 }), on("2026-12-22"));
    expect(s.values).toEqual([4, 4, 4, 5, 5]);
    expect(over(s, 3).values).toEqual([1, 1]);
    expect(over(s, 3).days[0]).toBe(on("2026-11-30"));
  });
  it("connaît les récessions du NBER au mois près", () => {
    expect(["2020-02", "2020-03", "2020-04", "2020-05"].map((m) => inRecession(month(m)))).toEqual([
      ...[false, true, true, false],
    ]);
  });
});

describe("alertes", () => {
  it("distingue une alerte juste, une fausse et une trop récente", () => {
    const s = signal("1995-01", "2026-11", [
      ["1998-06", "1998-07"],
      ["2000-06", "2001-01"],
      ["2025-06", "2025-08"],
    ]);
    expect(read(s)).toEqual([
      [on("1998-06-30"), "false", null],
      [on("2000-06-30"), "recession", 10],
      // Moins de deux ans : trop tôt pour juger.
      [on("2025-06-30"), "open", null],
    ]);
  });
  it("ne crédite pas un signal né pendant une récession", () => {
    expect(read(signal("2005-01", "2015-01", [["2008-03", "2009-12"]]))).toEqual([
      [on("2008-03-31"), "late", null],
    ]);
  });
  it("réunit deux alertes proches, sauf si une récession les sépare", () => {
    const near = signal("1995-01", "2005-01", [
      ["2000-06", "2000-08"],
      ["2000-12", "2001-01"],
    ]);
    expect(read(near)).toEqual([[on("2000-06-30"), "recession", 10]]);
    // Interrompue en mars 2020, reprise en juillet : la seconde ne prédit plus la première.
    const apart = signal("2015-01", "2023-01", [
      ["2019-08", "2020-02"],
      ["2020-07", "2020-09"],
    ]);
    expect(read(apart)).toEqual([
      [on("2019-08-31"), "recession", 7],
      [on("2020-07-31"), "false", null],
    ]);
  });
  it("garde l'extrême d'une alerte et compte les récessions à sa portée", () => {
    const s = months("2000-01", [1, -0.2, -0.9, -0.4, 1]);
    expect(alerts(s, (v) => v < 0)[0]!.peak).toBe(-0.9);
    expect(reachable(signal("2005-01", "2026-01", []))).toHaveLength(2);
    // Six mois d'histoire avant une récession ne suffisent pas pour l'annoncer.
    expect(reachable(signal("2007-10", "2015-01", []))).toHaveLength(0);
    expect(reachable(months("2000-01", []))).toEqual([]);
  });
});

describe("règle de Sahm", () => {
  it("compare la moyenne de trois mois à son plus bas des douze précédents", () => {
    const s = sahm(months("2024-01", [...Array.from({ length: 14 }, () => 4), 4.3, 4.6, 4.9]));
    expect(s.days.at(-1)).toBe(on("2025-05-31"));
    expect(s.values.at(-1)).toBeCloseTo(0.6);
    expect(s.values.at(-2)).toBeCloseTo(0.3);
  });
  it("supporte un mois jamais publié sans inventer sa valeur", () => {
    const whole = months(
      "2024-01",
      Array.from({ length: 24 }, (_, i) => 4 + i / 100),
    );
    const keep = (_: unknown, i: number) => i !== 20;
    const holed = { ...whole, days: whole.days.filter(keep), values: whole.values.filter(keep) };
    const known = sahm(holed).days;
    // Trois moyennes ont besoin du mois absent.
    expect(sahm(whole).days.filter((d) => !known.includes(d))).toHaveLength(3);
  });
});

describe("modèle", () => {
  it("connaît la loi normale", () => {
    expect(normal(0)).toBeCloseTo(0.5, 7);
    expect(normal(1.959964)).toBeCloseTo(0.975, 6);
    expect(normal(-1)).toBeCloseTo(0.1586553, 6);
  });
  it("retrouve les coefficients qui ont produit les données", () => {
    const [x, y]: [number[], boolean[]] = [[], []];
    for (let v = -2; v <= 3; v += 0.25)
      for (let k = 0; k < 2000; k++) {
        x.push(v);
        // La part de « oui » est exactement la probabilité du modèle, à 1/2000 près.
        y.push((k + 0.5) / 2000 < normal(-0.8 - 0.6 * v));
      }
    const model = probit(x, y)!;
    expect(model.constant).toBeCloseTo(-0.8, 2);
    expect(model.slope).toBeCloseTo(-0.6, 2);
  });
  it("se tait quand les données ne permettent rien", () => {
    const x = Array.from({ length: 100 }, (_, i) => i);
    expect(
      probit(
        x,
        x.map(() => false),
      ),
    ).toBeNull();
    expect(probit([1, 2], [true, false])).toBeNull();
  });
  it("date chaque probabilité du mois estimé, douze mois après la pente", () => {
    const from = month("1962-01");
    const slope = months(
      "1962-01",
      Array.from(
        { length: month("2026-11") - from + 1 },
        (_, i) =>
          // Les deux cas se recouvrent : une séparation parfaite n'a pas de solution.
          (inRecession(from + i + 12) ? 0 : 1.5) + Math.sin(i),
      ),
    );
    const o = outlook(slope, on("2026-12-22"))!;
    expect(o.odds.days.at(-1)).toBe(on("2027-11-30"));
    expect(o.model.slope).toBeLessThan(0);
    // Les deux dernières années ne servent pas à l'ajustement : leur issue n'est pas connue.
    expect(o.model.count).toBe(month("2024-12") - from + 1);
    const at = (text: string) => o.odds.values[o.odds.days.indexOf(on(text))]!;
    expect(at("2008-06-30")).toBeGreaterThan(at("2015-06-30"));
  });
});
