import { useMemo, useSyncExternalStore } from "react";
import { backend } from "../backend";
import type { Text } from "../screens/model";
import type { Track } from "../pairs/stats";

/** `days` : jours depuis 1970, fin de période. Voir `crates/connectors/src/official.rs`. */
export interface Series {
  key: string;
  days: number[];
  values: number[];
}
export interface Auction {
  day: number;
  settles: number | null;
  matures: number | null;
  kind: string;
  term: string;
  linked: boolean;
  floating: boolean;
  reopening: boolean;
  offered: number | null;
  rate: number | null;
  cover: number | null;
  indirect: number | null;
  direct: number | null;
  dealers: number | null;
}
export interface Choice {
  label: string;
  /** Prix de « Oui », de 0 à 1. */
  price: number;
  bid: number | null;
  ask: number | null;
  day: number | null;
  week: number | null;
  month: number | null;
  volume: number;
}
export interface Question {
  id: string;
  title: string;
  slug: string;
  ends: string | null;
  volume: number;
  volumeDay: number;
  liquidity: number;
  answers: Choice[];
}
export interface Meeting {
  first: number;
  last: number;
  projections: boolean;
}
export interface Agenda {
  meetings: Meeting[];
  /** `minute` : heure de Washington. */
  events: { day: number; minute: number | null; kind: string; title: string; detail: string }[];
}
export interface News {
  date: string;
  kind: "speech" | "testimony" | "release";
  title: string;
  detail: string;
  link: string;
}
/** Une paire de Binance en cotation et ses règles. */
export interface Pair {
  symbol: string;
  base: string;
  quote: string;
  tick: number;
  step: number;
  /** Montant minimal d'un ordre. */
  least: number | null;
  /** Jeton qui suit une action ou un fonds coté. */
  share: boolean;
  margin: boolean;
}
/** Une cryptomonnaie de CoinGecko ; montants en dollars. */
export interface Coin {
  id: string;
  symbol: string;
  name: string;
  price: number | null;
  cap: number;
  supply: number | null;
  limit: number | null;
  peak: number | null;
  peakDay: string | null;
}
export interface Coins {
  total: number;
  volume: number;
  /** Parts de la capitalisation totale, en %. */
  bitcoin: number | null;
  ether: number | null;
  list: Coin[];
}
export interface Contents {
  series: Series[];
  auctions: Auction[];
  questions: Question[];
  agenda: Agenda;
  news: News[];
  pairs: Pair[];
  tracks: Track[];
  coins: Coins;
}
export interface Page {
  /** 0 : rien n'a encore été reçu. */
  receivedMs: number;
  error: string | null;
  /** Une lecture plus récente est en route. */
  pending: boolean;
  /** Absent si la réponse est celle que l'on a déjà. */
  data: Partial<Contents> | null;
}

export const TOPICS = ["rates", "economy", "finance", "crypto", "geopolitics", "politics"] as const;
export type Topic = (typeof TOPICS)[number];
type Whole =
  | "yields"
  | "currencies"
  | "money"
  | "balance"
  | "overnight"
  | "policy"
  | "prices"
  | "effective"
  | "housing"
  | "credit"
  | "assets"
  | "positions"
  | "debt"
  | "auctions"
  | "agenda"
  | "news"
  | "labor"
  | "pairs"
  | "tracks"
  | "coins";
export type Query =
  | { kind: Whole }
  | { kind: "curve"; year: number; real: boolean }
  | { kind: "world"; indicator: string }
  | { kind: "closes"; symbol: string }
  | { kind: "questions"; topic: Topic };
type Kind = Query["kind"];

