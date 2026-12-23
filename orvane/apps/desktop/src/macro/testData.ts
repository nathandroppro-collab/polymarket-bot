/**
 * Statistiques fabriquées pour tester l'interface, avec « ?donnees-de-test » dans l'adresse.
 * L'écran porte en permanence le bandeau « DONNÉES DE TEST ».
 */
import * as chain from "../chain/testData";
import { curves, depths, derivatives, predicted, spots } from "../derivs/testData";
import { contents as fabricated } from "../pairs/testData";
import { venueOf } from "../pairs/venue";
import { DAY_MS, shift, today } from "./math";
import type { Auction, Contents, Page, Query, Question, Series } from "./source";

/** Suite pseudo-aléatoire reproductible, de 0 à 1. */
function noise(n: number): number {
  const x = Math.sin(n * 71.913 + 3.31) * 43758.5453;
  return x - Math.floor(x);
}
function seed(text: string): number {
  let n = 7;
  for (let i = 0; i < text.length; i++) n = (n * 31 + text.charCodeAt(i)) % 9973;
  return n;
}
/** Variation lente et continue autour d'un niveau. */
const wave = (key: string, day: number, around: number, wide: number) => {
  const s = seed(key);
  const at = (days: number, phase: number) => Math.sin((day / days) * 2 * Math.PI + s * phase);
  return (
    around +
    wide * (0.6 * at(2600, 1) + 0.3 * at(610, 1.7) + 0.08 * at(97, 2.3) + 0.03 * at(13, 3.1))
  );
};

const end = today() - 1;
const isWeekend = (day: number) => [2, 3].includes(((day % 7) + 7) % 7);
const daily = (years: number, stop = end) => {
  const out: number[] = [];
  for (let d = shift(stop, -12 * years); d <= stop; d++) if (!isWeekend(d)) out.push(d);
  return out;
};
/** Fins de période, `months` par `months`, jusqu'à `lag` mois avant aujourd'hui. */
const periods = (years: number, months: number, lag: number) => {
  const out: number[] = [];
  const now = new Date(end * DAY_MS);
  let m = now.getUTCFullYear() * 12 + now.getUTCMonth() - lag;
  m -= ((m % months) + 1) % months;
  for (let k = Math.floor((years * 12) / months); k >= 0; k--)
    out.push(
      Date.UTC(Math.floor((m - k * months) / 12), ((m - k * months) % 12) + 1, 1) / DAY_MS - 1,
    );
  return out;
};
const make = (key: string, days: number[], f: (day: number, i: number) => number): Series => ({
  key,
  days,
  values: days.map((d, i) => Number(f(d, i).toPrecision(7))),
});
const quarter = (v: number) => Math.round(v * 4) / 4;

const MATURITIES: [string, number][] = [
  ["1M", 0.08],
  ["1.5M", 0.12],
  ["2M", 0.17],
  ["3M", 0.25],
  ["4M", 0.33],
  ["6M", 0.5],
  ["1Y", 1],
  ["2Y", 2],
  ["3Y", 3],
  ["5Y", 5],
  ["7Y", 7],
  ["10Y", 10],
  ["20Y", 20],
  ["30Y", 30],
];
const short = (day: number) => wave("court", day, 3.2, 2.4);
const yieldAt = (day: number, years: number) =>
  short(day) +
  wave("pente", day, 0.9, 1.6) * (1 - Math.exp(-years / 6)) +
  0.4 * Math.log1p(years) * 0.3;

const AREAS =
  "US XM GB JP CN CA AU NZ CH SE NO DK IN BR MX KR ZA TR PL CZ HU RO ID TH PH MY IL CL CO PE RU SA HK IS MA KW MK RS AR".split(
    " ",
  );
