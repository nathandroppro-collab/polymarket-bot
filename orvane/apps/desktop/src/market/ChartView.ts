import { createRenderer, RectBatch, type Api, type RectRenderer } from "@orvane/renderer";
import { formatNumber, formatQuantity, formatTime, zoneOffset } from "../format";
import { app } from "../state";
import { Bars, type ViewData, type ViewRequest } from "./frame";
import type { MarketParams } from "./instruments";
import { crosses, niceStep, timeStep, Viewport } from "./scale";
import { instrument } from "./status";
import { Surface } from "./surface";

const DAY = 86_400_000;
const RETRY_MS = 500;
const AXIS = 78;
const [START, OPEN, HIGH, LOW, CLOSE, BUY, SELL] = [0, 1, 2, 3, 4, 5, 6];
/** Part de la hauteur donnée au volume. */
const VOLUME = 0.18;

export interface ChartEvents {
  onView: (view: ViewData) => void;
  /** Valeurs de la barre survolée, ou de la dernière. */
  onReadout(text: string): void;
  onApi(api: Api | null): void;
}

export class ChartView extends Surface {
  private readonly bars = new Bars();
  private readonly view = new Viewport();
  private readonly batch = new RectBatch();
  private renderer: RectRenderer | null = null;
  private disposed = false;
  /** Pertes de la carte : après deux, WebGPU est abandonné pour ce panneau. */
  private losses = 0;
  private cursor: { x: number; y: number } | null = null;
  private drag: number | null = null;

