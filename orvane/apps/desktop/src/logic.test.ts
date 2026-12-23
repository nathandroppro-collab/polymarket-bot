import { describe, expect, test, expectTypeOf } from "vitest";
import { parseCommand } from "./commands/parse";
import { PLANNED } from "./commands/planned";
import { score } from "./commands/search";
import { formatNumber, formatQuantity, formatTime, zoneLabel, zoneOffset } from "./format";
import { DICTIONARIES } from "./i18n";
import { Bars, parseFrame } from "./market/frame";
import { parseMarketArgs, parseParams } from "./market/instruments";
import type { Pair } from "./macro/source";
import { crosses, niceStep, timeStep, Viewport } from "./market/scale";
import { percentile } from "./measure";
import { learn } from "./pairs/registry";
import { DEFAULT_SETTINGS, isContact, parseSettings } from "./settings";
import { ACTIONS, actionFor, comboFor, comboOf, isAssignable, type KeyInput } from "./shortcuts";

const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

import type { GROUPS, GroupId, ModuleCode } from "./modules";

test("chaque module figure dans le menu", () => {
  type Listed = (typeof GROUPS)[GroupId][number];
  expectTypeOf<Exclude<ModuleCode, Listed>>().toBeNever();
});

test("aucun nom de commande n'en désigne deux", async () => {
  const { SCREENS } = await import("./screens/catalog");
  const { MORE_SCREENS } = await import("./screens/more");
  const names = [...SCREENS, ...MORE_SCREENS].flatMap((x) => [x.code, ...x.aliases]);
  const twice = names.filter((n, i) => names.indexOf(n) !== i);
  expect(twice).toEqual([]);
  for (const x of [...SCREENS, ...MORE_SCREENS])
    for (const t of x.tabs)
      for (const { blocks } of t.rows)
        for (const [b] of blocks)
          if (b.type === "plot") expect(b.series.length, x.code).toBeLessThan(5);
});

describe("lecture des commandes", () => {
  const commands = [
    { code: "REGLAGES", aliases: ["SETTINGS"] },
    { code: "ESPACE", aliases: [] },
    { code: "GRAPH", aliases: ["CHART"], market: true },
    { code: "DOM", aliases: [], market: true },
  ];
  const parse = (s: string) => parseCommand(s, commands, PLANNED);

  test("code, autre nom, accents et casse", () => {
    for (const s of ["reglages", " Réglages ", "settings"])
      expect(parse(s)).toEqual({ kind: "command", code: "REGLAGES", args: "" });
  });
  test("les arguments gardent leur casse", () => {
    expect(parse("espace  Or   du matin")).toEqual({
      kind: "command",
      code: "ESPACE",
      args: "Or du matin",
    });
  });
  test("une commande future donne sa phase, avec ou sans symbole", () => {
    expect(parse("XAUUSD ASSISTANT")).toEqual({ kind: "planned", code: "ASSISTANT", phase: 10 });
    expect(parse("BTC ASSISTANT 1m")).toEqual({ kind: "planned", code: "ASSISTANT", phase: 10 });
    expect(parse("assistant")).toEqual({ kind: "planned", code: "ASSISTANT", phase: 10 });
  });
  test("vide et inconnu", () => {
    expect(parse("  ")).toEqual({ kind: "empty" });
    expect(parse("XAUUSD")).toEqual({ kind: "unknown", text: "XAUUSD" });
    expect(parse("constructor")).toEqual({ kind: "unknown", text: "constructor" });
  });
  test("commandes de marché, symbole avant ou après", () => {
    const dom = { kind: "command", code: "DOM" };
    expect(parse("btc dom")).toEqual({ ...dom, args: "btc" });
    expect(parse("DOM ETH")).toEqual({ ...dom, args: "ETH" });
    const graph = { kind: "command", code: "GRAPH" };
    expect(parse("ETH chart 5m")).toEqual({ ...graph, args: "ETH 5m" });
    expect(parse("ETH 1h")).toEqual({ ...graph, args: "ETH 1h" });
    expect(parse("BTCUSDT")).toEqual({ ...graph, args: "BTCUSDT" });
    expect(parse("BTC zzz")).toEqual({ kind: "unknown", text: "BTC zzz" });
  });
  test("une cryptomonnaie qui porte le nom d'une fonction", () => {
    learn(["FLOW", "FLUX"].map((base) => ({ base, symbol: `${base}USDT`, quote: "USDT" }) as Pair));
    const own = [
      ...commands,
      { code: "FLOW", aliases: ["FOOTPRINT"], market: true },
      { code: "FLUX", aliases: [] },
    ];
    const read = (s: string) => parseCommand(s, own, PLANNED);
    const command = (code: string, args = "") => ({ kind: "command", code, args });
    expect(read("flux")).toEqual(command("FLUX"));
    expect(read("FLOW 5m")).toEqual(command("FLOW", "5m"));
    expect(read("FLUX GRAPH 1h")).toEqual(command("GRAPH", "FLUX 1h"));
    expect(read("FLOW FLOW")).toEqual(command("FLOW", "FLOW"));
    expect(read("FLOW FLUX")).toEqual(command("FLOW", "FLUX"));
  });
  test("une société avant ou après l'écran qui la montre", () => {
    const own = [...commands, { code: "FUND", aliases: ["FA"], company: true }];
    const read = (s: string) => parseCommand(s, own, PLANNED);
    const fund = (args: string) => ({ kind: "command", code: "FUND", args });
    expect(read("msft fund")).toEqual(fund("msft"));
    expect(read("FA MSFT")).toEqual(fund("MSFT"));
    expect(read("fund coca cola")).toEqual(fund("coca cola"));
    // Une commande qui n'est pas de société ne prend rien devant elle.
    expect(read("msft reglages")).toEqual({ kind: "unknown", text: "msft reglages" });
  });
  test("symbole et période", () => {
    expect(parseMarketArgs("eth 5M")).toEqual({ symbol: "ETHUSDT", interval: "5m" });
    expect(parseMarketArgs("")).toEqual({});
    for (const wrong of ["ETH BTC", "7m", "BTC 1m 5m"]) expect(parseMarketArgs(wrong)).toBeNull();
  });
  test("aucune commande livrée n'est aussi annoncée comme future", () => {
    for (const code of Object.keys(DICTIONARIES.fr.title)) expect(PLANNED).not.toHaveProperty(code);
  });
});

