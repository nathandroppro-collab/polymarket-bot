/** Calculs sans source de données : tout vient de ce que l'utilisateur saisit. */

const SQRT_2PI = Math.sqrt(2 * Math.PI);
export const density = (x: number) => Math.exp((-x * x) / 2) / SQRT_2PI;

/** Fonction de répartition normale : série près de zéro, fraction continue au loin. */
export function cumulative(x: number): number {
  const a = Math.abs(x);
  if (a > 38) return x > 0 ? 1 : 0;
  let tail: number;
  if (a < 3) {
    let term = a;
    let sum = a;
    for (let n = 1; Math.abs(term) > 1e-17 * sum; n++) {
      term *= (a * a) / (2 * n + 1);
      sum += term;
      if (sum === 0) break;
    }
    tail = 0.5 - sum * density(a);
  } else {
    let f = 0;
    for (let n = 120; n > 0; n--) f = n / (a + f);
    tail = density(a) / (a + f);
  }
  return x > 0 ? 1 - tail : tail;
}

export interface OptionInput {
  call: boolean;
  spot: number;
  strike: number;
  /** En années. */
  time: number;
  rate: number;
  yield: number;
  volatility: number;
}
export interface Greeks {
  price: number;
  delta: number;
  gamma: number;
  /** Par jour. */
  theta: number;
  /** Pour un point de volatilité. */
  vega: number;
  /** Pour un point de taux. */
  rho: number;
}
/** Black-Scholes-Merton, exercice européen, dividende continu. */
export function option(o: OptionInput): Greeks {
  const sign = o.call ? 1 : -1;
  const { spot: s, strike: k, time: t, rate: r, yield: q, volatility: v } = o;
  if (t <= 0 || v <= 0) {
    const value = Math.max(
      0,
      sign * (s * Math.exp(-q * Math.max(0, t)) - k * Math.exp(-r * Math.max(0, t))),
    );
    return { price: value, delta: value > 0 ? sign : 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
  }
  const root = v * Math.sqrt(t);
  const d1 = (Math.log(s / k) + (r - q + (v * v) / 2) * t) / root;
  const d2 = d1 - root;
  const [carry, discount] = [Math.exp(-q * t), Math.exp(-r * t)];
  const [n1, n2] = [cumulative(sign * d1), cumulative(sign * d2)];
  const time =
    (-s * carry * density(d1) * v) / (2 * Math.sqrt(t)) -
    sign * r * k * discount * n2 +
    sign * q * s * carry * n1;
  return {
    price: sign * (s * carry * n1 - k * discount * n2),
    delta: sign * carry * n1,
    gamma: (carry * density(d1)) / (s * root),
    theta: time / 365,
    vega: (s * carry * density(d1) * Math.sqrt(t)) / 100,
    rho: (sign * k * t * discount * n2) / 100,
  };
}

export interface Leg {
  kind: "call" | "put" | "stock";
  /** Négative : vendue. */
  quantity: number;
  strike: number;
  /** Prix payé ou reçu, par unité. */
  premium: number;
  volatility: number;
}
export interface Setting {
  spot: number;
  days: number;
  rate: number;
  yield: number;
  multiplier: number;
}
/** Gain d'une stratégie si le sous-jacent vaut `price` quand il reste `days` jours. */
export function profit(legs: readonly Leg[], price: number, days: number, m: Setting): number {
  return legs.reduce((sum, l) => {
    const value =
      l.kind === "stock"
        ? price
        : option({
            call: l.kind === "call",
            spot: price,
            strike: l.strike,
            time: days / 365,
            rate: m.rate,
            yield: m.yield,
            volatility: l.volatility,
          }).price;
    return sum + l.quantity * m.multiplier * (value - l.premium);
  }, 0);
}
export interface Outcome {
  breakevens: number[];
  /** `Infinity` et `-Infinity` : sans limite. */
  best: number;
  worst: number;
  /** Probabilité neutre au risque de finir en gain ; `null` sans option. */
  chance: number | null;
}
/** À l'échéance, le gain est une ligne brisée : ses extrêmes sont aux strikes et aux bords. */
export function outcome(legs: readonly Leg[], m: Setting): Outcome {
  const at = (p: number) => profit(legs, p, 0, m);
  const knots = [0, ...new Set(legs.filter((l) => l.kind !== "stock").map((l) => l.strike))].sort(
    (a, b) => a - b,
  );
  const far = Math.max(...knots, m.spot) * 2;
  const slope = legs.reduce((n, l) => n + (l.kind === "put" ? 0 : l.quantity * m.multiplier), 0);
  const values = [...knots, far].map(at);
  const breakevens: number[] = [];
  const points = [...knots, far];
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [values[i - 1]!, values[i]!];
    if (a === 0 && (i === 1 || breakevens.at(-1) !== points[i - 1])) {
      if (b !== 0 || (i > 1 && values[i - 2] !== 0)) breakevens.push(points[i - 1]!);
    } else if (a * b < 0)
      breakevens.push(points[i - 1]! + ((points[i]! - points[i - 1]!) * a) / (a - b));
  }
  const last = values.at(-1)!;
  if (slope !== 0 && last * slope < 0) breakevens.push(far - last / slope);
  const options = legs.filter((l) => l.kind !== "stock");
  let chance: number | null = null;
  if (options.length && m.days > 0) {
    const v = options.reduce((n, l) => n + l.volatility, 0) / options.length;
    const t = m.days / 365;
    const below = (p: number) =>
      p <= 0
        ? 0
        : cumulative(
            (Math.log(p / m.spot) - (m.rate - m.yield - (v * v) / 2) * t) / (v * Math.sqrt(t)),
          );
    const cuts = [0, ...breakevens.filter((b) => b > 0), Infinity];
    chance = 0;
    for (let i = 1; i < cuts.length; i++) {
      const [a, b] = [cuts[i - 1]!, cuts[i]!];
      const middle = b === Infinity ? a * 2 + m.spot : (a + b) / 2;
      if (at(middle) > 0) chance += (b === Infinity ? 1 : below(b)) - below(a);
    }
  }
  return {
    breakevens,
    best: slope > 0 ? Infinity : Math.max(...values),
    worst: slope < 0 ? -Infinity : Math.min(...values),
    chance,
  };
}

