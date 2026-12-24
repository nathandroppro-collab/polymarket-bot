import type { DockviewApi, IDockviewPanel, SerializedDockview } from "dockview-react";
import { backend, type Loaded, type Workspace } from "./backend";
import { errorText } from "./i18n";
import { MODULES, type ModuleCode } from "./modules";
import { parseParams, type MarketParams } from "./market/instruments";
import { shortOf } from "./pairs/registry";
import { isReplay } from "./pairs/venue";
import { app, dictionary, dismiss, notify } from "./state";

const SAVE_DELAY_MS = 200;

let dock: DockviewApi | null = null;
/** Espace dont la disposition est affichée ; `null` pendant un chargement. */
let shownId: number | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let lastSaved = "";
let queue: Promise<void> = Promise.resolve();

export type Direction = "left" | "right" | "up" | "down";
const POSITION = { left: "left", right: "right", up: "top", down: "bottom" } as const;

export function attachDock(api: DockviewApi): void {
  dock = api;
  show(activeWorkspace());
  api.onDidLayoutChange(scheduleSave);
  api.onDidActivePanelChange(scheduleSave);
  api.onDidLayoutChange(tellShown);
  api.onDidActivePanelChange(tellShown);
  tellShown();
}
function tellShown(): void {
  const codes = [...new Set(dock?.panels.map(codeOf))].sort();
  const active = dock?.activePanel ? codeOf(dock.activePanel) : null;
  const { shown } = app.get();
  if (shown.active !== active || shown.codes.join() !== codes.join())
    app.set({ shown: { codes, active } });
}

function activeWorkspace(): Workspace {
  const { workspaces, activeId } = app.get();
  return workspaces.find((w) => w.id === activeId) ?? workspaces[0]!;
}

function show(w: Workspace): void {
  if (!dock) return;
  shownId = null;
  clearTimeout(timer);
  const layout = w.layout && !("template" in w.layout) ? w.layout : null;
  if (layout) {
    try {
      const unknown = Object.values(layout.panels).find(
        (p) => !MODULES.some((m) => m.code === p.contentComponent),
      );
      if (unknown) throw new Error(`module inconnu : ${unknown.contentComponent ?? unknown.id}`);
      dock.fromJSON(layout);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      const t = dictionary();
      backend.keepRejectedLayout(w.id, layout, reason).then(
        () => notify("layout", t.layoutRejected(w.name)),
        (err: unknown) => notify("layout", t.saveFailedDetail(errorText(t, err))),
      );
      showDefault();
    }
  } else {
    const wanted = w.layout && "template" in w.layout ? w.layout.template : "";
    showDefault(wanted in TEMPLATES ? (wanted as Template) : undefined);
  }
  retitlePanels();
  shownId = w.id;
  lastSaved = layout ? JSON.stringify(dock.toJSON()) : "";
  if (!layout) scheduleSave();
}

