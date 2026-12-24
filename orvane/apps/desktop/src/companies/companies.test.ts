import { describe, expect, test, vi } from "vitest";
import type { Company, Filing, Line } from "../macro/source";
import { answered, on } from "../macro/testing";
import {
  at,
  growth,
  pace,
  piotroski,
  RATIOS,
  recent,
  recentTax,
  score,
  solidity,
  splitName,
  streaks,
  valuation,
  type Values,
} from "./book";
import { announced, expected, momentOf } from "./agenda";
import { parseShared } from "./chosen";
import { dealsOf, familyOf, formName, itemsOf, linkOf, nextRelease, releaseOf } from "./filings";
import { industryOf } from "./industries";
import { labelOf } from "./labels";
import { FIELD_IDS, median, PRESETS, sectors, sheets } from "./market";
import { match, parseRules, writeRules } from "../screens/rules";
import { findCompany, parseList, peersOf, searchCompanies } from "./list";

vi.mock("../backend", () => ({ backend: {} }));

const YEARS = ["2023-12-31", "2024-12-31", "2025-12-31"].map(on);
const QUARTERS = ["2024-12-31", "2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31"].map(on);
/** Une société dont on ne donne que les postes utiles : [par exercice, par trimestre]. */
const made = (book: Record<string, readonly [Values, Values?]>, more: Partial<Company> = {}) => {
  const lines: Record<string, Line> = {};
  for (const [key, [years, quarters]] of Object.entries(book))
    lines[key] = { years: [...years], quarters: [...(quarters ?? QUARTERS.map(() => null))] };
  return {
    ...answered({ kind: "company", cik: 1 }).contents.company!,
    ...{ years: YEARS, quarters: QUARTERS, lines, splits: [], shares: null, filings: [], ...more },
  };
};

