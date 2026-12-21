export const THEMES = ["dark", "light"] as const;
export const DENSITIES = ["compact", "normal", "comfortable"] as const;
export type Theme = (typeof THEMES)[number];
export type Density = (typeof DENSITIES)[number];

export function applyAppearance(root: HTMLElement, theme: Theme, density: Density): void {
  root.dataset.theme = theme;
  root.dataset.density = density;
}
