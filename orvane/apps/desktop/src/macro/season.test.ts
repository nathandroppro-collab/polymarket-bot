import { describe, expect, it, vi } from "vitest";
import {
  dailyReturns,
  following,
  fullYears,
  meanPath,
  monthDay,
  months,
  path,
  summary,
  weekday,
  YEAR_DAYS,
} from "./season";
import { on, series } from "./testing";

vi.mock("../backend", () => ({ backend: {} }));

/** Une clôture par jour de `first` à `end`. */
function daily(first: string, end: string, value: (day: number) => number) {
  const days = Array.from({ length: on(end) - on(first) + 1 }, (_, i) => on(first) + i);
  return { key: "x", days, values: days.map(value) };
}

describe("rendements d'un mois", () => {
  it("compare deux fins de mois et marque le mois en cours", () => {
    const s = series({
      ...{ "2026-08-20": 90, "2026-08-31": 100, "2026-09-15": 300, "2026-09-30": 110 },
      ...{ "2026-10-30": 99, "2026-11-10": 108.9 },
    });
    expect(months(s).map((m) => [m.year, m.month + 1, Math.round(m.value), m.open])).toEqual([
      [2026, 9, 10, false],
      // Le 30 octobre est un vendredi : le mois est fini.
      [2026, 10, -10, false],
      [2026, 11, 10, true],
    ]);
  });
  it("ne saute pas un mois absent", () => {
    const s = series({ "2026-08-31": 100, "2026-10-31": 200, "2026-11-30": 100 });
    expect(months(s).map((m) => m.month + 1)).toEqual([11]);
    expect(months(undefined)).toEqual([]);
  });
  it("résume une liste de rendements", () => {
    expect(summary([10, -5, 1, 2])).toEqual({
      ...{ count: 4, mean: 2, median: 1.5, up: 0.75, best: 10, worst: -5 },
    });
    expect(summary([])).toBeNull();
  });
});

describe("jours", () => {
  it("connaît le jour de la semaine et du mois", () => {
    // Le 21 décembre 2026 est un lundi.
    expect([
      weekday(on("2026-12-21")),
      weekday(on("2026-12-27")),
      weekday(on("1970-01-01")),
    ]).toEqual([0, 6, 3]);
    expect(monthDay(on("2026-12-31"))).toBe(31);
    expect(dailyReturns(series({ "2026-12-21": 100, "2026-12-22": 103 }))).toEqual([
      { day: on("2026-12-22"), value: expect.closeTo(3) as number },
    ]);
  });
});

describe("parcours d'une année", () => {
  it("part de la dernière clôture de l'année d'avant et comble les jours fermés", () => {
    const s = series({ "2025-12-30": 100, "2026-01-02": 110, "2026-01-05": 121 });
    const p = path(s, 2026)!;
    expect(p).toHaveLength(YEAR_DAYS);
    expect(p.slice(0, 6).map((v) => v && Math.round(v))).toEqual([0, 10, 10, 10, 21, null]);
  });
  it("n'invente pas un départ quand l'histoire commence en cours d'année", () => {
    expect(path(series({ "2026-03-01": 100, "2026-04-01": 120 }), 2026)).toBeNull();
    expect(path(series({ "2025-12-31": 100, "2026-03-01": 120 }), 2026)).toBeNull();
  });
  it("aligne les années bissextiles sur les autres", () => {
    const s = daily("2023-12-31", "2025-12-31", (d) => d);
    const [leap, plain] = [path(s, 2024)!, path(s, 2025)!];
    const place = (y: number, text: string, p: (number | null)[]) =>
      (p[Math.floor(on(text) - on(`${y}-01-01`)) - (y === 2024 ? 1 : 0)]! / 100 + 1) *
      on(`${y - 1}-12-31`);
    expect(place(2024, "2024-12-31", leap)).toBeCloseTo(on("2024-12-31"));
    expect(place(2025, "2025-12-31", plain)).toBeCloseTo(on("2025-12-31"));
  });
  it("ne moyenne que des années entières, par leurs logarithmes", () => {
    const s = daily("2022-06-01", "2026-06-30", (d) =>
      d < on("2024-01-01") ? 100 : d < on("2025-01-01") ? 400 : 100,
    );
    expect(fullYears(s)).toEqual([2023, 2024, 2025]);
    // +300 % puis −75 % : en moyenne, rien.
    const mean = meanPath(s, [2024, 2025]);
    expect(mean).toHaveLength(YEAR_DAYS);
    expect(mean[100]).toBeCloseTo(0);
  });
});

describe("ce qui a suivi la même date", () => {
  it("prend les années passées, sans l'année en cours", () => {
    const value = (d: number) => (d < on("2024-01-05") ? 100 : d < on("2025-01-05") ? 120 : 90);
    const s = daily("2022-12-01", "2026-12-21", value);
    const all = following(s, on("2026-12-22"), 30);
    expect(all.map((y) => y.year)).toEqual([2025, 2024, 2023, 2022]);
    expect(all.map((y) => Math.round(y.value))).toEqual([0, -25, 20, 0]);
  });
  it("attend que la période soit finie", () => {
    const s = daily("2024-01-01", "2026-12-21", () => 100);
    // Un an après le 22 décembre 2025 n'est pas encore connu.
    expect(following(s, on("2026-12-22"), 365).map((y) => y.year)).toEqual([2024]);
    expect(following(undefined, 0, 30)).toEqual([]);
  });
});
