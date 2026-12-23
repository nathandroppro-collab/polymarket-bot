import { useSyncExternalStore } from "react";
import { backend } from "../backend";
import type { Control, Playing } from "./model";

const MOVING_MS = 200;
const PAUSED_MS = 1000;
const CLOSED_MS = 3000;

/** Où en est le replay. Il peut aussi être commandé depuis une autre fenêtre : il est relu. */
class Player {
  value: Playing | null = null;
  private readonly readers = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  readonly subscribe = (reader: () => void) => {
    this.readers.add(reader);
    if (this.readers.size === 1) void this.ask(null);
    return () => {
      this.readers.delete(reader);
      if (!this.readers.size) clearTimeout(this.timer);
    };
  };
  readonly read = () => this.value;

  act(control: Control): Promise<void> {
    return this.ask(control);
  }

  private async ask(control: Control | null): Promise<void> {
    clearTimeout(this.timer);
    let next: Playing | null = this.value;
    try {
      next = await backend.replay(control);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      if (this.value) next = { ...this.value, error };
    }
    if (JSON.stringify(next) !== JSON.stringify(this.value)) {
      this.value = next;
      for (const tell of this.readers) tell();
    }
    // Sans moteur, il n'y a rien à relire.
    if (!this.readers.size || (!next && !backend.engine)) return;
    const wait =
      next?.isPlaying || next?.isLoading ? MOVING_MS : next?.symbols.length ? PAUSED_MS : CLOSED_MS;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.ask(null), control ? MOVING_MS / 4 : wait);
  }
}

export const player = new Player();
/** `null` : pas encore lu, ou aucun moteur. */
export const usePlaying = (): Playing | null => useSyncExternalStore(player.subscribe, player.read);
