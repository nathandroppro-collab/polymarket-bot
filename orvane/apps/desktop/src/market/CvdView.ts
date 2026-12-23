import { formatTime } from "../format";
import { app, dictionary } from "../state";
import { BarSurface } from "./BarSurface";
import { short } from "./FlowView";
import { Bars, CVD, type ViewRequest } from "./frame";
import { AXIS } from "./GpuSurface";
import type { MarketParams } from "./instruments";
import { niceStep } from "./scale";
import { instrument } from "./status";
import type { Ink } from "./surface";

const DAY = 86_400_000;
const [START, OPEN, CLOSE, DELTA, TOTAL, LOW, HIGH, SIZES] = [0, 1, 4, 5, 6, 7, 8, 9];
const INKS: readonly Ink[] = ["muted", "text", "accent", "warn"];

/** Delta cumulé depuis l'ancre, sous le prix, et delta de chaque barre. */
export class CvdView extends BarSurface {
  private readonly bars = new Bars(CVD);

  protected get count(): number {
    return this.bars.length;
  }
  protected forget(): void {
    this.bars.epoch = -1;
  }
  protected start(index: number): number {
    return this.bars.at(index, START);
  }
  override configure(params: MarketParams): void {
    if (params.symbol !== this.params.symbol || params.interval !== this.params.interval)
      this.bars.data = new Float64Array(0);
    super.configure(params);
  }
  protected ask(): ViewRequest {
    const { symbol, interval, anchor } = this.params;
    const { epoch, lastStart: from } = this.bars;
    return { kind: "cvd", symbol, interval, epoch, from, anchor };
  }
  protected read(body: Float64Array): void {
    this.added(this.bars.receive(body));
  }

  /**
   * Cumul de chaque barre. Quand aucun ne remonte à l'ancre, faute de transactions passées, il
   * part de la première barre dont le delta est connu, dont le rang est rendu avec lui.
   */
  private totals(): { values: Float64Array; since: number } {
    const values = new Float64Array(this.count);
    let [known, since] = [false, -1];
    for (let i = 0; i < this.count; i++) {
      values[i] = this.bars.at(i, TOTAL);
      known ||= !Number.isNaN(values[i]);
    }
    if (known) return { values, since };
    let sum = NaN;
    for (let i = 0; i < this.count; i++) {
      const delta = this.bars.at(i, DELTA);
      if (Number.isNaN(delta)) sum = NaN;
      else if (Number.isNaN(sum)) [sum, since] = [delta, i];
      else sum += delta;
      values[i] = sum;
    }
    return { values, since };
  }

  /** Cumul de chaque tranche de taille depuis minuit UTC. */
  private sizes(first: number, last: number): Float64Array[] {
    const day = (i: number) => Math.floor(this.bars.at(i, START) / DAY);
    const out = INKS.map(() => new Float64Array(last - first + 1));
    // Le cumul commence au début de la journée, même s'il est hors de la vue.
    let start = first;
    while (start > 0 && day(start - 1) === day(first)) start -= 1;
    out.forEach((values, k) => {
      let total = 0;
      for (let i = start; i <= last; i++) {
        if (i > start && day(i) !== day(i - 1)) total = 0;
        // Une barre inconnue rend le reste de la journée inconnu.
        total += this.bars.at(i, SIZES + k);
        if (i >= first) values[i - first] = total;
      }
    });
    return out;
  }

  protected paint(): void {
    const { bars, batch, renderer, params, count, ctx, plot } = this;
    if (!renderer) return;
    batch.clear();
    const info = instrument(params.symbol);
    if (count === 0 || !info) {
      renderer.draw(batch, this.color("panel"));
      return;
    }
    const { settings } = app.get();
    const t = dictionary();
    const bottom = this.height - this.rowHeight;
    const [priceEnd, totalEnd] = [Math.round(bottom * 0.3), Math.round(bottom * 0.8)];
    const { first, last } = this.view.range(count, plot);
    const quantity = (q: number) => (Number.isNaN(q) ? "–" : short(q * info.qtyStep, settings));
    const each = (visit: (i: number) => void) => {
      for (let i = first; i <= last; i++) visit(i);
    };
    /** Échelle verticale d'un volet, d'après des valeurs connues. */
    const scale = (values: number[], top: number, end: number) => {
      const known = values.filter((v) => !Number.isNaN(v));
      let [low, high] = [Math.min(...known), Math.max(...known)];
      if (!known.length) [low, high] = [0, 1];
      if (high === low) high += 1;
      const pad = 8;
      return {
        low,
        high,
        y: (v: number) => end - pad - ((v - low) / (high - low)) * (end - top - 2 * pad),
      };
    };
    const spacing = count > 1 ? (bars.at(count - 1, START) - bars.at(0, START)) / (count - 1) : DAY;
    this.timeAxis(
      last + 1,
      (i) => bars.at(i, START),
      (i) => this.x(i),
      bottom,
      spacing / this.view.zoom,
      first,
    );
    const body = Math.max(1, this.view.zoom * 0.7);

    // Prix
    const prices: number[] = [];
    each((i) => prices.push(bars.at(i, CLOSE)));
    const price = scale(prices, 0, priceEnd);
    const line = (at: (i: number) => number): [number, number][] => {
      const points: [number, number][] = [];
      each((i) => points.push([this.x(i), at(i)]));
      return points;
    };
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plot, bottom);
    ctx.clip();
    this.polyline(
      line((i) => price.y(bars.at(i, CLOSE))),
      "text",
    );

