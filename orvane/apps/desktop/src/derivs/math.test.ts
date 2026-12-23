import { describe, expect, it, vi } from "vitest";
import type { Contract, Curve, Derivative, Series, Spot } from "../macro/source";
import {
  added,
  annualBasis,
  coins,
  constantBasis,
  cumulative,
  gap,
  heard,
  liquidationLevels,
  nameOf,
  perEight,
  premium,
  priced,
  seriesOf,
  settles,
  smooth,
  sum,
  tether,
  yearly,
  type States,
} from "./math";
import { families } from "./useStates";

vi.mock("../backend", () => ({ backend: {} }));

const DAY = 86_400_000;
const HOUR = 3_600_000;
const perp = (change: Partial<Derivative>): Derivative => ({
  symbol: "A",
  base: "BTC",
  expires: null,
  mark: 100,
  index: 100,
  interest: 1e6,
  volume: 2e6,
  funding: 0.0001,
  hours: 8,
  next: null,
  ...change,
});
const hours = (values: number[], start = 0): Series => ({
  key: "x",
  days: values.map((_, i) => start + i / 24),
  values,
});

describe("financement", () => {
  it("se compare en taux annuel et par huit heures", () => {
    // 0,01 % toutes les huit heures, et le même payé chaque heure.
    expect(yearly(0.0001, 8)).toBeCloseTo(10.95, 6);
    expect(yearly(0.0000125, 1)).toBeCloseTo(10.95, 6);
    expect(perEight(0.0000125, 1)).toBeCloseTo(0.01, 9);
  });

  it("se moyenne sur les dernières heures, quel que soit le rythme", () => {
    expect(smooth(hours([2, 4, 6, 8]), 2)!.values).toEqual([2, 3, 5, 7]);
    // Une valeur toutes les huit heures : trois par jour.
    const slow: Series = { key: "x", days: [0, 1 / 3, 2 / 3, 1], values: [3, 6, 9, 12] };
    expect(smooth(slow, 24)!.values).toEqual([3, 4.5, 6, 9]);
    expect(smooth(undefined, 24)).toBeUndefined();
  });
});

describe("contrats perpétuels", () => {
  it("se pondèrent par la position ouverte", () => {
    const s = sum([
      perp({ interest: 3e6, funding: 0.0001, mark: 101 }),
      perp({ interest: 1e6, funding: -0.0001, mark: 99 }),
      perp({ interest: null, volume: null, funding: null, mark: null }),
    ])!;
    expect([s.interest, s.volume, s.count]).toEqual([4e6, 4e6, 3]);
    expect(s.funding).toBeCloseTo(5.475, 3);
    expect(s.basis).toBeCloseTo(0.5, 3);
    // Le cours est celui du plus gros contrat.
    expect(s.mark).toBe(101);
    expect(sum([])).toBeNull();
  });

  it("se réunissent sous un seul nom, du plus gros au plus petit", () => {
    const states: States = {
      okx: [perp({ base: "PEPE", interest: 5 }), perp({ expires: 1, interest: 1e9 })],
      hyperliquid: [perp({ base: "kPEPE", interest: 7 }), perp({ interest: 100 })],
      kraken: [],
      deribit: [],
    };
    const list = coins(states);
    expect(list.map((c) => [c.name, c.all.interest])).toEqual([
      ["BTC", 100],
      ["PEPE", 12],
    ]);
    expect(list[1]!.by.hyperliquid!.interest).toBe(7);
    expect(list[1]!.by.kraken).toBeUndefined();
    expect(["kPEPE", "1000SATS", "KAVA"].map(nameOf)).toEqual(["PEPE", "SATS", "KAVA"]);
  });
});

