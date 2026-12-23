import { formatNumber, formatQuantity, formatTime } from "../format";
import { nowOf } from "../replay/clock";
import { app, dictionary } from "../state";
import { Bubbles } from "./bubbles";
import { aim } from "./cursor";
import { short } from "./FlowView";
import { Footprints } from "./footprint";
import type { ViewData, ViewRequest } from "./frame";
import { shortOf } from "../pairs/registry";
import { INTERVALS, MINUTES, type MarketParams } from "./instruments";
import { Orders } from "./orders";
import { cellGroup } from "./scale";
import { Side } from "./side";
import { distance, signals, type Signal } from "./signals";
import { instrument } from "./status";
import { Surface } from "./surface";

/** Barres lues. */
const BARS = 240;
/** Lignes de prix visées dans une barre moyenne : assez pour juger ses extrêmes. */
const CELLS = 14;
const EVER = 9e12;
const EVERY_MS = 1000;

export class SignalsView extends Surface {
  private readonly prints = new Footprints();
  private readonly orders = new Orders();
  private readonly absorbed = new Bubbles();
  private group = 0;
  private asked = { key: "", group: 1 };
  private list: Signal[] = [];
  /** Première ligne affichée. */
  private top = 0;
  private pointer: number | null = null;
  private stale = false;
  private readonly bars = new Side(
    EVERY_MS,
    () => this.flow(),
    (view) => {
      if (view.quality === "none" || view.body.length < 3) return;
      if (this.asked.key !== this.prints.key) return;
      const { rest } = this.prints.receive(view.body, this.asked.group);
      this.orders.receive(rest);
      this.settle();
      this.stale = this.dirty = true;
    },
  );
  private readonly dots = new Side(
    EVERY_MS,
    () => {
      const { symbol, absorption } = this.params;
      const from = this.prints.bars[0]?.start;
      if (!absorption || from === undefined) return null;
      const now = nowOf(symbol);
      const grid = { step: 0, group: 1 };
      const dots = this.absorbed.request(grid, from, now, now, absorption);
      return { kind: "dots", symbol, to: EVER, dots };
    },
    (view) => {
      if (view.quality === "none") return;
      this.absorbed.receive(view.body);
      this.stale = this.dirty = true;
    },
  );

  constructor(
    host: HTMLElement,
    private params: MarketParams,
    onView: (view: ViewData) => void,
    private readonly onCount: (text: string) => void,
  ) {
    super(host, onView);
    this.listen("wheel", (e) => {
      e.preventDefault();
      this.scroll(Math.sign(e.deltaY) * 3);
    });
    this.listen("pointermove", (e) => {
      this.pointer = e.clientY - host.getBoundingClientRect().top;
      this.dirty = true;
    });
    this.listen("pointerleave", () => {
      this.pointer = null;
      aim(this, null);
      this.dirty = true;
    });
  }
  override dispose(): void {
    this.bars.dispose();
    this.dots.dispose();
    super.dispose();
  }
  configure(params: MarketParams): void {
    if (params.symbol !== this.params.symbol || params.interval !== this.params.interval) {
      this.prints.forget();
      this.orders.forget();
      this.absorbed.forget();
      this.group = this.top = 0;
      this.list = [];
    }
    this.params = params;
    this.bars.hurry();
    this.dots.hurry();
    this.stale = this.dirty = true;
  }
  key(key: string): boolean {
    const page = this.rows - 1;
    if (key === "ArrowDown") this.scroll(1);
    else if (key === "ArrowUp") this.scroll(-1);
    else if (key === "PageDown") this.scroll(page);
    else if (key === "PageUp") this.scroll(-page);
    else if (key === "Home") this.scroll(-Infinity);
    else if (key === "End") this.scroll(Infinity);
    else return false;
    return true;
  }
  /** Lignes entières visibles, sous les titres. */
  private get rows(): number {
    return Math.max(1, Math.floor(this.height / this.rowHeight) - 1);
  }
  private scroll(rows: number): void {
    this.top = this.bounded(this.top + rows);
    this.dirty = true;
  }
  private bounded(top: number): number {
    return Math.max(0, Math.min(Math.max(0, this.list.length - this.rows), top));
  }

  /** Une demande par image garde le panneau à l'heure ; les barres viennent chaque seconde. */
  protected ask(): ViewRequest {
    return { kind: "tape", symbol: this.params.symbol, after: Number.MAX_SAFE_INTEGER };
  }
  protected read(): void {
    // Rien à garder : seule compte l'heure de la réponse.
  }
  private flow(): ViewRequest | null {
    if (this.width === 0) return null;
    const { symbol, interval, ratio, least, stack, area, big, cells } = this.params;
    const step = MINUTES[INTERVALS.indexOf(interval)]! * 60_000;
    const group = cells || this.group || 100;
    const key = [symbol, interval, group, ratio, least, stack, area].join();
    const fresh = key !== this.prints.key;
    this.prints.key = key;
    const from = Math.floor(nowOf(symbol) / step - BARS) * step;
    this.prints.trim(from);
    this.asked = { key, group };
    const revision = fresh ? 0 : this.prints.revision;
    return {
      ...{ kind: "flow", symbol, interval, from, to: EVER, revision },
      ...{ group, ratio, minimum: least, stack, area },
      orders: this.orders.request(big),
    };
  }
  /** Des lignes de prix à la mesure des barres, qui ne changent que si elles s'en éloignent. */
  private settle(): void {
    const { bars } = this.prints;
    if (this.params.cells || bars.length < 2) return;
    const sizes = bars.map((b) => b.high - b.low).sort((a, b) => a - b);
    const usual = Math.max(1, sizes[sizes.length >> 1]!);
    const rows = usual / (this.group || Infinity);
    if (rows < CELLS / 3 || rows > CELLS * 3) this.group = cellGroup(usual, CELLS, 1);
  }

