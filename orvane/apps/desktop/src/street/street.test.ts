import { describe, expect, test, vi } from "vitest";
import { answered, on, series, source } from "../macro/testing";
import type { Round, Series, Shorts } from "../macro/source";
import {
  columns,
  exercises,
  firstForecast,
  growthIn,
  medians,
  packing,
  projected,
  revisions,
} from "./outlook";
import { positions, ranked, tidy } from "./shorts";
import { afterwards, path, rankOf, ratio, realised, spikes, STEPS } from "./volatility";
import { gap, season, step, weekOf } from "./weeks";
import { monthly, spread, spreadTo, yieldOf } from "./yields";

vi.mock("../backend", () => ({ backend: {} }));

const same = (count: number, value: number) => Array.from({ length: count }, () => value);
const line = (first: string, values: readonly number[], every = 1): Series => ({
  key: "x",
  days: values.map((_, i) => on(first) + i * every),
  values: [...values],
});

describe("volatilité", () => {
  test("volatilité réalisée : écart type des variations, sur un an de séances", () => {
    // Le cours alterne entre +1 % et -1 %, en logarithme.
    const moves = Array.from({ length: 41 }, (_, i) => (i % 2 ? 0.01 : 0));
    const s = realised(
      line(
        "2026-01-01",
        moves.map((m) => 100 * Math.exp(m)),
      ),
      20,
    );
    expect(s.values).toHaveLength(21);
    const expected = Math.sqrt((20 * 0.01 ** 2) / 19) * Math.sqrt(252) * 100;
    expect(s.values.at(-1)).toBeCloseTo(expected, 8);
    expect(s.days.at(-1)).toBe(on("2026-01-01") + 40);
    expect(realised(line("2026-01-01", same(30, 5)), 20).values.at(-1)).toBeCloseTo(0, 6);
    expect(realised(undefined).values).toEqual([]);
  });
  test("rang parmi les valeurs passées", () => {
    const values = [...Array.from({ length: 40 }, (_, i) => i), 30.5];
    expect(rankOf(line("2026-01-01", values))).toBeCloseTo(31 / 40);
    // Les vingt dernières séances seulement.
    expect(rankOf(line("2026-01-01", values), 21)).toBeCloseTo(11 / 20);
    expect(rankOf(line("2026-01-01", [1, 2]))).toBeNull();
  });
  test("un rapport ne garde que les jours communs", () => {
    const a = series({ "2026-01-01": 10, "2026-01-02": 12, "2026-01-05": 9 });
    const b = series({ "2026-01-02": 6, "2026-01-05": 3, "2026-01-06": 1 });
    expect(ratio(a, b)).toMatchObject({
      values: [2, 3],
      days: [on("2026-01-02"), on("2026-01-05")],
    });
  });
  test("ce que l'indice a fait ensuite, selon le niveau du VIX", () => {
    // VIX à 12 pendant 100 séances, puis à 45 ; l'indice perd 10 %, puis gagne 1 % par séance.
    const vix = line("2020-01-01", [...same(100, 12), ...same(300, 45)]);
    let price = 100;
    const index = line(
      "2020-01-01",
      Array.from(
        { length: 400 },
        (_, i) => (price = i < 100 ? 100 : i === 100 ? 90 : price * 1.01),
      ),
    );
    const all = afterwards(vix, index);
    expect(all.map((b) => b.share)).toEqual([0.25, 0, 0, 0, 0, 0, 0.75]);
    expect([all[0]!.from, all[0]!.to, all[6]!.from, all[6]!.to]).toEqual([null, 13, 40, null]);
    const high = all[6]!;
    expect(high.means[0]).toBeCloseTo((1.01 ** 21 - 1) * 100, 6);
    expect([high.ups[0], all[1]!.means[0], all[1]!.worst]).toEqual([1, null, null]);
    // Vingt et une des cent séances calmes précèdent la chute d'un mois ou moins.
    expect(all[0]!.ups[0]).toBeLessThan(0.25);
  });
  test("trajectoire moyenne dans l'année qui suit un niveau", () => {
    // VIX à 30 pendant dix séances, puis à 10 ; l'indice gagne 0,1 % par séance.
    const vix = line("2020-01-01", [...same(10, 30), ...same(390, 10)]);
    const index = line(
      "2020-01-01",
      Array.from({ length: 400 }, (_, i) => 100 * 1.001 ** i),
    );
    const after = path(vix, index, { from: 25, to: null });
    expect([after.length, after[0], STEPS.at(-1)]).toEqual([85, 0, 252]);
    expect(after.at(-1)).toBeCloseTo((1.001 ** 252 - 1) * 100, 6);
    expect(path(vix, index, { from: 40, to: null })[0]).toBeNull();
  });
  test("pics séparés d'au moins six mois", () => {
    const values = Array.from({ length: 600 }, () => 15);
    values[100] = 60;
    values[150] = 55;
    values[400] = 40;
    const index = Array.from({ length: 600 }, (_, i) => (i < 90 ? 100 : i <= 100 ? 80 : 120));
    const found = spikes(line("2020-01-01", values), line("2020-01-01", index), 2);
    expect(found.map((s) => s.value)).toEqual([60, 40]);
    expect(found[0]!.fall).toBeCloseTo(-20);
    expect(found[0]!.after).toBeCloseTo(50);
    expect(found[1]!.after).toBeNull();
  });
});

