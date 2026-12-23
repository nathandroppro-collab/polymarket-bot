import type { Base } from "./stats";

/** Ampleur du marché, jour après jour, sur les clôtures. */
export interface Breadth {
  days: number[];
  /** Part des paires au-dessus de leur moyenne, en % ; `NaN` si moins de dix paires en ont une. */
  above50: number[];
  above200: number[];
  /** Cumul des hausses moins les baisses. */
  line: number[];
  /** Paires à leur plus haut ou à leur plus bas d'un an. */
  highs: number[];
  lows: number[];
  /** Variation médiane du jour, en %. */
  median: number[];
}
const YEAR = 365;
/** En dessous, un extrême « d'un an » n'aurait pas de sens. */
const YOUNG = 90;
const FEW = 10;

/** Extrême des `size` valeurs qui précèdent chaque rang. */
export function previousMost(values: readonly number[], size: number, sign: 1 | -1): number[] {
  const out: number[] = [];
  const queue: number[] = [];
  values.forEach((v, i) => {
    while (queue.length && queue[0]! < i - size) queue.shift();
    out.push(queue.length ? values[queue[0]!]! : NaN);
    while (queue.length && sign * values[queue.at(-1)!]! <= sign * v) queue.pop();
    queue.push(i);
  });
  return out;
}

export function breadth(bases: readonly Base[], end: number, length = YEAR): Breadth {
  const start = end - length + 1;
  const days = Array.from({ length }, (_, i) => start + i);
  const zeros = () => new Float64Array(length);
  const [over50, of50, over200, of200] = [zeros(), zeros(), zeros(), zeros()];
  const [rises, falls, highs, lows] = [zeros(), zeros(), zeros(), zeros()];
  const moves: number[][] = days.map(() => []);
  for (const { first, closes } of bases) {
    let [sum50, sum200] = [0, 0];
    const top = previousMost(closes, YEAR, 1);
    const bottom = previousMost(closes, YEAR, -1);
    closes.forEach((c, i) => {
      sum50 += c - (closes[i - 50] ?? 0);
      sum200 += c - (closes[i - 200] ?? 0);
      const at = first + i - start;
      if (at < 0 || at >= length) return;
      if (i >= 49) {
        of50[at]! += 1;
        if (c > sum50 / 50) over50[at]! += 1;
      }
      if (i >= 199) {
        of200[at]! += 1;
        if (c > sum200 / 200) over200[at]! += 1;
      }
      const before = closes[i - 1];
      if (before === undefined) return;
      if (c > before) rises[at]! += 1;
      else if (c < before) falls[at]! += 1;
      moves[at]!.push((c / before - 1) * 100);
      if (i < YOUNG) return;
      if (c > top[i]!) highs[at]! += 1;
      else if (c < bottom[i]!) lows[at]! += 1;
    });
  }
  let total = 0;
  const part = (a: Float64Array, of: Float64Array) =>
    days.map((_, i) => (of[i]! >= FEW ? (a[i]! / of[i]!) * 100 : NaN));
  return {
    days,
    above50: part(over50, of50),
    above200: part(over200, of200),
    line: days.map((_, i) => (total += rises[i]! - falls[i]!)),
    highs: [...highs],
    lows: [...lows],
    median: moves.map((m) => {
      if (!m.length) return NaN;
      m.sort((a, b) => a - b);
      return (m[(m.length - 1) >> 1]! + m[m.length >> 1]!) / 2;
    }),
  };
}

/** Nombre de valeurs dans chaque tranche ; `edges` sépare les tranches, la dernière est ouverte. */
export function histogram(values: readonly number[], edges: readonly number[]): number[] {
  const out = Array.from({ length: edges.length + 1 }, () => 0);
  for (const v of values) {
    const i = edges.findIndex((e) => v < e);
    out[i < 0 ? edges.length : i]! += 1;
  }
  return out;
}
