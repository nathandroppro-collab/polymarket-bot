export const THEMES = ["dark", "light"] as const;
export const DENSITIES = ["compact", "normal", "comfortable"] as const;
export type Theme = (typeof THEMES)[number];
export type Density = (typeof DENSITIES)[number];

export const PALETTES = ["standard", "colorblind"] as const;
export type Palette = (typeof PALETTES)[number];

export function applyAppearance(
  root: HTMLElement,
  look: { theme: Theme; density: Density; palette: Palette },
): void {
  root.dataset.theme = look.theme;
  root.dataset.density = look.density;
  root.dataset.palette = look.palette;
}
