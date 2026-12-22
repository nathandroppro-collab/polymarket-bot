import { zoneOffset } from "../format";
import type { Text } from "../screens/model";
import { decisions, MOVE_LABELS, sides } from "./decisions";
import { DAY_MS } from "./math";
import type { Agenda, Auction, Question } from "./source";

const WASHINGTON = { timeZone: "America/New_York", format: "fr-FR" as const };
/** Instant d'une heure de Washington ; sans heure, midi : la date ne change pas. */
export function washington(day: number, minute: number | null): number {
  const local = day * DAY_MS + (minute ?? 720) * 60_000;
  // Le décalage dépend de l'instant cherché : une seconde lecture suffit autour d'un changement.
  return local - zoneOffset(local - zoneOffset(local, WASHINGTON), WASHINGTON);
}

export const KINDS = {
  bank: "Banques centrales|Central banks",
  figure: "Statistiques|Statistics",
  speech: "Discours|Speeches",
  release: "Publications de la Fed|Fed releases",
  auction: "Adjudications|Auctions",
  holiday: "Jours fériés|Holidays",
} as const satisfies Record<string, Text>;
export type Kind = keyof typeof KINDS;
export interface Event {
  id: string;
  ms: number;
  /** Faux : seul le jour est connu. */
  timed: boolean;
  kind: Kind;
  area: string;
  /** De 1 à 3, selon l'effet habituel sur les prix. */
  weight: 1 | 2 | 3;
  title: Text;
  /** Texte de la source, dans sa langue. */
  detail: string;
  /** Issue jugée la plus probable par les parieurs. */
  expected?: { text: Text; chance: number };
  /** Toutes les issues, dans leur ordre naturel. */
  chances?: { label: Text; chance: number }[];
  /** Dollars échangés sur la question. */
  volume?: number;
  figure?: Figure;
}

/* ---------- Statistiques attendues par les parieurs ---------- */

