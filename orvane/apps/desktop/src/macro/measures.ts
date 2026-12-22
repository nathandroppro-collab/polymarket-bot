import type { Text } from "../screens/model";
import { policyArea } from "./areas";
import { realRate, yearly } from "./math";
import type { Query, Series, Source } from "./source";

/** Ce qui se mesure pays par pays, d'où cela vient et comment cela se lit. */
export interface Measure {
  id: string;
  name: Text;
  unit: string;
  digits: number;
  /** Teinte sur le globe : de part et d'autre de zéro, ou en proportion. */
  colors?: "signed" | "log";
  /** Une seule valeur par an : seule l'année a un sens. */
  yearly?: boolean;
  queries: readonly Query[];
  read: (sources: readonly Source[], code: string) => Series | undefined;
}

const POLICY: Query = { kind: "policy" };
const PRICES: Query = { kind: "prices" };
/** Série de la Banque mondiale, ramenée à l'unité affichée. */
function world<I extends string>(
  id: I,
  indicator: string,
  name: Text,
  unit: string,
  digits: number,
  more: { colors?: "signed" | "log"; by?: number } = {},
): Measure & { id: I } {
  const { by = 1, ...rest } = more;
  return {
    ...{ id, name, unit, digits, ...rest },
    yearly: true,
    queries: [{ kind: "world", indicator }],
    read: ([source], code) => {
      const s = source?.series.get(code);
      return s && by !== 1 ? { ...s, values: s.values.map((v) => v / by) } : s;
    },
  };
}

export const MEASURES = [
  {
    id: "policy",
    name: "Taux directeur|Policy rate",
    unit: "%",
    digits: 2,
    queries: [POLICY],
    read: ([rates], code) => rates?.series.get(policyArea(code)),
  },
  {
    id: "inflation",
    name: "Inflation sur un an|Yearly inflation",
    unit: "%",
    digits: 1,
    queries: [PRICES],
    read: ([prices], code) => prices?.series.get(code),
  },
  {
    id: "real",
    name: "Taux réel|Real rate",
    unit: "%",
    digits: 1,
    colors: "signed",
    queries: [POLICY, PRICES],
    read: ([rates, prices], code) =>
      realRate(rates?.series.get(policyArea(code)), prices?.series.get(code)),
  },
  world("growth", "NY.GDP.MKTP.KD.ZG", "Croissance du PIB|GDP growth", "%", 1, {
    colors: "signed",
  }),
  world("head", "NY.GDP.PCAP.CD", "PIB par habitant|GDP per head", "$", 0, { colors: "log" }),
  world("gdp", "NY.GDP.MKTP.CD", "PIB|GDP", "Md$", 0, { colors: "log", by: 1e9 }),
  world("jobless", "SL.UEM.TOTL.ZS", "Chômage|Unemployment", "%", 1),
  {
    id: "debt",
    name: "Dette publique / PIB|Public debt / GDP",
    unit: "%",
    digits: 0,
    queries: [{ kind: "credit" }],
    read: ([credit], code) => credit?.series.get(`G|${code}`),
  },
  world("current", "BN.CAB.XOKA.GD.ZS", "Compte courant / PIB|Current account / GDP", "%", 1, {
    colors: "signed",
  }),
  {
    id: "housing",
    name: "Logement réel, 1 an|Real house prices, 1 y",
    unit: "%",
    digits: 1,
    colors: "signed",
    queries: [{ kind: "housing" }],
    read: ([housing], code) => housing?.series.get(`R|771|${code}`),
  },
  {
    id: "exchange",
    name: "Change réel, 1 an|Real exchange rate, 1 y",
    unit: "%",
    digits: 1,
    colors: "signed",
    queries: [{ kind: "effective" }],
    read: ([rates], code) => yearly(rates?.series.get(`R|${code}`)),
  },
] as const satisfies readonly Measure[];
export type MeasureId = (typeof MEASURES)[number]["id"];

/** Chiffres annuels de la Banque mondiale, dans l'ordre de la fiche d'un pays. */
export const YEARLY: readonly Measure[] = [
  world("gdp", "NY.GDP.MKTP.CD", "PIB|GDP", "Md$", 1, { by: 1e9 }),
  world("growth", "NY.GDP.MKTP.KD.ZG", "Croissance du PIB|GDP growth", "%", 1),
  world("head", "NY.GDP.PCAP.CD", "PIB par habitant|GDP per head", "$", 0),
  world("people", "SP.POP.TOTL", "Population", "M", 1, { by: 1e6 }),
  world("prices", "FP.CPI.TOTL.ZG", "Inflation moyenne|Average inflation", "%", 1),
  world("jobless", "SL.UEM.TOTL.ZS", "Chômage|Unemployment", "%", 1),
  world("current", "BN.CAB.XOKA.GD.ZS", "Compte courant / PIB|Current account / GDP", "%", 1),
  world("exports", "NE.EXP.GNFS.ZS", "Exportations / PIB|Exports / GDP", "%", 1),
  world("imports", "NE.IMP.GNFS.ZS", "Importations / PIB|Imports / GDP", "%", 1),
  world("state", "GC.DOD.TOTL.GD.ZS", "Dette de l'État / PIB|Central state debt / GDP", "%", 1),
  world("reserves", "FI.RES.TOTL.CD", "Réserves de change|Foreign reserves", "Md$", 1, { by: 1e9 }),
];
