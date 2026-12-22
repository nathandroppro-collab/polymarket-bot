import type { OrdersRequest } from "./frame";

const FIELDS = 7;
const MOST = 50_000;

/** Ordre agressif reconstitué : ses exécutions, de même heure et de même côté, se suivent. */
export interface Order {
  id: number;
  ms: number;
  from: number;
  to: number;
  qty: number;
  buy: boolean;
}

/** Grosses transactions, complétées image après image. */
export class Orders {
  list: Order[] = [];
  private epoch = -1;
  private minimum = NaN;

  request(minimum: number): OrdersRequest {
    const fresh = minimum !== this.minimum;
    this.minimum = minimum;
    return {
      epoch: fresh ? -1 : this.epoch,
      after: this.list.at(-1)?.id ?? 0,
      minimum,
    };
  }
  forget(): void {
    this.epoch = -1;
    this.list = [];
  }
  receive(body: Float64Array): void {
    this.epoch = body[0]!;
    if (body[1] === 1) this.list = [];
    const [first] = body.subarray(3);
    // Le dernier ordre connu revient : il a pu grandir.
    while (first !== undefined && this.list.length && this.list.at(-1)!.id >= first)
      this.list.pop();
    for (let i = 0; i < body[2]!; i++) {
      const at = 3 + i * FIELDS;
      this.list.push({
        id: body[at]!,
        ms: body[at + 1]!,
        from: body[at + 2]!,
        to: body[at + 3]!,
        qty: body[at + 4]!,
        buy: body[at + 5] === 1,
      });
    }
    if (this.list.length > MOST) this.list.splice(0, this.list.length - MOST * 0.8);
  }
  /** Ordres d'une période, du plus ancien au plus récent. */
  *between(from: number, to: number): Generator<Order> {
    let [low, high] = [0, this.list.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.list[middle]!.ms < from) low = middle + 1;
      else high = middle;
    }
    for (let i = low; i < this.list.length && this.list[i]!.ms < to; i++) yield this.list[i]!;
  }
}

/**
 * Un ordre exécuté à un seul prix est un rond ; un ordre qui a traversé plusieurs
 * prix est un triangle tourné dans son sens. La surface suit le montant.
 */
export function drawOrder(
  ctx: CanvasRenderingContext2D,
  o: Order,
  at: { x: number; y: number; radius: number },
  colors: { fill: string; edge: string },
): void {
  const { x, y, radius: r } = at;
  ctx.beginPath();
  if (o.from === o.to) ctx.arc(x, y, r, 0, 2 * Math.PI);
  else {
    const up = o.buy ? -1 : 1;
    ctx.moveTo(x, y + up * r * 1.15);
    ctx.lineTo(x + r, y - up * r * 0.75);
    ctx.lineTo(x - r, y - up * r * 0.75);
    ctx.closePath();
  }
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = colors.fill;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
  ctx.strokeStyle = colors.edge;
  ctx.stroke();
}
/** Rayon en pixels : proportionnel à la racine du montant, borné. */
export function orderRadius(value: number, minimum: number): number {
  return Math.min(22, 4 * Math.sqrt(value / minimum));
}
