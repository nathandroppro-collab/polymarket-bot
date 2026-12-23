import { formatNumber, formatQuantity } from "../format";
import { compact } from "../pairs/format";
import { app, dictionary } from "../state";
import { OrderLines, quickOrder } from "../trading/OrderLines";
import { aim, aimed } from "./cursor";
import { DOM_HEADER, ROW, type ViewData, type ViewRequest } from "./frame";
import type { MarketParams } from "./instruments";
import { instrument } from "./status";
import { Surface, type Ink } from "./surface";

const [BID, ASK, BOUGHT, SOLD, ADDED, REMOVED] = [0, 1, 2, 3, 4, 5];
const WIDTHS = {
  sold: 17,
  bid: 20,
  price: 22,
  ask: 20,
  bought: 17,
  delta: 16,
  removed: 16,
  added: 16,
  total: 18,
};
type Column = keyof typeof WIDTHS;

/** Regroupement adapté au cours, en ticks : la puissance de dix proche d'un demi-point de base. */
export const naturalGroup = (ticks: number) =>
  10 ** Math.max(0, Math.round(Math.log10(ticks * 0.00005)));

export class DomView extends Surface {
  private readonly own = new OrderLines(this.host, () => this.params.symbol, "dom");
  /** Bords des colonnes d'achat et de vente du dernier dessin, pour les ordres au clic. */
  private edges: { bid: [number, number]; ask: [number, number] } | null = null;
  private body: Float64Array | null = null;
  /** Prix de la première ligne ; `null` : le moteur centre l'échelle. */
  private top: number | null = null;
  private manual = false;
  /** Hauteur du curseur dans le panneau. */
  private pointer: number | null = null;

