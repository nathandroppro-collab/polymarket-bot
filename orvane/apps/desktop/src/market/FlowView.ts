import { compact } from "../pairs/format";
import { formatNumber, formatQuantity, formatTime } from "../format";
import { nowOf } from "../replay/clock";
import { app, dictionary } from "../state";
import { OrderLines } from "../trading/OrderLines";
import { BarSurface } from "./BarSurface";
import { absorptionRadius, Bubbles, drawAbsorption, spread } from "./bubbles";
import {
  cell,
  cellCount,
  divergence,
  extreme,
  Footprints,
  MARK,
  visibleProfile,
  zones,
  type Bar,
  type Zone,
} from "./footprint";
import { Bars, type ViewRequest } from "./frame";
import { AXIS, type GpuEvents } from "./GpuSurface";
import { INTERVALS, MINUTES, type Column, type MarketParams } from "./instruments";
import { Side } from "./side";
import { drawOrder, orderRadius, Orders } from "./orders";
import { cellGroup } from "./scale";
import { instrument } from "./status";

/** Largeur d'une colonne à partir de laquelle ses nombres sont écrits. */
const TEXT_WIDTH = 46;
/** Largeur du profil des barres visibles, et panneau au-dessous duquel il s'efface. */
const PROFILE = 96;
const LEAST_WIDTH = 560;
/** Barres demandées en plus de celles qui sont visibles. */
const SPARE = 30;
/** Barres gardées au-delà de la vue avant de les oublier. */
const KEPT = 500;
/** Fin de période lointaine, en ms : toutes les barres suivantes. */
const EVER = 9e12;
const ABSORPTION_MS = 1000;
/** Rayon maximal d'une absorption, en pixels. */
const RING = 8;

/** Prix du bord extérieur de la cellule extrême : ce qui s'y pose ne couvre aucun chiffre. */
function edge(b: Bar, top: boolean): number {
  const row = Math.floor(((top ? b.high : b.low) - b.base) / b.group);
  return b.base + (row + (top ? 1 : 0)) * b.group;
}

export class FlowView extends BarSurface {
  private readonly own = new OrderLines(this.host, () => this.params.symbol, "chart");
  private readonly prints = new Footprints();
  private readonly orders = new Orders();
  /** Absorptions seulement, sans bulles : les cellules disent déjà le volume. */
  private readonly absorbed = new Bubbles();
  private readonly side = new Side(
    ABSORPTION_MS,
    () => {
      const { symbol, signals, absorption } = this.params;
      if (!signals || !absorption || this.width === 0 || this.count === 0) return null;
      const now = nowOf(symbol);
      const from = this.start(this.view.range(this.count, this.plot).first);
      const grid = { step: 0, group: 1 };
      const dots = this.absorbed.request(grid, from, now, now, absorption);
      return { kind: "dots", symbol, to: EVER, dots };
    },
    (view) => {
      if (view.quality === "none") return;
      this.absorbed.receive(view.body);
      this.dirty = true;
    },
  );
  /** Barres du graphique, pour leur VWAP du jour. */
  private readonly history = new Bars();
  private historyKey = "";
  private readonly average = new Side(
    ABSORPTION_MS,
    () => {
      const { symbol, interval, vwap } = this.params;
      if (!vwap || this.width === 0) return null;
      const key = `${symbol}|${interval}`;
      if (key !== this.historyKey) {
        this.historyKey = key;
        this.history.data = new Float64Array(0);
        this.history.epoch = -1;
      }
      const { epoch, lastStart: from } = this.history;
      return { kind: "graph", symbol, interval, epoch, from, anchor: 1 };
    },
    (view) => {
      if (view.quality === "none") return;
      this.history.receive(view.body);
      this.dirty = true;
    },
  );
  private group = 0;
  private zones: Zone[] = [];
  /** Demande en cours : le message reçu répond à celle-ci. */
  private asked = { key: "", group: 1, from: 0 };

