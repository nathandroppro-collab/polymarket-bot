import { create } from "zustand";
import { backend } from "../backend";
import { isShare } from "../pairs/registry";
import { isReplay, venueOf, type Venue } from "../pairs/venue";
import type { Text } from "../screens/model";

export const SOURCE_NAME = backend.testData ? "TEST" : "Binance Spot";
/** Ce que cote une plateforme : un contrat perpétuel n'est pas le marché officiel. */
export const FEED_NAMES: Record<Venue, Text> = {
  binance: SOURCE_NAME,
  okx: backend.testData ? "TEST" : "OKX, perpétuel|OKX, perpetual",
  hyperliquid: backend.testData ? "TEST" : "Hyperliquid, perpétuel|Hyperliquid, perpetual",
};
/** Un jeton d'action suit son titre sans être coté en Bourse : l'étiquette le dit. */
export const sourceOf = (symbol: string): Text =>
  isReplay(symbol)
    ? `enregistrement ${SOURCE_NAME}|${SOURCE_NAME} recording`
    : isShare(symbol)
      ? `${SOURCE_NAME}, bStock`
      : FEED_NAMES[venueOf(symbol)];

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
  /** Loin du meilleur prix, la bourse réunit les ordres par groupes de tant de ticks. */
  coarse: number;
  /** Écrit sur le disque ; une paire ouverte à la demande ne l'est pas. */
  recorded: boolean;
}

/** `null` : aucun moteur, donc aucune source (navigateur). */
export const useStatus = create<{ status: MarketStatus | null }>(() => ({ status: null }));

export function instrument(symbol: string): InstrumentStatus | undefined {
  return useStatus.getState().status?.markets.find((m) => m.symbol === symbol);
}

let hurry: () => void = () => undefined;
/** Relit l'état tout de suite : des marchés viennent d'être ouverts. */
export const hurryStatus = (): void => hurry();

export function watchStatus(): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const read = async () => {
    clearTimeout(timer);
    const status = await backend.marketStatus().catch(() => null);
    if (stopped) return;
    if (status || useStatus.getState().status) useStatus.setState({ status });
    // Rapide jusqu'à l'arrivée des instruments, dont dépend l'écriture des prix.
    const known = new Set(status?.markets.map((m) => m.symbol));
    const waits = !known.size || status?.opened.some((o) => !known.has(o.symbol));
    timer = setTimeout(() => void read(), waits ? 200 : 1000);
  };
  hurry = () => void read();
  void read();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
