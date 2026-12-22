import { describe, expect, it, vi } from "vitest";
import { before, benchmark, family, history, lines } from "./auctions";
import { CONTRACTS, detail, net, placed, shock, sides, step, weekly } from "./contracts";
import type { Auction, Series } from "./source";
import { on, series } from "./testing";

vi.mock("../backend", () => ({ backend: {} }));

/** Un relevé par semaine, finissant le mardi 15 décembre 2026. */
const weeks = (values: readonly number[], key = "x"): Series => ({
  key,
  days: values.map((_, i) => on("2026-12-15") - 7 * (values.length - 1 - i)),
  values: [...values],
});

describe("positions de la CFTC", () => {
  it("suit quarante-deux marchés, chacun une fois", () => {
    expect(CONTRACTS).toHaveLength(42);
    expect(new Set(CONTRACTS.map((c) => c.code)).size).toBe(42);
    expect(CONTRACTS.every((c) => /^[0-9A-Z]{6}$/.test(c.code) && c.name.length > 1)).toBe(true);
    expect(detail("currency")).toContain("manager");
    expect(detail("metal")).toContain("producer");
  });
  it("soustrait les ventes des achats", () => {
    const all = new Map([
      ["088691|fund.long", weeks([100, 132])],
      ["088691|fund.short", weeks([30, 24])],
    ]);
    expect(net(all, "088691", "fund")!.values).toEqual([70, 108]);
    expect(sides(all, "088691", "fund")).toEqual([132, 24]);
    expect(net(all, "088691", "swap")).toBeUndefined();
  });
  it("situe un relevé entre les extrêmes des trois ans qui le précèdent", () => {
    const s = weeks(Array.from({ length: 200 }, (_, i) => i % 40));
    const p = placed(s);
    // Avant trois ans d'histoire, pas de place.
    expect(p.days[0]! - s.days[0]!).toBeGreaterThan(1080);
    expect(p.values.at(-1)).toBeCloseTo(100);
    expect(Math.min(...p.values)).toBe(0);
  });
  it("compare une semaine à une semaine, même avec deux relevés par semaine", () => {
    const s = series({ "2026-12-08": 50, "2026-12-11": 65, "2026-12-15": 80, "2026-12-18": 60 });
    expect(step(s)).toBe(-20);
    expect(weekly(s)).toBe(-5);
    expect(weekly(series({ "2026-12-15": 1 }))).toBeNull();
    expect(step(undefined)).toBeNull();
  });
  it("dit si le mouvement de la semaine sort de l'ordinaire", () => {
    const usual = Array.from({ length: 80 }, (_, i) => (i % 2 ? 10 : 0));
    expect(shock(weeks([...usual, 100]))!).toBeGreaterThan(4);
    expect(Math.abs(shock(weeks(usual))!)).toBeLessThan(1.2);
    expect(shock(weeks([1, 2, 3]))).toBeNull();
  });
});

describe("adjudications", () => {
  const sale = (day: string, term: string, part: Partial<Auction> = {}): Auction => ({
    ...{ day: on(day), settles: null, matures: null, kind: "Note", term },
    ...{ linked: false, floating: false, reopening: false, offered: 39e9, rate: 4 },
    ...{ cover: 2.5, indirect: 0.7, direct: 0.2, dealers: 0.1 },
    ...part,
  });
  it("rattache une réouverture à l'échéance d'origine", () => {
    const terms = [
      "9-Year 10-Month",
      "29-Year 11-Month",
      "10-Year",
      "4-Week",
      "42-Day",
      "1-Year 11-Month",
    ];
    expect(terms.map((term) => benchmark({ term, kind: "" }))).toEqual([
      ...["10Y", "30Y", "10Y", "4W", null, "2Y"],
    ]);
    expect(family(sale("2026-12-01", "10-Year"))).toBe("nominal");
    expect(family(sale("2026-12-01", "4-Week", { kind: "Bill" }))).toBe("bill");
    expect(family(sale("2026-12-01", "10-Year", { linked: true }))).toBe("linked");
    expect(family(sale("2026-12-01", "2-Year", { floating: true }))).toBe("floating");
  });
  const all = [
    sale("2026-12-10", "10-Year", { rate: null, cover: null }),
    ...["2026-10-07", "2026-09-10", "2026-08-06", "2026-07-08"].map((d, i) =>
      sale(d, i % 2 ? "9-Year 11-Month" : "10-Year", { cover: 2.7 - i / 10 }),
    ),
    ...["2026-10-15", "2026-10-08", "2026-10-01"].map((d) => sale(d, "4-Week", { kind: "Bill" })),
    // Une échéance qui n'est plus émise ne reste pas à l'écran.
    ...["2020-03-01", "2020-02-01", "2020-01-01"].map((d) => sale(d, "3-Year")),
  ];
  it("ne compare que des titres semblables, du plus court au plus long", () => {
    expect(lines(all).map((l) => [l.id, l.results.length])).toEqual([
      ["bill|4W", 3],
      ["nominal|10Y", 4],
    ]);
  });
  it("compare un résultat aux seules adjudications qui le précèdent", () => {
    const line = lines(all)[1]!;
    expect(before(line, 0, "cover", 3)).toBeCloseTo(2.5);
    expect(before(line, 1, "cover", 3)).toBeNull();
    const cover = history(line, "cover");
    expect(cover.days).toEqual([...cover.days].sort((a, b) => a - b));
    expect(cover.values.at(-1)).toBe(2.7);
    expect(history(line, "offered", 1e-9).values[0]).toBeCloseTo(39);
    expect(history(undefined, "rate").days).toEqual([]);
  });
});
