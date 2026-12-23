import { describe, expect, it, vi } from "vitest";
import { option } from "../calc/finance";
import { deals, matches, netByContract, shape, totals, type Leg } from "./flow";
import {
  above,
  atm,
  between,
  crossing,
  exposures,
  gammaProfile,
  greeks,
  greeksOf,
  maxPain,
  payout,
  rank,
  realised,
  slices,
  sum,
  wings,
} from "./math";
import { join, quality, type Contract, type Print, type Trades } from "./source";

// Le moteur n'existe que dans une page ; ces calculs s'en passent.
vi.mock("../backend", () => ({ backend: {} }));

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 22);
const contract = (over: Partial<Contract>): Contract => ({
  name: `X-${over.strike ?? 100}-${over.call === false ? "P" : "C"}`,
  expiry: NOW + 73 * DAY,
  strike: 100,
  call: true,
  bid: null,
  ask: null,
  mark: 0.05,
  iv: 50,
  open: 10,
  volume: 0,
  forward: 100,
  ...over,
});
const print = (over: Partial<Print>): Print => ({
  order: 1,
  ms: NOW,
  name: "X-100-C",
  expiry: NOW + 73 * DAY,
  strike: 100,
  call: true,
  bought: true,
  price: 0.05,
  mark: 0.05,
  amount: 1,
  iv: 50,
  index: 100,
  block: false,
  group: null,
  liquidation: false,
  ...over,
});

describe("grecques des options", () => {
  /** Prix de Black (1976) à taux nul. */
  const price = (call: boolean, f: number, k: number, t: number, iv: number) =>
    option({ call, spot: f, strike: k, time: t, rate: 0, yield: 0, volatility: iv / 100 }).price;
  it("égalent les différences finies du prix", () => {
    for (const call of [true, false])
      for (const [f, k, t, iv] of [
        [100, 100, 0.2, 50],
        [100, 130, 0.5, 80],
        [45_000, 38_000, 0.05, 65],
      ] as const) {
        const g = greeks(call, f, k, t, iv);
        const h = f * 1e-4;
        const p = (df = 0, dt = 0, dv = 0) => price(call, f + df, k, t + dt, iv + dv);
        const delta = (dt = 0, dv = 0) => (p(h, dt, dv) - p(-h, dt, dv)) / (2 * h);
        expect(g.delta).toBeCloseTo(delta(), 6);
        expect((g.gamma * f * h ** 2) / h ** 2).toBeCloseTo(
          ((p(h) - 2 * p() + p(-h)) / h ** 2) * f,
          3,
        );
        expect(g.vega / f).toBeCloseTo((p(0, 0, 0.01) - p(0, 0, -0.01)) / 0.02 / f, 7);
        expect(g.theta / f).toBeCloseTo((p(0, -1e-5) - p(0, 1e-5)) / 2e-5 / 365 / f, 7);
        expect(g.vanna).toBeCloseTo((delta(0, 0.01) - delta(0, -0.01)) / 0.02, 5);
        expect(g.charm).toBeCloseTo((delta(-1e-5) - delta(1e-5)) / 2e-5 / 365, 4);
      }
  });
});

describe("échéances", () => {
  const strikes = [60, 70, 80, 90, 100, 110, 120, 130, 140];
  const flat = strikes.flatMap((strike) => [
    contract({ strike, call: true }),
    contract({ strike, call: false }),
  ]);
  it("tire le sourire des options hors de la monnaie et oublie les échéances passées", () => {
    const [s, ...rest] = slices([...flat, contract({ expiry: NOW - 1 })], NOW);
    expect(rest).toHaveLength(0);
    expect(s!.smile.map((p) => p.strike)).toEqual(strikes);
    expect(s!.time).toBeCloseTo(0.2, 12);
    expect(atm(s!)).toBe(50);
    expect(wings(s!)).toEqual({ reversal: 0, butterfly: 0 });
  });
  it("mesure l'asymétrie : puts plus chers, valeur négative", () => {
    const tilted = strikes.map((strike) =>
      contract({ strike, call: strike >= 100, iv: 50 + (100 - strike) * 0.2 }),
    );
    expect(wings(slices(tilted, NOW)[0]!)!.reversal).toBeLessThan(-3);
  });
  it("sourire plat : la probabilité est celle de la loi log-normale", () => {
    const root = 0.5 * Math.sqrt(0.2);
    const [half, high] = above(slices(flat, NOW)[0]!, [100, 120]);
    // N(−σ√T / 2) et N(−ln(1,2) / σ√T − σ√T / 2), lus dans une table.
    expect(root).toBeCloseTo(0.2236, 4);
    expect(half).toBeCloseTo(0.4555, 3);
    expect(high).toBeCloseTo(0.1769, 3);
    expect(above(slices(flat, NOW)[0]!, [200])).toEqual([null]);
  });
  it("douleur maximale et valeur payée, à la main", () => {
    const list = [
      contract({ strike: 90, call: true, open: 5 }),
      contract({ strike: 100, call: true, open: 10 }),
      contract({ strike: 100, call: false, open: 20 }),
      contract({ strike: 110, call: false, open: 1 }),
    ];
    // À 100 : 5 × 10 aux calls, 1 × 10 aux puts. À 90 : 200 + 20. À 110 : 100 + 100.
    expect(payout(list, 100)).toEqual({ calls: 50, puts: 10 });
    expect(payout(list, 90)).toEqual({ calls: 0, puts: 220 });
    expect(maxPain(list)).toBe(100);
    expect(maxPain([contract({ open: 0 })])).toBeNull();
  });
  it("interpole sans rien prolonger", () => {
    const line: [number, number][] = [
      [1, 10],
      [3, 30],
    ];
    expect(between(line, 2)).toBe(20);
    expect(between(line, 3.1)).toBeNull();
  });
});

