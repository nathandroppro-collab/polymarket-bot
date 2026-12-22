/** Lecture des transactions d'options : exécutions réunies en ordres, stratégies reconnues. */
import { greeks, years } from "./math";
import type { Print } from "./source";

export interface Leg {
  name: string;
  expiry: number;
  strike: number;
  call: boolean;
  bought: boolean;
  amount: number;
  /** Prix moyen, en monnaie de base. */
  price: number;
  iv: number;
}
export const SHAPES = [
  "single",
  "callSpread",
  "putSpread",
  "straddle",
  "strangle",
  "riskReversal",
  "calendar",
  "diagonal",
  "ratio",
  "butterfly",
  "condor",
  "ironButterfly",
  "ironCondor",
  "custom",
] as const;
export type Shape = (typeof SHAPES)[number];
/** Bloc négocié à part, stratégie du carnet, liquidation forcée, ordre en plusieurs exécutions, exécution seule. */
export type Origin = "block" | "combo" | "liquidation" | "burst" | "single";
export interface Deal {
  /** Numéro de la première exécution : ne change plus. */
  id: number;
  ms: number;
  origin: Origin;
  shape: Shape;
  legs: Leg[];
  executions: number;
  /** Dollars payés et reçus, toutes jambes additionnées. */
  premium: number;
  /** Dollars payés moins dollars reçus. */
  net: number;
  /** Exposition prise, en dollars. */
  delta: number;
  /** Dollars gagnés pour un point de volatilité. */
  vega: number;
  /** Écart moyen avec le prix de référence, en % ; positif : payé plus cher. */
  edge: number;
}

/** Deux exécutions du même contrat dans le même sens, à moins d'une demi-seconde : un seul ordre. */
const BURST_MS = 500;

export function deals(prints: readonly Print[]): Deal[] {
  const out: Deal[] = [];
  const groups = new Map<string, Print[]>();
  const open = new Map<string, Print[]>();
  const all: Print[][] = [];
  for (const p of prints) {
    if (p.group) {
      const list = groups.get(p.group);
      if (list) list.push(p);
      else {
        const first = [p];
        groups.set(p.group, first);
        all.push(first);
      }
      continue;
    }
    const key = `${p.name}|${p.bought}|${p.liquidation}`;
    const list = open.get(key);
    if (list && p.ms - list.at(-1)!.ms <= BURST_MS) list.push(p);
    else {
      const first = [p];
      open.set(key, first);
      all.push(first);
    }
  }
  for (const list of all) out.push(deal(list));
  return out;
}

function deal(prints: Print[]): Deal {
  const first = prints[0]!;
  const legs = new Map<string, Leg>();
  let [premium, net, delta, vega, reference] = [0, 0, 0, 0, 0];
  for (const p of prints) {
    const sign = p.bought ? 1 : -1;
    const value = p.price * p.amount * p.index;
    premium += value;
    net += sign * value;
    reference += sign * (p.price - p.mark) * p.amount * p.index;
    if (p.iv > 0) {
      const g = greeks(p.call, p.index, p.strike, years(p.expiry, p.ms), p.iv);
      delta += sign * g.delta * p.amount * p.index;
      vega += sign * g.vega * p.amount;
    } else {
      // Sans volatilité publiée, l'option vaut sa valeur intrinsèque : elle suit le prix, ou rien.
      const inside = p.call ? p.index > p.strike : p.index < p.strike;
      delta += inside ? sign * (p.call ? 1 : -1) * p.amount * p.index : 0;
    }
    const key = `${p.name}|${p.bought}`;
    const leg = legs.get(key);
    if (leg) {
      const total = leg.amount + p.amount;
      leg.price = (leg.price * leg.amount + p.price * p.amount) / total;
      leg.iv = (leg.iv * leg.amount + p.iv * p.amount) / total;
      leg.amount = total;
    } else {
      const { name, expiry, strike, call, bought, amount, price, iv } = p;
      legs.set(key, { name, expiry, strike, call, bought, amount, price, iv });
    }
  }
  const sorted = [...legs.values()].sort(
    (a, b) => a.expiry - b.expiry || a.strike - b.strike || Number(b.call) - Number(a.call),
  );
  return {
    id: first.order,
    ms: first.ms,
    origin: first.block
      ? "block"
      : first.group
        ? "combo"
        : first.liquidation
          ? "liquidation"
          : prints.length > 1
            ? "burst"
            : "single",
    shape: shape(sorted),
    legs: sorted,
    executions: prints.length,
    premium,
    net,
    delta,
    vega,
    edge: premium > 0 ? (reference / premium) * 100 : 0,
  };
}

