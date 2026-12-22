import { parseColor, type Color } from "@orvane/renderer";
import { useApp } from "../state";
import { follow } from "./cursor";
import { subscribe, type Subscriber } from "./feed";
import type { ViewData, ViewRequest } from "./frame";

const INKS = [
  "ground",
  "panel",
  "raised",
  "line",
  "text",
  "muted",
  "accent",
  "buy",
  "sell",
  "warn",
] as const;
export type Ink = (typeof INKS)[number];

/** Canevas 2D à la taille du panneau, abonné aux images d'état. */
export abstract class Surface implements Subscriber {
  dirty = true;
  protected readonly ctx: CanvasRenderingContext2D;
  protected width = 0;
  protected height = 0;
  protected scale = 1;
  protected ink = {} as Record<Ink, string>;
  protected rowHeight = 20;
  private readonly canvas = document.createElement("canvas");
  private readonly cleanup: (() => void)[] = [];

  constructor(
    protected readonly host: HTMLElement,
    private readonly onView: (view: ViewData) => void,
  ) {
    host.append(this.canvas);
    this.ctx = this.canvas.getContext("2d")!;
    const observer = new ResizeObserver(() => this.measure());
    observer.observe(host);
    this.cleanup.push(
      () => observer.disconnect(),
      subscribe(this),
      follow(this),
      useApp.subscribe((s, before) => {
        if (s.settings !== before.settings) this.restyle();
      }),
    );
    void document.fonts.ready.then(() => (this.dirty = true));
    this.measure();
    this.restyle();
  }

  protected abstract ask(): ViewRequest;
  /** `updatedMs` : dernière donnée de la bourse contenue dans la réponse. */
  protected abstract read(body: Float64Array, updatedMs: number): void;
  protected abstract paint(): void;

  request(): ViewRequest | null {
    return this.visible() ? this.ask() : null;
  }
  receive(view: ViewData): void {
    this.onView(view);
    if (view.quality !== "none") this.read(view.body, view.updatedMs);
  }
  draw(): void {
    if (!this.visible()) {
      this.dirty = true;
      return;
    }
    this.ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.paint();
  }
  dispose(): void {
    for (const end of this.cleanup) end();
    this.canvas.remove();
  }

  protected listen<K extends keyof HTMLElementEventMap>(
    type: K,
    handler: (e: HTMLElementEventMap[K]) => void,
    target: HTMLElement = this.host,
  ): void {
    target.addEventListener(type, handler, { passive: false });
    this.cleanup.push(() => target.removeEventListener(type, handler));
  }
  protected color(name: Ink, alpha = 1): Color {
    return parseColor(this.ink[name], alpha);
  }
  protected text(
    text: string,
    x: number,
    y: number,
    ink: Ink,
    align: CanvasTextAlign = "left",
  ): void {
    this.ctx.fillStyle = this.ink[ink];
    this.ctx.textAlign = align;
    this.ctx.fillText(text, x, y);
  }

  /** Texte posé sur un fond, pour rester lisible par-dessus un tracé. */
  protected label(text: string, x: number, y: number, ink: Ink, align?: "right"): void {
    const width = this.ctx.measureText(text).width;
    this.ctx.globalAlpha = 0.8;
    this.ctx.fillStyle = this.ink.panel;
    this.ctx.fillRect((align ? x - width : x) - 3, y - 7, width + 6, 14);
    this.ctx.globalAlpha = 1;
    this.text(text, x, y, ink, align);
  }

  /** Hauteur d'une ligne horizontale calée sur les pixels de l'écran : entre deux, elle serait floue. */
  protected crisp(y: number, width = 1): number {
    const s = this.scale;
    // Une épaisseur impaire se centre sur un pixel, une paire entre deux.
    const half = (Math.floor(width * s) % 2) / 2;
    return (Math.round(y * s - half) + half) / s;
  }

  /** Ligne brisée ; `NaN` l'interrompt. */
  protected polyline(points: readonly (readonly [number, number])[], ink: Ink, width = 1): void {
    const { ctx } = this;
    ctx.beginPath();
    let down = false;
    for (const [x, y] of points) {
      if (Number.isNaN(y)) down = false;
      else if (down) ctx.lineTo(x, y);
      else {
        ctx.moveTo(x, y);
        down = true;
      }
    }
    ctx.strokeStyle = this.ink[ink];
    ctx.lineWidth = width;
    ctx.stroke();
  }

  protected resized(): void {
    // Rien de plus pour un canevas 2D seul.
  }
  /** Styles à relire quand le panneau revient dans la page. */
  private unstyled = false;

  private visible(): boolean {
    return this.width > 0 && this.height > 0 && this.host.isConnected;
  }
  private measure(): void {
    this.scale = window.devicePixelRatio || 1;
    this.width = this.host.clientWidth;
    this.height = this.host.clientHeight;
    this.canvas.width = Math.round(this.width * this.scale);
    this.canvas.height = Math.round(this.height * this.scale);
    this.resized();
    if (this.unstyled) this.restyle();
    this.style();
    this.dirty = true;
  }
  /** Un panneau peut imposer son thème à son élément. */
  protected dress(): void {
    // Par défaut, celui de l'application.
  }
  private restyle(): void {
    // Un onglet caché est retiré de la page : ses styles y sont vides. Ils se lisent au retour.
    this.unstyled = !this.host.isConnected;
    if (this.unstyled) return;
    this.dress();
    const css = getComputedStyle(this.host);
    for (const name of INKS) this.ink[name] = css.getPropertyValue(`--${name}`).trim();
    this.rowHeight = Number.parseFloat(css.getPropertyValue("--row")) - 4;
    this.style();
    this.dirty = true;
  }
  /** Changer la taille d'un canevas efface aussi sa police. */
  private style(): void {
    const css = getComputedStyle(document.documentElement);
    this.ctx.font = `${css.getPropertyValue("--font").trim()} "IBM Plex Sans Condensed", sans-serif`;
    this.ctx.textBaseline = "middle";
    this.ctx.fontKerning = "none";
  }
}
