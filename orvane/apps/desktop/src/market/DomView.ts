import { formatNumber, formatQuantity } from "../format";
import { app } from "../state";
import { DOM_HEADER, ROW, type ViewData, type ViewRequest } from "./frame";
import type { MarketParams } from "./instruments";
import { instrument } from "./status";
import { Surface } from "./surface";

export class DomView extends Surface {
  private body: Float64Array | null = null;
  /** Prix de la première ligne ; `null` : le moteur centre l'échelle. */
  private top: number | null = null;
  private manual = false;

  constructor(
    host: HTMLElement,
    private params: MarketParams,
    onView: (view: ViewData) => void,
    private readonly events: {
      onManual(manual: boolean): void;
      /** Début du cumul des échanges. */
      onSince(ms: number): void;
    },
  ) {
    super(host, onView);
    this.listen("wheel", (e) => {
      e.preventDefault();
      this.scroll(-Math.sign(e.deltaY) * 3);
    });
  }

  configure(params: MarketParams): void {
    if (params.symbol !== this.params.symbol) this.body = null;
    this.params = params;
    this.center();
  }
  center(): void {
    this.top = null;
    this.manual = false;
    this.events.onManual(false);
    this.dirty = true;
  }
  key(key: string): boolean {
    if (key === "ArrowUp") this.scroll(1);
    else if (key === "ArrowDown") this.scroll(-1);
    else if (key === "PageUp") this.scroll(this.rows - 2);
    else if (key === "PageDown") this.scroll(2 - this.rows);
    else if (key === "Home" || key === "End") this.center();
    else return false;
    return true;
  }

  private get rows(): number {
    return Math.max(1, Math.ceil(this.height / this.rowHeight));
  }
  private scroll(rows: number): void {
    const top = this.top ?? this.body?.[0];
    if (top === undefined) return;
    this.top = top + rows * this.params.group;
    this.manual = true;
    this.events.onManual(true);
  }

  protected ask(): ViewRequest {
    const { symbol, group } = this.params;
    return { kind: "dom", symbol, rows: this.rows, group, top: this.top };
  }
  protected read(body: Float64Array): void {
    this.body = body;
    this.events.onSince(body[5]!);
    // L'échelle reste fixe tant que le prix est dans la moitié centrale.
    const [top, step, bid] = [body[0]!, body[1]!, body[2]!];
    const row = (top - bid) / step;
    if (!this.manual) this.top = row > this.rows * 0.25 && row < this.rows * 0.75 ? top : null;
    this.dirty = true;
  }

  protected paint(): void {
    const info = instrument(this.params.symbol);
    const { body, ctx, width, height, rowHeight } = this;
    if (!info || !body) return;
    const { settings } = app.get();
    const count = (body.length - DOM_HEADER) / ROW;
    const [top, step, , , last] = body as unknown as [number, number, number, number, number];
    const cell = (row: number, field: number) => body[DOM_HEADER + row * ROW + field]!;
    let most = 0;
    for (let r = 0; r < count; r++) most = Math.max(most, cell(r, 0) || 0, cell(r, 1) || 0);

    // Ventes échangées, achat au carnet, prix, vente au carnet, achats échangés
    const edges = [0, 0.17, 0.39, 0.61, 0.83, 1].map((e) => Math.round(e * width));
    const digits = Math.min(3, info.qtyDecimals);
    const quantity = (q: number) => formatQuantity(q * info.qtyStep, settings, digits);
    const lastRow = Math.round((top - last) / step);
    for (let r = 0; r < count; r++) {
      const y = r * rowHeight;
      const middle = y + rowHeight / 2;
      const price = top - r * step;
      if (r === lastRow) {
        ctx.fillStyle = this.ink.raised;
        ctx.fillRect(edges[2]!, y, edges[3]! - edges[2]!, rowHeight);
      }
      const [bid, ask, bought, sold] = [cell(r, 0), cell(r, 1), cell(r, 2), cell(r, 3)];
      ctx.globalAlpha = 0.28;
      if (bid > 0) {
        const w = ((edges[2]! - edges[1]!) * bid) / most;
        ctx.fillStyle = this.ink.buy;
        ctx.fillRect(edges[2]! - w, y, w, rowHeight - 1);
      }
      if (ask > 0) {
        const w = ((edges[4]! - edges[3]!) * ask) / most;
        ctx.fillStyle = this.ink.sell;
        ctx.fillRect(edges[3]!, y, w, rowHeight - 1);
      }
      ctx.globalAlpha = 1;
      const priceText = formatNumber(price * info.priceStep, settings, info.priceDecimals);
      this.text(priceText, (edges[2]! + edges[3]!) / 2, middle, "text", "center");
      if (bid > 0) this.text(quantity(bid), edges[2]! - 6, middle, "buy", "right");
      if (ask > 0) this.text(quantity(ask), edges[3]! + 6, middle, "sell");
      // Au-delà de la profondeur envoyée par la bourse, la quantité est inconnue.
      if (Number.isNaN(bid) && Number.isNaN(ask)) {
        this.text("?", edges[2]! - 6, middle, "muted", "right");
        this.text("?", edges[3]! + 6, middle, "muted");
      } else if (Number.isNaN(bid) && price < last)
        this.text("?", edges[2]! - 6, middle, "muted", "right");
      else if (Number.isNaN(ask) && price > last) this.text("?", edges[3]! + 6, middle, "muted");
      if (sold > 0) this.text(quantity(sold), edges[1]! - 6, middle, "sell", "right");
      if (bought > 0) this.text(quantity(bought), edges[4]! + 6, middle, "buy");
    }
    ctx.fillStyle = this.ink.line;
    for (const x of edges.slice(1, 5)) ctx.fillRect(x, 0, 1, height);
  }
}
