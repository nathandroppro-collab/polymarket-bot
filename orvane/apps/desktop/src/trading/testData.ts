/**
 * Compte fabriqué pour tester l'interface, avec « ?donnees-de-test » dans l'adresse. Il suit des
 * règles simples ; celles du vrai compte simulé sont dans `crates/execution`.
 */
import { bestOf } from "../market/testData";
import { replayMs } from "../replay/testData";
import type {
  Action,
  Costs,
  Entry,
  Execution,
  Finished,
  Held,
  NewOrder,
  RawAccount,
  Round,
  Run,
  Settings,
  Side,
  Working,
} from "./model";
import { feeOf } from "./model";

const HOUR = 3_600_000;
function noise(n: number): number {
  const x = Math.sin(n * 37.719 + 9.13) * 43758.5453;
  return x - Math.floor(x);
}
/** `[marché, achat, heures depuis l'ouverture, risque en %, multiple du risque, quantité]`. */
const PAST = [
  ["BTCUSDT", true, 52, 0.9, 1.6, 0.04],
  ["ETHUSDT", false, 47, 1.1, -1, 0.9],
  ["XAU-USDT-SWAP", true, 44, 0.5, 2.1, 0.6],
  ["BTCUSDT", true, 38, 0.8, -1, 0.05],
  ["SOLUSDT", true, 33, 1.6, 1.2, 9],
  ["BTCUSDT", false, 29, 0.7, 0.8, 0.05],
  ["xyz:SP500", true, 26, 0.4, 1.4, 0.4],
  ["ETHUSDT", true, 22, 1.2, -1, 1.1],
  ["BTCUSDT", true, 17, 0.9, 2.4, 0.04],
  ["XAU-USDT-SWAP", false, 13, 0.4, -0.4, 0.7],
  ["SOLUSDT", false, 9, 1.5, 1.1, 8],
  ["BTCUSDT", true, 5, 0.8, 1.3, 0.05],
] as const;

