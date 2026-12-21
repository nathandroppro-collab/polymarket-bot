import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { THEMES } from "./index";

const css = readFileSync(new URL("./theme.css", import.meta.url), "utf8");

function tokens(theme: string): Record<string, string> {
  const block = css.split(`[data-theme="${theme}"] {`)[1]?.split("}")[0] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+): (#[0-9a-f]{6})/g)].map((m) => [m[1]!, m[2]!]),
  );
}
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

test("le calcul de contraste donne 21 pour noir sur blanc", () => {
  expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
});

test.each(THEMES)("thème %s : tout texte atteint 4,5:1 sur tous les fonds", (theme) => {
  const t = tokens(theme);
  for (const ink of ["text", "muted", "accent", "buy", "sell", "warn"]) {
    for (const surface of ["ground", "panel", "raised"]) {
      expect(contrast(t[ink]!, t[surface]!), `${ink} sur ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  }
  expect(contrast(t["on-accent"]!, t["accent"]!)).toBeGreaterThanOrEqual(4.5);
});
