import { heatColor, heatLevel, type Color } from "@orvane/renderer";
import { formatNumber, formatTime } from "../format";
import { unitOf } from "../pairs/registry";
import { app, dictionary } from "../state";
import { OrderLines } from "../trading/OrderLines";
import { short } from "./FlowView";
import {
  absorptionRadius,
  bubbleGrid,
  bubbleRadius,
  Bubbles,
  drawAbsorption,
  spread,
  drawBubble,
  flows,
  referenceVolume,
} from "./bubbles";
import { Bars, type ViewRequest } from "./frame";
import { AXIS, GpuSurface, type GpuEvents } from "./GpuSurface";
import { columnStep, HEIGHT, HeatStore, readHeat, rowGroup, thresholds } from "./heat";
import { heatRamp } from "./heatStyle";
import type { MarketParams } from "./instruments";
import { readProfile, type Profile } from "./marks";
import { Refills, type Refill } from "./refills";
import { Side } from "./side";
import { instrument } from "./status";

/** Largeurs du profil des échanges et du carnet du moment, à droite. */
const TRADED = 84;
const BOOK = 104;
/** Hauteur de leurs titres. */
const HEAD = 20;
/** Entre l'instant présent et ces colonnes : le carnet du moment y est prolongé. */
const LEAD = 44;
/** Hauteur du bandeau de volume, et panneau au-dessous duquel il s'efface. */
const STRIP = 62;
const LEAST_HEIGHT = 300;
const SAMPLES = 6000;
const LEVELS_MS = 500;
/** Pas de temps par pixel : ouverture du panneau, puis valeur visée quand l'historique suffit. */
const [CLOSEST, USUAL] = [100, 500];
/** Un trou plus long sépare deux enregistrements. */
const HOLE_MS = 45_000;
const CANDLE_PX = 7;
const CANDLES = [
  ["1m", 60_000],
  ["5m", 300_000],
  ["15m", 900_000],
  ["1h", 3_600_000],
] as const;

/** Le carnet se lit sur fond sombre dans les deux thèmes. */
function dress(host: HTMLElement): void {
  host.dataset.theme = "dark";
  host.dataset.palette = app.get().settings.palette;
}

/** Ce que les shaders et le prolongement du carnet partagent. */
interface Tones {
  thresholds: number[];
  contrast: number;
  colors: readonly Color[];
}

export interface HeatEvents extends GpuEvents {
  /** Vrai si l'affichage est arrêté dans le passé ; la collecte continue. */
  onFrozen(frozen: boolean): void;
}

export class HeatView extends GpuSurface {
  private readonly own = new OrderLines(this.host, () => this.params.symbol, "chart");
  private front = new HeatStore();
  /** Carte en préparation après un zoom ou un déplacement : elle remplace l'autre une fois pleine. */
  private back = new HeatStore();
  private preparing = false;
  private readonly bubbles = new Bubbles();
  /** Volume qui donne le rayon de base, recalculé deux fois par seconde au plus. */
  private reference = { at: 0, volume: 1 };
  /** Millisecondes par pixel, et ticks par pixel (0 : adapté au premier carnet). */
  private pace = CLOSEST;
  /** L'utilisateur a choisi son zoom : il ne s'adapte plus à la durée connue. */
  private zoomed = false;
  /** Fin de la dernière interruption connue de l'enregistrement. */
  private began = -Infinity;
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
  private grip: "map" | "price" | "time" = "map";
  /** Chandeliers et VWAP du jour. */
  private readonly bars = new Bars();
  private barsKey = "";
  private readonly history = new Side(
    1000,
    () => {
      const { symbol, vwap, candles } = this.params;
      if ((!vwap && !candles) || this.width === 0 || !this.tip) return null;
      const [interval] = this.candle;
      const key = `${symbol}|${interval}`;
      if (key !== this.barsKey) {
        this.barsKey = key;
        this.bars.data = new Float64Array(0);
        this.bars.epoch = -1;
      }
      const { epoch, lastStart: from } = this.bars;
      return { kind: "graph", symbol, interval, epoch, from, anchor: 1 };
    },
    (view) => {
      if (view.quality === "none") return;
      this.bars.receive(view.body);
      this.dirty = true;
    },
  );
  /** Volume échangé par prix pendant la période affichée. */
  private profile: Profile | null = null;
  private readonly exchanged = new Side(
    LEVELS_MS,
    () => {
      const { symbol, area } = this.params;
      if (!this.sides.traded || !this.tip || !this.ticks || this.height === 0) return null;
      const { from, to } = this.frame();
      const known = this.profile;
      // Des lignes de trois pixels, d'après la hauteur du dernier profil reçu.
      const tall = known ? (known.count * known.group) / this.ticks : this.height;
      const range = [Math.max(0, from), this.right === null ? 0 : to] as const;
      const rows = Math.max(10, Math.min(1000, Math.round(tall / 3)));
      return { kind: "profile", symbol, span: "day", rows, area, range };
    },
    (view) => {
      if (view.quality === "none") return;
      this.profile = readProfile(view.body, view.quality === "estimated");
      this.dirty = true;
    },
  );