const EURO = "DE FR IT ES NL BE AT PT IE FI GR".split(" ");
const level = (code: string) => (["TR", "AR"].includes(code) ? 30 : 2 + 5 * noise(seed(code)));
function policy(code: string): Series {
  const all = make(code, periods(30, 1, 0), (d) =>
    quarter(Math.max(0, wave(code, d, level(code), level(code) * 0.6))),
  );
  const kept = all.days
    .map((d, i) => [d, all.values[i]!] as const)
    .filter(([, v], i) => i === 0 || i === all.days.length - 1 || v !== all.values[i - 1]);
  return { key: code, days: kept.map((k) => k[0]), values: kept.map((k) => k[1]) };
}
const inflation = (code: string, day: number) =>
  wave(`prix ${code}`, day, level(code) * 0.8, level(code) * 0.6);

const CURRENCIES: Record<string, number> = {
  AUD: 0.66,
  EUR: 1.08,
  NZD: 0.61,
  GBP: 1.27,
  BRL: 0.19,
  CAD: 0.73,
  CNY: 0.14,
  DKK: 0.145,
  HKD: 0.128,
  INR: 0.012,
  JPY: 0.0066,
  MYR: 0.22,
  MXN: 0.055,
  NOK: 0.094,
  ZAR: 0.054,
  SGD: 0.75,
  KRW: 0.00073,
  LKR: 0.0033,
  SEK: 0.096,
  CHF: 1.13,
  TWD: 0.031,
  THB: 0.029,
  VES: 0.004,
  broad: 120,
  major: 114,
};
const CONTRACTS = (
  "13874A 209742 124603 239742 1170E1 099741 096742 097741 092741 090741 232741 112741 095741 102741 098662 " +
  "042601 044601 043602 020601 020604 045601 134741 133741 146021 " +
  "088691 084691 085692 076651 075651 067651 023651 111659 022651 002602 001602 005602 073732 083731 080732 033661 057642 054642"
).split(" ");
const FINANCIAL = 24;

const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
const BANKS = [
  "Fed",
  "Bank of England",
  "Bank of Japan",
  "Bank of Canada",
  "Reserve Bank of Australia",
];
function decision(bank: string, ahead: number): Question {
  const day = shift(end, ahead * 2) + 3;
  const date = new Date(day * DAY_MS);
  const lean = noise(seed(bank) + ahead);
  const odds = [0.02, 0.1 + 0.3 * (1 - lean), 0.55, 0.25 * lean, 0.02];
  const total = odds.reduce((n, p) => n + p, 0);
  const labels = [
    "50+ bps decrease",
    "25 bps decrease",
    "No change",
    "25 bps increase",
    "50+ bps increase",
  ];
  return {
    id: `test-${bank}-${ahead}`,
    title: `${bank} Decision in ${MONTHS[date.getUTCMonth()]}?`,
    slug: "test",
    ends: date.toISOString(),
    volume: Math.round(4e6 * noise(seed(bank))),
    volumeDay: Math.round(3e5 * noise(ahead)),
    liquidity: 250_000,
    answers: labels.map((label, i) => ({
      label,
      price: odds[i]! / total,
      bid: null,
      ask: null,
      day: 0.02 * (noise(i + ahead) - 0.5),
      week: 0.1 * (noise(i * 3 + ahead) - 0.5),
      month: null,
      volume: 1e5,
    })),
  };
}
const question = (topic: string, i: number): Question => ({
  id: `test-${topic}-${i}`,
  title: `Question de test ${i + 1}`,
  slug: "test",
  ends: new Date((end + 12 * (i + 1)) * DAY_MS).toISOString(),
  volume: Math.round(9e6 * noise(i) ** 3) + 20_000,
  volumeDay: Math.round(6e5 * noise(i) ** 4) + 500,
  liquidity: Math.round(5e5 * noise(i + 3)),
  answers: ["A", "B", "C"].slice(0, 1 + (i % 3)).map((label, k, all) => ({
    // Une question fermée n'a que « Yes » à la source.
    label: all.length === 1 ? "Yes" : `Réponse ${label}`,
    price: all.length === 1 ? noise(i + 0.4) : [0.55, 0.3, 0.15][k]!,
    bid: null,
    ask: null,
    day: 0.08 * (noise(i + k) - 0.5),
    week: 0.2 * (noise(i + k + 5) - 0.5),
    month: 0.4 * (noise(i + k + 9) - 0.5),
    volume: 1e5,
  })),
});