describe("saisons des stocks", () => {
  test("une semaine se compare à la même des cinq années d'avant", () => {
    expect([weekOf(on("2026-01-01")), weekOf(on("2026-01-08")), weekOf(on("2026-12-31"))]).toEqual([
      0, 1, 51,
    ]);
    const days: Record<string, number> = {};
    for (let y = 2020; y <= 2026; y++) days[`${y}-03-06`] = y === 2026 ? 90 : y - 2000 + 75;
    const s = series(days);
    const w = weekOf(on("2026-03-06"));
    const made = season(s)!;
    // De 2021 à 2025 : 96 à 100. L'année 2020 est trop vieille.
    expect([made.years, made.mean.values, made.low.values, made.high.values]).toEqual([
      ...[
        [2021, 2025],
        [98, 98],
        [96, 96],
        [100, 100],
      ],
    ]);
    // La même habitude sert à cette année et à la précédente ; les autres semaines n'en ont pas.
    const at = (y: number) => Date.UTC(y, 0, 1) / 86_400_000 + w * 7 + 3;
    expect(made.mean.days).toEqual([at(2025), at(2026)]);
    expect(gap(s)).toBeCloseTo((90 / 98 - 1) * 100);
    expect(step(s)).toBe(-10);
  });
  test("cinq années incomplètes ne donnent pas de moyenne", () => {
    const s = series({ "2024-03-06": 1, "2025-03-06": 2, "2026-03-06": 3 });
    expect([season(s), gap(s), gap(undefined)]).toEqual([null, null, null]);
    expect(step(series({ "2026-03-06": 3 }))).toBeNull();
  });
});

