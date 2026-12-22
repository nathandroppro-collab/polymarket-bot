import type { Agenda, Question } from "./source";
import { DAY_MS } from "./math";

const NAMES: Record<string, string> = {
  Fed: "US",
  ECB: "XM",
  "Bank of Japan": "JP",
  "Bank of England": "GB",
  "Bank of Canada": "CA",
  "Reserve Bank of Australia": "AU",
  "Reserve Bank of New Zealand": "NZ",
  "Swiss National Bank": "CH",
  "Bank of Korea": "KR",
  "Reserve Bank of India": "IN",
  "Bank of Brazil": "BR",
  "Bank of Mexico": "MX",
  "Bank of Israel": "IL",
  "Bank of Russia": "RU",
  "South African Reserve Bank": "ZA",
  "Central Bank of Chile": "CL",
  "Central Bank of Colombia": "CO",
};
const TITLE = /^(.+?) (?:Interest Rates:|Decision in) ([A-Z][a-z]+)(?: \d{4})?\??$/;
const MOVE = /^(\d+)(\+?) bps (decrease|increase)$/i;

export const MOVES = [-50, -25, 0, 25, 50] as const;
/** Les mêmes, en points de base ; les deux bouts comptent aussi tout ce qui va plus loin. */
export const MOVE_LABELS = ["≤ −50", "−25", "0", "+25", "≥ +50"] as const;
export interface Decision {
  area: string;
  /** Jour de la réunion s'il est connu, sinon jour où la question se ferme. */
  day: number;
  /** Probabilité de chaque variation de `MOVES`, de 0 à 1 ; leur somme vaut 1. */
  odds: number[];
  /** Variation du prix de chaque réponse en une semaine. */
  week: (number | null)[];
  /** Variation attendue, en points de base ; « 50 et plus » compte pour 50. */
  expected: number;
  volume: number;
  liquidity: number;
}

/**
 * Une question « Fed Decision in January? » devient une réunion. Les prix de cinq marchés
 * séparés ne font jamais exactement 1 : ils sont ramenés à cette somme.
 */
export function decision(q: Question, agenda?: Agenda): Decision | null {
  const area = NAMES[TITLE.exec(q.title)?.[1] ?? ""];
  if (!area || !q.ends) return null;
  const prices = MOVES.map(() => 0);
  const week: (number | null)[] = MOVES.map(() => null);
  for (const a of q.answers) {
    const move = MOVE.exec(a.label);
    const by = move ? Number(move[1]) * (move[3]!.toLowerCase() === "increase" ? 1 : -1) : 0;
    if (!move && !/^no change$/i.test(a.label)) return null;
    const i = MOVES.indexOf(by as (typeof MOVES)[number]);
    if (i < 0) return null;
    prices[i]! += a.price;
    week[i] = a.week;
  }
  const total = prices.reduce((n, p) => n + p, 0);
  if (total < 0.5) return null;
  const odds = prices.map((p) => p / total);
  const closes = Math.floor(Date.parse(q.ends) / DAY_MS);
  const meeting =
    area === "US" ? agenda?.meetings.find((m) => Math.abs(m.last - closes) <= 3) : undefined;
  return {
    area,
    day: meeting?.last ?? closes,
    odds,
    week,
    expected: odds.reduce((n, p, i) => n + p * MOVES[i]!, 0),
    volume: q.volume,
    liquidity: q.liquidity,
  };
}
export function decisions(questions: readonly Question[], agenda?: Agenda): Decision[] {
  return questions
    .map((q) => decision(q, agenda))
    .filter((d) => d !== null)
    .sort((a, b) => a.day - b.day);
}
/** Baisse, statu quo, hausse. */
export const sides = ({ odds }: Decision): [number, number, number] => [
  odds[0]! + odds[1]!,
  odds[2]!,
  odds[3]! + odds[4]!,
];
