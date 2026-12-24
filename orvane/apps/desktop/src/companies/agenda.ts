import type { Release } from "../macro/source";
import { nextOf } from "./filings";

export type Moment = "before" | "during" | "after";
export const MOMENTS = {
  before: "Avant l'ouverture|Before the open",
  during: "Pendant la séance|During the session",
  after: "Après la clôture|After the close",
} as const;
const CLOCK = new Intl.DateTimeFormat("en-GB", {
  ...{ timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" },
});
/** Moment d'une annonce, à l'heure de New York : la séance va de 9 h 30 à 16 h. */
export function momentOf(ms: number): Moment {
  const [hour = 0, minute = 0] = CLOCK.format(ms).split(":").map(Number);
  const time = hour * 60 + minute;
  return time < 570 ? "before" : time < 960 ? "during" : "after";
}
export interface Expected {
  cik: number;
  /** Jour attendu : celui de l'an dernier, cinquante-deux semaines plus tard. */
  ms: number;
  last: number;
}
/** Annonces attendues dans les `days` jours, de la plus proche à la plus lointaine. */
export function expected(all: readonly Release[], now: number, days: number): Expected[] {
  const DAY = 86_400_000;
  return (
    all
      .flatMap(([cik, told]): Expected[] => {
        const last = told.at(-1)?.[1];
        const ms = nextOf(told);
        return last === undefined || ms === null ? [] : [{ cik, ms, last }];
      })
      // Une annonce attendue la semaine passée a pu glisser : elle reste jusqu'à sa parution.
      .filter(({ ms }) => ms > now - 7 * DAY && ms < now + days * DAY)
      .sort((a, b) => a.ms - b.ms)
  );
}
export interface Announced {
  cik: number;
  end: number;
  ms: number;
}
/** Annonces faites depuis `days` jours, de la plus récente à la plus ancienne. */
export const announced = (all: readonly Release[], now: number, days: number): Announced[] =>
  all
    .flatMap(([cik, told]) => told.map(([end, ms]) => ({ cik, end, ms })))
    .filter(({ ms }) => ms > now - days * 86_400_000)
    .sort((a, b) => b.ms - a.ms);
