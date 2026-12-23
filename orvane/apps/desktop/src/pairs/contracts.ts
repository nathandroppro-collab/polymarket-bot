import type { Contract } from "../macro/source";
import type { Text } from "../screens/model";
import { shareOf, type SectorId } from "./sectors";

/** Un contrat d'indice, de matière première ou de devise, sous ses noms de chaque plateforme. */
interface Good {
  /** Nom court, tel que les opérateurs l'écrivent. */
  short: string;
  name: Text;
  sector: SectorId;
  /** Contrat ouvert quand on tape un de ses noms : le plus échangé, ou le mieux documenté. */
  symbol: string;
}
const okx = (code: string) => `${code}-USDT-SWAP`;
const xyz = (code: string) => `xyz:${code}`;
/** Codes chez les plateformes, puis autres mots reconnus par la barre de commande. */
const LIST: readonly (readonly [codes: string, words: string, Good])[] = [
  ["XAU GOLD", "OR", { short: "XAU", name: "Or|Gold", sector: "metal", symbol: okx("XAU") }],
  [
    "XAG SILVER",
    "ARGENT",
    { short: "XAG", name: "Argent|Silver", sector: "metal", symbol: okx("XAG") },
  ],
  [
    "XPT PLATINUM",
    "PLATINE",
    { short: "XPT", name: "Platine|Platinum", sector: "metal", symbol: xyz("PLATINUM") },
  ],
  [
    "XPD PALLADIUM",
    "",
    { short: "XPD", name: "Palladium", sector: "metal", symbol: xyz("PALLADIUM") },
  ],
  [
    "XCU COPPER",
    "CUIVRE",
    { short: "XCU", name: "Cuivre|Copper", sector: "metal", symbol: xyz("COPPER") },
  ],
  [
    "CL",
    "WTI PETROLE",
    { short: "WTI", name: "Pétrole WTI|WTI crude oil", sector: "energy", symbol: okx("CL") },
  ],
  [
    "BZ BRENTOIL",
    "BRENT",
    { short: "Brent", name: "Pétrole Brent|Brent crude oil", sector: "energy", symbol: okx("BZ") },
  ],
  [
    "NG NATGAS",
    "GAZ",
    { short: "NatGas", name: "Gaz naturel|Natural gas", sector: "energy", symbol: okx("NG") },
  ],
  ["HO", "", { short: "HO", name: "Fioul|Heating oil", sector: "energy", symbol: xyz("HO") }],
  [
    "US500 SP500",
    "SPX",
    { short: "S&P 500", name: "S&P 500", sector: "world", symbol: xyz("SP500") },
  ],
  [
    "US100 XYZ100",
    "NASDAQ NDX NQ",
    { short: "Nasdaq 100", name: "Nasdaq 100", sector: "world", symbol: xyz("XYZ100") },
  ],
  [
    "JP225",
    "NIKKEI",
    { short: "Nikkei 225", name: "Nikkei 225", sector: "world", symbol: xyz("JP225") },
  ],
  [
    "KR200",
    "KOSPI",
    { short: "KOSPI 200", name: "KOSPI 200", sector: "world", symbol: xyz("KR200") },
  ],
  ["NIFTY", "", { short: "Nifty 50", name: "Nifty 50", sector: "world", symbol: xyz("NIFTY") }],
  [
    "EUR",
    "EURUSD",
    {
      short: "EUR/USD",
      name: "Euro en dollars|Euro in dollars",
      sector: "forex",
      symbol: xyz("EUR"),
    },
  ],
  [
    "GBP",
    "GBPUSD",
    {
      short: "GBP/USD",
      name: "Livre en dollars|Pound in dollars",
      sector: "forex",
      symbol: xyz("GBP"),
    },
  ],
  [
    "JPY",
    "USDJPY YEN",
    {
      short: "USD/JPY",
      name: "Dollar en yens|Dollar in yen",
      sector: "forex",
      symbol: xyz("JPY"),
    },
  ],
];
const BY_CODE = new Map(
  LIST.flatMap(([codes, , g]) => codes.split(" ").map((c) => [c, g] as const)),
);
const BY_WORD = new Map(
  LIST.flatMap(([codes, words, g]) =>
    `${codes} ${words}`
      .split(" ")
      .filter(Boolean)
      .map((w) => [w, g] as const),
  ),
);

/** Contrat désigné par un mot : « OR », « SP500 », « brent ». */
export const goodOf = (word: string): string | null =>
  BY_WORD.get(word.toUpperCase())?.symbol ?? null;

/** « XAU-USDT-SWAP » → XAU ; « xyz:SP500 » → SP500 ; « hl:kPEPE » → kPEPE. */
export const baseOf = (symbol: string): string =>
  symbol.includes(":") ? symbol.slice(symbol.indexOf(":") + 1) : symbol.split("-")[0]!;

/** Ce que cote un contrat : nom court, nom et secteur. `coin` : une cryptomonnaie. */
export function describeContract(
  symbol: string,
  group?: Contract["group"],
): { code: string; name: Text; sector: SectorId | null } {
  const base = baseOf(symbol);
  const isCoin = group === "coin" || symbol.startsWith("hl:");
  const good = isCoin ? undefined : BY_CODE.get(base);
  if (good) return { code: good.short, name: good.name, sector: good.sector };
  const code = `${base} perp`;
  if (isCoin) return { code, name: base, sector: null };
  if (group === "goods") return { code: base, name: base, sector: "goods" };
  const [name, sector] = shareOf(base);
  return { code, name, sector };
}
