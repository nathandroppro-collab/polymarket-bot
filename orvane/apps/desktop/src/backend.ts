import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { SerializedDockview } from "dockview-react";
import type { ViewRequest } from "./market/frame";
import type { MarketStatus } from "./market/status";
import type { Page, Query as StatisticsQuery } from "./macro/source";
import type { Answers, Query } from "./options/source";
import type { Alert, RawWatched, Tested } from "./alerts/model";
import type { RawLiquidated } from "./derivs/liquidations";
import type { Control, Minute, Playing, Session } from "./replay/model";
import type { Action, Costs, RawAccount } from "./trading/model";
import type { RawBoard } from "./pairs/quote";
import type { Venue } from "./pairs/venue";

/** Page jamais ouverte : le modèle qui la remplira. */
export interface Unopened {
  template: string;
}
export interface Workspace {
  id: number;
  name: string;
  layout: SerializedDockview | Unopened | null;
  updatedAtMs: number;
}
export interface Loaded {
  settings: unknown;
  workspaces: Workspace[];
  activeId: number;
  quarantined: string | null;
}
export interface Diagnostics {
  version: string;
  /** `null` dans un navigateur. */
  processId: number | null;
  system: string;
  webview: string;
  databasePath: string;
  databaseBytes: number;
}
export interface ChannelResult {
  bytes: number;
  seconds: number;
}
/** `null` : la mesure n'existe pas hors de l'application de bureau. */
export interface Backend {
  desktop: boolean;
  /** Données fabriquées pour les tests de l'interface, jamais dans l'application. */
  testData: boolean;
  /** Un moteur lit les sources. */
  engine: boolean;
  load(): Promise<Loaded>;
  saveSettings(settings: unknown): Promise<void>;
  /** Document de l'utilisateur ; `null` s'il n'existe pas encore. */
  loadDocument(key: string): Promise<unknown>;
  saveDocument(key: string, value: unknown): Promise<void>;
  saveLayout(id: number, layout: SerializedDockview): Promise<number>;
  keepRejectedLayout(id: number, layout: unknown, reason: string): Promise<void>;
  createWorkspace(name: string, layout: Workspace["layout"]): Promise<Workspace>;
  renameWorkspace(id: number, name: string): Promise<void>;
  deleteWorkspace(id: number): Promise<void>;
  setActive(id: number): Promise<void>;
  diagnostics(): Promise<Diagnostics>;
  uptimeMs(): Promise<number>;
  /** `null` : aucun moteur. */
  marketFrame(views: ViewRequest[]): Promise<Float64Array | null>;
  marketStatus(): Promise<MarketStatus | null>;
  /** Options de Deribit, du moment ou de l'instant rejoué ; `null` : aucun moteur. */
  options(query: Query, replayed: boolean): Promise<Answers[keyof Answers] | null>;
  /** Statistiques officielles ; `known` : heure de la réponse déjà affichée. */
  statistics(query: StatisticsQuery, known: number): Promise<Page | null>;
  /** Fichier que l'utilisateur a téléchargé lui-même ; renvoie le jour qu'il décrit. */
  giveFile(text: string): Promise<number>;
  /** Cours d'une plateforme, changés depuis `after` ; 0 : tous. */
  quotes(venue: Venue, after: number): Promise<RawBoard | null>;
  /** Liquidations notées après `after` ; 0 : toutes celles des derniers jours. */
  liquidations(after: number): Promise<RawLiquidated | null>;
  /**
   * Alertes, et déclenchements après `after`. `wait` : répond au prochain déclenchement, ou au
   * bout de 25 secondes.
   */
  alerts(after: number, wait: boolean): Promise<RawWatched | null>;
  /** Rend le numéro de l'alerte. */
  saveAlert(alert: Alert): Promise<number>;
  deleteAlert(id: number): Promise<void>;
  /** Ce que l'alerte aurait fait sur les barres passées. */
  testAlert(alert: Alert): Promise<Tested>;
  /** Compte simulé, en direct ou celui du replay, avec les seules lignes plus récentes que `after`. */
  account(after: number, replayed: boolean): Promise<RawAccount | null>;
  /** Coût d'un ordre immédiat sur chaque marché, pour chaque montant en dollars. */
  costs(symbols: readonly string[], amounts: readonly number[]): Promise<Costs[] | null>;
  /** Demande au compte simulé ; rend les numéros des ordres créés. */
  trade(action: Action, replayed: boolean): Promise<number[]>;
  /** Où en est le replay, après une demande s'il y en a une. */
  replay(control: Control | null): Promise<Playing | null>;
  replaySessions(): Promise<Session[]>;
  /**
   * Minutes de la période rejouée. `all` : aussi celles d'après l'instant rejoué, que le moteur
   * refuse pendant un exercice à l'aveugle.
   */
  replayMinutes(symbol: string, all: boolean): Promise<Minute[]>;
  channelBenchmark(blocks: number, blockBytes: number): Promise<ChannelResult | null>;
  toggleFullscreen(): Promise<void>;
  beforeClose(flush: () => Promise<void>): Promise<void>;
}

