import { describe as suite, expect, test } from "vitest";
import type { Coin, Contract, Pair } from "../macro/source";
import { breadth, histogram, previousMost } from "./breadth";
import { compact } from "./format";
import { baseOf, describeContract, goodOf } from "./contracts";
import {
  findSymbol,
  isSymbolName,
  learn,
  learnContracts,
  nameOf,
  shortOf,
  slashed,
  unitOf,
} from "./registry";
import { groupIndex, quadrant, rotation } from "./rotation";
import { coinSector, SECTOR_LISTS } from "./sectors";
import { parseRules, writeRules } from "../screens/rules";
import { FIELD_IDS, match } from "./scan";
import {
  average,
  closeOn,
  correlation,
  drawdown,
  filled,
  paired,
  place,
  prepare,
  regress,
  rsi,
  since,
  type Track,
} from "./stats";
import { coinOf, describe, digitsOf, inClass, unit } from "./assets";
import { parseWatch } from "./lists";
import { venueOf, venuesOf } from "./venue";

const track = (closes: (number | null)[], more: Partial<Track> = {}): Track => ({
  key: "AUSDT",
  first: 1000,
  closes,
  volumes: closes.map(() => 10),
  range: null,
  high: Math.max(...closes.filter((c) => c !== null)),
  low: Math.min(...closes.filter((c) => c !== null)),
  splits: [],
  ...more,
});
const near = (a: number | null, b: number, digits = 6) => expect(a).toBeCloseTo(b, digits);

suite("statistiques d'une paire", () => {
  test("un jour sans échange garde la dernière clôture", () => {
    expect(filled([1, null, null, 4])).toEqual([1, 1, 1, 4]);
  });
  test("variations, moyennes et place comptent le cours comme clôture du jour", () => {
    // Clôtures de 1 à 60, du jour 1000 au jour 1059 ; on est le jour 1060, à 66.
    const b = prepare(track(Array.from({ length: 60 }, (_, i) => i + 1)));
    expect(closeOn(b, 999)).toBeNull();
    expect(closeOn(b, 1059)).toBe(60);
    near(since(b, 66, 1060, 1), 10);
    near(since(b, 66, 1060, 7), (66 / 54 - 1) * 100);
    expect(since(b, 66, 1060, 61)).toBeNull();
    // 42, 43 … 60 font dix-neuf clôtures ; avec 66, la moyenne porte sur vingt.
    near(average(b, 66, 20), (((42 + 60) * 19) / 2 + 66) / 20);
    expect(average(b, 66, 200)).toBeNull();
    expect(place(b, 66)).toBe(1);
    near(place(b, 30.5), 29.5 / 59);
  });
  test("RSI de Wilder, sur une suite de cours de référence", () => {
    const closes = [
      44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61,
      46.28,
    ];
    const b = prepare(track([...closes, 46.28]));
    // Le quinzième cours donne 70,46 ; le suivant, 46,00, donne 66,25.
    near(rsi(b, 46.0), 66.25, 1);
    expect(rsi(prepare(track([1, 2, 3])), 4)).toBeNull();
    expect(rsi(prepare(track(Array.from({ length: 20 }, () => 5))), 5)).toBe(50);
  });
  test("corrélation et droite de régression, sur des valeurs faites à la main", () => {
    const x = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    near(
      correlation(
        x,
        x.map((v) => 3 - 2 * v),
      ),
      -1,
    );
    expect(
      correlation(
        x,
        x.map(() => 1),
      ),
    ).toBeNull();
    expect(correlation([1], [1])).toBeNull();
    // y = 2 + 0,5x, avec un écart de ±0,1 en alternance.
    const y = x.map((v, i) => 2 + 0.5 * v + (i % 2 ? 0.1 : -0.1));
    const fit = regress(x, y)!;
    near(fit.beta, 0.5 + 0.5 / 82.5);
    near(fit.alpha, 2 - (0.5 / 82.5) * 5.5);
    expect(fit.r2).toBeGreaterThan(0.99);
    // Des résidus qui alternent : bien au-dessus de 2.
    expect(fit.watson).toBeGreaterThan(3);
  });
  test("deux paires se comparent sur leurs jours communs", () => {
    const a = prepare(track([1, 2, 4, 8, 16]));
    const b = prepare(track([1, 3, 9], { first: 1002 }));
    const [x, y] = paired(a, b, 90);
    expect(x.map((v) => Math.exp(v))).toEqual([2, 2]);
    expect(y.map((v) => Math.round(Math.exp(v)))).toEqual([3, 3]);
  });
  test("plus forte baisse", () => {
    near(drawdown([1, 4, 2, 3, 1, 5]), -75);
  });
});

