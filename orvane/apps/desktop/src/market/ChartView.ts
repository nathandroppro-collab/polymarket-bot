import { formatQuantity, formatTime } from "../format";
import { app, dictionary } from "../state";
import { BarSurface } from "./BarSurface";
import { Bars, type ViewRequest } from "./frame";
import type { MarketParams } from "./instruments";
import { NO_MARKS, readMarks, readProfile, type Marks, type Profile } from "./marks";
import { OrderLines } from "../trading/OrderLines";
import { Side } from "./side";
import { instrument } from "./status";

const DAY = 86_400_000;
const [START, OPEN, HIGH, LOW, CLOSE, BUY, SELL] = [0, 1, 2, 3, 4, 5, 6];
const [VWAP, SPREAD] = [8, 9];
/** Part de la hauteur donnée au volume. */
const VOLUME = 0.18;
const MARKS_MS = 5000;
const ZONE_MS = 1000;
/** Largeur maximale du profil d'une zone, en pixels. */
const PROFILE_WIDTH = 260;

/** Volume d'une barre, que la part des achats et des ventes soit connue ou non. */
const total = (bars: Bars, i: number) => bars.at(i, BUY) + (bars.at(i, SELL) || 0);

export class ChartView extends BarSurface {
  private readonly own = new OrderLines(this.host, () => this.params.symbol, "chart");
  private readonly bars = new Bars();
  private marks: Marks = NO_MARKS;
  private profile: Profile | null = null;
  private readonly marksSide = new Side(
    MARKS_MS,
    () => {
      const { symbol, interval, area, levels, pocs } = this.params;
      if (!(levels || pocs) || this.width === 0) return null;
      return { kind: "marks", symbol, interval, area };
    },
    (view) => {
      this.marks = view.quality === "none" ? NO_MARKS : readMarks(view.body);
      this.dirty = true;
    },
  );
  private readonly zoneSide = new Side(
    ZONE_MS,
    () => {
      const { symbol, zone, area } = this.params;
      if (!zone || this.width === 0) return null;
      return { kind: "profile", symbol, span: "day", rows: 100, area, range: zone };
    },
    (view) => {
      const known = view.quality !== "none";
      this.profile = known ? readProfile(view.body, view.quality === "estimated") : null;
      this.dirty = true;
    },
  );

  override dispose(): void {
    this.own.dispose();
    this.marksSide.dispose();
    this.zoneSide.dispose();
    super.dispose();
  }

  protected get count(): number {
    return this.bars.length;
  }
  protected forget(): void {
    this.bars.epoch = -1;
  }
  protected start(index: number): number {
    return this.bars.at(index, START);
  }
  override configure(params: MarketParams): void {
    if (params.symbol !== this.params.symbol || params.interval !== this.params.interval)
      this.bars.data = new Float64Array(0);
    if (params.symbol !== this.params.symbol) {
      this.marks = NO_MARKS;
      this.own.forget();
    }
    if (zoneKey(params) !== zoneKey(this.params)) this.profile = null;
    this.marksSide.hurry();
    this.zoneSide.hurry();
    super.configure(params);
  }
  protected ask(): ViewRequest {
    const { symbol, interval, anchor } = this.params;
    const { epoch, lastStart: from } = this.bars;
    return { kind: "graph", symbol, interval, epoch, from, anchor };
  }
  protected read(body: Float64Array): void {
    this.added(this.bars.receive(body));
  }

