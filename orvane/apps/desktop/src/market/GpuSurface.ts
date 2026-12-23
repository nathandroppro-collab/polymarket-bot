import { createRenderer, RectBatch, type Api, type RectRenderer } from "@orvane/renderer";
import { app } from "../state";
import { formatNumber, formatTime, zoneOffset } from "../format";
import { aim, aimed } from "./cursor";
import type { ViewData } from "./frame";
import { crosses, niceStep, timeStep } from "./scale";
import type { InstrumentStatus } from "./status";
import { Surface, type Ink } from "./surface";

const RETRY_MS = 500;
const DAY = 86_400_000;
export const AXIS = 78;

export interface GpuEvents {
  onView: (view: ViewData) => void;
  /** Valeurs sous le curseur, ou les dernières. */
  onReadout(text: string): void;
  onApi(api: Api | null): void;
  /** Alt + clic sur une barre. */
  onAnchor?(ms: number): void;
  /** Maj + glisser : période choisie ; fin nulle : jusqu'à maintenant. */
  onZone?(zone: readonly [number, number]): void;
}

/** Panneau dessiné par la carte graphique, le texte restant sur un canevas 2D posé dessus. */
export abstract class GpuSurface extends Surface {
  protected readonly batch = new RectBatch();
  protected renderer: RectRenderer | null = null;
  protected cursor: { x: number; y: number } | null = null;
  private disposed = false;
  /** Pertes de la carte : après deux, WebGPU est abandonné pour ce panneau. */
  private losses = 0;

  constructor(
    host: HTMLElement,
    protected readonly events: GpuEvents,
  ) {
    super(host, events.onView);
    void this.connect();
    this.listen("pointermove", (e) => {
      const box = host.getBoundingClientRect();
      this.cursor = { x: e.clientX - box.left, y: e.clientY - box.top };
      this.dirty = true;
    });
    this.listen("pointerleave", () => {
      this.cursor = null;
      aim(this, null);
      this.dirty = true;
    });
  }

