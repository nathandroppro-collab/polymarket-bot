import { expect, test } from "vitest";
import { bubbleGrid, bubbleRadius, Bubbles, referenceVolume } from "./bubbles";
import { aim, aimed, follow } from "./cursor";

test("pas et groupe des bulles selon le zoom", () => {
  expect(bubbleGrid(100, 10, 15)).toEqual({ step: 2, group: 200 });
  expect(bubbleGrid(10, 0.01, 15)).toEqual({ step: 1, group: 1 });
  expect(bubbleGrid(1e9, 1, 15).step).toBe(14_400);
});
test("la surface suit le volume, avec une limite", () => {
  expect(bubbleRadius(100, 100, 8)).toBe(8);
  expect(bubbleRadius(25, 100, 8)).toBe(4);
  expect(bubbleRadius(1e9, 100, 8)).toBeCloseTo(19.2);
  expect(referenceVolume([])).toBe(1);
});
test("les bulles arrivent en entier, puis par la fin seulement", () => {
  const b = new Bubbles();
  const grid = { step: 10, group: 100 };
  const frame = (epoch: number, ...bubbles: number[][]) =>
    Float64Array.from([epoch, 100, bubbles.length, ...bubbles.flat(), 1, 95_000, 50, 7, 1, 6]);
  expect(b.request(grid, 60_000, 120_000, 120_000, 5)).toEqual({
    ...grid,
    from: 30_000,
    strength: 5,
  });
  b.receive(frame(1, [60_000, 50, 1, 2], [110_000, 50, 3, 4]));
  expect(b.list).toHaveLength(2);
  expect(b.absorptions).toEqual([{ ms: 95_000, price: 50, qty: 7, bought: true, strength: 6 }]);
  // Les 40 dernières secondes peuvent encore changer : elles sont relues et remplacées.
  expect(b.request(grid, 60_000, 125_000, 125_000, 5).from).toBe(80_000);
  b.receive(frame(1, [110_000, 50, 5, 4], [120_000, 50, 1, 1]));
  expect(b.list.map((x) => [x.ms, x.buy])).toEqual([
    [60_000, 1],
    [110_000, 5],
    [120_000, 1],
  ]);
  expect(b.absorptions).toHaveLength(1);
  expect(b.shown(115_000, 200_000)).toHaveLength(2);
  // Le moteur a relu le passé : la demande suivante reprend tout.
  b.request(grid, 60_000, 130_000, 130_000, 5);
  b.receive(frame(2));
  expect(b.request(grid, 60_000, 130_000, 130_000, 5).from).toBe(20_000);
});
test("le curseur visé se lit dans les autres panneaux du même instrument", () => {
  const [a, b] = [{ dirty: false }, { dirty: false }];
  const leave = follow(a);
  follow(b);
  aim(a, { symbol: "BTCUSDT", price: 10, ms: 20 });
  expect([a.dirty, b.dirty]).toEqual([false, true]);
  expect(aimed(b, "BTCUSDT")).toMatchObject({ price: 10, ms: 20 });
  expect(aimed(a, "BTCUSDT")).toBeNull();
  expect(aimed(b, "ETHUSDT")).toBeNull();
  leave();
  expect(aimed(b, "BTCUSDT")).toBeNull();
});
