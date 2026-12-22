import type { Api, Color, RectRenderer } from "./scene";
import { createWebGl } from "./webgl";
import { createWebGpu } from "./webgpu";

export * from "./scene";

/**
 * Crée un canevas dans `host` avec WebGPU, ou WebGL2 à défaut. `onLost` prévient
 * que la carte graphique a repris la main : il faut alors recréer le rendu.
 */
export async function createRenderer(
  host: HTMLElement,
  onLost: () => void,
  only?: Api,
): Promise<RectRenderer | null> {
  for (const create of [only !== "WebGL2" && createWebGpu, only !== "WebGPU" && createWebGl]) {
    if (!create) continue;
    // Un canevas garde pour toujours son premier contexte : chaque essai a le sien.
    const canvas = document.createElement("canvas");
    const renderer = await Promise.resolve()
      .then(() => create(canvas, onLost))
      .catch(() => null);
    if (!renderer) continue;
    host.prepend(canvas);
    return {
      api: renderer.api,
      draw: (batch, background, heat) => renderer.draw(batch, background, heat),
      dispose() {
        renderer.dispose();
        canvas.remove();
      },
    };
  }
  return null;
}

export function parseColor(hex: string, alpha = 1): Color {
  const n = Number.parseInt(hex.trim().slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, alpha];
}