describe("comptes", () => {
  test("un poste absent se calcule quand les autres le permettent", () => {
    const c = made({
      ...{ revenue: [[100, 110, 120]], cost: [[60, 66, 70]], pretax: [[20, 22, 25]] },
      ...{ interest: [[2, 2, 3]], operations: [[30, 33, 36]], capex: [[10, null, 12]] },
      ...{ longDebt: [[50, 50, 40]], cash: [[5, 5, 5]], securities: [[null, 10, 15]] },
      ...{ everything: [[200, 210, 220]], equity: [[80, 90, 100]], selling: [[4, 4, null]] },
    });
    const last = (key: string) => at(c, key, "years", 2);
    expect([last("gross"), last("operating"), last("free")]).toEqual([50, 28, 24]);
    expect([last("debt"), last("netDebt"), last("liabilities")]).toEqual([40, 20, 120]);
    // Sans investissement connu, la trésorerie libre ne l'est pas non plus.
    expect(at(c, "free", "years", 1)).toBeNull();
    expect([at(c, "overhead", "years", 1), last("overhead"), last("ebitda")]).toEqual([
      4,
      null,
      null,
    ]);
  });
  test("une banque n'a ni résultat opérationnel deviné, ni EBITDA", () => {
    const bank = {
      ...{ pretax: [[60, 60, 70]], interest: [[90, 90, 95]], depreciation: [[5, 5, 5]] },
      ...{ revenue: [[150, 160, 170]], longDebt: [[300, 300, 300]] },
    } satisfies Record<string, readonly [Values]>;
    const c = made({ ...bank, deposits: [[900, 950, 999]] });
    expect([at(c, "operating", "years", 2), at(c, "ebitda", "years", 2)]).toEqual([null, null]);
    expect(RATIOS.burden(c, 2)).toBeNull();
    // La même sans dépôts : une société ordinaire.
    expect(at(made(bank), "operating", "years", 2)).toBe(165);
  });
  test("douze derniers mois, ou le dernier exercice", () => {
    const c = made({
      revenue: [
        [90, 100, 118],
        [26, 27, 29, 30, 32],
      ],
      net: [
        [9, 10, 12],
        [2, null, 3, 3, 4],
      ],
      equity: [
        [50, 60, 70],
        [60, null, null, null, 75],
      ],
    });
    // Un trimestre manque au résultat : l'exercice complet le remplace.
    expect([recent(c, "revenue"), recent(c, "net"), recent(c, "equity")]).toEqual([118, 12, 75]);
    const gap = {
      ...c,
      quarters: [...QUARTERS.slice(0, 2), on("2025-06-30"), on("2025-09-30"), on("2026-12-31")],
    };
    expect(recent(gap, "revenue")).toBe(118);
  });
  test("croissance d'une année sur l'autre, sans comparer deux périodes éloignées", () => {
    const c = made({
      revenue: [
        [80, 100, 125],
        [20, 21, 22, 23, 25],
      ],
      net: [[-5, 5, 10]],
    });
    expect([growth(c, "revenue", "years", 2), growth(c, "revenue", "quarters", 4)]).toEqual([
      25, 25,
    ]);
    expect(growth(c, "revenue", "quarters", 3)).toBeNull();
    // Partir d'une perte n'a pas de sens.
    expect([growth(c, "net", "years", 1), growth(c, "net", "years", 2)]).toEqual([null, 100]);
    const hole = { ...c, years: [YEARS[0]!, on("2025-12-31"), on("2026-12-31")] };
    expect(growth(hole, "revenue", "years", 1)).toBeNull();
    expect(pace(c, "revenue", 2)).toBeCloseTo(25);
    expect(pace(c, "revenue", 5)).toBeNull();
  });
  test("ratios : bilan moyen, et rien d'absurde", () => {
    const c = made({
      ...{ revenue: [[100, 100, 200]], net: [[10, 10, 30]], equity: [[100, 200, 100]] },
      ...{ assets: [[300, 300, 500]], operating: [[20, 20, 50]], interest: [[5, 0, 10]] },
      ...{ pretax: [[15, 20, 40]], tax: [[3, 30, 10]], longDebt: [[100, 100, 150]] },
      ...{ cash: [[50, 50, 50]], operations: [[20, 20, 45]], capex: [[5, 5, 15]] },
      ...{ depreciation: [[10, 10, 10]] },
    });
    const last = (key: keyof typeof RATIOS) => RATIOS[key](c, 2);
    // Capitaux propres moyens : 150 ; actifs moyens : 400.
    expect([last("netMargin"), last("roe"), last("turnover")]).toEqual([15, 20, 0.5]);
    expect([last("leverage"), last("cover"), last("conversion")]).toEqual([5, 5, 100]);
    // Impôt de 25 % : 37,5 de résultat pour 200 investis.
    expect(last("roic")).toBeCloseTo(18.75);
    // Un impôt de 150 % n'est pas un taux : 21 % à la place.
    expect(RATIOS.roic(c, 1)).toBeCloseTo((20 * 0.79) / 2.5);
    expect(last("burden")).toBeCloseTo(100 / 60);
    // Sans intérêt payé, pas de couverture ; capitaux négatifs, pas de rendement.
    expect(RATIOS.cover(c, 1)).toBeNull();
    const broke = made({ net: [[1, 1, 1]], equity: [[-5, -5, -5]], assets: [[10, 10, 10]] });
    expect([RATIOS.roe(broke, 2), RATIOS.leverage(broke, 2)]).toEqual([null, null]);
  });
});

