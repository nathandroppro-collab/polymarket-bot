import { expect, test } from "vitest";
import { parseParams } from "../market/instruments";
import { liveOf, shortOf, slashed, unitOf } from "../pairs/registry";
import { HIDDEN, isReplay, replayOf, trueOf, venueOf } from "../pairs/venue";
import { nowOf, setReplayClock } from "./clock";
import { daysOf, openings, parseMoment, strongest, type Minute } from "./model";

const HOUR = 3_600_000;
const at = (text: string) => Date.parse(text);

test("un marché rejoué garde le nom du vrai, un marché caché n'en a pas", () => {
  const btc = replayOf("BTCUSDT");
  expect([isReplay(btc), isReplay("BTCUSDT"), trueOf(btc)]).toEqual([true, false, "BTCUSDT"]);
  expect([shortOf(btc), slashed(btc), unitOf(btc)]).toEqual(["BTC", "BTC/USDT", "BTC"]);
  expect([venueOf(btc), venueOf(replayOf("BTC-USDT-SWAP"))]).toEqual(["binance", "okx"]);
  expect([shortOf(HIDDEN), slashed(HIDDEN), unitOf(HIDDEN)]).toEqual(["X", "X/USDT", "X"]);
  expect([liveOf(btc), liveOf(HIDDEN), liveOf("ETHUSDT")]).toEqual([
    "BTCUSDT",
    "BTCUSDT",
    "ETHUSDT",
  ]);
  // Une disposition enregistrée pendant un replay se relit.
  expect(parseParams({ symbol: btc }).symbol).toBe(btc);
  expect(parseParams({ symbol: "rejeu:../x" }).symbol).toBe("BTCUSDT");
});

test("chaque marché a son heure", () => {
  setReplayClock(5000);
  expect(nowOf(replayOf("BTCUSDT"))).toBe(5000);
  expect(nowOf("BTCUSDT")).toBeGreaterThan(at("2026-01-01"));
  setReplayClock(0);
  expect(nowOf(replayOf("BTCUSDT"))).toBeGreaterThan(at("2026-01-01"));
});

test("les enregistrements se lisent jour par jour, marchés réunis", () => {
  const [from, to] = [at("2026-12-21T22:00Z"), at("2026-12-23T03:00Z")];
  const days = daysOf([
    { symbol: "BTCUSDT", fromMs: from, toMs: to },
    { symbol: "ETHUSDT", fromMs: from + 5000, toMs: to },
    { symbol: "BTCUSDT", fromMs: at("2026-12-20T10:00Z"), toMs: at("2026-12-20T11:00Z") },
  ]);
  expect(days.map((d) => [(d.toMs - d.fromMs) / HOUR, d.symbols.length])).toEqual([
    [3, 2],
    [24, 2],
    [2, 2],
    [1, 1],
  ]);
  expect(days[0]!.fromMs).toBe(at("2026-12-23T00:00Z"));
});

test("les places ouvrent à l'heure de leur ville, été comme hiver, sauf le week-end", () => {
  const of = (day: string) =>
    openings(at(`${day}T00:00Z`), at(`${day}T00:00Z`) + 24 * HOUR).map((m) =>
      new Date(m.ms).toISOString().slice(11, 16),
    );
  expect(of("2026-12-23")).toEqual(["00:00", "08:00", "14:30"]);
  expect(of("2026-07-15")).toEqual(["00:00", "07:00", "13:30"]);
  expect(of("2026-12-26")).toEqual([]);
});

test("les moments forts ne comptent pas deux fois le même mouvement", () => {
  const start = at("2026-12-23T10:00Z");
  let price = 100;
  const minutes = Array.from({ length: 180 }, (_, i): Minute => {
    const open = price;
    // Une seule hausse, de la minute 60 à la minute 70 ; une baisse plus faible ensuite.
    price += i >= 60 && i < 70 ? 1 : i >= 130 && i < 135 ? -0.5 : 0;
    return [start + i * 60_000, open, Math.max(open, price), Math.min(open, price), price, 1];
  });
  const list = strongest(minutes, (v, kind) => `${kind} ${v.toFixed(3)}`);
  const [rise, fall] = ["Forte hausse", "Forte baisse"].map((name) =>
    list.filter((m) => m.name.startsWith(name)),
  );
  expect(rise).toHaveLength(1);
  expect(rise![0]!.detail).toBe("move 0.100");
  expect((rise![0]!.ms - start) / 60_000).toBeGreaterThanOrEqual(55);
  expect(fall).toHaveLength(1);
  // Une minute manquante interdit de comparer les fenêtres qui la contiennent.
  expect(strongest([...minutes.slice(0, 5), ...minutes.slice(6, 19)], String)).toEqual([]);
});

test("une date saisie se lit dans le fuseau choisi", () => {
  const style = { timeZone: "Europe/Paris", format: "fr-FR" } as const;
  expect(parseMoment("2026-12-23T14:30", style)).toBe(at("2026-12-23T13:30Z"));
  expect(parseMoment("2026-07-15T14:30:10", style)).toBe(at("2026-07-15T12:30:10Z"));
  expect(parseMoment("", style)).toBeNaN();
});
