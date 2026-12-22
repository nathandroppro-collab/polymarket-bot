/**
 * Calculs sur les options de Deribit. Modèle de Black (1976) sur le prix à terme de
 * chaque échéance, taux nul, avec la volatilité de référence publiée par la plateforme.
 * Les montants sont en dollars pour un contrat d'une unité de la monnaie de base.
 */
import { cumulative, density } from "../calc/finance";
import type { Contract } from "./source";

const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;

/** En années. La dernière minute compte encore. */
export const years = (expiry: number, now: number) => Math.max(expiry - now, 60_000) / YEAR_MS;

export interface Greeks {
  delta: number;
  gamma: number;
  /** Pour un point de volatilité. */
  vega: number;
  /** Par jour. */
  theta: number;
  /** Variation du delta pour un point de volatilité. */
  vanna: number;
  /** Variation du delta par jour qui passe. */
  charm: number;
}
/** `iv` en %. */
export function greeks(
  call: boolean,
  forward: number,
  strike: number,
  time: number,
  iv: number,
): Greeks {
  const v = iv / 100;
  const root = v * Math.sqrt(time);
  const d1 = Math.log(forward / strike) / root + root / 2;
  const d2 = d1 - root;
  const peak = density(d1);
  return {
    delta: call ? cumulative(d1) : cumulative(d1) - 1,
    gamma: peak / (forward * root),
    vega: (forward * peak * Math.sqrt(time)) / 100,
    theta: (-forward * peak * v) / (2 * Math.sqrt(time)) / 365,
    vanna: (-peak * d2) / v / 100,
    charm: (peak * d2) / (2 * time) / 365,
  };
}
export const greeksOf = (c: Contract, now: number): Greeks =>
  greeks(c.call, c.forward, c.strike, years(c.expiry, now), c.iv);

/** Une échéance : ses contrats, et son sourire tiré des options hors de la monnaie. */
export interface Slice {
  expiry: number;
  time: number;
  forward: number;
  contracts: Contract[];
  /** Prix d'exercice croissants, volatilité en %. */
  smile: { strike: number; iv: number; delta: number }[];
}
export function slices(contracts: Contract[], now: number): Slice[] {
  const by = new Map<number, Contract[]>();
  for (const c of contracts) {
    if (c.expiry <= now) continue;
    const list = by.get(c.expiry);
    if (list) list.push(c);
    else by.set(c.expiry, [c]);
  }
  return [...by]
    .sort(([a], [b]) => a - b)
    .map(([expiry, list]) => {
      const forward = list[0]!.forward;
      const time = years(expiry, now);
      const smile = list
        .filter((c) => c.call === c.strike >= forward)
        .sort((a, b) => a.strike - b.strike)
        .map((c) => ({
          strike: c.strike,
          iv: c.iv,
          delta: greeks(true, forward, c.strike, time, c.iv).delta,
        }));
      return { expiry, time, forward, contracts: list, smile };
    });
}

/** Interpolation linéaire ; `null` hors des points connus : rien n'est prolongé. */
export function between(points: readonly [number, number][], x: number): number | null {
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    if (x >= Math.min(a[0], b[0]) && x <= Math.max(a[0], b[0]))
      return a[0] === b[0] ? b[1] : a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
  }
  return null;
}
export const ivAt = (s: Slice, strike: number) =>
  between(
    s.smile.map((p) => [Math.log(p.strike), p.iv]),
    Math.log(strike),
  );
export const atm = (s: Slice) => ivAt(s, s.forward);

/** Volatilité à 25 % de delta de chaque côté, asymétrie et courbure du sourire. */
export function wings(s: Slice): { reversal: number; butterfly: number } | null {
  const points = s.smile.map((p): [number, number] => [p.delta, p.iv]);
  const [call, put, middle] = [between(points, 0.25), between(points, 0.75), atm(s)];
  if (call === null || put === null || middle === null) return null;
  return { reversal: call - put, butterfly: (call + put) / 2 - middle };
}
/** Un écart type à l'échéance, en %. */
export const expectedMove = (s: Slice) => {
  const iv = atm(s);
  return iv === null ? null : iv * Math.sqrt(s.time);
};