  constructor(host: HTMLElement, params: MarketParams, events: GpuEvents) {
    super(host, params, events, { start: 110, most: 600 });
  }

  override dispose(): void {
    this.own.dispose();
    this.side.dispose();
    this.average.dispose();
    super.dispose();
  }
  protected get count(): number {
    return this.prints.bars.length;
  }
  protected forget(): void {
    // Les autres réglages du footprint ne dépendent pas de l'ancre du VWAP.
  }
  protected start(index: number): number {
    return this.prints.bars[index]!.start;
  }
  override configure(params: MarketParams): void {
    if (params.symbol !== this.params.symbol) this.own.forget();
    if (params.symbol !== this.params.symbol || params.interval !== this.params.interval) {
      this.prints.forget();
      this.orders.forget();
      this.absorbed.forget();
      this.group = 0;
    } else if (params.cells !== this.params.cells) this.group = 0;
    this.side.hurry();
    this.average.hurry();
    super.configure(params);
  }

  private get profile(): number {
    return this.params.visible && this.width >= LEAST_WIDTH ? PROFILE : 0;
  }
  protected override get plot(): number {
    return Math.max(10, this.width - AXIS - this.profile);
  }
  private get step(): number {
    return MINUTES[INTERVALS.indexOf(this.params.interval)]! * 60_000;
  }
  protected ask(): ViewRequest {
    const { symbol, interval, ratio, least, stack, area, big, cells } = this.params;
    const group = this.group || cells || 100;
    const key = [symbol, interval, group, ratio, least, stack, area].join();
    const last = this.prints.bars.at(-1)?.start ?? nowOf(symbol);
    const visible = Math.ceil(this.plot / this.view.zoom + Math.max(0, this.view.offset)) + SPARE;
    let from = Math.floor(last / this.step - visible) * this.step;
    const fresh = key !== this.prints.key;
    this.prints.key = key;
    // Remonter plus loin redemande tout : les anciennes barres n'ont pas de révision plus
    // récente. Une vue d'avance évite de le refaire à chaque image d'un déplacement.
    const wider = from < this.prints.from;
    if (wider) from -= visible * this.step;
    else if (from > this.prints.from + (visible + KEPT) * this.step) {
      this.prints.trim(from - visible * this.step);
      from = this.prints.from;
    } else if (!fresh) from = this.prints.from;
    this.prints.from = from;
    this.asked = { key, group, from };
    return {
      kind: "flow",
      symbol,
      interval,
      from,
      to: EVER,
      revision: fresh || wider ? 0 : this.prints.revision,
      group,
      ratio,
      minimum: least,
      stack,
      area,
      orders: this.orders.request(big),
    };
  }
  protected read(body: Float64Array): void {
    if (body.length < 3 || this.asked.key !== this.prints.key) return;
    const { rest, added } = this.prints.receive(body, this.asked.group);
    this.orders.receive(rest);
    this.zones = zones(this.prints.bars);
    this.added(added);
  }

