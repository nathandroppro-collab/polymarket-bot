import { create } from "zustand";
import { backend } from "../backend";
import { isShare } from "../pairs/registry";

export const SOURCE_NAME = backend.testData ? "TEST" : "Binance Spot";
/** Un jeton d'action suit son titre sans être coté en Bourse : l'étiquette le dit. */
export const sourceOf = (symbol: string) =>
  isShare(symbol) ? `${SOURCE_NAME}, bStock` : SOURCE_NAME;

export interface MarketStatus {
  source: string;
  connection: "connecting" | "live" | "interrupted";
  reason: string | null;
  sinceMs: number;
  lastMessageMs: number;
  messagesPerSecond: number;
  delayP50Ms: number | null;
  delayP95Ms: number | null;
  events: number;
  interruptions: number;
  lostTrades: number;
  lostBookUpdates: number;
  losses: { atMs: number; symbol: string; stream: "trades" | "book"; missing: number }[];
  markets: InstrumentStatus[];
  /** Liaisons des paires ouvertes à la demande. */
  opened: {
    symbol: string;
    connection: "connecting" | "live" | "interrupted";
    reason: string | null;
  }[];
  queue: number;
  queueMax: number;
  queueCapacity: number;
  recorderQueue: number;
  recording: {
    enabled: boolean;
    directory: string;
    bytes: number;
    maxBytes: number;
    events: number;
    lost: number;
    error: string | null;
  };
  memoryBytes: number | null;
}
export interface InstrumentStatus {
  symbol: string;
  priceStep: number;
  priceDecimals: number;
  qtyStep: number;
  qtyDecimals: number;
  bookSynced: boolean;
  bookSequence: number;
  bookLevels: number;
  /** Écrit sur le disque ; une paire ouverte à la demande ne l'est pas. */
  recorded: boolean;
}

/** `null` : aucun moteur, donc aucune source (navigateur). */
export const useStatus = create<{ status: MarketStatus | null }>(() => ({ status: null }));

export function instrument(symbol: string): InstrumentStatus | undefined {
  return useStatus.getState().status?.markets.find((m) => m.symbol === symbol);
}

export function watchStatus(): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const read = async () => {
    const status = await backend.marketStatus().catch(() => null);
    if (stopped) return;
    if (status || useStatus.getState().status) useStatus.setState({ status });
    // Rapide jusqu'à l'arrivée des instruments, dont dépend l'écriture des prix.
    const known = new Set(status?.markets.map((m) => m.symbol));
    const waits = !known.size || status?.opened.some((o) => !known.has(o.symbol));
    timer = setTimeout(() => void read(), waits ? 200 : 1000);
  };
  void read();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
