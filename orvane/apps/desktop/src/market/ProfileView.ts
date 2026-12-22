import { formatNumber, formatTime } from "../format";
import { app, dictionary } from "../state";
import { short } from "./FlowView";
import type { ViewRequest } from "./frame";
import { AXIS, GpuSurface, type GpuEvents } from "./GpuSurface";
import type { MarketParams } from "./instruments";
import { instrument } from "./status";
import type { Ink } from "./surface";

const HEADER = 13;
const ROW = 5;
const REFRESH_MS = 500;

export class ProfileView extends GpuSurface {
  private body: Float64Array | null = null;
  private last = 0;

  constructor(
    host: HTMLElement,
    private params: MarketParams,
    events: GpuEvents,
  ) {
    super(host, events);
  }
  configure(params: MarketParams): void {
    if (params.symbol !== this.params.symbol || params.span !== this.params.span) this.body = null;
    this.params = params;
    this.last = 0;
    this.dirty = true;
  }
  /** Le profil entier est recalculé à chaque demande : deux fois par seconde suffisent. */
  override request(): ViewRequest | null {
    const now = performance.now();
    if (now - this.last < REFRESH_MS) return null;
    const view = super.request();
    if (view) this.last = now;
    return view;
  }
  key(): boolean {
    return false;
  }
  protected ask(): ViewRequest {
    const { symbol, span, area } = this.params;
    // Une ligne fait au moins trois pixels.
    return { kind: "profile", symbol, span, area, rows: Math.max(20, Math.floor(this.height / 3)) };
  }
  protected read(body: Float64Array): void {
    if (body.length <= HEADER) return;
    this.body = body.slice();
    this.dirty = true;
  }

  protected paint(): void {
    const { batch, renderer, body, params, plot } = this;
    if (!renderer) return;
    batch.clear();
    const info = instrument(params.symbol);
    if (!body || !info) {
      renderer.draw(batch, this.color("panel"));
      return;
    }
    const { settings } = app.get();
    const t = dictionary();
    const [group, from, to, complete, poc, areaLow, areaHigh, openHigh, openLow, vwap, spread] =
      body as unknown as number[];
    const [period, base] = [body[11]!, body[12]!];
    const count = (body.length - HEADER) / ROW;
    const at = (row: number, field: number) => body[HEADER + row * ROW + field]!;
    const range = { low: base - group!, high: base + (count + 1) * group! };
    const { height } = this;
    const y = (p: number) => ((range.high - p) / (range.high - range.low)) * height;
    const row = height / (count + 2);
    const mode = params.profile;
    const value = (r: number) => {
      const [buy, sell] = [at(r, 0), at(r, 1)];
      if (mode === "delta") return Math.abs(buy - sell);
      if (mode === "trades") return at(r, 2);
      if (mode === "tpo") return at(r, 3);
      return mode === "bidask" ? Math.max(buy, sell) : buy + sell;
    };
    let most = 1;
    for (let r = 0; r < count; r++) most = Math.max(most, value(r));
    this.grid(info, range, height);

    const left = 74;
    const width = plot - left - 8;
    for (let r = 0; r < count; r++) {
      const top = y(base + (r + 1) * group!);
      const [buy, sell] = [at(r, 0), at(r, 1)];
      const h = Math.max(1, row - (row > 3 ? 1 : 0));
      const inside = r >= areaLow! && r <= areaHigh!;
      const strong = inside ? 0.85 : 0.4;
      const size = (v: number) => (width * v) / most;
      if (mode === "volume") {
        this.box(left, top, size(sell), h, "sell", strong);
        this.box(left + size(sell), top, size(buy), h, "buy", strong);
      } else if (mode === "bidask") {
        const middle = left + width / 2;
        this.box(middle - size(sell) / 2, top, size(sell) / 2, h, "sell", strong);
        this.box(middle, top, size(buy) / 2, h, "buy", strong);
      } else {
        const ink: Ink = mode === "delta" ? (buy >= sell ? "buy" : "sell") : "muted";
        // Une seule période a visité ce prix, ailleurs qu'aux extrêmes : passage isolé.
        const single = mode === "tpo" && at(r, 3) === 1 && r > 0 && r < count - 1;
        this.box(left, top, size(value(r)), h, single ? "warn" : ink, strong);
      }
      const node = at(r, 4);
      if (node !== 0) this.box(left - 6, top, 4, Math.max(2, h), node > 0 ? "text" : "accent");
    }
    // Première heure, à gauche des lignes
    if (!Number.isNaN(openHigh!))
      this.box(left - 10, y(openHigh!), 2, y(openLow!) - y(openHigh!), "accent");

    const names = t.flow.profileLevels;
    const lines: [string, number, Ink][] = [
      [names[0]!, base + (areaHigh! + 1) * group!, "muted"],
      [names[1]!, base + (poc! + 0.5) * group!, "text"],
      [names[2]!, base + areaLow! * group!, "muted"],
      [names[3]!, vwap!, "accent"],
      [names[4]!, vwap! + spread!, "muted"],
      [names[5]!, vwap! - spread!, "muted"],
    ];
    const named = lines.map(([, p]) => y(p)).filter((p) => !Number.isNaN(p));
    this.priceAxis(info, range, height, named);
    // Deux noms trop proches se recouvriraient : le premier de la liste gagne.
    const used: number[] = [];
    for (const [name, p, ink] of lines) {
      if (Number.isNaN(p)) continue;
      this.rule(0, y(p), plot, 0, ink, ink === "muted" ? 0.6 : 1);
      if (used.some((u) => Math.abs(u - y(p)) < 14)) continue;
      used.push(y(p));
      this.text(name, 4, y(p) - 7, ink);
      this.box(plot + 1, y(p) - this.rowHeight / 2, AXIS, this.rowHeight, "raised");
      this.text(this.price(p, info), this.width - 8, y(p), "text", "right");
    }

    const { cursor } = this;
    let under = "";
    if (cursor && cursor.x < plot) {
      this.rule(0, cursor.y, plot, 0, "muted", 0.8);
      const r = Math.floor(
        (range.high - (cursor.y / height) * (range.high - range.low) - base) / group!,
      );
      if (r >= 0 && r < count) {
        const quantity = (q: number) => short(q * info.qtyStep, settings);
        const known = at(r, 2) > 0 ? `   ${formatNumber(at(r, 2), settings)} tx` : "";
        under =
          `   ${this.price(base + r * group!, info)} : ${quantity(at(r, 1))} × ${quantity(at(r, 0))}` +
          `${known}   TPO ${at(r, 3)}`;
      }
    }
    this.share(
      params.symbol,
      cursor && cursor.x < plot
        ? { ms: null, price: range.high - (cursor.y / height) * (range.high - range.low) }
        : null,
      { y, bottom: height },
      info,
    );
    this.events.onReadout(
      `${formatTime(from!, settings, "full")} → ${formatTime(to!, settings, "full")}` +
        `   ${t.flow.cell(this.price(group!, info))}   TPO ${period} min` +
        `${complete ? "" : `   ${t.flow.partial}`}${under}`,
    );
    renderer.draw(batch, this.color("panel"));
  }
}
