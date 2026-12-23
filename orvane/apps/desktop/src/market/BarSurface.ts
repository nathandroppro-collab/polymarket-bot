import { GpuSurface, type GpuEvents } from "./GpuSurface";
import type { MarketParams } from "./instruments";
import { Viewport } from "./scale";

/** Mouvement à partir duquel un clic devient un tracé, en pixels. */
const DRAG_PX = 4;

/** Panneau dont l'axe horizontal est une suite de barres : déplacement et zoom communs. */
export abstract class BarSurface extends GpuSurface {
  protected readonly view: Viewport;
  /** Zone qu'on trace : ses deux barres, et l'endroit où elle a commencé. */
  protected drawing: { from: number; to: number; x: number } | null = null;

  constructor(
    host: HTMLElement,
    protected params: MarketParams,
    events: GpuEvents,
    zoom = { start: 8, most: 80 },
  ) {
    super(host, events);
    this.view = new Viewport(zoom.start, zoom.most);
    this.onDrag((dx) => this.view.pan(dx / this.view.zoom, this.count, this.plot));
    this.listen("pointerdown", (e) => {
      if (e.button !== 0 || !e.altKey || this.count === 0) return;
      const { index, inside } = this.pointed(this.height);
      if (inside) events.onAnchor?.(this.start(index));
    });
    this.listen("pointerdown", (e) => {
      if (e.button !== 0 || !e.shiftKey || !events.onZone || this.count === 0) return;
      const { index, inside } = this.pointed(this.height);
      if (!inside || !this.cursor) return;
      this.host.setPointerCapture(e.pointerId);
      this.drawing = { from: index, to: index, x: this.cursor.x };
      this.dirty = true;
    });
    this.listen("pointermove", () => {
      if (!this.drawing || !this.cursor) return;
      // Une barre qui s'ajoute décale les autres : un clic sans mouvement ne trace rien.
      const isDrag = Math.abs(this.cursor.x - this.drawing.x) >= DRAG_PX;
      const at = this.view.indexAt(this.cursor.x, this.count, this.plot);
      this.drawing.to = isDrag ? Math.max(0, Math.min(this.count - 1, at)) : this.drawing.from;
    });
    this.listen("pointercancel", () => (this.drawing = null));
    this.listen("pointerup", () => {
      const zone = this.drawing;
      this.drawing = null;
      this.dirty = true;
      if (!zone || zone.from === zone.to) return;
      const [a, b] = [Math.min(zone.from, zone.to), Math.max(zone.from, zone.to)];
      // La dernière barre est en cours : la zone la suit.
      events.onZone?.([this.start(a), b === this.count - 1 ? 0 : this.start(b + 1)]);
    });
    this.listen("dblclick", () => this.latest());
    this.listen("wheel", (e) => {
      e.preventDefault();
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))
        this.view.pan(-(e.deltaX || e.deltaY) / this.view.zoom, this.count, this.plot);
      else this.zoom(Math.exp(-e.deltaY / 500), this.cursor?.x);
      this.dirty = true;
    });
  }

  protected abstract get count(): number;
  protected abstract forget(): void;
  protected abstract start(index: number): number;

  configure(params: MarketParams): void {
    const other = params.symbol !== this.params.symbol || params.interval !== this.params.interval;
    const anchor = params.anchor !== this.params.anchor;
    this.params = params;
    this.dirty = true;
    if (anchor || other) this.forget();
    if (!other) return;
    this.view.offset = 0;
    this.events.onReadout("");
  }
  key(key: string): boolean {
    const page = this.plot / this.view.zoom / 4;
    const pan = (bars: number) => this.view.pan(bars, this.count, this.plot);
    if (key === "ArrowLeft") pan(5);
    else if (key === "ArrowRight") pan(-5);
    else if (key === "PageUp") pan(page);
    else if (key === "PageDown") pan(-page);
    else if (key === "Home") pan(Infinity);
    else if (key === "End") this.latest();
    else if (key === "+" || key === "=" || key === "ArrowUp") this.zoom(1.2);
    else if (key === "-" || key === "ArrowDown") this.zoom(1 / 1.2);
    else return false;
    this.dirty = true;
    return true;
  }

  protected x(i: number): number {
    return this.view.x(i, this.count, this.plot);
  }
  /** Barre sous le curseur, sinon la dernière. */
  protected pointed(bottom: number): { index: number; inside: boolean } {
    const { cursor, count } = this;
    const inside = cursor !== null && cursor.x < this.plot && cursor.y < bottom;
    const index = inside ? this.view.indexAt(cursor.x, count, this.plot) : count - 1;
    return { index: Math.max(0, Math.min(count - 1, index)), inside };
  }
  /** Milieu de la barre qui contient cette heure ; `NaN` hors des barres connues. */
  protected xOf(ms: number, step: number): number {
    let [low, high] = [0, this.count];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.start(middle) <= ms) low = middle + 1;
      else high = middle;
    }
    return low === 0 || ms - this.start(low - 1) > step ? NaN : this.x(low - 1);
  }
  /** Croix du curseur, calée sur une barre. */
  protected cross(index: number, bottom: number): void {
    this.rule(this.x(index), 0, 0, bottom, "muted", 0.8);
    this.rule(0, this.cursor!.y, this.plot, 0, "muted", 0.8);
  }
  private zoom(factor: number, x = this.plot): void {
    this.view.scale(factor, x, this.count, this.plot);
  }
  /** Une vue tournée vers le passé ne bouge pas quand une barre s'ajoute. */
  protected added(bars: number): void {
    if (this.view.offset > 0) this.view.offset += bars;
    this.dirty = true;
  }
  private latest(): void {
    this.view.offset = 0;
    this.dirty = true;
  }
}