/** Organisme, et retard habituel de ce qu'il publie. */
export const ORIGINS: Record<Kind, readonly [Text, "endOfDay" | "delayed"]> = {
  yields: ["Fed H.15", "endOfDay"],
  curve: ["Trésor américain|US Treasury", "endOfDay"],
  currencies: ["Fed H.10", "endOfDay"],
  money: ["Fed H.6", "delayed"],
  balance: ["Fed H.4.1", "delayed"],
  overnight: ["Fed de New York|New York Fed", "endOfDay"],
  policy: ["BRI, taux directeurs|BIS, policy rates", "endOfDay"],
  prices: ["BRI, inflation|BIS, inflation", "delayed"],
  effective: ["BRI, changes effectifs|BIS, effective rates", "endOfDay"],
  housing: ["BRI, logement|BIS, housing", "delayed"],
  credit: ["BRI, crédit|BIS, credit", "delayed"],
  assets: ["BRI, bilans|BIS, balance sheets", "delayed"],
  positions: ["CFTC", "delayed"],
  debt: ["Fiscal Data", "endOfDay"],
  auctions: ["Fiscal Data, adjudications|Fiscal Data, auctions", "delayed"],
  agenda: ["Fed, agenda|Fed, calendar", "delayed"],
  news: ["Fed, discours|Fed, speeches", "delayed"],
  labor: ["BLS", "delayed"],
  world: ["Banque mondiale|World Bank", "delayed"],
  closes: ["Binance, clôtures|Binance, closes", "endOfDay"],
  questions: ["Polymarket", "delayed"],
  pairs: ["Binance, règles|Binance, rules", "delayed"],
  tracks: ["Binance, clôtures|Binance, closes", "endOfDay"],
  // La mention est demandée par ses conditions.
  coins: ["Powered by CoinGecko", "delayed"],
};

export interface Source extends Omit<Page, "data"> {
  query: Query;
  series: ReadonlyMap<string, Series>;
  contents: Partial<Contents>;
  /** Dernier jour connu, toutes séries confondues. */
  last: number | null;
}

const PENDING_MS = 2000;
const RETRY_MS = 30_000;
const EVERY_MS = 300_000;

/** Une source partagée par tous les panneaux, demandée tant qu'un seul l'affiche. */
class Feed {
  value: Source;
  private readonly readers = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private asking = false;

  constructor(query: Query) {
    const none = { receivedMs: 0, error: null, pending: false };
    this.value = { ...none, query, series: new Map(), contents: {}, last: null };
  }
  readonly subscribe = (reader: () => void) => {
    this.readers.add(reader);
    if (this.readers.size === 1) void this.ask();
    return () => {
      this.readers.delete(reader);
      if (!this.readers.size) clearTimeout(this.timer);
    };
  };

  private async ask(): Promise<void> {
    if (this.asking) return;
    this.asking = true;
    clearTimeout(this.timer);
    let wait = RETRY_MS;
    try {
      const page = await backend.statistics(this.value.query, this.value.receivedMs);
      if (page) {
        this.keep(page);
        if (page.pending) wait = PENDING_MS;
        else if (!page.error) wait = this.value.query.kind === "questions" ? 60_000 : EVERY_MS;
      }
    } catch (e) {
      this.value = { ...this.value, error: e instanceof Error ? e.message : String(e) };
    }
    this.asking = false;
    for (const tell of this.readers) tell();
    if (this.readers.size) this.timer = setTimeout(() => void this.ask(), wait);
  }
  private keep({ data, ...state }: Page): void {
    this.value = { ...this.value, ...state };
    if (!data) return;
    const all = data.series ?? [];
    const last = Math.max(
      ...all.map((s) => s.days.at(-1) ?? -Infinity),
      ...(data.tracks ?? []).map((t) => t.first + t.closes.length - 1),
    );
    this.value.contents = data;
    this.value.series = new Map(all.map((s) => [s.key, s]));
    this.value.last = Number.isFinite(last) ? last : null;
  }
}

const feeds = new Map<string, Feed>();
function feed(query: Query): Feed {
  const key = JSON.stringify(query);
  let f = feeds.get(key);
  if (!f) feeds.set(key, (f = new Feed(query)));
  return f;
}
/** Plusieurs sources lues ensemble ; la liste ne change d'identité que si l'une change. */
class Group {
  private readonly feeds: Feed[];
  private value: readonly Source[];
  constructor(queries: Query[]) {
    this.feeds = queries.map(feed);
    this.value = this.feeds.map((f) => f.value);
  }
  readonly subscribe = (reader: () => void) => {
    const ends = this.feeds.map((f) => f.subscribe(reader));
    return () => ends.forEach((end) => end());
  };
  readonly read = () => {
    if (this.feeds.some((f, i) => f.value !== this.value[i]))
      this.value = this.feeds.map((f) => f.value);
    return this.value;
  };
}

export function useSources(queries: readonly Query[]): readonly Source[] {
  const key = JSON.stringify(queries);
  const group = useMemo(() => new Group(JSON.parse(key) as Query[]), [key]);
  return useSyncExternalStore(group.subscribe, group.read);
}
export function useSource(query: Query): Source {
  return useSources([query])[0]!;
}
