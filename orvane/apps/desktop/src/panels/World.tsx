import { COUNTRIES } from "../globe/countries";
import { current } from "../macro/areas";
import { change, combine, growth, last, monthOf, outline, yearOf } from "../macro/math";
import type { Series, Source } from "../macro/source";
import { worldPanel, type Reading, type World } from "../macro/World";
import type { PanelModule } from "../modules";
import type { Cell } from "../screens/model";

const value = (s: Series | undefined): number | null => last(s)?.value ?? null;
/** Lecture directe d'une série de la première source. */
const direct = (prefix: string) => (sources: readonly Source[], code: string) =>
  sources[0]?.series.get(`${prefix}${code}`);

/* ---------- Endettement ---------- */

const HOUSEHOLDS: Reading = {
  id: "H",
  name: "Ménages|Households",
  unit: "%",
  digits: 0,
  read: direct("H|"),
};
const COMPANIES: Reading = {
  id: "N",
  name: "Entreprises|Companies",
  unit: "%",
  digits: 0,
  read: direct("N|"),
};
const GOVERNMENT: Reading = {
  id: "G",
  name: "État|Government",
  unit: "%",
  digits: 0,
  read: direct("G|"),
};
const SERVICE: Reading = {
  id: "service",
  name: "Charge de la dette, % du revenu|Debt service, % of income",
  unit: "%",
  read: direct("service|"),
};
const GAP: Reading = {
  id: "gap",
  name: "Écart de crédit, points|Credit gap, points",
  read: direct("gap|"),
};
const debt: World = {
  queries: [{ kind: "credit" }],
  areas: ([s]) => (s ? current(s, "P|", 400) : []),
  title: "Dette en % du PIB|Debt as % of GDP",
  columns:
    "Ménages|Households:r0;Entreprises|Companies:r0;État|Government:r0;Total:r0;Privée, 5 ans, pts|Private, 5 years, pts:c0;Charge|Service:r1;Écart de crédit|Credit gap:c1;Trimestre|Quarter;20 ans|20 years:spark",
  row: ([s], code): Cell[] => {
    const get = (prefix: string) => s?.series.get(`${prefix}|${code}`);
    const total = get("P");
    return [
      ...["H", "N", "G", "C"].map((k) => value(get(k))),
      change(total, 60),
      value(get("service")),
      value(get("gap")),
      total ? monthOf(total.days.at(-1)!) : null,
      outline(total, 240),
    ];
  },
  charts: [
    {
      title: "dette par emprunteur, % du PIB|debt by borrower, % of GDP",
      curves: [HOUSEHOLDS, COMPANIES, GOVERNMENT],
    },
    {
      title: "charge de la dette privée, % du revenu|private debt service, % of income",
      curves: [SERVICE],
    },
    {
      title: "écart de crédit à sa tendance, points|credit gap to trend, points",
      curves: [GAP],
      zero: true,
    },
  ],
  readings: [
    {
      id: "P",
      name: "Dette privée, % du PIB|Private debt, % of GDP",
      unit: "%",
      digits: 0,
      read: direct("P|"),
    },
    { ...HOUSEHOLDS, name: "Dette des ménages, % du PIB|Household debt, % of GDP" },
    { ...COMPANIES, name: "Dette des entreprises, % du PIB|Company debt, % of GDP" },
    { ...GOVERNMENT, name: "Dette de l'État, % du PIB|Government debt, % of GDP" },
    SERVICE,
    GAP,
  ],
  note: "Écart de crédit : dette privée / PIB moins sa tendance longue. Pour la BRI, il annonce des tensions bancaires : réserves conseillées dès 2 points, maximales à 10.|Credit gap: private debt / GDP minus its long trend. For the BIS it warns of banking strains: buffers advised from 2 points, largest at 10.",
};

/* ---------- Immobilier ---------- */

const REAL: Reading = {
  id: "real",
  name: "Prix réel des logements, 2010 = 100|Real house prices, 2010 = 100",
  digits: 0,
  read: direct("R|628|"),
};
const REAL_YEAR: Reading = {
  id: "realYear",
  name: "Prix réel, sur un an|Real price, over a year",
  unit: "%",
  read: direct("R|771|"),
};
const YEAR: Reading = {
  id: "year",
  name: "Prix affiché, sur un an|Nominal price, over a year",
  unit: "%",
  read: direct("N|771|"),
};
const housing: World = {
  queries: [{ kind: "housing" }],
  areas: ([s]) => (s ? current(s, "R|628|", 500) : []),
  title: "Prix des logements|House prices",
  columns:
    "Sur un an|Over a year:p1;Réel, 1 an|Real, 1 year:p1;Réel, 5 ans|Real, 5 years:p1;Réel, 10 ans|Real, 10 years:p1;Depuis le plus haut|From peak:p1;Plus haut|Peak;Trimestre|Quarter;20 ans|20 years:spark",
  row: ([s], code): Cell[] => {
    const real = s?.series.get(`R|628|${code}`);
    const end = last(real);
    if (!real || !end) return [];
    const top = Math.max(...real.values);
    return [
      value(s!.series.get(`N|771|${code}`)),
      value(s!.series.get(`R|771|${code}`)),
      growth(real, 60),
      growth(real, 120),
      (end.value / top - 1) * 100,
      String(yearOf(real.days[real.values.indexOf(top)]!)),
      monthOf(end.day),
      outline(real, 240),
    ];
  },
  charts: [
    { title: "prix réel, 2010 = 100|real price, 2010 = 100", curves: [REAL] },
    {
      title: "variation sur un an, %|change over a year, %",
      curves: [
        { ...YEAR, name: "Prix affiché|Nominal" },
        { ...REAL_YEAR, name: "Prix réel|Real" },
      ],
      zero: true,
    },
  ],
  readings: [REAL_YEAR, REAL, YEAR],
  note: "Prix réel : corrigé de l'inflation. Publié par la BRI environ cinq mois après chaque trimestre.|Real price: adjusted for inflation. Published by the BIS about five months after each quarter.",
};