  private readonly refills = new Refills();
  private readonly refilled = new Side(
    1000,
    () => {
      const { symbol, refills } = this.params;
      if (!refills || !this.tip || this.width === 0) return null;
      return { kind: "hidden", symbol, after: this.refills.rank };
    },
    (view) => {
      if (view.quality === "none") return;
      this.refills.receive(view.body);
      this.dirty = true;
    },
  );

  constructor(
    host: HTMLElement,
    private params: MarketParams,
    protected override readonly events: HeatEvents,
  ) {
    super(host, events);
    this.listen("pointerdown", () => {
      const { x = 0, y = 0 } = this.cursor ?? {};
      this.grip = x > this.width - AXIS ? "price" : y > this.bottom ? "time" : "map";
    });
    this.onDrag((dx, dy) => {
      this.dirty = true;
      if (this.grip === "price") {
        this.stretch(Math.exp(dy / 160));
        return;
      }
      if (this.grip === "time") {
        this.zoom(Math.exp(-dx / 160));
        return;
      }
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
      if (e.altKey || onAxis) this.stretch(factor);
      else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))
        this.pan((e.deltaX || e.deltaY) * this.pace);
      else this.zoom(factor, this.cursor?.x);
      this.dirty = true;
    });
  }

  override dispose(): void {
    this.own.dispose();
    this.history.dispose();
    this.exchanged.dispose();
    this.refilled.dispose();
    super.dispose();
  }
  protected override dress(): void {
    dress(this.host);
  }
  configure(params: MarketParams): void {
    this.history.hurry();
    this.exchanged.hurry();
    this.refilled.hurry();
    if (params.symbol !== this.params.symbol) {
      this.profile = null;
      this.began = -Infinity;
      this.front.open(0, 0, 0);
      this.back.open(0, 0, 0);
      this.bubbles.forget();
      this.refills.forget();
      this.own.forget();
      this.ticks = this.bin = this.tip = 0;
      this.book.values = new Float32Array(0);
      this.info.reading = false;
      this.follow();
    }
    this.params = params;
    this.tones.at = 0;
    this.dirty = true;
  }
  /** Étire ou resserre les prix. */
  private stretch(factor: number): void {
    this.ticks = Math.max(this.bin / 40, this.ticks * factor);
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
    this.right ??= this.end;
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

  /** Colonnes de droite : elles s'effacent quand la place manque. */
  private get sides(): { traded: number; book: number } {
    const { traded, book } = this.params;
    return {
      traded: traded && this.width >= 640 ? TRADED : 0,
      book: book && this.width >= 360 ? BOOK : 0,
    };
  }
  protected override get plot(): number {
    const { traded, book } = this.sides;
    return Math.max(10, this.width - AXIS - traded - book);
  }
  private get strip(): number {
    return this.params.strip !== "off" && this.height >= LEAST_HEIGHT ? STRIP : 0;
  }
  /** Bas de la carte. */
  private get bottom(): number {
    return this.height - this.rowHeight - this.strip;
  }
  /** Bord droit quand la vue suit le direct. */
  private get edge(): number {
    return this.tip + Math.min(LEAD, this.plot / 6) * this.pace;
  }
  private get end(): number {
    return this.right ?? this.edge;
  }
  /** Durée des chandeliers : la plus courte qui se lit. */
  private get candle(): (typeof CANDLES)[number] {
    return CANDLES.find(([, ms]) => ms / this.pace >= CANDLE_PX) ?? CANDLES[3];
  }
  /** Début de l'historique local. */
  private get since(): number {
    return Math.min(this.info.fine || Infinity, this.info.coarse || Infinity);
  }
  private pan(ms: number): void {
    if (!this.tip) return;
    const least = Math.min(this.edge, this.since + this.plot * this.pace * 0.5);
    const right = Math.max(least, this.end + ms);
    this.right = right >= this.edge ? null : right;
    this.events.onFrozen(this.right !== null);
  }
  /** Montre les dernières 24 heures, toute la durée gardée. */
  day(): void {
    this.follow();
    this.zoom(Infinity);
  }
  private zoom(factor: number, x = this.plot): void {
    this.zoomed = true;
    // De dix pixels par seconde à une journée dans le panneau.
    const most = 86_400_000 / this.plot;
    const pace = Math.max(100, Math.min(most, this.pace * factor));
    if (this.right !== null) this.right += (x - this.plot) * (this.pace - pace);
    this.pace = pace;
  }

  /**
   * L'enregistrement en cours peut n'avoir que quelques secondes : le zoom s'ouvre à mesure
   * qu'il s'allonge, au lieu de montrer un panneau presque vide.
   */
  private fit(): void {
    const { front } = this;
    if (this.zoomed || this.right !== null || !Number.isFinite(front.tip)) return;
    const first = front.resumed(HOLE_MS / front.step);
    if (first !== null) this.began = Math.max(this.began, first * front.step);
    const since = Math.max(this.began, Math.min(this.since, this.tip));
    const pace = (this.tip - since) / Math.max(10, this.plot - LEAD);
    const wanted = Math.max(CLOSEST, Math.min(USUAL, pace));
    if (Math.abs(wanted - this.pace) > this.pace * 0.02) this.pace = wanted;
  }

  /** Fenêtre visible : rangs des colonnes et prix extrêmes. */
  private frame() {
    const span = this.plot * this.pace;
    const [from, to] = [this.end - span, this.end];
    const coarse = from < this.info.fine && this.info.coarse < this.info.fine;
    const { detail } = this.params;
    // Des cases plus grosses en hauteur le sont aussi en largeur.
    const step = columnStep(this.pace, this.plot, coarse, Math.max(1, detail / 2)) * 1000;
    const half = (this.ticks * this.bottom) / 2;
    const center = this.center ?? 0;
    return {
      from,
      to,
      step,
      a: Math.floor(from / step),
      b: Math.ceil(to / step) - 1,
      low: center - half,
      high: center + half,
      group: rowGroup(this.bin || 1, Math.max(this.ticks * detail, (half * 2.5) / HEIGHT)),
    };
  }
  protected ask(): ViewRequest {
    const { symbol, bubbles, absorption, spacing } = this.params;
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
        bubbleGrid(this.pace, this.ticks, spacing * Math.max(1, bubbles)),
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
      // Une paire dont le pas de cotation est gros s'ouvre sur assez de lignes pour se lire.
      if (this.ticks === 0)
        this.ticks = Math.max(middle * 0.004, this.bin * 48) / Math.max(100, this.height);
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
      this.fit();
    }
    this.dirty = true;
  }

  protected paint(): void {
    const { batch, renderer, params, plot, front, ctx, bottom } = this;
    if (!renderer) return;
    batch.clear();
    const info = instrument(params.symbol);
    if (!info || this.center === null) {
      renderer.draw(batch, this.color("ground"));
      return;
    }
    const { settings } = app.get();
    const t = dictionary();
    const s = this.scale;
    const f = this.frame();
    const foot = this.height - this.rowHeight;
    const y = (p: number) => ((f.high - p) / (f.high - f.low)) * bottom;
    const x = (ms: number) => ((ms - f.from) / (f.to - f.from)) * plot;
    const ready = front.step > 0;
    const step = front.step || 1000;
    const [a, b] = [Math.floor(f.from / step), Math.ceil(f.to / step) - 1];
    if (ready) front.show(a, b);
    const tones: Tones = {
      thresholds: this.levels(a, b, f.low, f.high, info.priceStep * info.qtyStep),
      contrast: params.contrast,
      colors: heatRamp(params.heatColors),
    };
    const quantity = (q: number) => short(q * info.qtyStep, settings);

    if (ready && this.right === null) this.ahead(x(this.tip), bottom, y, tones);
    this.timeAxis(
      b - a + 1,
      (i) => (a + i) * step,
      (i) => x((a + i) * step),
      foot,
      this.pace,
    );
    const strip = this.strip ? this.flow(f, bottom, foot, x, quantity) : null;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plot, bottom);
    ctx.clip();
    if (params.candles) this.candles(f, x, y);
    if (ready && params.quotes) this.quotes(a, b, step, x, y);
    if (params.vwap) this.average(x, y);
    const middle = (this.info.bid + this.info.ask) / 2;
    if (params.last && this.right === null) this.lastPrice(y(middle), x(this.tip));
    const refilled = params.refills ? this.reloads(f, x, y, quantity) : "";
    const pointed = this.volumes(f, x, y, quantity, info.priceStep * info.qtyStep) || refilled;
    this.missing(f.from, a, b, step, x, bottom);
    if (ready) this.legend(tones, quantity, unitOf(params.symbol));
    ctx.restore();

    const { traded, book } = this.sides;
    const [first, second] = [plot, plot + traded];
    this.box(first, 0, traded + book, bottom, "panel");
    ctx.save();
    ctx.beginPath();
    ctx.rect(first, HEAD, traded + book, bottom - HEAD);
    ctx.clip();
    if (traded) this.exchanges(first, traded, bottom, y);
    const share = this.current(second, book, bottom, y, quantity);
    ctx.restore();
    // Les barres passent sous les titres.
    this.box(first, 0, traded + book, HEAD, "panel");
    this.rule(first, HEAD, traded + book, 0, "line");
    if (traded) {
      const estimated = this.profile?.estimated;
      this.head(estimated ? t.flow.tradedEstimated : t.flow.tradedHead, first, traded);
    }
    if (book) this.head(t.flow.bookHead, second, book);
    this.axis(info, f, bottom);

    const { cursor } = this;
    let under = "";
    let aim: { price: number; ms: number } | null = null;
    if (cursor && cursor.x < this.width - AXIS && cursor.y < foot) {
      const ms = f.from + (cursor.x / plot) * (f.to - f.from);
      const price = f.high - (cursor.y / bottom) * (f.high - f.low);
      if (cursor.x < plot) this.rule(cursor.x, 0, 0, foot, "muted", 0.8);
      if (cursor.y < bottom) {
        this.rule(0, cursor.y, this.width - AXIS, 0, "muted", 0.8);
        this.tagAt(cursor.y, this.price(price, info), "raised");
      }
      if (cursor.x < plot && cursor.y < bottom) {
        const v = ready ? front.value(Math.floor(ms / step), price) : -1;
        aim = { price, ms };
        under = `   ${formatTime(ms, settings, "full")} ${this.price(price, info)} : ${v < 0 ? t.flow.unknown : quantity(v)}${pointed}`;
      } else if (cursor.x < plot) under = `   ${strip?.(ms) ?? ""}`;
      else under = `   ${this.price(price, info)} : ${this.sideValue(cursor.x, price, quantity)}`;
    }
    this.share(params.symbol, aim, { x, y, bottom }, info);
    this.own.last = () => middle * info.priceStep;
    this.own.place({
      y,
      price: (at) => f.high - (at / bottom) * (f.high - f.low),
      bottom,
      right: plot,
    });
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
      this.color("ground"),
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
            smooth: params.smooth,
            ...tones,
          }
        : undefined,
    );
  }

  /** Recalculés deux fois par seconde au plus : l'image ne scintille pas. */
  private levels(a: number, b: number, low: number, high: number, unit: number): number[] {
    const { scale, floor, ceiling, resting } = this.params;
    const { front } = this;
    const key = [scale, floor, ceiling, resting, front.step, front.group].join();
    const now = performance.now();
    if (key !== this.tones.key || now - this.tones.at > LEVELS_MS) {
      const rows = (high - low) / front.group;
      const jump = Math.max(1, Math.sqrt(((b - a + 1) * rows) / SAMPLES));
      const values: number[] = [];
      for (let t = a; t <= b; t += jump)
        for (let r = 0; r < rows; r += jump)
          values.push(front.value(Math.floor(t), low + Math.floor(r) * front.group));
      const least = resting ? resting / (((low + high) / 2) * unit) : 0;
      const cut = { floor: floor / 100, ceiling: ceiling / 100, least };
      this.tones = { at: now, key, levels: thresholds(values, scale, cut) };
    }
    return this.tones.levels;
  }

  /** Carnet du moment, prolongé de l'instant présent jusqu'aux colonnes de droite. */
  private ahead(left: number, bottom: number, y: (p: number) => number, tones: Tones): void {
    const { batch, plot, scale: s } = this;
    if (plot - left < 2) return;
    const { values, low, group } = this.book;
    const [from, to] = [Math.round(left * s), Math.round(plot * s)];
    batch.add(from, 0, to - from, Math.round(bottom * s), tones.colors[0]!);
    for (let r = 0; r < values.length; r++) {
      const v = values[r]!;
      if (!(v > 0)) continue;
      const level = heatLevel(v, tones.thresholds, tones.contrast);
      const top = Math.round(Math.max(0, y(low + (r + 1) * group)) * s);
      const end = Math.round(Math.min(bottom, y(low + r * group)) * s);
      if (level > 0.01 && end > top)
        batch.add(from, top, to - from, end - top, heatColor(level, tones.colors));
    }
    this.rule(left, 0, 0, bottom, "text", 0.45);
  }

  /** Bulles de volume et absorptions. Renvoie la description de ce qui est sous le curseur. */
  private volumes(
    f: { from: number; to: number },
    x: (ms: number) => number,
    y: (p: number) => number,
    quantity: (q: number) => string,
    unit: number,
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
      const size = (params.spacing * params.bubbles) / 1.6;
      const placed = list
        .filter((b) => (b.buy + b.sell) * b.price * unit >= params.dust)
        .map((b) => ({
          b,
          x: x(b.ms + bubbles.step / 2),
          y: y(b.price),
          radius: bubbleRadius(b.buy + b.sell, this.reference.volume, size),
        }))
        .filter((p) => p.radius >= 1.2)
        // Les petites par-dessus les grandes.
        .sort((a, b) => b.radius - a.radius);
      const colors = { buy: ink.buy, sell: ink.sell, edge: ink.ground };
      let over: (typeof placed)[number] | null = null;
      for (const p of placed) {
        drawBubble(ctx, p.b, p, colors, params.bubbleStyle);
        if (near(p)) over = p;
      }
      if (params.amounts)
        for (const p of placed) {
          const text = quantity(p.b.buy + p.b.sell);
          if (ctx.measureText(text).width > p.radius * 1.75) continue;
          this.text(text, p.x, p.y, params.bubbleStyle === "ring" ? "text" : "ground", "center");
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

  /** Niveaux rechargés : un trait le temps qu'ils ont tenu. Renvoie celui que vise le curseur. */
  private reloads(
    f: { from: number; to: number },
    x: (ms: number) => number,
    y: (p: number) => number,
    quantity: (q: number) => string,
  ): string {
    const { ctx, ink, cursor } = this;
    let under: Refill | null = null;
    for (const r of this.refills.list) {
      if (r.lastMs < f.from || r.firstMs > f.to) continue;
      const at = this.crisp(y(r.price + 0.5), 2);
      if (at < 0 || at > this.height) continue;
      const [left, right] = [x(r.firstMs), Math.max(x(r.lastMs), x(r.firstMs) + 8)];
      const line: [number, number][] = [
        [left, at],
        [right, at],
      ];
      this.polyline(line, "ground", 5);
      this.polyline(line, r.buys ? "buy" : "sell", 2);
      for (const end of [left, right]) {
        ctx.beginPath();
        ctx.moveTo(end, at - 5);
        ctx.lineTo(end + 5, at);
        ctx.lineTo(end, at + 5);
        ctx.lineTo(end - 5, at);
        ctx.closePath();
        ctx.fillStyle = r.buys ? ink.buy : ink.sell;
        ctx.strokeStyle = ink.ground;
        ctx.lineWidth = 1.5;
        ctx.fill();
        ctx.stroke();
      }
      const near = cursor && Math.abs(cursor.y - at) < 6;
      if (near && cursor.x > left - 6 && cursor.x < right + 6) under = r;
    }
    if (!under) return "";
    const { settings } = app.get();
    const score = formatNumber(under.score * 100, settings);
    return `   ${dictionary().flow.refilled(under.refills, quantity(under.executed), quantity(under.most), score)}`;
  }

  /** Meilleur achat et meilleure vente à la fin de chaque colonne, en marches. */
  private quotes(
    a: number,
    b: number,
    step: number,
    x: (ms: number) => number,
    y: (p: number) => number,
  ): void {
    const bid: [number, number][] = [];
    const ask: [number, number][] = [];
    for (let t = a; t <= Math.min(b, this.front.tip); t++) {
      const best = this.front.at(t);
      for (const at of [x(t * step), x((t + 1) * step)]) {
        bid.push([at, y(best.bid)]);
        ask.push([at, y(best.ask)]);
      }
    }
    // Un pixel d'écart garde les deux lignes visibles quand l'écart de prix est minuscule.
    for (const at of bid) at[1] = this.crisp(at[1] + 1, 1.5);
    for (const at of ask) at[1] = this.crisp(at[1] - 1, 1.5);
    // Un liseré sombre détache les lignes des murs les plus vifs.
    for (const line of [bid, ask]) this.polyline(line, "ground", 3);
    this.polyline(bid, "buy", 1.5);
    this.polyline(ask, "sell", 1.5);
  }

  private candles(
    f: { from: number; to: number },
    x: (ms: number) => number,
    y: (p: number) => number,
  ): void {
    const { ctx, bars, ink } = this;
    const [, length] = this.candle;
    const width = (length / this.pace) * 0.72;
    for (let i = 0; i < bars.length; i++) {
      const start = bars.at(i, 0);
      if (start + length < f.from || start > f.to) continue;
      const [open, high, low, close] = [1, 2, 3, 4].map((k) => y(bars.at(i, k))) as [
        number,
        number,
        number,
        number,
      ];
      const middle = Math.round(x(start + length / 2)) + 0.5;
      const color = close <= open ? ink.buy : ink.sell;
      const [top, end] = [Math.min(open, close), Math.max(open, close)];
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(middle, high);
      ctx.lineTo(middle, top);
      ctx.moveTo(middle, end);
      ctx.lineTo(middle, low);
      ctx.rect(middle - width / 2, top, width, Math.max(1, end - top));
      ctx.stroke();
    }
  }
  /** VWAP du jour, qui repart à minuit UTC. */
  private average(x: (ms: number) => number, y: (p: number) => number): void {
    const { bars } = this;
    const [, length] = this.candle;
    const points: [number, number][] = [];
    for (let i = 0; i < bars.length; i++) {
      const start = bars.at(i, 0);
      if (i && Math.floor(start / 86_400_000) !== Math.floor(bars.at(i - 1, 0) / 86_400_000))
        points.push([0, NaN]);
      points.push([x(start + length / 2), y(bars.at(i, 8))]);
    }
    this.polyline(points, "ground", 3.5);
    this.polyline(points, "accent", 1.75);
  }
  private lastPrice(y: number, from: number): void {
    const { ctx } = this;
    if (Number.isNaN(y)) return;
    ctx.save();
    ctx.setLineDash([2, 4]);
    ctx.globalAlpha = 0.6;
    this.polyline(
      [
        [0, Math.round(y) + 0.5],
        [from, Math.round(y) + 0.5],
      ],
      "text",
    );
    ctx.restore();
    this.polyline(
      [
        [from, Math.round(y) + 0.5],
        [this.plot, Math.round(y) + 0.5],
      ],
      "text",
      1.5,
    );
  }

  /** Dit où commence l'enregistrement et où il s'interrompt : le carnet passé n'existe nulle part. */
  private missing(
    from: number,
    a: number,
    b: number,
    step: number,
    x: (ms: number) => number,
    bottom: number,
  ): void {
    const t = dictionary();
    const { since, front } = this;
    if (this.info.reading) {
      this.label(t.flow.reading, 8, 12, "warn");
      return;
    }
    if (Number.isFinite(since) && since > from) {
      const at = x(since);
      this.rule(at, 0, 0, bottom, "warn");
      const text = t.flow.noBookBefore(formatTime(since, app.get().settings));
      if (this.ctx.measureText(text).width + 12 < at) this.label(text, at - 6, 12, "warn", "right");
      else this.label(text, Math.max(6, at + 6), 12, "warn");
    }
    let hole = -1;
    for (let c = Math.max(a, Math.ceil(since / step) + 1); c <= Math.min(b, front.tip); c++) {
      if (!front.known(c)) {
        if (hole < 0) hole = c;
        continue;
      }
      const [left, right] = [Math.max(0, x(hole * step)), x(c * step)];
      const width = this.ctx.measureText(t.flow.noBook).width;
      if (hole >= 0 && right - left > width + 20)
        this.label(t.flow.noBook, (left + right - width) / 2, 12, "muted");
      hole = -1;
    }
  }

  /** Échelle des couleurs, avec les quantités de ses deux bouts. */
  private legend(tones: Tones, quantity: (q: number) => string, unit: string): void {
    const { ctx, plot } = this;
    const [low, high] = [tones.thresholds[0]!, tones.thresholds.at(-1)!];
    if (plot < 420 || high > 1e30) return;
    const texts = [`≤ ${quantity(low)}`, `≥ ${quantity(high)} ${unit}`] as const;
    const wide = texts.map((text) => ctx.measureText(text).width) as [number, number];
    const bar = 110;
    const left = plot - LEAD - bar - wide[0] - wide[1] - 24;
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = this.ink.panel;
    ctx.fillRect(left - 6, 3, bar + wide[0] + wide[1] + 24, 18);
    ctx.globalAlpha = 1;
    this.text(texts[0], left, 12, "muted");
    const from = left + wide[0] + 6;
    const steps = 22;
    for (let i = 0; i < steps; i++) {
      const [r, g, b] = heatColor((i / (steps - 1)) ** tones.contrast, tones.colors);
      ctx.fillStyle = `rgb(${r * 255} ${g * 255} ${b * 255})`;
      ctx.fillRect(from + (i * bar) / steps, 8, bar / steps + 0.5, 8);
    }
    this.text(texts[1], from + bar + 6, 12, "text");
  }

  /** Volume échangé à chaque prix pendant la période affichée. */
  private exchanges(left: number, width: number, bottom: number, y: (p: number) => number): void {
    const { profile: p } = this;
    this.rule(left, 0, 0, bottom, "line");
    if (!p) return;
    let most = 1;
    for (let r = 0; r < p.count; r++) most = Math.max(most, p.at(r, 0) + p.at(r, 1));
    for (let r = 0; r < p.count; r++) {
      const [buy, sell] = [p.at(r, 0), p.at(r, 1)];
      const [top, end] = [y(p.base + (r + 1) * p.group), y(p.base + r * p.group)];
      if (end < 0 || top > bottom || buy + sell === 0) continue;
      const from = Math.max(0, top);
      const height = Math.max(1, Math.min(bottom, end) - from - (end - top > 3 ? 1 : 0));
      const alpha = r === p.poc ? 1 : r >= p.areaLow && r <= p.areaHigh ? 0.7 : 0.35;
      const size = (v: number) => ((width - 6) * v) / most;
      this.box(left + 1, from, size(sell), height, "sell", alpha);
      this.box(left + 1 + size(sell), from, size(buy), height, "buy", alpha);
      if (r === p.poc) this.box(left + width - 4, from, 3, height, "text");
    }
  }
  private head(text: string, left: number, width: number): void {
    if (this.ctx.measureText(text).width < width - 4)
      this.text(text, left + width / 2, HEAD / 2, "muted", "center");
  }

  /** Quantités au repos par prix. Renvoie la part des achats. */
  private current(
    left: number,
    width: number,
    bottom: number,
    y: (p: number) => number,
    quantity: (q: number) => string,
  ): number {
    const { values, low, group } = this.book;
    const middle = (this.info.bid + this.info.ask) / 2;
    const totals = { buy: 0, sell: 0 };
    // Des lignes assez hautes pour y écrire la quantité.
    const height = y(low) - y(low + group);
    const merged = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((n) => n * height >= 14) ?? 1000;
    const size = group * merged;
    const rows = { buy: new Map<number, number>(), sell: new Map<number, number>() };
    for (let r = 0; r < values.length; r++) {
      const [q, price] = [values[r]!, low + r * group];
      if (!(q > 0) || y(price) < 0 || y(price + group) > bottom) continue;
      const side = price + group / 2 < middle ? "buy" : "sell";
      totals[side] += q;
      const at = Math.floor(price / size);
      rows[side].set(at, (rows[side].get(at) ?? 0) + q);
    }
    const share = totals.buy / Math.max(1, totals.buy + totals.sell);
    if (!width) return share;
    this.rule(left, 0, 0, bottom, "line");
    const most = Math.max(1, ...rows.buy.values(), ...rows.sell.values());
    for (const side of ["buy", "sell"] as const)
      for (const [at, q] of rows[side]) {
        const [top, end] = [Math.max(0, y((at + 1) * size)), Math.min(bottom, y(at * size))];
        if (end - top < 1) continue;
        const wall = q >= most * 0.5;
        this.box(left + 1, top, ((width - 4) * q) / most, end - top - 1, side, wall ? 0.75 : 0.35);
        // Au prix du moment, une ligne peut porter les deux côtés : la plus grosse s'écrit.
        const other = rows[side === "buy" ? "sell" : "buy"].get(at) ?? 0;
        if (end - top > 11 && q >= other)
          this.text(quantity(q), left + 6, (top + end) / 2, wall ? "text" : "muted");
      }
    if (this.params.depth) {
      const deepest = Math.max(totals.buy, totals.sell, 1);
      for (const side of ["buy", "sell"] as const) {
        let sum = 0;
        const order = [...rows[side]].sort(([a], [b]) => (side === "buy" ? b - a : a - b));
        const points = order.map(([at, q]): [number, number] => {
          sum += q;
          return [left + 1 + ((width - 6) * sum) / deepest, y((at + 0.5) * size)];
        });
        this.polyline(points, "ground", 3);
        this.polyline(points, "text", 1.25);
      }
    }
    return share;
  }
  /** Quantité sous le curseur dans une colonne de droite. */
  private sideValue(x: number, price: number, quantity: (q: number) => string): string {
    const { profile: p, book, plot } = this;
    const t = dictionary().flow;
    if (x < plot + this.sides.traded) {
      const r = p ? Math.floor((price - p.base) / p.group) : -1;
      if (!p || r < 0 || r >= p.count) return `${t.tradedHead} 0`;
      return `${t.tradedHead} ${quantity(p.at(r, 1))} × ${quantity(p.at(r, 0))}`;
    }
    const q = book.values[Math.floor((price - book.low) / book.group)];
    return `${t.bookHead} ${q === undefined || Number.isNaN(q) ? t.unknown : quantity(q)}`;
  }

  /** Bandeau du bas. Renvoie de quoi lire la valeur sous le curseur. */
  private flow(
    f: { from: number; to: number },
    top: number,
    bottom: number,
    x: (ms: number) => number,
    quantity: (q: number) => string,
  ): (ms: number) => string {
    const { strip } = this.params;
    const { step } = this.bubbles;
    const t = dictionary().flow;
    this.box(0, top, this.width, bottom - top, "panel");
    this.rule(0, top, this.width, 0, "line");
    const list = flows(this.bubbles.shown(f.from, f.to));
    const width = Math.max(1, (step / this.pace) * 0.8);
    const side = (ms: number) => {
      const left = x(ms) + width * 0.1;
      return [Math.max(0, left), Math.max(0, Math.min(this.plot, left + width))] as const;
    };
    const inside = bottom - top - 8;
    let scale: number;
    let sum = 0;
    const totals = list.map((b) => (sum += b.buy - b.sell));
    if (strip === "volume") {
      scale = Math.max(1, ...list.map((b) => b.buy + b.sell));
      for (const b of list) {
        const [buy, sell] = [(inside * b.buy) / scale, (inside * b.sell) / scale];
        const [left, right] = side(b.ms);
        this.box(left, bottom - buy, right - left, buy, "buy", 0.85);
        this.box(left, bottom - buy - sell, right - left, sell, "sell", 0.85);
      }
    } else if (strip === "delta") {
      scale = Math.max(1, ...list.map((b) => Math.abs(b.buy - b.sell)));
      const middle = (top + bottom) / 2;
      for (const b of list) {
        const delta = b.buy - b.sell;
        const height = ((inside / 2) * Math.abs(delta)) / scale;
        const [left, right] = side(b.ms);
        const from = delta >= 0 ? middle - height : middle;
        this.box(left, from, right - left, height, delta >= 0 ? "buy" : "sell", 0.85);
      }
      this.rule(0, middle, this.plot, 0, "line");
    } else {
      const [low, high] = [Math.min(0, ...totals), Math.max(0, ...totals)];
      const y = (v: number) => bottom - 4 - (inside * (v - low)) / Math.max(1, high - low);
      this.rule(0, y(0), this.plot, 0, "line");
      this.polyline(
        list.map((b, i): [number, number] => [x(b.ms + step), y(totals[i]!)]),
        "text",
        1.5,
      );
      scale = totals.at(-1) ?? 0;
    }
    const names = { off: "", volume: t.stats[0]!, delta: t.stats[1]!, cvd: t.stripCvd };
    this.text(names[strip], this.plot + 6, top + 12, "text");
    const most = strip === "cvd" ? "" : "max ";
    this.text(most + quantity(scale), this.plot + 6, top + 28, "muted");
    return (ms) => {
      const at = list.findIndex((b) => ms >= b.ms && ms < b.ms + step);
      const b = list[at];
      if (!b) return "";
      return `${formatTime(b.ms, app.get().settings, "full")} : ${quantity(b.sell)} × ${quantity(b.buy)}   Δ ${quantity(b.buy - b.sell)}   ${t.stripCvd} ${quantity(totals[at]!)}`;
    };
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
