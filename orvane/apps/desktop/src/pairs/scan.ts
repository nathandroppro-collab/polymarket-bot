import type { Text } from "../screens/model";
import { activity, capOf, moveOf } from "./cells";
import { average, correlation, paired, place, rsi, type Base } from "./stats";
import type { Row } from "./assets";

interface Field {
  name: Text;
  unit: string;
  /** Valeur proposée pour une nouvelle règle. */
  usual: number;
  read: (r: Row, bitcoin: Base | undefined) => number | null;
}
const versus = (n: 20 | 50 | 200) => (r: Row) => {
  const mean = r.base && average(r.base, r.quote.last, n);
  return mean ? (r.quote.last / mean - 1) * 100 : null;
};
/** Ce que l'on peut mesurer sur une paire. */
export const FIELDS = {
  day: { name: "Variation 24 h|24h change", unit: "%", usual: 5, read: (r) => moveOf(r, 1) },
  week: { name: "Variation 7 j|7d change", unit: "%", usual: 10, read: (r) => moveOf(r, 7) },
  month: { name: "Variation 30 j|30d change", unit: "%", usual: 20, read: (r) => moveOf(r, 30) },
  quarter: { name: "Variation 90 j|90d change", unit: "%", usual: 30, read: (r) => moveOf(r, 90) },
  year: { name: "Variation 1 an|1y change", unit: "%", usual: 50, read: (r) => moveOf(r, 365) },
  rsi: {
    name: "RSI 14",
    unit: "",
    usual: 30,
    read: (r) => r.base && rsi(r.base, r.quote.last),
  },
  mean20: {
    name: "Écart à la moyenne 20 j|Gap to 20d average",
    unit: "%",
    usual: 0,
    read: versus(20),
  },
  mean50: {
    name: "Écart à la moyenne 50 j|Gap to 50d average",
    unit: "%",
    usual: 0,
    read: versus(50),
  },
  mean200: {
    name: "Écart à la moyenne 200 j|Gap to 200d average",
    unit: "%",
    usual: 0,
    read: versus(200),
  },
  trend: {
    name: "Moyenne 50 j contre 200 j|50d versus 200d average",
    unit: "%",
    usual: 0,
    read: ({ base, quote }) => {
      const [short, long] = [50, 200].map((n) => base && average(base, quote.last, n as 50 | 200));
      return short && long ? (short / long - 1) * 100 : null;
    },
  },
  place: {
    name: "Place sur un an|One-year range",
    unit: "%",
    usual: 90,
    read: (r) => {
      const at = r.base && place(r.base, r.quote.last);
      return at === null ? null : at * 100;
    },
  },
  activity: {
    name: "Volume contre l'habitude|Volume versus usual",
    unit: "×",
    usual: 2,
    read: activity,
  },
  volume: {
    name: "Échangé en 24 h|Traded in 24h",
    unit: "M$",
    usual: 1,
    read: (r) => r.quote.volume / 1e6,
  },
  volatility: {
    name: "Volatilité 30 j|30d volatility",
    unit: "%",
    usual: 60,
    read: (r) => r.base?.volatility ?? null,
  },
  range: {
    name: "Amplitude d'un jour, 14 j|Daily range, 14d",
    unit: "%",
    usual: 5,
    read: (r) => r.base?.range ?? null,
  },
  bitcoin: {
    name: "Corrélation au bitcoin, 90 j|Correlation with bitcoin, 90d",
    unit: "",
    usual: 0.5,
    read: (r, bitcoin) => (r.base && bitcoin ? correlation(...paired(r.base, bitcoin, 90)) : null),
  },
  cap: {
    name: "Capitalisation|Market cap",
    unit: "M$",
    usual: 100,
    read: (r) => {
      const cap = capOf(r);
      return cap === null ? null : cap / 1e6;
    },
  },
} satisfies Record<string, Field>;
export type FieldId = keyof typeof FIELDS;
export const FIELD_IDS = Object.keys(FIELDS) as FieldId[];

export interface Rule {
  field: FieldId;
  above: boolean;
  value: number;
}
export const MOST_RULES = 6;
/** « rsi<30;volume>5 » ; une règle illisible est ignorée. */
export function parseRules(text: string): Rule[] {
  return text
    .split(";")
    .flatMap((t): Rule[] => {
      const m = /^([a-z0-9]+)([<>])(-?\d+(?:\.\d+)?)$/.exec(t.trim());
      const field = FIELD_IDS.find((f) => f === m?.[1]);
      return m && field ? [{ field, above: m[2] === ">", value: Number(m[3]) }] : [];
    })
    .slice(0, MOST_RULES);
}
export const writeRules = (rules: readonly Rule[]) =>
  rules.map((r) => `${r.field}${r.above ? ">" : "<"}${r.value}`).join(";");

/** Valeurs lues par chaque règle, ou `null` si la paire n'en respecte pas une. */
export function match(
  row: Row,
  rules: readonly Rule[],
  bitcoin: Base | undefined,
): number[] | null {
  const out: number[] = [];
  for (const { field, above, value } of rules) {
    const v = FIELDS[field].read(row, bitcoin);
    // Une mesure inconnue ne respecte aucune règle.
    if (v === null || !(above ? v > value : v < value)) return null;
    out.push(v);
  }
  return out;
}

export const PRESETS: readonly (readonly [Text, string])[] = [
  ["Survendues|Oversold", "rsi<30;volume>1"],
  ["Surachetées|Overbought", "rsi>70;volume>1"],
  ["Cassure par le haut|Upside breakout", "place>97;activity>1.5;volume>1"],
  ["Tendance haussière|Uptrend", "trend>0;mean50>0;month>0;volume>1"],
  ["Repli dans une hausse|Pullback in an uptrend", "trend>0;mean200>0;mean20<0;rsi<45;volume>1"],
  ["Volume anormal|Abnormal volume", "activity>3;volume>1"],
  ["Calmes|Quiet", "volatility<35;volume>5"],
  ["Loin du bitcoin|Far from bitcoin", "bitcoin<0.2;volume>5"],
];
