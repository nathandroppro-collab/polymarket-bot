/**
 * Comptes fabriqués pour tester l'interface. L'écran porte en permanence le bandeau « DONNÉES DE
 * TEST » : les noms existent, aucun chiffre n'est vrai.
 */
import { noise, seed, wave } from "../macro/made";
import { DAY_MS, noon, today, yearOf } from "../macro/math";
import type { Companies, Company, Filing, Line, Release } from "../macro/source";
import { parseList } from "./list";
import text from "./list.txt?raw";

const QUARTERS = 60;
const KEPT = 48;
const endOf = (year: number, quarter: number) => Date.UTC(year, 3 * quarter + 3, 0) / DAY_MS;

export function company(cik: number): Company {
  const key = `societe-${cik}`;
  const s = seed(key);
  // Dernier trimestre clos depuis quarante jours.
  const now = new Date((today() - 40) * DAY_MS);
  const last = now.getUTCFullYear() * 4 + Math.floor(now.getUTCMonth() / 3) - 1;
  const steps = Array.from({ length: QUARTERS }, (_, i) => {
    const n = last - QUARTERS + 1 + i;
    return { year: Math.floor(n / 4), quarter: n % 4, day: endOf(Math.floor(n / 4), n % 4) };
  });
  const size = 1.5e9 * 10 ** (2 * noise(s));
  const pace = 0.01 + 0.03 * noise(s + 1);
  const flows: Record<string, number[]> = {};
  const balances: Record<string, number[]> = {};
  const add = (book: Record<string, number[]>, name: string, v: number) =>
    (book[name] ??= []).push(v);
  let [shares, retained] = [size / 40, size * 0.8];
  steps.forEach(({ quarter, day }, i) => {
    const turn = 1 + 0.12 * Math.sin((quarter / 4) * 2 * Math.PI + s);
    const revenue = (size / 4) * (1 + pace) ** i * turn * (1 + wave(key, day * 3, 0, 0.06));
    const margin = 0.42 + 0.1 * noise(s + 2) + wave(`${key}-m`, day, 0, 0.03);
    const cost = revenue * (1 - margin);
    const [research, selling, general] = [0.08, 0.09, 0.05].map((r) => revenue * r) as [
      number,
      number,
      number,
    ];
    const operating = revenue - cost - research - selling - general;
    const assets = revenue * 4 * 1.7;
    const longDebt = assets * (0.18 + wave(`${key}-d`, day, 0, 0.05));
    const interest = (longDebt * 0.045) / 4;
    const pretax = operating - interest;
    const [tax, depreciation, sharePay] = [pretax * 0.21, revenue * 0.05, revenue * 0.03];
    const net = pretax - tax;
    shares *= 0.996;
    const dividend = (0.3 * net) / shares;
    const [operations, capex] = [net + depreciation + sharePay, revenue * 0.06];
    const [dividends, buybacks] = [dividend * shares, 0.35 * net];
    retained += net - dividends;
    const amounts = {
      ...{ revenue, cost, gross: revenue - cost, research, selling, general, operating, interest },
      ...{ pretax, tax, net, eps: net / shares, average: shares, dividend, operations, capex },
      ...{ depreciation, sharePay, dividends, buybacks, issued: revenue * 0.004 },
      ...{ acquisitions: i % 11 === 4 ? revenue * 0.2 : 0, borrowed: revenue * 0.02 },
      ...{ repaid: revenue * 0.015, investing: -capex * 1.1, financing: -dividends - buybacks },
    };
    for (const [name, v] of Object.entries(amounts)) add(flows, name, v);
    const [cash, securities, receivables] = [assets * 0.08, assets * 0.06, revenue * 0.55];
    const [inventory, other] = [cost * 0.4, assets * 0.03];
    const currentAssets = cash + securities + receivables + inventory + other;
    const [property, goodwill] = [assets * 0.3, assets * 0.2];
    const payables = cost * 0.5;
    const [shortDebt, currentLiabilities] = [longDebt * 0.08, payables + assets * 0.14];
    const liabilities = currentLiabilities + longDebt + assets * 0.09;
    const levels = {
      ...{ cash, securities, receivables, inventory, currentAssets, property, goodwill },
      ...{ intangibles: assets - currentAssets - property - goodwill, assets, payables },
      ...{ currentLiabilities, longDebt, shortDebt, liabilities, equity: assets - liabilities },
      ...{ everything: assets, retained: Math.min(retained, (assets - liabilities) * 0.8) },
      ...{ due1: shortDebt, due2: longDebt * 0.15, due3: longDebt * 0.12 },
      ...{ due4: longDebt * 0.2, due5: longDebt * 0.08, later: longDebt * 0.45 },
    };
    for (const [name, v] of Object.entries(levels)) add(balances, name, v);
  });
  const full = [...new Set(steps.map((x) => x.year))].filter(
    (y) => steps.filter((x) => x.year === y).length === 4,
  );
  const at = (y: number) => steps.findIndex((x) => x.year === y);
  const lines: Record<string, Line> = {};
  for (const [name, all] of Object.entries(flows)) {
    // Un nombre moyen d'actions se moyenne ; le reste s'additionne.
    const whole = (y: number) => all.slice(at(y), at(y) + 4).reduce((n, v) => n + v, 0);
    lines[name] = {
      years: full.map((y) => (name === "average" ? whole(y) / 4 : whole(y))),
      quarters: all
        .slice(-KEPT)
        .map((v, i) => (name === "average" && steps.at(i - KEPT)!.quarter === 3 ? null : v)),
    };
  }
  for (const [name, all] of Object.entries(balances)) {
    const isDue = name.startsWith("due") || name === "later";
    lines[name] = {
      years: full.map((y) => all[at(y) + 3]!),
      quarters: all.slice(-KEPT).map((v) => (isDue ? null : v)),
    };
  }
  return {
    ...{ cik, name: `SOCIÉTÉ DE TEST ${cik}`, tickers: [], exchanges: ["NYSE"] },
    ...{ activity: "Activity for testing", sic: "3571", yearEnd: "1231", state: "DE" },
    ...{ category: "Large accelerated filer", former: [], currency: "USD", lines },
    years: full.map((y) => endOf(y, 3)),
    quarters: steps.slice(-KEPT).map((x) => x.day),
    splits: [[steps.at(-30)!.day + 40, 4]],
    shares: [steps.at(-1)!.day + 30, shares],
    filings: filings(cik, steps),
  };
}