  constructor(
    host: HTMLElement,
    private params: MarketParams,
    private readonly events: ChartEvents,
  ) {
    super(host, events.onView);
    void this.connect();
    this.listen("pointerdown", (e) => {
      if (e.button !== 0) return;
      this.drag = e.clientX;
      host.setPointerCapture(e.pointerId);
    });
    this.listen("pointerup", () => (this.drag = null));
    this.listen("pointermove", (e) => {
      const box = host.getBoundingClientRect();
      this.cursor = { x: e.clientX - box.left, y: e.clientY - box.top };
      if (this.drag !== null) {
        this.view.pan((e.clientX - this.drag) / this.view.zoom, this.bars.length, this.plot);
        this.drag = e.clientX;
      }
      this.dirty = true;
    });
    this.listen("pointerleave", () => {
      this.cursor = null;
      this.dirty = true;
    });
    this.listen("dblclick", () => this.latest());
    this.listen("wheel", (e) => {
      e.preventDefault();
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))
        this.view.pan(-(e.deltaX || e.deltaY) / this.view.zoom, this.bars.length, this.plot);
      else this.zoom(Math.exp(-e.deltaY / 500), this.cursor?.x);
      this.dirty = true;
    });
  }

  configure(params: MarketParams): void {
    const other = params.symbol !== this.params.symbol || params.interval !== this.params.interval;
    this.params = params;
    if (!other) return;
    this.bars.epoch = -1;
    this.bars.data = new Float64Array(0);
    this.view.offset = 0;
    this.events.onReadout("");
    this.dirty = true;
  }
  /** Renvoie vrai si la touche a servi. */
  key(key: string): boolean {
    const page = this.plot / this.view.zoom / 4;
    if (key === "ArrowLeft") this.view.pan(5, this.bars.length, this.plot);
    else if (key === "ArrowRight") this.view.pan(-5, this.bars.length, this.plot);
    else if (key === "PageUp") this.view.pan(page, this.bars.length, this.plot);
    else if (key === "PageDown") this.view.pan(-page, this.bars.length, this.plot);
    else if (key === "Home") this.view.pan(Infinity, this.bars.length, this.plot);
    else if (key === "End") this.latest();
    else if (key === "+" || key === "=" || key === "ArrowUp") this.zoom(1.2);
    else if (key === "-" || key === "ArrowDown") this.zoom(1 / 1.2);
    else return false;
    this.dirty = true;
    return true;
  }
  override dispose(): void {
    this.disposed = true;
    this.renderer?.dispose();
    super.dispose();
  }

  protected ask(): ViewRequest {
    const { symbol, interval } = this.params;
    return { kind: "graph", symbol, interval, epoch: this.bars.epoch, from: this.bars.lastStart };
  }
  protected read(body: Float64Array): void {
    const { epoch } = this.bars;
    const added = this.bars.receive(body);
    // Une vue tournée vers le passé ne bouge pas quand une barre s'ajoute.
    if (this.view.offset > 0 && epoch === this.bars.epoch) this.view.offset += added;
    this.dirty = true;
  }
  protected override resized(): void {
    const canvas = this.renderer && this.host.querySelector("canvas");
    if (!canvas) return;
    canvas.width = Math.round(this.width * this.scale);
    canvas.height = Math.round(this.height * this.scale);
  }

  private get plot(): number {
    return Math.max(10, this.width - AXIS);
  }
  private zoom(factor: number, x = this.plot): void {
    this.view.scale(factor, x, this.bars.length, this.plot);
  }
  /** Peut changer pendant une attente. */
  private alive(): boolean {
    return !this.disposed;
  }
  private latest(): void {
    this.view.offset = 0;
    this.dirty = true;
  }
  private async connect(): Promise<void> {
    if (!this.alive()) return;
    this.renderer?.dispose();
    this.renderer = null;
    const lost = () => {
      this.losses += 1;
      // La carte met un instant à redevenir disponible.
      setTimeout(() => void this.connect(), RETRY_MS);
    };
    const only = this.losses < 2 ? undefined : "WebGL2";
    const renderer = await createRenderer(this.host, lost, only);
    if (!this.alive()) {
      renderer?.dispose();
      return;
    }
    this.renderer = renderer;
    this.events.onApi(renderer?.api ?? null);
    this.resized();
    this.dirty = true;
  }

  protected paint(): void {
    const { bars, batch, renderer, params } = this;
    if (!renderer) return;
    batch.clear();
    const info = instrument(params.symbol);
    const count = bars.length;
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
    const price = (ticks: number) =>
      formatNumber(ticks * info.priceStep, settings, info.priceDecimals);
    const line = (x: number, top: number, width: number, height: number, alpha = 1) =>
      batch.add(Math.round(x * s), Math.round(top * s), width, height, this.color("line", alpha));

    // Grille et graduations
    const step = niceStep(((high - low) / (volumeTop / 52)) * info.priceStep) / info.priceStep;
    const labels: [number, string][] = [];
    for (let p = Math.ceil(low / step) * step; p < high; p += step) {
      line(0, y(p), plot * s, 1, 0.55);
      labels.push([y(p), price(p)]);
    }
    const spacing = count > 1 ? (bars.at(count - 1, START) - bars.at(0, START)) / (count - 1) : DAY;
    const stepMs = timeStep((86 / this.view.zoom) * spacing);
    const offset = zoneOffset(bars.at(last, START), settings);
    for (let i = Math.max(1, first); i <= last; i++) {
      const t = bars.at(i, START);
      const before = bars.at(i - 1, START);
      if (!crosses(before, t, stepMs, offset)) continue;
      const x = this.view.x(i, count, plot);
      line(x, 0, 1, bottom * s, 0.55);
      const day = crosses(before, t, DAY, offset);
      const text = formatTime(t, settings, day ? "day" : "minute");
      const half = this.ctx.measureText(text).width / 2;
      if (x - half > 0 && x + half < plot)
        this.text(text, x, bottom + this.rowHeight / 2, day ? "text" : "muted", "center");
    }
    line(0, volumeTop, plot * s, 1);
    line(0, bottom, this.width * s, 1);

    // Chandeliers, mèches et volume, alignés sur les pixels de l'écran
    const wide = Math.max(1, Math.floor(this.view.zoom * s * 0.72));
    const body = wide > 2 && wide % 2 === 0 ? wide - 1 : wide;
    const wick = Math.max(1, Math.round(s));
    const inks = { buy: this.color("buy"), sell: this.color("sell") };
    const soft = { buy: this.color("buy", 0.6), sell: this.color("sell", 0.6) };
    for (let i = first; i <= last; i++) {
      const center = Math.round(this.view.x(i, count, plot) * s);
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

    // Axe des prix
    batch.add(Math.round(plot * s), 0, AXIS * s, bottom * s, this.color("panel"));
    line(plot, 0, 1, bottom * s);
    const close = bars.at(count - 1, CLOSE);
    const lastY = Math.min(volumeTop - 8, Math.max(8, y(close)));
    const lastInk = close >= bars.at(count - 1, OPEN) ? "buy" : "sell";
    for (const [at, text] of labels)
      if (at > 8 && at < volumeTop - 8 && Math.abs(at - lastY) > this.rowHeight)
        this.text(text, this.width - 8, at, "muted", "right");
    line(0, lastY, plot * s, 1);
    this.tag(lastY, price(close), lastInk);

    // Curseur
    const { cursor } = this;
    const inside = cursor && cursor.x < plot && cursor.y < bottom;
    const hovered = inside ? this.view.indexAt(cursor.x, count, plot) : count - 1;
    const index = Math.max(0, Math.min(count - 1, hovered));
    if (inside) {
      const ink = this.color("muted", 0.8);
      const x = Math.round(this.view.x(index, count, plot) * s);
      batch.add(x, 0, 1, bottom * s, ink);
      batch.add(0, Math.round(cursor.y * s), plot * s, 1, ink);
      if (cursor.y < volumeTop - 6)
        this.tag(cursor.y, price(high - (cursor.y / (volumeTop - 6)) * (high - low)), "raised");
    }
    const quantity = (ticks: number) => formatQuantity(ticks * info.qtyStep, settings, 3);
    const at = (field: number) => bars.at(index, field);
    this.events.onReadout(
      `${formatTime(at(START), settings, "full")}   O ${price(at(OPEN))}   H ${price(at(HIGH))}` +
        `   L ${price(at(LOW))}   C ${price(at(CLOSE))}   Vol ${quantity(at(BUY) + at(SELL))}` +
        `   Δ ${quantity(at(BUY) - at(SELL))}`,
    );
    renderer.draw(batch, this.color("panel"));
  }

  /** Étiquette de prix sur l'axe. */
  private tag(y: number, text: string, ink: "buy" | "sell" | "raised"): void {
    const s = this.scale;
    const h = this.rowHeight;
    const top = Math.round((y - h / 2) * s);
    const x = Math.round((this.plot + 1) * s);
    this.batch.add(x, top, AXIS * s, Math.round(h * s), this.color(ink));
    this.text(text, this.width - 8, y, ink === "raised" ? "text" : "ground", "right");
  }
}