  constructor(
    host: HTMLElement,
    private params: MarketParams,
    onView: (view: ViewData) => void,
    private readonly events: {
      onManual(manual: boolean): void;
      /** Début du cumul des échanges. */
      onSince(ms: number, complete: boolean): void;
      /** Part des achats dans le carnet visible, en %. */
      onBalance(share: number): void;
    },
  ) {
    super(host, onView);
    this.listen("wheel", (e) => {
      e.preventDefault();
      this.scroll(-Math.sign(e.deltaY) * 3);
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
    this.listen("click", (e) => {
      if (!this.params.clicks || !this.edges || !this.body) return;
      const info = instrument(this.params.symbol);
      const box = host.getBoundingClientRect();
      const row = Math.floor((e.clientY - box.top) / this.rowHeight) - 1;
      const x = e.clientX - box.left;
      const within = ([from, to]: [number, number]) => x >= from && x < to;
      const side = within(this.edges.bid) ? "buy" : within(this.edges.ask) ? "sell" : null;
      if (!info || !side || row < 0) return;
      const [top, step] = [this.body[0]!, this.body[1]!];
      const at = (ticks: number) => Number((ticks * info.priceStep).toFixed(info.priceDecimals));
      quickOrder(this.params.symbol, side, at(top - row * step), at(this.body[4]!), "dom");
    });
  }
  override dispose(): void {
    this.own.dispose();
    super.dispose();
  }

  configure(params: MarketParams): void {
    if (params.symbol !== this.params.symbol) {
      this.body = null;
      this.own.forget();
    }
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
    return Math.max(1, Math.ceil(this.height / this.rowHeight) - 1);
  }
  private get group(): number {
    const best = this.body?.[2];
    // Un carnet que la bourse regroupe au loin se lit au moins à ce pas.
    const least = instrument(this.params.symbol)?.coarse ?? 1;
    return this.params.group || (best ? Math.max(least, naturalGroup(best)) : 1);
  }
  private scroll(rows: number): void {
    const top = this.top ?? this.body?.[0];
    if (top === undefined) return;
    this.top = top + rows * this.group;
    this.manual = true;
    this.events.onManual(true);
  }

  protected ask(): ViewRequest {
    const { rows, group, top } = this;
    return { kind: "dom", symbol: this.params.symbol, rows, group, top };
  }
  protected read(body: Float64Array): void {
    this.body = body;
    this.events.onSince(body[5]!, body[6] === 1);
    // L'échelle reste fixe tant que le prix est dans la moitié centrale.
    const [top, step, bid] = [body[0]!, body[1]!, body[2]!];
    const row = (top - bid) / step;
    const steady = step === this.group && row > this.rows * 0.25 && row < this.rows * 0.75;
    if (!this.manual) this.top = steady ? top : null;
    this.dirty = true;
  }

  protected paint(): void {
    const info = instrument(this.params.symbol);
    const { body, ctx, width, height, rowHeight } = this;
    if (!info || !body) return;
    const { settings } = app.get();
    const t = dictionary();
    const count = (body.length - DOM_HEADER) / ROW;
    const [top, step, , , last] = body as unknown as [number, number, number, number, number];
    const cell = (row: number, field: number) => body[DOM_HEADER + row * ROW + field]!;
    const most = [0, 0, 0, 0, 0, 0];
    let mostDelta = 0;
    for (let r = 0; r < count; r++) {
      most.forEach((m, f) => (most[f] = Math.max(m, cell(r, f) || 0)));
      mostDelta = Math.max(mostDelta, Math.abs(cell(r, BOUGHT) - cell(r, SOLD)));
    }
    const depth = Math.max(most[BID]!, most[ASK]!);
    // Cumul à partir du meilleur prix, et moyenne des lignes fournies de chaque côté.
    const totals = new Float64Array(count);
    const sums = { bid: 0, ask: 0 };
    const filled = { bid: 0, ask: 0 };
    const add = (r: number, side: "bid" | "ask", field: number) => {
      const q = cell(r, field) || 0;
      if (q <= 0) return;
      sums[side] += q;
      filled[side] += 1;
      totals[r] = sums[side];
    };
    for (let r = 0; r < count; r++) add(r, "bid", BID);
    for (let r = count - 1; r >= 0; r--) add(r, "ask", ASK);
    const whole = sums.bid + sums.ask;
    const { wall } = this.params;
    const isWall = (q: number, side: "bid" | "ask") =>
      wall > 0 && filled[side] > 4 && q >= (wall * sums[side]) / filled[side];

    // Colonnes ajoutées quand la largeur le permet
    const names: Column[] = ["sold", "bid", "price", "ask", "bought"];
    if (width >= 430) names.push("delta");
    if (width >= 560) names.push("removed", "added");
    if (this.params.cumulative && width >= 300)
      names.splice(names.indexOf("bought") + 1, 0, "total");
    const share = names.map((n) => WIDTHS[n]);
    const total = share.reduce((a, b) => a + b);
    const digits = Math.min(3, info.qtyDecimals);
    // Des millions de jetons s'écrivent en abrégé ; une fraction de bitcoin, en entier.
    const large = Math.max(sums.bid, sums.ask, most[BOUGHT]!, most[SOLD]!) * info.qtyStep >= 1e6;
    const quantity = (q: number) =>
      large
        ? compact(q * info.qtyStep, settings)
        : formatQuantity(q * info.qtyStep, settings, digits);
    const lastRow = Math.round((top - last) / step);
    const label = {
      sold: t.market.sold,
      bid: t.market.bid,
      price: t.market.price,
      ask: t.market.ask,
      bought: t.market.bought,
      delta: t.flow.traded,
      removed: t.flow.removed,
      added: t.flow.added,
      total: t.flow.total,
    };

    let left = 0;
    const edges: { bid: [number, number]; ask: [number, number] } = { bid: [0, 0], ask: [0, 0] };
    names.forEach((name, k) => {
      const right = left + (share[k]! / total) * width;
      const w = right - left;
      if (name === "bid" || name === "ask") edges[name] = [left, right];
      const bar = (y: number, part: number, ink: Ink, fromRight: boolean, alpha = 0.28) => {
        const size = w * Math.min(1, part);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = this.ink[ink];
        ctx.fillRect(fromRight ? right - size : left, y, size, rowHeight - 1);
        ctx.globalAlpha = 1;
      };
      this.text(label[name], left + w / 2, rowHeight / 2, "muted", "center");
      for (let r = 0; r < count; r++) {
        const y = (r + 1) * rowHeight;
        const middle = y + rowHeight / 2;
        const price = top - r * step;
        const [bid, ask] = [cell(r, BID), cell(r, ASK)];
        const [bought, sold] = [cell(r, BOUGHT), cell(r, SOLD)];
        if (name === "price") {
          if (r === lastRow) {
            ctx.fillStyle = this.ink.raised;
            ctx.fillRect(left, y, w, rowHeight);
          }
          const text = formatNumber(price * info.priceStep, settings, info.priceDecimals);
          this.text(text, left + w / 2, middle, "text", "center");
        } else if (name === "bid") {
          // Au-delà de la profondeur envoyée par la bourse, la quantité est inconnue.
          if (bid > 0) {
            const big = isWall(bid, "bid");
            bar(y, bid / depth, "buy", true, big ? 0.7 : 0.28);
            this.text(quantity(bid), right - 6, middle, big ? "text" : "buy", "right");
          } else if (Number.isNaN(bid) && (Number.isNaN(ask) || price < last))
            this.text("?", right - 6, middle, "muted", "right");
        } else if (name === "ask") {
          if (ask > 0) {
            const big = isWall(ask, "ask");
            bar(y, ask / depth, "sell", false, big ? 0.7 : 0.28);
            this.text(quantity(ask), left + 6, middle, big ? "text" : "sell");
          } else if (Number.isNaN(ask) && (Number.isNaN(bid) || price > last))
            this.text("?", left + 6, middle, "muted");
        } else if (name === "sold" && sold > 0) {
          bar(y, sold / most[SOLD]!, "sell", true, 0.16);
          this.text(quantity(sold), right - 6, middle, "sell", "right");
        } else if (name === "bought" && bought > 0) {
          bar(y, bought / most[BOUGHT]!, "buy", false, 0.16);
          this.text(quantity(bought), left + 6, middle, "buy");
        } else if (name === "delta" && bought + sold > 0) {
          const delta = bought - sold;
          const ink = delta >= 0 ? "buy" : "sell";
          bar(y, Math.abs(delta) / mostDelta, ink, false, 0.16);
          this.text(quantity(delta), left + 6, middle, ink);
        } else if (name === "total" && totals[r]! > 0) {
          bar(y, totals[r]! / Math.max(sums.bid, sums.ask), bid > 0 ? "buy" : "sell", false, 0.16);
          this.text(quantity(totals[r]!), left + 6, middle, "muted");
        } else if (name === "removed" || name === "added") {
          const field = name === "added" ? ADDED : REMOVED;
          const q = cell(r, field);
          if (q > 0) {
            bar(y, q / Math.max(most[ADDED]!, most[REMOVED]!), "muted", false, 0.2);
            this.text(`${name === "added" ? "+" : "−"}${quantity(q)}`, left + 6, middle, "muted");
          }
        }
      }
      ctx.fillStyle = this.ink.line;
      if (k > 0) ctx.fillRect(Math.round(left), 0, 1, height);
      left = right;
    });
    // Ligne visée ici, ou dans un autre panneau du même instrument
    const there = aimed(this, this.params.symbol)?.price;
    const row =
      this.pointer !== null
        ? Math.floor(this.pointer / rowHeight) - 1
        : there === undefined || there === null
          ? -1
          : Math.round((top - Math.floor(there / step) * step) / step);
    if (this.pointer !== null && row >= 0 && row < count)
      aim(this, { symbol: this.params.symbol, price: top - row * step, ms: null });
    if (row >= 0 && row < count) {
      ctx.strokeStyle = this.ink.accent;
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, (row + 1) * rowHeight + 0.5, width - 1, rowHeight - 1);
    }
    this.edges = edges;
    this.own.last = () => last * info.priceStep;
    this.own.place({
      y: (price) => ((top - Math.floor(price / step) * step) / step + 1.5) * rowHeight,
      price: (at) => top - (Math.floor(at / rowHeight) - 1) * step,
      bottom: height,
      right: width,
    });
    // Équilibre du carnet visible, sous les titres.
    if (whole > 0) {
      const share = Math.round((width * sums.bid) / whole);
      ctx.fillStyle = this.ink.buy;
      ctx.fillRect(0, rowHeight - 2, share, 2);
      ctx.fillStyle = this.ink.sell;
      ctx.fillRect(share, rowHeight - 2, width - share, 2);
      this.events.onBalance((100 * sums.bid) / whole);
    }
  }
}
