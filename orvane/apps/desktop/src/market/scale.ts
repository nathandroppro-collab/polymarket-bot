/** Plus petit pas « rond » (1, 2, 2,5 ou 5 × 10ⁿ) qui atteint `minimum`. */
export function niceStep(minimum: number): number {
  const power = 10 ** Math.floor(Math.log10(minimum));
  // Tolérance : 0,1 × 10 ne doit pas passer au pas suivant à cause d'un arrondi.
  const unit = minimum / power - 1e-9;
  return power * (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 2.5 ? 2.5 : unit <= 5 ? 5 : 10);
}

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const TIME_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 240, 360, 720]
  .map((m) => m * MINUTE)
  .concat([1, 2, 7, 14, 30, 90, 180, 365].map((d) => d * DAY));

export function timeStep(minimumMs: number): number {
  return TIME_STEPS.find((s) => s >= minimumMs) ?? TIME_STEPS.at(-1)!;
}

/** Vrai si une graduation tombe entre l'heure précédente et celle-ci. */
export function crosses(previousMs: number, ms: number, stepMs: number, offsetMs: number): boolean {
  return Math.floor((ms + offsetMs) / stepMs) !== Math.floor((previousMs + offsetMs) / stepMs);
}

/** Fenêtre visible d'un graphique, en barres. */
export class Viewport {
  /** Barres cachées à droite ; négatif : marge vide. */
  offset = 0;

  constructor(
    /** Pixels par barre. */
    public zoom = 8,
    private readonly most = 80,
  ) {}

  range(count: number, width: number): { first: number; last: number } {
    const last = Math.min(count - 1, Math.ceil(count - 1 - this.offset));
    const first = Math.max(0, Math.floor(count - 1 - this.offset - width / this.zoom));
    return { first, last };
  }
  /** Centre de la barre `index`. */
  x(index: number, count: number, width: number): number {
    return width - (count - 1 - index - this.offset + 0.5) * this.zoom;
  }
  indexAt(x: number, count: number, width: number): number {
    return Math.round(count - 1 - this.offset + 0.5 - (width - x) / this.zoom);
  }
  pan(bars: number, count: number, width: number): void {
    const margin = (width / this.zoom) * 0.5;
    this.offset = Math.max(-margin, Math.min(count - 2, this.offset + bars));
  }
  /** Garde fixe la barre située sous `x`. */
  scale(factor: number, x: number, count: number, width: number): void {
    const before = (width - x) / this.zoom;
    this.zoom = Math.max(1.5, Math.min(this.most, this.zoom * factor));
    if (this.offset !== 0) this.pan(before - (width - x) / this.zoom, count, width);
  }
}

/** Plus petit regroupement « rond » qui donne à chaque cellule la hauteur voulue. */
export function cellGroup(ticks: number, height: number, wanted: number): number {
  const least = Math.max(1, (ticks * wanted) / height);
  if (!Number.isFinite(least)) return 1;
  for (let power = 1; ; power *= 10)
    for (const step of [1, 2, 5]) if (step * power >= least) return step * power;
}