type Side = "right" | "below";
interface Placed {
  code: ModuleCode;
  /** Voisin et côté ; sans côté, un onglet du même groupe. */
  by?: [ModuleCode, Side?];
  params?: Partial<MarketParams>;
}
/** Dispositions de départ. L'ordre compte : un panneau se place à côté d'un précédent. */
export const TEMPLATES = {
  markets: [
    { code: "LISTE" },
    { code: "ACTIFS", by: ["LISTE"] },
    { code: "MONDE", by: ["LISTE"] },
    { code: "SCAN", by: ["LISTE"] },
    { code: "GRAPH", by: ["LISTE", "right"], params: { link: 1 } },
    { code: "COMPARE", by: ["GRAPH"] },
    { code: "INFO", by: ["GRAPH"] },
    { code: "CARTE", by: ["LISTE", "below"] },
    { code: "AMPLEUR", by: ["CARTE"] },
    { code: "ROTATION", by: ["CARTE"] },
    { code: "DOM", by: ["GRAPH", "below"], params: { link: 1 } },
    { code: "CORR", by: ["DOM"] },
  ],
  crypto: [
    { code: "GRAPH", params: { link: 1 } },
    { code: "GLOBE", by: ["GRAPH"] },
    { code: "DOM", by: ["GRAPH", "right"], params: { link: 1 } },
    { code: "TAPE", by: ["DOM", "right"], params: { link: 1 } },
    { code: "HEAT", by: ["GRAPH", "below"], params: { link: 1 } },
    { code: "CVD", by: ["HEAT"], params: { link: 1 } },
    { code: "SOURCES", by: ["TAPE", "below"] },
    { code: "AIDE", by: ["SOURCES"] },
    { code: "DIAG", by: ["SOURCES"] },
  ],
  flow: [
    { code: "FLOW", params: { link: 1 } },
    { code: "HEAT", by: ["FLOW", "right"], params: { link: 1 } },
    { code: "DOM", by: ["HEAT", "right"], params: { link: 1 } },
    { code: "CVD", by: ["FLOW", "below"], params: { link: 1 } },
    { code: "PROFIL", by: ["HEAT", "below"], params: { link: 1 } },
    { code: "SIGFLUX", by: ["CVD"], params: { link: 1 } },
    { code: "TAPE", by: ["DOM", "below"], params: { link: 1, grouped: true } },
  ],
  macro: [
    { code: "GLOBE" },
    { code: "BANQUES", by: ["GLOBE", "right"] },
    { code: "TAUX", by: ["BANQUES"] },
    { code: "PROBAS", by: ["BANQUES"] },
    { code: "LIQUIDITE", by: ["BANQUES"] },
    { code: "CAL", by: ["GLOBE", "below"] },
    { code: "DISCOURS", by: ["CAL"] },
    { code: "PREVISIONS", by: ["CAL"] },
    { code: "MACRO", by: ["BANQUES", "below"] },
    { code: "INFLATION", by: ["MACRO"] },
    { code: "EMPLOI", by: ["MACRO"] },
    { code: "RECESSION", by: ["MACRO"] },
  ],
  fx: [
    { code: "FX" },
    { code: "CROISES", by: ["FX"] },
    { code: "FORCEFX", by: ["FX", "right"] },
    { code: "SAISON", by: ["FORCEFX"] },
    { code: "COT", by: ["FX", "below"] },
    { code: "PORTAGE", by: ["FORCEFX", "below"] },
    { code: "PARITES", by: ["PORTAGE"] },
  ],
  perps: [
    { code: "CRYPTO" },
    { code: "SENTIMENT", by: ["CRYPTO"] },
    { code: "ONCHAIN", by: ["CRYPTO"] },
    { code: "STABLES", by: ["CRYPTO"] },
    { code: "DEFI", by: ["CRYPTO"] },
    { code: "GRAPH", by: ["CRYPTO", "right"], params: { symbol: "BTC-USDT-SWAP", link: 1 } },
    { code: "HEAT", by: ["GRAPH"], params: { symbol: "BTC-USDT-SWAP", link: 1 } },
    { code: "LIQUID", by: ["GRAPH", "below"] },
    { code: "BASE", by: ["LIQUID"] },
    { code: "ARBITRAGE", by: ["LIQUID"] },
    { code: "AGREGE", by: ["LIQUID"] },
  ],
  goods: [
    { code: "METAUX" },
    { code: "ENERGIE", by: ["METAUX"] },
    { code: "MATIERES", by: ["METAUX"] },
    { code: "INDICES", by: ["METAUX"] },
    { code: "GRAPH", by: ["METAUX", "right"], params: { symbol: "XAU-USDT-SWAP", link: 1 } },
    { code: "FLOW", by: ["GRAPH", "below"], params: { symbol: "XAU-USDT-SWAP", link: 1 } },
    { code: "HEAT", by: ["FLOW"], params: { symbol: "XAU-USDT-SWAP", link: 1 } },
  ],
  options: [
    { code: "OPTIONS" },
    { code: "GEX", by: ["OPTIONS", "right"] },
    { code: "OPTION", by: ["OPTIONS", "below"] },
    { code: "STRAT", by: ["OPTION"] },
    { code: "VOL", by: ["GEX", "below"] },
    { code: "SKEW", by: ["VOL"] },
    { code: "FLUX", by: ["VOL"] },
  ],
  company: [
    { code: "FUND" },
    { code: "RATIOS", by: ["FUND"] },
    { code: "PAIRS", by: ["FUND"] },
    { code: "SECTORIEL", by: ["FUND"] },
    { code: "ACTSCAN", by: ["FUND"] },
    { code: "RESULTATS", by: ["FUND", "right"] },
    { code: "CALRES", by: ["RESULTATS"] },
    { code: "DIVIDENDES", by: ["RESULTATS"] },
    { code: "RACHATS", by: ["RESULTATS"] },
    { code: "DETTE", by: ["FUND", "below"] },
    { code: "DEFAUT", by: ["DETTE"] },
    { code: "EVENTS", by: ["RESULTATS", "below"] },
    { code: "DOCS", by: ["EVENTS"] },
  ],
  desk: [
    { code: "TICKET", params: { link: 1 } },
    { code: "EXECUTION", by: ["TICKET"] },
    { code: "ALGOS", by: ["TICKET"] },
    { code: "JOURNAL", by: ["TICKET"] },
    { code: "GRAPH", by: ["TICKET", "right"], params: { link: 1 } },
    { code: "DOM", by: ["GRAPH", "right"], params: { link: 1 } },
    { code: "HEAT", by: ["GRAPH", "below"], params: { link: 1 } },
    { code: "ALERTES", by: ["HEAT"] },
    { code: "RISQUE", by: ["HEAT"] },
    { code: "PORTEF", by: ["HEAT"] },
    { code: "NOTES", by: ["HEAT"] },
  ],
  replay: [
    { code: "REPLAY", params: { link: 1 } },
    { code: "TICKET", by: ["REPLAY", "right"], params: { link: 1 } },
    { code: "JOURNAL", by: ["TICKET"] },
    { code: "HEAT", by: ["REPLAY", "below"], params: { link: 1 } },
    { code: "GRAPH", by: ["HEAT"], params: { link: 1 } },
    { code: "CVD", by: ["HEAT"], params: { link: 1 } },
    { code: "FLOW", by: ["HEAT", "right"], params: { link: 1 } },
    { code: "DOM", by: ["TICKET", "below"], params: { link: 1 } },
    { code: "TAPE", by: ["DOM"], params: { link: 1 } },
  ],
} satisfies Record<string, Placed[]>;
export type Template = keyof typeof TEMPLATES;

