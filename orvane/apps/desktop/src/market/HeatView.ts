import { parseColor, type Color } from "@orvane/renderer";
import { formatNumber, formatTime } from "../format";
import { app, dictionary } from "../state";
import { short } from "./FlowView";
import {
  absorptionRadius,
  bubbleGrid,
  bubbleRadius,
  Bubbles,
  drawAbsorption,
  spread,
  drawBubble,
  referenceVolume,
  SPACING,
} from "./bubbles";
import type { ViewRequest } from "./frame";
import { AXIS, GpuSurface, type GpuEvents } from "./GpuSurface";
import { columnStep, HEIGHT, HeatStore, readHeat, rowGroup, thresholds } from "./heat";
import type { MarketParams } from "./instruments";
import { instrument } from "./status";

/** Largeur du carnet du moment, à droite. */
const BOOK = 96;
const SAMPLES = 6000;
const LEVELS_MS = 500;
/** Violet : aucune autre information n'utilise cette teinte. */
const RAMPS = {
  dark: ["#1d1a18", "#33254a", "#64469a", "#ac86d6", "#f4eaff"],
  light: ["#f6f3ee", "#d9cbe8", "#a884cb", "#683c96", "#29104a"],
};

export interface HeatEvents extends GpuEvents {
  /** Vrai si l'affichage est arrêté dans le passé ; la collecte continue. */
  onFrozen(frozen: boolean): void;
}

export class HeatView extends GpuSurface {
  private front = new HeatStore();
  /** Carte en préparation après un zoom ou un déplacement : elle remplace l'autre une fois pleine. */
  private back = new HeatStore();
  private preparing = false;
  private readonly bubbles = new Bubbles();
  /** Volume qui donne le rayon de base, recalculé deux fois par seconde au plus. */
  private reference = { at: 0, volume: 1 };
  /** Millisecondes par pixel, et ticks par pixel (0 : adapté au premier carnet). */
  private pace = 500;
  private ticks = 0;
  /** Heure du bord droit ; `null` : suivre le direct. */
  private right: number | null = null;
  private center: number | null = null;
  /** Le prix est resté là où l'utilisateur l'a mis. */
  private held = false;
  private bin = 0;
  private asked: { store: HeatStore | null; a: number; b: number } = { store: null, a: 0, b: 0 };
  private info = { bid: NaN, ask: NaN, changes: 0, fine: NaN, coarse: NaN, reading: false };
  private book = { values: new Float32Array(0), low: 0, group: 1 };
  private tones = { at: 0, key: "", levels: thresholds([], "linear") };
  /** Heure de la dernière mise à jour du carnet. */
  private tip = 0;