  protected paint(): void {
    const { bars, batch, renderer, params, count } = this;
    if (!renderer) return;
    batch.clear();
    const info = instrument(params.symbol);
    if (count === 0 || !info) {
      renderer.draw(batch, this.color("panel"));
      return;
    }
    const { settings } = app.get();
    const s = this.scale;
    const plot = this.plot;
    const bottom = this.height - this.rowHeight;
    const volumeTop = Math.round(bottom * (1 - VOLUME));
    const { first, last } = this.view.range(count, plot);

    let high = -Infinity;
    let low = Infinity;
    let volume = 0;
    for (let i = first; i <= last; i++) {
      high = Math.max(high, bars.at(i, HIGH));
      low = Math.min(low, bars.at(i, LOW));
      volume = Math.max(volume, total(bars, i));
    }
    const margin = Math.max(1, (high - low) * 0.06);
    high += margin;
    low -= margin;
    const y = (price: number) => ((high - price) / (high - low)) * (volumeTop - 6);

    const close = bars.at(count - 1, CLOSE);
    const lastY = Math.min(volumeTop - 8, Math.max(8, y(close)));
    const spacing = count > 1 ? (bars.at(count - 1, START) - bars.at(0, START)) / (count - 1) : DAY;
    this.timeAxis(
      last + 1,
      (i) => bars.at(i, START),
      (i) => this.x(i),
      bottom,
      spacing / this.view.zoom,
      first,
    );
    this.grid(info, { low, high }, volumeTop - 6);
    this.rule(0, volumeTop, plot, 0, "line");

    this.paintZone(spacing, y, volumeTop - 6);

    // Chandeliers, mèches et volume, alignés sur les pixels de l'écran
    const wide = Math.max(1, Math.floor(this.view.zoom * s * 0.72));
    const body = wide > 2 && wide % 2 === 0 ? wide - 1 : wide;
    const wick = Math.max(1, Math.round(s));
    const inks = { buy: this.color("buy"), sell: this.color("sell") };
    const soft = {
      buy: this.color("buy", 0.6),
      sell: this.color("sell", 0.6),
      none: this.color("muted", 0.6),
    };
    for (let i = first; i <= last; i++) {
      const center = Math.round(this.x(i) * s);
      const left = center - Math.floor(body / 2);
      if (left + body > plot * s) continue;
      const [o, c] = [bars.at(i, OPEN), bars.at(i, CLOSE)];
      const ink = c >= o ? inks.buy : inks.sell;
      const top = Math.round(y(bars.at(i, HIGH)) * s);
      const end = Math.round(y(bars.at(i, LOW)) * s);
      batch.add(center - Math.floor(wick / 2), top, wick, Math.max(1, end - top), ink);
      const from = Math.round(y(Math.max(o, c)) * s);
      const to = Math.round(y(Math.min(o, c)) * s);
      if (body > wick) batch.add(left, from, body, Math.max(1, to - from), ink);
      if (volume > 0) {
        const unit = ((bottom - volumeTop - 4) * s) / volume;
        const isSplit = !Number.isNaN(bars.at(i, SELL));
        const sell = isSplit ? Math.round(bars.at(i, SELL) * unit) : 0;
        const buy = Math.round(bars.at(i, BUY) * unit);
        const base = Math.round(bottom * s);
        batch.add(left, base - sell, body, sell, soft.sell);
        batch.add(left, base - sell - buy, body, buy, isSplit ? soft.buy : soft.none);
      }
    }
    this.averages(first, last, y, volumeTop - 6);
    if (params.pocs) this.paintPocs(spacing, y, volumeTop - 6);

    this.priceAxis(info, { low, high }, volumeTop - 6, [lastY]);
    this.rule(0, lastY, plot, 0, "line");
    if (params.levels) this.named(y, volumeTop - 6);
    this.tag(lastY, this.price(close, info), close >= bars.at(count - 1, OPEN) ? "buy" : "sell");

    const { index, inside } = this.pointed(bottom);
    if (inside) {
      this.cross(index, bottom);
      const at = this.cursor!.y;
      if (at < volumeTop - 6)
        this.tag(at, this.price(high - (at / (volumeTop - 6)) * (high - low), info), "raised");
    }
    const scaled = (inside && this.cursor!.y < volumeTop - 6) || !inside;
    this.share(
      params.symbol,
      inside
        ? {
            ms: bars.at(index, START),
            price: scaled ? high - (this.cursor!.y / (volumeTop - 6)) * (high - low) : null,
          }
        : null,
      { x: (ms) => this.xOf(ms, spacing), y, bottom: volumeTop - 6 },
      info,
    );
    const height = volumeTop - 6;
    this.own.last = () => close * info.priceStep;
    this.own.place({
      y,
      price: (at) => high - (at / height) * (high - low),
      bottom: height,
      right: plot,
    });
    const quantity = (ticks: number) => formatQuantity(ticks * info.qtyStep, settings, 3);
    const at = (field: number) => bars.at(index, field);
    const price = (field: number) => this.price(at(field), info);
    const vwap = Number.isNaN(at(VWAP))
      ? ""
      : `   VWAP ${price(VWAP)}${bars.estimated ? ` ${dictionary().quality.estimated}` : ""}`;
    const delta = at(BUY) - at(SELL);
    const zone = this.profile;
    const inZone = zone
      ? `   ${dictionary().flow.zone} : Vol ${quantity(sum(zone))}   POC ` +
        this.price(zone.base + (zone.poc + 0.5) * zone.group, info) +
        `   VA ${this.price(zone.base + zone.areaLow * zone.group, info)} – ` +
        this.price(zone.base + (zone.areaHigh + 1) * zone.group, info) +
        (zone.estimated ? `   ${dictionary().quality.estimated}` : "") +
        (zone.complete ? "" : `   ${dictionary().flow.partial}`)
      : "";
    this.events.onReadout(
      `${formatTime(at(START), settings, "full")}   O ${price(OPEN)}   H ${price(HIGH)}` +
        `   L ${price(LOW)}   C ${price(CLOSE)}   Vol ${quantity(total(bars, index))}` +
        `   Δ ${Number.isNaN(delta) ? "–" : quantity(delta)}${vwap}${inZone}`,
    );
    renderer.draw(batch, this.color("panel"));
  }