describe("exposition des teneurs de marché", () => {
  const list = [contract({ strike: 105, open: 7 }), contract({ strike: 95, call: false, open: 4 })];
  const net = new Map([[list[0]!.name, 3]]);
  it("suit l'hypothèse choisie", () => {
    const g = list.map((c) => greeksOf(c, NOW).gamma * 100);
    const gamma = (dealers: "classic" | "short" | "flow") =>
      exposures(list, dealers, net, NOW).map((e) => e.gamma);
    expect(gamma("classic")[0]).toBeCloseTo(7 * g[0]!, 12);
    expect(gamma("classic")[1]).toBeCloseTo(-4 * g[1]!, 12);
    expect(gamma("short")[0]).toBeCloseTo(-7 * g[0]!, 12);
    // Les clients ont acheté 3 calls : les teneurs les ont vendus. Aucun échange sur le put.
    expect(gamma("flow")[0]).toBeCloseTo(-3 * g[0]!, 12);
    expect(gamma("flow")[1]).toBeCloseTo(0, 12);
  });
  it("le profil passe par la somme au prix actuel, et son zéro se trouve", () => {
    const total = exposures(list, "classic", net, NOW).reduce((n, e) => n + e.gamma, 0);
    expect(gammaProfile(list, "classic", net, NOW, [0])[0]).toBeCloseTo(total, 10);
    expect(crossing([-0.2, -0.1, 0, 0.1], [3, 1, -1, 1])).toBeCloseTo(-0.05, 12);
    expect(crossing([0, 1], [1, 2])).toBeNull();
  });
});

describe("volatilité réalisée et rang", () => {
  it("annualise l'écart type des rendements quotidiens", () => {
    // Rendements +1 %, −1 %, +1 %, −1 % : écart type 1,1547 %, × √365.
    const closes = [100];
    for (const r of [0.01, -0.01, 0.01, -0.01]) closes.push(closes.at(-1)! * Math.exp(r));
    const out = realised(closes, 4);
    expect(out.slice(0, 4)).toEqual([null, null, null, null]);
    expect(out[4]).toBeCloseTo(1.1547 * Math.sqrt(365), 2);
  });
  it("situe la dernière valeur", () => {
    expect(rank([10, 20, 30, 15])).toEqual({ rank: 0.25, percentile: 0.25 });
    expect(rank([5, 5])).toBeNull();
  });
});