  protected paint(): void {
    const { batch, renderer, params, count, ctx } = this;
    if (!renderer) return;
    batch.clear();
    const info = instrument(params.symbol);
    if (count === 0 || !info) {
      renderer.draw(batch, this.color("panel"));
      return;
    }
    const { settings } = app.get();
    const t = dictionary();
    const { bars } = this.prints;
    const { plot, rowHeight } = this;
    const zoom = this.view.zoom;
    const inner = zoom * 0.94;
    const columns = params.columns.slice(0, Math.max(1, Math.floor(inner / 24)));
    const wide = inner / columns.length >= TEXT_WIDTH;
    const stats = params.stats && zoom >= TEXT_WIDTH * 1.3;
    const lines = stats ? t.flow.stats.length : 0;
    const bottom = this.height - rowHeight;
    const top = bottom - lines * rowHeight;
    const { first, last } = this.view.range(count, plot);

    let [low, high] = [Infinity, -Infinity];
    for (let i = first; i <= last; i++) {
      low = Math.min(low, bars[i]!.low);
      high = Math.max(high, bars[i]!.high);
    }
    // Le texte demande des cellules hautes ; sans texte, elles peuvent être fines.
    const size = Math.max(1, high - low);
    if (params.cells) this.group = Math.max(params.cells, cellGroup(size, top, 1));
    else {
      const wanted = wide ? rowHeight * 0.82 : 4;
      // Un peu d'inertie : le regroupement ne change pas à chaque tick.
      const height = (top * this.group) / size;
      if (height < wanted * 0.8 || height > wanted * 3) this.group = cellGroup(size, top, wanted);
    }
    const shown = this.group;
    low = Math.floor(low / shown) * shown - shown;
    high = Math.floor(high / shown) * shown + 2 * shown;
    const y = (p: number) => ((high - p) / (high - low)) * top;

    const latest = bars.at(-1)!;
    this.timeAxis(
      last + 1,
      (i) => bars[i]!.start,
      (i) => this.x(i),
      bottom,
      this.step / zoom,
      first,
    );
    if (params.imbalance !== "off") this.paintZones(first, last, y);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plot, bottom);
    ctx.clip();
    for (let i = first; i <= last; i++) {
      const b = bars[i]!;
      const left = this.x(i) - inner / 2;
      this.paintBar(b, left, inner, columns, wide, y);
      // La barre en cours peut encore changer d'avis.
      const turn = b === latest ? 0 : divergence(bars[i - 1], b);
      if (turn !== 0) {
        const top = turn < 0;
        // Plus loin si un signal d'extrême occupe déjà le bord.
        const gap = params.signals && extreme(b, top) ? 22 : 9;
        const at = y(edge(b, top)) + (top ? -gap : gap);
        this.text("Δ", this.x(i), at, turn > 0 ? "buy" : "sell", "center");
      }
    }
    if (params.vwap) this.paintAverage(first, last, top, y);
    const tip = params.signals ? this.paintSignals(first, last, y, info.qtyStep) : "";
    this.paintOrders(first, last, y, info.priceStep * info.qtyStep);
    if (stats) this.paintStats(first, last, top, info.qtyStep);
    ctx.restore();

    const axis = this.width - AXIS;
    const row = this.profile ? this.paintProfile(first, last, top, y) : null;
    const lastY = Math.min(top - 8, Math.max(8, y(latest.close)));
    this.priceAxis(info, { low, high }, top, [lastY], axis);
    if (stats)
      t.flow.stats.forEach((name, i) =>
        this.text(name, plot + 6, top + (i + 0.5) * rowHeight, "muted"),
      );
    this.rule(0, lastY, plot, 0, "line");
    const side = latest.close >= latest.open ? "buy" : "sell";
    this.tag(lastY, this.price(latest.close, info), side, axis);

    this.own.last = () => latest.close * info.priceStep;
    this.own.place({
      y,
      price: (at) => high - (at / top) * (high - low),
      bottom: top,
      right: plot,
    });

