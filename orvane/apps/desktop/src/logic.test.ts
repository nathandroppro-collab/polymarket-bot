import { describe, expect, test } from "vitest";
import { parseCommand } from "./commands/parse";
import { PLANNED } from "./commands/planned";
import { score } from "./commands/search";
import { formatNumber, formatTime, zoneLabel } from "./format";
import { DICTIONARIES } from "./i18n";
import { percentile } from "./measure";
import { DEFAULT_SETTINGS, parseSettings } from "./settings";
import { ACTIONS, actionFor, comboFor, comboOf, isAssignable, type KeyInput } from "./shortcuts";

const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("lecture des commandes", () => {
  const commands = [
    { code: "REGLAGES", aliases: ["SETTINGS"] },
    { code: "ESPACE", aliases: [] },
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
    expect(parse("XAUUSD FLOW")).toEqual({ kind: "planned", code: "FLOW", phase: 2 });
    expect(parse("BTC HEAT 1m")).toEqual({ kind: "planned", code: "HEAT", phase: 2 });
    expect(parse("gex")).toEqual({ kind: "planned", code: "GEX", phase: 6 });
  });
  test("vide et inconnu", () => {
    expect(parse("  ")).toEqual({ kind: "empty" });
    expect(parse("XAUUSD")).toEqual({ kind: "unknown", text: "XAUUSD" });
    expect(parse("constructor")).toEqual({ kind: "unknown", text: "constructor" });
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
  expect(formatTime(t, { timeZone: "UTC", format: "fr-FR" }, true)).toBe("15/01/2026 14:30:05");
  expect(formatNumber(1234.5, ny, 2)).toBe("1,234.50");
});

test("percentile au rang le plus proche, vérifié à la main", () => {
  const v = [5, 1, 4, 2, 3];
  expect(percentile(v, 0.5)).toBe(3);
  expect(percentile(v, 0.99)).toBe(5);
  expect(percentile([7], 0.01)).toBe(7);
  expect(percentile([], 0.5)).toBeNaN();
});