  /** VWAP, et ses bandes à un et deux écarts types quand toutes les transactions sont connues. */
  private averages(first: number, last: number, y: (p: number) => number, height: number): void {
    const { ctx, bars } = this;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, this.plot, height);
    ctx.clip();
    for (const n of [-2, -1, 1, 2, 0]) {
      const points: [number, number][] = [];
      for (let i = first; i <= last; i++) {
        const value = bars.at(i, VWAP) + (n === 0 ? 0 : n * bars.at(i, SPREAD));
        // Une remise à zéro n'est pas un mouvement : la ligne s'y interrompt.
        const jump = this.restarts(i);
        if (jump) points.push([this.x(i), NaN]);
        points.push([this.x(i), y(value)]);
      }
      ctx.globalAlpha = n === 0 ? 1 : 0.45;
      this.polyline(points, n === 0 ? "text" : "muted", n === 0 ? 1.5 : 1);
    }
    ctx.restore();
  }
  private restarts(i: number): boolean {
    if (i === 0) return true;
    const day = (n: number) => Math.floor(this.bars.at(n, START) / DAY);
    const [before, now] = [day(i - 1), day(i)];
    if (before === now) return false;
    const { anchor } = this.params;
    if (anchor === 1) return true;
    // Le 1er janvier 1970 était un jeudi : les semaines commencent le lundi.
    if (anchor === 2) return Math.floor((before + 3) / 7) !== Math.floor((now + 3) / 7);
    const month = (d: number) => new Date(d * DAY).getUTCMonth();
    return anchor === 3 && month(before) !== month(now);
  }
  /** Niveaux de la veille et de la semaine ; deux noms voisins se placent côte à côte. */
  private named(y: (p: number) => number, height: number): void {
    const { flow, quality } = dictionary();
    const placed: { y: number; right: number }[] = [];
    for (const l of this.marks.levels) {
      const at = y(l.price);
      if (!(at > 8 && at < height - 4)) continue;
      this.rule(0, at, this.plot, 0, l.week ? "muted" : "accent", 0.7);
      const name = `${flow.levels[l.name]!} ${l.week ? flow.lastWeek : flow.yesterday}`;
      const text = l.estimated ? `${name} · ${quality.estimated}` : name;
      const near = placed.filter((p) => Math.abs(p.y - at) < 12).map((p) => p.right);
      const x = Math.max(6, ...near.map((r) => r + 10));
      this.label(text, x, at - 8, l.week ? "muted" : "accent");
      placed.push({ y: at, right: x + this.ctx.measureText(text).width });
    }
  }
  /** POC du jour, en escalier, et POC passés jamais retouchés, en tirets depuis leur jour. */
  private paintPocs(spacing: number, y: (p: number) => number, height: number): void {
    const { ctx, plot } = this;
    const t = dictionary();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plot, height);
    ctx.clip();
    const half = this.view.zoom / 2;
    const points: [number, number][] = [];
    for (const [start, poc] of this.marks.developing) {
      const x = this.xOf(start, spacing);
      if (Number.isNaN(x) || x < -half || x > plot + half) continue;
      const at = this.crisp(y(poc), 1.5);
      points.push([x - half, at], [x + half, at]);
    }
    this.polyline(points, "accent", 1.5);
    const end = points.at(-1);
    if (end) this.label(t.flow.dayPoc, Math.min(end[0], plot) - 6, end[1] - 9, "accent", "right");
    else if (this.marks.developing.length === 0)
      this.label(t.flow.noDayPoc, plot - 6, 10, "muted", "right");
    ctx.setLineDash([6, 4]);
    for (const p of this.marks.naked) {
      const at = this.crisp(y(p.price));
      if (!(at > 0 && at < height)) continue;
      const from = this.xOf(p.day + DAY, DAY);
      this.polyline(
        [
          [Number.isNaN(from) ? 0 : Math.max(0, from), at],
          [plot, at],
        ],
        "text",
      );
      const day = formatTime(p.day, app.get().settings, "day");
      const text = `${t.flow.naked(day)}${p.estimated ? ` · ${t.quality.estimated}` : ""}`;
      this.label(text, plot - 6, at - 9, "text", "right");
    }
    ctx.restore();
  }
  /** Profil de la zone choisie, et cadre de celle qu'on trace. */
  private paintZone(spacing: number, y: (p: number) => number, height: number): void {
    const { profile: p, drawing } = this;
    const half = this.view.zoom / 2;
    if (drawing) {
      const [a, b] = [this.x(drawing.from), this.x(drawing.to)];
      const left = Math.min(a, b) - half;
      this.box(left, 0, Math.abs(a - b) + 2 * half, height, "accent", 0.12);
      return;
    }
    const { zone } = this.params;
    if (!p || !zone) return;
    const known = (ms: number, none: number) => {
      const x = this.xOf(ms, spacing);
      return Number.isNaN(x) ? none : x;
    };
    const before = this.start(0) > zone[0] ? 0 : known(zone[0], -Infinity) - half;
    const after = zone[1] === 0 ? this.x(this.count - 1) + half : known(zone[1], Infinity) - half;
    const [left, right] = [Math.max(0, before), Math.min(this.plot, after)];
    if (!(right > left)) return;
    this.box(left, 0, right - left, height, "accent", 0.06);
    this.rule(left, 0, 0, height, "accent", 0.7);
    this.rule(right, 0, 0, height, "accent", 0.7);
    let most = 1;
    for (let r = 0; r < p.count; r++) most = Math.max(most, p.at(r, 0) + p.at(r, 1));
    const width = Math.min(PROFILE_WIDTH, right - left);
    for (let r = 0; r < p.count; r++) {
      const top = y(p.base + (r + 1) * p.group);
      const h = y(p.base + r * p.group) - top;
      if (top + h < 0 || top > height) continue;
      const strong = r >= p.areaLow && r <= p.areaHigh ? 0.5 : 0.22;
      const [buy, sell] = [(p.at(r, 0) * width) / most, (p.at(r, 1) * width) / most];
      const tall = Math.max(1, Math.min(h, height - top) - (h > 3 ? 1 : 0));
      this.box(left, top, sell, tall, "sell", strong);
      this.box(left + sell, top, buy, tall, "buy", strong);
    }
    const lines = [
      [p.base + (p.poc + 0.5) * p.group, "text"],
      [p.base + (p.areaHigh + 1) * p.group, "muted"],
      [p.base + p.areaLow * p.group, "muted"],
    ] as const;
    for (const [price, ink] of lines) {
      const at = y(price);
      if (at > 0 && at < height) this.rule(left, at, right - left, 0, ink);
    }
  }
}

const zoneKey = (p: MarketParams) => [p.symbol, ...(p.zone ?? [])].join();
function sum(p: Profile): number {
  let total = 0;
  for (let r = 0; r < p.count; r++) total += p.at(r, 0) + p.at(r, 1);
  return total;
}