export type Measure = "inflation" | "core" | "producer" | "spending" | "jobless" | "growth";
export interface Figure {
  measure: Measure;
  area: string;
  name: Text;
  /** Mois, trimestre ou année mesurés, tels que la question les nomme. */
  period: Text;
  basis: "year" | "quarter" | "month" | "level";
  ms: number;
  timed: boolean;
  /** Tranches dans l'ordre des valeurs ; leurs probabilités sont ramenées à 1. */
  buckets: { label: string; chance: number }[];
  question: Question;
}
const PLACES: Record<string, string> = {
  US: "US",
  "U.S.": "US",
  "United States": "US",
  UK: "GB",
  "U.K.": "GB",
  "United Kingdom": "GB",
  Eurozone: "XM",
  "Euro Area": "XM",
  "Euro Zone": "XM",
  Canada: "CA",
  Japan: "JP",
  China: "CN",
  Germany: "DE",
  France: "FR",
  Italy: "IT",
  Spain: "ES",
  Mexico: "MX",
  Brazil: "BR",
  Argentina: "AR",
  India: "IN",
  Australia: "AU",
  "New Zealand": "NZ",
  Switzerland: "CH",
  Turkey: "TR",
  Russia: "RU",
  Poland: "PL",
  "South Korea": "KR",
  "South Africa": "ZA",
};
const MONTHS: Record<string, Text> = Object.fromEntries(
  (
    "January janvier February février March mars April avril May mai June juin July juillet " +
    "August août September septembre October octobre November novembre December décembre"
  )
    .split(" ")
    .flatMap((name, i, all) => (i % 2 ? [] : [[name, `${all[i + 1]!}|${name}`]])),
);
const MONTH = Object.keys(MONTHS).join("|");
/** Période nommée dans un titre : « December 2026 », « Q4 2026 », « 2026 ». */
function periodOf(title: string): Text {
  const quarter = /\bQ([1-4]) (\d{4})/.exec(title);
  if (quarter) return `T${quarter[1]!} ${quarter[2]!}|Q${quarter[1]!} ${quarter[2]!}`;
  const span = /\b([A-Z][a-z]{2})-([A-Z][a-z]{2})\b/.exec(title);
  if (span) return span[0];
  const month = new RegExp(`\\b(${MONTH})(?: (\\d{4}))?\\b`).exec(title);
  if (month) {
    const [fr, en] = MONTHS[month[1]!]!.split("|");
    const year = month[2] ? ` ${month[2]}` : "";
    return `${fr!}${year}|${en!}${year}`;
  }
  return /\b\d{4}\b/.exec(title)?.[0] ?? "";
}
const NAMES: Record<Measure, Text> = {
  inflation: "Inflation|Inflation",
  core: "Inflation sous-jacente|Core inflation",
  spending: "Prix PCE|PCE prices",
  producer: "Prix à la production|Producer prices",
  jobless: "Chômage|Unemployment",
  growth: "Croissance du PIB|GDP growth",
};
const place = (name: string | undefined) => (name ? PLACES[name.trim()] : "US");
type Read = Pick<Figure, "measure" | "basis"> & { area: string | undefined; name?: Text };
/** Une forme de titre par famille ; ce qui n'y entre pas n'est pas une statistique. */
const SHAPES: [RegExp, (m: RegExpExecArray) => Read][] = [
  [
    /^(Core )?(CPI|PCE|PPI) (MoM|YoY)\b/,
    (m) => ({
      area: "US",
      basis: m[3] === "YoY" ? "year" : "month",
      measure:
        m[2] === "PPI" ? "producer" : m[2] === "PCE" ? "spending" : m[1] ? "core" : "inflation",
      ...(m[1] &&
        m[2] !== "CPI" && {
          name:
            m[2] === "PCE"
              ? "Prix PCE sous-jacents|Core PCE prices"
              : "Prix à la production sous-jacents|Core producer prices",
        }),
    }),
  ],
  [
    /\bInflation (.+?) - (Annual|Monthly)$/,
    (m) => ({
      area: place(m[1]),
      basis: m[2] === "Annual" ? "year" : "month",
      measure: "inflation",
    }),
  ],
  [
    /^(.+?) Annual Inflation \d{4}$/,
    (m) => ({ area: place(m[1]), basis: "year", measure: "inflation" }),
  ],
  [
    /\bUnemployment Rate(?: - (.+))?$/,
    (m) => ({ area: place(m[1]), basis: "level", measure: "jobless" }),
  ],
  [
    /^(.+?) (?:Annual )?GDP\b.*?(MoM|QoQ)?\)?\??$/i,
    (m) => ({
      area: place(m[1]),
      basis: /MoM/i.test(m[2] ?? "") ? "month" : m[2] ? "quarter" : "year",
      measure: "growth",
    }),
  ],
];
/** Place d'une tranche : « ≤3,2 % » vient avant « 3,3 % », « moins de » avant tout. */
function rankOf(label: string): number {
  if (/^negative/i.test(label)) return -1e9;
  const text = label.replace(/,/g, "").replace(/−/g, "-");
  const value = Number(/-?\d+(?:\.\d+)?/.exec(text)?.[0] ?? NaN);
  if (/^\s*(?:≤|<|below|less)/i.test(text)) return value - 1e-3;
  return /(?:\+|≥|>|above|more)/i.test(text) ? value + 1e-3 : value;
}
/**
 * Fermeture d'une question : à l'heure de la publication (« 13:30 »), ou au jour dit. Dans
 * ce second cas l'heure ne veut rien dire : minuit à Greenwich pour ce jour-là, ou une minute
 * avant minuit à New York, qui tombe le lendemain à Greenwich.
 */
function closing(ends: string): { ms: number; timed: boolean } {
  const ms = Date.parse(ends);
  const [hour, minute] = [new Date(ms).getUTCHours(), new Date(ms).getUTCMinutes()];
  if (minute !== 59 && hour >= 6) return { ms, timed: true };
  const day = Math.floor((ms - (minute === 59 && hour < 6 ? DAY_MS / 4 : 0)) / DAY_MS);
  return { ms: day * DAY_MS + DAY_MS / 2, timed: false };
}
export function figure(q: Question): Figure | null {
  const title = q.title.trim();
  for (const [shape, read] of SHAPES) {
    const m = shape.exec(title);
    if (!m) continue;
    const { area, measure, basis, name } = read(m);
    const total = q.answers.reduce((n, a) => n + a.price, 0);
    // Des tranches qui s'excluent font à peu près 1 ; sinon les réponses ne se comparent pas.
    if (!area || !q.ends || q.answers.length < 3 || total < 0.6 || total > 1.6) return null;
    const buckets = q.answers
      .map((a) => ({ label: a.label, chance: a.price / total, rank: rankOf(a.label) }))
      .sort((a, b) => a.rank - b.rank)
      .map(({ label, chance }) => ({ label, chance }));
    return {
      ...{ measure, area, basis, buckets, question: q },
      name: name ?? NAMES[measure],
      period: periodOf(title),
      ...closing(q.ends),
    };
  }
  return null;
}
export const figures = (questions: readonly Question[]): Figure[] =>
  questions
    .map(figure)
    .filter((f) => f !== null)
    .sort((a, b) => a.ms - b.ms);
