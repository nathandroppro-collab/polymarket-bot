import { create } from "zustand";
import { backend } from "../backend";
import type { Sizing } from "./model";

/** Taille habituelle d'un ordre, commune au ticket, aux graphiques et au carnet. */
export interface Prefs {
  mode: Sizing["mode"];
  amount: number;
  risk: number;
  /** Quantité choisie pour chaque marché. */
  qty: Record<string, number>;
}
const KEY = "ticket";
const NORMAL: Prefs = { mode: "amount", amount: 500, risk: 0.5, qty: {} };

export const usePrefs = create<Prefs>(() => NORMAL);
let queue: Promise<unknown> = Promise.resolve();
let loaded = false;

/** Relit la taille habituelle, une seule fois. */
export function loadPrefs(): void {
  if (loaded) return;
  loaded = true;
  queue = backend.loadDocument(KEY).then(
    (raw) => {
      const saved = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<Prefs>;
      const number = (v: unknown, usual: number) => (typeof v === "number" && v > 0 ? v : usual);
      usePrefs.setState({
        mode: (["qty", "amount", "risk"] as const).find((m) => m === saved.mode) ?? NORMAL.mode,
        amount: number(saved.amount, NORMAL.amount),
        risk: number(saved.risk, NORMAL.risk),
        qty: typeof saved.qty === "object" ? { ...saved.qty } : {},
      });
    },
    () => undefined,
  );
}
export function setPrefs(change: Partial<Prefs>): void {
  usePrefs.setState(change);
  const { mode, amount, risk, qty } = usePrefs.getState();
  queue = queue
    .then(() => backend.saveDocument(KEY, { mode, amount, risk, qty }))
    .catch(() => undefined);
}
export const sizingOf = (p: Prefs, symbol: string): Sizing => ({
  mode: p.mode,
  amount: p.amount,
  risk: p.risk,
  qty: p.qty[symbol] ?? 0,
});
