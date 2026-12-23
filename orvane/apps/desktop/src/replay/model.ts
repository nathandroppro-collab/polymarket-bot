import { zoneOffset } from "../format";
import type { Text } from "../screens/model";
import type { Settings } from "../settings";

/** Replay du moteur : voir `crates/engine/src/replay.rs`. */
export interface Playing {
  /** Marchés rejoués ; vide : aucun replay ouvert. */
  symbols: string[];
  fromMs: number;
  toMs: number;
  nowMs: number;
  speed: number;
  isPlaying: boolean;
  /** Le nom du marché et la date sont cachés. */
  isBlind: boolean;
  isLoading: boolean;
  /** Ce qui était caché, une fois demandé. */
  truth: { symbol: string; shiftMs: number } | null;
  error: string | null;
  /** Les barres d'avant l'enregistrement viennent de la bourse. */
  hasHistory: boolean;
}
export type Control =
  | { kind: "open" | "seek"; at: number }
  | { kind: "blind" | "reveal" | "play" | "pause" | "close" }
  | { kind: "speed"; speed: number }
  | { kind: "step"; seconds: number }
  | { kind: "step"; trades: number; symbol: string };
/** Période enregistrée d'un marché. */
export interface Session {
  symbol: string;
  fromMs: number;
  toMs: number;
}
/** Une minute : début, ouverture, haut, bas, clôture, volume. */
export type Minute = readonly [number, number, number, number, number, number];

export const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 25, 50, 100] as const;

const MINUTE = 60_000;
const DAY = 86_400_000;

/** Un jour enregistré, et ce qu'il contient. */
export interface Day {
  fromMs: number;
  toMs: number;
  symbols: string[];
}
/** Une ligne par jour UTC et par période sans coupure, de la plus récente à la plus ancienne. */
export function daysOf(sessions: readonly Session[]): Day[] {
  const out: Day[] = [];
  for (const s of sessions) {
    for (let day = Math.floor(s.fromMs / DAY) * DAY; day < s.toMs; day += DAY) {
      const [fromMs, toMs] = [Math.max(day, s.fromMs), Math.min(day + DAY, s.toMs)];
      // Les marchés s'enregistrent ensemble : leurs périodes ne diffèrent que de quelques instants.
      const near = (d: Day) =>
        Math.abs(d.fromMs - fromMs) < MINUTE && Math.abs(d.toMs - toMs) < MINUTE;
      const known = out.find(near);
      if (known) known.symbols.push(s.symbol);
      else out.push({ fromMs, toMs, symbols: [s.symbol] });
    }
  }
  return out.sort((a, b) => b.fromMs - a.fromMs);
}

/** Un instant où sauter. */
export interface Moment {
  ms: number;
  name: Text;
  detail: string;
}
/** Ouvertures des grandes places, à l'heure de leur ville. */
const OPENINGS = [
  ["Asia/Tokyo", 9 * 60, "Ouverture de Tokyo|Tokyo opens"],
  ["Europe/London", 8 * 60, "Ouverture de Londres|London opens"],
  ["America/New_York", 9 * 60 + 30, "Ouverture de New York|New York opens"],
] as const;
export function openings(fromMs: number, toMs: number): Moment[] {
  const out: Moment[] = [];
  for (const [timeZone, minute, name] of OPENINGS)
    for (let day = Math.floor(fromMs / DAY) * DAY - DAY; day < toMs + DAY; day += DAY) {
      if ([0, 6].includes(new Date(day).getUTCDay())) continue;
      const local = day + minute * MINUTE;
      const ms = local - zoneOffset(local, { timeZone, format: "fr-FR" });
      if (ms >= fromMs && ms < toMs) out.push({ ms, name, detail: "" });
    }
  return out;
}

/** Durée des mouvements comparés, et nombre retenu de chaque sorte. */
const WINDOW = 15;
const MOST = 5;
/** Les plus fortes hausses, baisses et activités de la période, sans compter deux fois la même. */
export function strongest(
  minutes: readonly Minute[],
  write: (value: number, kind: "move" | "volume") => string,
): Moment[] {
  const windows = minutes.flatMap((first, i) => {
    const last = minutes[i + WINDOW - 1];
    if (!last || last[0] - first[0] !== (WINDOW - 1) * MINUTE) return [];
    const volume = minutes.slice(i, i + WINDOW).reduce((sum, m) => sum + m[5] * m[4], 0);
    return [{ ms: first[0], move: last[4] / first[1] - 1, volume }];
  });
  const out: Moment[] = [];
  const pick = (
    name: Text,
    score: (w: (typeof windows)[number]) => number,
    detail: (w: (typeof windows)[number]) => string,
  ) => {
    const kept: number[] = [];
    for (const w of [...windows].sort((a, b) => score(b) - score(a))) {
      if (kept.length === MOST || score(w) <= 0) break;
      if (kept.some((ms) => Math.abs(ms - w.ms) < WINDOW * MINUTE)) continue;
      kept.push(w.ms);
      out.push({ ms: w.ms, name, detail: detail(w) });
    }
  };
  pick(
    "Forte hausse|Sharp rise",
    (w) => w.move,
    (w) => write(w.move, "move"),
  );
  pick(
    "Forte baisse|Sharp fall",
    (w) => -w.move,
    (w) => write(w.move, "move"),
  );
  pick(
    "Forte activité|High activity",
    (w) => w.volume,
    (w) => write(w.volume, "volume"),
  );
  return out;
}

/** « 2026-12-23T14:30 », lu dans le fuseau de l'application. */
export function parseMoment(text: string, zone: Pick<Settings, "timeZone" | "format">): number {
  const local = Date.parse(`${text}Z`);
  return Number.isNaN(local) ? NaN : local - zoneOffset(local, zone);
}