/** Statistiques attendues, titrées comme à la source : l'agenda les reconnaît à leur titre. */
const expected = (): Question[] => {
  const date = new Date(shift(end, -1) * DAY_MS);
  const month = MONTHS[date.getUTCMonth()]!;
  const year = date.getUTCFullYear();
  return [
    `${month} Inflation US - Annual`,
    `${month} Inflation US - Monthly`,
    `${month} Unemployment Rate`,
    `Core CPI YoY - ${month} ${year}`,
    `U.K. Annual Inflation ${year}`,
    `Germany GDP growth in Q4 ${year}?`,
  ].map((title, i) => ({
    ...question("figure", 3 * i),
    title,
    ends: `${new Date((end + 3 + 2 * i) * DAY_MS).toISOString().slice(0, 10)}T13:30:00Z`,
    answers: ["≤2.8%", "2.9%", "3.0%", "≥3.1%"].map((label, k) => ({
      ...{ label, price: [0.1, 0.5, 0.3, 0.12][k]!, bid: null, ask: null },
      ...{ day: null, week: null, month: null, volume: 1e5 },
    })),
  }));
};

function auctions(): Auction[] {
  const terms: [string, number][] = [
    ["2-Year", 2],
    ["5-Year", 5],
    ["10-Year", 10],
    ["30-Year", 30],
    ["3-Year", 3],
    ["7-Year", 7],
    ["20-Year", 20],
  ];
  const out: Auction[] = [];
  for (let i = -2; i < 420; i++) {
    const [term, years] = terms[Math.abs(i) % terms.length]!;
    const day = end - i * 5;
    const known = i >= 0;
    const indirect = 0.62 + 0.14 * noise(i);
    const direct = 0.16 + 0.08 * noise(i + 7);
    out.push({
      day,
      settles: day + 4,
      matures: day + 365 * years,
      kind: years > 10 ? "Bond" : "Note",
      term,
      linked: false,
      floating: false,
      reopening: i % 3 === 0,
      offered: 40e9,
      rate: known ? Number(yieldAt(day, years).toFixed(3)) : null,
      cover: known ? 2.3 + 0.5 * noise(i + 2) : null,
      indirect: known ? indirect : null,
      direct: known ? direct : null,
      dealers: known ? 1 - indirect - direct : null,
    });
  }
  return out;
}