/** Pages offertes à côté de la première. */
const OFFERED: readonly Template[] = [
  "markets",
  "flow",
  "options",
  "macro",
  "fx",
  "perps",
  "goods",
  "company",
  "desk",
  "replay",
];
/** Celles des premières versions, qui notaient seulement que l'offre était faite. */
const FIRST: readonly Template[] = ["flow", "options", "macro", "fx"];
const OFFER = "pages";
/** Ajoute chacune une seule fois : supprimée, une page ne revient pas. */
export async function offerPages({ workspaces }: Loaded): Promise<void> {
  try {
    const saved = await backend.loadDocument(OFFER);
    const done: readonly unknown[] = Array.isArray(saved) ? saved : saved ? FIRST : [];
    const wanted = OFFERED.filter((t) => !done.includes(t));
    if (!wanted.length) return;
    const names = dictionary().menu.templates;
    const taken = new Set(workspaces.map((w) => w.name.toLowerCase()));
    for (const template of wanted) {
      if (taken.has(names[template].toLowerCase())) continue;
      const page = await backend.createWorkspace(names[template], { template });
      app.set((s) => ({ workspaces: [...s.workspaces, page] }));
    }
    await backend.saveDocument(OFFER, [...new Set([...done, ...wanted])]);
  } catch {
    // Base en lecture seule, ou autre fenêtre plus rapide : la liste enregistrée fait foi.
    app.set({ workspaces: (await backend.load()).workspaces });
  }
}

function showDefault(template: Template = "crypto"): void {
  dock!.clear();
  const t = dictionary();
  const { width, height } = dock!;
  const placed: readonly Placed[] = TEMPLATES[template];
  for (const { code, by, params } of placed)
    dock!.addPanel({
      id: code,
      component: code,
      title: t.title[code],
      ...(params && { params: { ...parseParams(params) } }),
      ...(by && {
        position: { referencePanel: by[0], ...(by[1] && { direction: by[1] }) },
        inactive: !by[1],
      }),
    });
  if (template === "crypto") {
    // De gauche à droite : chaque réglage prend ou rend sa place à la colonne suivante.
    dock!.getPanel("GRAPH")?.api.setSize({ width: Math.round(width * 0.49) });
    dock!.getPanel("DOM")?.api.setSize({ width: Math.round(width * 0.27) });
    dock!.getPanel("HEAT")?.api.setSize({ height: Math.round(height * 0.45) });
    dock!.getPanel("SOURCES")?.api.setSize({ height: Math.round(height * 0.32) });
  }
  if (template === "replay") {
    dock!.getPanel("TICKET")?.api.setSize({ width: Math.max(400, Math.round(width * 0.3)) });
    dock!.getPanel("DOM")?.api.setSize({ width: Math.max(400, Math.round(width * 0.3)) });
    dock!.getPanel("REPLAY")?.api.setSize({ height: Math.round(height * 0.52) });
  }
  dock!.getPanel(placed[0]!.code)?.api.setActive();
}

export function retitlePanels(): void {
  for (const p of dock?.panels ?? []) p.api.setTitle(titleOf(p));
}