  protected paint(): void {
    const info = instrument(this.params.symbol);
    if (!info) return;
    const { settings } = app.get();
    const t = dictionary().flow;
    const { ctx, width, height, rowHeight, params } = this;
    if (this.stale) {
      this.stale = false;
      const kinds = params.kinds.filter((k) => k !== "absorption" || params.absorption > 0);
      this.list = signals(this.prints.bars, this.orders.list, this.absorbed.absorptions, kinds);
      const buys = this.list.filter((s) => s.buy).length;
      this.onCount(
        t.signalCount(this.list.length, buys, this.list.length - buys) +
          (this.group || params.cells
            ? `   ${t.cell(this.price(params.cells || this.group, info))}`
            : ""),
      );
    }
    this.top = this.bounded(this.top);
    // Sur un panneau large, les colonnes restent proches des noms ; étroit, l'écart s'efface.
    const wide = Math.min(width, 860);
    const far = wide >= 520;
    const share = (r: number) => Math.round(8 + (wide - 16) * r);
    const [prices, notes, end] = [share(far ? 0.56 : 0.66), share(far ? 0.84 : 1), share(1)];
    const today = formatTime(nowOf(params.symbol), settings, "day");
    const last = this.prints.bars.at(-1)?.close ?? NaN;
    const base = shortOf(params.symbol);
    const dated = this.list.slice(this.top, this.top + this.rows + 1);
    const old = dated.some((s) => formatTime(s.ms, settings, "day") !== today);
    const left = 16 + ctx.measureText(old ? "00/00/0000 00:00:00" : "00:00:00").width;
    const [time, name, price, measure, gap] = t.signalHeads as [string, ...string[]];
    this.text(time, 8, rowHeight / 2, "muted");
    this.text(name!, left, rowHeight / 2, "muted");
    this.text(price!, prices, rowHeight / 2, "muted", "right");
    this.text(measure!, notes, rowHeight / 2, "muted", "right");
    if (far) this.text(gap!, end, rowHeight / 2, "muted", "right");
    ctx.fillStyle = this.ink.line;
    ctx.fillRect(0, rowHeight - 1, width, 1);
    const under = this.pointer === null ? 0 : Math.floor(this.pointer / rowHeight);
    const row = under > 0 ? under - 1 + this.top : -1;
    for (let i = this.top; i < this.list.length; i++) {
      const y = (i - this.top + 1) * rowHeight;
      if (y > height) break;
      const s = this.list[i]!;
      const middle = y + rowHeight / 2;
      const ink = s.buy ? "buy" : "sell";
      const value = Math.abs(s.qty) * s.high * info.priceStep * info.qtyStep;
      if (i === row) {
        ctx.fillStyle = this.ink.raised;
        ctx.fillRect(0, y, width, rowHeight);
        aim(this, { symbol: params.symbol, price: (s.low + s.high) / 2, ms: s.ms });
      }
      // Un trait de couleur donne le côté, comme dans les autres écrans.
      ctx.fillStyle = this.ink[ink];
      ctx.fillRect(0, y + 1, 3, rowHeight - 2);
      this.text(formatTime(s.ms, settings, old ? "full" : "second"), 8, middle, "muted");
      const range =
        s.low === s.high
          ? this.price(s.high, info)
          : `${this.price(s.low, info)} – ${this.price(s.high, info)}`;
      this.text(range, prices, middle, "text", "right");
      const free = prices - ctx.measureText(range).width - left - 8;
      this.text(this.fit(t.signalNames[s.kind][s.buy ? 0 : 1]!, free), left, middle, ink);
      const quantity = `${short(s.qty * info.qtyStep, settings)} ${base}`;
      const measured = {
        order: () => `${formatQuantity(value, settings)} USDT`,
        absorption: () => `${formatNumber(s.strength ?? 0, settings, 1)}×`,
        stack: () => `${s.strength} ${s.open ? t.untested : t.tested}`,
        divergence: () => `Δ ${quantity}`,
        spent: () => quantity,
        fragile: () => quantity,
      }[s.kind]();
      this.text(measured, notes, middle, s.open ? "text" : "muted", "right");
      if (far && !Number.isNaN(last)) {
        const away = Math.round(distance(s, last) * 1e4) / 100;
        const text = `${away > 0 ? "+" : ""}${formatNumber(away, settings, 2)} %`;
        this.text(text, end, middle, "muted", "right");
      }
    }
    if (this.list.length === 0) this.text(t.noSignal, 8, rowHeight * 1.5, "muted");
  }
  private price(ticks: number, info: { priceStep: number; priceDecimals: number }): string {
    return formatNumber(ticks * info.priceStep, app.get().settings, info.priceDecimals);
  }
  /** Coupe un texte trop long. */
  private fit(text: string, width: number): string {
    if (this.ctx.measureText(text).width <= width) return text;
    let end = text.length;
    while (end > 1 && this.ctx.measureText(`${text.slice(0, end)}…`).width > width) end -= 1;
    return `${text.slice(0, end)}…`;
  }
}
