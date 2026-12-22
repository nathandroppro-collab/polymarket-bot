import { describe, expect, it, vi } from "vitest";
import {
  events,
  figure,
  figureName,
  isDaily,
  isFedDecision,
  washington,
  written,
  type Event,
} from "./calendar";
import { previous } from "./previous";
import type { Agenda, Auction, News, Question } from "./source";
import { talk } from "./talks";
import { months, on, series, source } from "./testing";

vi.mock("../backend", () => ({ backend: {} }));

const question = (
  title: string,
  answers: Record<string, number>,
  ends = "2027-01-13T13:30:00Z",
): Question => ({
  ...{ id: title, title, slug: "", ends, volume: 10, volumeDay: 1, liquidity: 5 },
  answers: Object.entries(answers).map(([label, price]) => ({
    ...{ label, price, bid: null, ask: null, day: null, week: null, month: null },
    volume: 0,
  })),
});
const STEPS = { "≤3.2%": 0.2, "3.3%": 0.36, "3.4%": 0.36, "≥3.5%": 0.08 };
const utc = (ms: number) => new Date(ms).toISOString().slice(0, 16);

describe("heure de Washington", () => {
  it("suit l'heure d'hiver, l'heure d'été et le jour du changement", () => {
    expect(utc(washington(on("2026-12-09"), 14 * 60))).toBe("2026-12-09T19:00");
    expect(utc(washington(on("2026-07-29"), 14 * 60))).toBe("2026-07-29T18:00");
    // Passage à l'heure d'été le 8 mars 2026, à l'heure d'hiver le 1er novembre.
    expect(utc(washington(on("2026-03-08"), 8 * 60 + 30))).toBe("2026-03-08T12:30");
    expect(utc(washington(on("2026-11-01"), 8 * 60 + 30))).toBe("2026-11-01T13:30");
  });
  it("garde le jour quand l'heure est inconnue", () => {
    expect(utc(washington(on("2026-12-25"), null))).toBe("2026-12-25T17:00");
  });
});