test("la recherche classe exact > préfixe > mot du titre > sous-séquence", () => {
  const s = (q: string) => score(q, ["REGLAGES", "SETTINGS"], "Réglages de l'affichage");
  const ranks = [s("reglages"), s("régl"), s("affich"), s("rgs")];
  expect([...ranks].sort((a, b) => b - a)).toEqual(ranks);
  expect(ranks.every((r) => r > 0)).toBe(true);
  expect(s("zzz")).toBe(0);
});

describe("raccourcis", () => {
  test("écriture canonique", () => {
    expect(comboOf(key("k", { ctrlKey: true }))).toBe("Ctrl+K");
    expect(comboOf(key("k", { metaKey: true }))).toBe("Ctrl+K");
    expect(comboOf(key("ArrowUp", { altKey: true, shiftKey: true }))).toBe("Alt+Shift+ArrowUp");
    expect(comboOf(key("Control", { ctrlKey: true }))).toBeNull();
  });
  test("les valeurs d'origine sont uniques et attribuables", () => {
    expect(new Set(ACTIONS.map((a) => a.combo)).size).toBe(ACTIONS.length);
    for (const a of ACTIONS) expect(isAssignable(a.combo), a.combo).toBe(true);
    expect(isAssignable("A")).toBe(false);
    expect(isAssignable("Shift+A")).toBe(false);
  });
  test("un raccourci modifié remplace l'ancien", () => {
    const o = { commandBar: "Ctrl+P" };
    expect(comboFor("commandBar", o)).toBe("Ctrl+P");
    expect(actionFor("Ctrl+P", o)).toBe("commandBar");
    expect(actionFor("Ctrl+K", o)).toBeUndefined();
  });
});