export const sum = (contracts: Contract[], value: (c: Contract) => number) =>
  contracts.reduce((n, c) => n + value(c), 0);
export const strikesOf = (contracts: Contract[]) =>
  [...new Set(contracts.map((c) => c.strike))].sort((a, b) => a - b);

/** Valeur payée aux acheteurs si l'échéance se règle à `price`. */
export function payout(contracts: Contract[], price: number): { calls: number; puts: number } {
  let [calls, puts] = [0, 0];
  for (const c of contracts)
    if (c.call) calls += c.open * Math.max(0, price - c.strike);
    else puts += c.open * Math.max(0, c.strike - price);
  return { calls, puts };
}
/** Prix d'exercice où les acheteurs reçoivent le moins. */
export function maxPain(contracts: Contract[]): number | null {
  if (!contracts.some((c) => c.open > 0)) return null;
  let [best, least] = [0, Infinity];
  for (const strike of strikesOf(contracts)) {
    const { calls, puts } = payout(contracts, strike);
    if (calls + puts < least) [best, least] = [strike, calls + puts];
  }
  return best;
}

/** Hypothèse sur la position des teneurs de marché : personne ne la publie. */
export const DEALERS = ["classic", "short", "flow"] as const;
export type Dealers = (typeof DEALERS)[number];
export interface Exposure {
  strike: number;
  expiry: number;
  call: boolean;
  /** Dollars à couvrir pour 1 % de prix. */
  gamma: number;
  delta: number;
  /** Dollars de delta pour un point de volatilité, et par jour. */
  vanna: number;
  charm: number;
}
/**
 * `net` : achats moins ventes des clients par contrat, pour l'hypothèse « flow ».
 * Les teneurs de marché portent alors l'inverse.
 */
export function exposures(
  contracts: Contract[],
  dealers: Dealers,
  net: ReadonlyMap<string, number>,
  now: number,
): Exposure[] {
  return contracts.map((c) => {
    const g = greeksOf(c, now);
    const held =
      dealers === "flow"
        ? -(net.get(c.name) ?? 0)
        : dealers === "short"
          ? -c.open
          : c.call
            ? c.open
            : -c.open;
    return {
      strike: c.strike,
      expiry: c.expiry,
      call: c.call,
      gamma: held * g.gamma * c.forward * c.forward * 0.01,
      delta: held * g.delta * c.forward,
      vanna: held * g.vanna * c.forward,
      charm: held * g.charm * c.forward,
    };
  });
}

/** Gamma net si le prix se déplaçait, la volatilité de chaque contrat restant la même. */
export function gammaProfile(
  contracts: Contract[],
  dealers: Dealers,
  net: ReadonlyMap<string, number>,
  now: number,
  moves: number[],
): number[] {
  const held = contracts.map((c) => ({
    strike: c.strike,
    forward: c.forward,
    root: (c.iv / 100) * Math.sqrt(years(c.expiry, now)),
    size:
      dealers === "flow"
        ? -(net.get(c.name) ?? 0)
        : dealers === "short" || !c.call
          ? -c.open
          : c.open,
  }));
  return moves.map((move) => {
    let total = 0;
    for (const h of held) {
      if (!h.size) continue;
      const forward = h.forward * (1 + move);
      const d1 = Math.log(forward / h.strike) / h.root + h.root / 2;
      total += (h.size * density(d1) * forward) / h.root;
    }
    return total * 0.01;
  });
}
/** Déplacement le plus proche de zéro où le profil change de signe. */
export function crossing(moves: number[], values: number[]): number | null {
  let best: number | null = null;
  for (let i = 1; i < moves.length; i++) {
    const [a, b] = [values[i - 1]!, values[i]!];
    if (a === b || a > 0 === b > 0) continue;
    const at = moves[i - 1]! + (a / (a - b)) * (moves[i]! - moves[i - 1]!);
    if (best === null || Math.abs(at) < Math.abs(best)) best = at;
  }
  return best;
}