const desktop: Backend = {
  desktop: true,
  testData: false,
  engine: true,
  load: () => invoke("load_state"),
  saveSettings: (settings) => invoke("save_settings", { settings }),
  loadDocument: (key) => invoke("load_document", { key }),
  saveDocument: (key, value) => invoke("save_document", { key, value }),
  saveLayout: (id, layout) => invoke("save_layout", { id, layout }),
  keepRejectedLayout: (id, layout, reason) =>
    invoke("keep_rejected_layout", { id, layout, reason }),
  createWorkspace: (name, layout) => invoke("create_workspace", { name, layout }),
  renameWorkspace: (id, name) => invoke("rename_workspace", { id, name }),
  deleteWorkspace: (id) => invoke("delete_workspace", { id }),
  setActive: (id) => invoke("set_active_workspace", { id }),
  diagnostics: () => invoke("diagnostics"),
  uptimeMs: () => invoke("uptime_ms"),
  marketFrame: async (views) =>
    new Float64Array(await invoke<ArrayBuffer>("market_frame", { views })),
  marketStatus: () => invoke("market_status"),
  options: (query, replayed) => invoke("options", { query, replayed }),
  statistics: (query, known) => invoke("statistics", { query, known }),
  giveFile: (text) => invoke("give_file", { text }),
  quotes: (venue, after) => invoke("quotes", { venue, after }),
  liquidations: (after) => invoke("liquidations", { after }),
  alerts: (after, wait) => invoke("alerts", { after, wait }),
  saveAlert: (alert) => invoke("save_alert", { alert }),
  deleteAlert: (id) => invoke("delete_alert", { id }),
  testAlert: (alert) => invoke("test_alert", { alert }),
  account: (after, replayed) => invoke("account", { after, replayed }),
  costs: (symbols, amounts) => invoke("costs", { symbols, amounts }),
  trade: (action, replayed) => invoke("trade", { action, replayed }),
  replay: (control) => invoke("replay", { control }),
  replaySessions: () => invoke("replay_sessions"),
  replayMinutes: (symbol, all) => invoke("replay_minutes", { symbol, all }),
  async channelBenchmark(blocks, blockBytes) {
    const channel = new Channel<ArrayBuffer>();
    let received = 0;
    let bytes = 0;
    const start = performance.now();
    const done = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("CHANNEL_TIMEOUT")), 20_000);
      channel.onmessage = (block) => {
        // Lire le numéro de bloc prouve l'ordre et l'intégrité du transport.
        if (new DataView(block).getUint32(0, true) !== received) reject(new Error("CHANNEL_ORDER"));
        received += 1;
        bytes += block.byteLength;
        if (received === blocks) {
          clearTimeout(timeout);
          resolve();
        }
      };
    });
    await Promise.all([invoke("channel_benchmark", { channel, blocks, blockBytes }), done]);
    return { bytes, seconds: (performance.now() - start) / 1000 };
  },
  async toggleFullscreen() {
    const w = getCurrentWindow();
    await w.setFullscreen(!(await w.isFullscreen()));
  },
  async beforeClose(flush) {
    await getCurrentWindow().onCloseRequested(flush);
  },
};