  override dispose(): void {
    this.disposed = true;
    super.dispose();
    this.renderer?.dispose();
    this.renderer = null;
  }
  protected override resized(): void {
    const canvas = this.renderer && this.host.querySelector("canvas");
    if (!canvas) return;
    canvas.width = Math.round(this.width * this.scale);
    canvas.height = Math.round(this.height * this.scale);
  }
  protected get plot(): number {
    return Math.max(10, this.width - AXIS);
  }
  /**
   * Annonce le point visé ici, ou montre celui visé dans un autre panneau du même
   * instrument. `x` et `y` placent une heure et un prix ; hors du cadre : `NaN`.
   */
  protected share(
    symbol: string,
    here: { price: number | null; ms: number | null } | null,
    place: { x?: (ms: number) => number; y?: (price: number) => number; bottom: number },
    info: InstrumentStatus,
  ): void {
    if (here) {
      aim(this, { symbol, ...here });
      return;
    }
    if (this.cursor) aim(this, null);
    const there = aimed(this, symbol);
    if (!there) return;
    const { ctx } = this;
    const x = there.ms === null ? NaN : (place.x?.(there.ms) ?? NaN);
    const y = there.price === null ? NaN : (place.y?.(there.price) ?? NaN);
    ctx.save();
    ctx.strokeStyle = this.ink.accent;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    if (x >= 0 && x < this.plot) {
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, place.bottom);
    }
    const inside = y > 0 && y < place.bottom;
    if (inside) {
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(this.plot, Math.round(y) + 0.5);
    }
    ctx.stroke();
    ctx.restore();
    if (inside && there.price !== null)
      this.tag(y, this.price(there.price, info), "raised", this.width - AXIS);
  }
  /** Glisser horizontalement, en pixels. */
  protected onDrag(move: (dx: number, dy: number) => void): void {
    let from: { x: number; y: number } | null = null;
    this.listen("pointerdown", (e) => {
      if (e.button !== 0 || e.altKey || e.shiftKey) return;
      from = { x: e.clientX, y: e.clientY };
      this.host.setPointerCapture(e.pointerId);
    });
    this.listen("pointerup", () => (from = null));
    this.listen("pointercancel", () => (from = null));
    this.listen("pointermove", (e) => {
      if (!from) return;
      move(e.clientX - from.x, e.clientY - from.y);
      from = { x: e.clientX, y: e.clientY };
    });
  }

  /** Rectangle en pixels CSS, aligné sur ceux de l'écran. */
  protected box(x: number, y: number, w: number, h: number, ink: Ink, alpha = 1): void {
    const s = this.scale;
    const [left, top] = [Math.round(x * s), Math.round(y * s)];
    const width = Math.max(1, Math.round((x + w) * s) - left);
    const height = Math.max(1, Math.round((y + h) * s) - top);
    this.batch.add(left, top, width, height, this.color(ink, alpha));
  }
  /** Trait d'un pixel d'écran. */
  protected rule(x: number, y: number, w: number, h: number, ink: Ink, alpha = 1): void {
    const s = this.scale;
    const [width, height] = [Math.round(w * s) || 1, Math.round(h * s) || 1];
    this.batch.add(Math.round(x * s), Math.round(y * s), width, height, this.color(ink, alpha));
  }
  /** Étiquette de prix sur l'axe. */
  protected tag(y: number, text: string, ink: "buy" | "sell" | "raised", left = this.plot): void {
    this.box(left + 1, y - this.rowHeight / 2, AXIS, this.rowHeight, ink);
    this.text(text, this.width - 8, y, ink === "raised" ? "text" : "ground", "right");
  }
  protected price(ticks: number, info: InstrumentStatus): string {
    if (Number.isNaN(ticks)) return "–";
    return formatNumber(ticks * info.priceStep, app.get().settings, info.priceDecimals);
  }
  private *steps(
    info: InstrumentStatus,
    { low, high }: { low: number; high: number },
    height: number,
  ): Generator<[number, number]> {
    // Jamais deux graduations pour un même prix.
    const step = Math.max(
      1,
      niceStep(((high - low) / (height / 52)) * info.priceStep) / info.priceStep,
    );
    for (let p = Math.ceil(low / step) * step; p < high; p += step)
      yield [p, ((high - p) / (high - low)) * height];
  }
  /** Traits horizontaux, à placer sous le reste du dessin. */
  protected grid(
    info: InstrumentStatus,
    range: { low: number; high: number },
    height: number,
  ): void {
    for (const [, y] of this.steps(info, range, height))
      this.rule(0, y, this.plot, 0, "line", 0.55);
  }
  /** Fond, graduations et étiquettes de l'axe des prix. `free` : hauteurs à ne pas recouvrir. */
  protected priceAxis(
    info: InstrumentStatus,
    range: { low: number; high: number },
    height: number,
    free: readonly number[],
    left = this.plot,
  ): void {
    this.box(left, 0, AXIS, height, "panel");
    this.rule(left, 0, 0, height, "line");
    for (const [p, at] of this.steps(info, range, height)) {
      this.rule(left, at, 4, 0, "line");
      if (at > 8 && at < height - 8 && free.every((f) => Math.abs(at - f) > this.rowHeight))
        this.text(this.price(p, info), this.width - 8, at, "muted", "right");
    }
  }
  /** Traits et heures de l'axe du temps, pour des instants croissants. */
  protected timeAxis(
    count: number,
    time: (i: number) => number,
    x: (i: number) => number,
    bottom: number,
    msPerPixel: number,
    first = 1,
  ): void {
    if (count === 0) return;
    const { settings } = app.get();
    const step = timeStep(86 * msPerPixel);
    const offset = zoneOffset(time(count - 1), settings);
    for (let i = Math.max(1, first); i < count; i++) {
      const [before, t] = [time(i - 1), time(i)];
      if (!crosses(before, t, step, offset)) continue;
      const at = x(i);
      this.rule(at, 0, 0, bottom, "line", 0.55);
      const day = crosses(before, t, DAY, offset);
      const text = formatTime(t, settings, day ? "day" : step < 60_000 ? "second" : "minute");
      const half = this.ctx.measureText(text).width / 2;
      if (at - half > 0 && at + half < this.plot)
        this.text(text, at, bottom + this.rowHeight / 2, day ? "text" : "muted", "center");
    }
    this.rule(0, bottom, this.width, 0, "line");
  }

  /** Peut changer pendant une attente. */
  private alive(): boolean {
    return !this.disposed;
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
}
