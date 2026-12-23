import { expect, test } from "vitest";
import { Refills } from "./refills";

/** Rang, première et dernière touches, prix, acheteurs, affiché, échangé… score. */
const level = (rank: number, last: number, state = 1) => [
  ...[rank, last - 500, last, 9000, 1, 10, 25, 4, 3, 9, 2, state, 0.5],
];
const page = (rank: number, ...levels: number[][]) =>
  Float64Array.from([0, rank, 2, 100, 200, 300, 400, ...levels.flat()]);

test("les niveaux terminés s'ajoutent, ceux qui tiennent se remplacent", () => {
  const known = new Refills();
  known.receive(page(2, level(1, 5000), level(2, 3000), level(0, 9000, 0)));
  expect(known.list.map((r) => [r.rank, r.lastMs, r.state])).toEqual([
    [2, 3000, "eaten"],
    [1, 5000, "eaten"],
    [0, 9000, "standing"],
  ]);
  expect(known.spans).toEqual([
    [100, 200],
    [300, 400],
  ]);
  // Le niveau qui tenait est maintenant terminé ; un ancien, relu du disque, arrive après.
  known.receive(page(4, level(3, 9500), level(4, 1000)));
  expect(known.list.map((r) => r.lastMs)).toEqual([1000, 3000, 5000, 9500]);
  expect(known.rank).toBe(4);
  // Une réponse déjà comptée ne double rien.
  known.receive(page(4, level(4, 1000)));
  expect(known.list).toHaveLength(4);
  known.forget();
  expect([known.rank, known.list.length, known.spans.length]).toEqual([0, 0, 0]);
});

test("un niveau se lit champ par champ", () => {
  const known = new Refills();
  known.receive(page(1, level(1, 5000, 2)));
  expect(known.list[0]).toEqual({
    ...{ rank: 1, firstMs: 4500, lastMs: 5000, price: 9000, buys: true, most: 10, executed: 25 },
    ...{ hits: 4, refills: 3, usual: 9, alike: 2, state: "pulled", score: 0.5 },
  });
  known.receive(new Float64Array(0));
  expect(known.list).toHaveLength(1);
});
