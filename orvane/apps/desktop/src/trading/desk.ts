import { useSyncExternalStore } from "react";
import { backend } from "../backend";
import { isReplay } from "../pairs/venue";
import type { Action, RawAccount } from "./model";

/** Un compte où rien ne bouge est relu moins souvent. */
const BUSY_MS = 250;
const CALM_MS = 1000;
const MOST = 5000;

export type Account = RawAccount & {
  /** La dernière lecture a échoué. */
  error: string | null;
  /** À qui envoyer les demandes qui le concernent. */
  desk: Desk;
};
type Lists = Pick<RawAccount, "executions" | "finished" | "rounds" | "entries">;
const LISTS = ["executions", "finished", "rounds", "entries"] as const;

/** Un des deux comptes simulés : celui qui suit le direct, ou celui du replay. */
export class Desk {
  value: Account | null = null;
  private readonly readers = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private asking: Promise<void> | null = null;

  constructor(readonly isReplayed: boolean) {}

  readonly subscribe = (reader: () => void) => {
    this.readers.add(reader);
    if (this.readers.size === 1) void this.refresh();
    return () => {
      this.readers.delete(reader);
      if (!this.readers.size) clearTimeout(this.timer);
    };
  };
  readonly read = () => this.value;

  /** Rend les numéros des ordres créés ; un refus du moteur est une erreur. */
  async act(action: Action): Promise<number[]> {
    try {
      return await backend.trade(action, this.isReplayed);
    } finally {
      // Une lecture partie avant la demande ne la montre pas : il en faut une autre.
      await this.asking;
      await this.refresh();
    }
  }

  private refresh(): Promise<void> {
    this.asking ??= this.ask().finally(() => (this.asking = null));
    return this.asking;
  }
  private async ask(): Promise<void> {
    clearTimeout(this.timer);
    try {
      const page = await backend.account(this.value?.rank ?? 0, this.isReplayed);
      if (page) this.value = { ...page, ...merge(this.value, page), error: null, desk: this };
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      if (this.value) this.value = { ...this.value, error };
    }
    for (const tell of this.readers) tell();
    const { orders = [], positions = [], algos = [] } = this.value ?? {};
    const isBusy =
      orders.length > 0 || positions.length > 0 || algos.some((a) => a.phase === "running");
    if (this.readers.size)
      this.timer = setTimeout(() => void this.refresh(), isBusy ? BUSY_MS : CALM_MS);
  }
}

/** Ajoute les lignes neuves à celles déjà connues. */
export function merge(known: (Lists & { rank: number }) | null, page: RawAccount): Lists {
  // Un moteur redémarré sur un compte plus ancien a tout renvoyé.
  const before = known && page.rank >= known.rank ? known : null;
  // Après une remise à zéro, ce qui précède n'appartient plus au compte.
  const reset = page.entries.findLast((e) => e.code === "reset")?.rank ?? 0;
  const out = {} as Record<string, unknown>;
  for (const name of LISTS) {
    const news = page[name] as { rank: number }[];
    const old = (before?.[name] ?? []) as { rank: number }[];
    if (!news.length && !reset) out[name] = old;
    else out[name] = [...old, ...news].filter((l) => l.rank >= reset).slice(-MOST);
  }
  return out as unknown as Lists;
}

export const liveDesk = new Desk(false);
export const replayDesk = new Desk(true);
/** Compte qui traite un marché. */
export const deskOf = (symbol: string): Desk => (isReplay(symbol) ? replayDesk : liveDesk);
/** Compte simulé, relu tant qu'un écran l'affiche ; `null` : pas encore lu, ou aucun moteur. */
export const useAccount = (desk: Desk): Account | null =>
  useSyncExternalStore(desk.subscribe, desk.read);