function codeOf(p: IDockviewPanel): ModuleCode {
  return p.view.contentComponent as ModuleCode;
}
function titleOf(p: IDockviewPanel): string {
  const code = codeOf(p);
  const title = dictionary().title[code];
  if (!isMarket(code)) return title;
  const { symbol, interval } = parseParams(p.params);
  if (code === "REPLAY") return title;
  const name = `${isReplay(symbol) ? "REPLAY " : ""}${shortOf(symbol)}`;
  return `${name}${TIMED.includes(code) ? ` ${interval}` : ""} · ${title}`;
}
/** Panneaux dont la période fait partie du titre. */
const TIMED: readonly ModuleCode[] = ["GRAPH", "FLOW", "CVD", "SIGFLUX"];
function isMarket(code: ModuleCode): boolean {
  return MODULES.some((m) => m.code === code && m.market);
}

/** Change les réglages d'un panneau, et le symbole ou la période de son groupe. */
export function updatePanel(id: string, change: Partial<MarketParams>): void {
  const panel = dock?.getPanel(id);
  if (!dock || !panel) return;
  const before = parseParams(panel.params);
  const next = parseParams({ ...before, ...change });
  // Un regroupement en ticks n'a de sens que pour la paire où il a été choisi.
  if (next.symbol !== before.symbol && change.group === undefined) next.group = 0;
  const others = dock.panels.filter(
    (p) => p !== panel && isMarket(codeOf(p)) && parseParams(p.params).link === next.link,
  );
  if (next.link > 0 && change.link && others[0]) {
    // En rejoignant un groupe, le panneau prend ce que le groupe montre.
    const { symbol, interval } = parseParams(others[0].params);
    Object.assign(next, { symbol, interval });
  }
  const targets: [IDockviewPanel, MarketParams][] = [[panel, next]];
  if (next.link > 0) {
    const { symbol, interval } = next;
    for (const p of others) {
      const own = parseParams(p.params);
      const group = own.symbol === symbol ? own.group : 0;
      targets.push([p, { ...own, symbol, interval, group }]);
    }
  }
  for (const [p, params] of targets) p.api.updateParameters({ ...params });
  retitlePanels();
  scheduleSave();
}

/** Montre une paire dans tous les panneaux de marché d'un groupe ; sans effet s'il est vide. */
export function showPair(symbol: string, link: number): void {
  const member = dock?.panels.find(
    (p) => link > 0 && isMarket(codeOf(p)) && parseParams(p.params).link === link,
  );
  if (member) updatePanel(member.id, { symbol });
}

/**
 * Change le marché de tous les panneaux de la page, chacun selon celui qu'il montre ; les options
 * suivent le replay ou le quittent.
 */
export function showOnPage(next: (symbol: string) => string, replay: boolean): void {
  for (const p of dock?.panels ?? []) {
    const module = MODULES.find((m) => m.code === codeOf(p));
    if (module?.options) p.api.updateParameters({ ...p.params, replay });
    if (!module?.market) continue;
    const own = parseParams(p.params);
    const symbol = next(own.symbol);
    if (symbol !== own.symbol) p.api.updateParameters({ ...own, symbol, group: 0 });
  }
  retitlePanels();
  scheduleSave();
}

/** Réglages d'un panneau sans instrument, enregistrés avec la disposition. */
export function saveParams(id: string, params: object): void {
  dock?.getPanel(id)?.api.updateParameters({ ...params });
  scheduleSave();
}

function scheduleSave(): void {
  if (shownId === null) return;
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), SAVE_DELAY_MS);
}

/** Enregistre tout de suite la disposition affichée. Ne rejette jamais. */
export function flush(): Promise<void> {
  clearTimeout(timer);
  if (!dock || shownId === null) return queue;
  const id = shownId;
  const layout: SerializedDockview = dock.toJSON();
  const text = JSON.stringify(layout);
  if (text === lastSaved) return queue;
  lastSaved = text;
  app.set({ save: { kind: "saving" } });
  queue = queue.then(async () => {
    try {
      const at = await backend.saveLayout(id, layout);
      app.set((s) => ({
        save: { kind: "saved", at },
        workspaces: s.workspaces.map((w) => (w.id === id ? { ...w, layout, updatedAtMs: at } : w)),
      }));
      dismiss("save");
    } catch (e) {
      lastSaved = "";
      const t = dictionary();
      app.set({ save: { kind: "failed" } });
      notify("save", t.saveFailedDetail(errorText(t, e)));
    }
  });
  return queue;
}

/**
 * Rejoint le panneau qui montre déjà ce qui est demandé, ou l'ouvre. Pour un écran sans
 * instrument, `wanted` porte ses propres réglages : le pays d'une fiche, par exemple.
 */