export interface Bond {
  face: number;
  /** Taux annuels, en proportion. */
  coupon: number;
  yield: number;
  years: number;
  /** Coupons par an. */
  frequency: number;
}
export interface Flow {
  time: number;
  amount: number;
  present: number;
}
/** Obligation à taux fixe évaluée un jour de coupon, rendement composé à la fréquence du coupon. */
export function bond(b: Bond) {
  const count = Math.max(1, Math.round(b.years * b.frequency));
  const period = b.yield / b.frequency;
  const flows: Flow[] = Array.from({ length: count }, (_, i) => {
    const amount = (b.face * b.coupon) / b.frequency + (i === count - 1 ? b.face : 0);
    return { time: (i + 1) / b.frequency, amount, present: amount / (1 + period) ** (i + 1) };
  });
  const price = flows.reduce((n, f) => n + f.present, 0);
  const macaulay = flows.reduce((n, f) => n + f.time * f.present, 0) / price;
  const modified = macaulay / (1 + period);
  const convexity =
    flows.reduce((n, f) => n + f.present * f.time * (f.time + 1 / b.frequency), 0) /
    (price * (1 + period) ** 2);
  return { price, macaulay, modified, convexity, dv01: modified * price * 0.0001, flows };
}
/** Rendement qui donne ce prix, par dichotomie ; `null` si aucun entre −50 % et 1 000 %. */
export function bondYield(b: Omit<Bond, "yield">, price: number): number | null {
  let [low, high] = [-0.5, 10];
  const at = (y: number) => bond({ ...b, yield: y }).price - price;
  if (!(at(low) > 0 && at(high) < 0)) return null;
  for (let i = 0; i < 100; i++) {
    const middle = (low + high) / 2;
    if (at(middle) > 0) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

export interface Dcf {
  /** Flux de trésorerie disponible de l'année écoulée. */
  flow: number;
  growth: number;
  years: number;
  terminal: number;
  discount: number;
  netDebt: number;
  shares: number;
}
/** Croissance constante, puis rente perpétuelle croissante. `null` si le taux ne dépasse pas la croissance finale. */
export function dcf(d: Dcf) {
  if (d.discount <= d.terminal || d.shares <= 0) return null;
  const flows = Array.from({ length: Math.max(1, Math.round(d.years)) }, (_, i) => {
    const amount = d.flow * (1 + d.growth) ** (i + 1);
    return { time: i + 1, amount, present: amount / (1 + d.discount) ** (i + 1) };
  });
  const last = flows.at(-1)!;
  const end = (last.amount * (1 + d.terminal)) / (d.discount - d.terminal);
  const terminal = end / (1 + d.discount) ** last.time;
  const near = flows.reduce((n, f) => n + f.present, 0);
  const enterprise = near + terminal;
  const equity = enterprise - d.netDebt;
  return { flows, near, terminal, enterprise, equity, perShare: equity / d.shares };
}

/** Croissance qui donne ce cours, toutes les autres hypothèses gardées ; `null` : aucune. */
export function impliedGrowth(d: Dcf, price: number): number | null {
  const at = (growth: number) => dcf({ ...d, growth })?.perShare ?? null;
  let [low, high] = [-0.9, 2];
  const ends = [at(low), at(high)];
  if (ends[0] == null || ends[1] == null || d.flow <= 0) return null;
  if (price < ends[0] || price > ends[1]) return null;
  for (let i = 0; i < 60; i++) {
    const middle = (low + high) / 2;
    if (at(middle)! < price) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

export interface Risk {
  capital: number;
  /** Part du capital risquée, en proportion. */
  risk: number;
  entry: number;
  stop: number;
  target: number;
  /** Gain pour un mouvement de 1 du prix, par unité. */
  pointValue: number;
  /** Plus petite quantité négociable. */
  step: number;
  /** Frais aller-retour par unité. */
  fees: number;
}
/** Quantité arrondie vers le bas : le risque choisi n'est jamais dépassé. */
export function size(r: Risk) {
  const loss = Math.abs(r.entry - r.stop) * r.pointValue + r.fees;
  if (!(loss > 0 && r.step > 0) || r.entry === r.stop) return null;
  const allowed = r.capital * r.risk;
  const quantity = Math.floor(allowed / loss / r.step + 1e-9) * r.step;
  const long = r.entry > r.stop;
  const gain = ((r.target - r.entry) * (long ? 1 : -1) * r.pointValue - r.fees) * quantity;
  return {
    long,
    quantity,
    loss: loss * quantity,
    gain,
    ratio: gain / (loss * quantity || NaN),
    exposure: quantity * r.entry * r.pointValue,
    leverage: (quantity * r.entry * r.pointValue) / r.capital,
  };
}

export interface Trade {
  long: boolean;
  entry: number;
  exit: number;
  quantity: number;
  /** 0 : sans stop, donc sans R. */
  stop: number;
  fees: number;
}
export const tradeResult = (t: Trade) =>
  (t.exit - t.entry) * (t.long ? 1 : -1) * t.quantity - t.fees;
export function tradeR(t: Trade): number | null {
  const risk = Math.abs(t.entry - t.stop) * t.quantity;
  return t.stop > 0 && risk > 0 ? tradeResult(t) / risk : null;
}
/** Statistiques d'une suite de trades, du plus ancien au plus récent. */
export function statistics(trades: readonly Trade[]) {
  const results = trades.map(tradeResult);
  const wins = results.filter((x) => x > 0);
  const losses = results.filter((x) => x < 0);
  const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
  const curve: number[] = [];
  let [total, peak, drawdown] = [0, 0, 0];
  for (const r of results) {
    total += r;
    curve.push(total);
    peak = Math.max(peak, total);
    drawdown = Math.max(drawdown, peak - total);
  }
  const ratios = trades.map(tradeR).filter((r): r is number => r !== null);
  const mean = (v: number[]) => (v.length ? sum(v) / v.length : null);
  return {
    count: trades.length,
    total,
    winRate: results.length ? wins.length / results.length : null,
    factor: losses.length ? sum(wins) / -sum(losses) : null,
    expectancy: mean(results),
    averageR: mean(ratios),
    averageWin: mean(wins),
    averageLoss: mean(losses),
    drawdown,
    curve,
  };
}