    const { index, inside } = this.pointed(bottom);
    const b = bars[index]!;
    const quantity = (q: number) => formatQuantity(q * info.qtyStep, settings, 3);
    let under = "";
    if (inside) {
      this.rule(0, this.cursor!.y, plot, 0, "muted", 0.8);
      const ticks = high - (this.cursor!.y / top) * (high - low);
      if (this.cursor!.y < top) this.tag(this.cursor!.y, this.price(ticks, info), "raised", axis);
      const i = Math.floor((ticks - b.base) / b.group);
      if (i >= 0 && i < cellCount(b)) {
        const c = cell(b, i);
        under =
          `   ${this.price(b.base + i * b.group, info)} : ${quantity(c.sell)} × ${quantity(c.buy)}` +
          `   ${formatNumber(c.trades, settings)} tx`;
      }
    }
    const { cursor } = this;
    if (row && cursor && cursor.x >= plot && cursor.x < axis && cursor.y < top) {
      const ticks = high - (cursor.y / top) * (high - low);
      this.rule(0, cursor.y, axis, 0, "muted", 0.8);
      this.tag(cursor.y, this.price(ticks, info), "raised", axis);
      const at = row(ticks);
      if (at)
        under = `   ${t.flow.visible} ${this.price(at.price, info)} : ${quantity(at.sell)} × ${quantity(at.buy)}`;
    }
    const aimedAt = inside ? this.cursor!.y : 0;
    const average = params.vwap ? this.averageAt(b.start) : NaN;
    this.share(
      params.symbol,
      inside
        ? { ms: b.start, price: aimedAt < top ? high - (aimedAt / top) * (high - low) : null }
        : null,
      { x: (ms) => this.xOf(ms, this.step), y, bottom: top },
      info,
    );
    this.events.onReadout(
      `${formatTime(b.start, settings, "full")}   Vol ${quantity(b.buy + b.sell)}` +
        `   Δ ${quantity(b.buy - b.sell)}   POC ${this.price(b.base + b.poc * b.group, info)}` +
        (Number.isNaN(average) ? "" : `   VWAP ${this.price(average, info)}`) +
        `   ${t.flow.cell(this.price(b.group, info))}${b.complete ? "" : `   ${t.flow.partial}`}${under}${tip}`,
    );
    renderer.draw(batch, this.color("panel"));
  }

  /**
   * Extrêmes fragiles (deux traits), épuisements (chevron ouvert) et absorptions
   * (double anneau). Renvoie le texte du signal sous le curseur.
   */
  private paintSignals(
    first: number,
    last: number,
    y: (p: number) => number,
    qtyStep: number,
  ): string {
    const { ctx, cursor } = this;
    const { bars } = this.prints;
    const t = dictionary().flow;
    const { settings } = app.get();
    let tip = "";
    // La barre en cours peut encore changer.
    for (let i = first; i <= Math.min(last, this.count - 2); i++) {
      const b = bars[i]!;
      for (const top of [true, false]) {
        const kind = extreme(b, top);
        if (!kind) continue;
        const out = top ? -1 : 1;
        const at = y(edge(b, top)) + out * 7;
        const x = this.x(i);
        const w = Math.min(9, this.view.zoom * 0.25);
        ctx.beginPath();
        if (kind === "fragile") {
          for (const dy of [0, 3 * out]) {
            ctx.moveTo(x - w, at + dy);
            ctx.lineTo(x + w, at + dy);
          }
        } else {
          ctx.moveTo(x - w * 0.7, at);
          ctx.lineTo(x, at + 5 * out);
          ctx.lineTo(x + w * 0.7, at);
        }
        ctx.strokeStyle = this.ink.text;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        if (cursor && Math.abs(cursor.x - x) < 10 && Math.abs(cursor.y - at) < 8)
          tip = `   ${t.extremes[kind][top ? 0 : 1]!}`;
      }
    }
    const { absorption } = this.params;
    const [from, to] = [bars[first]!.start, bars[last]!.start + this.step];
    if (!absorption) return tip;
    // Entre deux barres et en petit, pour laisser lire les chiffres.
    const placed = this.absorbed.absorptions
      .filter((a) => a.ms >= from && a.ms < to)
      .map((a) => {
        const radius = Math.min(RING, absorptionRadius(a.strength, absorption) / 2);
        return { a, x: this.xOf(a.ms, this.step) + this.view.zoom / 2, y: y(a.price), radius };
      })
      .filter((p) => !Number.isNaN(p.x));
    for (const at of spread(placed)) {
      const { a } = at;
      // L'anneau prend la couleur du côté passif, celui qui a tenu.
      drawAbsorption(ctx, at, this.ink[a.bought ? "sell" : "buy"], this.ink.panel);
      if (cursor && Math.hypot(cursor.x - at.x, cursor.y - at.y) < at.radius + 4) {
        const qty = formatQuantity(a.qty * qtyStep, settings, 3);
        tip = `   ${t.absorbed(a.bought, qty, formatNumber(a.strength, settings, 1))}`;
      }
    }
    return tip;
  }

  /** VWAP du jour à l'heure d'une barre, `NaN` s'il n'est pas connu. */
  private averageAt(start: number): number {
    const { history } = this;
    for (let i = history.length - 1; i >= 0 && history.at(i, 0) >= start; i--)
      if (history.at(i, 0) === start) return history.at(i, 8);
    return NaN;
  }
  private paintAverage(
    first: number,
    last: number,
    bottom: number,
    y: (p: number) => number,
  ): void {
    const { history, ctx } = this;
    const [from, to] = [this.start(first), this.start(last)];
    const points: [number, number][] = [];
    for (let i = 0; i < history.length; i++) {
      const start = history.at(i, 0);
      if (start < from || start > to) continue;
      // Le VWAP repart à minuit UTC.
      const day = (ms: number) => Math.floor(ms / 86_400_000);
      if (i && day(start) !== day(history.at(i - 1, 0))) points.push([0, NaN]);
      points.push([this.xOf(start, this.step), y(history.at(i, 8))]);
    }
    // Un VWAP hors de l'échelle ne déborde pas sur les statistiques : sa valeur reste écrite.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, this.plot, bottom);
    ctx.clip();
    this.polyline(points, "panel", 4);
    this.polyline(points, "accent", 1.75);
    ctx.restore();
  }

  /** Profil des barres visibles. Renvoie de quoi lire la ligne d'un prix. */
  private paintProfile(first: number, last: number, bottom: number, y: (p: number) => number) {
    const { plot, params } = this;
    this.box(plot, 0, PROFILE, bottom, "panel");
    this.rule(plot, 0, 0, bottom, "line");
    const p = visibleProfile(this.prints.bars.slice(first, last + 1), this.group, params.area);
    if (!p) return null;
    const most = Math.max(...p.buy.map((v, i) => v + p.sell[i]!));
    p.buy.forEach((buy, i) => {
      const sell = p.sell[i]!;
      if (buy + sell === 0) return;
      const price = (p.base + i) * p.group;
      const [head, foot] = [Math.max(0, y(price + p.group)), Math.min(bottom, y(price))];
      if (foot <= head) return;
      const alpha = i === p.poc ? 1 : i >= p.low && i <= p.high ? 0.65 : 0.3;
      const height = Math.max(1, foot - head - (foot - head > 3 ? 1 : 0));
      const size = (v: number) => ((PROFILE - 8) * v) / most;
      this.box(plot + 1, head, size(sell), height, "sell", alpha);
      this.box(plot + 1 + size(sell), head, size(buy), height, "buy", alpha);
      if (i === p.poc) this.box(plot + PROFILE - 5, head, 3, height, "text");
    });
    return (ticks: number) => {
      const i = Math.floor(ticks / p.group) - p.base;
      if (i < 0 || i >= p.buy.length) return null;
      return { price: (p.base + i) * p.group, buy: p.buy[i]!, sell: p.sell[i]! };
    };
  }

  private paintZones(first: number, last: number, y: (p: number) => number): void {
    for (const z of this.zones) {
      const to = z.to ?? this.count;
      if (to < first || z.from > last) continue;
      const left = Math.max(0, this.x(z.from));
      const right = z.to === null ? this.plot : Math.min(this.plot, this.x(z.to));
      const ink = z.buy ? "buy" : "sell";
      if (right > left) this.box(left, y(z.high), right - left, y(z.low) - y(z.high), ink, 0.13);
    }
  }

  private paintBar(
    b: Bar,
    left: number,
    width: number,
    columns: readonly Column[],
    wide: boolean,
    y: (p: number) => number,
  ): void {
    const height = y(b.base) - y(b.base + b.group);
    const text = wide && height >= this.rowHeight * 0.6;
    const each = (width - 5) / columns.length;
    // Corps et mèche de la barre, à gauche des cellules
    const ink = b.close >= b.open ? "buy" : "sell";
    const faint = b.complete ? 1 : 0.45;
    this.rule(left + 1.5, y(b.high), 0, Math.max(1, y(b.low) - y(b.high)), ink, faint);
    const [head, foot] = [y(Math.max(b.open, b.close)), y(Math.min(b.open, b.close))];
    this.box(left, head, 3, Math.max(1, foot - head), ink, faint);
    const n = cellCount(b);
    if (n === 0) return;
    columns.forEach((column, k) => {
      const x = left + 5 + k * each;
      for (let i = 0; i < n; i++) {
        const c = cell(b, i);
        if (c.buy + c.sell === 0) continue;
        const at = y(b.base + (i + 1) * b.group);
        if (at > this.height || at + height < 0) continue;
        this.paintCell(b, c, column, { x, y: at, w: each - 1, h: Math.max(1, height - 1) }, text);
      }
    });
    // Value area, puis POC
    const [high, low] = [y(b.base + (b.areaHigh + 1) * b.group), y(b.base + b.areaLow * b.group)];
    this.rule(left + width - 1, high, 0, low - high, "muted", 0.9);
    const poc = y(b.base + (b.poc + 1) * b.group);
    if (height >= 6) {
      this.rule(left + 5, poc, width - 6, 0, "text");
      this.rule(left + 5, poc + height - 1, width - 6, 0, "text");
    } else this.box(left + 5, poc, width - 6, height, "text", 0.8);
    // Enchère non terminée : achats et ventes au tout dernier tick
    if (b.openHigh) this.box(left, y(b.high) - 3, width * 0.5, 2, "warn");
    if (b.openLow) this.box(left, y(b.low) + 1, width * 0.5, 2, "warn");
  }

  private paintCell(
    b: Bar,
    c: ReturnType<typeof cell>,
    column: Column,
    at: { x: number; y: number; w: number; h: number },
    text: boolean,
  ): void {
    const { x, y, w, h } = at;
    const info = instrument(this.params.symbol)!;
    const { settings } = app.get();
    const quantity = (q: number) => short(q * info.qtyStep, settings);
    const [volume, delta] = [c.buy + c.sell, c.buy - c.sell];
    const middle = y + h / 2;
    const side = delta >= 0 ? "buy" : "sell";
    const weight = 0.06 + 0.4 * (volume / b.most);
    if (column === "bidask") {
      const half = w / 2;
      const { imbalance } = this.params;
      const marks = imbalance === "off" ? 0 : c.marks;
      const rule = MARK[imbalance === "off" ? "diagonal" : imbalance];
      const [bought, sold] = [(marks & rule.buy) !== 0, (marks & rule.sell) !== 0];
      const { tint } = this.params;
      if (tint === "delta")
        this.box(x, y, w, h, side, 0.04 + 0.5 * (Math.abs(delta) / b.most) ** 0.7);
      else if (tint === "volume") this.box(x, y, w, h, "muted", weight);
      const [sells, buys] = tint === "sides" ? [c.sell, c.buy] : [0, 0];
      if (sold || sells)
        this.box(x, y, half, h, "sell", sold ? 0.5 : 0.05 + (0.3 * sells) / b.most);
      if (bought || buys)
        this.box(x + half, y, half, h, "buy", bought ? 0.5 : 0.05 + (0.3 * buys) / b.most);
      if (!text) return;
      this.text(quantity(c.sell), x + half - 4, middle, sold ? "text" : "muted", "right");
      this.text(quantity(c.buy), x + half + 4, middle, bought ? "text" : "muted");
    } else if (column === "profile") {
      const total = (w * volume) / b.most;
      const sell = (total * c.sell) / volume;
      this.box(x, y, sell, h, "sell", 0.7);
      this.box(x + sell, y, total - sell, h, "buy", 0.7);
    } else {
      const share = Math.abs(delta) / volume;
      const alpha = column === "volume" || column === "trades" ? weight : 0.06 + 0.45 * share;
      this.box(x, y, w, h, column === "volume" || column === "trades" ? "muted" : side, alpha);
      if (!text) return;
      const value =
        column === "delta"
          ? quantity(delta)
          : column === "volume"
            ? quantity(volume)
            : column === "percent"
              ? `${formatNumber((delta / volume) * 100, settings)} %`
              : formatNumber(c.trades, settings);
      this.text(value, x + w / 2, middle, "text", "center");
    }
  }

  private paintOrders(first: number, last: number, y: (p: number) => number, unit: number): void {
    const { bars } = this.prints;
    const { big } = this.params;
    for (let i = first; i <= last; i++) {
      const { start } = bars[i]!;
      for (const o of this.orders.between(start, start + this.step)) {
        const radius = orderRadius(((o.from + o.to) / 2) * o.qty * unit, big);
        const x = this.x(i) + ((o.ms - start) / this.step - 0.5) * this.view.zoom * 0.9;
        const at = { x, y: y((o.from + o.to) / 2), radius };
        drawOrder(this.ctx, o, at, {
          fill: this.ink[o.buy ? "buy" : "sell"],
          edge: this.ink.text,
        });
      }
    }
  }

  /** Volume, delta, delta extrême, CVD, transactions, durée et vitesse. */
  private paintStats(first: number, last: number, top: number, qtyStep: number): void {
    const { settings } = app.get();
    const { bars } = this.prints;
    const { rowHeight } = this;
    const quantity = (q: number) => (Number.isNaN(q) ? "–" : short(q * qtyStep, settings));
    let most = 0;
    for (let i = first; i <= last; i++) most = Math.max(most, bars[i]!.buy + bars[i]!.sell);
    this.box(0, top, this.plot, this.height - top, "panel");
    this.rule(0, top, this.width, 0, "line");
    for (let i = first; i <= last; i++) {
      const b = bars[i]!;
      const x = this.x(i);
      const [volume, delta] = [b.buy + b.sell, b.buy - b.sell];
      const seconds = Math.max(0.001, (b.lastMs - b.firstMs) / 1000);
      const width = this.view.zoom * 0.94;
      const row = (n: number) => top + n * rowHeight;
      this.box(x - width / 2, row(0), width, rowHeight - 1, "muted", (0.45 * volume) / most);
      const share = volume ? Math.abs(delta) / volume : 0;
      this.box(x - width / 2, row(1), width, rowHeight - 1, delta >= 0 ? "buy" : "sell", share);
      const values = [
        quantity(volume),
        quantity(delta),
        `${quantity(b.deltaLow)} / ${quantity(b.deltaHigh)}`,
        quantity(b.cvd),
        formatNumber(b.trades, settings),
        `${formatNumber(seconds, settings, 1)} s`,
        `${formatNumber(b.trades / seconds, settings, 1)}/s`,
      ];
      values.forEach((v, n) => {
        const fits = this.ctx.measureText(v).width <= this.view.zoom - 2;
        if (fits) this.text(v, x, row(n + 0.5), n < 2 ? "text" : "muted", "center");
      });
    }
  }
}

/** Écriture courte d'une quantité : trois chiffres utiles, puis k, M et milliards. */
export function short(value: number, s: Parameters<typeof compact>[1]): string {
  const size = Math.abs(value);
  if (size >= 1e9) return compact(value, s);
  if (size >= 1e6) return `${formatNumber(value / 1e6, s, 1)}M`;
  if (size >= 10_000) return `${formatNumber(value / 1000, s, 0)}k`;
  if (size >= 1000) return `${formatNumber(value / 1000, s, 1)}k`;
  if (size >= 100) return formatNumber(value, s, 0);
  return formatQuantity(value, s, size >= 10 ? 1 : 2);
}
