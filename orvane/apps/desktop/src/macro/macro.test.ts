import { afterEach, describe, expect, it, vi } from "vitest";
import { areaName, findArea, policyArea, sortAreas } from "./areas";
import { RECESSIONS } from "./cycle";
import { decision, decisions, sides } from "./decisions";
import { layer } from "./layers";
import {
  at,
  change,
  combine,
  extend,
  growth,
  joinYears,
  last,
  lastMove,
  outline,
  position,
  rank,
  realRate,
  shift,
  since,
  yearly,
  yearOf,
} from "./math";
import { MEASURES } from "./measures";
import type { Agenda, Question, Series, Source } from "./source";
import { statistics } from "./testData";

// Le moteur n'existe que dans une page ; ces calculs s'en passent.
vi.mock("../backend", () => ({ backend: {} }));
afterEach(() => vi.useRealTimers());

const on = (text: string) => Date.parse(`${text}T00:00:00Z`) / 86_400_000;
const series = (points: Record<string, number>, key = "x"): Series => ({
  key,
  days: Object.keys(points).map(on),
  values: Object.values(points),
});

describe("dates et valeurs", () => {
  const s = series({ "2026-01-31": 2, "2026-02-28": 3, "2026-04-30": 5 });
  it("garde la fin du mois et change d'année", () => {
    expect(shift(on("2026-03-31"), -1)).toBe(on("2026-02-28"));
    expect(shift(on("2024-03-31"), -1)).toBe(on("2024-02-29"));
    // Un chiffre de fin de mois se compare à une autre fin de mois.
    expect(shift(on("2026-04-30"), -3)).toBe(on("2026-01-31"));
    expect(shift(on("2025-02-28"), -12)).toBe(on("2024-02-29"));
    expect(shift(on("2026-01-15"), -2)).toBe(on("2025-11-15"));
    expect(shift(on("2026-12-22"), 1)).toBe(on("2027-01-22"));
    expect(yearOf(on("2026-12-31"))).toBe(2026);
  });
  it("rend la dernière valeur connue ce jour-là", () => {
    expect(rank(s.days, on("2026-01-30"))).toBe(-1);
    expect(at(s, on("2026-01-30"))).toBeNull();
    expect(at(s, on("2026-01-31"))).toBe(2);
    expect(at(s, on("2026-03-15"))).toBe(3);
    expect(at(s, on("2030-01-01"))).toBe(5);
    expect(at(undefined, 0)).toBeNull();
    expect(last(s)).toEqual({ day: on("2026-04-30"), value: 5 });
  });
  it("mesure une variation sur des mois", () => {
    expect(change(s, 2)).toBe(2);
    expect(change(s, 12)).toBeNull();
    expect(growth(s, 3)).toBeCloseTo(150);
    expect(since(s, on("2026-02-01")).values).toEqual([3, 5]);
    expect(position(s, 12)).toBe(1);
    expect(position(series({ "2026-01-31": 4, "2026-02-28": 8, "2026-04-30": 5 }), 12)).toBe(0.25);
  });
  it("ne donne une variation annuelle qu'après un an d'histoire", () => {
    const y = yearly(series({ "2025-01-31": 100, "2025-07-31": 104, "2026-01-31": 110 }));
    expect(y.days).toEqual([on("2026-01-31")]);
    expect(y.values[0]).toBeCloseTo(10);
  });
  it("résume une série longue sans sortir de ses bornes", () => {
    const values = outline(s, 12, 5)!;
    expect(values).toHaveLength(5);
    expect([values[0], values.at(-1)]).toEqual([2, 5]);
    expect(outline(series({ "2026-01-31": 2 }), 12)).toBeNull();
  });
});