describe("solidité", () => {
  const c = made({
    ...{
      currentAssets: [[40, 40, 60]],
      currentLiabilities: [[30, 40, 40]],
      assets: [[100, 100, 100]],
    },
    ...{ retained: [[20, 25, 30]], operating: [[5, 8, 10]], equity: [[40, 40, 50]] },
    ...{ liabilities: [[60, 60, 50]], net: [[2, 5, 6]], operations: [[3, 4, 9]] },
    ...{ longDebt: [[30, 30, 20]], average: [[10, 10, 10.2]], revenue: [[80, 90, 100]] },
    ...{ gross: [[30, 36, 38]] },
  });
  test("score d'Altman, rapport par rapport", () => {
    const z = solidity(c, 2)!;
    expect(z.score).toBeCloseTo(6.56 * 0.2 + 3.26 * 0.3 + 6.72 * 0.1 + 1.05 * 1);
    expect(z.parts[1]).toBeCloseTo(0.978);
    // Une banque ne publie pas d'actifs courants : pas de score.
    expect(solidity(made({ assets: [[1, 1, 1]] }), 2)).toBeNull();
  });
  test("neuf questions de Piotroski", () => {
    const checks = piotroski(c, 2);
    expect(checks).toEqual({
      ...{ profit: true, cash: true, returnUp: true, quality: true, debtDown: true },
      // Actions : 2 % de plus. Marge brute : 38 % contre 40 %.
      ...{ currentUp: true, noIssue: false, marginUp: false, turnoverUp: true },
    });
    expect(score(checks)).toEqual({ passed: 7, known: 9 });
    expect(score(piotroski(c, 0))).toMatchObject({ known: 3 });
  });
});

test("ratios de cours : la dette compte, un bénéfice négatif n'a pas de multiple", () => {
  const c = made(
    {
      ...{
        net: [[1, 1, 10]],
        revenue: [[1, 1, 100]],
        equity: [[1, 1, 40]],
        longDebt: [[0, 0, 30]],
      },
      ...{ cash: [[0, 0, 10]], operating: [[1, 1, 15]], depreciation: [[1, 1, 5]] },
      ...{ operations: [[1, 1, 14]], capex: [[1, 1, 4]], dividend: [[0, 0, 0.5]] },
    },
    { shares: [YEARS[2]!, 10] },
  );
  const v = valuation(c, 20);
  expect([v.value, v.whole, v.earnings, v.sales, v.book]).toEqual([200, 220, 20, 2, 5]);
  expect([v.ebitda, v.freeYield, v.dividendYield]).toEqual([11, 5, 2.5]);
  const loss = valuation({ ...c, lines: { ...c.lines, net: { years: [-1], quarters: [] } } }, 20);
  expect(loss.earnings).toBeNull();
  expect(valuation({ ...c, shares: null }, 20)).toMatchObject({ value: null, dividendYield: 2.5 });
});

