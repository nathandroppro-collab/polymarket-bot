import { BY_CODE } from "../globe/countries";
import { tr, type Text } from "../screens/model";
import { policyArea } from "./areas";
import { gap, gaps, pace, paces } from "./labor";
import { netLiquidity, scale } from "./liquidity";
import { change, combine, extend, growth, realRate } from "./math";
import { MEASURES, YEARLY, type Measure } from "./measures";
import { ORIGINS, type Query, type Series, type Source } from "./source";

/** Familles d'indicateurs, dans l'ordre de l'écran. */
export const FAMILIES = {
  rates: "Taux|Rates",
  prices: "Prix|Prices",
  activity: "Activité|Activity",
  jobs: "Emploi|Jobs",
  debt: "Crédit et dette|Credit and debt",
  homes: "Logement|Housing",
  outside: "Extérieur|External",
  money: "Monnaie|Money",
} as const satisfies Record<string, Text>;
export type Family = keyof typeof FAMILIES;

export interface Indicator extends Measure {
  family: Family;
  /** Un niveau : sa variation se lit en %. Celle d'un taux se lit en points. */
  level?: boolean;
  /** Chaque valeur tient jusqu'à la suivante. */
  step?: boolean;
  /** Un mois peut manquer pour de bon : aucune variation ne s'appuie sur son voisin. */
  exact?: boolean;
  /** N'existe que pour ce pays, ou pour tous sauf lui. */
  only?: "US";
  except?: "US";
}
type Extra = Partial<Pick<Indicator, "level" | "step" | "exact" | "only" | "except" | "yearly">>;
const known = [...MEASURES, ...YEARLY] as const;
const take = (id: string, family: Family, more: Extra = {}): Indicator => ({
  ...known.find((m) => m.id === id)!,
  ...{ family, ...more },
});
/** Une série du BLS, telle quelle ou transformée. */
const bls = (
  id: string,
  key: string,
  name: Text,
  [unit, digits]: readonly [string, number],
  family: Family,
  more: Extra & { shape?: (s: Series | undefined) => Series } = {},
): Indicator => {
  const { shape, ...rest } = more;
  return {
    ...{ id, name, unit, digits, family, only: "US", exact: true, ...rest },
    queries: [{ kind: "labor" }],
    read: ([labor]) => (shape ? shape(labor?.series.get(key)) : labor?.series.get(key)),
  };
};
/** Une série de la BRI par pays, désignée par la mesure et la zone. */
const bis = (
  id: string,
  query: Query,
  prefix: string,
  name: Text,
  [unit, digits]: readonly [string, number],
  family: Family,
  more: Extra = {},
): Indicator => ({
  ...{ id, name, unit, digits, family, ...more },
  queries: [query],
  read: ([source], code) => source?.series.get(`${prefix}|${code}`),
});
/** Une série américaine lue dans une seule source. */
const fed = (
  id: string,
  query: Query,
  read: (source: Source | undefined) => Series | undefined,
  name: Text,
  [unit, digits]: readonly [string, number],
  family: Family,
  more: Extra = {},
): Indicator => ({
  ...{ id, name, unit, digits, family, only: "US", ...more },
  queries: [query],
  read: ([source]) => read(source),
});
const [YIELDS, CREDIT, HOUSING, EFFECTIVE, BALANCE, OVERNIGHT, CURRENCIES] = (
  ["yields", "credit", "housing", "effective", "balance", "overnight", "currencies"] as const
).map((kind) => ({ kind })) as [Query, Query, Query, Query, Query, Query, Query];
const yields = (id: string, key: string, name: Text) =>
  fed(id, YIELDS, (s) => s?.series.get(key), name, ["%", 2], "rates");
const slope = (id: string, long: string, short: string, name: Text) =>
  fed(
    id,
    YIELDS,
    (s) => s && combine(id, [s.series.get(long), s.series.get(short)], (a, b) => a - b),
    name,
    ["%", 2],
    "rates",
  );
