import { describe, expect, it } from "vitest";
import type { Absorption } from "./bubbles";
import { Footprints, visibleProfile, type Bar } from "./footprint";
import type { Order } from "./orders";
import { distance, signals, SIGNAL_KINDS } from "./signals";
import { parseParams } from "./instruments";

type Row = [buy: number, sell: number, marks?: number];
/** Barres d'une minute telles que le moteur les envoie, cellules du bas vers le haut. */
const bars = (...list: { low: number; rows: Row[] }[]): Bar[] => {
  const f = new Footprints();
  const sent = list.flatMap(({ low, rows }, i) => [
    ...[i * 60_000, rows.length, 1, low, low + rows.length - 1, low, low, 0, 0, 0],
    ...[i * 60_000 + 100, i * 60_000 + 59_000, 0, 0, 0, low],
    ...rows.flatMap(([buy, sell, marks = 0]) => [buy, sell, 1, marks]),
  ]);
  f.receive(Float64Array.from([1, 0, list.length, ...sent]), 1);
  return f.bars;
};
const BUY_STACK = 16;
const list = bars(
  // Haut à 105, bas à 100, acheteurs épuisés en haut : 8, 4 puis 1.
  {
    low: 100,
    rows: [
      [2, 2],
      [2, 30, 0],
      [20, 2],
      [8, 9],
      [4, 9],
      [1, 6],
    ],
  },
  // Plus bas que la précédente, mais delta positif ; suite acheteuse de 98 à 99.
  {
    low: 98,
    rows: [
      [9, 1, BUY_STACK],
      [9, 1, BUY_STACK],
      [3, 1],
    ],
  },
  { low: 110, rows: [[5, 5]] },
);
const order: Order = { id: 9, ms: 130_000, from: 111, to: 110, qty: 7, buy: false };
const absorption: Absorption = { ms: 40_000, price: 100.5, qty: 30, bought: false, strength: 6 };

describe("signaux d'order flow", () => {
  const found = signals(list, [order], [absorption], SIGNAL_KINDS);
  it("du plus récent au plus ancien, avec leur côté et leur prix", () => {
    expect(found.map((s) => [s.kind, s.buy ? "achat" : "vente", s.low, s.high, s.ms])).toEqual([
      ["order", "vente", 110, 111, 130_000],
      ["stack", "achat", 98, 100, 119_000],
      ["divergence", "achat", 98, 98, 119_000],
      ["spent", "vente", 105, 105, 59_000],
      ["absorption", "achat", 100.5, 100.5, 40_000],
    ]);
  });
  it("donne la quantité en cause", () => {
    const [, stack, turn, spent, absorbed] = found;
    // 9 + 9 achetés dans la suite ; delta 21 − 3 ; 1 + 6 échangés tout en haut.
    expect([stack!.qty, turn!.qty, spent!.qty, absorbed!.qty]).toEqual([18, 18, 7, 30]);
    expect([stack!.strength, stack!.open]).toEqual([2, true]);
    expect(absorbed!.strength).toBe(6);
  });
  it("la barre en cours ne juge rien", () => {
    expect(signals(list.slice(0, 2), [], [], SIGNAL_KINDS).map((s) => s.kind)).toEqual(["spent"]);
    expect(signals(list.slice(0, 1), [], [], SIGNAL_KINDS)).toEqual([]);
  });
  it("ne garde que les signaux voulus, et rien d'avant la première barre", () => {
    expect(signals(list, [order], [absorption], ["order"])).toHaveLength(1);
    expect(signals(list, [{ ...order, ms: -5 }], [], ["order"])).toEqual([]);
    expect(signals([], [order], [absorption], SIGNAL_KINDS)).toEqual([]);
  });
  it("mesure l'écart entre le dernier prix et le bord le plus proche", () => {
    const zone = { low: 98, high: 102 };
    expect([distance(zone, 100), distance(zone, 98), distance(zone, 102)]).toEqual([0, 0, 0]);
    expect(distance(zone, 200)).toBeCloseTo(-0.49);
    expect(distance(zone, 80)).toBeCloseTo(0.225);
  });
  it("le choix des signaux se relit, même vide", () => {
    expect(parseParams({}).kinds).toEqual(SIGNAL_KINDS);
    expect(parseParams({ kinds: [] }).kinds).toEqual([]);
    expect(parseParams({ kinds: ["fragile", "autre", "order"] }).kinds).toEqual([
      "order",
      "fragile",
    ]);
  });
});

describe("profil des barres visibles", () => {
  const volumes = (...v: number[]) => bars({ low: 10, rows: v.map((x): Row => [x, 0]) });
  it("suit la même règle que le moteur pour le POC et la value area", () => {
    // Les cas vérifiés à la main de crates/orderflow/src/profile.rs.
    const cases: [number[], number, [number, number, number]][] = [
      [[5, 15, 40, 20, 12, 8], 70, [1, 2, 3]],
      [[10, 10, 60, 10, 10], 70, [2, 2, 3]],
      [[1, 2, 1], 100, [0, 1, 2]],
      [[7, 1, 7, 1, 1], 1, [2, 2, 2]],
      [[7, 1, 1, 7], 1, [3, 3, 3]],
    ];
    for (const [v, percent, [low, poc, high]] of cases)
      expect(visibleProfile(volumes(...v), 1, percent)).toMatchObject({ low, poc, high });
  });
  it("additionne des barres et regroupe leurs lignes", () => {
    const p = visibleProfile(list.slice(0, 2), 2, 70)!;
    expect([p.base, p.group]).toEqual([49, 2]);
    // 98-99 : 18 ; 100-101 : 2 + 2 + 3 ; 102-103 : 28 ; 104-105 : 5.
    expect(p.buy).toEqual([18, 7, 28, 5]);
    expect(p.sell).toEqual([2, 33, 11, 15]);
    expect(p.poc).toBe(1);
  });
  it("n'existe pas sans échange", () => {
    expect(visibleProfile([], 1, 70)).toBeNull();
    expect(visibleProfile(volumes(0, 0), 1, 70)).toBeNull();
  });
});
