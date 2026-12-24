import { DAY_MS } from "./math";
import { useMemo, useSyncExternalStore } from "react";
import { backend } from "../backend";
import type { Text } from "../screens/model";
import { exerciseDay } from "../street/outlook";
import type { Track } from "../pairs/stats";
import { VENUE_NAMES, type Venue } from "../pairs/venue";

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
  kind: Speech | Announcer;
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
/** Règles d'un contrat perpétuel d'OKX ou d'Hyperliquid. */
export interface Contract {
  symbol: string;
  base: string;
  quote: string;
  /** Cryptomonnaie, titre ou matière première, si la plateforme le dit. */
  group: "coin" | "share" | "goods" | null;
  tick: number;
  /** Plus petite quantité, en sous-jacent. */
  step: number;
  lever: number | null;
  /** Première cotation, en ms. */
  listed: number | null;
}
/** État d'un contrat ; montants en dollars. */
export interface Derivative {
  symbol: string;
  base: string;
  /** Échéance en ms ; `null` : contrat perpétuel. */
  expires: number | null;
  mark: number | null;
  index: number | null;
  interest: number | null;
  volume: number | null;
  /** Payé par les acheteurs aux vendeurs pour `hours` heures. */
  funding: number | null;
  hours: number;
  next: number | null;
}
/** Série datée à la milliseconde. */
export interface Curve {
  key: string;
  ms: number[];
  values: number[];
}
/** Meilleurs prix d'une paire au comptant. */
export interface Spot {
  venue: SpotVenue;
  base: string;
  quote: "USD" | "USDT";
  bid: number;
  ask: number;
  /** Quantité échangée en 24 heures. */
  volume: number | null;
}
/** Carnet au comptant : montants à moins de 0,1, 0,5, 1 et 2 % du milieu. */
export interface Depth {
  venue: SpotVenue;
  bid: number;
  ask: number;
  bids: (number | null)[];
  asks: (number | null)[];
}
export const SPOT_VENUES = ["binance", "okx", "coinbase", "kraken"] as const;
export type SpotVenue = (typeof SPOT_VENUES)[number];
/** Financement prévu chez une plateforme qu'Orvane ne lit pas. */
export interface Predicted {
  base: string;
  venue: string;
  funding: number;
  hours: number;
  next: number | null;
}
/** Bloc que les mineurs composeraient maintenant ; `fees` en satoshis, le reste par octet. */
export interface NextBlock {
  transactions: number;
  fees: number;
  median: number;
  range: number[];
}
export interface Mempool {
  /** Frais conseillés, en satoshis par octet virtuel : bloc suivant, demi-heure, heure. */
  advised: number[];
  waiting: number;
  size: number;
  next: NextBlock[];
  /** Ajustement de la difficulté ; variations et avancement en %, `average` en ms. */
  adjustment: {
    progress: number;
    change: number;
    previous: number;
    blocks: number;
    ms: number;
    average: number;
  };
}
export interface Mining {
  curves: Curve[];
  pools: { name: string; blocks: number }[];
}
/** Dépôts de la finance décentralisée, en dollars. */
export interface Chains {
  list: { name: string; code: string | null; tvl: number }[];
  /** `total`, puis les plus gros réseaux sous leur nom. */
  curves: Curve[];
}
export interface Protocol {
  name: string;
  category: string;
  chain: string;
  chains: number;
  tvl: number;
  day: number | null;
  week: number | null;
  cap: number | null;
  fees: number | null;
  fees_month: number | null;
  kept_month: number | null;
}
/** Ce qu'un protocole a encaissé ou échangé, en dollars. */
export interface Ranked {
  name: string;
  category: string;
  chain: string;
  chains: number;
  day: number | null;
  week: number | null;
  month: number;
  before: number | null;
}
export interface Ranking {
  total: (number | null)[];
  curve: Curve;
  list: Ranked[];
}
export interface Stable {
  code: string;
  name: string;
  peg: string;
  backing: "fiat" | "crypto" | "algorithmic";
  price: number | null;
  now: number;
  day: number | null;
  week: number | null;
  month: number | null;
  chains: [string, number][];
}
export interface Stables {
  list: Stable[];
  chains: [string, number][];
  /** `total`, puis les plus gros sous leur code. */
  curves: Curve[];
}
/** Un placement en cryptomonnaies ; rendements en % par an. */
export interface Placement {
  project: string;
  chain: string;
  symbol: string;
  tvl: number;
  base: number | null;
  reward: number | null;
  total: number | null;
  mean: number | null;
  stable: boolean;
  exposure: string | null;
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
  contracts: Contract[];
  derivatives: Derivative[];
  predicted: Predicted[];
  curves: Curve[];
  spots: Spot[];
  depths: Depth[];
  mempool: Mempool;
  mining: Mining;
  chains: Chains;
  protocols: { list: Protocol[]; fees: Ranking };
  exchanges: Ranking;
  stables: Stables;
  placements: Placement[];
  rounds: Round[];
  shorts: Shorts;
  zone: Zone;
  generation: Generation;
  crops: Crop[];
  weather: Weather;
  company: Company;
  companies: Companies;
  releases: Release[];
}
/** Toutes les sociétés à la fois, en millions de dollars : voir `official/frames.rs`. */
export interface Companies {
  years: number[];
  ciks: number[];
  /** Montants par année, dans l'ordre de `ciks` ; vide pour une année qui n'est pas lue. */
  lines: Record<string, (number | null)[][]>;
  assets: (number | null)[];
  equity: (number | null)[];
  /** Fin du dernier trimestre publié, et ses ventes contre celles d'un an avant, en %. */
  lately: ([number, number] | null)[];
}
/** Société, puis chaque trimestre clos et l'instant de son annonce. */
export type Release = [cik: number, told: [end: number, ms: number][]];
/** Une société cotée aux États-Unis : voir `official/filings.rs`. */
export interface Company {
  cik: number;
  name: string;
  tickers: string[];
  exchanges: string[];
  activity: string;
  sic: string;
  /** « 0925 » : exercice clos vers le 25 septembre. */
  yearEnd: string;
  state: string;
  category: string;
  former: [string, number | null][];
  currency: string;
  /** Fins d'exercice et de trimestre. */
  years: number[];
  quarters: number[];
  lines: Record<string, Line>;
  /** Jour et nombre d'actions nouvelles pour une ancienne. */
  splits: [number, number][];
  /** Jour et nombre d'actions. */
  shares: [number, number] | null;
  filings: Filing[];
}
export interface Line {
  years: (number | null)[];
  quarters: (number | null)[];
}
/** Formulaire, dépôt en ms, période décrite, rubriques, numéro, document, intitulé. */
export type Filing = [
  form: string,
  ms: number,
  period: number | null,
  items: string,
  accession: string,
  doc: string,
  about: string,
];
/** Textes de la Fed. */
export type Speech = "speech" | "testimony" | "release";
/** Qui publie une annonce. */
export type Announcer = "fed" | "ecb" | "boe" | "boc" | "okx" | "deribit";
/** Positions vendeuses de la FINRA : voir `crates/connectors/src/official/street.rs`. */
export interface Shorts {
  days: number[];
  session: number | null;
  rows: Shorted[];
}
export interface Shorted {
  symbol: string;
  name: string;
  market: string;
  /** Une par date, en actions. */
  positions: (number | null)[];
  /** Rangs des relevés qui suivent une division d'actions. */
  splits?: number[];
  volume: number;
  dayShare: number | null;
  monthShare: number | null;
}
/** Projections des membres du comité de la Fed : voir `official/outlook.rs`. */
export interface Round {
  day: number;
  /** « 2026 », « 2027 »… puis « longer ». */
  horizons: string[];
  lines: Projected[];
  /** Taux jugé approprié, et nombre de membres par horizon. */
  dots: [number, number[]][];
}
export interface Projected {
  key: "growth" | "jobless" | "inflation" | "core" | "rate";
  median: (number | null)[];
  central: ([number, number] | null)[];
  range: ([number, number] | null)[];
}
/** Prix de l'électricité d'une zone, en euros par mégawattheure. */
export interface Zone {
  days: number[];
  means: number[];
  lows: number[];
  highs: number[];
  /** Trois derniers jours connus, heure par heure. */
  hours: number[];
  prices: number[];
}
/** Production d'un pays, heure par heure, en gigawatts. */
export interface Generation {
  hours: number[];
  sources: [string, (number | null)[]][];
  load: (number | null)[];
}
/** Bilan mondial d'une récolte par campagne, en millions de tonnes. */
export interface Crop {
  key: string;
  years: number[];
  made: number[];
  used: number[];
  stocks: number[];
  exports: number[];
  leaders: Grower[];
}
export interface Grower {
  code: string;
  name: string;
  made: number;
  before: number;
  used: number;
  exports: number;
  stocks: number;
}
export interface Weather {
  degrees: Degrees[];
  places: Forecast[];
}
/** Degrés-jours : valeur, écart à la normale, écart à l'an dernier. */
export interface Degrees {
  isHeating: boolean;
  weight: "people" | "gas" | "oil" | "electric";
  area: string;
  ends: number;
  week: (number | null)[];
  season: (number | null)[];
}
export interface Forecast {
  place: string;
  days: number[];
  warmth: (number | null)[];
  rain: (number | null)[];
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
  | "coins"
  | "predicted"
  | "spots"
  | "premium"
  | "fear"
  | "mempool"
  | "mining"
  | "chains"
  | "protocols"
  | "exchanges"
  | "stables"
  | "placements"
  | "volatility"
  | "shorts"
  | "sovereigns"
  | "prospects"
  | "rounds"
  | "projections"
  | "headlines"
  | "oil"
  | "gas"
  | "crops"
  | "weather"
  | "companies"
  | "releases";
/** Demandes sur une cryptomonnaie. */
type OfCoin = "interest" | "ratio" | "fundings" | "flows" | "basis" | "depths";
/** Bourses de contrats à terme. */
export const PLACES = ["okx", "hyperliquid", "kraken", "deribit"] as const;
export type Place = (typeof PLACES)[number];
/** Réseaux suivis par Coin Metrics jusque dans les plateformes. */
export const NETWORKS = ["btc", "eth"] as const;
export type Network = (typeof NETWORKS)[number];
export type Query =
  | { kind: Whole }
  | { kind: "curve"; year: number; real: boolean }
  | { kind: "world"; indicator: string }
  | { kind: "closes"; symbol: string }
  | { kind: "tracks"; venue: Venue }
  | { kind: "contracts"; venue: "okx" | "hyperliquid" }
  | { kind: "derivatives"; venue: Place }
  | { kind: OfCoin; coin: string }
  | { kind: "network"; chain: Network }
  | { kind: "electricity"; zone: string }
  | { kind: "generation"; country: string }
  | { kind: "company"; cik: number }
  | { kind: "questions"; topic: Topic };
type Kind = Query["kind"];

/** Organisme, et retard habituel de ce qu'il publie. */
const ORIGINS: Record<Kind, readonly [Text, "live" | "endOfDay" | "delayed"]> = {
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
  tracks: ["Clôtures|Closes", "endOfDay"],
  interest: ["OKX, statistiques|OKX, statistics", "delayed"],
  ratio: ["OKX, statistiques|OKX, statistics", "delayed"],
  fundings: ["OKX, Hyperliquid, Deribit, Kraken", "delayed"],
  flows: ["Binance, OKX", "delayed"],
  basis: ["OKX, clôtures|OKX, closes", "delayed"],
  spots: ["Binance, OKX, Coinbase, Kraken", "live"],
  depths: ["Binance, OKX, Coinbase, Kraken", "live"],
  premium: ["Coinbase, Binance", "delayed"],
  contracts: ["Contrats|Contracts", "delayed"],
  derivatives: ["Contrats|Contracts", "live"],
  predicted: [
    "Financement prévu, relayé par Hyperliquid|Predicted funding, relayed by Hyperliquid",
    "delayed",
  ],
  network: ["Coin Metrics", "endOfDay"],
  // Ses conditions demandent de la citer à côté du chiffre.
  fear: ["alternative.me", "endOfDay"],
  mempool: ["mempool.space", "live"],
  mining: ["mempool.space, mineurs|mempool.space, miners", "delayed"],
  chains: ["DefiLlama, dépôts|DefiLlama, deposits", "delayed"],
  protocols: ["DefiLlama, protocoles|DefiLlama, protocols", "delayed"],
  exchanges: ["DefiLlama, échanges|DefiLlama, volumes", "delayed"],
  stables: ["DefiLlama, stablecoins", "delayed"],
  placements: ["DefiLlama, placements|DefiLlama, yields", "delayed"],
  // La mention est demandée par ses conditions.
  coins: ["Powered by CoinGecko", "delayed"],
  volatility: ["Cboe", "endOfDay"],
  shorts: ["FINRA, fichiers ajoutés|FINRA, files added", "delayed"],
  sovereigns: ["Banques centrales et ministères|Central banks and ministries", "endOfDay"],
  prospects: ["Banque mondiale, prévisions|World Bank, forecasts", "delayed"],
  rounds: ["Fed, projections", "delayed"],
  projections: ["BCE, projections|ECB, projections", "delayed"],
  headlines: ["Annonces officielles|Official announcements", "delayed"],
  oil: ["EIA, pétrole|EIA, petroleum", "delayed"],
  gas: ["EIA, gaz|EIA, natural gas", "delayed"],
  electricity: ["Energy-Charts.info, prix|Energy-Charts.info, prices", "endOfDay"],
  generation: ["Energy-Charts.info, production|Energy-Charts.info, generation", "delayed"],
  crops: ["USDA, PSD", "delayed"],
  weather: ["NOAA, Open-Meteo", "delayed"],
  company: ["SEC, EDGAR", "delayed"],
  companies: ["SEC, EDGAR", "delayed"],
  releases: ["SEC, EDGAR", "delayed"],
};

export const PLACE_NAMES: Record<Place, string> = {
  okx: "OKX",
  hyperliquid: "Hyperliquid",
  kraken: "Kraken Futures",
  deribit: "Deribit",
};
export function originOf(query: Query): readonly [Text, "live" | "endOfDay" | "delayed"] {
  const [text, quality] = ORIGINS[query.kind];
  switch (query.kind) {
    case "tracks":
      return [`${VENUE_NAMES[query.venue]}, clôtures|${VENUE_NAMES[query.venue]}, closes`, quality];
    case "contracts":
      return [`${VENUE_NAMES[query.venue]}, règles|${VENUE_NAMES[query.venue]}, rules`, quality];
    case "derivatives":
      return [PLACE_NAMES[query.venue], quality];
    default:
      return [text, quality];
  }
}

export interface Source extends Omit<Page, "data"> {
  query: Query;
  series: ReadonlyMap<string, Series>;
  contents: Partial<Contents>;
  /** Dernier jour connu, toutes séries confondues. */
  last: number | null;
}

export const PENDING_MS = 2000;
export const RETRY_MS = 30_000;
const EVERY_MS = 300_000;
const PERIODS: Partial<Record<Kind, number>> = {
  questions: 60_000,
  derivatives: 30_000,
  spots: 10_000,
  depths: 30_000,
  flows: 120_000,
  mempool: 60_000,
};

/** Jour d'une publication que ses chiffres ne disent pas : une prévision date de sa parution. */
function made(kind: Kind, data: Partial<Contents>): number | undefined {
  if (data.rounds) return data.rounds.at(-1)?.day;
  if (data.shorts) return data.shorts.days.at(-1);
  if (data.companies) return Math.max(...data.companies.lately.map((l) => l?.[0] ?? 0));
  if (data.releases)
    return Math.floor(Math.max(...data.releases.map((r) => r[1].at(-1)?.[1] ?? 0)) / DAY_MS);
  if (data.company) return data.company.quarters.at(-1) ?? data.company.years.at(-1);
  if (kind === "prospects") return data.series?.find((s) => s.key === "updated")?.days[0];
  if (kind !== "projections") return undefined;
  const codes = (data.series ?? []).flatMap((s) =>
    s.key.startsWith("P|") ? [s.key.slice(2, 5)] : [],
  );
  return codes.length ? Math.max(...codes.map(exerciseDay)) : undefined;
}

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

  /** Redemande tout de suite, si un panneau l'affiche. */
  refresh(): void {
    if (this.readers.size) void this.ask();
  }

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
        else if (!page.error) wait = PERIODS[this.value.query.kind] ?? EVERY_MS;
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
    const day = made(this.value.query.kind, data);
    this.value.last = day ?? (Number.isFinite(last) ? last : null);
  }
}

const feeds = new Map<string, Feed>();
function feed(query: Query): Feed {
  const key = JSON.stringify(query);
  let f = feeds.get(key);
  if (!f) feeds.set(key, (f = new Feed(query)));
  return f;
}
export const refresh = (query: Query): void => feed(query).refresh();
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
