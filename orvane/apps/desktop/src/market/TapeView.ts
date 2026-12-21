import { formatNumber, formatQuantity, formatTime } from "../format";
import { app } from "../state";
import { TRADE, type ViewData, type ViewRequest } from "./frame";
import type { MarketParams } from "./instruments";
import { instrument } from "./status";
import { Surface } from "./surface";

const KEPT = 5000;
interface Trade {
  id: number;
  ms: number;
  price: number;
  qty: number;
  buy: boolean;
}

export class TapeView extends Surface {
  /** De la plus récente à la plus ancienne n'est vrai qu'à l'affichage : ici, ordre d'arrivée. */
  private trades: Trade[] = [];
  /** Transaction en haut de la vue ; `null` : suivre les plus récentes. */
  private anchor: number | null = null;

  constructor(
    host: HTMLElement,
    private params: MarketParams,
    onView: (view: ViewData) => void,
    private readonly onPaused: (paused: boolean) => void,
  ) {
    super(host, onView);
    this.listen("wheel", (e) => {
      e.preventDefault();
      this.scroll(Math.sign(e.deltaY) * 3);
    });
  }

  configure(params: MarketParams): void {
    if (params.symbol !== this.params.symbol) this.trades = [];
    this.params = params;
    this.follow();
  }
  follow(): void {
    this.anchor = null;
    this.onPaused(false);
    this.dirty = true;
  }
  key(key: string): boolean {
    const page = Math.floor(this.height / this.rowHeight) - 2;
    if (key === "ArrowDown") this.scroll(1);
    else if (key === "ArrowUp") this.scroll(-1);
    else if (key === "PageDown") this.scroll(page);
    else if (key === "PageUp") this.scroll(-page);
    else if (key === "Home" || key === "End") this.follow();
    else return false;
    return true;
  }

  protected ask(): ViewRequest {
    const after = this.trades.at(-1)?.id ?? 0;
    return { kind: "tape", symbol: this.params.symbol, after };
  }
  protected read(body: Float64Array): void {
    if (body.length === 0) return;
    for (let i = 0; i < body.length; i += TRADE)
      this.trades.push({
        id: body[i]!,
        ms: body[i + 1]!,
        price: body[i + 2]!,
        qty: body[i + 3]!,
        buy: body[i + 4] === 1,
      });
    if (this.trades.length > KEPT * 1.2) this.trades = this.trades.slice(-KEPT);
    this.dirty = true;
  }

  /** Transactions retenues, de la plus récente à la plus ancienne, à partir de l'ancre. */
  private *shown(): Generator<Trade> {
    const info = instrument(this.params.symbol);
    if (!info) return;
    const unit = info.priceStep * info.qtyStep;
    for (let i = this.trades.length - 1; i >= 0; i--) {
      const t = this.trades[i]!;
      if (this.anchor !== null && t.id > this.anchor) continue;
      if (t.price * t.qty * unit >= this.params.minimum) yield t;
    }
  }
  private scroll(rows: number): void {
    if (rows > 0) {
      let n = 0;
      for (const t of this.shown()) {
        this.anchor = t.id;
        if (n++ === rows) break;
      }
    } else if (this.anchor !== null) {
      const from = this.anchor;
      this.anchor = null;
      const newer: number[] = [];
      for (const t of this.shown()) {
        if (t.id <= from) break;
        newer.push(t.id);
      }
      this.anchor = newer.at(rows) ?? null;
    }
    this.onPaused(this.anchor !== null);
    this.dirty = true;
  }

  protected paint(): void {
    const info = instrument(this.params.symbol);
    if (!info) return;
    const { settings } = app.get();
    const { ctx, width, height, rowHeight } = this;
    const right = [0.52, 0.74, 1].map((r) => Math.round(8 + (width - 16) * r));
    let y = 0;
    for (const t of this.shown()) {
      if (y > height) break;
      const value = t.price * t.qty * info.priceStep * info.qtyStep;
      // Fond d'autant plus marqué que le montant est grand : 10 k, 100 k, 1 M.
      const weight = Math.min(3, Math.floor(Math.log10(Math.max(1, value))) - 3);
      const ink = t.buy ? "buy" : "sell";
      if (weight > 0) {
        ctx.globalAlpha = weight * 0.13;
        ctx.fillStyle = this.ink[ink];
        ctx.fillRect(0, y, width, rowHeight);
        ctx.globalAlpha = 1;
      }
      const middle = y + rowHeight / 2;
      this.text(formatTime(t.ms, settings, "milli"), 8, middle, "muted");
      const cells = [
        formatNumber(t.price * info.priceStep, settings, info.priceDecimals),
        formatNumber(t.qty * info.qtyStep, settings, info.qtyDecimals),
        formatQuantity(value, settings),
      ];
      this.text(cells[0]!, right[0]!, middle, ink, "right");
      this.text(cells[1]!, right[1]!, middle, "text", "right");
      this.text(cells[2]!, right[2]!, middle, weight > 0 ? "text" : "muted", "right");
      y += rowHeight;
    }
  }
}
