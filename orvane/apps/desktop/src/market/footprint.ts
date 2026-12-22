/** Lecture des barres du footprint. Le format est écrit par `crates/engine/src/frame.rs`. */
const HEADER = 16;
const CELL = 4;

/** Marques de déséquilibre d'une cellule, comme dans `crates/orderflow/src/profile.rs`. */
export const MARK = {
  diagonal: { buy: 1, sell: 2 },
  horizontal: { buy: 4, sell: 8 },
  stack: { buy: 16, sell: 32 },
} as const;

export interface Bar {
  start: number;
  complete: boolean;
  openHigh: boolean;
  openLow: boolean;
  open: number;
  high: number;
  low: number;
  close: number;
  deltaLow: number;
  deltaHigh: number;
  cvd: number;
  firstMs: number;
  lastMs: number;
  /** Rangs dans `cells` : POC, bas et haut de la value area. */
  poc: number;
  areaLow: number;
  areaHigh: number;
  /** Prix de la première cellule et hauteur d'une cellule, en ticks. */
  base: number;
  group: number;
  /** Achats, ventes, transactions et marques, cellule après cellule, du bas vers le haut. */
  cells: Float64Array;
  buy: number;
  sell: number;
  trades: number;
  most: number;
  /** Suites de déséquilibres. */
  stacks: { low: number; high: number; buy: boolean }[];
}

export class Footprints {
  bars: Bar[] = [];
  /** Début des transactions connues par le moteur. */
  since = 0;
  revision = 0;
  /** Début et réglages des barres déjà demandées. */
  from = Infinity;
  key = "";

  forget(): void {
    this.bars = [];
    this.revision = 0;
    this.from = Infinity;
  }
  /** Oublie les barres antérieures à `from`. */
  trim(from: number): void {
    const keep = this.bars.findIndex((b) => b.start >= from);
    if (keep > 0) this.bars.splice(0, keep);
    this.from = Math.max(this.from, from);
  }
  /** Renvoie la suite du message et le nombre de barres plus récentes que la dernière. */
  receive(body: Float64Array, group: number): { rest: Float64Array; added: number } {
    this.revision = body[0]!;
    this.since = body[1]!;
    const last = this.bars.at(-1)?.start ?? Infinity;
    let added = 0;
    let at = 3;
    for (let n = 0; n < body[2]!; n++) {
      const count = body[at + 1]!;
      const end = at + HEADER + count * CELL;
      const bar = read(body.subarray(at, end), group);
      if (this.put(bar) && bar.start > last) added += 1;
      at = end;
    }
    return { rest: body.subarray(at), added };
  }
  /** Renvoie vrai si la barre est nouvelle. */
  private put(bar: Bar): boolean {
    let i = this.bars.length;
    while (i > 0 && this.bars[i - 1]!.start > bar.start) i -= 1;
    const known = i > 0 && this.bars[i - 1]!.start === bar.start;
    if (known) this.bars[i - 1] = bar;
    else this.bars.splice(i, 0, bar);
    return !known;
  }
}

function read(b: Float64Array, group: number): Bar {
  // Copie : le message d'origine ne doit pas rester en mémoire pour une seule barre.
  const cells = b.slice(HEADER);
  let [buy, sell, trades, most] = [0, 0, 0, 0];
  for (let i = 0; i < cells.length; i += CELL) {
    buy += cells[i]!;
    sell += cells[i + 1]!;
    trades += cells[i + 2]!;
    most = Math.max(most, cells[i]! + cells[i + 1]!);
  }
  const flags = b[2]!;
  const bar: Bar = {
    start: b[0]!,
    complete: (flags & 1) !== 0,
    openHigh: (flags & 2) !== 0,
    openLow: (flags & 4) !== 0,
    open: b[3]!,
    high: b[4]!,
    low: b[5]!,
    close: b[6]!,
    deltaLow: b[7]!,
    deltaHigh: b[8]!,
    cvd: b[9]!,
    firstMs: b[10]!,
    lastMs: b[11]!,
    poc: b[12]!,
    areaLow: b[13]!,
    areaHigh: b[14]!,
    base: b[15]!,
    group,
    cells,
    buy,
    sell,
    trades,
    most,
    stacks: [],
  };
  for (const buy of [true, false]) {
    const mark = buy ? MARK.stack.buy : MARK.stack.sell;
    let start = -1;
    for (let i = 0; i <= cellCount(bar); i++) {
      const inside = i < cellCount(bar) && (cell(bar, i).marks & mark) !== 0;
      if (inside && start < 0) start = i;
      if (inside || start < 0) continue;
      const [low, high] = [bar.base + start * group, bar.base + i * group];
      bar.stacks.push({ low, high, buy });
      start = -1;
    }
  }
  return bar;
}

export const cellCount = (b: Bar) => b.cells.length / CELL;
export function cell(b: Bar, i: number) {
  const at = i * CELL;
  const c = b.cells;
  return { buy: c[at]!, sell: c[at + 1]!, trades: c[at + 2]!, marks: c[at + 3]! };
}