describe("flux", () => {
  const curve = (key: string, values: number[]): Curve => ({
    key,
    ms: values.map((_, i) => i * HOUR),
    values,
  });
  it("se cumulent à la fin de chaque heure, depuis la date choisie", () => {
    const [buy, sell] = [curve("b", [5, 3, 9]), curve("s", [1, 4, 2])].map((c) =>
      seriesOf([c], c.key),
    );
    const all = cumulative(buy, sell, 0)!;
    expect(all.values).toEqual([4, 3, 10]);
    expect(all.days[0]).toBeCloseTo(1 / 24, 9);
    expect(cumulative(buy, sell, 1 / 24 - 1e-6)!.values).toEqual([-1, 6]);
    expect(cumulative(buy, undefined, 0)).toBeUndefined();
    expect(cumulative(buy, sell, 9)).toBeUndefined();
  });
  it("s'additionnent même si une plateforme manque une heure", () => {
    const a = hours([1, 2]);
    const b: Series = { key: "b", days: [1 / 24, 2 / 24], values: [10, 20] };
    expect(added([a, undefined, b], "somme")!.values).toEqual([1, 12, 20]);
    expect(added([undefined], "somme")).toBeUndefined();
  });
});

describe("base", () => {
  const now = Date.UTC(2026, 11, 23);
  it("se ramène à l'année, sauf trop près de l'échéance", () => {
    expect(annualBasis(101, 100, now + 73 * DAY, now)).toBeCloseTo(5, 6);
    expect(annualBasis(101, 100, now + 6 * DAY, now)).toBeNull();
    expect(annualBasis(null, 100, now + 73 * DAY, now)).toBeNull();
  });
  it("à échéance constante se lit entre deux contrats", () => {
    const close = now + DAY;
    // Vingt jours avant la durée voulue à 4 %, quarante après à 7 %.
    const at = (days: number, rate: number): Curve => ({
      key: String(close + days * DAY),
      ms: [now],
      values: [100 * (1 + (rate / 100) * (days / 365))],
    });
    const index: Curve = { key: "index", ms: [now], values: [100] };
    const s = constantBasis([index, at(70, 4), at(130, 7), at(400, 50)], 90);
    expect(s.values).toHaveLength(1);
    expect(s.values[0]).toBeCloseTo(5, 6);
    expect(s.days).toEqual([close / DAY]);
    // Une seule échéance : aucune lecture inventée au-delà.
    expect(constantBasis([index, at(70, 4)], 90).values).toEqual([]);
    expect(constantBasis(undefined, 90).values).toEqual([]);
  });
  it("dit dans quelle monnaie un contrat se règle", () => {
    expect(settles("deribit", "BTC-26MAR27", "BTC")).toBe("BTC");
    expect(settles("deribit", "BTC_USDC-26MAR27", "BTC")).toBe("USDC");
    expect(settles("kraken", "FF_XBTUSD_270326", "BTC")).toBe("USD");
    expect(settles("okx", "BTC-USD-270326", "BTC")).toBe("BTC");
    expect(settles("okx", "BTC-USD_UM-270326", "BTC")).toBe("USD");
  });
});

