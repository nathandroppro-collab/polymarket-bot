/**
 * Statistiques des paires. Les clôtures sont celles de minuit UTC ; le cours en direct tient
 * lieu de clôture du jour.
 */
export interface Track {
  key: string;
  /** Jour de la première clôture. */
  first: number;
  closes: (number | null)[];
  /** Montants échangés les derniers jours, le plus récent à la fin. */
  volumes: number[];
  /** Amplitude quotidienne moyenne sur 14 jours, en %. */
  range: number | null;
  /** Extrêmes d'un an, en séance. */
  high: number;
  low: number;
  /** Fractionnements retirés : jour, et facteur appliqué aux cours d'avant. */
  splits: (readonly [number, number])[];
}

/** Jours sans échange : la dernière clôture connue reste valable. */
export function filled(closes: readonly (number | null)[]): number[] {
  let last = NaN;
  return closes.map((c) => (last = c ?? last));
}
export const mean = (v: readonly number[]) => v.reduce((n, x) => n + x, 0) / v.length;
export function deviation(v: readonly number[]): number {
  const m = mean(v);
  return Math.sqrt(v.reduce((n, x) => n + (x - m) ** 2, 0) / (v.length - 1));
}
/** Rendements logarithmiques d'une clôture à la suivante. */
export const returns = (closes: readonly number[]) =>
  closes.slice(1).map((c, i) => Math.log(c / closes[i]!));

const AVERAGES = [20, 50, 200] as const;
export type Average = (typeof AVERAGES)[number];
const RSI = 14;
const YEAR = 365;

/** Tout ce qui ne change qu'à minuit. */
export interface Base {
  key: string;
  first: number;
  closes: readonly number[];
  /** Somme des n − 1 dernières clôtures : le cours en direct complète la moyenne. */
  sums: Partial<Record<Average, number>>;
  /** Hausse et baisse moyennes de Wilder, sur 14 jours. */
  wilder: readonly [number, number] | null;
  /** Écart type annuel des rendements de 30 jours, en %. */
  volatility: number | null;
  /** Montant échangé par jour, en moyenne sur 30 jours. */
  usual: number | null;
  range: number | null;
  high: number;
  low: number;
  splits: Track["splits"];
}
export function prepare(t: Track): Base {
  const closes = filled(t.closes);
  const sums: Base["sums"] = {};
  for (const n of AVERAGES)
    if (closes.length >= n - 1) sums[n] = closes.slice(-(n - 1)).reduce((s, c) => s + c, 0);
  const recent = returns(closes.slice(-31));
  const volumes = t.volumes.slice(-30);
  return {
    key: t.key,
    first: t.first,
    closes,
    sums,
    wilder: wilder(closes),
    volatility: recent.length === 30 ? deviation(recent) * Math.sqrt(YEAR) * 100 : null,
    usual: volumes.length >= 7 ? mean(volumes) : null,
    range: t.range,
    high: t.high,
    low: t.low,
    splits: t.splits,
  };
}
function wilder(closes: readonly number[]): readonly [number, number] | null {
  // Le lissage oublie lentement son départ : cent jours suffisent.
  const c = closes.slice(-120);
  if (c.length <= RSI) return null;
  let [up, down] = [0, 0];
  for (let i = 1; i < c.length; i++) {
    const move = c[i]! - c[i - 1]!;
    const [gain, loss] = [Math.max(0, move), Math.max(0, -move)];
    if (i <= RSI) {
      up += gain / RSI;
      down += loss / RSI;
    } else {
      up = (up * (RSI - 1) + gain) / RSI;
      down = (down * (RSI - 1) + loss) / RSI;
    }
  }
  return [up, down];
}

/** Clôture de ce jour ; après la dernière connue, celle-ci ; avant la première, rien. */
export function closeOn(b: Base, day: number): number | null {
  const i = day - b.first;
  return i < 0 ? null : (b.closes[Math.min(i, b.closes.length - 1)] ?? null);
}
/** Variation, en %, depuis la clôture d'il y a `days` jours. */
export function since(b: Base, price: number, today: number, days: number): number | null {
  const before = closeOn(b, today - days);
  return before ? (price / before - 1) * 100 : null;
}
export function average(b: Base, price: number, n: Average): number | null {
  const sum = b.sums[n];
  return sum === undefined ? null : (sum + price) / n;
}
export function rsi(b: Base, price: number): number | null {
  if (!b.wilder) return null;
  const move = price - b.closes.at(-1)!;
  const up = (b.wilder[0] * (RSI - 1) + Math.max(0, move)) / RSI;
  const down = (b.wilder[1] * (RSI - 1) + Math.max(0, -move)) / RSI;
  return up + down === 0 ? 50 : (100 * up) / (up + down);
}
/** Place entre le plus bas et le plus haut d'un an, de 0 à 1. */
export function place(b: Base, price: number): number | null {
  const [low, high] = [Math.min(b.low, price), Math.max(b.high, price)];
  return high > low ? (price - low) / (high - low) : null;
}

/** Deux suites de rendements des mêmes jours, les `days` derniers. */
export function paired(a: Base, b: Base, days: number): readonly [number[], number[]] {
  const end = Math.min(a.first + a.closes.length, b.first + b.closes.length);
  const start = Math.max(a.first, b.first, end - days - 1);
  const cut = (x: Base) => returns(x.closes.slice(start - x.first, end - x.first));
  return [cut(a), cut(b)];
}
export function correlation(x: readonly number[], y: readonly number[]): number | null {
  if (x.length < 10 || x.length !== y.length) return null;
  const [mx, my] = [mean(x), mean(y)];
  let [xy, xx, yy] = [0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    const [dx, dy] = [x[i]! - mx, y[i]! - my];
    xy += dx * dy;
    xx += dx * dx;
    yy += dy * dy;
  }
  return xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : null;
}

export interface Fit {
  count: number;
  alpha: number;
  beta: number;
  /** Erreurs types. */
  alphaError: number;
  betaError: number;
  r2: number;
  /** Écart type des résidus. */
  residual: number;
  watson: number;
  residuals: number[];
}
/** Droite des moindres carrés de `y` sur `x`. */
export function regress(x: readonly number[], y: readonly number[]): Fit | null {
  const n = x.length;
  if (n < 10 || n !== y.length) return null;
  const [mx, my] = [mean(x), mean(y)];
  let [xy, xx, yy] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const [dx, dy] = [x[i]! - mx, y[i]! - my];
    xy += dx * dy;
    xx += dx * dx;
    yy += dy * dy;
  }
  if (xx === 0 || yy === 0) return null;
  const beta = xy / xx;
  const alpha = my - beta * mx;
  const residuals = y.map((v, i) => v - alpha - beta * x[i]!);
  const squares = residuals.reduce((s, r) => s + r * r, 0);
  const variance = squares / (n - 2);
  const steps = residuals.slice(1).reduce((s, r, i) => s + (r - residuals[i]!) ** 2, 0);
  return {
    count: n,
    alpha,
    beta,
    alphaError: Math.sqrt(variance * (1 / n + mx ** 2 / xx)),
    betaError: Math.sqrt(variance / xx),
    r2: 1 - squares / yy,
    residual: Math.sqrt(variance),
    watson: squares ? steps / squares : 2,
    residuals,
  };
}
/** Plus forte baisse depuis un sommet, en % (négatif). */
export function drawdown(closes: readonly number[]): number {
  let [top, worst] = [-Infinity, 0];
  for (const c of closes) {
    top = Math.max(top, c);
    worst = Math.min(worst, c / top - 1);
  }
  return worst * 100;
}
