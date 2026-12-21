export const ACTIONS = [
  { id: "commandBar", combo: "Ctrl+K" },
  { id: "closePanel", combo: "Ctrl+W" },
  { id: "maximizePanel", combo: "Alt+Enter" },
  { id: "fullscreen", combo: "F11" },
  { id: "nextTab", combo: "Alt+PageDown" },
  { id: "previousTab", combo: "Alt+PageUp" },
  { id: "focusLeft", combo: "Alt+ArrowLeft" },
  { id: "focusRight", combo: "Alt+ArrowRight" },
  { id: "focusUp", combo: "Alt+ArrowUp" },
  { id: "focusDown", combo: "Alt+ArrowDown" },
  { id: "moveLeft", combo: "Alt+Shift+ArrowLeft" },
  { id: "moveRight", combo: "Alt+Shift+ArrowRight" },
  { id: "moveUp", combo: "Alt+Shift+ArrowUp" },
  { id: "moveDown", combo: "Alt+Shift+ArrowDown" },
  { id: "nextWorkspace", combo: "Ctrl+PageDown" },
  { id: "previousWorkspace", combo: "Ctrl+PageUp" },
] as const;

export type ActionId = (typeof ACTIONS)[number]["id"];
export type Overrides = Partial<Record<ActionId, string>>;
export type KeyInput = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

const MODIFIERS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "Dead", "Unidentified"]);

/** « Ctrl+K » à partir d'un événement clavier. Sur macOS, Cmd vaut Ctrl. */
export function comboOf(e: KeyInput): string | null {
  if (MODIFIERS.has(e.key)) return null;
  const key = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return [(e.ctrlKey || e.metaKey) && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", key]
    .filter(Boolean)
    .join("+");
}

/** Un raccourci sans Ctrl ni Alt gênerait la saisie, sauf une touche de fonction. */
export function isAssignable(combo: string): boolean {
  return /^(Ctrl|Alt)\+/.test(combo) || /^(Shift\+)?F\d{1,2}$/.test(combo);
}

export function comboFor(id: ActionId, overrides: Overrides): string {
  return overrides[id] ?? ACTIONS.find((a) => a.id === id)!.combo;
}

export function actionFor(combo: string, overrides: Overrides): ActionId | undefined {
  return ACTIONS.find((a) => comboFor(a.id, overrides) === combo)?.id;
}

export function displayCombo(combo: string): string {
  return combo
    .replace("ArrowLeft", "←")
    .replace("ArrowRight", "→")
    .replace("ArrowUp", "↑")
    .replace("ArrowDown", "↓")
    .replaceAll("+", " + ");
}
