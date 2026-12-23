import { today } from "../macro/math";
import type { Series } from "../macro/source";
import type { Cell, Text } from "../screens/model";
import { change } from "./quote";
import { closeOn, since, type Base } from "./stats";
import { unit, type Row } from "./assets";

/** Périodes de variation, en jours ; −1 : depuis le 1er janvier. */
export const PERIODS = [1, 7, 30, 90, -1, 365] as const;
export type Period = (typeof PERIODS)[number];
export const PERIOD_NAMES: Record<Period, Text> = {
  1: "24 h",
  7: "7 j|7d",
  30: "30 j|30d",
  90: "90 j|90d",
  [-1]: "Année|YTD",
  365: "1 an|1y",
};
/** Variation à partir de laquelle une teinte est pleine, en %. */
export const FULL: Record<Period, number> = { 1: 8, 7: 18, 30: 35, 90: 60, [-1]: 80, 365: 100 };

const newYear = () => Date.UTC(new Date().getUTCFullYear(), 0, 1) / 86_400_000;
/** Variation d'une paire, en %. Sur 24 h, c'est celle de la bourse ; au-delà, contre une clôture. */
export function moveOf(r: Row, period: Period): number | null {
  if (period === 1) return change(r.quote);
  if (!r.base) return null;
  const now = today();
  const days = period === -1 ? now - newYear() + 1 : period;
  // Une paire ouverte entre-temps n'a pas de variation sur toute la période.
  return r.base.first > now - days ? null : since(r.base, r.quote.last, now, days);
}
export const priceCell = ({ asset, quote }: Row): Cell => [
  quote.last,
  asset.digits,
  quote.way,
  quote.turn,
];
/** Les `days` dernières clôtures, puis le cours. */
export const sparkCell = (r: Row, days = 30): Cell =>
  r.base ? [...r.base.closes.slice(-days), r.quote.last] : null;
/** Place du cours entre le plus bas et le plus haut de 24 h. */
export const dayPlace = ({ quote: { last, high, low } }: Row): number | null =>
  high > low ? Math.min(1, Math.max(0, (last - low) / (high - low))) : null;
/** Montant échangé en 24 h, rapporté à une journée ordinaire. */
export const activity = (r: Row): number | null =>
  r.base?.usual ? r.quote.volume / r.base.usual : null;

/** Capitalisation au cours du moment ; `null` si la quantité en circulation est inconnue. */
export function capOf({ asset: { coin, pair }, quote }: Row): number | null {
  if (!coin) return null;
  return coin.supply ? (coin.supply * quote.last) / unit(pair.base)[1] : coin.cap;
}

/** Clôtures d'une paire, prolongées par son cours. */
export function seriesOf(b: Base, price?: number): Series {
  const days = b.closes.map((_, i) => b.first + i);
  const values = [...b.closes];
  const now = today();
  if (price !== undefined && now > days.at(-1)!) {
    days.push(now);
    values.push(price);
  }
  return { key: b.key, days, values };
}
export { closeOn };
