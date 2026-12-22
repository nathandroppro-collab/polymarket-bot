import { formatNumber, formatQuantity, formatTime } from "../format";
import { app, dictionary } from "../state";
import { TRADE, type ViewData, type ViewRequest } from "./frame";
import type { MarketParams } from "./instruments";
import { instrument } from "./status";
import { Surface } from "./surface";

const KEPT = 5000;
const SPEED_MS = 10_000;

let audio: AudioContext | null = null;
/** Un navigateur n'autorise le son qu'après un geste : cocher « Son » en est un. */
function wake(): void {
  audio ??= new AudioContext();
  void audio.resume();
}
function beep(buy: boolean): void {
  if (audio?.state !== "running") return;
  const now = audio.currentTime;
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.frequency.value = buy ? 880 : 330;
  volume.gain.setValueAtTime(0.12, now);
  volume.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
  tone.connect(volume).connect(audio.destination);
  tone.start(now);
  tone.stop(now + 0.2);
}
/** Exécutions d'un même ordre agressif : même heure et même côté, à la suite. */
const same = (a: Trade, b: Trade) => a.ms === b.ms && a.buy === b.buy;

interface Trade {
  id: number;
  ms: number;
  price: number;
  qty: number;
  buy: boolean;
  /** Dernier prix d'un ordre regroupé, et nombre d'exécutions. */
  to: number;
  count: number;
}

export class TapeView extends Surface {
  /** De la plus récente à la plus ancienne n'est vrai qu'à l'affichage : ici, ordre d'arrivée. */
  private trades: Trade[] = [];
  /** Transaction en haut de la vue ; `null` : suivre les plus récentes. */
  private anchor: number | null = null;

  /** Dernier ordre reçu, pas encore jugé pour le son : il peut grandir. */
  private shownSpeed = "";
  /** Part des achats dans le montant échangé sur dix secondes. */
  private share = NaN;
  private pending: Trade | null = null;

  constructor(
    host: HTMLElement,
    private params: MarketParams,
    onView: (view: ViewData) => void,
    private readonly onPaused: (paused: boolean) => void,
    private readonly onSpeed: (text: string) => void,
  ) {
    super(host, onView);
    this.listen("wheel", (e) => {
      e.preventDefault();
      this.scroll(Math.sign(e.deltaY) * 3);
    });
  }

  configure(params: MarketParams): void {
    if (params.symbol !== this.params.symbol) this.trades = [];
    if (params.sound) wake();
    this.pending = null;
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
    const first = this.trades.length === 0;
    for (let i = 0; i < body.length; i += TRADE) {
      const t: Trade = {
        id: body[i]!,
        ms: body[i + 1]!,
        price: body[i + 2]!,
        qty: body[i + 3]!,
        buy: body[i + 4] === 1,
        to: body[i + 2]!,
        count: 1,
      };
      this.trades.push(t);
      if (this.params.sound && !first) this.hear(t);
    }
    if (this.trades.length > KEPT * 1.2) this.trades = this.trades.slice(-KEPT);
    this.dirty = true;
  }

  private value(t: Trade): number {
    const info = instrument(this.params.symbol);
    return info ? t.price * t.qty * info.priceStep * info.qtyStep : 0;
  }
  /** Un ordre est jugé entier, quand l'exécution suivante n'en fait plus partie. */
  private hear(t: Trade): void {
    const { pending } = this;
    if (pending && same(pending, t)) {
      pending.qty += t.qty;
      return;
    }
    if (pending && this.value(pending) >= this.params.big) beep(pending.buy);
    this.pending = { ...t };
  }
  /** Transactions, ou ordres si elles sont regroupées, de la plus récente à la plus ancienne. */
  private *entries(): Generator<Trade> {
    const { trades } = this;
    if (!this.params.grouped) {
      for (let i = trades.length - 1; i >= 0; i--) yield trades[i]!;
      return;
    }
    let order: Trade | null = null;
    for (let i = trades.length - 1; i >= 0; i--) {
      const t = trades[i]!;
      if (order && same(order, t)) {
        order.price = (order.price * order.qty + t.price * t.qty) / (order.qty + t.qty);
        order.qty += t.qty;
        order.count += 1;
        order.id = t.id;
      } else {
        if (order) yield order;
        order = { ...t };
      }
    }
    if (order) yield order;
  }
  /** Transactions retenues, de la plus récente à la plus ancienne, à partir de l'ancre. */
  private *shown(): Generator<Trade> {
    const { side } = this.params;
    for (const t of this.entries()) {
      if (side !== "both" && t.buy !== (side === "buy")) continue;
      if (this.anchor !== null && t.id > this.anchor) continue;
      if (this.value(t) >= this.params.minimum) yield t;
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

  /** Vitesse sur les dix dernières secondes de la bourse. */
  private speed(): void {
    const { settings } = app.get();
    const now = this.trades.at(-1)?.ms ?? 0;
    let [count, amount, bought] = [0, 0, 0];
    for (let i = this.trades.length - 1; i >= 0; i--) {
      const t = this.trades[i]!;
      if (t.ms <= now - SPEED_MS) break;
      count += 1;
      const value = this.value(t);
      amount += value;
      if (t.buy) bought += value;
    }
    const seconds = SPEED_MS / 1000;
    this.share = amount > 0 ? bought / amount : NaN;
    const text = dictionary().flow.speed(
      formatNumber(count / seconds, settings, 1),
      formatNumber(amount / seconds, settings),
      Number.isNaN(this.share) ? "–" : formatNumber(this.share * 100, settings),
    );
    if (text !== this.shownSpeed) this.onSpeed((this.shownSpeed = text));
  }
  protected paint(): void {
    const info = instrument(this.params.symbol);
    if (!info) return;
    const { settings } = app.get();
    const { ctx, width, height, rowHeight } = this;
    const right = [0.52, 0.74, 1].map((r) => Math.round(8 + (width - 16) * r));
    this.speed();
    // Équilibre des échanges, sous les titres.
    if (!Number.isNaN(this.share)) {
      const bought = Math.round(width * this.share);
      ctx.fillStyle = this.ink.buy;
      ctx.fillRect(0, 0, bought, 2);
      ctx.fillStyle = this.ink.sell;
      ctx.fillRect(bought, 0, width - bought, 2);
    }
    let y = 3;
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
      if (t.count > 1) cells[1] = `×${t.count}  ${cells[1]}`;
      this.text(cells[0]!, right[0]!, middle, ink, "right");
      this.text(cells[1]!, right[1]!, middle, "text", "right");
      this.text(cells[2]!, right[2]!, middle, weight > 0 ? "text" : "muted", "right");
      y += rowHeight;
    }
  }
}
