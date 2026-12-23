import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fresh,
  gapOf,
  measuresOf,
  outcomes,
  phrase,
  priceDigits,
  propose,
  type Fired,
  type RawWatched,
} from "./model";

/** Réponses du moteur, rendues à la main par chaque essai. */
const asked: { after: number; wait: boolean; answer: (page: RawWatched) => void }[] = [];
vi.mock("../backend", () => ({
  backend: {
    engine: true,
    desktop: true,
    alerts: (after: number, wait: boolean) =>
      new Promise<RawWatched>((answer) => asked.push({ after, wait, answer })),
    saveAlert: () => Promise.resolve(1),
  },
}));
vi.mock("./sound", () => ({ ring: vi.fn() }));

const fr = (text: string) => text.split("|")[0]!;
const plain = (v: number, digits: number) => v.toFixed(digits);

describe("alertes", () => {
  it("says a condition in a few words", () => {
    expect(phrase({ ...fresh("BTCUSDT"), value: 98000 }, fr, plain)).toBe("BTC Cours > 98000.00");
    expect(phrase(fresh("XAU-USDT-SWAP", "rsi"), fr, plain)).toBe("XAU RSI 14 1h > 70.0");
    // La Fed n'a pas de marché, et s'attend avant l'heure.
    expect(phrase(fresh("BTCUSDT", "fed"), fr, plain)).toBe("Minutes avant la Fed < 60 min");
  });

  it("offers only the measures a market has", () => {
    expect(measuresOf("BTCUSDT")).not.toContain("funding");
    expect(measuresOf("xyz:SP500")).toContain("funding");
    expect(measuresOf("xyz:SP500")).not.toContain("liquidated");
    expect(measuresOf("BTC-USDT-SWAP")).toContain("liquidated");
  });

  it("proposes a price that is not reached yet", () => {
    expect(propose(104217, "above")).toBe(105000);
    expect(propose(104217, "below")).toBe(103000);
    expect(propose(1.0852, "up")).toBe(1.1);
    for (const price of [0.0000241, 0.38, 9.99, 101, 999, 47340])
      for (const way of ["above", "below"] as const)
        expect(Math.sign(propose(price, way) - price)).toBe(way === "above" ? 1 : -1);
    expect(priceDigits(47340)).toBe(2);
    expect(priceDigits(0.0000241)).toBe(8);
    expect(gapOf({ ...fresh("BTCUSDT"), value: 110 }, 100)).toBeCloseTo(10);
    expect(gapOf(fresh("BTCUSDT", "rsi"), 100)).toBeNull();
  });

  it("counts only the delays that are known", () => {
    const hit = (after: (number | null)[]) => ({ ms: 0, price: 1, after });
    const [one, , day] = outcomes([hit([1, 2, null]), hit([-3, null, null])]);
    expect(one).toEqual({ count: 2, mean: -1, rises: 0.5 });
    expect(day).toEqual({ count: 0, mean: null, rises: null });
  });
});

describe("veille", () => {
  const fired = (id: number, rank = id): Fired => ({
    id,
    rank,
    alert: id,
    name: `Alerte ${id}`,
    ms: id,
    sound: true,
    desktop: false,
    conditions: [fresh("BTCUSDT")],
    values: [1],
    price: 100,
    later: null,
    interval: "1h",
    bars: [],
  });
  const page = (rank: number, list: Fired[], start = 1): RawWatched => ({
    start,
    rank,
    alerts: [],
    fired: list,
    error: null,
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  beforeEach(() => {
    vi.resetModules();
    asked.length = 0;
  });
  async function watcher() {
    const { watchAlerts, saveAlert } = await import("./watch");
    const { app } = await import("../state");
    const { ring } = await import("./sound");
    vi.mocked(ring).mockClear();
    watchAlerts();
    await settle();
    return { saveAlert, ring, notices: () => app.get().notices.map((n) => n.text) };
  }

  it("announces each new trigger once, and never the old ones", async () => {
    const { notices, ring } = await watcher();
    expect(asked[0]).toMatchObject({ after: 0, wait: false });
    asked[0]!.answer(page(2, [fired(1), fired(2)]));
    await settle();
    expect(notices()).toEqual([]);
    expect(asked[1]).toMatchObject({ after: 2, wait: true });
    asked[1]!.answer(page(3, [fired(3)]));
    await settle();
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain("Alerte 3 · BTC 100,00");
    // Complété un quart d'heure plus tard : il ne sonne pas une seconde fois.
    asked[2]!.answer(page(4, [{ ...fired(3, 4), later: 0.5 }]));
    await settle();
    expect(ring).toHaveBeenCalledTimes(1);
    expect(asked[3]).toMatchObject({ after: 4 });
  });

  it("is not misled by an answer that arrives late", async () => {
    const { saveAlert, ring } = await watcher();
    asked[0]!.answer(page(1, [fired(1)]));
    await settle();
    // Une relecture part au rang 1, puis l'attente répond au rang 2.
    void saveAlert({} as never);
    await settle();
    const [, waiting, refresh] = asked;
    waiting!.answer(page(2, [fired(2)]));
    await settle();
    refresh!.answer(page(1, []));
    await settle();
    expect(asked.at(-1)).toMatchObject({ after: 2 });
    expect(ring).toHaveBeenCalledTimes(1);
  });

  it("reads everything again when the engine restarts", async () => {
    const { ring } = await watcher();
    asked[0]!.answer(page(9, [fired(1, 9)]));
    await settle();
    asked[1]!.answer(page(12, [], 2));
    await settle();
    const again = asked.find((a, i) => i > 1 && !a.wait)!;
    expect(again.after).toBe(0);
    again.answer(page(12, [fired(1), fired(2)], 2));
    await settle();
    expect(ring).toHaveBeenCalledTimes(1);
  });
});