describe("séries réunies", () => {
  const a = series({ "2026-01-05": 4, "2026-01-06": 5, "2026-01-08": 6 });
  const b = series({ "2026-01-05": 1, "2026-01-07": 2, "2026-01-08": 3 });
  it("ne calcule un écart qu'aux jours communs", () => {
    const c = combine("écart", [a, b], (x, y) => x - y);
    expect(c.days).toEqual([on("2026-01-05"), on("2026-01-08")]);
    expect(c.values).toEqual([3, 3]);
    expect(combine("écart", [a, undefined], () => 0).days).toEqual([]);
  });
  it("prolonge sans jamais récrire le passé", () => {
    const long = extend(a, series({ "2026-01-08": 99, "2026-01-09": 7 }))!;
    expect(long.values).toEqual([4, 5, 6, 7]);
    expect(extend(undefined, b)).toBe(b);
    expect(extend(a, b)).toBe(a);
  });
  it("remet les années dans l'ordre", () => {
    const y = joinYears(
      [new Map([["x", b]]), new Map([["x", series({ "2025-12-31": 0 })]]), new Map()],
      "x",
    );
    expect(y.values).toEqual([0, 1, 2, 3]);
  });
  it("trouve la dernière décision d'une banque centrale", () => {
    const rate = series({ "2026-09-17": 3.875, "2026-12-10": 4.125, "2026-12-15": 4.125 });
    expect(lastMove(rate)).toEqual({ day: on("2026-12-10"), by: 0.25 });
    expect(lastMove(series({ "2026-12-15": 4 }))).toBeNull();
  });
  it("calcule le taux réel à chaque publication, puis au taux du jour", () => {
    const rate = series({ "2026-09-17": 3.875, "2026-12-10": 4.125 });
    const prices = series({ "2026-08-31": 3, "2026-09-30": 3.4, "2026-10-31": 3.7 });
    const real = realRate(rate, prices);
    // En août, le taux n'est pas encore connu.
    expect(real.days).toEqual([on("2026-09-30"), on("2026-10-31"), on("2026-12-10")]);
    expect(real.values[0]).toBeCloseTo(0.475);
    expect(real.values[2]).toBeCloseTo(0.425);
  });
});

describe("probabilités des décisions", () => {
  const agenda: Agenda = {
    meetings: [{ first: on("2027-01-26"), last: on("2027-01-27"), projections: false }],
    events: [],
  };
  const question = (title: string, prices: number[], ends = "2027-01-28T00:00:00Z"): Question => ({
    ...{ id: title, title, slug: "", ends, volume: 10, volumeDay: 1, liquidity: 5 },
    answers: [
      "50+ bps decrease",
      "25 bps decrease",
      "No change",
      "25 bps increase",
      "50+ bps increase",
    ].map((label, i) => ({
      ...{ label, price: prices[i]!, bid: null, ask: null, day: null, week: 0.01, month: null },
      volume: 0,
    })),
  });
  it("ramène les cinq prix à 100 % et date la réunion", () => {
    const d = decision(
      question("Fed Decision in January?", [0.01, 0.01, 0.15, 0.84, 0.01]),
      agenda,
    )!;
    expect(d.area).toBe("US");
    expect(d.day).toBe(on("2027-01-27"));
    expect(d.odds.reduce((n, p) => n + p, 0)).toBeCloseTo(1);
    const [cut, hold, hike] = sides(d);
    expect(cut).toBeCloseTo(0.02 / 1.02);
    expect(hold).toBeCloseTo(0.15 / 1.02);
    expect(hike).toBeCloseTo(0.85 / 1.02);
    // (−0,01 × 50 − 0,01 × 25 + 0,84 × 25 + 0,01 × 50) / 1,02
    expect(d.expected).toBeCloseTo(20.75 / 1.02);
  });
  it("reconnaît les autres banques et écarte les autres questions", () => {
    const flat = [0, 0.1, 0.8, 0.1, 0];
    const areas = [
      "ECB Interest Rates: February 2027",
      "Bank of Japan Decision in January?",
      "Central Bank of Chile Decision in January?",
      "How many Fed rate hikes in 2027?",
      "Banque inconnue Decision in January?",
    ].map((title) => decision(question(title, flat), agenda)?.area ?? null);
    expect(areas).toEqual(["XM", "JP", "CL", null, null]);
  });
  it("refuse une question illisible plutôt que de deviner", () => {
    expect(decision(question("Fed Decision in March?", [0, 0, 0, 0, 0]))).toBeNull();
    const odd = question("Fed Decision in March?", [0, 0, 1, 0, 0]);
    odd.answers[2]!.label = "Other";
    expect(decision(odd)).toBeNull();
    odd.answers[2]!.label = "75 bps increase";
    expect(decision(odd)).toBeNull();
  });
  it("range les réunions par date", () => {
    const flat = [0, 0, 1, 0, 0];
    const days = decisions([
      question("Fed Decision in March?", flat, "2027-03-17T00:00:00Z"),
      question("Fed Decision in January?", flat),
    ]).map((d) => d.day);
    expect(days).toEqual([on("2027-01-28"), on("2027-03-17")]);
  });
});