/** Tranche écrite dans la langue de l'interface : « ≤3.2% » devient « ≤ 3,2 % ». */
export function written(label: string, language: "fr" | "en"): string {
  if (language === "en") return label;
  return label
    .replace(/^negative$/i, "négatif")
    .replace(/^(.*\d.*)\+$/, "≥$1")
    .replace(/ to |(?<=[\d%])\s*[-–]\s*(?=-?\d)/g, " à ")
    .replace(/(\d)\.(?=\d)/g, "$1,")
    .replace(/^([≤≥<>])\s*/, "$1 ")
    .replace(/\s*%(?= à .*%)/, "")
    .replace(/\s*%/g, " %");
}
export const likeliest = (f: Figure) =>
  f.buckets.reduce((best, b) => (b.chance > best.chance ? b : best));
export const BASES: Record<Figure["basis"], Text> = {
  year: "sur un an|over a year",
  quarter: "sur un trimestre|over a quarter",
  month: "sur un mois|over a month",
  level: "",
};
/** « Inflation sur un an, décembre 2026 ». */
export function figureName(f: Figure): Text {
  const side = (i: 0 | 1) => {
    const read = (t: Text) => t.split("|")[i] ?? t;
    // « GDP growth in Q4 » ne dit pas si c'est sur un an ou en rythme annuel.
    const said = f.basis !== "level" && !(f.measure === "growth" && f.basis === "year");
    const basis = said ? ` ${read(BASES[f.basis])}` : "";
    return `${read(f.name)}${basis}${f.period ? `, ${read(f.period)}` : ""}`;
  };
  return `${side(0)}|${side(1)}`;
}

/* ---------- Agenda de la Fed ---------- */

/** Publications de la Fed, par leur code ; le poids suit leur effet habituel sur les prix. */
const RELEASES: [RegExp, Text, 1 | 2 | 3][] = [
  [/^CP\b/, "Billets de trésorerie|Commercial paper", 1],
  [/^H\.15/, "Taux d'intérêt du jour|Selected interest rates", 1],
  [/^H\.10/, "Taux de change de la semaine|Weekly exchange rates", 1],
  [/^H\.4\.1/, "Bilan de la Fed|Fed balance sheet", 2],
  [/^H\.8/, "Bilans des banques commerciales|Commercial bank balance sheets", 1],
  [/^H\.6/, "Masse monétaire|Money stock", 2],
  [/^G\.5/, "Taux de change du mois|Monthly exchange rates", 1],
  [/^G\.19/, "Crédit à la consommation|Consumer credit", 2],
  [/^G\.17/, "Production industrielle|Industrial production", 2],
  [/^G\.20/, "Sociétés de financement|Finance companies", 1],
  [/^Z\.1/, "Patrimoine et comptes financiers|Financial accounts", 1],
  [/SLOOS/, "Enquête sur le crédit bancaire|Bank lending survey", 2],
  [/SCOOS/, "Enquête sur le financement des marchés|Dealer financing survey", 1],
];
/** Publiées chaque jour ouvré : masquées par défaut, elles noieraient le reste. */
const DAILY = /^(?:CP|H\.15)\b/;
export const isDaily = (e: Event) => e.kind === "release" && DAILY.test(e.detail);

const DECISION: Text = "Décision de la Fed|Fed decision";
export const isFedDecision = (e: Event) => e.title === DECISION;
const OFFICE = /^((?:Vice )?Chair(?:man|woman)?(?: for Supervision)?|Governor)\s+/;