export function openPanel(code: ModuleCode, wanted: object = {}): void {
  if (!dock) return;
  const market = isMarket(code);
  const asked: Partial<MarketParams> = market ? wanted : {};
  const existing = dock.panels.find((p) => {
    const params = parseParams(p.params);
    const same = (key: "symbol" | "interval") => !asked[key] || asked[key] === params[key];
    return codeOf(p) === code && same("symbol") && (!TIMED.includes(code) || same("interval"));
  });
  if (existing) {
    if (!market && Object.keys(wanted).length)
      saveParams(existing.id, { ...existing.params, ...wanted });
    if (dock.hasMaximizedGroup() && !existing.api.isMaximized()) dock.exitMaximizedGroup();
    existing.api.setActive();
  } else {
    let id: string = code;
    for (let n = 2; dock.getPanel(id); n++) id = `${code}-${n}`;
    const params = market ? { ...parseParams(wanted) } : { ...wanted };
    dock.addPanel({
      ...{ id, component: code, title: dictionary().title[code] },
      ...(Object.keys(params).length && { params }),
    });
    retitlePanels();
  }
  focusActivePanel();
}

/** Sans effet si la barre est ouverte : elle garde la saisie en cours. */
export function focusActivePanel(): void {
  if (app.get().commandText !== null) return;
  const id = dock?.activePanel?.id;
  if (id) document.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus();
}

export function closePanel(): void {
  dock?.activePanel?.api.close();
  focusActivePanel();
}

export function toggleMaximize(): void {
  const panel = dock?.activePanel;
  if (!panel) return;
  if (panel.api.isMaximized()) panel.api.exitMaximized();
  else panel.api.maximize();
}

export function stepTab(step: 1 | -1): void {
  const group = dock?.activeGroup;
  const active = group?.activePanel;
  if (!group || !active) return;
  const { panels } = group;
  panels[(panels.indexOf(active) + step + panels.length) % panels.length]?.api.setActive();
  focusActivePanel();
}

export function focusTowards(direction: Direction): void {
  const group = dock?.activeGroup;
  if (!dock || !group) return;
  dock.adjacentGroupInDirection(group, direction)?.activePanel?.api.setActive();
  focusActivePanel();
}

/** Rejoint le groupe voisin ; sans voisin, crée une colonne ou une ligne de ce côté. */
export function movePanel(direction: Direction): void {
  const panel = dock?.activePanel;
  if (!dock || !panel) return;
  const target = dock.adjacentGroupInDirection(panel.group, direction);
  if (target) {
    const group = dock.groups.find((g) => g.id === target.id);
    if (group) panel.api.moveTo({ group, position: "center" });
  } else if (panel.group.panels.length > 1) {
    panel.api.moveTo({ group: panel.group, position: POSITION[direction] });
  }
  panel.api.setActive();
  focusActivePanel();
}

export async function activate(id: number): Promise<void> {
  if (id === app.get().activeId) return;
  await flush();
  await backend.setActive(id);
  app.set({ activeId: id });
  show(activeWorkspace());
  focusActivePanel();
}

export function stepWorkspace(step: 1 | -1): Promise<void> {
  const { workspaces, activeId } = app.get();
  const i = workspaces.findIndex((w) => w.id === activeId);
  return activate(workspaces[(i + step + workspaces.length) % workspaces.length]!.id);
}

/** `from` : espace à copier, ou modèle. */
export async function createWorkspace(name: string, from?: number | Template): Promise<void> {
  await flush();
  const source = app.get().workspaces.find((w) => w.id === from);
  const layout = typeof from === "string" ? { template: from } : (source?.layout ?? null);
  const created = await backend.createWorkspace(name, layout);
  app.set((s) => ({ workspaces: [...s.workspaces, created] }));
  await activate(created.id);
}

export async function renameWorkspace(id: number, name: string): Promise<void> {
  await backend.renameWorkspace(id, name);
  const clean = name.trim().split(/\s+/).join(" ");
  app.set((s) => ({
    workspaces: s.workspaces.map((w) => (w.id === id ? { ...w, name: clean } : w)),
  }));
}

export async function deleteWorkspace(id: number): Promise<void> {
  const { workspaces, activeId } = app.get();
  if (workspaces.length <= 1) throw new Error("LAST_WORKSPACE");
  if (id === activeId) await activate(workspaces.find((w) => w.id !== id)!.id);
  await backend.deleteWorkspace(id);
  app.set((s) => ({ workspaces: s.workspaces.filter((w) => w.id !== id) }));
}
