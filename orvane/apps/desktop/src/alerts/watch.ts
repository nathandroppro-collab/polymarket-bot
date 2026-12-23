import { useEffect, useSyncExternalStore } from "react";
import { backend } from "../backend";
import { formatNumber } from "../format";
import { tr } from "../screens/model";
import { shortOf } from "../pairs/registry";
import { app, notify } from "../state";
import { priceDigits, type Alert, type Fired, type RawWatched, type Watched } from "./model";
import { ring } from "./sound";

const EVERY_MS = 1000;
const RETRY_MS = 3000;
const KEPT = 200;

export interface Alerts {
  /** `null` : pas encore lues. */
  list: Watched[] | null;
  /** Du plus ancien au plus récent. */
  fired: Fired[];
  error: string | null;
}

class Desk {
  value: Alerts = { list: null, fired: [], error: null };
  private start: number | null = null;
  private rank = 0;
  /** Dernier déclenchement annoncé ; `null` : rien n'a encore été lu. */
  private last: number | null = null;
  private readonly readers = new Set<() => void>();
  private watching = false;

  readonly subscribe = (reader: () => void) => {
    this.readers.add(reader);
    return () => void this.readers.delete(reader);
  };
  readonly read = () => this.value;

  /** Relit les alertes, avec leurs valeurs du moment. */
  async refresh(): Promise<void> {
    try {
      this.take(await backend.alerts(this.rank, false));
    } catch (e) {
      this.fail(e);
    }
  }

  /**
   * Attend chaque déclenchement, même si aucun écran ne montre les alertes. Le moteur répond
   * quand il se passe quelque chose : une minuterie serait ralentie dans une fenêtre cachée.
   */
  async watch(): Promise<void> {
    if (this.watching || !backend.engine) return;
    this.watching = true;
    await this.refresh();
    for (;;) {
      try {
        this.take(await backend.alerts(this.rank, true));
      } catch (e) {
        this.fail(e);
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
    }
  }

  private fail(e: unknown): void {
    this.set({ ...this.value, error: e instanceof Error ? e.message : String(e) });
  }
  private set(value: Alerts): void {
    this.value = value;
    for (const tell of this.readers) tell();
  }
  private take(page: RawWatched | null): void {
    if (!page) return;
    if (this.start !== null && page.start !== this.start) {
      // Le moteur a redémarré, ses rangs ont changé : tout est relu.
      [this.start, this.rank] = [null, 0];
      void this.refresh();
      return;
    }
    this.start = page.start;
    const { fired: before } = this.value;
    const kept = new Map(before.map((f) => [f.id, f]));
    for (const f of page.fired) kept.set(f.id, f);
    // Une réponse partie plus tôt peut arriver après une plus récente.
    this.rank = Math.max(this.rank, page.rank);
    const fired = page.fired.length
      ? [...kept.values()].sort((a, b) => a.id - b.id).slice(-KEPT)
      : before;
    const newest = fired.at(-1)?.id ?? 0;
    // Ceux d'avant l'ouverture sont dans l'historique : seuls les nouveaux s'annoncent.
    const from = this.last;
    this.last = Math.max(newest, from ?? 0);
    this.set({ list: page.alerts, fired, error: page.error });
    if (from !== null) for (const f of fired.filter((x) => x.id > from)) announce(f);
  }
}
const desk = new Desk();

/** « Seuil : BTC 98 012,50 » */
function announce(f: Fired): void {
  const { settings } = app.get();
  const symbol = f.conditions.find((c) => c.measure !== "fed")?.symbol;
  const price = f.price === null ? "" : ` ${formatNumber(f.price, settings, priceDigits(f.price))}`;
  const detail = symbol ? `${shortOf(symbol)}${price}` : "";
  const text = [f.name, detail].filter(Boolean).join(" · ");
  notify(`alert-${f.alert}`, `${tr("Alerte|Alert", settings.language)} : ${text}`, "ALERTES");
  if (f.sound) ring();
  // L'application de bureau prévient elle-même le système, fenêtre réduite ou non.
  if (f.desktop && !backend.desktop && notificationState() === "granted")
    new Notification(f.name, { body: detail, tag: `orvane-${f.alert}` });
}

/** Autorisation du navigateur ; l'application de bureau n'en a pas besoin. */
export function notificationState(): NotificationPermission | "absent" {
  if (backend.desktop) return "granted";
  return typeof Notification === "undefined" ? "absent" : Notification.permission;
}

export const watchAlerts = (): void => void desk.watch();

/** Alertes, leurs valeurs du moment et leurs déclenchements. */
export function useAlerts(): Alerts {
  const value = useSyncExternalStore(desk.subscribe, desk.read);
  useEffect(() => {
    if (!backend.engine) return;
    void desk.refresh();
    const id = setInterval(() => void desk.refresh(), EVERY_MS);
    return () => clearInterval(id);
  }, []);
  return value;
}
/** Sans relecture : le nombre d'alertes, pour le pied de page. */
export const useWatching = (): number =>
  useSyncExternalStore(
    desk.subscribe,
    () => desk.value.list?.filter((a) => a.state === "watching").length ?? 0,
  );

/** Déclenchements connus, sans relecture. */
export const useFired = (): Fired[] => useSyncExternalStore(desk.subscribe, () => desk.value.fired);

export async function saveAlert(alert: Alert): Promise<number> {
  const id = await backend.saveAlert(alert);
  await desk.refresh();
  return id;
}
export async function deleteAlert(id: number): Promise<void> {
  await backend.deleteAlert(id);
  await desk.refresh();
}
