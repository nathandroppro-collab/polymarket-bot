import { heatColor, heatLevel, STEPS } from "@orvane/renderer";
import { describe, expect, it } from "vitest";
import { flows } from "./bubbles";
import { columnStep, HeatStore, rowGroup, thresholds, type HeatFrame } from "./heat";
import { heatRamp, LOOKS, lookOf } from "./heatStyle";
import { DEFAULTS, HEAT_COLORS, parseParams } from "./instruments";

describe("seuils d'intensité", () => {
  // De 1 à 1000 : le centile q vaut 1000 q + 1.
  const values = Array.from({ length: 1000 }, (_, i) => i + 1);
  it("laisse sombre sous le seuil bas et sature au seuil haut", () => {
    const linear = thresholds(values, "linear", { floor: 0.5, ceiling: 0.9 });
    expect(linear[0]).toBe(501);
    expect(linear.at(-1)).toBe(901);
    expect(linear[STEPS / 2]).toBe(701);
    const log = thresholds(values, "log", { floor: 0.099, ceiling: 0.999 });
    expect(log[0]).toBe(100);
    // Milieu géométrique de 100 et 1000.
    expect(log[STEPS / 2]).toBeCloseTo(316.23, 1);
    const ranks = thresholds(values, "percentile", { floor: 0, ceiling: 0.8 });
    expect(ranks[STEPS / 4]).toBe(201);
  });
  it("ignore le vide, les cases inconnues et ce qui est sous la taille minimale", () => {
    const some = thresholds([0, -1, 5, 10, 20], "linear", { floor: 0, ceiling: 1, least: 8 });
    expect([some[0], some.at(-1)]).toEqual([10, 20]);
    const none = thresholds([0, -1, 5], "log", { least: 8 });
    expect(heatLevel(5, none, 1)).toBe(0);
  });
});

describe("couleurs", () => {
  const steps = Array.from({ length: STEPS + 1 }, (_, i) => i);
  it("l'intensité suit les seuils, puis le contraste", () => {
    expect(heatLevel(-1, steps, 1)).toBe(0);
    expect(heatLevel(4, steps, 1)).toBe(0.25);
    expect(heatLevel(4, steps, 2)).toBe(0.0625);
    expect(heatLevel(99, steps, 1)).toBe(1);
  });
  it.each(HEAT_COLORS)("%s : du plus sombre au plus vif, sans retour en arrière", (name) => {
    const ramp = heatRamp(name);
    expect(ramp).toHaveLength(8);
    const light = ([r, g, b]: readonly number[]) => Math.max(r!, g!, b!);
    for (let i = 1; i < ramp.length; i++)
      expect(light(ramp[i]!)).toBeGreaterThanOrEqual(light(ramp[i - 1]!));
    expect(heatColor(0, ramp)).toEqual(ramp[0]);
    expect(heatColor(1, ramp)).toEqual(ramp[7]);
    expect(heatColor(0.5, ramp)[0]).toBeCloseTo((ramp[3]![0] + ramp[4]![0]) / 2);
  });
});

describe("cases", () => {
  it("la durée d'une colonne suit le zoom, la largeur voulue et l'historique", () => {
    expect(columnStep(100, 900, false)).toBe(1);
    expect(columnStep(500, 900, false, 4)).toBe(2);
    expect(columnStep(500, 900, false, 8)).toBe(5);
    expect(columnStep(500, 900, true)).toBe(10);
    // Une journée ne dépasse pas la largeur de la carte.
    expect(columnStep(86_400, 1000, true)).toBe(120);
  });
  it("la hauteur d'une ligne est ronde", () => {
    expect(rowGroup(100, 1)).toBe(100);
    expect(rowGroup(100, 250)).toBe(500);
    expect(rowGroup(100, 1001)).toBe(2000);
    expect([rowGroup(100, NaN), rowGroup(100, Infinity)]).toEqual([100, 100]);
  });
});

describe("interruptions", () => {
  /** Colonnes d'une seconde ; `known` : celles qui ont un carnet. */
  const store = (known: number[], a: number, b: number) => {
    const s = new HeatStore();
    s.open(1000, 1, 0);
    const columns = known.map((t) => ({
      ...{ start: t * 1000, bid: 5, ask: 6, covered: 1 },
      values: new Float32Array(1024),
    }));
    s.receive({ columns } as unknown as HeatFrame, a, b);
    return s;
  };
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i);
  it("trouve la reprise après le dernier trou assez long", () => {
    const list = [...range(100, 110), ...range(170, 180)];
    expect(store(list, 100, 180).resumed(45)).toBe(170);
    expect(store(list, 100, 180).resumed(60)).toBeNull();
  });
  it("ne prend pas une colonne pas encore reçue pour un trou", () => {
    expect(store(range(170, 180), 170, 180).resumed(5)).toBeNull();
    expect(store(range(170, 180), 100, 180).resumed(45)).toBe(170);
  });
});

it("le bandeau réunit les bulles d'un même instant", () => {
  const bubble = (ms: number, buy: number, sell: number) => ({ ms, price: 1, buy, sell });
  expect(flows([bubble(0, 1, 2), bubble(0, 3, 0), bubble(10, 0, 5)])).toEqual([
    { ms: 0, buy: 4, sell: 2 },
    { ms: 10, buy: 0, sell: 5 },
  ]);
});

describe("réglages", () => {
  it("le modèle standard est celui de départ, et chaque modèle se relit", () => {
    expect(lookOf(DEFAULTS)).toBe("standard");
    for (const [name, look] of Object.entries(LOOKS)) {
      const saved = parseParams(JSON.parse(JSON.stringify({ ...DEFAULTS, ...look })));
      expect(lookOf(saved)).toBe(name);
    }
    expect(lookOf({ ...DEFAULTS, contrast: 2 })).toBeNull();
  });
  it("les réglages continus restent dans leurs bornes", () => {
    const read = (v: object) => parseParams(v);
    expect(read({ contrast: 1.7, floor: 35, ceiling: 97.3 })).toMatchObject({
      ...{ contrast: 1.7, floor: 35, ceiling: 97.3 },
    });
    const { contrast, floor, ceiling } = DEFAULTS;
    expect(read({ contrast: 0, floor: 99, ceiling: "97" })).toMatchObject({
      ...{ contrast, floor, ceiling },
    });
  });
});
