import { useMemo, useSyncExternalStore } from "react";
import { backend } from "../backend";

export const CURRENCIES = ["BTC", "ETH"] as const;
export type Currency = (typeof CURRENCIES)[number];
/** Options du moment, ou celles de l'instant rejoué. */
export interface Origin {
  currency: Currency;
  replay: boolean;
}

/** Prix en monnaie de base, volatilité en %. Voir `crates/connectors/src/deribit.rs`. */
export interface Contract {
  name: string;
  expiry: number;
  strike: number;
  call: boolean;
  bid: number | null;
  ask: number | null;
  mark: number;
  iv: number;
  /** Contrats ouverts il y a 8 heures. */
  open: number;
  volume: number;
  forward: number;
}
export interface Print {
  order: number;
  ms: number;
  name: string;
  expiry: number;
  strike: number;
  call: boolean;
  bought: boolean;
  price: number;
  mark: number;
  amount: number;
  iv: number;
  index: number;
  block: boolean;
  group: string | null;
  liquidation: boolean;
}
interface Reply {
  /** 0 : rien n'a encore été reçu. */
  receivedMs: number;
  error: string | null;
}
export interface Chain extends Reply {
  index: number;
  contracts: Contract[];
}
export interface Trades extends Reply {
  since: number;
  last: number;
  prints: Print[];
}
export interface Past extends Reply {
  indexDays: [number, number][];
  indexHours: [number, number][];
  closes: [number, number][];
}
export interface Answers {
  chain: Chain;
  trades: Trades;
  past: Past;
}
export type Kind = keyof Answers;
export type Query =
  | { kind: "chain"; currency: Currency }
  | { kind: "trades"; currency: Currency; after: number }
  | { kind: "past"; currency: Currency };

const DAY_MS = 86_400_000;
/** Le moteur local répond de mémoire : seul lui parle à la bourse, à son rythme. */
const EVERY = { chain: 2000, trades: 500, past: 600_000 } satisfies Record<Kind, number>;
const RETRY_MS = 5000;
/**
 * Au-delà, la dernière réponse est trop ancienne pour être dite en direct. L'heure de la
 * chaîne est celle de ses offres, relevées toutes les 15 s.
 */
const STALE_MS = { chain: 35_000, trades: 20_000, past: 1_500_000 } satisfies Record<Kind, number>;

/** Les exécutions nouvelles s'ajoutent à celles déjà reçues. */
export function join(known: Trades | null, fresh: Trades): Trades {
  if (!known || fresh.last < known.last) return fresh;
  const limit = fresh.receivedMs - DAY_MS;
  if (!fresh.prints.length && (known.prints[0]?.ms ?? limit) >= limit)
    return { ...fresh, prints: known.prints };
  return { ...fresh, prints: [...known.prints, ...fresh.prints].filter((p) => p.ms >= limit) };
}

/** Une réponse partagée par tous les panneaux, demandée tant qu'un seul l'affiche. */
class Feed<K extends Kind> {
  value: Answers[K] | null = null;
  private readers = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private asking = false;

  constructor(
    readonly kind: K,
    readonly origin: Origin,
  ) {}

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
    let wait = RETRY_MS;
    try {
      const known = this.value as Trades | null;
      let answer = await this.fetch(this.kind === "trades" ? (known?.last ?? 0) : 0);
      // Le moteur a redémarré : sa numérotation repart de zéro.
      if (this.kind === "trades" && known && answer && (answer as Trades).last < known.last)
        answer = await this.fetch(0);
      if (answer) {
        this.value = (
          this.kind === "trades" ? join(known, answer as Trades) : answer
        ) as Answers[K];
        if (!answer.error) wait = EVERY[this.kind];
      }
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      if (this.value) this.value = { ...this.value, error: text };
    }
    this.asking = false;
    for (const tell of this.readers) tell();
    if (this.readers.size) this.timer = setTimeout(() => void this.ask(), wait);
  }
  private fetch(after: number): Promise<Answers[K] | null> {
    const { kind } = this;
    const { currency, replay } = this.origin;
    const query = (kind === "trades" ? { kind, currency, after } : { kind, currency }) as Query;
    return backend.options(query, replay) as Promise<Answers[K] | null>;
  }
}

const feeds = new Map<string, Feed<Kind>>();
function feed<K extends Kind>(kind: K, { currency, replay }: Origin): Feed<K> {
  const key = `${kind}|${currency}|${replay}`;
  let f = feeds.get(key);
  if (!f) feeds.set(key, (f = new Feed(kind, { currency, replay })));
  return f as unknown as Feed<K>;
}

function useFeed<K extends Kind>(kind: K, { currency, replay }: Origin): Feed<K> {
  return useMemo(() => feed(kind, { currency, replay }), [kind, currency, replay]);
}
export function useOptions<K extends Kind>(kind: K, origin: Origin): Answers[K] | null {
  const f = useFeed(kind, origin);
  const value = useSyncExternalStore(f.subscribe, f.read);
  return value && value.receivedMs > 0 ? value : null;
}

/** Raison pour laquelle rien n'a encore été reçu. */
export function useFailure(kind: Kind, origin: Origin): string | null {
  const f = useFeed(kind, origin);
  const value = useSyncExternalStore(f.subscribe, f.read);
  return value && value.receivedMs === 0 ? value.error : null;
}

export type State =
  | { quality: "live" | "interrupted" | "replay"; updatedMs: number; error: string | null }
  | { quality: "none" };
/** Qualité de l'ensemble : celle de la réponse la plus en retard. `now` nul : elles sont rejouées. */
export function quality(answers: { kind: Kind; value: Reply | null }[], now: number | null): State {
  let updatedMs = Infinity;
  let error: string | null = null;
  let live = true;
  for (const { kind, value } of answers) {
    if (!value) return { quality: "none" };
    updatedMs = Math.min(updatedMs, value.receivedMs);
    error ??= value.error;
    if (value.error || (now !== null && now - value.receivedMs > STALE_MS[kind])) live = false;
  }
  const good = now === null ? "replay" : "live";
  return { quality: live ? good : "interrupted", updatedMs, error };
}
