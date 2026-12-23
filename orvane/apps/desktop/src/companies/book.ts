import type { Company } from "../macro/source";
import type { Text } from "../screens/model";

export type Step = "years" | "quarters";
export type Values = readonly (number | null)[];

/** Résultat opérationnel ; à défaut, avant impôt et intérêts. */
function operatingOf(v: (key: string) => number | null): number | null {
  // Les intérêts d'une banque sont le coût de ses dépôts : les ajouter n'aurait aucun sens.
  const isBank = v("deposits") !== null;
  return v("operating") ?? (isBank ? null : sum(v("pretax"), v("interest")));
}
/** Postes calculés à partir de ceux que la société publie. */
const MADE = {
  /** Marge brute, si elle n'est pas publiée. */
  gross: (v) => v("gross") ?? less(v("revenue"), v("cost")),
  overhead: (v) => v("overhead") ?? sum(v("selling"), v("general")),
  operating: (v) => operatingOf(v),
  ebitda: (v) => plus(operatingOf(v), v("depreciation")),
  /** Trésorerie dégagée une fois les investissements payés. */
  free: (v) => less(v("operations"), v("capex")),
  debt: (v) => sum(v("longDebt"), v("shortDebt")),
  /** Caisse et placements à court terme. */
  liquid: (v) => sum(v("cash"), v("securities")),
  netDebt: (v) => less(sum(v("longDebt"), v("shortDebt")), sum(v("cash"), v("securities"))),
  liabilities: (v) => v("liabilities") ?? less(v("everything"), v("equity")),
  working: (v) => less(v("currentAssets"), v("currentLiabilities")),
  /** Rendu aux actionnaires. */
  returned: (v) => sum(v("dividends"), v("buybacks")),
} satisfies Record<string, (v: (key: string) => number | null) => number | null>;
type Made = keyof typeof MADE;
const isMade = (key: string): key is Made => Object.hasOwn(MADE, key);

type N = number | null;
const less = (a: N, b: N): N => (a === null || b === null ? null : a - b);
const plus = (a: N, b: N): N => (a === null || b === null ? null : a + b);
/** Somme de ce qui est connu ; `null` si rien ne l'est. */
const sum = (a: N, b: N): N => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
export const share = (a: N, b: N): N => (a === null || !b ? null : a / b);
const percent = (a: N, b: N): N => {
  const part = share(a, b);
  return part === null ? null : part * 100;
};

/** Valeur d'un poste, publié ou calculé, à un rang ; `null` : inconnue. */
export function at(c: Company, key: string, step: Step, i: number): N {
  const own = (k: string): N => c.lines[k]?.[step][i] ?? null;
  return isMade(key) ? MADE[key](own) : own(key);
}
export const line = (c: Company, key: string, step: Step): N[] =>
  c[step].map((_, i) => at(c, key, step, i));

/** Montants qui s'additionnent d'un trimestre à l'autre ; les autres sont des soldes. */
const FLOWS = new Set(
  "revenue cost gross research overhead selling general operating interest pretax tax net eps dividend operations investing financing capex depreciation sharePay dividends buybacks issued acquisitions borrowed repaid ebitda free returned".split(
    " ",
  ),
);
/**
 * Douze derniers mois d'un poste : quatre trimestres connus et qui se suivent, sinon le dernier
 * exercice. Un solde prend sa dernière valeur.
 */
export function recent(c: Company, key: string): N {
  const quarters = line(c, key, "quarters");
  if (!FLOWS.has(key)) return quarters.at(-1) ?? line(c, key, "years").at(-1) ?? null;
  const four = quarters.slice(-4);
  const days = c.quarters.slice(-4);
  const isYear = days.length === 4 && days[3]! - days[0]! < 300;
  if (isYear && four.every((v) => v !== null)) return four.reduce<number>((n, v) => n + v, 0);
  // Un exercice plus vieux que les trimestres connus reste le dernier montant complet.
  return line(c, key, "years").at(-1) ?? null;
}