/** Un compte ; `timeOf` : son heure. Avec un passé, il a déjà servi. */
function create(timeOf: () => number, hasPast: boolean) {
  const start = timeOf();
  let settings: Settings = {
    capital: 10_000,
    latencyMs: 100,
    fees: {
      binance: { maker: 0.1, taker: 0.1 },
      okx: { maker: 0.02, taker: 0.05 },
      hyperliquid: { maker: 0.015, taker: 0.045 },
      markets: { maker: 0.03, taker: 0.09 },
    },
    borrow: 10,
    limits: { dailyLoss: 300, closes: true, order: 20_000, exposure: 3, perSecond: 5 },
  };
  let cash = settings.capital;
  let dayStart = cash;
  let rank = 0;
  let next = 1;
  let lock: RawAccount["lock"] = null;
  let positions: Held[] = [];
  let orders: Working[] = [];
  let algos: Run[] = [];
  let executions: Execution[] = [];
  let finished: Finished[] = [];
  let rounds: Round[] = [];
  let entries: Entry[] = [];
  const keys = new Map<string, number[]>();
  /** Ce qu'un ordre en cours a coûté, et les cours de sa décision et de son arrivée. */
  const spent = new Map<number, { cost: number; fees: number; decided: number; arrived: number }>();
  const plans = new Map<number, NonNullable<NewOrder["exits"]>>();

  const best = (symbol: string) => {
    const found = bestOf(symbol);
    if (!found) throw new Error("ORDER_MARKET");
    return found;
  };
  const round = (v: number, digits: number) => Number(v.toFixed(digits));
  function note(code: string, ms: number, more: Partial<Entry> = {}): void {
    rank += 1;
    entries.push({ rank, ms, code, ...more });
  }

  function settle(symbol: string, side: Side, price: number, qty: number, fee: number, ms: number) {
    const way = side === "buy" ? 1 : -1;
    const { priceDigits, qtyDigits } = best(symbol);
    let p = positions.find((x) => x.symbol === symbol);
    cash -= fee;
    let opens = qty;
    if (p && Math.sign(p.qty) === -way) {
      const closes = Math.min(qty, Math.abs(p.qty));
      opens = round(qty - closes, qtyDigits);
      const gain = (price - p.entry) * closes * Math.sign(p.qty);
      cash += gain;
      p.fees += fee;
      const whole = Math.abs(p.qty);
      p.qty = round(p.qty + way * closes, qtyDigits);
      if (!p.qty) {
        rank += 1;
        const long = way < 0;
        rounds.push({
          ...{ rank, symbol, long, openedMs: p.openedMs, closedMs: ms, qty: whole },
          ...{ entry: p.entry, exit: price, stop: p.firstStop, fees: p.fees, carry: 0 },
          ...{ result: gain - p.fees, worst: p.worst, best: p.best, estimated: false },
        });
        positions = positions.filter((x) => x !== p);
        p = undefined;
      }
    }
    if (!opens) return;
    if (!p) {
      p = {
        ...{ symbol, qty: 0, entry: price, mark: price, gain: 0, amount: 0, openedMs: ms },
        ...{ stop: null, firstStop: null, worst: price, best: price, fees: 0, carry: 0 },
        ...{ priceDigits, qtyDigits, isCut: false },
      };
      positions.push(p);
    }
    const held = Math.abs(p.qty);
    p.entry = (p.entry * held + price * opens) / (held + opens);
    p.qty = round(p.qty + way * opens, qtyDigits);
    p.fees += fee;
  }

  function end(o: Working, why: Finished["end"], ms: number): void {
    orders = orders.filter((x) => x !== o);
    const c = spent.get(o.id)!;
    rank += 1;
    finished.push({
      ...{ rank, id: o.id, symbol: o.symbol, side: o.side, kind: o.kind, origin: o.origin },
      ...{ end: why, sentMs: o.sentMs, arrivedMs: o.sentMs + settings.latencyMs, doneMs: ms },
      ...{ qty: o.qty, filled: o.filled, passive: o.kind === "limit" ? 1 : 0 },
      ...{ limit: o.limit, stop: o.stop, decided: c.decided, arrived: c.arrived },
      touch: c.arrived * (1 + (o.side === "buy" ? 1 : -1) * 0.00001),
      average: o.filled ? c.cost / o.filled : null,
      fees: c.fees,
    });
    if (why !== "filled") note("ended", ms, { order: o.id, symbol: o.symbol, detail: why });
  }
  function fill(o: Working, price: number, ms: number): void {
    const held = positions.find((p) => p.symbol === o.symbol)?.qty ?? 0;
    const room = Math.sign(held) === (o.side === "buy" ? -1 : 1) ? Math.abs(held) : 0;
    const qty = o.reduceOnly ? Math.min(o.qty - o.filled, room) : o.qty - o.filled;
    if (!qty) {
      end(o, "noPosition", ms);
      return;
    }
    const rate = feeOf(settings, o.symbol);
    const maker = o.kind === "limit";
    const fee = (price * qty * (maker ? rate.maker : rate.taker)) / 100;
    settle(o.symbol, o.side, price, qty, fee, ms);
    o.filled = o.qty;
    const c = spent.get(o.id)!;
    c.cost += price * qty;
    c.fees += fee;
    rank += 1;
    const { symbol, side } = o;
    executions.push({
      rank,
      order: o.id,
      symbol,
      side,
      ms,
      price,
      qty,
      fee,
      maker,
      estimated: false,
    });
    note("filled", ms, {
      ...{ order: o.id, symbol, price, qty: qty * (side === "buy" ? 1 : -1), amount: fee },
    });
    end(o, "filled", ms);
    for (const other of orders.filter((x) => o.group !== null && x.group === o.group)) {
      if (o.role === "target" && other.role === "target") continue;
      if (other.role === "protection") other.qty = round(other.qty - qty, other.qtyDigits);
      if (other.role !== "protection" || other.qty <= 0) end(other, "replaced", ms);
    }
    const exits = plans.get(o.id);
    if (exits) {
      const back = side === "buy" ? "sell" : "buy";
      const group = next++;
      const p = positions.find((x) => x.symbol === symbol);
      if (exits.stop !== null) {
        add({ key: "", symbol, side: back, kind: "stop", qty, stop: exits.stop }, ms, {
          ...{ group, role: "protection", reduceOnly: true, origin: "exit", stage: "working" },
          breakEven: exits.breakEven,
        });
        if (p) p.firstStop ??= exits.stop;
      }
      for (const t of exits.targets)
        add(
          { key: "", symbol, side: back, kind: "limit", qty: qty * t.share, limit: t.price },
          ms,
          {
            group,
            role: "target",
            reduceOnly: true,
            origin: "exit",
            stage: "working",
          },
        );
    }
    if (!positions.some((x) => x.symbol === symbol))
      for (const x of orders.filter((y) => y.symbol === symbol && y.reduceOnly))
        end(x, "noPosition", ms);
  }

  function add(o: NewOrder, ms: number, more: Partial<Working> = {}): Working {
    const { bid, ask, priceDigits, qtyDigits } = best(o.symbol);
    const made: Working = {
      ...{ id: next++, symbol: o.symbol, side: o.side, kind: o.kind, origin: o.origin ?? "ticket" },
      ...{ role: "plain", stage: "sent", qty: round(o.qty, qtyDigits), filled: 0 },
      ...{ limit: o.limit ?? null, stop: o.stop ?? null, trail: o.trail ?? null, breakEven: null },
      ...{ reduceOnly: o.reduceOnly ?? false, triggered: false, group: null, sentMs: ms },
      ahead: o.kind === "limit" ? round(1.2 + 3 * noise(next), qtyDigits) : null,
      exits: [o.exits?.stop, ...(o.exits?.targets.map((t) => t.price) ?? [])].filter(
        (v): v is number => typeof v === "number",
      ),
      ...{ priceDigits, qtyDigits },
      ...more,
    };
    orders.push(made);
    const middle = (bid + ask) / 2;
    spent.set(made.id, { cost: 0, fees: 0, decided: middle, arrived: middle });
    if (o.exits) plans.set(made.id, o.exits);
    note("sent", ms, {
      ...{ order: made.id, symbol: o.symbol, qty: made.qty * (o.side === "buy" ? 1 : -1) },
      ...((o.limit ?? o.stop) && { price: (o.limit ?? o.stop)! }),
    });
    return made;
  }

  /** Fait avancer le compte jusqu'à maintenant. */
  function step(): void {
    const now = timeOf();
    for (const o of [...orders]) {
      if (o.stage !== "working" && now - o.sentMs < settings.latencyMs) continue;
      o.stage = "working";
      const { bid, ask } = best(o.symbol);
      const at = o.side === "buy" ? ask : bid;
      const reaches = (a: number, b: number) => (o.side === "buy" ? a >= b : a <= b);
      if (o.kind === "market") fill(o, at, now);
      else if (o.kind === "limit" && reaches(o.limit!, at)) fill(o, o.limit!, now);
      else if (o.kind === "trailing") {
        const wanted = o.side === "sell" ? bid - o.trail! : ask + o.trail!;
        o.stop = o.stop === null || reaches(o.stop, wanted) ? wanted : o.stop;
        if (reaches(at, o.stop)) fill(o, at, now);
      } else if (o.kind !== "limit" && reaches(at, o.stop!)) fill(o, at, now);
    }
    for (const p of positions) {
      const { bid, ask } = best(p.symbol);
      p.mark = p.qty > 0 ? bid : ask;
      p.gain = (p.mark - p.entry) * p.qty;
      p.amount = Math.abs(p.qty) * p.mark;
      const [low, high] = [Math.min(p.worst, p.best, p.mark), Math.max(p.worst, p.best, p.mark)];
      [p.worst, p.best] = p.qty > 0 ? [low, high] : [high, low];
      p.stop = orders.find((o) => o.symbol === p.symbol && o.reduceOnly && o.stop)?.stop ?? null;
    }
    for (const a of algos) {
      if (a.phase !== "running" || a.endMs === null) continue;
      const share = a.plan.findLast(([ms]) => ms <= now)?.[1] ?? 0;
      const wanted = round(a.qty * share, a.qtyDigits);
      if (wanted <= a.filled) continue;
      const { bid, ask } = best(a.symbol);
      const price = a.side === "buy" ? ask : bid;
      a.average = ((a.average ?? 0) * a.filled + price * (wanted - a.filled)) / wanted;
      a.vwap = (bid + ask) / 2;
      a.filled = wanted;
      a.track.push([now, a.filled / a.qty]);
      if (a.filled >= a.qty) a.phase = "done";
    }
    if (lock?.untilMs && lock.untilMs <= now) lock = null;
  }

  function account(after: number): RawAccount {
    step();
    const open = positions.reduce((n, p) => n + p.gain, 0);
    const since = <T extends { rank: number }>(list: T[]) => list.filter((l) => l.rank > after);
    return structuredClone({
      ...{ rank, settings, cash, equity: cash + open, open, day: cash + open - dayStart },
      exposure: positions.reduce((n, p) => n + p.amount, 0),
      ...{ lock, positions, orders, algos },
      executions: since(executions),
      finished: since(finished),
      rounds: since(rounds),
      entries: since(entries),
    });
  }

  function refuse(code: string): never {
    note("refused", timeOf(), { detail: code });
    throw new Error(code);
  }
  function trade(a: Action): number[] {
    const now = timeOf();
    step();
    const find = (id: number) => orders.find((o) => o.id === id) ?? refuse("ORDER_UNKNOWN");
    const held = (symbol: string) =>
      positions.find((p) => p.symbol === symbol) ?? refuse("ORDER_POSITION");
    switch (a.kind) {
      case "submit": {
        const known = keys.get(a.orders[0]!.key);
        if (known) return known;
        for (const o of a.orders) {
          const { ask, step: least } = best(o.symbol);
          if (!(o.qty >= least)) refuse("ORDER_QUANTITY");
          const room = positions.find((p) => p.symbol === o.symbol)?.qty ?? 0;
          const closes = Math.sign(room) === (o.side === "buy" ? -1 : 1) && Math.abs(room) >= o.qty;
          if (closes || o.reduceOnly) continue;
          if (lock) refuse("ORDER_LOCKED");
          const amount = o.qty * (o.limit ?? o.stop ?? ask);
          if (amount < 5) refuse("ORDER_SMALL");
          if (amount > settings.limits.order) refuse("ORDER_SIZE");
          if (amount > settings.limits.exposure * cash) refuse("ORDER_EXPOSURE");
        }
        const group = a.linked ? next++ : null;
        const ids = a.orders.map((o) => add(o, now, { group }).id);
        keys.set(a.orders[0]!.key, ids);
        return ids;
      }
      case "change": {
        const o = find(a.id);
        if (a.limit !== undefined) o.limit = a.limit;
        if (a.stop !== undefined) o.stop = a.stop;
        if (a.qty !== undefined) o.qty = a.qty;
        note("changed", now, { order: o.id, symbol: o.symbol, price: (a.limit ?? a.stop)! });
        break;
      }
      case "cancel":
        end(find(a.id), "cancelled", now);
        break;
      case "cancelAll":
        for (const o of orders.filter((x) => !a.symbol || x.symbol === a.symbol))
          end(o, "cancelled", now);
        break;
      case "close":
      case "reverse": {
        const p = held(a.symbol);
        const share = a.kind === "close" ? a.share : 2;
        const side = p.qty > 0 ? "sell" : "buy";
        const qty = Math.abs(p.qty) * share;
        return [
          add({ key: a.key, symbol: a.symbol, side, kind: "market", qty }, now, {
            reduceOnly: a.kind === "close",
          }).id,
        ];
      }
      case "breakEven": {
        const p = held(a.symbol);
        const stop = orders.find((o) => o.symbol === a.symbol && o.role === "protection");
        if (!stop) refuse("ORDER_POSITION");
        else stop.stop = round(p.entry, p.priceDigits);
        break;
      }
      case "panic":
        for (const o of [...orders]) end(o, "cancelled", now);
        for (const p of positions)
          add(
            {
              ...{ key: "", symbol: p.symbol, kind: "market", qty: Math.abs(p.qty) },
              ...{ side: p.qty > 0 ? "sell" : "buy", origin: "panic", reduceOnly: true },
            },
            now,
          );
        for (const run of algos) if (run.phase === "running") run.phase = "stopped";
        lock = { code: "panic", untilMs: null };
        note("locked", now, { detail: "panic" });
        break;
      case "pause":
        lock = { code: "pause", untilMs: now + a.minutes * 60_000 };
        note("locked", now, { detail: "pause" });
        break;
      case "unlock":
        lock = null;
        note("unlocked", now);
        break;
      case "configure":
        if (!(a.settings.capital >= 100)) refuse("ORDER_SETTINGS");
        settings = a.settings;
        note("settings", now);
        break;
      case "reset":
        positions = [];
        orders = [];
        algos = [];
        executions = [];
        finished = [];
        rounds = [];
        entries = [];
        cash = dayStart = settings.capital;
        lock = null;
        note("reset", now, { amount: cash });
        break;
      case "startAlgo": {
        const { symbol, side, style, passive, minutes, slices } = a.algo;
        const { bid, ask, priceDigits, qtyDigits } = best(symbol);
        if (!(a.algo.qty * ask >= 5)) refuse("ORDER_SMALL");
        if (style === "iceberg" && !(a.algo.limit && a.algo.shown)) refuse("ORDER_ALGO");
        const endMs = style === "iceberg" ? null : now + minutes * 60_000;
        algos.push(
          run(next++, now, endMs, slices, {
            ...{ symbol, side, style, passive, priceDigits, qtyDigits },
            ...{ qty: round(a.algo.qty, qtyDigits), arrival: (bid + ask) / 2 },
            ...{ share: a.algo.share ?? 0, shown: a.algo.shown ?? 0, limit: a.algo.limit },
          }),
        );
        note("algo", now, { symbol, qty: a.algo.qty, detail: `${next - 1}` });
        break;
      }
      case "pauseAlgo":
      case "resumeAlgo":
      case "stopAlgo": {
        const found = algos.find((r) => r.id === a.id) ?? refuse("ORDER_UNKNOWN");
        found.phase =
          a.kind === "pauseAlgo" ? "paused" : a.kind === "resumeAlgo" ? "running" : "stopped";
      }
    }
    return [];
  }

  function run(
    id: number,
    from: number,
    endMs: number | null,
    slices: number,
    more: Partial<Run>,
  ): Run {
    const count = Math.max(1, slices);
    const length = (endMs ?? from) - from;
    return {
      ...{ id, symbol: "BTCUSDT", side: "buy", style: "twap", phase: "running", reason: null },
      ...{ qty: 1, filled: 0, average: null, vwap: null, arrival: null, fees: 0, passive: false },
      ...{ share: 0, shown: 0, limit: null, startMs: from, endMs },
      plan:
        endMs === null
          ? []
          : Array.from({ length: count }, (_, k) => [
              from + ((k + (k ? 0.3 * (noise(id + k) - 0.5) : 0)) * length) / count,
              (k + 1) / count,
            ]),
      track: [[from, 0]],
      ...{ qtyDigits: 5, priceDigits: 2 },
      ...more,
    };
  }

  if (hasPast) {
    PAST.forEach(([symbol, long, hours, risk, multiple, qty], i) => {
      const from = start - hours * HOUR;
      const till = from + (0.4 + 3 * noise(i)) * HOUR;
      const { priceDigits } = best(symbol);
      const way = long ? 1 : -1;
      const entry = round(bestOf(symbol, from)!.ask, priceDigits);
      const stop = round(entry * (1 - (way * risk) / 100), priceDigits);
      const exit = round(entry * (1 + (way * risk * multiple) / 100), priceDigits);
      const rate = feeOf(settings, symbol);
      for (const [k, price] of [entry, exit].entries()) {
        const buys = (k === 0) === long;
        const limit = k === 1 && multiple > 1;
        const slip = (buys ? 1 : -1) * (0.4 + 2.2 * noise(i * 7 + k)) * 1e-4;
        rank += 1;
        finished.push({
          ...{ rank, id: next++, symbol, side: buys ? "buy" : "sell" },
          kind: k === 0 ? "market" : limit ? "limit" : "stop",
          origin: k === 0 ? (["ticket", "chart", "dom"] as const)[i % 3]! : "exit",
          ...{ end: "filled", sentMs: k ? till : from, arrivedMs: (k ? till : from) + 100 },
          doneMs: (k ? till : from) + 100 + 900 * noise(i + k),
          ...{ qty, filled: qty, passive: limit ? 1 : 0, limit: limit ? price : null },
          stop: k && !limit ? price : null,
          decided: price * (1 - slip),
          arrived: price * (1 - slip * 0.6),
          touch: price * (1 - slip * 0.25),
          average: price,
          fees: (price * qty * (limit ? rate.maker : rate.taker)) / 100,
        });
      }
      const fees = ((entry + exit) * qty * rate.taker) / 100;
      const result = way * (exit - entry) * qty - fees;
      cash += result;
      rank += 1;
      rounds.push({
        ...{ rank, symbol, long, openedMs: from, closedMs: till, qty, entry, exit, stop, fees },
        ...{ carry: 0, result, estimated: false },
        worst: entry * (1 - (way * risk * Math.min(1, 0.3 + noise(i + 3))) / 100),
        best: entry * (1 + (way * risk * (Math.max(0, multiple) + 0.4 * noise(i + 5))) / 100),
      });
    });
    dayStart = cash;
    {
      // Une position ouverte avec ses sorties, une entrée qui attend, un algorithme en route.
      const from = start - 25 * 60_000;
      const { ask, bid } = best("BTCUSDT");
      const o = add(
        {
          ...{ key: "", symbol: "BTCUSDT", side: "buy", kind: "market", qty: 0.05 },
          exits: {
            ...{ stop: round(bid * 0.985, 0), trail: null, breakEven: null },
            targets: [
              { price: round(ask * 1.015, 0), share: 0.5 },
              { price: round(ask * 1.03, 0), share: 0.5 },
            ],
          },
        },
        from,
      );
      const paid = round(ask * 0.9992, 2);
      Object.assign(spent.get(o.id)!, { decided: paid * 0.99998, arrived: paid * 0.99999 });
      fill(o, paid, from);
      const eth = best("ETHUSDT");
      add(
        {
          ...{ key: "", symbol: "ETHUSDT", side: "buy", kind: "limit", qty: 1 },
          limit: round(eth.bid * 0.97, 0),
        },
        from,
      );
      const gold = best("XAU-USDT-SWAP");
      algos.push(
        run(next++, start - 6 * HOUR, start - 4 * HOUR, 24, {
          ...{
            symbol: "XAU-USDT-SWAP",
            style: "vwap",
            side: "sell",
            phase: "done",
            qty: 3,
            filled: 3,
          },
          ...{ average: gold.bid * 1.0004, vwap: gold.bid, arrival: gold.bid * 1.0011 },
          ...{ fees: 4, qtyDigits: gold.qtyDigits, priceDigits: gold.priceDigits },
        }),
      );
      const done = algos[0]!;
      done.track = done.plan.map(([ms, share]) => [ms + 1500, share]);
    }
  }
  return { account, trade };
}
export function costs(symbols: readonly string[], amounts: readonly number[]): Costs[] {
  return symbols.flatMap((symbol, i) => {
    const found = bestOf(symbol);
    if (!found) return [];
    const { bid, ask } = found;
    // Plus le carnet est mince, plus le coût monte vite avec le montant.
    const wide = 1.2 + 2.3 * noise(symbol.length + i);
    const at = (amount: number, k: number) =>
      amount > 4e7 / wide ? null : 0.05 * wide + wide * k * Math.sqrt(amount / 1e6);
    const [buy, sell] = [0.9, 1.1].map((k) => amounts.map((a) => at(a, k)));
    return [{ symbol, bid, ask, buy: buy!, sell: sell! }];
  });
}

const live = create(Date.now, true);
let replay: ReturnType<typeof create> | null = null;
/** Compte du direct, ou celui du replay. */
export const of = (replayed: boolean) => (replayed ? (replay ??= create(replayMs, false)) : live);