function fed(agenda: Agenda | undefined): Event[] {
  return (agenda?.events ?? []).map((e, i): Event => {
    const base = {
      id: `fed-${e.day}-${i}`,
      ms: washington(e.day, e.minute),
      timed: e.minute !== null,
      area: "US",
    };
    const person = /^(?:[\w ]+?) - (.+)$/.exec(e.title)?.[1] ?? e.title;
    const office = OFFICE.exec(person)?.[1];
    const name = person.replace(OFFICE, "");
    const talk = (fr: string, en: string, weight: 2 | 3): Event => ({
      ...base,
      kind: "speech",
      weight,
      title: `${fr} : ${name}|${en}: ${name}`,
      detail: [office, e.detail].filter(Boolean).join(" · "),
    });
    switch (e.kind) {
      case "FOMC": {
        const title: Text = /Minutes/.test(e.title)
          ? "Compte rendu de la réunion de la Fed|Fed meeting minutes"
          : /Press/.test(e.title)
            ? "Conférence de presse de la Fed|Fed press conference"
            : DECISION;
        return { ...base, kind: "bank", weight: 3, title, detail: e.detail };
      }
      case "Beige":
        return {
          ...base,
          kind: "bank",
          weight: 2,
          title: "Livre beige|Beige Book",
          detail: e.detail,
        };
      case "Speeches":
        return talk("Discours", "Speech", /^Chair/.test(office ?? "") ? 3 : 2);
      case "Testimony":
        return talk("Audition", "Testimony", /^Chair/.test(office ?? "") ? 3 : 2);
      case "Stat": {
        const known = RELEASES.find(([shape]) => shape.test(e.title));
        return {
          ...base,
          kind: "release",
          weight: known?.[2] ?? 1,
          title: known?.[1] ?? e.title,
          detail: [e.title, e.detail].filter(Boolean).join(" · "),
        };
      }
      default:
        if (/Holiday/.test(e.title))
          return {
            ...base,
            kind: "holiday",
            weight: 1,
            title: `Jour férié américain : ${person}|US holiday: ${person}`,
            detail: e.detail,
          };
        return { ...base, kind: "bank", weight: 1, title: e.title, detail: e.detail };
    }
  });
}
/** Réunions annoncées que l'agenda du mois ne détaille pas encore : seul le jour est connu. */
const meetings = (agenda: Agenda | undefined, known: readonly Event[]): Event[] =>
  (agenda?.meetings ?? [])
    .filter((m) => !known.some((e) => isFedDecision(e) && Math.floor(e.ms / DAY_MS) === m.last))
    .map((m) => ({
      id: `meeting-${m.last}`,
      ms: m.last * DAY_MS + DAY_MS / 2,
      timed: false,
      kind: "bank",
      area: "US",
      weight: 3,
      title: DECISION,
      detail: m.projections ? "FOMC · Summary of Economic Projections" : "FOMC",
    }));
/** Baisse, statu quo ou hausse : l'issue la plus probable d'une réunion. */
const SIDES: Text[] = ["baisse|cut", "statu quo|no change", "hausse|hike"];

/** Tout ce qui est daté, du plus ancien au plus lointain. */
export function events(parts: {
  agenda?: Agenda | undefined;
  auctions?: readonly Auction[] | undefined;
  questions: readonly Question[];
}): Event[] {
  const out = fed(parts.agenda);
  out.push(...meetings(parts.agenda, out));
  const seen = new Set<string>();
  const questions = parts.questions.filter((q) => !seen.has(q.id) && seen.add(q.id));
  for (const d of decisions(questions, parts.agenda)) {
    const chances = sides(d);
    const best = chances.indexOf(Math.max(...chances));
    const bets = {
      expected: { text: SIDES[best]!, chance: chances[best]! },
      chances: d.odds.map((chance, i) => ({
        label: `${MOVE_LABELS[i]!} pb|${MOVE_LABELS[i]!} bp`,
        chance,
      })),
      volume: d.volume,
    };
    const own =
      d.area === "US" && out.find((e) => isFedDecision(e) && Math.floor(e.ms / DAY_MS) === d.day);
    if (own) Object.assign(own, bets);
    else
      out.push({
        id: `bank-${d.area}-${d.day}`,
        ms: d.day * DAY_MS + DAY_MS / 2,
        timed: false,
        kind: "bank",
        area: d.area,
        weight: ["US", "XM", "JP", "GB"].includes(d.area) ? 3 : 2,
        title: "Décision de taux|Rate decision",
        detail: "",
        ...bets,
      });
  }
  for (const f of figures(questions)) {
    const best = likeliest(f);
    out.push({
      id: `figure-${f.question.id}`,
      ms: f.ms,
      timed: f.timed,
      kind: "figure",
      area: f.area,
      weight: f.area === "US" ? 3 : 2,
      title: figureName(f),
      detail: f.question.title,
      expected: { text: best.label, chance: best.chance },
      chances: f.buckets,
      volume: f.question.volume,
      figure: f,
    });
  }
  for (const a of parts.auctions ?? [])
    if (a.rate === null)
      out.push({
        id: `auction-${a.day}-${a.term}-${a.kind}`,
        ms: washington(a.day, null),
        timed: false,
        kind: "auction",
        area: "US",
        weight: /Year/.test(a.term) ? 2 : 1,
        title: `Adjudication du Trésor : ${a.term}|Treasury auction: ${a.term}`,
        detail: a.offered ? `${(a.offered / 1e9).toFixed(0)} Md$` : "",
      });
  return out.sort((a, b) => a.ms - b.ms);
}
