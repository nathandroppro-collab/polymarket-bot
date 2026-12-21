import { createWebGl } from "./webgl";
import { createWebGpu } from "./webgpu";

/** Nombres par rectangle : x, y, largeur, hauteur en pixels, puis r, v, b, a de 0 à 1. */
export const STRIDE = 8;
export type Color = readonly [number, number, number, number];
export type Api = "WebGPU" | "WebGL2";

export interface RectRenderer {
  readonly api: Api;
  /** Dessine une image complète : le fond, puis les rectangles dans l'ordre. */
  draw(batch: RectBatch, background: Color): void;
  dispose(): void;
}

/** Tampon réutilisé d'une image à l'autre, agrandi seulement si nécessaire. */
export class RectBatch {
  data = new Float32Array(1024 * STRIDE);
  count = 0;

  clear(): void {
    this.count = 0;
  }
  add(x: number, y: number, width: number, height: number, color: Color): void {
    const at = this.count * STRIDE;
    if (at === this.data.length) {
      const larger = new Float32Array(this.data.length * 2);
      larger.set(this.data);
      this.data = larger;
    }
    this.data[at] = x;
    this.data[at + 1] = y;
    this.data[at + 2] = width;
    this.data[at + 3] = height;
    this.data.set(color, at + 4);
    this.count += 1;
  }
}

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
    const renderer = await create(canvas, onLost).catch(() => null);
    if (!renderer) continue;
    host.prepend(canvas);
    return {
      api: renderer.api,
      draw: (batch, background) => renderer.draw(batch, background),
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