describe("réglages stockés", () => {
  test("une donnée absente ou absurde reprend sa valeur d'origine", () => {
    for (const raw of [null, undefined, 3, "x", [], {}, { theme: 4, shortcuts: null }])
      expect(parseSettings(raw)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings({ timeZone: "Mars/Olympus" }).timeZone).toBe("local");
  });
  test("adresse pour la SEC : complète, ou aucune", () => {
    expect(["", "nom@exemple.fr", "a.b+c@sous.exemple.com"].every(isContact)).toBe(true);
    const wrong = ["nom", "nom@", "nom@exemple", "deux mots@exemple.fr", "a@b.fr\r\nHost: x"];
    expect(wrong.filter(isContact)).toEqual([]);
    expect(parseSettings({ contact: "nom@exemple.fr" }).contact).toBe("nom@exemple.fr");
    for (const contact of [...wrong, 3, null]) expect(parseSettings({ contact }).contact).toBe("");
  });
  test("aller-retour", () => {
    const s = {
      ...DEFAULT_SETTINGS,
      theme: "light" as const,
      timeZone: "Asia/Tokyo",
      shortcuts: { commandBar: "Ctrl+P" },
      history: ["SOURCES"],
    };
    expect(parseSettings(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
});

test("heures et nombres suivent le fuseau et le format choisis", () => {
  const t = Date.UTC(2026, 0, 15, 14, 30, 5);
  const ny = { timeZone: "America/New_York", format: "en-GB" as const };
  expect(formatTime(t, ny)).toBe("09:30:05");
  expect(zoneLabel(t, ny)).toBe("UTC-5");
  expect(formatTime(t, { timeZone: "UTC", format: "fr-FR" }, "full")).toBe("15/01/2026 14:30:05");
  expect(formatNumber(1234.5, ny, 2)).toBe("1,234.50");
  // Ce qui s'arrondit à zéro n'a pas de signe.
  expect([-0.004, -0, 0.004].map((v) => formatNumber(v, ny, 2))).toEqual(["0.00", "0.00", "0.00"]);
  expect([-0.005, -0.4, -0.6].map((v, i) => formatNumber(v, ny, i ? 0 : 2))).toEqual([
    "-0.01",
    "0",
    "-1",
  ]);
});

test("percentile au rang le plus proche, vérifié à la main", () => {
  const v = [5, 1, 4, 2, 3];
  expect(percentile(v, 0.5)).toBe(3);
  expect(percentile(v, 0.99)).toBe(5);
  expect(percentile([7], 0.01)).toBe(7);
  expect(percentile([], 0.5)).toBeNaN();
});

describe("données de marché", () => {
  test("lecture d'une image d'état", () => {
    const f = parseFrame(Float64Array.from([9, 4, 2, 3, 0, 0, 5, 1, 77, 10, 20]));
    expect([f.replayMs, f.oldestMs, f.rank]).toEqual([9, 4, 2]);
    expect(f.views.map((v) => [v.quality, v.updatedMs, [...v.body]])).toEqual([
      ["none", 0, []],
      ["live", 77, [10, 20]],
    ]);
    expect(() => parseFrame(Float64Array.from([9, 4, 2, 6, 1, 0]))).toThrow("FRAME_FORMAT");
  });
  test("les barres se complètent sans doublon", () => {
    const bar = (start: number, close: number) => [start, 1, 2, 0, close, 5, 6, 7];
    const bars = new Bars(8);
    const receive = (...body: number[]) => bars.receive(Float64Array.from(body));
    expect(receive(3, 1, ...bar(10, 1), ...bar(20, 1))).toBe(2);
    expect(receive(3, 0, ...bar(20, 9))).toBe(0);
    expect(receive(3, 0, ...bar(20, 8), ...bar(30, 4))).toBe(1);
    expect([0, 1, 2].map((i) => [bars.at(i, 0), bars.at(i, 4)])).toEqual([
      [10, 1],
      [20, 8],
      [30, 4],
    ]);
    expect(receive(3, 0)).toBe(0);
    expect(receive(4, 1, ...bar(30, 4))).toBe(0);
    expect([bars.epoch, bars.length, bars.lastStart]).toEqual([4, 1, 30]);
  });
  test("réglages de panneau illisibles", () => {
    const params = parseParams({ symbol: "XXX", interval: "5m", link: 9, group: "10" });
    expect(params).toEqual({ ...parseParams(null), interval: "5m" });
    const zone = (z: unknown) => parseParams({ zone: z }).zone;
    expect([zone([5, 9]), zone([5, 0])]).toEqual([
      [5, 9],
      [5, 0],
    ]);
    expect([zone([9, 5]), zone([5]), zone(["5", 9]), zone([0, 5])]).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});

test("une petite quantité ne s'affiche jamais comme zéro", () => {
  const q = (v: number, digits: number) =>
    formatQuantity(v, { timeZone: "UTC", format: "fr-FR" }, digits);
  const shown = [q(0.00012, 3), q(-0.00012, 3), q(0, 3), q(100 * 0.00001, 3), q(0.45, 0)];
  expect(shown).toEqual(["<0,001", ">-0,001", "0,000", "0,001", "<1"]);
});

describe("axes", () => {
  test("pas ronds", () => {
    const steps = [1, 1.1, 2.1, 3, 7, 0.013, 0.1, 340].map(niceStep);
    const wanted = [1, 2, 2.5, 5, 10, 0.02, 0.1, 500];
    steps.forEach((s, i) => expect(s).toBeCloseTo(wanted[i]!, 10));
  });
  test("graduations de temps alignées sur le fuseau", () => {
    expect(timeStep(61_000)).toBe(120_000);
    const day = 86_400_000;
    const offset = zoneOffset(0, { timeZone: "Asia/Kolkata", format: "fr-FR" });
    expect(offset).toBe(5.5 * 3_600_000);
    // Minuit à Calcutta tombe à 18 h 30 UTC.
    const midnight = 18.5 * 3_600_000;
    expect(crosses(midnight - 60_000, midnight, day, offset)).toBe(true);
    expect(crosses(day - 60_000, day, day, offset)).toBe(false);
  });
  test("le zoom garde la barre sous le curseur et le déplacement reste borné", () => {
    const v = new Viewport();
    v.pan(100, 1000, 800);
    const before = v.indexAt(300, 1000, 800);
    v.scale(2, 300, 1000, 800);
    expect(Math.abs(v.indexAt(300, 1000, 800) - before)).toBeLessThanOrEqual(1);
    expect(v.indexAt(v.x(500, 1000, 800), 1000, 800)).toBe(500);
    v.pan(Infinity, 1000, 800);
    expect(v.offset).toBe(998);
    expect(v.range(1000, 800).first).toBe(0);
  });
});
