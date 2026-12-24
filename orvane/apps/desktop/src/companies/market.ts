import type { Companies } from "../macro/source";
import type { Measure } from "../screens/rules";
import { industryOf, type Industry } from "./industries";
import type { Listed } from "./list";

type N = number | null;
/** Une société et ses mesures du dernier exercice connu. Montants en millions de dollars, le reste en %. */
export interface Sheet {
  listed: Listed;
  industry: Industry;
  /** Année civile la plus proche du dernier exercice. */
  year: number;
  revenue: N;
  growth: N;
  /** Croissance moyenne par an sur trois exercices. */
  pace: N;
  /** Ventes du dernier trimestre publié contre celles d'un an avant, et fin de ce trimestre. */
  lately: N;
  quarter: N;
  gross: N;
  operating: N;
  net: N;
  free: N;
  research: N;
  roe: N;
  /** Part des actifs financée par la dette. */
  debt: N;
  /** Dividendes et rachats, en % du résultat net. */
  returned: N;
  /** Marges de chaque exercice lu. */
  margins: Record<"gross" | "operating" | "net", N[]>;
  sales: N[];
}
const part = (a: N, b: N): N => (a === null || b === null || b <= 0 ? null : (a / b) * 100);

/** Tableau de toutes les sociétés, dans l'ordre de la liste. */
export function sheets(c: Companies, list: readonly Listed[]): Sheet[] {
  const place = new Map(c.ciks.map((cik, i) => [cik, i]));
  return list.flatMap((listed): Sheet[] => {
    const i = place.get(listed.cik);
    const industry = industryOf(listed.sic);
    if (i === undefined || !industry) return [];
    const at = (line: string, y: number): N => c.lines[line]?.[y]?.[i] ?? null;
    const last = c.years.findLastIndex((_, y) => (at("revenue", y) ?? at("net", y)) !== null);
    if (last < 0) return [];
    const [sales, net] = [at("revenue", last), at("net", last)];
    const before = at("revenue", last - 1);
    const old = at("revenue", last - 3);
    const [cash, capex] = [at("operations", last), at("capex", last)];
    const [assets, equity] = [c.assets[i] ?? null, c.equity[i] ?? null];
    const paid = [at("dividends", last), at("buybacks", last)];
    const margin = (line: string) => c.years.map((_, y) => part(at(line, y), at("revenue", y)));
    const change = part(sales, before);
    return [
      {
        ...{ listed, industry, year: c.years[last]!, revenue: sales },
        growth: change === null ? null : change - 100,
        pace: sales && old && sales > 0 && old > 0 ? ((sales / old) ** (1 / 3) - 1) * 100 : null,
        lately: c.lately[i]?.[1] ?? null,
        quarter: c.lately[i]?.[0] ?? null,
        gross: part(at("gross", last), sales),
        operating: part(at("operating", last), sales),
        net: part(net, sales),
        free: cash === null || capex === null ? null : part(cash - capex, sales),
        research: part(at("research", last), sales),
        roe: part(net, equity),
        debt: assets && equity !== null ? (1 - equity / assets) * 100 : null,
        returned: paid.every((v) => v === null) ? null : part((paid[0] ?? 0) + (paid[1] ?? 0), net),
        margins: { gross: margin("gross"), operating: margin("operating"), net: margin("net") },
        sales: c.years.map((_, y) => at("revenue", y)),
      },
    ];
  });
}

/** Milieu des valeurs connues ; `null` sous trois sociétés, où il ne dirait rien. */
export function median(values: readonly N[]): N {
  const known = values.filter((v) => v !== null).sort((a, b) => a - b);
  if (known.length < 3) return null;
  const middle = known.length >> 1;
  return known.length % 2 ? known[middle]! : (known[middle - 1]! + known[middle]!) / 2;
}
export const sum = (values: readonly N[]) => values.reduce<number>((n, v) => n + (v ?? 0), 0);

export interface Sector {
  industry: Industry;
  members: Sheet[];
}
/** Sociétés par secteur, du plus grand au plus petit par les ventes. */
export function sectors(all: readonly Sheet[]): Sector[] {
  const groups = new Map<string, Sector>();
  for (const s of all) {
    const known = groups.get(s.industry.id);
    if (known) known.members.push(s);
    else groups.set(s.industry.id, { industry: s.industry, members: [s] });
  }
  const size = ({ members }: Sector) => sum(members.map((m) => m.revenue));
  return [...groups.values()].sort((a, b) => size(b) - size(a));
}

/* ---------- Recherche d'actions ---------- */

export type FieldId =
  | ("revenue" | "growth" | "pace" | "lately" | "gross" | "operating" | "net")
  | ("free" | "research" | "roe" | "debt" | "returned");
export const FIELDS: Record<FieldId, Measure> = {
  revenue: { name: "Ventes|Sales", unit: "M$", usual: 1000 },
  growth: { name: "Croissance des ventes|Sales growth", unit: "%", usual: 10 },
  pace: { name: "Croissance par an, 3 ans|Yearly growth, 3 years", unit: "%", usual: 10 },
  lately: {
    name: "Ventes du trimestre, sur un an|Quarter's sales, year on year",
    unit: "%",
    usual: 10,
  },
  gross: { name: "Marge brute|Gross margin", unit: "%", usual: 40 },
  operating: { name: "Marge opérationnelle|Operating margin", unit: "%", usual: 15 },
  net: { name: "Marge nette|Net margin", unit: "%", usual: 10 },
  free: { name: "Trésorerie libre / ventes|Free cash flow / sales", unit: "%", usual: 10 },
  research: { name: "Recherche / ventes|Research / sales", unit: "%", usual: 10 },
  roe: { name: "Rendement des capitaux propres|Return on equity", unit: "%", usual: 15 },
  debt: { name: "Dettes / actifs|Liabilities / assets", unit: "%", usual: 60 },
  returned: {
    name: "Rendu aux actionnaires / résultat|Returned / net income",
    unit: "%",
    usual: 50,
  },
};
export const FIELD_IDS = Object.keys(FIELDS) as FieldId[];
export const PRESETS: readonly (readonly [string, string])[] = [
  ["Croissance rentable|Profitable growth", "revenue>500;growth>15;operating>15;roe>15"],
  ["Solides|Sound", "revenue>1000;debt<50;net>10;free>10"],
  ["Accélération|Speeding up", "revenue>300;lately>25;pace>10"],
  ["Forte recherche|Heavy research", "revenue>300;research>15;gross>60"],
  ["Rendent beaucoup|Large payouts", "revenue>1000;returned>80;net>10"],
  ["Redressement|Turnaround", "revenue>300;pace<0;lately>5;free>0"],
  ["En difficulté|Under strain", "revenue>300;debt>90;operating<0"],
];
