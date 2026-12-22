import { describe, expect, it } from "vitest";
import { VENUES } from "../calc/tools";
import { bankOf, BY_CODE, COUNTRIES, countryName } from "./countries";
import { sunAt } from "./sun";

const at = (text: string) => sunAt(Date.parse(text));

describe("globe", () => {
  it("place le Soleil aux équinoxes, aux solstices et à midi", () => {
    // Équinoxe de mars 2026 : 14:46 UTC. Solstices : 21 juin 08:24 et 21 décembre 20:50.
    expect(at("2026-03-20T14:46:00Z")[1]).toBeCloseTo(0, 1);
    expect(at("2026-06-21T08:24:00Z")[1]).toBeCloseTo(23.44, 1);
    expect(at("2026-12-21T20:50:00Z")[1]).toBeCloseTo(-23.44, 1);
    // Équation du temps : −14,2 min le 11 février, +16,4 min le 3 novembre ; un quart de degré par minute.
    expect(at("2026-02-11T12:00:00Z")[0]).toBeCloseTo(3.55, 0);
    expect(at("2026-11-03T12:00:00Z")[0]).toBeCloseTo(-4.1, 0);
    // Six heures plus tard, le Soleil est un quart de tour plus à l'ouest.
    const [noon, evening] = [at("2026-05-04T12:00:00Z")[0], at("2026-05-04T18:00:00Z")[0]];
    expect(noon - evening).toBeCloseTo(90, 1);
  });
  it("connaît chaque pays une fois, avec un fuseau et une monnaie valides", () => {
    expect(new Set(COUNTRIES.map((c) => c.id)).size).toBe(COUNTRIES.length);
    expect(new Set(COUNTRIES.map((c) => c.code)).size).toBe(COUNTRIES.length);
    const currencies = new Set(Intl.supportedValuesOf("currency"));
    for (const c of COUNTRIES) {
      expect(() => new Intl.DateTimeFormat("fr", { timeZone: c.zone })).not.toThrow();
      expect(currencies, c.code).toContain(c.currency);
      expect(countryName(c.code, "fr")).not.toBe(c.code);
    }
  });
  it("relie chaque bourse à un pays connu, au même fuseau", () => {
    for (const v of VENUES) expect(BY_CODE.get(v.country)?.zone).toBe(v.zone);
  });
  it("donne la banque centrale européenne aux vingt et un pays de l'euro", () => {
    const euro = COUNTRIES.filter((c) => bankOf(c.code)?.startsWith("Banque centrale européenne"));
    for (const c of euro) expect(c.currency, c.code).toBe("EUR");
    expect(bankOf("BG")).toContain("européenne");
    expect(bankOf("SE")).toContain("Suède");
    expect(bankOf("CU")).toBeUndefined();
  });
});
