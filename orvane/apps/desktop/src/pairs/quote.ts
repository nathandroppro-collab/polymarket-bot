/** Symbole, cours, ouverture il y a 24 h, plus haut, plus bas, montant échangé, heure. */
export type RawQuote = readonly [string, number, number, number, number, number, number];
export interface RawBoard {
  rank: number;
  receivedMs: number;
  error: string | null;
  quotes: RawQuote[];
}
export interface Quote {
  last: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  ms: number;
  /** Sens du dernier changement de cours, et rang de ce changement. */
  way: -1 | 0 | 1;
  turn: number;
}
/** Variation sur 24 heures, en %. */
export const change = (q: Quote) => (q.open ? (q.last / q.open - 1) * 100 : 0);