suite("ampleur", () => {
  test("extrême des valeurs précédentes, dans une fenêtre glissante", () => {
    expect(previousMost([5, 1, 3, 2, 9], 2, 1)).toEqual([NaN, 5, 5, 3, 3]);
    expect(previousMost([5, 1, 3, 2, 0], 2, -1)).toEqual([NaN, 5, 1, 1, 2]);
  });
  test("hausses, baisses, moyennes et sommets de chaque jour", () => {
    const up = Array.from({ length: 220 }, (_, i) => 100 + i);
    const down = [...up].reverse();
    const bases = [
      ...Array.from({ length: 7 }, () => prepare(track(up, { first: 0 }))),
      ...Array.from({ length: 5 }, () => prepare(track(down, { first: 0 }))),
    ];
    const b = breadth(bases, 219, 3);
    expect(b.days).toEqual([217, 218, 219]);
    expect(b.line).toEqual([2, 4, 6]);
    expect(b.highs).toEqual([7, 7, 7]);
    expect(b.lows).toEqual([5, 5, 5]);
    near(b.above50[2]!, (7 / 12) * 100);
    near(b.above200[2]!, (7 / 12) * 100);
    expect(b.median[0]).toBeGreaterThan(0);
    // Trop peu de paires pour une part.
    expect(breadth(bases.slice(0, 3), 219, 1).above50).toEqual([NaN]);
  });
  test("tranches d'un histogramme", () => {
    expect(histogram([-7, -1, 0, 3, 99], [-5, 0, 5])).toEqual([1, 1, 2, 1]);
  });
});

suite("rotation", () => {
  const days = 200;
  test("un groupe qui bat sa référence de plus en plus vite est en tête", () => {
    const flat = Array.from({ length: days }, () => 100);
    const fast = Array.from({ length: days }, (_, i) => 100 * Math.exp((i / 100) ** 2 / 4));
    const r = rotation(fast, flat)!;
    expect(quadrant(r)).toBe(0);
    expect(r.trail).toHaveLength(8);
    expect(quadrant(rotation(flat, fast)!)).toBe(2);
    expect(rotation(flat.slice(0, 50), flat)).toBeNull();
  });
  test("l'indice d'un groupe est la moyenne des rendements des membres connus", () => {
    const a = prepare(track([100, 110, 121], { first: 0 }));
    const b = prepare(track([50, 50], { first: 1 }));
    // Jour 1 : +10 % seul ; jour 2 : moyenne de +10 % et 0 %.
    const index = groupIndex([a, b], 2, 3);
    [100, 110, 115.5].forEach((v, i) => near(index[i]!, v));
  });
});

const pair = (symbol: string, base: string, more: Partial<Pair> = {}): Pair => ({
  symbol,
  base,
  quote: "USDT",
  tick: 0.01,
  step: 0.001,
  least: 5,
  share: false,
  margin: true,
  ...more,
});
const coin = (symbol: string, price: number, cap: number): Coin => ({
  id: `${symbol.toLowerCase()}-${cap}`,
  symbol,
  name: symbol,
  price,
  cap,
  supply: null,
  limit: null,
  peak: null,
  peakDay: null,
});

