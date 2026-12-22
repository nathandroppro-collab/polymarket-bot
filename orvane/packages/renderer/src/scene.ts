/** Nombres par rectangle : x, y, largeur, hauteur en pixels, puis r, v, b, a de 0 à 1. */
export const STRIDE = 8;
export type Color = readonly [number, number, number, number];
export type Api = "WebGPU" | "WebGL2";

export interface RectRenderer {
  readonly api: Api;
  /** Dessine une image complète : le fond, la carte de chaleur, puis les rectangles dans l'ordre. */
  draw(batch: RectBatch, background: Color, heat?: HeatLayer): void;
  dispose(): void;
}

/** Nombre de paliers entre les seuils d'une carte de chaleur. */
export const STEPS = 16;
/** Couleurs de l'échelle, de la plus faible intensité à la plus forte. */
export const STOPS = 8;
/** Paramètres envoyés aux shaders, en groupes de quatre nombres. */
export const VECTORS = 8 + STOPS;

/**
 * Valeurs d'une carte de chaleur : `width` colonnes circulaires de `height`
 * lignes, la première en bas. Une valeur négative est inconnue et reste vide.
 */
export class HeatMap {
  readonly data: Float32Array<ArrayBuffer>;
  /** Colonnes modifiées depuis leur envoi à la carte graphique. */
  readonly stale = new Set<number>();

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Float32Array(width * height);
    this.clear();
  }
  clear(): void {
    this.data.fill(-1);
    for (let x = 0; x < this.width; x++) this.stale.add(x);
  }
  /** Les données sont rangées colonne après colonne : une colonne est une ligne de la texture. */
  column(x: number): Float32Array<ArrayBuffer> {
    this.stale.add(x);
    return this.data.subarray(x * this.height, (x + 1) * this.height);
  }
}

export interface HeatLayer {
  map: HeatMap;
  /** Rectangle de l'écran, en pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Colonne au bord gauche et nombre de colonnes jusqu'au bord droit ; la carte est circulaire. */
  first: number;
  columns: number;
  /** Ligne au bord bas et nombre de lignes jusqu'au bord haut. */
  bottom: number;
  rows: number;
  /** `STEPS + 1` valeurs croissantes, d'intensités également espacées. */
  thresholds: readonly number[];
  /** 1 : tel quel ; plus grand : seules les fortes intensités ressortent. */
  contrast: number;
  /** Lissage entre cases voisines : 0 aucun, sinon portée en cases (1 ou 2). */
  smooth?: number;
  /** `STOPS` couleurs. */
  colors: readonly Color[];
}

/** Intensité d'une valeur, de 0 à 1 : le même calcul que dans les shaders. */
export function heatLevel(v: number, thresholds: readonly number[], contrast: number): number {
  let level = 0;
  for (let i = 0; i < STEPS; i++) {
    const [low, high] = [thresholds[i]!, thresholds[i + 1]!];
    level += high > low ? Math.min(1, Math.max(0, (v - low) / (high - low))) : v >= high ? 1 : 0;
  }
  return (level / STEPS) ** contrast;
}
export function heatColor(level: number, colors: readonly Color[]): Color {
  const s = Math.min(1, Math.max(0, level)) * (STOPS - 1);
  const stop = Math.min(Math.floor(s), STOPS - 2);
  const [a, b] = [colors[stop]!, colors[stop + 1]!];
  const mix = (i: 0 | 1 | 2 | 3) => a[i] + (b[i] - a[i]) * (s - stop);
  return [mix(0), mix(1), mix(2), mix(3)];
}

/** Paramètres de la carte, dans l'ordre attendu par les deux shaders. */
export function heatUniforms(h: HeatLayer): Float32Array<ArrayBuffer> {
  const out = new Float32Array(VECTORS * 4);
  out.set([h.x, h.y, h.width, h.height, h.first, h.columns, h.bottom, h.rows]);
  out.set([h.map.width, h.map.height, h.contrast, h.smooth ?? 0], 8);
  out.set(h.thresholds.slice(0, STEPS + 1), 12);
  h.colors.forEach((c, i) => out.set(c, 12 + STEPS + 4 + i * 4));
  return out;
}

/** Envoie les colonnes modifiées, par suites de colonnes voisines. */
export function upload(map: HeatMap, send: (first: number, count: number) => void): void {
  const columns = [...map.stale].sort((a, b) => a - b);
  map.stale.clear();
  for (let i = 0; i < columns.length;) {
    let n = 1;
    while (columns[i + n] === columns[i]! + n) n += 1;
    send(columns[i]!, n);
    i += n;
  }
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