describe("statistiques lues dans les questions", () => {
  it.each([
    ["Core CPI MoM - December 2026", "core US month", "décembre 2026"],
    ["PPI YoY - December 2026", "producer US year", "décembre 2026"],
    ["Core PCE YoY - November 2026", "spending US year", "novembre 2026"],
    ["December Inflation US - Annual", "inflation US year", "décembre"],
    ["December Inflation US - Monthly", "inflation US month", "décembre"],
    ["December 2026 Inflation Argentina - Annual", "inflation AR year", "décembre 2026"],
    ["U.K. Annual Inflation 2026", "inflation GB year", "2026"],
    ["December Unemployment Rate", "jobless US level", "décembre"],
    ["December 2026 Unemployment Rate - Canada", "jobless CA level", "décembre 2026"],
    ["Sep-Nov Unemployment Rate - U.K.", "jobless GB level", "Sep-Nov"],
    ["Germany GDP growth in Q4 2026?", "growth DE year", "T4 2026"],
    ["Brazil GDP Growth in Q4 2026 (QoQ)?", "growth BR quarter", "T4 2026"],
    ["Canada GDP: October 2026 (MoM)", "growth CA month", "octobre 2026"],
    ["China GDP growth (Y/Y) in Q4 2026?", "growth CN year", "T4 2026"],
    ["China Annual GDP Growth 2026", "growth CN year", "2026"],
  ])("%s", (title, what, period) => {
    const f = figure(question(title, STEPS))!;
    expect(`${f.measure} ${f.area} ${f.basis}`).toBe(what);
    expect(f.period.split("|")[0]).toBe(period);
  });
  it.each([
    "US recession by end of 2026?",
    "How many US births in 2026?",
    "Fear & Greed Index on December 24?",
    "Largest company end of 2027?",
    "Fed Decision in January?",
    // Un pays inconnu n'est pas rattaché aux États-Unis.
    "Atlantis Annual Inflation 2026",
  ])("n'invente rien : %s", (title) => {
    expect(figure(question(title, STEPS))).toBeNull();
  });
  it("écarte des réponses qui ne s'excluent pas", () => {
    expect(
      figure(question("U.K. Annual Inflation 2026", { "2%+": 0.9, "3%+": 0.7, "4%+": 0.3 })),
    ).toBeNull();
    expect(figure(question("U.K. Annual Inflation 2026", { "2%": 0.5, "3%": 0.5 }))).toBeNull();
  });
  it("range les tranches et ramène leur total à 100 %", () => {
    const f = figure(
      question("Argentina Annual Inflation 2026", {
        "30.0-34.9%": 0.8,
        "<20%": 0.01,
        "25-29.9%": 0.16,
        "20-24.9%": 0.01,
        "40%+": 0.02,
        "35-39.9%": 0.06,
      }),
    )!;
    expect(f.buckets.map((b) => b.label)).toEqual([
      ...["<20%", "20-24.9%", "25-29.9%", "30.0-34.9%", "35-39.9%", "40%+"],
    ]);
    expect(f.buckets.reduce((n, b) => n + b.chance, 0)).toBeCloseTo(1);
    const growth = figure(
      question("UK GDP growth in Q4 2026 (QoQ)?", {
        "0.2–0.3%": 0.5,
        "0.0–0.1%": 0.3,
        Negative: 0.2,
      }),
    )!;
    expect(growth.buckets[0]!.label).toBe("Negative");
  });
  it("ne prend l'heure de fermeture que si c'est celle de la publication", () => {
    const closes = (ends: string) => {
      const f = figure(question("PPI YoY - December 2026", STEPS, ends))!;
      return [utc(f.ms).slice(0, f.timed ? 16 : 10), f.timed];
    };
    expect(closes("2026-12-23T13:30:00Z")).toEqual(["2026-12-23T13:30", true]);
    // 23 h 59 à New York tombe le lendemain à Greenwich.
    expect(closes("2027-01-15T04:59:00Z")).toEqual(["2027-01-14", false]);
    expect(closes("2027-04-28T23:59:00Z")).toEqual(["2027-04-28", false]);
    expect(closes("2026-12-25T00:00:00Z")).toEqual(["2026-12-25", false]);
  });
  it("nomme la mesure sans affirmer une base que la question ne donne pas", () => {
    const name = (title: string) => figureName(figure(question(title, STEPS))!).split("|")[0];
    expect(name("Core CPI MoM - December 2026")).toBe(
      "Inflation sous-jacente sur un mois, décembre 2026",
    );
    expect(name("Germany GDP growth in Q4 2026?")).toBe("Croissance du PIB, T4 2026");
    expect(name("December Unemployment Rate")).toBe("Chômage, décembre");
  });
  it("écrit une tranche en français", () => {
    const all = ["≤3.2%", "0.8%+", "30.0-34.9%", "-1.1% to -0.9%", "-0.9 – -0.5%", "Negative"];
    expect(all.map((s) => written(s, "fr"))).toEqual([
      ...["≤ 3,2 %", "≥ 0,8 %", "30,0 à 34,9 %", "-1,1 à -0,9 %", "-0,9 à -0,5 %", "négatif"],
    ]);
    expect(written("2.7% - 2.9%", "fr")).toBe("2,7 à 2,9 %");
    expect(written("0.8%+", "en")).toBe("0.8%+");
  });
});