/**
 * Divergence : le prix dépasse la barre précédente dans un sens et le delta de
 * la barre va dans l'autre. 1 : plus bas avec delta positif. -1 : plus haut avec
 * delta négatif. Une barre qui dépasse des deux côtés n'en est pas une.
 */
export function divergence(before: Bar | undefined, b: Bar): -1 | 0 | 1 {
  if (!before?.complete || !b.complete) return 0;
  const [up, down] = [b.high > before.high, b.low < before.low];
  const delta = b.buy - b.sell;
  if (up && !down && delta < 0) return -1;
  if (down && !up && delta > 0) return 1;
  return 0;
}

/** Cellules échangées qu'il faut au moins pour juger un extrême. */
const LEAST_CELLS = 6;
/**
 * Fin de mouvement à l'extrême d'une barre terminée, d'après ses cellules échangées.
 *
 * - `fragile` : la cellule extrême a au moins le volume moyen des cellules. L'enchère s'est
 *   arrêtée en plein échange, sans s'éteindre : le prix peut y revenir.
 * - `spent` (épuisement) : le volume du côté qui poussait baisse sur les trois dernières
 *   cellules et finit au quart, ou moins, de sa moyenne.
 */
export function extreme(b: Bar, top: boolean): "fragile" | "spent" | null {
  if (!b.complete) return null;
  const filled: number[] = [];
  for (let i = 0; i < cellCount(b); i++) {
    const c = cell(b, i);
    if (c.buy + c.sell > 0) filled.push(i);
  }
  if (filled.length < LEAST_CELLS) return null;
  if (top) filled.reverse();
  if ((b.buy + b.sell) / filled.length <= volumeAt(b, filled[0]!)) return "fragile";
  const push = (i: number) => (top ? cell(b, i).buy : cell(b, i).sell);
  const [last, before, first] = filled.slice(0, 3).map(push) as [number, number, number];
  const mean = (top ? b.buy : b.sell) / filled.length;
  return last < before && before < first && last <= mean / 4 ? "spent" : null;
}
function volumeAt(b: Bar, i: number): number {
  const c = cell(b, i);
  return c.buy + c.sell;
}

export interface VisibleProfile {
  /** Rang de la première ligne (prix / hauteur d'une ligne), et volumes ligne après ligne. */
  base: number;
  group: number;
  buy: number[];
  sell: number[];
  /** Lignes du POC et des bords de la value area, dans `buy` et `sell`. */
  poc: number;
  low: number;
  high: number;
}
/**
 * Volume par prix de barres voisines. POC et value area suivent la règle de
 * `crates/orderflow/src/profile.rs`.
 */
export function visibleProfile(
  bars: readonly Bar[],
  group: number,
  percent: number,
): VisibleProfile | null {
  const filled = bars.filter((b) => cellCount(b) > 0);
  if (!filled.length) return null;
  const row = (price: number) => Math.floor(price / group);
  const base = Math.min(...filled.map((b) => row(b.base)));
  const end = Math.max(...filled.map((b) => row(b.base + (cellCount(b) - 1) * b.group)));
  const buy = new Array<number>(end - base + 1).fill(0);
  const sell = [...buy];
  for (const b of filled)
    for (let i = 0; i < cellCount(b); i++) {
      const c = cell(b, i);
      const at = row(b.base + i * b.group) - base;
      buy[at]! += c.buy;
      sell[at]! += c.sell;
    }
  const volume = buy.map((v, i) => v + sell[i]!);
  const total = volume.reduce((a, b) => a + b, 0);
  if (total === 0) return null;
  const far = (i: number) => Math.abs(2 * i - (volume.length - 1));
  let poc = 0;
  for (let i = 1; i < volume.length; i++)
    if (volume[i]! > volume[poc]! || (volume[i] === volume[poc] && far(i) <= far(poc))) poc = i;
  let [low, high, inside] = [poc, poc, volume[poc]!];
  while (inside * 100 < total * percent) {
    const [above, below] = [volume[high + 1] ?? -1, volume[low - 1] ?? -1];
    if (above < 0 && below < 0) break;
    inside += above >= below ? volume[++high]! : volume[--low]!;
  }
  return { base, group, buy, sell, poc, low, high };
}

export interface Zone {
  /** Barre où la suite s'est formée, et barre où le prix y est revenu (`null` : pas encore). */
  from: number;
  to: number | null;
  low: number;
  high: number;
  buy: boolean;
}

/**
 * Suites de déséquilibres, prolongées jusqu'à la première barre suivante qui
 * échange un prix de la zone. La barre en cours n'en crée pas : elle peut changer.
 */
export function zones(bars: readonly Bar[]): Zone[] {
  const found: Zone[] = [];
  bars.forEach((b, index) => {
    for (const z of found) if (z.to === null && b.low < z.high && b.high >= z.low) z.to = index;
    if (index === bars.length - 1) return;
    for (const s of b.stacks) found.push({ from: index, to: null, ...s });
  });
  return found;
}
