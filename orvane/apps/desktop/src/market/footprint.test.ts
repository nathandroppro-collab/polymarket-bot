import { describe, expect, it, test } from "vitest";
import { spread, type Absorption } from "./bubbles";
import { cell, divergence, extreme, Footprints, zones, type Bar } from "./footprint";
import { NO_MARKS, readMarks, readProfile } from "./marks";
import { orderRadius, Orders } from "./orders";
import { cellGroup } from "./scale";

type Row = [buy: number, sell: number, marks?: number];
interface Shape {
  start: number;
  low: number;
  rows: Row[];
  flags?: number;
}
/** Une barre telle que le moteur l'envoie, cellules du bas vers le haut. */
const sent = ({ start, low, rows, flags = 1 }: Shape) => [
  ...[start, rows.length, flags, low, low + rows.length - 1, low, low, 0, 0, 0],
  ...[start, start + 900, 0, 0, 0, low],
  ...rows.flatMap(([buy, sell, marks = 0]) => [buy, sell, 1, marks]),
];
const message = (...bars: Shape[]) =>
  Float64Array.from([7, 1000, bars.length, ...bars.flatMap(sent), 42]);
const read = (...bars: Shape[]): Bar[] => {
  const f = new Footprints();
  f.receive(message(...bars), 1);
  return f.bars;
};
const one = (rows: Row[], flags = 1) => read({ start: 60_000, low: 100, rows, flags })[0]!;

describe("lecture du footprint", () => {
  it("barres, cellules, sommes et suite du message", () => {
    const f = new Footprints();
    const first = {
      start: 60_000,
      low: 100,
      rows: [
        [3, 1],
        [0, 4, 2],
      ] as Row[],
    };
    const { rest, added } = f.receive(message(first), 1);
    expect([f.revision, f.since, added, [...rest]]).toEqual([7, 1000, 0, [42]]);
    expect(f.bars[0]).toMatchObject({ buy: 3, sell: 5, trades: 2, most: 4, complete: true });
    expect(cell(f.bars[0]!, 1)).toEqual({ buy: 0, sell: 4, trades: 1, marks: 2 });
    // La même barre, plus récente, remplace l'ancienne ; les autres se rangent par heure.
    const next = { ...first, rows: [[9, 9]] as Row[] };
    const more = f.receive(message(next, { ...first, start: 180_000 }), 1);
    expect(more.added).toBe(1);
    f.receive(message({ ...first, start: 120_000 }), 1);
    expect(f.bars.map((b) => [b.start, b.buy])).toEqual([
      [60_000, 9],
      [120_000, 3],
      [180_000, 3],
    ]);
    f.trim(120_000);
    expect(f.bars.map((b) => b.start)).toEqual([120_000, 180_000]);
  });
  it("enchères non terminées et suites de déséquilibres", () => {
    const b = one(
      [
        [1, 1, 16],
        [1, 1, 17],
        [1, 1],
        [1, 1, 32],
      ],
      1 + 2,
    );
    expect([b.complete, b.openHigh, b.openLow]).toEqual([true, true, false]);
    expect(b.stacks).toEqual([
      { low: 100, high: 102, buy: true },
      { low: 103, high: 104, buy: false },
    ]);
  });
});