describe("agenda", () => {
  const event = (day: string, kind: string, title: string, minute: number | null = 600) => ({
    ...{ day: on(day), kind, title, minute, detail: "" },
  });
  const agenda: Agenda = {
    meetings: [
      { first: on("2027-01-26"), last: on("2027-01-27"), projections: false },
      { first: on("2027-03-16"), last: on("2027-03-17"), projections: true },
    ],
    events: [
      event("2027-01-27", "FOMC", "FOMC Meeting", 840),
      event("2027-01-27", "FOMC", "FOMC Press Conference", 870),
      event("2027-01-06", "FOMC", "FOMC Minutes", 840),
      event("2027-01-05", "Speeches", "Speech - Governor Christopher J. Waller"),
      event("2027-01-07", "Testimony", "Testimony - Chairman Kevin M. Warsh"),
      event("2027-01-04", "Stat", "CP - Commercial Paper", 780),
      event("2027-01-04", "Stat", "H.15 - Selected Interest Rates", 975),
      event("2027-01-04", "Stat", "H.10 - Foreign Exchange Rates", 975),
      event("2027-01-01", "Other", "Holiday - New Year's Day", null),
    ],
  };
  const ODDS = { "50+ bps decrease": 0, "25 bps decrease": 0, "No change": 0.2 };
  const fed = question(
    "Fed Decision in January?",
    { ...ODDS, "25 bps increase": 0.8, "50+ bps increase": 0 },
    "2027-01-28T04:59:00Z",
  );
  const boj = question(
    "Bank of Japan Decision in January?",
    { ...ODDS, "No change": 0.9, "25 bps increase": 0.1, "50+ bps increase": 0 },
    "2027-01-22T23:59:00Z",
  );
  const bill: Auction = {
    ...{ day: on("2027-01-11"), settles: null, matures: null, kind: "Note", term: "10-Year" },
    ...{ linked: false, floating: false, reopening: false, offered: 39e9, rate: null },
    ...{ cover: null, indirect: null, direct: null, dealers: null },
  };
  const all = events({
    agenda,
    auctions: [bill, { ...bill, day: on("2026-12-10"), rate: 4.9 }],
    // Une même question peut venir de deux rubriques.
    questions: [fed, boj, fed, question("December Unemployment Rate", STEPS)],
  });
  const title = (e: Event) => e.title.split("|")[0];

  it("réunit les sources par date, sans doublon", () => {
    expect(all.every((e, i) => i === 0 || e.ms >= all[i - 1]!.ms)).toBe(true);
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
    // Une adjudication passée a un taux : elle n'est plus à venir.
    expect(all.filter((e) => e.kind === "auction").map(title)).toEqual([
      "Adjudication du Trésor : 10-Year",
    ]);
    expect(all.filter((e) => e.kind === "figure")).toHaveLength(1);
  });
  it("donne à la décision de la Fed l'avis des parieurs, sans créer un second rendez-vous", () => {
    const own = all.filter(isFedDecision);
    expect(own.map((e) => [utc(e.ms), e.timed])).toEqual([
      ["2027-01-27T19:00", true],
      ["2027-03-17T12:00", false],
    ]);
    expect(own[0]!.expected).toEqual({ text: "hausse|hike", chance: 0.8 });
    expect(own[1]!.expected).toBeUndefined();
    const japan = all.find((e) => e.area === "JP")!;
    expect([title(japan), utc(japan.ms).slice(0, 10), japan.timed]).toEqual([
      ...["Décision de taux", "2027-01-22", false],
    ]);
  });
  it("reconnaît les discours, les publications et les jours fériés", () => {
    const at = (text: string) => all.find((e) => title(e)!.startsWith(text))!;
    expect(at("Discours")).toMatchObject({ kind: "speech", weight: 2 });
    expect(title(at("Discours"))).toBe("Discours : Christopher J. Waller");
    expect(at("Audition").weight).toBe(3);
    expect(at("Jour férié")).toMatchObject({ kind: "holiday", timed: false });
    expect(at("Compte rendu").weight).toBe(3);
    // Seules les publications de chaque jour ouvré sont masquées d'office.
    expect(all.filter(isDaily).map(title)).toEqual([
      ...["Billets de trésorerie", "Taux d'intérêt du jour"],
    ]);
  });
});