test("ventes à découvert : variations, délai de rachat et classements", () => {
  const row = (symbol: string, list: (number | null)[], volume: number) => ({
    ...{ symbol, name: `Société ${symbol}`, market: "NYSE", positions: list, volume },
    ...{ dayShare: 0.5, monthShare: symbol === "AAA" ? 0.6 : null },
  });
  const shorts: Shorts = {
    ...{ days: [1, 2, 3], session: 3 },
    rows: [
      row("AAA", [100, 200, 300], 100),
      row("BBB", [null, 400, 200], 10),
      row("CCC", [5, 5, null], 10),
      row("DDD", [50, 0, 50], 0),
      { ...row("EEE", [10, 200, 220], 10), splits: [1] },
      { ...row("FFF", [10, 10, 100], 10), splits: [2] },
    ],
  };
  const all = positions(shorts);
  expect(all.map((p) => p.symbol)).toEqual(["AAA", "BBB", "DDD", "EEE", "FFF"]);
  expect(all[0]).toMatchObject({ now: 300, move: 50, year: 200, cover: 3 });
  expect([all[1]!.move, all[1]!.year, all[2]!.move, all[2]!.cover]).toEqual([
    -50,
    null,
    null,
    null,
  ]);
  // Une division d'actions change l'unité : rien ne se compare au travers.
  const [eee, fff] = [all[3]!, all[4]!];
  expect([eee.move, eee.year, eee.same]).toEqual([expect.closeTo(10), null, [200, 220]]);
  expect([fff.move, fff.year, fff.same]).toEqual([null, null, [100]]);
  const names = (by: Parameters<typeof ranked>[1], least = 0, text = "") =>
    ranked(all, by, least, text).map((p) => p.symbol);
  expect(names("cover")).toEqual(["EEE", "BBB", "FFF", "AAA"]);
  expect(names("cover", 50)).toEqual(["AAA"]);
  expect([names("rise"), names("fall"), names("share")]).toEqual([
    ["AAA", "EEE", "BBB"],
    ["BBB", "EEE", "AAA"],
    ["AAA"],
  ]);
  // La source coupe les noms à trente lettres.
  expect(
    ["Corvus Pharmaceuticals, Inc. C", "Bank OZK Common Stock", "Coca-Cola Co", "AT&T Inc."].map(
      tidy,
    ),
  ).toEqual(["Corvus Pharmaceuticals, Inc.", "Bank OZK", "Coca-Cola Co", "AT&T Inc."]);
  // Un titre cherché se montre même s'il s'échange peu.
  expect([names("size", 1e9, "bb"), names("size", 1e9, "société d")]).toEqual([["BBB"], ["DDD"]]);
});

describe("prévisions", () => {
  test("médianes de la Fed, réunion après réunion", () => {
    const { rounds } = answered({ kind: "rounds" }).contents;
    const last = rounds!.at(-1)!;
    const horizon = last.horizons[1]!;
    const s = medians(rounds!, "rate", horizon);
    expect(s.days.at(-1)).toBe(last.day);
    expect(s.values.at(-1)).toBe(last.lines.find((l) => l.key === "rate")!.median[1]);
    // L'inflation sous-jacente n'a pas d'horizon long.
    expect(medians(rounds!, "core", "longer").values).toEqual([]);
    expect(medians(rounds!, "rate", "1999").days).toEqual([]);
  });
  test("graphique à points : un horizon par colonne", () => {
    const round: Round = {
      ...{
        day: 1,
        horizons: ["2026", "longer"],
        dots: [
          [4.125, [18, 0]],
          [3, [0, 2]],
        ],
      },
      lines: [{ key: "rate", median: [4.1, 3.4], central: [], range: [] }],
    };
    expect(columns(round)).toEqual([
      { name: "2026", median: 4.1, dots: [[4.125, 18]] },
      { name: "longer", median: 3.4, dots: [[3, 2]] },
    ]);
  });
  test("les points sont les plus gros qui tiennent entre deux taux", () => {
    // Quarante pixels par quart de point : dix-huit points se rangent sur trois lignes.
    const dots = [
      [[4.125, 18]],
      [
        [4.875, 8],
        [4.625, 9],
      ],
    ] as const;
    expect(packing(dots, 100, 160)).toEqual({ size: 6, wide: 7 });
    // Deux taux plus proches laissent moins de hauteur.
    expect(
      packing(
        [
          [
            [4, 1],
            [3.875, 2],
          ],
        ],
        100,
        80,
      ).size,
    ).toBe(4.5);
    expect(packing(dots, 20, 20)).toEqual({ size: 1.5, wide: 5 });
  });
  test("exercices de la BCE dans l'ordre, et révision d'une année", () => {
    const at = (code: string, values: Record<string, number>) => series(values, `P|${code}|HIC`);
    const all = [
      at("A25", { "2025-12-31": 2.1, "2026-12-31": 1.9 }),
      at("W26", { "2026-12-31": 2.6 }),
      at("S25", { "2025-12-31": 2.1, "2026-12-31": 1.7 }),
      at("G26", { "2027-12-31": 2 }),
    ];
    const s = source({ kind: "projections" }, Object.fromEntries(all.map((x) => [x.key, x])));
    expect(exercises(s)).toEqual(["S25", "A25", "W26", "G26"]);
    expect(revisions(s, "HIC", 2026)).toMatchObject({
      values: [1.7, 1.9, 2.6],
      days: ["2025-09-10", "2025-12-10", "2026-03-10"].map(on),
    });
    expect([projected(s, "A25", "HIC", 2025), projected(s, "A25", "YER", 2025)]).toEqual([
      2.1,
      null,
    ]);
  });
  test("croissance d'un pays, et première année prévue", () => {
    const s = source(
      { kind: "prospects" },
      {
        US: series({ "2025-12-31": 2.2, "2026-12-31": 1.9 }),
        updated: series({ "2026-06-11": 1 }),
      },
    );
    expect([growthIn(s, "US", 2026), growthIn(s, "US", 2030), firstForecast(s)]).toEqual([
      1.9,
      null,
      2026,
    ]);
  });
});