/** Variation depuis la même période d'un an plus tôt, en %. */
export function growth(c: Company, key: string, step: Step, i: number): N {
  const back = step === "years" ? 1 : 4;
  if (i < back) return null;
  // Un trou dans les comptes ne doit pas comparer deux périodes éloignées.
  const gap = c[step][i]! - c[step][i - back]!;
  if (gap < 330 || gap > 400) return null;
  const [now, before] = [at(c, key, step, i), at(c, key, step, i - back)];
  return now === null || before === null || before <= 0 ? null : (now / before - 1) * 100;
}
/** Croissance moyenne par an sur `count` exercices, en %. */
export function pace(c: Company, key: string, count: number): N {
  const all = line(c, key, "years");
  const [now, before] = [all.at(-1) ?? null, all.at(-1 - count) ?? null];
  return now === null || before === null || before <= 0 || now <= 0
    ? null
    : ((now / before) ** (1 / count) - 1) * 100;
}

/** Moyenne de l'ouverture et de la clôture ; la clôture seule si l'ouverture manque. */
const average = (c: Company, key: string, i: number): N => {
  const [now, before] = [at(c, key, "years", i), i ? at(c, key, "years", i - 1) : null];
  return now === null ? null : before === null ? now : (now + before) / 2;
};
/** Taux d'impôt payé, borné : une année de perte ou de crédit n'en dit rien. */
const taxRate = (c: Company, i: number) => {
  const rate = share(at(c, "tax", "years", i), at(c, "pretax", "years", i));
  return rate === null || rate < 0 || rate > 0.5 ? 0.21 : rate;
};
/** Impôt des douze derniers mois, en proportion. */
export function recentTax(c: Company): N {
  const rate = share(recent(c, "tax"), recent(c, "pretax"));
  return rate === null || rate < 0 || rate > 0.5 ? null : rate;
}
export const RATIOS = {
  grossMargin: (c, i) => percent(at(c, "gross", "years", i), at(c, "revenue", "years", i)),
  operatingMargin: (c, i) => percent(at(c, "operating", "years", i), at(c, "revenue", "years", i)),
  netMargin: (c, i) => percent(at(c, "net", "years", i), at(c, "revenue", "years", i)),
  freeMargin: (c, i) => percent(at(c, "free", "years", i), at(c, "revenue", "years", i)),
  research: (c, i) => percent(at(c, "research", "years", i), at(c, "revenue", "years", i)),
  sharePay: (c, i) => percent(at(c, "sharePay", "years", i), at(c, "revenue", "years", i)),
  roe: (c, i) => {
    const equity = average(c, "equity", i);
    // Des capitaux propres négatifs rendraient le rapport absurde.
    return equity === null || equity <= 0 ? null : percent(at(c, "net", "years", i), equity);
  },
  roa: (c, i) => percent(at(c, "net", "years", i), average(c, "assets", i)),
  roic: (c, i) => {
    const [profit, equity] = [at(c, "operating", "years", i), at(c, "equity", "years", i)];
    const used = sum(equity, at(c, "netDebt", "years", i));
    return profit === null || used === null || used <= 0
      ? null
      : percent(profit * (1 - taxRate(c, i)), used);
  },
  turnover: (c, i) => share(at(c, "revenue", "years", i), average(c, "assets", i)),
  leverage: (c, i) => {
    const equity = at(c, "equity", "years", i);
    return equity === null || equity <= 0 ? null : share(at(c, "assets", "years", i), equity);
  },
  current: (c, i) =>
    share(at(c, "currentAssets", "years", i), at(c, "currentLiabilities", "years", i)),
  burden: (c, i) => {
    const earned = at(c, "ebitda", "years", i);
    return earned === null || earned <= 0 ? null : share(at(c, "netDebt", "years", i), earned);
  },
  cover: (c, i) => {
    const interest = at(c, "interest", "years", i);
    return interest === null || interest <= 0
      ? null
      : share(at(c, "operating", "years", i), interest);
  },
  conversion: (c, i) => {
    const net = at(c, "net", "years", i);
    return net === null || net <= 0 ? null : percent(at(c, "free", "years", i), net);
  },
} satisfies Record<string, (c: Company, i: number) => N>;
export type Ratio = keyof typeof RATIOS;
export const ratios = (c: Company, key: Ratio): N[] => c.years.map((_, i) => RATIOS[key](c, i));

/* ---------- Solidité ---------- */