    // CVD : barres avec leurs extrêmes, ou une ligne par tranche de taille
    const { values: totals, since } = this.totals();
    const values: number[] = [];
    const parts = params.split ? this.sizes(first, last) : [];
    if (params.split) for (const p of parts) values.push(...p);
    else
      each((i) => {
        const start = totals[i]! - bars.at(i, DELTA);
        values.push(totals[i]!, start);
        if (!Number.isNaN(bars.at(i, LOW)))
          values.push(start + bars.at(i, LOW), start + bars.at(i, HIGH));
      });
    const total = scale(values, priceEnd, totalEnd);
    if (total.low < 0 && total.high > 0) this.rule(0, total.y(0), plot, 0, "line");
    parts.forEach((p, k) => {
      const points = [...p].map((v, i): [number, number] => [this.x(first + i), total.y(v)]);
      this.polyline(points, INKS[k]!, 1.5);
    });
    if (!params.split)
      each((i) => {
        const end = totals[i]!;
        if (Number.isNaN(end)) return;
        const start = end - bars.at(i, DELTA);
        const ink = end >= start ? "buy" : "sell";
        const x = this.x(i);
        const [low, high] = [bars.at(i, LOW), bars.at(i, HIGH)];
        if (!Number.isNaN(low)) {
          const top = total.y(start + high);
          this.rule(x, top, 0, Math.max(1, total.y(start + low) - top), ink);
        }
        const top = total.y(Math.max(start, end));
        this.box(x - body / 2, top, body, Math.max(1, total.y(Math.min(start, end)) - top), ink);
      });

    // Delta de chaque barre
    let most = 1;
    each((i) => (most = Math.max(most, Math.abs(bars.at(i, DELTA)) || 0)));
    const zero = (totalEnd + bottom) / 2;
    const unit = ((bottom - totalEnd) / 2 - 3) / most;
    each((i) => {
      const d = bars.at(i, DELTA);
      if (Number.isNaN(d)) return;
      const h = Math.abs(d) * unit;
      this.box(this.x(i) - body / 2, d >= 0 ? zero - h : zero, body, h, d >= 0 ? "buy" : "sell");
    });
    ctx.restore();

    // Axes : un volet, une échelle
    this.box(plot, 0, AXIS, bottom, "panel");
    this.rule(plot, 0, 0, bottom, "line");
    for (const at of [priceEnd, totalEnd]) this.rule(0, at, this.width, 0, "line");
    const right = this.width - 8;
    for (const v of [price.low, price.high])
      this.text(this.price(v, info), right, price.y(v), "muted", "right");
    const step = niceStep((total.high - total.low) / Math.max(1, (totalEnd - priceEnd) / 44));
    for (let v = Math.ceil(total.low / step) * step; v <= total.high; v += step)
      this.text(quantity(v), right, total.y(v), "muted", "right");
    this.text(`±${quantity(most)}`, right, totalEnd + 10, "muted", "right");
    this.text(t.market.price, 6, 10, "muted");
    const title =
      since < 0 ? t.title.CVD : t.flow.cvdSince(formatTime(this.start(since), settings, "minute"));
    this.text(params.split ? t.flow.sizesSince : title, 6, priceEnd + 10, "muted");
    this.text(t.flow.delta, 6, totalEnd + 10, "muted");
    if (params.split)
      t.flow.sizes.forEach((name, k) => this.text(name, 6, priceEnd + 10 + (k + 1) * 15, INKS[k]!));

    let known = 0;
    each((i) => (known += Number(!Number.isNaN(bars.at(i, DELTA)))));
    if (known === 0) this.text(t.flow.unsplit, 6, (priceEnd + totalEnd) / 2, "muted");

    const { index, inside } = this.pointed(bottom);
    if (inside) this.cross(index, bottom);
    this.share(
      params.symbol,
      inside ? { ms: bars.at(index, START), price: null } : null,
      { x: (ms) => this.xOf(ms, spacing), bottom },
      info,
    );
    const at = (field: number) => bars.at(index, field);
    this.events.onReadout(
      `${formatTime(at(START), settings, "full")}   O ${this.price(at(OPEN), info)}` +
        `   C ${this.price(at(CLOSE), info)}   Δ ${quantity(at(DELTA))}   CVD ${quantity(totals[index]!)}` +
        `   Δ min ${quantity(at(LOW))}   Δ max ${quantity(at(HIGH))}`,
    );
    renderer.draw(batch, this.color("panel"));
  }
}