/**
 * Sourire lissé : régression quadratique locale de la variance totale selon le
 * logarithme du prix d'exercice. Rend la volatilité totale et sa pente.
 */
function smooth(s: Slice): ((x: number) => { root: number; slope: number } | null) | null {
  const points = s.smile.map((p) => ({
    x: Math.log(p.strike / s.forward),
    w: (p.iv / 100) ** 2 * s.time,
  }));
  if (points.length < 5) return null;
  const middle = atm(s);
  if (middle === null) return null;
  const sigma = (middle / 100) * Math.sqrt(s.time);
  const [first, last] = [points[0]!.x, points.at(-1)!.x];
  return (x) => {
    if (x < first || x > last) return null;
    // La fenêtre s'élargit jusqu'à tenir cinq points.
    const far = points.map((p) => Math.abs(p.x - x)).sort((a, b) => a - b);
    const wide = Math.max(sigma * 0.6, far[Math.min(4, far.length - 1)]! * 1.2);
    const m = [0, 0, 0, 0, 0];
    const v = [0, 0, 0];
    for (const p of points) {
      const u = (p.x - x) / wide;
      const weight = Math.exp(-2 * u * u);
      for (let k = 0; k < 5; k++) m[k]! += weight * u ** k;
      for (let k = 0; k < 3; k++) v[k]! += weight * p.w * u ** k;
    }
    const [m0, m1, m2, m3, m4] = m as [number, number, number, number, number];
    const [v0, v1, v2] = v as [number, number, number];
    const det = m0 * (m2 * m4 - m3 * m3) - m1 * (m1 * m4 - m2 * m3) + m2 * (m1 * m3 - m2 * m2);
    if (Math.abs(det) < 1e-12) return null;
    const value =
      (v0 * (m2 * m4 - m3 * m3) - m1 * (v1 * m4 - v2 * m3) + m2 * (v1 * m3 - v2 * m2)) / det;
    const slope =
      (m0 * (v1 * m4 - v2 * m3) - v0 * (m1 * m4 - m2 * m3) + m2 * (m1 * v2 - m2 * v1)) / det;
    if (value <= 0) return null;
    const root = Math.sqrt(value);
    return { root, slope: slope / wide / (2 * root) };
  };
}
/**
 * Probabilité que le prix finisse au-dessus de chaque niveau, tirée de la pente des
 * prix d'options selon le prix d'exercice. `null` hors des prix d'exercice cotés.
 */
export function above(s: Slice, prices: number[]): (number | null)[] {
  const fit = smooth(s);
  return prices.map((price) => {
    const x = Math.log(price / s.forward);
    const v = fit?.(x);
    if (!v) return null;
    const d2 = -x / v.root - v.root / 2;
    return Math.min(1, Math.max(0, cumulative(d2) - density(d2) * v.slope));
  });
}

const deviation = (values: number[]) => {
  const mean = values.reduce((n, v) => n + v, 0) / values.length;
  return Math.sqrt(values.reduce((n, v) => n + (v - mean) ** 2, 0) / (values.length - 1));
};
/** Volatilité réalisée sur `days` jours, en % par an ; `null` tant que la fenêtre est incomplète. */
export function realised(closes: number[], days: number): (number | null)[] {
  const moves = closes.map((c, i) => (i ? Math.log(c / closes[i - 1]!) : 0));
  return closes.map((_, i) =>
    i < days ? null : deviation(moves.slice(i - days + 1, i + 1)) * Math.sqrt(365) * 100,
  );
}
export const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  const half = s.length >> 1;
  return s.length % 2 ? s[half]! : (s[half - 1]! + s[half]!) / 2;
};
/** Place de la dernière valeur entre le plus bas et le plus haut, et part des valeurs sous elle. */
export function rank(values: number[]): { rank: number; percentile: number } | null {
  const last = values.at(-1);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  if (last === undefined || high === low) return null;
  return {
    rank: (last - low) / (high - low),
    percentile: values.filter((v) => v < last).length / values.length,
  };
}