suite("ce que cote une paire", () => {
  test("le cours départage deux cryptomonnaies de même code", () => {
    const list = new Map([["ABC", [coin("ABC", 900, 5), coin("ABC", 2, 1)]]]);
    expect(coinOf("ABC", 2.1, list)?.cap).toBe(1);
    expect(coinOf("ABC", 50, list)).toBeNull();
    expect(coinOf("ABC", undefined, list)).toBeNull();
    // Mille unités dans une : 1000SATS.
    expect(unit("1000SATS")).toEqual(["SATS", 1000]);
    expect(unit("1INCH")).toEqual(["1INCH", 1]);
    const sats = new Map([["SATS", [coin("SATS", 0.0000003, 7)]]]);
    expect(coinOf("1000SATS", 0.00031, sats)?.cap).toBe(7);
  });
  test("actions, or, dollars et cryptomonnaies ne se mélangent pas", () => {
    const quote = (last: number) => ({
      ...{ last, open: last, high: last, low: last, volume: 1, ms: 0, turn: 0 },
      way: 0 as const,
    });
    const assets = describe(
      [
        pair("NVDABUSDT", "NVDAB", { share: true }),
        pair("SPYBUSDT", "SPYB", { share: true }),
        pair("PAXGUSDT", "PAXG"),
        pair("USDCUSDT", "USDC"),
        pair("SOLUSDT", "SOL"),
        pair("NEWBUSDT", "NEWB", { share: true }),
      ],
      { ...{ total: 1, volume: 1, bitcoin: 1, ether: 1 }, list: [coin("USDC", 1, 9)] },
      new Map([["USDCUSDT", quote(1)]]),
    );
    const kinds = ["coins", "shares", "funds", "goods"] as const;
    const of = (code: string) => {
      const a = assets.find((x) => x.code === code)!;
      return kinds.filter((k) => inClass(a, k));
    };
    expect(of("NVDA")).toEqual(["shares"]);
    expect(of("SPY")).toEqual(["funds"]);
    expect(of("PAXG")).toEqual(["goods"]);
    expect(of("USDC")).toEqual([]);
    expect(of("SOL")).toEqual(["coins"]);
    // Titre inconnu : il garde son code, parmi les actions.
    expect(of("NEW")).toEqual(["shares"]);
    expect([0.01, 0.00000001, 1].map(digitsOf)).toEqual([2, 8, 0]);
  });
  test("un code n'appartient qu'à un secteur", () => {
    const codes = SECTOR_LISTS.flatMap((l) => l.split(" "));
    expect(codes.filter((c, i) => codes.indexOf(c) !== i)).toEqual([]);
    expect(["WBTC", "BTC", "CHZ", "INCONNU"].map(coinSector)).toEqual([
      "wrapped",
      "l1",
      "fan",
      "coin",
    ]);
  });
  test("noms reconnus dans la barre de commande", () => {
    expect(findSymbol("btc")).toBe("BTCUSDT");
    expect(findSymbol("SOL")).toBeNull();
    learn([
      pair("SOLUSDT", "SOL"),
      pair("NVDABUSDT", "NVDAB", { share: true }),
      pair("ETHBTC", "ETH", { quote: "BTC" }),
    ]);
    expect(findSymbol("sol")).toBe("SOLUSDT");
    expect(findSymbol("NVDA")).toBe("NVDABUSDT");
    expect(findSymbol("ethbtc")).toBe("ETHBTC");
    expect([shortOf("NVDABUSDT"), shortOf("ETHBTC"), shortOf("XYZUSDT")]).toEqual([
      "NVDA",
      "ETHBTC",
      "XYZ",
    ]);
    expect(slashed("NVDABUSDT")).toBe("NVDA/USDT");
    expect(["币安人生USDT", "BTCUSDT"].every(isSymbolName)).toBe(true);
    expect(["", "A&B=CDEF", "../USDT", 5].some(isSymbolName)).toBe(false);
  });
});

