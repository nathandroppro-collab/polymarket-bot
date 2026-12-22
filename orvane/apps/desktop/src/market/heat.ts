import { HeatMap, STEPS } from "@orvane/renderer";

/** Colonnes et lignes gardées par la carte graphique. */
export const WIDTH = 2048;
export const HEIGHT = 1024;
const HEADER = 11;
const COLUMN = 4;
/** Le moteur n'envoie pas plus de colonnes par image. */
export const PACKET = 96;

export interface HeatFrame {
  /** Hauteur d'une case du moteur, puis d'une ligne de cette réponse, en ticks. */
  bin: number;
  group: number;
  low: number;
  rows: number;
  fineSince: number;
  coarseSince: number;
  reading: boolean;
  changes: number;
  bid: number;
  ask: number;
  columns: { start: number; bid: number; ask: number; covered: number; values: Float32Array }[];
  now: Float32Array;
  rest: Float64Array;
}

/** Lit une réponse. Les colonnes sont des vues sur le message : à copier avant le suivant. */
export function readHeat(body: Float64Array): HeatFrame | null {
  if (body.length < HEADER) return null;
  const rows = body[3]!;
  const size = COLUMN + rows / 2;
  // Deux nombres de 32 bits par nombre de 64 bits.
  const unpack = (at: number) =>
    new Float32Array(body.buffer, body.byteOffset + at * Float64Array.BYTES_PER_ELEMENT, rows);
  const count = body[10]!;
  const columns = Array.from({ length: count }, (_, i) => {
    const at = HEADER + i * size;
    return {
      start: body[at]!,
      bid: body[at + 1]!,
      ask: body[at + 2]!,
      covered: body[at + 3]!,
      values: unpack(at + COLUMN),
    };
  });
  const end = HEADER + count * size;
  return {
    bin: body[0]!,
    group: body[1]!,
    low: body[2]!,
    rows,
    fineSince: body[4]!,
    coarseSince: body[5]!,
    reading: body[6] === 1,
    changes: body[7]!,
    bid: body[8]!,
    ask: body[9]!,
    columns,
    now: unpack(end),
    rest: body.subarray(end + rows / 2),
  };
}

/**
 * Colonnes d'une même durée, hauteur et position, rangées en cercle : la colonne
 * de rang `t` (heure / durée) occupe la place `t mod WIDTH`.
 */
export class HeatStore {
  readonly map = new HeatMap(WIDTH, HEIGHT);
  readonly bid = new Float64Array(WIDTH);
  readonly ask = new Float64Array(WIDTH);
  /** Rang de la colonne reçue à chaque place, et de celle qui y est dessinée. */
  private readonly held = new Float64Array(WIDTH).fill(NaN);
  private readonly drawn = new Float64Array(WIDTH).fill(NaN);
  /** Durée d'une colonne en ms, hauteur d'une ligne et bas de la carte en ticks. */
  step = 0;
  group = 0;
  low = 0;
  /** Rang de la colonne la plus récente. */
  tip = -Infinity;

  open(step: number, group: number, low: number): void {
    Object.assign(this, { step, group, low, tip: -Infinity });
    this.forget();
    this.drawn.fill(NaN);
    this.map.clear();
  }
  matches(step: number, group: number, low: number, high: number): boolean {
    const top = this.low + HEIGHT * this.group;
    return this.step === step && this.group === group && low >= this.low && high <= top;
  }
  /** Redemande tout, sans effacer ce qui est affiché. */
  forget(): void {
    this.held.fill(NaN);
  }
  private slot(t: number): number {
    return ((t % WIDTH) + WIDTH) % WIDTH;
  }
  /** Rang de la première colonne à demander entre `a` et `b` compris. */
  missing(a: number, b: number): number {
    for (let t = a; t <= b; t++) if (this.held[this.slot(t)] !== t) return t;
    return b + 1;
  }
  /** Prépare les colonnes `a` à `b` : une place qui contenait un autre instant est vidée. */
  show(a: number, b: number): void {
    for (let t = a; t <= b; t++) {
      const s = this.slot(t);
      if (this.drawn[s] === t) continue;
      this.map.column(s).fill(-1);
      this.bid[s] = this.ask[s] = NaN;
      this.drawn[s] = t;
    }
  }
  /** Range une réponse à la demande des colonnes `a` à `b`. */
  receive(f: HeatFrame, a: number, b: number): void {
    let last = a - 1;
    for (const c of f.columns) {
      const t = Math.round(c.start / this.step);
      const s = this.slot(t);
      const to = this.map.column(s);
      for (let r = 0; r < HEIGHT; r++) {
        const v = c.values[r]!;
        to[r] = Number.isNaN(v) ? -1 : v;
      }
      this.bid[s] = c.bid;
      this.ask[s] = c.ask;
      this.drawn[s] = this.held[s] = t;
      this.tip = Math.max(this.tip, t);
      last = t;
    }
    // Jusqu'où la réponse est complète ; ce qui n'y figure pas n'existe pas.
    const end = f.columns.length < PACKET ? Math.min(b, this.tip) : last;
    for (let t = a; t <= end; t++) {
      const s = this.slot(t);
      if (this.held[s] === t) continue;
      this.show(t, t);
      this.held[s] = t;
    }
  }
  value(t: number, price: number): number {
    const r = Math.floor((price - this.low) / this.group);
    const s = this.slot(t);
    if (r < 0 || r >= HEIGHT || this.drawn[s] !== t) return -1;
    return this.map.data[s * HEIGHT + r]!;
  }
  at(t: number): { bid: number; ask: number } {
    const s = this.slot(t);
    return this.drawn[s] === t ? { bid: this.bid[s]!, ask: this.ask[s]! } : { bid: NaN, ask: NaN };
  }
}

export type Scale = "linear" | "log" | "percentile";

/**
 * Seuils d'intensité d'après les quantités visibles et non nulles. Le maximum
 * est le 99,5ᵉ centile : un seul ordre géant n'éteint pas tout le reste. En
 * échelle log, la moitié la moins fournie reste sombre : les murs et les bulles ressortent.
 */
export function thresholds(values: number[], scale: Scale): number[] {
  const sorted = values.filter((v) => v > 0).sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 1;
  const [low, high] = [at(0.5), at(0.995)];
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    const part = i / STEPS;
    if (scale === "linear") return high * part;
    if (scale === "percentile") return at(part * 0.995);
    return low * (high / low) ** part;
  });
}

/** Durées de colonne proposées, en secondes : multiples de dix au-delà de dix. */
const STEPS_S = [1, 2, 5, 10, 20, 30, 60, 120, 300, 600];
export function columnStep(msPerPixel: number, pixels: number, coarse: boolean): number {
  const least = Math.max(msPerPixel, (msPerPixel * pixels) / (WIDTH - 48)) / 1000;
  return STEPS_S.find((s) => s >= least && (!coarse || s >= 10)) ?? STEPS_S.at(-1)!;
}
/** Hauteur de ligne : 1, 2 ou 5 × 10ⁿ cases, d'au moins `ticks`. */
export function rowGroup(bin: number, ticks: number): number {
  for (let power = 1; ; power *= 10)
    for (const step of [1, 2, 5]) if (bin * step * power >= ticks) return bin * step * power;
}
