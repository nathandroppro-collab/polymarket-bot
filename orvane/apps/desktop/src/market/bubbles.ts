import type { DotsRequest } from "./frame";

const BUBBLE = 4;
const ABSORPTION = 5;
const MOST = 40_000;
/** Une absorption attend la fin du bloc de dix secondes suivant. */
const SETTLE_MS = 40_000;
const BLOCK_MS = 10_000;
const STEPS = [1, 2, 5, 10, 30, 60, 120, 300, 600, 1800, 3600, 7200, 14_400];

export interface Bubble {
  ms: number;
  price: number;
  buy: number;
  sell: number;
}
export interface Absorption {
  ms: number;
  price: number;
  qty: number;
  /** Vrai si des achats agressifs ont été absorbés par des vendeurs passifs. */
  bought: boolean;
  strength: number;
}

/** Pas de temps en secondes et groupe de prix en ticks, pour des bulles espacées de `spacing`. */
export function bubbleGrid(
  msPerPixel: number,
  ticksPerPixel: number,
  spacing: number,
): { step: number; group: number } {
  const step = STEPS.find((s) => (s * 1000) / msPerPixel >= spacing) ?? STEPS.at(-1)!;
  const least = Math.max(1, ticksPerPixel * spacing);
  const power = 10 ** Math.floor(Math.log10(least));
  // La hauteur ronde la plus proche : des bulles trop espacées s'alignent en rangées.
  const group = power * ([1, 2, 5, 10].find((u) => u * power >= least * 0.7) ?? 10);
  return { step, group: Math.round(group) };
}

/** Rayon : la surface suit le volume, `reference` donnant le rayon `size`. */
export function bubbleRadius(volume: number, reference: number, size: number): number {
  return Math.min(size * 2.4, size * Math.sqrt(volume / reference));
}
/** Volume dépassé par 4 % des bulles : les gros échanges ressortent, sans qu'un géant écrase le reste. */
export function referenceVolume(bubbles: readonly Bubble[]): number {
  const volumes = bubbles.map((b) => b.buy + b.sell).sort((a, b) => a - b);
  return volumes[Math.floor(volumes.length * 0.96)] || 1;
}

/** Volume échangé à chaque pas de temps, tous prix réunis, du plus ancien au plus récent. */
export function flows(bubbles: readonly Bubble[]): { ms: number; buy: number; sell: number }[] {
  const out: { ms: number; buy: number; sell: number }[] = [];
  for (const b of bubbles) {
    const last = out.at(-1);
    if (last?.ms === b.ms) {
      last.buy += b.buy;
      last.sell += b.sell;
    } else out.push({ ms: b.ms, buy: b.buy, sell: b.sell });
  }
  return out;
}

/** Bulles et absorptions connues, complétées image après image. */
export class Bubbles {
  list: Bubble[] = [];
  absorptions: Absorption[] = [];
  /** Pas des bulles affichées, en ms. */
  step = 1000;
  private key = "";
  private epoch = -1;
  private since = 0;
  private until = 0;
  private asked = { key: "", from: 0, to: 0, step: 1000, fresh: true };

  /** `tip` : heure de la dernière donnée ; ce qui la précède de peu peut encore changer. */
  request(
    grid: { step: number; group: number },
    from: number,
    to: number,
    tip: number,
    strength: number,
  ): DotsRequest {
    const step = grid.step * 1000;
    const key = [grid.step, grid.group, strength].join();
    const fresh = key !== this.key || from < this.since || from > this.until;
    const wanted = fresh ? from - (to - from) / 2 : Math.min(this.until, tip - SETTLE_MS, to);
    const grain = Math.max(step, BLOCK_MS);
    const start = Math.max(0, Math.floor(wanted / grain) * grain);
    this.asked = { key, from: start, to, step, fresh };
    return { ...grid, from: start, strength };
  }
  forget(): void {
    this.key = "";
    this.list = [];
    this.absorptions = [];
  }
  receive(body: Float64Array): void {
    const { key, from, to, step, fresh } = this.asked;
    const [epoch, , count] = body as unknown as [number, number, number];
    if (fresh) {
      this.list = [];
      this.absorptions = [];
      this.since = from;
      this.key = key;
      this.step = step;
    }
    while (this.list.length && this.list.at(-1)!.ms >= from) this.list.pop();
    while (this.absorptions.length && this.absorptions.at(-1)!.ms >= from) this.absorptions.pop();
    let at = 3;
    for (let i = 0; i < count; i++, at += BUBBLE) {
      const [ms, price, buy, sell] = body.subarray(at, at + BUBBLE);
      this.list.push({ ms: ms!, price: price!, buy: buy!, sell: sell! });
    }
    const found = body[at++]!;
    for (let i = 0; i < found; i++, at += ABSORPTION) {
      const [ms, price, qty, bought, strength] = body.subarray(at, at + ABSORPTION);
      const side = bought === 1;
      this.absorptions.push({
        ms: ms!,
        price: price!,
        qty: qty!,
        bought: side,
        strength: strength!,
      });
    }
    this.until = to;
    // Le passé a changé, ou la liste est trop longue : tout redemander.
    if ((epoch !== this.epoch && !fresh) || this.list.length > MOST) this.key = "";
    this.epoch = epoch;
  }
  /** Bulles dont le pas touche la période. */
  shown(from: number, to: number): Bubble[] {
    return this.list.filter((b) => b.ms + this.step > from && b.ms < to);
  }
}

