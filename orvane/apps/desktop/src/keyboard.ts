import { backend } from "./backend";
import {
  closePanel,
  focusTowards,
  movePanel,
  stepTab,
  stepWorkspace,
  toggleMaximize,
} from "./dock";
import { errorText } from "./i18n";
import { actionFor, comboOf, type ActionId } from "./shortcuts";
import { app, dictionary, notify } from "./state";

const RUN: Record<ActionId, () => void | Promise<void>> = {
  commandBar: () => app.set((s) => ({ commandText: s.commandText === null ? "" : null })),
  closePanel,
  maximizePanel: toggleMaximize,
  fullscreen: () => backend.toggleFullscreen(),
  nextTab: () => stepTab(1),
  previousTab: () => stepTab(-1),
  focusLeft: () => focusTowards("left"),
  focusRight: () => focusTowards("right"),
  focusUp: () => focusTowards("up"),
  focusDown: () => focusTowards("down"),
  moveLeft: () => movePanel("left"),
  moveRight: () => movePanel("right"),
  moveUp: () => movePanel("up"),
  moveDown: () => movePanel("down"),
  nextWorkspace: () => stepWorkspace(1),
  previousWorkspace: () => stepWorkspace(-1),
};

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.matches("input, select, textarea, [data-capture]");
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.defaultPrevented || e.isComposing) return;
  if (e.target instanceof HTMLElement && e.target.matches("[data-capture]")) return;
  const combo = comboOf(e);
  if (!combo) return;
  const action = actionFor(combo, app.get().settings.shortcuts);
  if (action) {
    // Barre ouverte : seul son propre raccourci reste actif.
    if (app.get().commandText !== null && action !== "commandBar") return;
    e.preventDefault();
    e.stopPropagation();
    Promise.resolve(RUN[action]()).catch((err: unknown) =>
      notify("action", errorText(dictionary(), err)),
    );
    return;
  }
  // Frappe directe : une lettre ou un chiffre ouvre la barre avec ce caractère.
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  if (plain && /^[\p{L}\p{N}]$/u.test(e.key) && !isTyping(e.target)) {
    if (app.get().commandText !== null) return;
    e.preventDefault();
    app.set({ commandText: e.key.toUpperCase() });
  }
}

export function listenKeyboard(): () => void {
  window.addEventListener("keydown", onKeyDown, true);
  return () => window.removeEventListener("keydown", onKeyDown, true);
}