describe("dernier chiffre connu", () => {
  const index = (key: string, from: number, by: number) =>
    months(
      "2025-11",
      Array.from({ length: 13 }, (_, i) => from * by ** i),
      key,
    );
  const plain = index("CUUR0000SA0", 320, 1.003);
  const seasonal = index("CUSR0000SA0", 321, 1.002);
  const known = {
    labor: source(
      { kind: "labor" },
      { CUUR0000SA0: plain, CUSR0000SA0: seasonal, LNS14000000: months("2026-11", [4]) },
    ),
    prices: source({ kind: "prices" }, { GB: months("2026-11", [3.1]) }),
    policy: source({ kind: "policy" }, { XM: series({ "2026-12-15": 2.5 }) }),
  };
  const of = (title: string) => {
    const f = figure(question(title, STEPS))!;
    return previous({ kind: "figure", area: f.area, figure: f } as Event, known);
  };
  it("compare un mois à l'indice corrigé et une année à l'indice brut", () => {
    expect(of("December Inflation US - Monthly")!.value).toBeCloseTo(0.2);
    expect(of("December Inflation US - Annual")!.value).toBeCloseTo((1.003 ** 12 - 1) * 100);
    expect(of("December Unemployment Rate")).toEqual({ value: 4, digits: 1 });
    expect(of("U.K. Annual Inflation 2026")).toEqual({ value: 3.1, digits: 1 });
  });
  it("laisse la case vide quand le chiffre manque, même si un voisin existe", () => {
    const holed = {
      ...plain,
      days: plain.days.filter((_, i) => i !== 0),
      values: plain.values.filter((_, i) => i !== 0),
    };
    known.labor = source({ kind: "labor" }, { CUUR0000SA0: holed });
    expect(of("December Inflation US - Annual")).toBeNull();
    expect(of("PPI YoY - December 2026")).toBeNull();
    expect(of("Germany GDP growth in Q4 2026?")).toBeNull();
    expect(of("Canada Annual Inflation 2026")).toBeNull();
  });
  it("donne à un pays de l'euro le taux de la BCE, mais pas à une date sans question", () => {
    const bank = { kind: "bank", area: "FR", expected: { text: "", chance: 1 } } as Event;
    expect(previous(bank, known)).toEqual({ value: 2.5, digits: 2 });
    expect(previous({ kind: "bank", area: "FR" } as Event, known)).toBeNull();
  });
});

describe("discours de la Fed", () => {
  const news = (part: Partial<News>): News => ({
    ...{ date: "Fri, 11 Dec 2026 19:15:00 GMT", kind: "speech", title: "", detail: "", link: "" },
    ...part,
  });
  const at = "https://www.federalreserve.gov/newsevents/";
  it("sépare la personne, le titre et le lieu", () => {
    const t = talk(
      news({
        title: "Cook, Continuous Improvement, and Stability",
        detail: "Speech At the New York Association for Business Economics",
        link: `${at}speech/cook20261211a.htm`,
      }),
    )!;
    expect(t).toMatchObject({
      person: "Cook",
      title: "Continuous Improvement, and Stability",
      detail: "At the New York Association for Business Economics",
      ms: Date.UTC(2026, 11, 11, 19, 15),
    });
  });
  it("corrige une date de 1899 et retrouve un nom absent du titre", () => {
    const t = talk(
      news({
        ...{ kind: "testimony", date: "Sat, 30 Dec 1899 21:30:00 GMT" },
        title: "Regulation, Global Governance Bodies",
        link: `${at}testimony/gibson20240321a.htm`,
      }),
    )!;
    expect(t.person).toBe("Gibson");
    expect(t.title).toBe("Regulation, Global Governance Bodies");
    expect(utc(t.ms)).toBe("2024-03-21T12:00");
  });
  it("écarte un texte sans date et laisse un communiqué sans intervenant", () => {
    expect(talk(news({ date: "", title: "Cook, Remarks" }))).toBeNull();
    const release = talk(news({ kind: "release", title: "Agencies, jointly, extend comments" }))!;
    expect([release.person, release.title]).toEqual(["", "Agencies, jointly, extend comments"]);
  });
});