/**
 * `net` : couleur du côté le plus actif, d'autant plus franche qu'il domine. `pie` : disque
 * partagé selon la part de chaque côté. `ring` : contour seul, le carnet reste visible.
 */
export function drawBubble(
  ctx: CanvasRenderingContext2D,
  b: Bubble,
  at: { x: number; y: number; radius: number },
  colors: { buy: string; sell: string; edge: string },
  style: "net" | "pie" | "ring" = "pie",
): void {
  const { x, y, radius: r } = at;
  const share = b.buy / (b.buy + b.sell);
  const major = share >= 0.5 ? colors.buy : colors.sell;
  if (style === "ring") {
    for (const [width, color] of [
      [3.5, colors.edge],
      [1.75, major],
    ] as const) {
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1, r - 1), 0, 2 * Math.PI);
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    return;
  }
  if (style === "net") {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fillStyle = colors.edge;
    ctx.globalAlpha = 0.55;
    ctx.fill();
    ctx.globalAlpha = 0.6 + 0.4 * Math.abs(2 * share - 1);
    ctx.fillStyle = major;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = r > 5 ? 1.5 : 1;
    ctx.strokeStyle = colors.edge;
    ctx.stroke();
    return;
  }
  ctx.globalAlpha = 0.88;
  const slice = (from: number, to: number, color: string) => {
    ctx.beginPath();
    if (to - from < 1) ctx.moveTo(x, y);
    ctx.arc(x, y, r, (from - 0.25) * 2 * Math.PI, (to - 0.25) * 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();
  };
  // Une part trop mince ne se lirait pas : le disque prend la couleur de l'autre.
  if (r < 4 || share < 0.08 || share > 0.92) slice(0, 1, major);
  else {
    slice(0, share, colors.buy);
    slice(share, 1, colors.sell);
  }
  ctx.globalAlpha = 1;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 2 * Math.PI);
  ctx.lineWidth = 1;
  ctx.strokeStyle = colors.edge;
  ctx.stroke();
}

/** Double anneau, de la couleur du côté passif qui a tenu, avec le niveau défendu. */
export function drawAbsorption(
  ctx: CanvasRenderingContext2D,
  at: { x: number; y: number; radius: number },
  color: string,
  edge: string,
): void {
  const { x, y, radius: r } = at;
  const ring = (radius: number, width: number, ink: string) => {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.lineWidth = width;
    ctx.strokeStyle = ink;
    ctx.stroke();
  };
  ring(r, 5, edge);
  ring(r, 2.5, color);
  ring(r + 4, 1, color);
  ctx.beginPath();
  for (const side of [-1, 1]) {
    ctx.moveTo(x + side * (r + 4), y);
    ctx.lineTo(x + side * (r + 13), y);
  }
  ctx.lineWidth = 1.5;
  ctx.stroke();
}
/** Écart entre deux centres, en part de la somme des rayons, sous lequel la plus faible se tait. */
const OVERLAP = 0.9;
interface Placed {
  a: Absorption;
  x: number;
  y: number;
  radius: number;
}
/**
 * Absorptions à dessiner, de la plus forte à la plus faible. Celle qui recouvrirait une plus
 * forte n'est pas gardée : dans une vue d'une journée, la pile d'anneaux serait illisible.
 */
export function spread(all: readonly Placed[]): Placed[] {
  const kept: Placed[] = [];
  for (const p of all.toSorted((a, b) => b.a.strength - a.a.strength))
    if (kept.every((k) => Math.hypot(k.x - p.x, k.y - p.y) >= OVERLAP * (k.radius + p.radius)))
      kept.push(p);
  return kept;
}
export function absorptionRadius(strength: number, least: number): number {
  return Math.min(22, 9 * Math.sqrt(strength / least));
}