describe("rendements des États", () => {
  test("chaque pays vient de sa source, quotidienne ou mensuelle", () => {
    const sources = [answered({ kind: "yields" }), answered({ kind: "sovereigns" })] as const;
    expect(yieldOf(sources, "US", "10Y")?.key).toBe("10Y");
    expect(yieldOf(sources, "DE", "2Y")?.key).toBe("DE|2Y");
    expect(yieldOf(sources, "FR", "10Y")?.key).toBe("M|FR");
    expect([yieldOf(sources, "FR", "2Y"), yieldOf(sources, "GB", "2Y")]).toEqual([
      undefined,
      undefined,
    ]);
  });
  test("un taux mensuel se compare à la moyenne du même mois", () => {
    const daily = series({ "2026-10-30": 2, "2026-10-31": 3, "2026-11-02": 4, "2026-12-01": 9 });
    expect(monthly(daily)).toMatchObject({
      days: [on("2026-10-31"), on("2026-11-30")],
      values: [2.5, 4],
    });
    const fed = source({ kind: "yields" }, { "10Y": daily });
    const others = source(
      { kind: "sovereigns" },
      {
        "M|FR": series({ "2026-10-31": 3, "2026-11-30": 5 }),
        "M|DE": series({ "2026-10-31": 2, "2026-11-30": 4.5 }),
        "DE|10Y": series({ "2026-10-30": 0, "2026-11-30": 0 }),
      },
    );
    // L'Allemagne a sa propre moyenne officielle ; les États-Unis, non.
    expect(spreadTo([fed, others], "FR", "DE").values).toEqual([100, 50]);
    expect(spreadTo([fed, others], "FR", "US").values).toEqual([50, 100]);
    expect(spreadTo([fed, others], "US", "DE").values[0]).toBe(200);
  });
  test("un écart prend le dernier taux connu de l'autre pays, d'une semaine au plus", () => {
    const italy = series({ "2026-10-31": 4, "2026-11-30": 4.2, "2026-12-31": 4.1 });
    const bund = series({ "2026-10-30": 2.5, "2026-11-30": 2.7, "2026-12-01": 2.6 });
    const found = spread(italy, bund);
    expect(found.days).toEqual([on("2026-10-31"), on("2026-11-30")]);
    expect(found.values.map((v) => Math.round(v))).toEqual([150, 150]);
  });
});
