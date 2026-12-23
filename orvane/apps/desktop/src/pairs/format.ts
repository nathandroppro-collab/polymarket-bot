import { formatNumber } from "../format";

type Style = Parameters<typeof formatNumber>[1] & { language: "fr" | "en" };
const UNITS = [
  [1e12, " 000 Md", " tn", 2],
  [1e9, " Md", " bn", 2],
  [1e6, " M", " m", 1],
  [1e3, " k", " k", 0],
] as const;
/** « 1,43 Md », « 37,2 M », « 812 k » : un montant en trois ou quatre chiffres. */
export function compact(value: number, s: Style): string {
  for (const [size, fr, en, digits] of UNITS) {
    if (Math.abs(value) < size) continue;
    // Les milliers de milliards se disent en milliards, en français.
    if (size === 1e12 && s.language === "fr") return `${formatNumber(value / 1e9, s, 0)} Md`;
    return `${formatNumber(value / size, s, digits)}${s.language === "fr" ? fr : en}`;
  }
  return formatNumber(value, s, Math.abs(value) < 10 ? 2 : 0);
}
