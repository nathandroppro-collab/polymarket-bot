import { describe, expect, it, vi } from "vitest";
import type { Series } from "../macro/source";
import {
  added,
  average,
  followed,
  moved,
  network,
  percentile,
  shuffles,
  streak,
  total,
  ZONES,
  zoneOf,
  type Followed,
} from "./math";

vi.mock("../backend", () => ({ backend: {} }));

const daily = (values: number[], first = 100, key = "x"): Series => ({
  key,
  days: values.map((_, i) => first + i),
  values,
});

describe("moyennes et variations", () => {
  it("une moyenne attend d'avoir tous ses jours", () => {
    const s = average(daily([1, 2, 3, 4, 5]), 3)!;
    expect(s.days).toEqual([102, 103, 104]);
    expect(s.values).toEqual([2, 3, 4]);
    // Un jour absent n'est pas remplacé : la moyenne porte sur les jours connus.
    const holed: Series = { key: "x", days: [100, 101, 103], values: [1, 2, 6] };
    expect(average(holed, 3)!.values).toEqual([4]);
    expect(average(undefined, 3)).toBeUndefined();
  });
  it("une somme demande toute la période", () => {
    expect(total(daily([1, 2, 3, 4]), 3)).toBe(9);
    expect(total(daily([1, 2]), 3)).toBeNull();
    expect(total(undefined, 3)).toBeNull();
  });
  it("les variations se comparent à la dernière valeur connue", () => {
    expect(moved(daily([100, 110, 121]), 2)).toBeCloseTo(21, 9);
    expect(moved(daily([100, 110]), 5)).toBeNull();
    expect(added(daily([10, 12, 9]), 1)!.values).toEqual([2, -3]);
  });
  it("une place demande trente valeurs", () => {
    const s = daily(Array.from({ length: 40 }, (_, i) => i));
    expect(percentile(s, 0)).toBe(1);
    expect(percentile(daily([...s.values.slice(0, 39), 9.5]), 0)).toBeCloseTo(11 / 40, 9);
    expect(percentile(daily([1, 2, 3]), 0)).toBeNull();
  });
});

describe("réseau", () => {
  const all = (parts: Record<string, number[]>) =>
    new Map(Object.entries(parts).map(([key, values]) => [key, daily(values, 100, key)]));

  it("le cours réalisé et le gain latent se déduisent du MVRV", () => {
    const n = network(all({ price: [50_000, 48_000], mvrv: [2, 0.96] }));
    expect(n.realised.values).toEqual([25_000, 50_000]);
    expect(n.latent.values[0]).toBeCloseTo(50, 9);
    // Sous un, les détenteurs perdent en moyenne.
    expect(n.latent.values[1]).toBeCloseTo((1 - 1 / 0.96) * 100, 9);
  });
  it("le revenu des mineurs se compte par pétahash", () => {
    // 450 pièces neuves et 10 de frais à 50 000 $, pour 920 EH/s, soit 920 000 PH/s.
    const n = network(all({ price: [50_000], fees: [10], issued: [450], hash: [9.2e8] }));
    expect(n.revenue.values[0]).toBeCloseTo((460 * 50_000) / 920_000, 9);
  });
  it("un portefeuille déplacé n'est pas un flux", () => {
    const parts = {
      held: [1000, 1001, 900, 1000, 1002],
      in: [10, 10, 10, 10, 10],
      out: [9, 9, 112, 9, 8],
    };
    const n = network(all(parts));
    // Jour 102 : 102 pièces de sorties nettes, un dixième des avoirs. Jour 103 : ils reviennent.
    expect([...n.shuffled].sort()).toEqual([102, 103]);
    expect(n.net.days).toEqual([100, 101, 104]);
    expect(n.net.values).toEqual([1, 1, 2]);
    // Les avoirs, eux, restent tels que publiés.
    expect(n.held!.values).toEqual(parts.held);
    expect(shuffles(undefined, daily([1])).size).toBe(0);
  });
});

describe("peur et avidité", () => {
  it("les zones sont celles de la source", () => {
    const name = (v: number) => ZONES[zoneOf(v)]!.name.split("|")[0];
    expect([5, 25, 26, 46, 47, 54, 55, 75, 76, 100].map(name)).toEqual([
      "Peur extrême",
      "Peur extrême",
      "Peur",
      "Peur",
      "Neutre",
      "Neutre",
      "Avidité",
      "Avidité",
      "Avidité extrême",
      "Avidité extrême",
    ]);
  });
  it("compte les jours passés dans la même zone", () => {
    expect(streak(daily([80, 20, 10, 24]))).toBe(3);
    expect(streak(daily([5, 5]))).toBe(2);
    expect(streak(undefined)).toBe(0);
  });
  it("dit ce que le cours a fait ensuite, sans rien inventer après sa fin", () => {
    const mood = daily([10, 10, 80, 10]);
    const price = daily([100, 200, 100, 110]);
    const [fear, , , , greed] = followed(mood, price, [1, 3]);
    // Un jour après : +100 %, −50 % ; le quatrième jour n'a pas encore de lendemain.
    const read = (f: Followed | undefined) =>
      f!.outcomes.map((o) => o && [Number(o.median.toFixed(6)), o.up]);
    expect([fear!.days, read(fear)]).toEqual([
      3,
      [
        [25, 0.5],
        [10, 1],
      ],
    ]);
    expect(read(greed)).toEqual([[10, 1], null]);
    expect(followed(undefined, price, [1])[0]).toEqual({ days: 0, outcomes: [null] });
  });
});
