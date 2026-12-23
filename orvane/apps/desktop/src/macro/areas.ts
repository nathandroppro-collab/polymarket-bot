import { bankOf, COUNTRIES, countryName } from "../globe/countries";
import { fold } from "../commands/search";
import { tr, type Text } from "../screens/model";
import type { Source } from "./source";

/** Zones que la BRI publie à côté des pays, puis régions de la Banque mondiale. */
const AREAS: Record<string, Text> = {
  XM: "Zone euro|Euro area",
  XW: "Monde|World",
  "5R": "Économies avancées|Advanced economies",
  "4T": "Économies émergentes|Emerging economies",
  "5A": "Pays déclarants|Reporting countries",
  G2: "G20",
  Z4: "Asie de l'Est et Pacifique|East Asia and Pacific",
  "8S": "Asie du Sud|South Asia",
  Z7: "Europe et Asie centrale|Europe and Central Asia",
  ZJ: "Amérique latine et Caraïbes|Latin America and Caribbean",
  ZQ: "Moyen-Orient et Afrique du Nord|Middle East and North Africa",
  ZG: "Afrique subsaharienne|Sub-Saharan Africa",
};
export const isGroup = (code: string) => code in AREAS;
export const areaName = (code: string, language: "fr" | "en") =>
  AREAS[code] ? tr(AREAS[code], language) : countryName(code, language);
export const bankName = (code: string, language: "fr" | "en") =>
  tr(bankOf(code === "XM" ? "DE" : code) ?? areaName(code, language), language);

/** Les plus suivis d'abord, puis l'ordre alphabétique. */
export const MAJORS = "US XM CN JP GB IN CA BR AU KR MX CH SE NO NZ".split(" ");
export function sortAreas(codes: readonly string[], language: "fr" | "en"): string[] {
  const place = (c: string) => (MAJORS.includes(c) ? MAJORS.indexOf(c) : MAJORS.length);
  return [...codes].sort(
    (a, b) =>
      place(a) - place(b) || areaName(a, language).localeCompare(areaName(b, language), language),
  );
}
/** Séries encore publiées : une monnaie disparue garde son histoire, pas sa place dans la liste. */
export function current(source: Source, prefix = "", days = 200): string[] {
  const { last } = source;
  if (last === null) return [];
  return [...source.series.values()]
    .filter((s) => s.key.startsWith(prefix) && s.days.at(-1)! >= last - days)
    .map((s) => s.key.slice(prefix.length));
}
/** Zone dont vient le taux directeur d'un pays. */
export const policyArea = (code: string) =>
  COUNTRIES.find((c) => c.code === code)?.currency === "EUR" ? "XM" : code;
/** Pays, ou zone euro, désigné par son code ou son nom dans l'une des deux langues. */
export function findArea(text: string): string | null {
  const wanted = fold(text);
  if (!wanted) return null;
  const names = (code: string) => [code, areaName(code, "fr"), areaName(code, "en")];
  return (
    ["XM", ...COUNTRIES.map((c) => c.code)].find((code) =>
      names(code).some((name) => fold(name) === wanted),
    ) ?? null
  );
}