describe("écarts entre plateformes", () => {
  const spot = (
    venue: Spot["venue"],
    base: string,
    quote: Spot["quote"],
    bid: number,
    ask: number,
  ) => ({ venue, base, quote, bid, ask, volume: 1 }) satisfies Spot;
  const spots = [
    spot("binance", "BTC", "USDT", 100, 101),
    spot("kraken", "BTC", "USD", 103, 104),
    spot("kraken", "USDT", "USD", 0.99, 0.99),
    spot("coinbase", "USDT", "USD", 1.01, 1.01),
  ];
  it("se calculent en dollars, avant et après frais", () => {
    expect(tether(spots)).toBeCloseTo(1, 9);
    const [a, b] = priced(spots, "BTC");
    expect([a!.venue, b!.venue]).toEqual(["binance", "kraken"]);
    const fees = { binance: 0, okx: 0, coinbase: 0, kraken: 1 };
    const { gross, net } = gap(a!, b!, fees);
    expect(gross).toBeCloseTo((103 / 101 - 1) * 1e4, 6);
    expect(net).toBeCloseTo(((103 * 0.99) / 101) * 1e4 - 1e4, 6);
  });
  it("ignorent une plateforme en USDT si l'USDT n'a pas de prix", () => {
    expect(priced(spots.slice(0, 2), "BTC").map((p) => p.venue)).toEqual(["kraken"]);
  });
  it("la prime de Coinbase s'arrête à la dernière heure entière", () => {
    const curve = (key: string, values: number[]): Curve => ({
      key,
      ms: values.map((_, i) => i * HOUR),
      values,
    });
    const curves = [
      curve("coinbase", [101, 100, 90]),
      curve("binance", [100, 100, 100]),
      curve("usdt", [1, 1, 1]),
    ];
    const s = premium(curves, 2 / 24)!;
    expect(s.values[0]).toBeCloseTo(100, 6);
    expect(s.values).toHaveLength(2);
    expect(premium(curves.slice(1), 1)).toBeUndefined();
  });
});

describe("liquidations", () => {
  it("probables se placent sous le cours pour les acheteurs, au-dessus pour les vendeurs", () => {
    const interest = hours([100, 200, 200]);
    const price = hours([1000, 1000, 1000]);
    const l = liquidationLevels(interest, price, 1000, "low", 30, 60)!;
    const all = (side: number[]) => side.reduce((n, v) => n + v, 0);
    // Cent de positions nouvelles : la moitié de chaque côté.
    expect(all(l.longs)).toBeCloseTo(50, 6);
    expect(all(l.shorts)).toBeCloseTo(50, 6);
    const middle = l.longs.length / 2;
    expect(all(l.longs.slice(middle))).toBe(0);
    expect(all(l.shorts.slice(0, middle))).toBe(0);
    // Levier 10 : 10 % moins la marge de maintien, soit 9,5 %.
    const at = Math.floor((-9.5 + 30) / l.step);
    expect(l.longs[at]).toBeCloseTo(17.5, 6);
  });
  it("disparaissent quand le cours les franchit ou que les positions se ferment", () => {
    const total = (values: number[], prices: number[]) => {
      const l = liquidationLevels(hours(values), hours(prices), prices.at(-1)!, "low", 30, 60)!;
      return [l.longs, l.shorts].map((s) => Math.round(s.reduce((n, v) => n + v, 0)));
    };
    // Une chute de 12 % liquide les leviers de 10 et plus : il ne reste que le levier de 5.
    expect(total([100, 200, 200], [1000, 1000, 880])[0]).toBe(23);
    // La moitié des positions se ferme.
    expect(total([100, 200, 100], [1000, 1000, 1000])).toEqual([25, 25]);
    expect(liquidationLevels(undefined, hours([1]), 1, "low")).toBeNull();
  });
  it("comptent les heures d'écoute dans une période", () => {
    const listened = [
      [0, 2 * HOUR],
      [5 * HOUR, 9 * HOUR],
    ] as const;
    expect(heard(listened, HOUR, 6 * HOUR)).toBe(2);
    expect(heard([], 0, HOUR)).toBe(0);
  });
});

describe("familles de contrats", () => {
  it("séparent cryptos, actions et marchés, même pour un code partagé", () => {
    const contract = (symbol: string, base: string, group: Contract["group"]) =>
      ({ symbol, base, group }) as Contract;
    const known = families([
      [contract("BTC-USDT-SWAP", "BTC", "coin"), contract("XAU-USDT-SWAP", "XAU", "goods")],
      [contract("hl:kPEPE", "kPEPE", "coin"), contract("xyz:SPCX", "SPCX", "share")],
    ]);
    expect([...known]).toEqual([
      ["BTC", "coins"],
      ["XAU", "goods"],
      ["PEPE", "coins"],
      ["SPCX", "shares"],
    ]);
  });
});