describe("flux d'options", () => {
  it("réunit les exécutions d'un même ordre et les jambes d'un bloc", () => {
    const list = deals([
      print({ order: 1 }),
      print({ order: 2, ms: NOW + 400, amount: 3, price: 0.07 }),
      print({ order: 3, ms: NOW + 450, bought: false }),
      print({ order: 4, ms: NOW + 1000 }),
      print({ order: 5, ms: NOW + 2000, block: true, group: "B1" }),
      print({ order: 6, ms: NOW + 2000, block: true, group: "B1", strike: 120, bought: false }),
    ]);
    expect(list.map((d) => [d.id, d.origin, d.executions])).toEqual([
      [1, "burst", 2],
      [3, "single", 1],
      [4, "single", 1],
      [5, "block", 2],
    ]);
    const [first] = list;
    // Un contrat à 0,05 et trois à 0,07, indice 100 : 5 + 21 dollars.
    expect(first!.premium).toBeCloseTo(26, 10);
    expect(first!.legs[0]!.price).toBeCloseTo(0.065, 12);
    // Payé 6 dollars de plus que la référence de 20 : 6 / 26.
    expect(first!.edge).toBeCloseTo((6 / 26) * 100, 10);
  });
  const leg = (strike: number, call: boolean, bought: boolean, amount = 1, expiry = 1): Leg => ({
    name: `${strike}${call}`,
    expiry,
    strike,
    call,
    bought,
    amount,
    price: 1,
    iv: 50,
  });
  it.each([
    ["callSpread", [leg(100, true, true), leg(110, true, false)]],
    ["ratio", [leg(100, true, true), leg(110, true, false, 2)]],
    ["straddle", [leg(100, true, true), leg(100, false, true)]],
    ["strangle", [leg(90, false, true), leg(110, true, true)]],
    ["riskReversal", [leg(90, false, false), leg(110, true, true)]],
    ["calendar", [leg(100, true, false), leg(100, true, true, 1, 2)]],
    ["diagonal", [leg(100, true, false), leg(110, true, true, 1, 2)]],
    ["butterfly", [leg(90, true, true), leg(100, true, false, 2), leg(110, true, true)]],
    [
      "ironCondor",
      [leg(80, false, true), leg(90, false, false), leg(110, true, false), leg(120, true, true)],
    ],
    [
      "ironButterfly",
      [leg(90, false, true), leg(100, true, false), leg(100, false, false), leg(110, true, true)],
    ],
    ["custom", [leg(100, true, true), leg(110, true, true)]],
  ] as const)("reconnaît la stratégie %s", (name, legs) => {
    expect(shape(legs)).toBe(name);
  });
  it("filtre et additionne sans perdre de prime", () => {
    const list = deals([
      print({ order: 1, amount: 10 }),
      print({ order: 2, ms: NOW + 1000, name: "X-90-P", call: false, strike: 90, bought: false }),
    ]);
    const all = { origin: "all", type: "all", side: "all", within: 0, least: 0 } as const;
    expect(list.filter((d) => matches(d, all))).toHaveLength(2);
    expect(list.filter((d) => matches(d, { ...all, type: "put" }))).toHaveLength(1);
    expect(list.filter((d) => matches(d, { ...all, side: "bought", least: 50 }))).toHaveLength(1);
    expect(list.filter((d) => matches(d, { ...all, within: 30 }))).toHaveLength(0);
    const t = totals(list);
    expect(t.callsBought).toBeCloseTo(50, 10);
    expect(t.putsSold).toBeCloseTo(5, 10);
    expect(t.callsBought + t.callsSold + t.putsBought + t.putsSold).toBeCloseTo(t.premium, 10);
    // Acheter un call et vendre un put : deux paris sur la hausse.
    expect(list.every((d) => d.delta > 0)).toBe(true);
    expect([...netByContract([print({}), print({ amount: 4, bought: false })])]).toEqual([
      ["X-100-C", -3],
    ]);
  });
});

describe("réponses de la plateforme", () => {
  const trades = (over: Partial<Trades>): Trades => ({
    receivedMs: NOW,
    error: null,
    since: 0,
    last: 0,
    prints: [],
    ...over,
  });
  it("ajoute les nouvelles exécutions et oublie celles de plus de 24 heures", () => {
    const known = trades({
      last: 2,
      prints: [print({ order: 1, ms: NOW - DAY + 10 }), print({ order: 2 })],
    });
    const fresh = trades({ receivedMs: NOW + 20, last: 3, prints: [print({ order: 3 })] });
    expect(join(known, fresh).prints.map((p) => p.order)).toEqual([2, 3]);
    // Le moteur a redémarré : sa liste remplace la nôtre.
    expect(join(known, trades({ last: 1, prints: [print({ order: 1 })] })).prints).toHaveLength(1);
  });
  it("prend la qualité de la réponse la plus en retard", () => {
    const chain = { receivedMs: NOW - 5000, error: null, index: 1, contracts: [] };
    const both = (late: number, error: string | null = null) =>
      quality(
        [
          { kind: "chain", value: chain },
          { kind: "trades", value: trades({ receivedMs: NOW - late, error }) },
        ],
        NOW,
      );
    expect(both(1000)).toEqual({ quality: "live", updatedMs: NOW - 5000, error: null });
    expect(both(30_000).quality).toBe("interrupted");
    expect(both(1000, "panne")).toMatchObject({ quality: "interrupted", error: "panne" });
    expect(quality([{ kind: "chain", value: null }], NOW)).toEqual({ quality: "none" });
    // Rejouée, une réponse a l'âge de l'enregistrement : seule une panne l'interrompt.
    const old = { ...chain, receivedMs: 1000 };
    const replayed = (error: string | null) =>
      quality([{ kind: "chain", value: { ...old, error } }], null).quality;
    expect([replayed(null), replayed("panne")]).toEqual(["replay", "interrupted"]);
  });
  it("additionne les contrats", () =>
    expect(sum([contract({ open: 2 }), contract({ open: 5 })], (c) => c.open)).toBe(7));
});
