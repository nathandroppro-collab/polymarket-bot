import { useSyncExternalStore } from "react";
import { backend } from "../backend";

/** Heure en ms, contrat, vrai si un acheteur est liquidé, prix, montant en dollars. */
export type Liquidation = readonly [number, string, boolean, number, number];
export interface RawLiquidated {
  rank: number;
  live: boolean;
  error: string | null;
  /** Début et fin de chaque écoute, en ms. */
  listened: (readonly [number, number])[];
  rows: Liquidation[];
}
export type Liquidated = Omit<RawLiquidated, "rank">;

const EVERY_MS = 2000;
const MOST = 100_000;

class Feed {
  value: Liquidated = { live: false, error: null, listened: [], rows: [] };
  private rank = 0;
  private readonly readers = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private asking = false;

  readonly subscribe = (reader: () => void) => {
    this.readers.add(reader);
    if (this.readers.size === 1) void this.ask();
    return () => {
      this.readers.delete(reader);
      if (!this.readers.size) clearTimeout(this.timer);
    };
  };
  readonly read = () => this.value;

  private async ask(): Promise<void> {
    if (this.asking) return;
    this.asking = true;
    clearTimeout(this.timer);
    try {
      const board = await backend.liquidations(this.rank);
      if (board) {
        const { rank, rows, ...state } = board;
        // Un moteur redémarré repart de zéro : il a tout renvoyé.
        const before = rank < this.rank ? [] : this.value.rows;
        this.rank = rank;
        const all = rows.length || before !== this.value.rows ? [...before, ...rows] : before;
        this.value = { ...state, rows: all.length > MOST ? all.slice(-MOST) : all };
      }
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      this.value = { ...this.value, error, live: false };
    }
    this.asking = false;
    for (const tell of this.readers) tell();
    if (this.readers.size) this.timer = setTimeout(() => void this.ask(), EVERY_MS);
  }
}
const feed = new Feed();
/** Liquidations notées par le moteur, dans l'ordre d'arrivée. */
export const useLiquidations = (): Liquidated => useSyncExternalStore(feed.subscribe, feed.read);