suite("contrats perpétuels", () => {
  test("la plateforme se lit dans le symbole", () => {
    const symbols = ["xyz:SP500", "hl:BTC", "XAU-USDT-SWAP", "BTCUSDT"];
    expect(symbols.map(venueOf)).toEqual(["hyperliquid", "hyperliquid", "okx", "binance"]);
    expect(venuesOf(symbols)).toEqual(["binance", "okx", "hyperliquid"]);
    expect(symbols.map(baseOf)).toEqual(["SP500", "BTC", "XAU", "BTCUSDT"]);
    expect(symbols.every(isSymbolName)).toBe(true);
    expect(["xyz:", "autre:BTC", "-SWAP", "xyz:A B"].some(isSymbolName)).toBe(false);
  });
  test("une matière première porte le même nom partout, une cryptomonnaie jamais le sien", () => {
    const codes = ["XAU-USDT-SWAP", "xyz:GOLD", "CL-USDT-SWAP", "xyz:CL"];
    expect(codes.map((s) => describeContract(s, "goods").code)).toEqual([
      "XAU",
      "XAU",
      "WTI",
      "WTI",
    ]);
    // Un jeton dont le code est aussi celui du pétrole.
    expect(describeContract("hl:CL")).toEqual({ code: "CL perp", name: "CL", sector: null });
    expect(describeContract("BTC-USDT-SWAP", "coin").code).toBe("BTC perp");
    expect(describeContract("NVDA-USDT-SWAP", "share").sector).toBe(
      describeContract("xyz:NVDA").sector,
    );
  });
  test("se trouvent par leurs noms, sans prendre celui d'une paire de Binance", () => {
    expect(["or", "brent", "SP500", "nasdaq", "usdjpy"].map(findSymbol)).toEqual(
      ["XAU", "BRENT", "SPX", "NDX", "YEN"].map(goodOf),
    );
    const contract = (symbol: string, base: string, group: Contract["group"]): Contract => ({
      ...{ symbol, base, quote: "USDT", tick: 0.1, step: 1 },
      ...{ lever: 50, listed: null, group },
    });
    learn([pair("BTCUSDT", "BTC")]);
    learnContracts([
      contract("BTC-USDT-SWAP", "BTC", "coin"),
      contract("ZZZ-USDT-SWAP", "ZZZ", "coin"),
    ]);
    expect(findSymbol("BTC")).toBe("BTCUSDT");
    expect(findSymbol("zzz")).toBe("ZZZ-USDT-SWAP");
    // L'ordre d'arrivée des réponses n'y change rien.
    learnContracts([contract("hl:YYY", "YYY", "coin"), contract("xyz:NEWCO", "NEWCO", "share")]);
    expect([findSymbol("yyy"), findSymbol("newco")]).toEqual(["hl:YYY", "xyz:NEWCO"]);
    learnContracts([contract("YYY-USDT-SWAP", "YYY", "coin")]);
    learn([pair("NEWCOBUSDT", "NEWCOB", { share: true })]);
    expect([findSymbol("yyy"), findSymbol("newco")]).toEqual(["YYY-USDT-SWAP", "NEWCOBUSDT"]);
    learnContracts([contract("hl:YYY", "YYY", "coin")]);
    expect(findSymbol("yyy")).toBe("YYY-USDT-SWAP");
    expect(findSymbol("BTC-USDT-SWAP")).toBe("BTC-USDT-SWAP");
    expect([shortOf("BTC-USDT-SWAP"), slashed("xyz:SP500")]).toEqual(["BTC perp", "S&P 500"]);
    expect([unitOf("XAU-USDT-SWAP"), unitOf("NVDABUSDT")]).toEqual(["XAU", "NVDAB"]);
    expect(nameOf("xyz:SILVER")).toBe("Argent|Silver");
  });
});

suite("recherche et listes", () => {
  test("une règle illisible est ignorée, les autres restent", () => {
    const rules = parseRules("rsi<30;volume>1.5;rien>2;week>-3;rm -rf;day>", FIELD_IDS);
    expect(rules).toEqual([
      { field: "rsi", above: false, value: 30 },
      { field: "volume", above: true, value: 1.5 },
      { field: "week", above: true, value: -3 },
    ]);
    expect(writeRules(rules)).toBe("rsi<30;volume>1.5;week>-3");
  });
  test("une mesure inconnue ne respecte aucune règle", () => {
    const asset = describe([pair("AUSDT", "A")], undefined, new Map())[0]!;
    const quote = { last: 11, open: 10, high: 11, low: 10, volume: 3e6, ms: 0, way: 0, turn: 0 };
    const row = { asset, base: null, quote: { ...quote, way: 0 as const } };
    expect(match(row, parseRules("day>5;volume>1", FIELD_IDS), undefined)).toEqual([
      expect.closeTo(10),
      3,
    ]);
    expect(match(row, parseRules("day>5;rsi<99", FIELD_IDS), undefined)).toBeNull();
    expect(match(row, parseRules("day<5", FIELD_IDS), undefined)).toBeNull();
  });
  test("une liste abîmée garde ce qui est lisible", () => {
    expect(parseWatch(null).lists[0]!.symbols).toContain("BTCUSDT");
    const read = parseWatch({
      current: 9,
      lists: [
        { name: " Or ", symbols: ["PAXGUSDT", "PAXGUSDT", 4, "../x"] },
        { name: "", symbols: [] },
        "rien",
      ],
    });
    expect(read).toEqual({ current: 0, lists: [{ name: "Or", symbols: ["PAXGUSDT"] }] });
  });
  test("montants abrégés", () => {
    const s = { language: "fr", format: "fr", timeZone: "UTC" } as never;
    expect(compact(1.434e9, s)).toMatch(/^1,43\sMd$/);
    expect(compact(37_240_000, s)).toMatch(/^37,2\sM$/);
    expect(compact(1.8e12, s)).toMatch(/^1\s800\sMd$/);
    expect(compact(812, s)).toBe("812");
  });
});