/* ---------- Commerce extérieur ---------- */

const NAMED = new Set(COUNTRIES.map((c) => c.code));
/** Exportations, importations, PIB et balance courante, dans l'ordre des demandes. */
const TRADE = ["NE.EXP.GNFS.ZS", "NE.IMP.GNFS.ZS", "NY.GDP.MKTP.CD", "BN.CAB.XOKA.GD.ZS"];
const [EXPORTS, IMPORTS, OUTPUT, CURRENT] = [0, 1, 2, 3];
const WORLD = "1W";
const amounts = (side: number) => (sources: readonly Source[], code: string) =>
  combine(
    code,
    [sources[side]?.series.get(code), sources[OUTPUT]?.series.get(code)],
    (part, output) => (part * output) / 1e11,
  );
const [sold, bought] = [amounts(EXPORTS), amounts(IMPORTS)];
const balance = (sources: readonly Source[], code: string) =>
  combine(code, [sold(sources, code), bought(sources, code)], (x, m) => x - m);
const ratio = (sources: readonly Source[], code: string) =>
  combine(
    code,
    [sources[EXPORTS]?.series.get(code), sources[IMPORTS]?.series.get(code)],
    (x, m) => x - m,
  );
const account = (sources: readonly Source[], code: string) => sources[CURRENT]?.series.get(code);
const openness = (sources: readonly Source[], code: string) =>
  combine(
    code,
    [sources[EXPORTS]?.series.get(code), sources[IMPORTS]?.series.get(code)],
    (x, m) => x + m,
  );
const BALANCE: Reading = {
  id: "balance",
  name: "Solde des échanges, milliards de dollars|Trade balance, billion dollars",
  digits: 0,
  read: balance,
};
const RATIO: Reading = {
  id: "ratio",
  name: "Solde des échanges, % du PIB|Trade balance, % of GDP",
  unit: "%",
  read: ratio,
};
const ACCOUNT: Reading = {
  id: "account",
  name: "Balance courante, % du PIB|Current account, % of GDP",
  unit: "%",
  read: account,
};
const trade: World = {
  queries: TRADE.map((indicator) => ({ kind: "world" as const, indicator })),
  // Sans les ensembles : « monde », « OCDE », « revenu élevé ».
  areas: ([s]) => (s ? current(s, "", 1200).filter((code) => NAMED.has(code)) : []),
  title: "Biens et services, milliards de dollars|Goods and services, billion dollars",
  columns:
    "Exportations|Exports:n0;Importations|Imports:n0;Solde|Balance:c0;Solde / PIB|Balance / GDP:p1;Courante / PIB|Current / GDP:p1;Part du monde|World share:r1;Ouverture|Openness:r0;Année|Year;20 ans|20 years:spark",
  row: (sources, code): Cell[] => {
    const x = sold(sources, code);
    const share = combine(code, [x, sold(sources, WORLD)], (one, all) => (one / all) * 100);
    const end = last(x);
    return [
      end?.value ?? null,
      value(bought(sources, code)),
      value(balance(sources, code)),
      value(ratio(sources, code)),
      value(account(sources, code)),
      value(share),
      value(openness(sources, code)),
      end && String(yearOf(end.day)),
      outline(ratio(sources, code), 240),
    ];
  },
  charts: [
    {
      title:
        "exportations et importations, milliards de dollars|exports and imports, billion dollars",
      curves: [
        { id: "x", name: "Exportations|Exports", digits: 0, read: sold },
        { id: "m", name: "Importations|Imports", digits: 0, read: bought },
      ],
    },
    {
      title: "soldes, % du PIB|balances, % of GDP",
      curves: [
        { ...RATIO, name: "Échanges|Trade" },
        { ...ACCOUNT, name: "Balance courante|Current account" },
      ],
      zero: true,
    },
  ],
  readings: [
    BALANCE,
    RATIO,
    ACCOUNT,
    {
      id: "exports",
      name: "Exportations, milliards de dollars|Exports, billion dollars",
      digits: 0,
      read: sold,
    },
    {
      id: "imports",
      name: "Importations, milliards de dollars|Imports, billion dollars",
      digits: 0,
      read: bought,
    },
    {
      id: "open",
      name: "Ouverture : échanges, % du PIB|Openness: trade, % of GDP",
      unit: "%",
      digits: 0,
      read: openness,
    },
  ],
  note: "Chiffres annuels de la Banque mondiale, biens et services. Le détail par produit et par partenaire (ONU Comtrade) n'est pas connecté.|Yearly World Bank figures, goods and services. Detail by product and partner (UN Comtrade) is not connected.",
};

const country = (country: string) => ({ tab: 0, country });
export const modules: PanelModule[] = [
  {
    code: "ENDETTEMENT",
    aliases: ["LEVERAGE", "DSR"],
    Panel: worldPanel(debt),
    flush: true,
    country,
  },
  {
    code: "IMMOBILIER",
    aliases: ["HOUSING", "LOGEMENT"],
    Panel: worldPanel(housing),
    flush: true,
    country,
  },
  {
    code: "COMMERCE",
    aliases: ["ECTR", "ECHANGES"],
    Panel: worldPanel(trade, { compared: ["US", "CN", "DE", "JP"] }),
    flush: true,
    country,
  },
];
