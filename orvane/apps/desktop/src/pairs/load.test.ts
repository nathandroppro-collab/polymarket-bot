import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Page, Query } from "../macro/source";
import { loadPairs } from "./load";
import { findSymbol } from "./registry";

const { statistics } = vi.hoisted(() => ({
  statistics: vi.fn<(query: Query) => Promise<Page | null>>(),
}));
vi.mock("../backend", () => ({ backend: { engine: true, statistics } }));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("les noms des paires sont redemandés jusqu'à leur arrivée", async () => {
  const empty = { receivedMs: 0, error: null, pending: false, data: null };
  const pair = { ...{ symbol: "LATEUSDT", base: "LATE", quote: "USDT" }, share: false };
  const answers: (Page | Error)[] = [
    // La réponse tarde, puis la liaison tombe.
    { ...empty, pending: true },
    new Error("coupé"),
    { ...empty, receivedMs: 1, data: { pairs: [pair as never] } },
  ];
  statistics.mockImplementation((query) => {
    if (query.kind === "contracts") return Promise.resolve({ ...empty, data: { contracts: [] } });
    const next = answers.shift();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next ?? null);
  });
  const loaded = loadPairs();
  await vi.advanceTimersByTimeAsync(1000);
  expect(findSymbol("LATE")).toBeNull();
  await vi.advanceTimersByTimeAsync(60_000);
  await loaded;
  expect(findSymbol("LATE")).toBe("LATEUSDT");
  expect(answers).toHaveLength(0);
});