/** Nom usuel de la stratégie, d'après ses jambes triées. */
export function shape(legs: readonly Leg[]): Shape {
  const [a, b, c, d] = legs;
  if (!a) return "custom";
  if (legs.length === 1) return "single";
  const equal = legs.every((l) => Math.abs(l.amount - a.amount) < 1e-9);
  if (legs.length === 2 && b) {
    const opposite = a.bought !== b.bought;
    if (a.expiry !== b.expiry) {
      if (!opposite || a.call !== b.call || !equal) return "custom";
      return a.strike === b.strike ? "calendar" : "diagonal";
    }
    if (a.call === b.call) {
      if (!opposite) return "custom";
      return equal ? (a.call ? "callSpread" : "putSpread") : "ratio";
    }
    if (!equal) return "custom";
    if (opposite) return a.strike === b.strike ? "custom" : "riskReversal";
    return a.strike === b.strike ? "straddle" : "strangle";
  }
  if (legs.some((l) => l.expiry !== a.expiry)) return "custom";
  if (legs.length === 3 && b && c) {
    const same = a.call === b.call && b.call === c.call;
    const wings = a.bought === c.bought && a.bought !== b.bought;
    const twice = a.amount === c.amount && Math.abs(b.amount - 2 * a.amount) < 1e-9;
    return same && wings && twice ? "butterfly" : "custom";
  }
  if (legs.length === 4 && b && c && d && equal) {
    const outside = a.bought === d.bought && b.bought === c.bought && a.bought !== b.bought;
    if (!outside) return "custom";
    if (legs.every((l) => l.call === a.call)) return "condor";
    const sides = [a, b, c, d];
    const [puts, calls] = [sides.filter((l) => !l.call), sides.filter((l) => l.call)];
    if (puts.length !== 2 || a.call || !d.call) return "custom";
    return puts[1]!.strike === calls[0]!.strike ? "ironButterfly" : "ironCondor";
  }
  return "custom";
}

export interface Filter {
  origin: "all" | Origin;
  type: "all" | "call" | "put";
  side: "all" | "bought" | "sold";
  /** Durée restante la plus longue, en jours ; 0 : toutes. */
  within: number;
  /** Prime la plus petite, en dollars. */
  least: number;
}
export function matches(d: Deal, f: Filter): boolean {
  return (
    d.premium >= f.least &&
    (f.origin === "all" || d.origin === f.origin) &&
    (!f.within || d.legs.every((l) => l.expiry - d.ms <= f.within * 86_400_000)) &&
    d.legs.some(
      (l) =>
        (f.type === "all" || l.call === (f.type === "call")) &&
        (f.side === "all" || l.bought === (f.side === "bought")),
    )
  );
}

export interface Totals {
  callsBought: number;
  callsSold: number;
  putsBought: number;
  putsSold: number;
  delta: number;
  vega: number;
  premium: number;
}
export function totals(list: readonly Deal[]): Totals {
  const t = {
    callsBought: 0,
    callsSold: 0,
    putsBought: 0,
    putsSold: 0,
    delta: 0,
    vega: 0,
    premium: 0,
  };
  for (const d of list) {
    t.delta += d.delta;
    t.vega += d.vega;
    t.premium += d.premium;
    // La prime de chaque jambe, répartie selon sa part dans le total de la transaction.
    const whole = d.legs.reduce((n, l) => n + l.price * l.amount, 0) || 1;
    for (const l of d.legs) {
      const value = (d.premium * l.price * l.amount) / whole;
      if (l.call) t[l.bought ? "callsBought" : "callsSold"] += value;
      else t[l.bought ? "putsBought" : "putsSold"] += value;
    }
  }
  return t;
}

/** Achats moins ventes par contrat, pour l'hypothèse « d'après le flux ». */
export function netByContract(prints: readonly Print[]): Map<string, number> {
  const net = new Map<string, number>();
  for (const p of prints)
    net.set(p.name, (net.get(p.name) ?? 0) + (p.bought ? p.amount : -p.amount));
  return net;
}