  constructor(
    host: HTMLElement,
    private params: MarketParams,
    protected override readonly events: HeatEvents,
  ) {
    super(host, events);
    this.onDrag((dx, dy) => {
      if (dx) this.pan(-dx * this.pace);
      if (dy && this.center !== null) {
        this.center += dy * this.ticks;
        this.held = true;
      }
      this.dirty = true;
    });
    this.listen("dblclick", () => this.follow());
    this.listen("wheel", (e) => {
      e.preventDefault();
      const factor = Math.exp(e.deltaY / 500);
      const onAxis = this.cursor !== null && this.cursor.x > this.plot;
      if (e.altKey || onAxis) this.ticks = Math.max(this.bin / 40, this.ticks * factor);
      else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))
        this.pan((e.deltaX || e.deltaY) * this.pace);
      else this.zoom(factor, this.cursor?.x);
      this.dirty = true;
    });
  }

  configure(params: MarketParams): void {
    if (params.symbol !== this.params.symbol) {
      this.front.open(0, 0, 0);
      this.back.open(0, 0, 0);
      this.bubbles.forget();
      this.ticks = this.bin = this.tip = 0;
      this.book.values = new Float32Array(0);
      this.info.reading = false;
      this.follow();
    }
    this.params = params;
    this.tones.at = 0;
    this.dirty = true;
  }
  follow(): void {
    this.right = null;
    this.center = null;
    this.held = false;
    this.events.onFrozen(false);
    this.dirty = true;
  }
  /** Arrête l'affichage sur l'instant présent. */
  freeze(): void {
    this.right ??= this.tip;
    this.events.onFrozen(true);
  }
  key(key: string): boolean {
    const span = this.plot * this.pace;
    if (key === "ArrowLeft") this.pan(-span / 20);
    else if (key === "ArrowRight") this.pan(span / 20);
    else if (key === "PageUp") this.pan(-span * 0.8);
    else if (key === "PageDown") this.pan(span * 0.8);
    else if (key === "Home") this.pan(-Infinity);
    else if (key === "End") this.follow();
    else if (key === "+" || key === "=") this.zoom(1 / 1.25);
    else if (key === "-") this.zoom(1.25);
    else if (key === "ArrowUp") this.ticks /= 1.2;
    else if (key === "ArrowDown") this.ticks *= 1.2;
    else return false;
    this.dirty = true;
    return true;
  }

  protected override get plot(): number {
    return Math.max(10, this.width - AXIS - BOOK);
  }
  private get end(): number {
    return this.right ?? this.tip;
  }
  /** Début de l'historique local. */
  private get since(): number {
    return Math.min(this.info.fine || Infinity, this.info.coarse || Infinity);
  }
  private pan(ms: number): void {
    if (!this.tip) return;
    const least = Math.min(this.tip, this.since + this.plot * this.pace * 0.5);
    const right = Math.max(least, this.end + ms);
    this.right = right >= this.tip ? null : right;
    this.events.onFrozen(this.right !== null);
  }
  /** Montre les dernières 24 heures, toute la durée gardée. */
  day(): void {
    this.follow();
    this.zoom(Infinity);
  }
  private zoom(factor: number, x = this.plot): void {
    // De dix pixels par seconde à une journée dans le panneau.
    const most = 86_400_000 / this.plot;
    const pace = Math.max(100, Math.min(most, this.pace * factor));
    if (this.right !== null) this.right += (x - this.plot) * (this.pace - pace);
    this.pace = pace;
  }

  /** Fenêtre visible : rangs des colonnes et prix extrêmes. */
  private frame() {
    const span = this.plot * this.pace;
    const [from, to] = [this.end - span, this.end];
    const coarse = from < this.info.fine && this.info.coarse < this.info.fine;
    const step = columnStep(this.pace, this.plot, coarse) * 1000;
    const half = (this.ticks * (this.height - this.rowHeight)) / 2;
    const center = this.center ?? 0;
    return {
      from,
      to,
      step,
      a: Math.floor(from / step),
      b: Math.ceil(to / step) - 1,
      low: center - half,
      high: center + half,
      group: rowGroup(this.bin || 1, Math.max(this.ticks * 1.6, (half * 2.5) / HEIGHT)),
    };
  }
  protected ask(): ViewRequest {
    const { symbol, bubbles, absorption } = this.params;
    if (!this.bin || this.center === null) {
      // Premier échange : apprendre le prix et la hauteur des cases.
      this.asked.store = null;
      const last = {
        step: 1,
        group: 1,
        low: 0,
        rows: 2,
        from: Date.now() + 1e9,
        to: Date.now() + 2e9,
      };
      const dots = { step: 1, group: 1, from: last.from, strength: 0 };
      return { kind: "heat", symbol, ...last, dots };
    }
    const f = this.frame();
    let store = this.front;
    if (!store.matches(f.step, f.group, f.low, f.high)) {
      store = this.back;
      if (!store.matches(f.step, f.group, f.low, f.high)) {
        const low = Math.floor((this.center - (HEIGHT / 2) * f.group) / f.group) * f.group;
        store.open(f.step, f.group, low);
      }
      this.preparing = true;
    } else this.preparing = false;
    // La dernière colonne change encore ; une colonne manquante passe avant.
    const live = this.right === null ? Math.max(f.b, store.tip) : f.b;
    let a = Math.min(store.missing(f.a, f.b), Math.max(f.a, Math.min(store.tip, live)));
    if (!Number.isFinite(a)) a = f.a;
    // En direct, la colonne suivante a pu commencer depuis la dernière image.
    const b = this.right === null ? live + 64 : live;
    this.asked = { store, a, b };
    return {
      kind: "heat",
      symbol,
      step: f.step / 1000,
      group: f.group,
      low: store.low,
      rows: HEIGHT,
      from: a * f.step,
      to: (b + 1) * f.step,
      dots: this.bubbles.request(
        bubbleGrid(this.pace, this.ticks, SPACING * (bubbles || 1)),
        f.from,
        f.to,
        this.tip,
        absorption,
      ),
    };
  }
  protected read(body: Float64Array, updatedMs: number): void {
    const f = readHeat(body);
    if (!f) return;
    this.bin = f.bin;
    this.tip = updatedMs;
    if (this.asked.store) this.bubbles.receive(f.rest);
    if (this.info.reading && !f.reading) {
      this.front.forget();
      this.back.forget();
    }
    const { store, a, b } = this.asked;
    if (this.right === null || Number.isNaN(this.info.bid)) {
      this.info.bid = f.bid;
      this.info.ask = f.ask;
    }
    Object.assign(this.info, {
      changes: f.changes,
      fine: f.fineSince,
      coarse: f.coarseSince,
      reading: f.reading,
    });
    const middle = (f.bid + f.ask) / 2;
    if (!Number.isNaN(middle)) {
      if (this.ticks === 0) this.ticks = (middle * 0.004) / Math.max(100, this.height);
      // Le prix est recentré quand il approche d'un bord, sauf si l'utilisateur l'a placé.
      const reach = this.ticks * this.height * 0.3;
      if (this.center === null) this.center = middle;
      else if (!this.held && this.right === null && Math.abs(middle - this.center) > reach)
        this.center = middle;
    }
    if (store && f.group === store.group && f.low === store.low) {
      store.receive(f, a, b);
      if (this.right === null) this.book = { values: f.now.slice(), low: f.low, group: f.group };
      const v = this.frame();
      if (
        this.preparing &&
        store.missing(v.a, Math.min(v.b, store.tip)) > Math.min(v.b, store.tip)
      ) {
        [this.front, this.back] = [this.back, this.front];
        this.preparing = false;
        this.tones.at = 0;
      }
    }
    this.dirty = true;
  }

  protected paint(): void {
    const { batch, renderer, params, plot, front, ctx } = this;
    if (!renderer) return;
    batch.clear();
    const info = instrument(params.symbol);
    if (!info || this.center === null) {
      renderer.draw(batch, this.color("panel"));
      return;
    }
    const { settings } = app.get();
    const t = dictionary();
    const s = this.scale;
    const f = this.frame();
    const bottom = this.height - this.rowHeight;
    const y = (p: number) => ((f.high - p) / (f.high - f.low)) * bottom;
    const x = (ms: number) => ((ms - f.from) / (f.to - f.from)) * plot;
    const ready = front.step > 0;
    const step = front.step || 1000;
    const [a, b] = [Math.floor(f.from / step), Math.ceil(f.to / step) - 1];
    if (ready) front.show(a, b);

    this.timeAxis(
      b - a + 1,
      (i) => (a + i) * step,
      (i) => x((a + i) * step),
      bottom,
      this.pace,
    );
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plot, bottom);
    ctx.clip();
    if (ready) this.quotes(a, b, step, x, y);
    const pointed = this.volumes(f, x, y, (q) => short(q * info.qtyStep, settings));
    this.missing(f.from, x, bottom);
    ctx.restore();

    // Carnet du moment et axe des prix
    this.box(plot, 0, BOOK, bottom, "panel");
    this.rule(plot, 0, 0, bottom, "line");
    const share = this.current(plot, bottom, y);
    this.axis(info, f, bottom);

    const { cursor } = this;
    const quantity = (q: number) => short(q * info.qtyStep, settings);
    let under = "";
    let aim: { price: number; ms: number } | null = null;
    if (cursor && cursor.x < this.width - AXIS && cursor.y < bottom) {
      const price = f.high - (cursor.y / bottom) * (f.high - f.low);
      this.rule(0, cursor.y, this.width - AXIS, 0, "muted", 0.8);
      this.tagAt(cursor.y, this.price(price, info), "raised");
      if (cursor.x < plot) {
        const ms = f.from + (cursor.x / plot) * (f.to - f.from);
        this.rule(cursor.x, 0, 0, bottom, "muted", 0.8);
        const v = ready ? front.value(Math.floor(ms / step), price) : -1;
        aim = { price, ms };
        under = `   ${formatTime(ms, settings, "full")} ${this.price(price, info)} : ${v < 0 ? t.flow.unknown : quantity(v)}${pointed}`;
      }
    }
    this.share(params.symbol, aim, { x, y, bottom }, info);
    const { bid, ask, changes } = this.info;
    this.events.onReadout(
      `${this.price(bid, info)} / ${this.price(ask, info)}   ` +
        `${t.flow.balance(formatNumber(share * 100, settings))}   ` +
        `${t.flow.changes(formatNumber(changes, settings))}   ` +
        `${t.flow.column(formatNumber(step / 1000, settings), this.price(front.group, info))}${under}`,
    );
    const top = Math.max(1, front.group);
    renderer.draw(
      batch,
      this.color("panel"),
      ready
        ? {
            map: front.map,
            x: 0,
            y: 0,
            width: Math.round(plot * s),
            height: Math.round(bottom * s),
            first: f.from / step - Math.floor(a / front.map.width) * front.map.width,
            columns: (f.to - f.from) / step,
            bottom: (f.low - front.low) / top,
            rows: (f.high - f.low) / top,
            thresholds: this.levels(a, b, f.low, f.high),
            contrast: params.contrast,
            colors: this.colors(),
          }
        : undefined,
    );
  }

  private colors(): Color[] {
    return RAMPS[app.get().settings.theme].map((c) => parseColor(c));
  }
  /** Recalculés deux fois par seconde au plus : l'image ne scintille pas. */
  private levels(a: number, b: number, low: number, high: number): number[] {
    const key = [this.params.scale, this.front.step, this.front.group].join();
    const now = performance.now();
    if (key !== this.tones.key || now - this.tones.at > LEVELS_MS) {
      const { front } = this;
      const rows = (high - low) / front.group;
      const jump = Math.max(1, Math.sqrt(((b - a + 1) * rows) / SAMPLES));
      const values: number[] = [];
      for (let t = a; t <= b; t += jump)
        for (let r = 0; r < rows; r += jump)
          values.push(front.value(Math.floor(t), low + Math.floor(r) * front.group));
      this.tones = { at: now, key, levels: thresholds(values, this.params.scale) };
    }
    return this.tones.levels;
  }

  /** Bulles de volume et absorptions. Renvoie la description de ce qui est sous le curseur. */
  private volumes(
    f: { from: number; to: number },
    x: (ms: number) => number,
    y: (p: number) => number,
    quantity: (q: number) => string,
  ): string {
    const { ctx, ink, params, cursor, bubbles } = this;
    const t = dictionary().flow;
    let under = "";
    let nearest = Infinity;
    const near = (at: { x: number; y: number; radius: number }) => {
      if (!cursor) return false;
      const distance = Math.hypot(cursor.x - at.x, cursor.y - at.y);
      if (distance > Math.max(6, at.radius) || distance >= nearest) return false;
      nearest = distance;
      return true;
    };
    if (params.bubbles) {
      const list = bubbles.shown(f.from, f.to);
      const now = performance.now();
      if (now - this.reference.at > LEVELS_MS)
        this.reference = { at: now, volume: referenceVolume(list) };
      const size = (SPACING * params.bubbles) / 2;
      const placed = list
        .map((b) => ({
          b,
          x: x(b.ms + bubbles.step / 2),
          y: y(b.price),
          radius: bubbleRadius(b.buy + b.sell, this.reference.volume, size * 1.25),
        }))
        .filter((p) => p.radius >= 1)
        // Les petites par-dessus les grandes.
        .sort((a, b) => b.radius - a.radius);
      const colors = { buy: ink.buy, sell: ink.sell, edge: ink.ground };
      let over: (typeof placed)[number] | null = null;
      for (const p of placed) {
        drawBubble(ctx, p.b, p, colors);
        if (near(p)) over = p;
      }
      if (over) {
        ctx.beginPath();
        ctx.arc(over.x, over.y, over.radius + 1.5, 0, 2 * Math.PI);
        ctx.strokeStyle = ink.text;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        under = `   ${t.bubble(quantity(over.b.buy), quantity(over.b.sell))}`;
      }
    }
    if (params.absorption) {
      nearest = Infinity;
      const all = bubbles.absorptions
        .filter((a) => a.ms >= f.from && a.ms <= f.to)
        .map((a) => {
          const radius = absorptionRadius(a.strength, params.absorption);
          return { a, x: x(a.ms), y: y(a.price), radius };
        })
        .filter((p) => p.y > -p.radius && p.y < this.height + p.radius);
      const kept = spread(all);
      for (const p of kept) {
        drawAbsorption(ctx, p, ink[p.a.bought ? "sell" : "buy"], ink.ground);
        if (near(p))
          under = `   ${t.absorbed(p.a.bought, quantity(p.a.qty), formatNumber(p.a.strength, app.get().settings, 1))}`;
      }
      if (!under && kept.length < all.length) under = `   ${t.crowded(all.length - kept.length)}`;
    }
    return under;
  }

  /** Meilleur achat et meilleure vente à la fin de chaque colonne. */
  private quotes(
    a: number,
    b: number,
    step: number,
    x: (ms: number) => number,
    y: (p: number) => number,
  ): void {
    const bid: [number, number][] = [];
    const ask: [number, number][] = [];
    for (let t = a; t <= b; t++) {
      const best = this.front.at(t);
      const at = x((t + 0.5) * step);
      bid.push([at, y(best.bid)]);
      ask.push([at, y(best.ask)]);
    }
    this.polyline(bid, "buy", 1.25);
    this.polyline(ask, "sell", 1.25);
  }

  /** Dit où commence l'enregistrement : avant, aucun carnet n'existe. */
  private missing(from: number, x: (ms: number) => number, bottom: number): void {
    const t = dictionary();
    const { since } = this;
    if (this.info.reading) this.text(t.flow.reading, 8, 12, "warn");
    else if (Number.isFinite(since) && since > from) {
      const at = x(since);
      this.rule(at, 0, 0, bottom, "warn");
      const text = t.flow.noBookBefore(formatTime(since, app.get().settings));
      if (this.ctx.measureText(text).width + 12 < at) this.label(text, at - 6, 12, "warn", "right");
      else this.label(text, Math.max(6, at + 6), 12, "warn");
    }
  }

  /** Quantités au repos, et cumul depuis le meilleur prix. Renvoie la part des achats. */
  private current(left: number, bottom: number, y: (p: number) => number): number {
    const { values, low, group } = this.book;
    const { bid, ask } = this.info;
    const middle = (bid + ask) / 2;
    const rows: { price: number; q: number; buy: boolean }[] = [];
    let most = 0;
    for (let r = 0; r < values.length; r++) {
      const price = low + r * group;
      const [top, end] = [y(price + group), y(price)];
      if (end < 0 || top > bottom || !(values[r]! > 0)) continue;
      const q = values[r]!;
      rows.push({ price, q, buy: price + group / 2 < middle });
      most = Math.max(most, q);
    }
    const height = Math.max(1, y(low) - y(low + group));
    for (const { price, q, buy } of rows) {
      const top = Math.max(0, y(price + group));
      this.box(left + 1, top, ((BOOK - 6) * q) / most, height, buy ? "buy" : "sell", 0.75);
    }
    const sides = [rows.filter((r) => r.buy).reverse(), rows.filter((r) => !r.buy)];
    const totals = sides.map((side) => side.reduce((n, r) => n + r.q, 0));
    const deepest = Math.max(...totals, 1);
    for (const side of sides) {
      let sum = 0;
      const points = side.map((r): [number, number] => {
        sum += r.q;
        return [left + 1 + ((BOOK - 6) * sum) / deepest, y(r.price + group / 2)];
      });
      this.polyline(points, "text");
    }
    return totals[0]! / Math.max(1, totals[0]! + totals[1]!);
  }

  private axis(
    info: NonNullable<ReturnType<typeof instrument>>,
    range: { low: number; high: number },
    bottom: number,
  ): void {
    const { bid, ask } = this.info;
    const middle = (bid + ask) / 2;
    const at = ((range.high - middle) / (range.high - range.low)) * bottom;
    const free = Number.isNaN(at) ? [] : [at];
    this.priceAxis(info, range, bottom, free, this.width - AXIS);
    if (at > 8 && at < bottom - 8) this.tagAt(at, this.price(middle, info), "raised");
  }
  private tagAt(y: number, text: string, ink: "raised"): void {
    this.tag(y, text, ink, this.width - AXIS);
  }
}