describe("signaux", () => {
  const bar = (low: number, buy: number, sell: number, flags = 1): Shape => ({
    start: low * 1000,
    low,
    rows: [
      [buy, sell],
      [0, 0],
    ],
    flags,
  });
  it("divergence : le prix dépasse, le delta va dans l'autre sens", () => {
    const pair = (a: Shape, b: Shape) => {
      const [x, y] = [read(a)[0], read(b)[0]!];
      return divergence(x, y);
    };
    expect(pair(bar(100, 1, 1), bar(101, 2, 5))).toBe(-1);
    expect(pair(bar(100, 1, 1), bar(99, 5, 2))).toBe(1);
    expect(pair(bar(100, 1, 1), bar(101, 5, 2))).toBe(0);
    expect(pair(bar(100, 1, 1), bar(101, 2, 5, 0))).toBe(0);
    expect(divergence(undefined, read(bar(101, 2, 5))[0]!)).toBe(0);
  });
  it("zones : ouvertes par une suite, fermées au premier retour du prix", () => {
    const rows = (marks: number): Row[] => [
      [1, 1, marks],
      [1, 1, marks],
    ];
    const bars = read(
      { start: 1, low: 100, rows: rows(16) },
      { start: 2, low: 105, rows: rows(32) },
      { start: 3, low: 101, rows: rows(0) },
      { start: 4, low: 120, rows: rows(16) },
    );
    expect(zones(bars)).toEqual([
      { from: 0, to: 2, low: 100, high: 102, buy: true },
      { from: 1, to: null, low: 105, high: 107, buy: false },
    ]);
  });
  it("haut fragile : la ligne extrême vaut au moins la moyenne", () => {
    // Moyenne 60 / 6 = 10 ; en haut 10, en bas 4 achats et 5 ventes.
    const b = one([
      [4, 5],
      [5, 6],
      [6, 6],
      [6, 6],
      [3, 3],
      [5, 5],
    ]);
    expect([extreme(b, true), extreme(b, false)]).toEqual(["fragile", null]);
  });
  it("épuisement : trois lignes en baisse, la dernière au quart de la moyenne", () => {
    // Achats 60 sur 6 lignes : moyenne 10. En haut 2 < 8 < 14, et 2 ≤ 2,5.
    const rows: Row[] = [
      [12, 0],
      [12, 0],
      [12, 0],
      [14, 0],
      [8, 0],
      [2, 0],
    ];
    expect(extreme(one(rows), true)).toBe("spent");
    expect(extreme(one(rows.with(5, [3, 0])), true)).toBeNull();
    expect(extreme(one(rows.with(4, [14, 0])), true)).toBeNull();
    // Les lignes vides ne comptent pas ; en bas, ce sont les ventes qui poussent.
    const sold = rows.map(([buy]) => [0, buy] as Row).reverse();
    expect(extreme(one([...sold.slice(0, 2), [0, 0], ...sold.slice(2)]), false)).toBe("spent");
    // Barre incomplète, ou trop peu de lignes.
    expect(extreme(one(rows, 0), true)).toBeNull();
    expect(extreme(one(rows.slice(1)), true)).toBeNull();
  });
  it("regroupement rond des prix", () => {
    expect(cellGroup(100, 400, 4)).toBe(1);
    expect(cellGroup(1000, 400, 16)).toBe(50);
    expect(cellGroup(1001, 400, 20)).toBe(100);
    // Panneau sans hauteur, ou mesure absente : la recherche s'arrête quand même.
    expect([cellGroup(1000, 0, 16), cellGroup(NaN, 400, 16)]).toEqual([1, 1]);
  });
});

test("grosses transactions : la dernière peut grandir, un nouveau seuil relit tout", () => {
  const o = new Orders();
  const order = (id: number, qty: number, to = 10) => [id, id * 100, 10, to, qty, 1, id];
  const reply = (all: number, ...list: number[][]) =>
    Float64Array.from([3, all, list.length, ...list.flat()]);
  expect(o.request(5000)).toEqual({ epoch: -1, after: 0, minimum: 5000 });
  o.receive(reply(1, order(1, 5), order(2, 6)));
  expect(o.request(5000)).toEqual({ epoch: 3, after: 2, minimum: 5000 });
  o.receive(reply(0, order(2, 9, 12), order(4, 1)));
  expect(o.list.map((x) => [x.id, x.qty, x.to])).toEqual([
    [1, 5, 10],
    [2, 9, 12],
    [4, 1, 10],
  ]);
  expect([...o.between(200, 400)].map((x) => x.id)).toEqual([2]);
  expect(o.request(9000).epoch).toBe(-1);
  expect([orderRadius(4, 1), orderRadius(1e9, 1)]).toEqual([8, 22]);
});

test("absorptions superposées : la plus forte reste", () => {
  const at = (strength: number, x: number) => ({
    a: { ms: 0, price: 0, qty: 1, bought: true, strength } satisfies Absorption,
    x,
    y: 0,
    radius: 10,
  });
  expect(spread([at(5, 0), at(9, 17), at(6, 40)]).map((p) => p.a.strength)).toEqual([9, 6]);
});

test("niveaux, POC vierges et POC du jour", () => {
  const n = NaN;
  const week = [1, 2, 3, 4, 5, n, n, n, n];
  const m = readMarks(
    Float64Array.from([10, 20, 5, 12, 11, 13, 15, 9, 1, ...week, 1, 777, 14, 0, 2, 1, 6, 2, 7]),
  );
  expect(m.levels).toHaveLength(13);
  expect(m.levels[4]).toEqual({ name: 4, week: false, price: 11, estimated: false });
  expect(m.levels[5]).toEqual({ name: 5, week: false, price: 13, estimated: true });
  expect(m.levels[12]).toEqual({ name: 4, week: true, price: 5, estimated: false });
  expect(m.naked).toEqual([{ day: 777, price: 14, estimated: false }]);
  expect(m.developing).toEqual([
    [1, 6],
    [2, 7],
  ]);
  expect(readMarks(new Float64Array(0))).toBe(NO_MARKS);
});

test("profil d'une période", () => {
  const head = [2, 1, 9, 1, 1, 0, 1, NaN, NaN, 101, 3, 30, 100];
  const p = readProfile(Float64Array.from([...head, 5, 6, 7, 8, 0, 1, 2, 3, 4, -1]), true)!;
  expect(p).toMatchObject({ group: 2, base: 100, count: 2, complete: true, estimated: true });
  expect([p.at(0, 1), p.at(1, 0), p.at(1, 4)]).toEqual([6, 1, -1]);
  expect(readProfile(new Float64Array(13), false)).toBeNull();
});