describe("publications", () => {
  const filing = (form: string, day: string, items = "", hour = "21:30"): Filing => [
    ...([form, Date.parse(`${day}T${hour}:00Z`), null, items] as const),
    ...(["0000320193-26-000001", "a.htm", form] as const),
  ];
  test("familles, rubriques et adresses", () => {
    const of = "10-K 10-K/A 20-F 10-Q 8-K 6-K 4 144 SC\u00a013G/A S-8 424B5 DEF\u00a014A CORRESP";
    expect(of.split(" ").map((f) => familyOf(f.replace("\u00a0", " ")))).toEqual([
      ...["annual", "annual", "annual", "quarterly", "events", "events", "insiders", "insiders"],
      ...["owners", "offers", "offers", "meeting", "other"],
    ]);
    expect(itemsOf(filing("8-K", "2026-01-29", "2.02,9.01"))).toEqual(["2.02"]);
    expect(itemsOf(filing("8-K", "2026-01-29", "9.01"))).toEqual(["9.01"]);
    expect(linkOf({ cik: 320193 }, filing("4", "2026-01-29"))).toBe(
      "https://www.sec.gov/Archives/edgar/data/320193/000032019326000001/a.htm",
    );
  });
  test("chaque formulaire a un nom lisible, corrections comprises", () => {
    const names = ["10-K", "NT 10-K", "10-K/A", "4", "424B5", "SCHEDULE 13G/A", "XYZ"].map(
      (f) => formName(f).split("|")[0],
    );
    expect(names).toEqual([
      ...["Rapport annuel", "Rapport qui aura du retard", "Rapport annuel, corrigé"],
      ...["Opération d'un initié", "Prospectus d'une émission"],
      ...["Plus de 5 % du capital, simple placement, corrigé", "Autre dépôt"],
    ]);
  });
  test("opérations sur titres : comptes et dépôts mêlés, de la plus récente à la plus ancienne", () => {
    const c = made(
      {
        dividend: [
          [0, 0, 1],
          [null, 0, 0.25, 0.25, 0.3],
        ],
      },
      {
        splits: [[on("2025-08-01"), 4]],
        filings: [
          filing("8-K", "2025-11-03", "2.01,3.02,9.01"),
          filing("S-4", "2025-05-02"),
          filing("10-Q", "2025-05-01"),
        ],
      },
    );
    expect(dealsOf(c).map((d) => [d.kind, d.value])).toEqual([
      ["dividend", 0.3],
      ["deal", null],
      ["offer", null],
      ["dividend", 0.25],
      ["split", null],
      ["dividend", 0.25],
      ["merger", null],
    ]);
    // Un trimestre sans dividende n'est pas une opération, et une division dit sa source.
    expect(dealsOf(c).find((d) => d.kind === "split")?.detail).toMatch(/^4 pour 1, vue d'abord/);
  });
  test("annonce d'un trimestre, et date probable de la prochaine", () => {
    const filings = [
      filing("8-K", "2026-02-05", "2.02,9.01"),
      filing("8-K", "2026-01-29", "2.02,9.01"),
      filing("8-K", "2025-10-30", "2.02,9.01"),
      filing("8-K", "2025-05-01", "2.02,9.01"),
      filing("8-K", "2025-04-02", "5.02"),
    ];
    const c = made({}, { filings });
    const day = (ms: number | undefined) => ms && new Date(ms).toISOString().slice(0, 10);
    // La première annonce compte, pas la correction d'une semaine plus tard.
    expect(day(releaseOf(c, on("2025-12-31"))?.[1])).toBe("2026-01-29");
    expect(releaseOf(c, on("2025-06-30"))).toBeNull();
    // Après décembre viendra mars : la dernière fois, c'était le 1er mai 2025, un jeudi.
    expect(day(nextRelease(c)!)).toBe("2026-04-30");
    expect(nextRelease(made({}, { quarters: [] }))).toBeNull();
  });
});

describe("liste des sociétés", () => {
  const list = parseList(
    "AAPL|Apple Inc.|320193|3571|\nBRK-B|Berkshire Hathaway|1067983|6331|BRK-A\nAPLE|Apple Hospitality|1418121|6798|\nHPQ|HP Inc.|47217|3570|\nDELL|Dell Technologies|1571996|3571|\n",
  );
  test("un symbole s'écrit de plusieurs façons", () => {
    const cik = (text: string) => findCompany(list, text)?.cik;
    expect(["aapl", "brk.b", "BRK/A", "apple inc.", "xyz", ""].map(cik)).toEqual([
      ...[320193, 1067983, 1067983, 320193, undefined, undefined],
    ]);
  });
  test("recherche : le symbole exact, puis les noms qui commencent ainsi", () => {
    const names = (text: string) => searchCompanies(list, text, 3).map((c) => c.ticker);
    expect([names("apple"), names("ap"), names("hathaway")]).toEqual([
      ...[["AAPL", "APLE"], ["AAPL", "APLE"], ["BRK-B"]],
    ]);
    expect(names("")).toEqual(["AAPL", "BRK-B", "APLE"]);
  });
  test("comparables : une activité voisine passe avant une société bien plus petite", () => {
    expect(peersOf(list, list[0]!, 5).map((c) => c.ticker)).toEqual(["DELL", "HPQ"]);
    const wide = parseList(
      ["BIG|Big|1|3571|", "NEXT|Next|2|3576|"]
        .concat(Array.from({ length: 60 }, (_, i) => `X${i}|Other|${i + 10}|2834|`))
        .concat("TINY|Tiny|3|3571|", "FAR|Far|4|3600|")
        .join("\n"),
    );
    expect(peersOf(wide, wide[0]!, 5).map((c) => c.ticker)).toEqual(["NEXT", "TINY"]);
    expect(peersOf(wide, { ...wide[0]!, sic: "" }, 5)).toEqual([]);
  });
});

test("dividendes : exercices sans baisse, malgré l'arrondi d'une division", () => {
  expect(streaks([1, 2, 1, 1.1, 1.0989, 1.2])).toEqual({ kept: 3, raised: 1 });
  // Un exercice sans dividende remet le compte à zéro.
  expect(streaks([1, 2, 0, 1, 2])).toEqual({ kept: 1, raised: 1 });
  expect(streaks([])).toEqual({ kept: 0, raised: 0 });
  expect([4, 0.125, 1.5].map((n) => splitName(n).split("|")[0])).toEqual([
    ...["4 pour 1", "1 pour 8", "3 pour 2"],
  ]);
});

test("un exercice porte son année, un trimestre celui du calendrier", () => {
  expect(["2026-09-26", "2026-01-31", "2025-12-31"].map((d) => labelOf(on(d), "years"))).toEqual([
    ...["2026", "2025", "2025"],
  ]);
  // Clos le 3 octobre : c'est encore le troisième trimestre.
  expect(["2026-10-03", "2025-12-27"].map((d) => labelOf(on(d), "quarters"))).toEqual([
    ...["T3 26|Q3 26", "T4 25|Q4 25"],
  ]);
});

test("impôt repris dans un calcul : jamais celui d'une année de perte", () => {
  expect(recentTax(made({ tax: [[1, 1, 20]], pretax: [[1, 1, 100]] }))).toBe(0.2);
  expect(recentTax(made({ tax: [[1, 1, 20]], pretax: [[1, 1, -100]] }))).toBeNull();
});

test("société et cours saisis : un document abîmé reprend une valeur sûre", () => {
  expect(parseShared(null)).toEqual({ ticker: "AAPL", prices: {} });
  expect(parseShared({ ticker: "KO", prices: { KO: 70, PEP: -1, X: "2" } })).toEqual({
    ...{ ticker: "KO", prices: { KO: 70 } },
  });
});

test("les comptes fabriqués se tiennent", () => {
  const c = answered({ kind: "company", cik: 320193 }).contents.company!;
  expect([c.years.length, c.quarters.length]).toEqual([expect.any(Number), 48]);
  for (let i = 0; i < c.years.length; i++) {
    const [assets, liabilities, equity] = ["assets", "liabilities", "equity"].map((k) =>
      at(c, k, "years", i),
    );
    expect(assets! - liabilities! - equity!).toBeCloseTo(0, 3);
  }
});

describe("toutes les sociétés à la fois", () => {
  const list = parseList(
    "AAA|Un|1|7372|\nBBB|Deux|2|3674|\nCCC|Trois|3|7372|\nFND|Fonds|4|6221|\nDDD|Quatre|5|7372|\n",
  );
  const lines = {
    revenue: [
      [100, 50, null, 1, 10],
      [110, 60, 30, 1, 10],
      [120, 66, 33, 1, 0],
      [150, null, 40, 1, 20],
    ],
    gross: [[], [], [], [90, null, 20, 1, 5]],
    operating: [[], [], [], [45, null, 4, 1, 1]],
    net: [[], [], [], [30, -5, -2, 1, 1]],
    operations: [[], [], [], [40, null, null, 1, 2]],
    capex: [[], [], [], [10, null, 1, 1, 1]],
    dividends: [[], [], [], [5, null, null, null, null]],
    buybacks: [[], [], [], [10, null, null, null, null]],
  };
  const all = sheets(
    {
      ...{ years: [2022, 2023, 2024, 2025], ciks: [1, 2, 3, 4, 5], lines },
      ...{ assets: [200, 100, null, 1, 50], equity: [100, -10, 5, 1, 40] },
      lately: [[on("2026-09-30"), 12.5], null, null, null, null],
    },
    list,
  );
  const of = (ticker: string) => all.find((s) => s.listed.ticker === ticker)!;
  test("mesures du dernier exercice connu, et rien d'absurde", () => {
    // Un fonds de matières premières n'a pas de secteur.
    expect(all.map((s) => s.listed.ticker)).toEqual(["AAA", "BBB", "CCC", "DDD"]);
    expect(of("AAA")).toMatchObject({
      ...{ year: 2025, revenue: 150, growth: 25, lately: 12.5, gross: 60, operating: 30, net: 20 },
      ...{ free: 20, roe: 30, debt: 50, returned: 50 },
    });
    expect(of("AAA").pace).toBeCloseTo((1.5 ** (1 / 3) - 1) * 100);
    // Ventes inconnues, capitaux négatifs : pas de rapport.
    expect(of("BBB")).toMatchObject({ year: 2025, growth: null, net: null, roe: null });
    expect(of("BBB").debt).toBeCloseTo(110);
    // Une perte n'a rien à rendre ; des ventes nulles n'ont pas de croissance.
    expect(of("CCC").returned).toBeNull();
    expect(of("DDD").growth).toBeNull();
  });
  test("secteurs : le plus grand d'abord, et pas de milieu sous trois sociétés", () => {
    const groups = sectors(all);
    expect(groups.map((g) => [g.industry.id, g.members.length])).toEqual([
      ["software", 3],
      ["chips", 1],
    ]);
    expect(median(groups[0]!.members.map((m) => m.gross))).toBe(50);
    expect([median([1, 2]), median([4, null, 1, 3, 2])]).toEqual([null, 2.5]);
  });
  test("chaque activité de la liste a son secteur, sauf les fonds et les coquilles", async () => {
    const real = parseList((await import("./list.txt?raw")).default);
    const lost = real.filter((c) => c.sic && !industryOf(c.sic)).map((c) => c.sic);
    expect(new Set(lost)).toEqual(new Set(["6221", "6770"]));
    const names = ["3674", "3690", "2834", "2836", "6324", "4953"].map((c) => industryOf(c)?.id);
    expect(names).toEqual(["chips", "electrical", "drugs", "biotech", "healthplans", "waste"]);
  });
  test("règles : toutes respectées, une mesure absente n'en respecte aucune", () => {
    const rules = parseRules("growth>10;roe>5;faux>1", FIELD_IDS);
    expect(rules).toHaveLength(2);
    const values = all.map((s) => match(rules, (f) => s[f]));
    expect(values).toEqual([[25, 30], null, null, null]);
    for (const [, text] of PRESETS) expect(writeRules(parseRules(text, FIELD_IDS))).toBe(text);
  });
});

describe("calendrier des résultats", () => {
  const at = (day: string, hour = "21:30") => Date.parse(`${day}T${hour}:00Z`);
  const told: [number, number][] = [
    [on("2025-12-31"), at("2026-01-29")],
    [on("2026-03-31"), at("2026-04-30")],
    [on("2026-06-30"), at("2026-07-30")],
    [on("2026-09-30"), at("2026-10-29", "11:00")],
  ];
  test("une annonce attendue vient un an après, et reste une semaine si elle tarde", () => {
    const next = at("2027-01-28");
    const days = (now: string) => expected([[7, told]], at(now), 45).map((e) => e.ms);
    expect([days("2026-12-24"), days("2027-02-03"), days("2027-02-10")]).toEqual([
      [next],
      [next],
      [],
    ]);
    expect(days("2026-12-01")).toEqual([]);
    // Un seul trimestre connu ne dit rien du suivant.
    expect(expected([[7, told.slice(-1)]], at("2026-12-24"), 45)).toEqual([]);
  });
  test("annonces passées, et leur place dans la séance de New York", () => {
    const past = announced([[7, told]], at("2026-11-01"), 100);
    expect(past.map((a) => a.end)).toEqual([on("2026-09-30"), on("2026-06-30")]);
    expect(
      [at("2026-10-29", "11:00"), at("2026-10-29", "15:00"), at("2026-10-29")].map(momentOf),
    ).toEqual(["before", "during", "after"]);
    // L'heure d'hiver décale l'ouverture : 14 h 15 UTC, c'est encore avant.
    expect([momentOf(at("2026-12-10", "14:15")), momentOf(at("2026-07-10", "14:15"))]).toEqual([
      ...["before", "during"],
    ]);
  });
});