/** Même contrat, le moteur étant derrière `orvane-web` : voir `crates/web`. */
function served(): Backend {
  async function send(name: string, body: unknown, last = false): Promise<Response> {
    const r = await fetch(`/api/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      // Un enregistrement demandé à la fermeture de l'onglet doit quand même partir.
      keepalive: last,
    });
    if (!r.ok) throw new Error(await r.text());
    return r;
  }
  let closing = false;
  const call = async <T>(name: string, args: object = {}): Promise<T> =>
    (await send(name, args, closing)).json() as Promise<T>;
  return {
    desktop: false,
    testData: false,
    engine: true,
    load: () => call("load_state"),
    saveSettings: (value) => call("save_settings", { value }),
    loadDocument: (key) => call("load_document", { key }),
    saveDocument: (key, value) => call("save_document", { key, value }),
    saveLayout: (id, layout) => call("save_layout", { id, layout }),
    keepRejectedLayout: (id, layout, reason) =>
      call("keep_rejected_layout", { id, layout, reason }),
    createWorkspace: (name, layout) => call("create_workspace", { name, layout }),
    renameWorkspace: (id, name) => call("rename_workspace", { id, name }),
    deleteWorkspace: (id) => call("delete_workspace", { id }),
    setActive: (id) => call("set_active_workspace", { id }),
    diagnostics: async () => ({
      ...(await call<Omit<Diagnostics, "webview">>("diagnostics")),
      webview: navigator.userAgent,
    }),
    // Le moteur peut tourner depuis des jours : seul compte le temps d'ouverture de la page.
    uptimeMs: () => Promise.resolve(performance.now()),
    marketFrame: async (views) =>
      new Float64Array(await (await send("market_frame", views)).arrayBuffer()),
    marketStatus: () => call("market_status"),
    options: (query, replayed) => call("options", { query, replayed }),
    statistics: (query, known) => call("statistics", { query, known }),
    giveFile: (text) => call("give_file", { text }),
    quotes: (venue, after) => call("quotes", { venue, after }),
    liquidations: (after) => call("liquidations", { after }),
    alerts: (after, wait) => call("alerts", { after, wait }),
    saveAlert: (alert) => call("save_alert", { alert }),
    deleteAlert: (id) => call("delete_alert", { id }),
    testAlert: (alert) => call("test_alert", { alert }),
    account: (after, replayed) => call("account", { after, replayed }),
    costs: (symbols, amounts) => call("costs", { symbols, amounts }),
    trade: (action, replayed) => call("trade", { action, replayed }),
    replay: (control) => call("replay", { control }),
    replaySessions: () => call("replay_sessions"),
    replayMinutes: (symbol, all) => call("replay_minutes", { symbol, all }),
    channelBenchmark: () => Promise.resolve(null),
    toggleFullscreen,
    beforeClose(flush) {
      window.addEventListener("pagehide", () => {
        closing = true;
        void flush().finally(() => (closing = false));
      });
      return Promise.resolve();
    },
  };
}

async function toggleFullscreen(): Promise<void> {
  if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
}

/** Stockage de la page ; en mémoire si le navigateur le refuse. */
function browserStorage(): Pick<Storage, "getItem" | "setItem"> {
  try {
    window.localStorage.getItem("orvane");
    return window.localStorage;
  } catch {
    const kept = new Map<string, string>();
    return {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
    };
  }
}

/** Même contrat dans un navigateur, pour développer l'interface sans compiler le moteur. */
function browserBackend(): Backend {
  const KEY = "orvane.dev";
  const testData =
    import.meta.env.MODE === "demo" || new URLSearchParams(location.search).has("donnees-de-test");
  const localStorage = browserStorage();
  const engine = testData ? import("./market/testData") : Promise.resolve(null);
  const desk = testData ? import("./options/testData") : Promise.resolve(null);
  const statistics = testData ? import("./macro/testData") : Promise.resolve(null);
  const pairs = testData ? import("./pairs/testData") : Promise.resolve(null);
  const derivs = testData ? import("./derivs/testData") : Promise.resolve(null);
  const alerts = testData ? import("./alerts/testData") : Promise.resolve(null);
  const trading = testData ? import("./trading/testData") : Promise.resolve(null);
  const replayed = testData ? import("./replay/testData") : Promise.resolve(null);
  const noEngine = () => new Error("NO_ENGINE");
  type Db = Omit<Loaded, "quarantined"> & { nextId: number };
  const read = (): Db => {
    const text = localStorage.getItem(KEY);
    if (text) return JSON.parse(text) as Db;
    const first = { id: 1, name: "Principal", layout: null, updatedAtMs: Date.now() };
    return { settings: {}, workspaces: [first], activeId: 1, nextId: 2 };
  };
  const change = <T>(edit: (db: Db) => T): Promise<T> => {
    try {
      const db = read();
      const result = edit(db);
      localStorage.setItem(KEY, JSON.stringify(db));
      return Promise.resolve(result);
    } catch (e) {
      return Promise.reject(e instanceof Error ? e : new Error(String(e)));
    }
  };
  const find = (db: Db, id: number): Workspace => {
    const w = db.workspaces.find((x) => x.id === id);
    if (!w) throw new Error("WORKSPACE_NOT_FOUND");
    return w;
  };
  const checkName = (db: Db, raw: string, except?: number): string => {
    const name = raw.trim().split(/\s+/).join(" ");
    if (!name) throw new Error("NAME_EMPTY");
    if (Array.from(name).length > 40) throw new Error("NAME_TOO_LONG");
    if (db.workspaces.some((w) => w.id !== except && w.name.toLowerCase() === name.toLowerCase()))
      throw new Error("NAME_TAKEN");
    return name;
  };
  return {
    desktop: false,
    testData,
    engine: testData,
    load: () => Promise.resolve({ ...read(), quarantined: null }),
    saveSettings: (settings) => change((db) => void (db.settings = settings)),
    loadDocument: (key) =>
      Promise.resolve(JSON.parse(localStorage.getItem(`${KEY}.doc.${key}`) ?? "null") as unknown),
    saveDocument(key, value) {
      localStorage.setItem(`${KEY}.doc.${key}`, JSON.stringify(value));
      return Promise.resolve();
    },
    saveLayout: (id, layout) =>
      change((db) => {
        const w = find(db, id);
        w.layout = layout;
        return (w.updatedAtMs = Date.now());
      }),
    keepRejectedLayout(id, layout, reason) {
      localStorage.setItem(`${KEY}.rejected.${id}`, JSON.stringify({ layout, reason }));
      return Promise.resolve();
    },
    createWorkspace: (raw, layout) =>
      change((db) => {
        const w = { id: db.nextId++, name: checkName(db, raw), layout, updatedAtMs: Date.now() };
        db.workspaces.push(w);
        return w;
      }),
    renameWorkspace: (id, raw) => change((db) => void (find(db, id).name = checkName(db, raw, id))),
    deleteWorkspace: (id) =>
      change((db) => {
        if (db.workspaces.length <= 1) throw new Error("LAST_WORKSPACE");
        find(db, id);
        db.workspaces = db.workspaces.filter((w) => w.id !== id);
      }),
    setActive: (id) => change((db) => void (db.activeId = find(db, id).id)),
    diagnostics: () =>
      Promise.resolve({
        version: "dev",
        processId: null,
        system: navigator.platform,
        webview: navigator.userAgent,
        databasePath: `localStorage/${KEY}`,
        databaseBytes: new Blob([localStorage.getItem(KEY) ?? ""]).size,
      }),
    uptimeMs: () => Promise.resolve(performance.now()),
    marketFrame: async (views) => (await engine)?.frame(views) ?? null,
    marketStatus: async () => (await engine)?.status() ?? null,
    options: async (query, replayed) => (await desk)?.options(query, replayed) ?? null,
    statistics: async (query, known) => (await statistics)?.statistics(query, known) ?? null,
    giveFile: () => Promise.reject(new Error("no engine")),
    quotes: async (venue, after) => (await pairs)?.quotes(venue, after) ?? null,
    liquidations: async (after) => (await derivs)?.liquidations(after) ?? null,
    alerts: async (after, wait) => (await alerts)?.ask(after, wait) ?? null,
    async saveAlert(alert) {
      const desk = await alerts;
      if (!desk) throw noEngine();
      return desk.save(alert);
    },
    deleteAlert: async (id) => (await alerts)?.remove(id),
    async testAlert(alert) {
      const desk = await alerts;
      if (!desk) throw noEngine();
      return desk.test(alert);
    },
    account: async (after, replayed) => (await trading)?.of(replayed).account(after) ?? null,
    costs: async (symbols, amounts) => (await trading)?.costs(symbols, amounts) ?? null,
    async trade(action, replayed) {
      const desk = await trading;
      if (!desk) throw noEngine();
      return desk.of(replayed).trade(action);
    },
    replay: async (control) => (await replayed)?.replay(control) ?? null,
    replaySessions: async () => (await replayed)?.sessions() ?? [],
    replayMinutes: async (symbol, all) => (await replayed)?.minutes(symbol, all) ?? [],
    channelBenchmark: () => Promise.resolve(null),
    toggleFullscreen,
    beforeClose(flush) {
      window.addEventListener("pagehide", () => void flush());
      return Promise.resolve();
    },
  };
}

export const backend: Backend = isTauri()
  ? desktop
  : document.querySelector('meta[name="orvane-web"]')
    ? served()
    : browserBackend();
