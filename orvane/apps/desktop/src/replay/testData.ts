/**
 * Replay fabriqué pour tester l'interface, avec « ?donnees-de-test » dans l'adresse. Le cours suit
 * les mêmes ondes que le marché de test ; seule l'heure change.
 */
import { bestOf } from "../market/testData";
import { HIDDEN, replayOf } from "../pairs/venue";
import type { Control, Minute, Playing, Session } from "./model";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MASKED = Date.UTC(2001, 0, 1);
const MARKETS = ["BTCUSDT", "ETHUSDT"];

const today = Math.floor(Date.now() / DAY) * DAY;
/** Trois jours presque entiers, puis la journée en cours. */
const PERIODS = [
  [today - 3 * DAY + 7 * HOUR, today - 2 * DAY + 21 * HOUR],
  [today - DAY + 2 * HOUR, today - DAY + 9 * HOUR + 12 * MINUTE],
  [today - DAY + 10 * HOUR, Math.max(today, Date.now() - 5 * MINUTE)],
] as const;

const CLOSED: Playing = {
  ...{ symbols: [], fromMs: 0, toMs: 0, nowMs: 0, speed: 1, isPlaying: false, isBlind: false },
  ...{ isLoading: false, truth: null, error: null, hasHistory: false },
};
let state: Playing = CLOSED;
/** Depuis quand le temps s'écoule, et l'heure rejouée à cet instant. */
let since: [number, number] | null = null;
let shift = 0;
let rank = 0;

function clock(): number {
  if (since) {
    const [real, from] = since;
    state = { ...state, nowMs: Math.min(state.toMs, from + (Date.now() - real) * state.speed) };
    if (state.nowMs >= state.toMs) since = null;
  }
  return state.nowMs;
}
/** Heure du replay ; 0 s'il n'y en a pas. */
export const replayMs = (): number => (state.symbols.length ? clock() : 0);
export const rankOf = (): number => rank;
export const sessions = (): Session[] =>
  PERIODS.flatMap(([fromMs, toMs]) => MARKETS.map((symbol) => ({ symbol, fromMs, toMs })));

function start(at: number, symbols: string[], isBlind: boolean): void {
  const period = PERIODS.find(([from, to]) => at >= from && at < to);
  if (!period) {
    state = { ...CLOSED, error: "REPLAY_NOTHING" };
    return;
  }
  shift = isBlind ? Math.floor((at - MASKED) / WEEK) * WEEK : 0;
  const day = Math.floor(at / DAY) * DAY;
  state = {
    ...CLOSED,
    ...{ symbols, isBlind, speed: state.speed, hasHistory: true, nowMs: at - shift },
    fromMs: Math.max(period[0], day) - shift,
    toMs: Math.min(period[1], day + 2 * DAY) - shift,
  };
  since = null;
  rank += 1;
}

export function replay(control: Control | null): Playing {
  const now = clock();
  switch (control?.kind) {
    case "open":
      start(control.at, MARKETS.map(replayOf), false);
      break;
    case "blind":
      start(PERIODS[1][0] + 2 * HOUR, [HIDDEN], true);
      break;
    case "reveal":
      state = { ...state, truth: { symbol: MARKETS[0]!, shiftMs: shift } };
      break;
    case "play":
      if (state.symbols.length) since = [Date.now(), now];
      break;
    case "pause":
      since = null;
      break;
    case "speed":
      state = { ...state, speed: control.speed };
      if (since) since = [Date.now(), now];
      break;
    case "seek":
    case "step": {
      const ahead = (c: typeof control) =>
        "trades" in c ? c.trades * 100 : "seconds" in c ? c.seconds * 1000 : c.at - now;
      const at = now + ahead(control);
      if (at < now) rank += 1;
      state = { ...state, nowMs: Math.min(state.toMs, Math.max(state.fromMs, at)) };
      since = since && control.kind === "seek" ? [Date.now(), state.nowMs] : null;
      break;
    }
    case "close":
      state = { ...CLOSED, speed: state.speed };
      since = null;
      rank += 1;
      break;
    default:
  }
  return structuredClone({ ...state, isPlaying: since !== null });
}

export function minutes(symbol: string, all: boolean): Minute[] {
  const until = all && !(state.isBlind && !state.truth) ? state.toMs : clock();
  const out: Minute[] = [];
  for (let ms = Math.ceil(state.fromMs / MINUTE) * MINUTE; ms + MINUTE <= until; ms += MINUTE) {
    const [open, close] = [bestOf(symbol, ms), bestOf(symbol, ms + MINUTE)];
    if (!open || !close) return [];
    const [low, high] = [Math.min(open.bid, close.bid), Math.max(open.ask, close.ask)];
    const volume = 20 + 15 * Math.sin(ms / (7 * HOUR)) + 12 * Math.sin(ms / (13 * MINUTE)) ** 8;
    out.push([ms, open.bid, high, low, close.bid, volume]);
  }
  return out;
}
