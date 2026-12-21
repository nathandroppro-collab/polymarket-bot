import type { DockviewApi, SerializedDockview } from "dockview-react";
import { backend, type Workspace } from "./backend";
import { errorText } from "./i18n";
import { MODULES, type ModuleCode } from "./modules";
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
}

function activeWorkspace(): Workspace {
  const { workspaces, activeId } = app.get();
  return workspaces.find((w) => w.id === activeId) ?? workspaces[0]!;
}

function show(w: Workspace): void {
  if (!dock) return;
  shownId = null;
  clearTimeout(timer);
  if (w.layout) {
    try {
      const unknown = Object.values(w.layout.panels).find(
        (p) => !MODULES.some((m) => m.code === p.contentComponent),
      );
      if (unknown) throw new Error(`module inconnu : ${unknown.contentComponent ?? unknown.id}`);
      dock.fromJSON(w.layout);
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      const t = dictionary();
      backend.keepRejectedLayout(w.id, w.layout, reason).then(
        () => notify("layout", t.layoutRejected(w.name)),
        (err: unknown) => notify("layout", t.saveFailedDetail(errorText(t, err))),
      );
      showDefault();
    }
  } else {
    showDefault();
  }
  retitlePanels();
  shownId = w.id;
  lastSaved = w.layout ? JSON.stringify(dock.toJSON()) : "";
  if (!w.layout) scheduleSave();
}

function showDefault(): void {
  dock!.clear();
  const t = dictionary();
  const add = (code: ModuleCode, position?: object): void => {
    dock!.addPanel({ id: code, component: code, title: t.title[code], ...position });
  };
  add("SOURCES");
  add("AIDE", {
    position: { referencePanel: "SOURCES", direction: "right" },
    initialWidth: Math.round(dock!.width * 0.36),
  });
  add("DIAG", { position: { referencePanel: "SOURCES", direction: "below" } });
  dock!.getPanel("SOURCES")?.api.setActive();
}

export function retitlePanels(): void {
  const t = dictionary();
  for (const p of dock?.panels ?? []) p.api.setTitle(t.title[p.id as ModuleCode]);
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

export function openPanel(code: ModuleCode): void {
  if (!dock) return;
  const existing = dock.getPanel(code);
  if (existing) {
    if (dock.hasMaximizedGroup() && !existing.api.isMaximized()) dock.exitMaximizedGroup();
    existing.api.setActive();
  } else {
    dock.addPanel({ id: code, component: code, title: dictionary().title[code] });
  }
  focusActivePanel();
}

/** Sans effet si la barre est ouverte : elle garde la saisie en cours. */
export function focusActivePanel(): void {
  if (app.get().commandText !== null) return;
  const id = dock?.activePanel?.id;
  if (id) document.querySelector<HTMLElement>(`[data-panel="${id}"]`)?.focus();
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

export async function createWorkspace(name: string, copyOf?: number): Promise<void> {
  await flush();
  const source = app.get().workspaces.find((w) => w.id === copyOf);
  const created = await backend.createWorkspace(name, source?.layout ?? null);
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
