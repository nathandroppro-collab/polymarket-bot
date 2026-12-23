import { applyAppearance } from "@orvane/ui";
import { create } from "zustand";
import { backend, type Loaded, type Workspace } from "./backend";
import { DICTIONARIES, errorText, type Dictionary } from "./i18n";
import type { ModuleCode } from "./modules";
import { DEFAULT_SETTINGS, HISTORY_LIMIT, parseSettings, type Settings } from "./settings";

export type SaveState =
  { kind: "idle" } | { kind: "saving" } | { kind: "saved"; at: number } | { kind: "failed" };

interface AppState {
  settings: Settings;
  workspaces: Workspace[];
  activeId: number;
  save: SaveState;
  /** `open` : écran que l'avis propose d'ouvrir. */
  notices: { id: string; text: string; open?: ModuleCode }[];
  /** `null` : barre fermée ; sinon le texte de départ. */
  commandText: string | null;
  startupMs: number | null;
  /** Fonctions affichées, et celle du panneau actif. */
  shown: { codes: readonly string[]; active: string | null };
}

export const useApp = create<AppState>(() => ({
  settings: DEFAULT_SETTINGS,
  workspaces: [],
  activeId: 0,
  save: { kind: "idle" },
  notices: [],
  commandText: null,
  startupMs: null,
  shown: { codes: [], active: null },
}));

export const app = {
  get: useApp.getState,
  set: useApp.setState,
};

export function dictionary(): Dictionary {
  return DICTIONARIES[app.get().settings.language];
}
export function useT(): Dictionary {
  return DICTIONARIES[useApp((s) => s.settings.language)];
}

/** Un même identifiant remplace l'avis précédent au lieu de s'empiler. */
export function notify(id: string, text: string, open?: ModuleCode): void {
  const notice = { id, text, ...(open && { open }) };
  app.set((s) => ({ notices: [...s.notices.filter((n) => n.id !== id), notice] }));
}
export function dismiss(id: string): void {
  app.set((s) => ({ notices: s.notices.filter((n) => n.id !== id) }));
}

function showAppearance(s: Settings): void {
  applyAppearance(document.documentElement, s);
  document.documentElement.dataset["motion"] = s.motion ? "on" : "off";
  document.documentElement.lang = s.language;
}

export function start(loaded: Loaded): void {
  const settings = parseSettings(loaded.settings);
  app.set({ settings, workspaces: loaded.workspaces, activeId: loaded.activeId });
  showAppearance(settings);
  if (loaded.quarantined) notify("db", dictionary().quarantined(loaded.quarantined));
}

// Les écritures de réglages s'enchaînent pour que la dernière gagne toujours.
let settingsQueue: Promise<void> = Promise.resolve();

export function updateSettings(change: Partial<Settings>): void {
  const settings = { ...app.get().settings, ...change };
  app.set({ settings });
  showAppearance(settings);
  settingsQueue = settingsQueue
    .then(() => backend.saveSettings(settings))
    .then(() => dismiss("settings"))
    .catch((e: unknown) => {
      const t = dictionary();
      notify("settings", t.settingsFailed(errorText(t, e)));
    });
}
export function settingsSaved(): Promise<void> {
  return settingsQueue;
}

export function remember(command: string): void {
  const text = command.trim();
  const { history } = app.get().settings;
  updateSettings({ history: [text, ...history.filter((h) => h !== text)].slice(0, HISTORY_LIMIT) });
}
