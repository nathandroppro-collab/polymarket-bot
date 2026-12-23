import { useSyncExternalStore } from "react";
import { backend } from "../backend";
import type { Quote, RawBoard } from "./quote";
import type { Venue } from "./venue";

export interface Board {
  quotes: ReadonlyMap<string, Quote>;
  receivedMs: number;
  error: string | null;
  /** Le flux est présumé vivant : un message est arrivé il y a moins de quinze secondes. */
  live: boolean;
}
/** Binance envoie une mise à jour par seconde ; OKX est relu toutes les deux secondes, et
 * Hyperliquid envoie ses cours toutes les cinq. */
const EVERY_MS = 1000;
const FIRST_MS = 250;
const SILENCE_MS = 15_000;

class Feed {
  constructor(private readonly venue: Venue) {}
  value: Board = { quotes: new Map(), receivedMs: 0, error: null, live: false };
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
      const board = await backend.quotes(this.venue, this.rank);
      if (board) this.keep(board);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      this.value = { ...this.value, error, live: false };
    }
    this.asking = false;
    for (const tell of this.readers) tell();
    if (this.readers.size)
      this.timer = setTimeout(() => void this.ask(), this.value.quotes.size ? EVERY_MS : FIRST_MS);
  }
  private keep({ rank, quotes: news, ...state }: RawBoard): void {
    // Un moteur redémarré repart de zéro.
    if (rank < this.rank) this.rank = 0;
    else this.rank = rank;
    let { quotes } = this.value;
    if (news.length) {
      const next = new Map(quotes);
      for (const [symbol, last, open, high, low, volume, ms] of news) {
        const known = next.get(symbol);
        const moved = known !== undefined && known.last !== last;
        const way = moved ? (last > known.last ? 1 : -1) : (known?.way ?? 0);
        const turn = moved ? rank : (known?.turn ?? 0);
        next.set(symbol, { last, open, high, low, volume, ms, way, turn });
      }
      quotes = next;
    }
    const live = state.error === null && Date.now() - state.receivedMs < SILENCE_MS;
    this.value = { ...state, quotes, live };
  }
}
const feeds: Record<Venue, Feed> = {
  binance: new Feed("binance"),
  okx: new Feed("okx"),
  hyperliquid: new Feed("hyperliquid"),
};
const NONE: Board = { quotes: new Map(), receivedMs: 0, error: null, live: false };
const none = () => NONE;
const nothing = () => () => undefined;

/** Cours en direct d'une plateforme, tant qu'un écran les affiche ; `null` : aucune. */
export const useQuotes = (venue: Venue | null): Board =>
  useSyncExternalStore(venue ? feeds[venue].subscribe : nothing, venue ? feeds[venue].read : none);