describe("zones", () => {
  it("trouve un pays par son code ou son nom, sans accent ni majuscule", () => {
    expect(findArea("JP")).toBe("JP");
    expect(findArea("etats-unis")).toBe("US");
    expect(findArea("Germany")).toBe("DE");
    expect(findArea("zone euro")).toBe("XM");
    expect(findArea("Atlantide")).toBeNull();
    expect(findArea(" ")).toBeNull();
  });
  it("donne aux pays de l'euro le taux de la BCE", () => {
    expect([policyArea("FR"), policyArea("SE"), policyArea("XM")]).toEqual(["XM", "SE", "XM"]);
  });
  it("met les grandes économies en tête", () => {
    expect(sortAreas(["PL", "CL", "US", "XM"], "fr")).toEqual(["US", "XM", "CL", "PL"]);
    expect(areaName("5R", "fr")).toBe("Économies avancées");
  });
  it("compte les récessions comme le NBER", () => {
    expect(RECESSIONS).toHaveLength(9);
    // Sommet en février 2020, creux en avril : mars et avril.
    expect(RECESSIONS.at(-1)).toEqual([on("2020-03-01"), on("2020-04-30")]);
  });
});

describe("couches du globe", () => {
  const source = (kind: "prices" | "policy", all: Record<string, Series>): Source => ({
    ...{ query: { kind }, receivedMs: 1, error: null, pending: false, contents: {}, last: 0 },
    series: new Map(Object.entries(all)),
  });
  const recent = (value: number) => series({ "2026-10-31": value });
  it("teinte selon la valeur et laisse un pays sans chiffre récent en blanc", () => {
    const inflation = MEASURES.find((m) => m.id === "inflation")!;
    const l = layer(inflation, [
      source("prices", {
        FR: recent(1),
        US: recent(4),
        BR: recent(5),
        AR: series({ "2020-01-31": 50 }),
      }),
    ]);
    expect([...l.values.keys()].sort()).toEqual(["BR", "FR", "US"]);
    expect(l.shades.get("FR")).toEqual({ ink: "accent", part: 0 });
    expect(l.shades.get("BR")).toEqual({ ink: "accent", part: 1 });
    expect(l.shades.get("US")!.part).toBeCloseTo(Math.sqrt(0.75));
    // Mi-échelle : un quart de l'écart, puisque la teinte suit la racine.
    expect([l.low, l.middle, l.high]).toEqual([1, 2, 5]);
  });
  it("sépare les signes et centre l'échelle sur zéro", () => {
    const real = MEASURES.find((m) => m.id === "real")!;
    const l = layer(real, [
      source("policy", { US: recent(4), BR: recent(14) }),
      source("prices", { US: recent(6), BR: recent(6) }),
    ]);
    expect(l.shades.get("US")).toEqual({ ink: "sell", part: 0.5 });
    expect(l.shades.get("BR")).toEqual({ ink: "buy", part: 1 });
    expect([l.low, l.middle, l.high]).toEqual([-8, 0, 8]);
  });
});

describe("données de test", () => {
  it("suivent le contrat du moteur : jours croissants, valeurs finies", () => {
    const year = new Date().getUTCFullYear();
    for (const query of [
      { kind: "yields" },
      { kind: "curve", year, real: false },
      { kind: "curve", year: 2010, real: true },
      { kind: "policy" },
      { kind: "prices" },
      { kind: "overnight" },
      { kind: "credit" },
      { kind: "positions" },
      { kind: "world", indicator: "NY.GDP.MKTP.CD" },
    ] as const) {
      const all = statistics(query, 0).data!.series!;
      expect(all.length, query.kind).toBeGreaterThan(3);
      for (const s of all) {
        expect(s.days.length, `${query.kind} ${s.key}`).toBe(s.values.length);
        expect(s.values.every(Number.isFinite)).toBe(true);
        expect(s.days.every((d, i) => i === 0 || d > s.days[i - 1]!)).toBe(true);
      }
    }
  });
  it("ne renvoient pas deux fois la même réponse", () => {
    const page = statistics({ kind: "agenda" }, 0);
    expect(page.data?.agenda?.meetings.length).toBeGreaterThan(4);
    expect(statistics({ kind: "agenda" }, page.receivedMs).data).toBeNull();
  });
});
