import { formatQuantity, formatTime } from "../format";
import { app, dictionary } from "../state";
import { BarSurface } from "./BarSurface";
import { Bars, type ViewRequest } from "./frame";
import type { MarketParams } from "./instruments";
import { instrument } from "./status";

const DAY = 86_400_000;
const [START, OPEN, HIGH, LOW, CLOSE, BUY, SELL] = [0, 1, 2, 3, 4, 5, 6];
const [VWAP, SPREAD] = [8, 9];
/** Part de la hauteur donnée au volume. */
const VOLUME = 0.18;

export class ChartView extends BarSurface {
  private readonly bars = new Bars();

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
      volume = Math.max(volume, bars.at(i, BUY) + bars.at(i, SELL));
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

    // Chandeliers, mèches et volume, alignés sur les pixels de l'écran
    const wide = Math.max(1, Math.floor(this.view.zoom * s * 0.72));
    const body = wide > 2 && wide % 2 === 0 ? wide - 1 : wide;
    const wick = Math.max(1, Math.round(s));
    const inks = { buy: this.color("buy"), sell: this.color("sell") };
    const soft = { buy: this.color("buy", 0.6), sell: this.color("sell", 0.6) };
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
        const sell = Math.round(bars.at(i, SELL) * unit);
        const buy = Math.round(bars.at(i, BUY) * unit);
        const base = Math.round(bottom * s);
        batch.add(left, base - sell, body, sell, soft.sell);
        batch.add(left, base - sell - buy, body, buy, soft.buy);
      }
    }
    this.averages(first, last, y, volumeTop - 6);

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
    const quantity = (ticks: number) => formatQuantity(ticks * info.qtyStep, settings, 3);
    const at = (field: number) => bars.at(index, field);
    const price = (field: number) => this.price(at(field), info);
    const vwap = Number.isNaN(at(VWAP)) ? "" : `   VWAP ${price(VWAP)}`;
    this.events.onReadout(
      `${formatTime(at(START), settings, "full")}   O ${price(OPEN)}   H ${price(HIGH)}` +
        `   L ${price(LOW)}   C ${price(CLOSE)}   Vol ${quantity(at(BUY) + at(SELL))}` +
        `   Δ ${quantity(at(BUY) - at(SELL))}${vwap}`,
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
  private named(y: (p: number) => number, height: number): void {
    const names = dictionary().flow.levels;
    this.bars.levels.forEach((p, i) => {
      const at = y(p);
      if (!(at > 8 && at < height - 4)) return;
      this.rule(0, at, this.plot, 0, "accent", 0.7);
      this.text(names[i]!, 6, at - 7, "accent");
    });
  }
}
