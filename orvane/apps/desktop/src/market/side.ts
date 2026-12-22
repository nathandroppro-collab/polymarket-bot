import { subscribe, type Subscriber } from "./feed";
import type { ViewData, ViewRequest } from "./frame";

/**
 * Demande secondaire d'un panneau, répétée à intervalle fixe : son calcul est trop
 * long pour chaque image. `ask` renvoie `null` quand il n'y a rien à demander.
 */
export class Side implements Subscriber {
  dirty = false;
  private last = -Infinity;
  readonly dispose: () => void;

  constructor(
    private readonly every: number,
    private readonly ask: () => ViewRequest | null,
    private readonly read: (view: ViewData) => void,
  ) {
    this.dispose = subscribe(this);
  }
  /** À appeler quand les réglages changent : la prochaine image redemande. */
  hurry(): void {
    this.last = -Infinity;
  }
  request(): ViewRequest | null {
    const now = performance.now();
    if (now - this.last < this.every) return null;
    const view = this.ask();
    if (view) this.last = now;
    return view;
  }
  receive(view: ViewData): void {
    this.read(view);
  }
  draw(): void {
    // Le panneau dessine lui-même ce qui a été reçu.
  }
}
