/**
 * Lecture des images d'état du moteur. Le format est décrit et écrit par
 * `crates/engine/src/frame.rs`.
 */
export type ViewRequest =
  | { kind: "graph"; symbol: string; interval: string; epoch: number; from: number }
  | { kind: "tape"; symbol: string; after: number }
  | { kind: "dom"; symbol: string; rows: number; group: number; top: number | null };

export const QUALITIES = [
  "none",
  "live",
  "delayed",
  "endOfDay",
  "estimated",
  "interrupted",
] as const;
export type Quality = (typeof QUALITIES)[number];

export interface ViewData {
  quality: Quality;
  /** Heure de la dernière mise à jour ; 0 si rien n'a été reçu. */
  updatedMs: number;
  body: Float64Array;
}
export interface Frame {
  /** Réception du plus ancien événement que cette image montre pour la première fois ; 0 si aucun. */
  oldestMs: number;
  views: ViewData[];
}

export function parseFrame(numbers: Float64Array): Frame {
  const views: ViewData[] = [];
  let at = 2;
  while (at < numbers.length) {
    const length = numbers[at]!;
    if (!(length >= 3) || at + length > numbers.length) throw new Error("FRAME_FORMAT");
    views.push({
      quality: QUALITIES[numbers[at + 1]!] ?? "none",
      updatedMs: numbers[at + 2]!,
      body: numbers.subarray(at + 3, at + length),
    });
    at += length;
  }
  return { oldestMs: numbers[1] ?? 0, views };
}

/** Champs d'une barre : début, ouverture, haut, bas, clôture, achats, ventes, transactions. */
export const BAR = 8;

/** Barres connues de l'interface, complétées image après image. */
export class Bars {
  epoch = -1;
  data = new Float64Array(0);

  get length(): number {
    return this.data.length / BAR;
  }
  get lastStart(): number {
    return this.length ? this.data[this.data.length - BAR]! : 0;
  }
  at(index: number, field: number): number {
    return this.data[index * BAR + field]!;
  }
  /** Renvoie le nombre de barres ajoutées à la fin. */
  receive(body: Float64Array): number {
    if (body.length < 2) return 0;
    const before = this.length;
    const incoming = body.subarray(2);
    this.epoch = body[0]!;
    let keep = 0;
    if (body[1] === 0) {
      keep = before;
      while (keep > 0 && this.at(keep - 1, 0) >= (incoming[0] ?? Infinity)) keep -= 1;
    }
    if (keep * BAR + incoming.length === this.data.length) {
      this.data.set(incoming, keep * BAR);
    } else {
      const next = new Float64Array(keep * BAR + incoming.length);
      next.set(this.data.subarray(0, keep * BAR));
      next.set(incoming, keep * BAR);
      this.data = next;
    }
    return this.length - before;
  }
}

/** Champs d'une transaction : numéro, heure, prix, quantité, achat. */
export const TRADE = 5;
/** Champs d'une ligne du carnet : achat, vente, achats échangés, ventes échangées. */
export const ROW = 4;
export const DOM_HEADER = 6;
