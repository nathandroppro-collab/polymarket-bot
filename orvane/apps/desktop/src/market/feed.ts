import { backend } from "../backend";
import { percentile } from "../measure";
import { isReplay } from "../pairs/venue";
import { setReplayClock } from "../replay/clock";
import { parseFrame, type ViewData, type ViewRequest } from "./frame";

/** Un panneau de marché, dessiné hors de React. */
export interface Subscriber {
  /** `null` : panneau masqué ou sans taille, rien à demander. */
  request(): ViewRequest | null;
  receive(view: ViewData): void;
  /** Appelé au plus une fois par image, seulement s'il y a du nouveau. */
  draw(): void;
  dirty: boolean;
}

const SAMPLES = 1200;
class Samples {
  private values: number[] = [];
  private next = 0;
  add(value: number): void {
    this.values[this.next] = value;
    this.next = (this.next + 1) % SAMPLES;
  }
  clear(): void {
    this.values = [];
    this.next = 0;
  }
  get size(): number {
    return this.values.length;
  }
  percentile(p: number): number {
    return percentile(this.values, p);
  }
}

/** Mesures prises pendant l'affichage réel des panneaux de marché. */
export const display = {
  frameGap: new Samples(),
  drawCost: new Samples(),
  /** Réception par le moteur → image suivant le dessin : majorant du délai d'affichage. */
  latency: new Samples(),
  request: new Samples(),
};
export function resetDisplay(): void {
  for (const s of Object.values(display)) s.clear();
}

const subscribers = new Set<Subscriber>();
let running = false;
let waiting = false;
let lastTick = 0;
/** Plus ancien événement déjà dessiné mais pas encore affiché. */
let toShow = 0;
let failure: string | null = null;
/** Rang du replay affiché. */
let rank = 0;
const jumped = new Set<() => void>();

/** Prévenu quand le replay s'ouvre, se ferme ou saute : ses vues repartent de zéro. */
export function onReplayJump(tell: () => void): () => void {
  jumped.add(tell);
  return () => void jumped.delete(tell);
}

export function feedFailure(): string | null {
  return failure;
}

export function subscribe(s: Subscriber): () => void {
  subscribers.add(s);
  if (!running) {
    running = true;
    lastTick = 0;
    requestAnimationFrame(tick);
  }
  return () => void subscribers.delete(s);
}

function tick(now: number): void {
  if (subscribers.size === 0) {
    running = false;
    toShow = 0;
    return;
  }
  requestAnimationFrame(tick);
  if (toShow) display.latency.add(Date.now() - toShow);
  toShow = 0;
  if (lastTick) display.frameGap.add(now - lastTick);
  lastTick = now;

  // Déplacements, zoom et réglages ; les données, elles, sont dessinées à leur arrivée.
  drawDirty();
  if (!waiting) void ask();
}

function drawDirty(): void {
  let drew = false;
  const start = performance.now();
  for (const s of subscribers) {
    if (!s.dirty) continue;
    s.dirty = false;
    s.draw();
    drew = true;
  }
  if (drew) display.drawCost.add(performance.now() - start);
}

async function ask(): Promise<void> {
  const asked: Subscriber[] = [];
  const views: ViewRequest[] = [];
  for (const s of subscribers) {
    const view = s.request();
    if (!view) continue;
    asked.push(s);
    views.push(view);
  }
  if (views.length === 0) return;
  waiting = true;
  const start = performance.now();
  try {
    const numbers = await backend.marketFrame(views);
    if (!numbers) return;
    const frame = parseFrame(numbers);
    display.request.add(performance.now() - start);
    setReplayClock(frame.replayMs);
    const isNew = frame.rank !== rank;
    if (isNew) {
      rank = frame.rank;
      for (const tell of jumped) tell();
    }
    frame.views.forEach((view, i) => {
      // Cette réponse complète ce que les vues rejouées viennent d'oublier.
      if (isNew && isReplay(views[i]!.symbol)) return;
      const s = asked[i]!;
      if (subscribers.has(s)) s.receive(view);
    });
    // Une demande part par image : ce dessin est donc aussi le seul de l'image, et
    // il est affiché à la suivante sans attendre un tour de plus.
    drawDirty();
    toShow ||= frame.oldestMs;
    failure = null;
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
  } finally {
    waiting = false;
  }
}

// Une fenêtre masquée ne dessine plus : ce temps n'est pas une mesure d'affichage.
document.addEventListener("visibilitychange", () => {
  lastTick = toShow = 0;
});
