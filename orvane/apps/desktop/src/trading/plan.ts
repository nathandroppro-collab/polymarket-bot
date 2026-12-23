import type { Exits, Fee, Kind, Side } from "./model";

/** Un niveau saisi en prix, en % du prix d'entrée, ou en multiples du risque. */
export interface Level {
  unit: "price" | "percent" | "multiple";
  value: number;
}
export interface Plan {
  side: Side;
  kind: Kind | "oco";
  /** 0 : le meilleur prix du moment. */
  limit: number;
  stop: number;
  /** Distance d'un stop suiveur, en % du cours. */
  trail: number;
  /** Stop de protection, posé à l'exécution. */
  guard: Level | null;
  /** Il suit le cours à sa distance de départ. */
  follows: boolean;
  /** Il passe au prix d'entrée après ce gain, en multiples du risque ; 0 : jamais. */
  breakEven: number;
  targets: (Level & { share: number })[];
  postOnly: boolean;
  reduceOnly: boolean;
}

const tidy = (v: number, tick: number) => Number((Math.round(v / tick) * tick).toPrecision(12));

export interface Priced {
  /** Prix d'entrée prévu. */
  entry: number;
  limit: number | null;
  stop: number | null;
  trail: number | null;
  exits: Exits | null;
}
/** Prix de chaque élément du plan, au tick près. `best` : meilleur prix d'en face. */
export function price(p: Plan, best: number, tick: number): Priced {
  const way = p.side === "buy" ? 1 : -1;
  const waits = p.kind === "stop" || p.kind === "stopLimit";
  const limited = p.kind === "limit" || p.kind === "stopLimit" || p.kind === "oco";
  const limit = limited ? tidy(p.limit || best, tick) : null;
  const stop = waits || p.kind === "oco" ? tidy(p.stop || best, tick) : null;
  const entry = (p.kind === "stop" ? stop : limit) ?? best;
  const trail = p.kind === "trailing" ? Math.max(tick, tidy((best * p.trail) / 100, tick)) : null;
  // Deux ordres liés sont déjà des sorties, ou des entrées de sens contraires.
  if (p.kind === "oco" || p.reduceOnly) return { entry, limit, stop, trail, exits: null };
  const at = (l: Level, sign: number, risk: number) =>
    tidy(
      l.unit === "price"
        ? l.value
        : l.unit === "percent"
          ? entry * (1 + (sign * way * l.value) / 100)
          : entry + sign * way * l.value * risk,
      tick,
    );
  const guard = p.guard && at(p.guard, -1, 0);
  const risk = guard === null ? 0 : Math.abs(entry - guard);
  const targets = p.targets.map((t) => ({ price: at(t, 1, risk), share: t.share }));
  const moves = guard !== null && p.breakEven > 0;
  const exits: Exits = {
    stop: guard,
    trail: guard !== null && p.follows ? Math.max(tick, tidy(risk, tick)) : null,
    breakEven: moves ? tidy(entry + way * p.breakEven * risk, tick) : null,
    targets,
  };
  return { entry, limit, stop, trail, exits: guard === null && !targets.length ? null : exits };
}

export interface Outlook {
  amount: number;
  /** Entrée et sortie, si le stop ou les objectifs sont touchés. */
  fees: number;
  /** Perte au stop, et gain si tous les objectifs sont touchés, frais compris. */
  loss: number | null;
  gain: number | null;
  /** Gain divisé par perte. */
  ratio: number | null;
  /** Cours auquel les frais sont remboursés. */
  even: number;
}
/** Ce que l'ordre engage. Les objectifs sont des ordres au repos ; l'entrée au marché, non. */
export function outlook(p: Plan, x: Priced, qty: number, fee: Fee): Outlook {
  const way = p.side === "buy" ? 1 : -1;
  const rate = (v: number) => v / 100;
  const enter = rate(p.kind === "limit" && p.postOnly ? fee.maker : fee.taker);
  const cost = x.entry * qty * enter;
  const stop = x.exits?.stop ?? null;
  const loss =
    stop === null ? null : Math.abs(x.entry - stop) * qty + cost + stop * qty * rate(fee.taker);
  const targets = x.exits?.targets ?? [];
  const gain = targets.length
    ? targets.reduce(
        (n, t) => n + qty * t.share * (way * (t.price - x.entry) - t.price * rate(fee.maker)),
        0,
      ) -
      cost * targets.reduce((n, t) => n + t.share, 0)
    : null;
  return {
    amount: x.entry * qty,
    fees: cost + x.entry * qty * rate(fee.taker),
    loss,
    gain,
    ratio: loss && gain !== null ? gain / loss : null,
    even: x.entry * (1 + way * (enter + rate(fee.taker))),
  };
}