function filings(cik: number, steps: readonly { quarter: number; day: number }[]): Filing[] {
  const out: Filing[] = [];
  let number = 1;
  const add = (form: string, day: number, hour: number, period: number | null, items = "") => {
    const ms = day * DAY_MS + hour * 3_600_000;
    if (ms > Date.now()) return;
    const id = `${String(cik).padStart(10, "0")}-${String(yearOf(day)).slice(2)}-${String(number++).padStart(6, "0")}`;
    out.push([form, ms, period, items, id, `document-${number}.htm`, form]);
  };
  steps.slice(-28).forEach(({ quarter, day }, i) => {
    add("8-K", day + 28, 21.5, day + 28, "2.02,9.01");
    add(quarter === 3 ? "10-K" : "10-Q", day + 33, 22, day);
    add("4", day + 45, 23, day + 43);
    if (i % 3 === 1) add("8-K", day + 52, 14, day + 51, "5.02,9.01");
    if (i % 5 === 2) add("8-K", day + 61, 13, day + 60, "1.01,2.03,9.01");
    if (quarter === 0) add("DEF 14A", day + 12, 20, null);
    if (quarter === 1) add("8-K", day - 25, 20, day - 26, "5.07");
    if (quarter === 3) add("SC 13G/A", day + 44, 15, null);
  });
  return out.sort((a, b) => b[1] - a[1]);
}

/** Chiffres inventés pour les 1 200 premières sociétés de la liste. */
export function companies(): Companies {
  const list = parseList(text).slice(0, 1200);
  const year = yearOf(today() - 200);
  const years = Array.from({ length: 6 }, (_, i) => year - 5 + i);
  const lines: Companies["lines"] = Object.fromEntries(
    "revenue gross operating net operations capex research dividends buybacks"
      .split(" ")
      .map((k) => [k, years.map(() => [])]),
  );
  const out: Companies = { years, ciks: [], lines, assets: [], equity: [], lately: [] };
  const quarter = endOf(
    yearOf(today() - 45),
    Math.floor(new Date(noon(today() - 45)).getUTCMonth() / 3) - 1,
  );
  list.forEach(({ cik }, rank) => {
    const s = seed(`tableau-${cik}`);
    const size = (400_000 / (rank + 3) ** 0.7) * (0.4 + noise(s));
    const pace = 0.3 * noise(s + 1) - 0.05;
    const margin = 0.45 * noise(s + 2) - 0.08;
    // Une société sur huit n'a pas encore publié son dernier exercice, une sur dix pas ses ventes.
    const isLate = noise(s + 3) < 0.125;
    const isQuiet = noise(s + 4) < 0.1;
    out.ciks.push(cik);
    years.forEach((_, y) => {
      const isKnown = !(isLate && y === 5);
      const sales = size * (1 + pace) ** y * (1 + 0.05 * wave(`tableau-${cik}`, y * 90, 0, 1));
      const amounts: Record<string, number> = {
        ...{ revenue: sales, gross: sales * (margin + 0.3), operating: sales * margin },
        ...{ net: sales * margin * 0.78, operations: sales * (margin + 0.06), capex: sales * 0.05 },
        ...{ research: sales * 0.15 * noise(s + 5), dividends: sales * 0.02 },
        ...{ buybacks: sales * 0.04 * noise(s + 6) },
      };
      for (const [k, v] of Object.entries(amounts)) {
        const isOld = !["revenue", "gross", "operating", "net"].includes(k) && y < 4;
        if (!isOld) lines[k]![y]!.push(isKnown && !(isQuiet && k !== "net") ? v : null);
      }
    });
    out.assets.push(size * 1.8);
    out.equity.push(size * 1.8 * (0.1 + 0.7 * noise(s + 7)));
    out.lately.push(
      isQuiet ? null : [quarter, Math.round((pace * 100 + 8 * noise(s + 8)) * 10) / 10],
    );
  });
  return out;
}
/** Annonces inventées des deux cents premières. */
export function releases(): Release[] {
  const first = today() - 3 * 365;
  return parseList(text)
    .slice(0, 200)
    .map(({ cik }): Release => {
      const s = seed(`annonce-${cik}`);
      const shift = Math.round(14 + 30 * noise(s));
      const hour = noise(s + 1) < 0.5 ? 12 : 21.1;
      const told: Release[1] = [];
      for (let q = 0; q < 20; q++) {
        const end = endOf(yearOf(first) + Math.floor(q / 4), q % 4);
        const ms = (end + shift) * DAY_MS + hour * 3_600_000;
        if (ms < Date.now()) told.push([end, ms]);
      }
      return [cik, told];
    });
}