/** Score Z″ d'Altman : il vaut pour toute activité, sauf les banques et les assurances. */
export interface Solidity {
  score: number;
  /** Poids de chaque rapport dans le score. */
  parts: readonly [working: number, retained: number, operating: number, equity: number];
}
export function solidity(c: Company, i: number): Solidity | null {
  const of = (key: string) => at(c, key, "years", i);
  const [assets, liabilities] = [of("assets"), of("liabilities")];
  const rates = [
    [6.56, share(of("working"), assets)],
    [3.26, share(of("retained"), assets)],
    [6.72, share(of("operating"), assets)],
    [1.05, share(of("equity"), liabilities)],
  ] as const;
  const parts = rates.map(([weight, rate]) => (rate === null ? null : weight * rate));
  if (parts.some((p) => p === null)) return null;
  const known = parts as unknown as Solidity["parts"];
  return { score: known.reduce((n, p) => n + p, 0), parts: known };
}
/** Seuils publiés par Altman pour le Z″. */
export const SAFE = 2.6;
export const DISTRESS = 1.1;

/** Neuf questions de Piotroski ; `null` : les comptes ne permettent pas de répondre. */
export const CHECKS = [
  "profit",
  "cash",
  "returnUp",
  "quality",
  "debtDown",
  "currentUp",
  "noIssue",
  "marginUp",
  "turnoverUp",
] as const;
export type Check = (typeof CHECKS)[number];
export function piotroski(c: Company, i: number): Record<Check, boolean | null> {
  const of = (key: string, k = i) => at(c, key, "years", k);
  const over = (a: N, b: N) => (a === null || b === null ? null : a > b);
  const ratio = (key: Ratio, k = i) => (k < 0 ? null : RATIOS[key](c, k));
  const weight = (k: number) => (k < 0 ? null : share(of("longDebt", k), of("assets", k)));
  const [shares, before] = [of("average"), i ? of("average", i - 1) : null];
  return {
    profit: over(of("net"), 0),
    cash: over(of("operations"), 0),
    returnUp: over(ratio("roa"), ratio("roa", i - 1)),
    quality: over(of("operations"), of("net")),
    debtDown: over(weight(i - 1), weight(i)),
    currentUp: over(ratio("current"), ratio("current", i - 1)),
    // Un demi pour cent : l'effet des options n'est pas une émission.
    noIssue: shares === null || before === null ? null : shares <= before * 1.005,
    marginUp: over(ratio("grossMargin"), ratio("grossMargin", i - 1)),
    turnoverUp: over(ratio("turnover"), ratio("turnover", i - 1)),
  };
}
export const score = (checks: Record<Check, boolean | null>) => ({
  passed: Object.values(checks).filter((v) => v === true).length,
  known: Object.values(checks).filter((v) => v !== null).length,
});

/* ---------- Cours ---------- */

/** Rapports entre le cours et les douze derniers mois, dans la monnaie des comptes. */
export function valuation(c: Company, price: number) {
  const shares = c.shares?.[1] ?? null;
  const value = shares === null ? null : shares * price;
  const whole = value === null ? null : sum(value, recent(c, "netDebt"));
  const over = (a: N, key: string) => {
    const base = recent(c, key);
    // Un bénéfice négatif n'a pas de multiple.
    return a === null || base === null || base <= 0 ? null : a / base;
  };
  return {
    value,
    whole,
    earnings: over(value, "net"),
    sales: over(value, "revenue"),
    book: over(value, "equity"),
    ebitda: over(whole, "ebitda"),
    freeYield: value ? percent(recent(c, "free"), value) : null,
    dividendYield: percent(recent(c, "dividend"), price),
    returnedYield: value ? percent(recent(c, "returned"), value) : null,
  };
}

/* ---------- Dividendes et actions ---------- */

/** Exercices de suite sans baisse, puis avec une hausse, jusqu'au dernier. */
export function streaks(values: readonly (number | null)[]): { kept: number; raised: number } {
  const all = values.slice(values.findLastIndex((v) => !v) + 1) as number[];
  const back = (ok: (now: number, before: number) => boolean) => {
    let count = 0;
    for (let i = all.length - 1; i > 0 && ok(all[i]!, all[i - 1]!); i--) count += 1;
    return count;
  };
  // Une division d'actions laisse un arrondi : un demi pour cent n'est pas une baisse.
  return { kept: back((a, b) => a >= b * 0.995), raised: back((a, b) => a > b * 1.005) };
}

/** « 10 pour 1 », ou « 1 pour 8 » quand les actions se regroupent. */
export function splitName(ratio: number): Text {
  if (ratio === 1.5) return "3 pour 2|3 for 2";
  if (ratio === 2.5) return "5 pour 2|5 for 2";
  const [a, b] = ratio > 1 ? [Math.round(ratio), 1] : [1, Math.round(1 / ratio)];
  return `${a} pour ${b}|${a} for ${b}`;
}