function answer(q: Query): Partial<Contents> {
  const list = (series: Series[]) => ({ series });
  switch (q.kind) {
    case "yields":
      return list(
        MATURITIES.filter(([k]) => !["1.5M", "2M", "4M"].includes(k)).map(([k, years]) =>
          make(k, daily(30, end - 1), (d) => yieldAt(d, years)),
        ),
      );
    case "curve": {
      const all = daily(30).filter((d) => new Date(d * DAY_MS).getUTCFullYear() === q.year);
      return list(
        MATURITIES.filter(([k]) => !q.real || ["5Y", "7Y", "10Y", "20Y", "30Y"].includes(k)).map(
          ([k, years]) =>
            make(k, all, (d) => yieldAt(d, years) - (q.real ? wave("attendu", d, 2.3, 0.6) : 0)),
        ),
      );
    }
    case "currencies":
      return list(
        Object.entries(CURRENCIES).map(([k, v]) =>
          make(k, daily(9, end - 3), (d) => wave(k, d, v, v * 0.12)),
        ),
      );
    case "pairs":
    case "coins":
      return { [q.kind]: fabricated[q.kind] };
    case "tracks":
      return { tracks: fabricated.tracks.filter((t) => venueOf(t.key) === q.venue) };
    case "contracts":
      return { contracts: fabricated.contracts.filter((c) => venueOf(c.symbol) === q.venue) };
    case "derivatives":
      return { derivatives: derivatives(q.venue) };
    case "predicted":
      return { predicted };
    case "interest":
    case "ratio":
    case "fundings":
    case "flows":
    case "basis":
    case "premium":
      return { curves: curves(q) };
    case "spots":
      return { spots };
    case "depths":
      return { depths: depths(q.coin) };
    case "network":
      return list(chain.network(q.chain));
    case "fear":
      return list(chain.fear);
    case "mempool":
    case "mining":
    case "chains":
    case "protocols":
    case "exchanges":
    case "stables":
    case "placements":
      return { [q.kind]: chain[q.kind] };
    case "closes": {
      const days = Array.from({ length: 2600 }, (_, i) => end - 2599 + i);
      return list([
        make("close", days, (d) => 100 * Math.exp(wave(q.symbol, d, 0, 1.1) + 0.04 * noise(d))),
      ]);
    }
    case "money":
      return list(
        [
          ["M1", 20_000],
          ["M2", 23_000],
          ["base", 5500],
          ["cash", 2500],
        ].map(([k, v]) =>
          make(
            String(k),
            periods(40, 1, 1),
            (d) => Number(v) * Math.exp((d - end) / 6500) * wave("m", d, 1, 0.02),
          ),
        ),
      );
    case "balance":
      return list(
        [
          ["assets", 6_700_000],
          ["treasuries", 4_500_000],
          ["mortgages", 1_900_000],
          ["loans", 9_000],
          ["repo", 10],
          ["reserves", 2_900_000],
          ["treasury", 850_000],
          ["reverse", 340_000],
        ].map(([k, v]) =>
          make(
            String(k),
            Array.from({ length: 900 }, (_, i) => end - 2 - (899 - i) * 7),
            (d) => Number(v) * wave(`bilan ${k}`, d, 1, 0.25),
          ),
        ),
      );
    case "overnight": {
      const days = daily(10);
      const floor = (d: number) => quarter(short(d));
      const rate = (k: string, up: number) =>
        make(k, days, (d) => floor(d) + up + 0.03 * noise(d + seed(k)));
      return list([
        make("target.low", days, floor),
        make("target.high", days, (d) => floor(d) + 0.25),
        ...["SOFR", "EFFR", "OBFR", "BGCR", "TGCR"].flatMap((k, i) => [
          rate(k, 0.12 - 0.01 * i),
          rate(`${k}.p1`, 0.05),
          rate(`${k}.p25`, 0.1),
          rate(`${k}.p75`, 0.15),
          rate(`${k}.p99`, 0.22),
          make(`${k}.volume`, days, (d) => wave(k, d, [2500, 90, 170, 1100, 1000][i]!, 60)),
        ]),
        ...["30", "90", "180"].map((n) => rate(`SOFRAI.${n}`, 0.12)),
        make("SOFRAI.index", days, (d) => 1.27 + (d - end) / 9000),
        make("RRP", days, (d) => Math.max(0, wave("rrp", d, 2e11, 4e11))),
      ]);
    }
    case "policy":
      return list(AREAS.map(policy));
    case "prices":
      return list(
        [...AREAS, ...EURO].map((c) => make(c, periods(30, 1, 2), (d) => inflation(c, d))),
      );
    case "effective":
      return list(
        [...AREAS, ...EURO].flatMap((c) => [
          make(`R|${c}`, periods(30, 1, 1), (d) => wave(`r ${c}`, d, 100, 12)),
          make(`N|${c}`, daily(2, end - 5), (d) => wave(`n ${c}`, d, 100, 8)),
        ]),
      );
    case "housing":
      return list(
        [...AREAS.slice(0, 24), ...EURO].flatMap((c) => [
          make(`R|628|${c}`, periods(30, 3, 5), (d) => wave(`l ${c}`, d, 110, 40)),
          make(`R|771|${c}`, periods(30, 3, 5), (d) => wave(`lr ${c}`, d, 1, 6)),
          make(`N|771|${c}`, periods(30, 3, 5), (d) => wave(`ln ${c}`, d, 4, 6)),
        ]),
      );
    case "credit":
      return list(
        [...AREAS.slice(0, 26), ...EURO, "5R", "4T"].flatMap((c) => [
          ...["P", "H", "N", "G", "C"].map((k, i) =>
            make(`${k}|${c}`, periods(30, 3, 5), (d) =>
              wave(`${k}${c}`, d, [150, 60, 90, 80, 230][i]!, 30),
            ),
          ),
          make(`service|${c}`, periods(20, 3, 5), (d) => wave(`s${c}`, d, 15, 4)),
          make(`gap|${c}`, periods(20, 3, 5), (d) => wave(`g${c}`, d, 0, 14)),
        ]),
      );
    case "assets":
      return list(
        ["XM", "JP", "CN", "GB", "CH", "CA", "AU", "SE", "IN", "BR", "KR"].map((c, i) =>
          make(c, periods(20, 1, 2), (d) =>
            wave(`a${c}`, d, [6600, 4000, 7500, 1050, 1100, 200, 250, 90, 800, 700, 450][i]!, 300),
          ),
        ),
      );
    case "world": {
      const [around, wide] = WORLD[q.indicator] ?? [10, 5];
      return list(
        [...AREAS.filter((c) => c !== "XM"), ...EURO].map((c) =>
          make(c, periods(25, 12, 12), (d) => {
            const size = 0.2 + 3 * noise(seed(c + q.indicator)) ** 2;
            return wave(
              c + q.indicator,
              d,
              around * (around > 1000 ? size : 1),
              wide * (around > 1000 ? size : 1),
            );
          }),
        ),
      );
    }
    case "positions": {
      const days = Array.from({ length: 260 }, (_, i) => end - 6 - (259 - i) * 7);
      return list(
        CONTRACTS.flatMap((c, n) => {
          const size = 80_000 + 400_000 * noise(seed(c));
          const side = (name: string, part: number) => [
            make(
              `${c}|${name}.long`,
              days,
              (d) => size * wave(`${c}${name}l`, d, part, part * 0.4),
            ),
            make(
              `${c}|${name}.short`,
              days,
              (d) => size * wave(`${c}${name}s`, d, part, part * 0.4),
            ),
          ];
          return [
            make(`${c}|open`, days, (d) => size * wave(`${c}o`, d, 2.4, 0.3)),
            ...side("large", 0.5),
            ...side("commercial", 0.8),
            ...side("small", 0.2),
            ...(n < FINANCIAL
              ? [...side("dealer", 0.4), ...side("manager", 0.6), ...side("fund", 0.5)]
              : [...side("producer", 0.5), ...side("swap", 0.4), ...side("fund", 0.5)]),
            ...side("other", 0.15),
          ];
        }),
      );
    }
    case "debt":
      return list([
        make("total", daily(20), (d) => 40e12 * Math.exp((d - end) / 4200)),
        make("public", daily(20), (d) => 32e12 * Math.exp((d - end) / 4000)),
        make("Total Interest-bearing Debt", periods(20, 1, 1), (d) => wave("moyen", d, 2.9, 0.8)),
        make("Treasury Bills", periods(20, 1, 1), (d) => Math.max(0.05, short(d))),
        make("Treasury Notes", periods(20, 1, 1), (d) => wave("notes", d, 2.6, 0.7)),
        make("Treasury Bonds", periods(20, 1, 1), (d) => wave("bonds", d, 3.4, 0.6)),
      ]);
    case "labor":
      return list(
        LABOR.map(([key, around, wide]) =>
          make(key, periods(9, 1, 1), (d, i) =>
            key.startsWith("CU") || key.startsWith("CES05") || key === "WPUFD4"
              ? around * (1 + 0.0025 * i) * wave(key, d, 1, 0.01)
              : key === "CES0000000001"
                ? around + 160 * i + 90 * noise(i)
                : wave(key, d, around, wide),
          ),
        ),
      );
    case "auctions":
      return { auctions: auctions() };
    case "agenda": {
      const meetings = Array.from({ length: 16 }, (_, i) => {
        const first = shift(end, (i - 8) * 1.5) + (i % 2 ? 9 : 4);
        return { first, last: first + 1, projections: i % 2 === 0 };
      });
      const events = Array.from({ length: 60 }, (_, i) => ({
        day: end - 6 + Math.floor(i * 0.9),
        minute: [510, 600, 840, null][i % 4]!,
        kind: ["Stat", "Speeches", "FOMC", "Other"][i % 4]!,
        title: `Rendez-vous de test ${i + 1}`,
        detail: "Détail fabriqué",
      }));
      return { agenda: { meetings, events } };
    }
    case "news":
      return {
        news: Array.from({ length: 24 }, (_, i) => ({
          date: new Date((end - i * 3) * DAY_MS + 15 * 3_600_000).toUTCString(),
          kind: (["speech", "release", "testimony"] as const)[i % 3]!,
          title: `Intervenant ${i + 1}, discours de test`,
          detail: "Lieu fabriqué",
          link: "https://example.org/",
        })),
      };
    case "questions":
      return {
        questions:
          q.topic === "rates"
            ? [
                ...BANKS.flatMap((b) => [1, 2, 3].map((n) => decision(b, n))),
                ...[1, 2, 3].map((n) => ({
                  ...decision("ECB", n),
                  title: decision("ECB", n)
                    .title.replace("ECB Decision in", "ECB Interest Rates:")
                    .replace("?", " 2030"),
                })),
              ]
            : [
                ...(q.topic === "economy" ? expected() : []),
                ...Array.from({ length: 30 }, (_, i) => question(q.topic, i)),
              ],
      };
  }
}
const WORLD: Record<string, [number, number]> = {
  "NY.GDP.MKTP.CD": [900e9, 200e9],
  "NY.GDP.PCAP.CD": [22_000, 4_000],
  "SP.POP.TOTL": [45e6, 2e6],
  "FI.RES.TOTL.CD": [120e9, 30e9],
  "NY.GDP.MKTP.KD.ZG": [2.2, 2.5],
  "SL.UEM.TOTL.ZS": [6.5, 2.5],
  "BN.CAB.XOKA.GD.ZS": [0.5, 5],
  "GC.DOD.TOTL.GD.ZS": [70, 20],
  "NE.EXP.GNFS.ZS": [38, 8],
  "NE.IMP.GNFS.ZS": [37, 8],
  "FP.CPI.TOTL.ZG": [3, 2],
  "PA.NUS.PPP": [4, 0.3],
};
const LABOR: [string, number, number][] = [
  ["CES0000000001", 145_000, 0],
  ["CES0500000001", 122_000, 0],
  ["LNS14000000", 4.2, 1.2],
  ["LNS13327709", 7.8, 1.6],
  ["LNS11300000", 62.5, 0.8],
  ["LNS12300000", 60, 0.8],
  ["CES0500000003", 28, 0],
  ["CES0500000002", 34.4, 0.3],
  ["JTS000000000000000JOL", 7800, 1500],
  ["JTS000000000000000QUL", 3400, 500],
  ["CUSR0000SA0", 250, 0],
  ["CUSR0000SA0L1E", 255, 0],
  ["CUUR0000SA0", 250, 0],
  ["CUUR0000SA0L1E", 255, 0],
  ["CUUR0000SAF1", 260, 0],
  ["CUUR0000SA0E", 210, 0],
  ["CUUR0000SAH1", 330, 0],
  ["CUUR0000SETA01", 150, 0],
  ["CUUR0000SETA02", 150, 0],
  ["CUUR0000SAM", 500, 0],
  ["CUUR0000SAS4", 320, 0],
  ["CUUR0000SAA", 125, 0],
  ["CUUR0000SAR", 125, 0],
  ["WPUFD4", 120, 0],
];

const made = new Map<string, Page>();
/** Sources coupées, pour l'essai : « &panne=policy,prices » dans l'adresse. */
const down =
  typeof location === "undefined"
    ? []
    : (new URLSearchParams(location.search).get("panne")?.split(",") ?? []);
export function statistics(query: Query, known: number): Page {
  if (down.includes(query.kind))
    return { receivedMs: 0, error: "HTTP 503", pending: false, data: null };
  const key = JSON.stringify(query);
  let page = made.get(key);
  if (!page) {
    page = { receivedMs: Date.now(), error: null, pending: false, data: answer(query) };
    made.set(key, page);
  }
  return page.receivedMs === known ? { ...page, data: null } : page;
}