const PEOPLE = "k";
/** L'inflation américaine de la BRI, longue, prolongée par le BLS, qui publie bien avant. */
const american = (
  id: string,
  name: Text,
  family: Family,
  more: readonly Query[] = [],
  read: (prices: Series | undefined, other: Source | undefined) => Series | undefined = (s) => s,
): Indicator => ({
  ...{ id, name, unit: "%", digits: 1, family, only: "US" },
  queries: [{ kind: "prices" }, { kind: "labor" }, ...more],
  read: ([prices, labor, other]) =>
    read(extend(prices?.series.get("US"), paces(labor?.series.get("CUUR0000SA0"))), other),
});

export const CATALOG: readonly Indicator[] = [
  take("policy", "rates", { step: true }),
  take("real", "rates", { except: "US" }),
  american("real-us", "Taux réel|Real rate", "rates", [{ kind: "policy" }], (prices, policy) =>
    realRate(policy?.series.get("US"), prices),
  ),
  fed("sofr", OVERNIGHT, (s) => s?.series.get("SOFR"), "SOFR", ["%", 2], "rates"),
  yields("y3m", "3M", "Taux à 3 mois|3-month yield"),
  yields("y2", "2Y", "Taux à 2 ans|2-year yield"),
  yields("y10", "10Y", "Taux à 10 ans|10-year yield"),
  yields("y30", "30Y", "Taux à 30 ans|30-year yield"),
  slope("s2", "10Y", "2Y", "Pente 10 ans − 2 ans|10-year minus 2-year"),
  slope("s3m", "10Y", "3M", "Pente 10 ans − 3 mois|10-year minus 3-month"),
  take("inflation", "prices", { except: "US" }),
  american("inflation-us", "Inflation sur un an|Yearly inflation", "prices"),
  bls("core", "CUUR0000SA0L1E", "Inflation sous-jacente|Core inflation", ["%", 1], "prices", {
    shape: (s) => paces(s),
  }),
  bls("ppi", "WPUFD4", "Prix à la production, 1 an|Producer prices, 1 y", ["%", 1], "prices", {
    shape: (s) => paces(s),
  }),
  bls("pay", "CES0500000003", "Salaire horaire, 1 an|Hourly earnings, 1 y", ["%", 1], "prices", {
    shape: (s) => paces(s),
  }),
  take("gdp", "activity", { level: true }),
  take("growth", "activity"),
  take("head", "activity", { level: true }),
  take("people", "activity", { level: true }),
  bls("jobs", "CES0000000001", "Emplois créés|Jobs added", [PEOPLE, 0], "jobs", {
    shape: (s) => gaps(s),
  }),
  bls("jobless-us", "LNS14000000", "Chômage du mois|Monthly unemployment", ["%", 1], "jobs"),
  bls("wide", "LNS13327709", "Chômage élargi (U-6)|Wider unemployment (U-6)", ["%", 1], "jobs"),
  bls("active", "LNS11300000", "Participation", ["%", 1], "jobs"),
  bls("openings", "JTS000000000000000JOL", "Postes à pourvoir|Job openings", [PEOPLE, 0], "jobs", {
    level: true,
  }),
  take("jobless", "jobs"),
  bis("house", CREDIT, "H", "Dette des ménages / PIB|Household debt / GDP", ["%", 1], "debt"),
  bis("firms", CREDIT, "N", "Dette des entreprises / PIB|Company debt / GDP", ["%", 1], "debt"),
  bis("debt", CREDIT, "G", "Dette publique / PIB|Public debt / GDP", ["%", 1], "debt"),
  bis("service", CREDIT, "service", "Service de la dette|Debt service", ["%", 1], "debt"),
  bis("excess", CREDIT, "gap", "Écart de crédit|Credit gap", ["%", 1], "debt"),
  fed(
    "owed",
    { kind: "debt" },
    (s) => scale(s?.series.get("total"), 1e-9),
    "Dette fédérale|Federal debt",
    ["Md$", 0],
    "debt",
    { level: true },
  ),
  fed(
    "cost",
    { kind: "debt" },
    (s) => s?.series.get("Total Interest-bearing Debt"),
    "Taux moyen de la dette|Average rate on debt",
    ["%", 2],
    "debt",
  ),
  bis("homes", HOUSING, "R|628", "Prix réels, indice|Real prices, index", ["", 1], "homes", {
    level: true,
  }),
  take("housing", "homes"),
  bis("paid", HOUSING, "N|771", "Prix nominaux, 1 an|Nominal prices, 1 y", ["%", 1], "homes"),
  take("current", "outside"),
  take("exports", "outside"),
  take("imports", "outside"),
  take("reserves", "outside", { level: true }),
  bis(
    "basket",
    EFFECTIVE,
    "R",
    "Change réel, indice|Real exchange rate, index",
    ["", 1],
    "outside",
    {
      level: true,
    },
  ),
  {
    id: "dollar",
    name: "Dollars par unité|Dollars per unit",
    unit: "$",
    digits: 4,
    family: "outside",
    level: true,
    except: "US",
    queries: [CURRENCIES],
    read: ([rates], code) =>
      rates?.series.get(code === "XM" ? "EUR" : (BY_CODE.get(code)?.currency ?? "")),
  },
  fed(
    "broad",
    CURRENCIES,
    (s) => s?.series.get("broad"),
    "Dollar, indice large|Dollar, broad index",
    ["", 2],
    "outside",
    { level: true },
  ),
  {
    id: "bank",
    name: "Bilan de la banque centrale|Central bank assets",
    unit: "Md$",
    digits: 0,
    family: "money",
    level: true,
    except: "US",
    queries: [{ kind: "assets" }],
    read: ([assets], code) => assets?.series.get(policyArea(code)),
  },
  fed(
    "sheet",
    BALANCE,
    (s) => scale(s?.series.get("assets"), 1e-3),
    "Bilan de la Fed|Fed balance sheet",
    ["Md$", 0],
    "money",
    { level: true },
  ),
  {
    id: "liquidity",
    name: "Liquidité nette|Net liquidity",
    unit: "Md$",
    digits: 0,
    family: "money",
    level: true,
    only: "US",
    queries: [BALANCE, OVERNIGHT],
    read: ([balance, overnight]) =>
      netLiquidity(
        scale(balance?.series.get("assets"), 1e-3),
        scale(balance?.series.get("treasury"), 1e-3),
        scale(overnight?.series.get("RRP"), 1e-9),
      ),
  },
  fed(
    "m2",
    { kind: "money" },
    (s) => s?.series.get("M2"),
    "Masse monétaire M2|Money supply M2",
    ["Md$", 0],
    "money",
    { level: true },
  ),
];
const BY_ID = new Map(CATALOG.map((i) => [i.id, i]));
/** Ce qui peut exister pour un pays : le reste n'est pas proposé. */
export const offered = (code: string) =>
  CATALOG.filter((i) => (code === "US" ? i.except !== "US" : i.only !== "US"));
/** Le même indicateur dans un autre pays. Celui des États-Unis a parfois sa propre source. */
export function counterpart(id: string, code: string): Indicator | undefined {
  const [wanted, list] = [BY_ID.get(id), offered(code)];
  return list.find((i) => i === wanted) ?? list.find((i) => i.name === wanted?.name);
}
/** Organismes dont il vient : « BRI, inflation + BLS ». */
export const origin = (i: Indicator, language: "fr" | "en") =>
  i.queries.map((q) => tr(ORIGINS[q.kind][0], language)).join(" + ");

/** Variation sur `months` mois : en % pour un niveau, en points sinon. */
export function moved(i: Indicator, s: Series | undefined, months: number): number | null {
  if (i.exact) return i.level ? pace(s, months) : gap(s, months);
  return i.level ? growth(s, months) : change(s, months);
}
/** Valeur publiée juste avant ; pour un taux par paliers, le palier précédent. */
export function before(i: Indicator, s: Series | undefined): number | null {
  if (!s || s.values.length < 2) return null;
  const now = s.values.at(-1)!;
  if (!i.step) return s.values.at(-2)!;
  for (let k = s.values.length - 2; k >= 0; k--)
    if (Math.abs(s.values[k]! - now) > 1e-9) return s.values[k]!;
  return null;
}

export interface CurveChoice {
  text: string;
  code: string;
  indicator: Indicator;
}
/** Une courbe de l'explorateur : « US|policy ». */
export function parseCurve(text: string): CurveChoice | null {
  const [code = "", id = ""] = text.split("|");
  if (code !== "XM" && !BY_CODE.has(code)) return null;
  const indicator = counterpart(id, code);
  return indicator ? { text: `${code}|${indicator.id}`, code, indicator } : null;
}
