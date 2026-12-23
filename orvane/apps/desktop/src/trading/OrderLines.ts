import { saveAlert } from "../alerts/watch";
import { fresh, phrase, priceDigits } from "../alerts/model";
import { formatNumber } from "../format";
import { errorText } from "../i18n";
import { instrument, type InstrumentStatus } from "../market/status";
import { slashed, unitOf } from "../pairs/registry";
import { isReplay } from "../pairs/venue";
import { tr as translate, type Text } from "../screens/model";
import { app, dictionary, notify } from "../state";
import { deskOf, liveDesk, replayDesk } from "./desk";
import { feeOf, KINDS, newKey, sizeOf, type Action, type Side, type Working } from "./model";
import { loadPrefs, sizingOf, usePrefs } from "./prefs";

/** Échelle de prix de la dernière image, en ticks et en pixels. */
export interface PriceScale {
  y(price: number): number;
  price(y: number): number;
  /** Bas et droite de la zone des prix. */
  bottom: number;
  right: number;
}

const tr = (text: Text) => translate(text, app.get().settings.language);
const write = (v: number, digits: number) => formatNumber(v, app.get().settings, digits);
const signed = (v: number, digits: number) => `${v > 0 ? "+" : ""}${write(v, digits)}`;

/** Envoie une demande au compte qui traite ce marché ; un refus s'affiche en haut de la fenêtre. */
function ask(symbol: string, action: Action): void {
  deskOf(symbol)
    .act(action)
    .catch((e: unknown) =>
      notify("order", `${tr("Compte simulé|Simulated account")} : ${errorText(dictionary(), e)}`),
    );
}

/** Quantité d'un ordre rapide : celle du ticket. Sans stop, un risque ne donne pas de taille. */
function quickSize(symbol: string, price: number): number | null {
  const account = deskOf(symbol).value;
  const info = instrument(symbol);
  if (!account || !info) return null;
  const sizing = sizingOf(usePrefs.getState(), symbol);
  const mode = sizing.mode === "qty" && sizing.qty > 0 ? "qty" : "amount";
  return sizeOf(
    { ...sizing, mode },
    {
      price,
      stop: null,
      equity: account.equity,
      step: info.qtyStep,
      fee: feeOf(account.settings, symbol),
    },
  );
}
/** Ordre au repos ou stop, selon le côté du marché où se trouve ce prix. */
export function quickOrder(
  symbol: string,
  side: Side,
  price: number,
  last: number,
  origin: "chart" | "dom",
): void {
  const qty = quickSize(symbol, price);
  if (!qty) return;
  const waits = side === "buy" ? price > last : price < last;
  const at = waits
    ? { kind: "stop" as const, stop: price }
    : { kind: "limit" as const, limit: price };
  ask(symbol, { kind: "submit", orders: [{ key: newKey(), symbol, side, qty, origin, ...at }] });
}

interface Line {
  key: string;
  price: number;
  tone: "buy" | "sell" | "held";
  text: string;
  /** Ordre que cette ligne déplace et annule ; sinon, la position. */
  order: Working | null;
  busy: boolean;
}
interface Shown {
  row: HTMLDivElement;
  chip: HTMLButtonElement;
  end: HTMLButtonElement;
  line: Line;
}

/**
 * Ordres et position du compte simulé, posés sur l'échelle de prix d'une vue. Une étiquette se
 * glisse pour changer le prix ; un clic droit ouvre les ordres possibles à cette hauteur.
 */
export class OrderLines {
  private readonly layer = document.createElement("div");
  private readonly beyond = document.createElement("p");
  private readonly shown = new Map<string, Shown>();
  private readonly cleanup: (() => void)[] = [];
  private scale: PriceScale | null = null;
  private drag: { key: string; from: number; y: number } | null = null;
  /** Marché des lignes affichées ; vide tant que ses pas de cotation sont inconnus. */
  private drawn = "";

  constructor(
    private readonly host: HTMLElement,
    private readonly symbol: () => string,
    private readonly origin: "chart" | "dom",
  ) {
    this.layer.className = "trade-layer";
    this.beyond.className = "trade-beyond";
    this.layer.append(this.beyond);
    host.append(this.layer);
    loadPrefs();
    const menu = (e: MouseEvent) => this.open(e);
    host.addEventListener("contextmenu", menu);
    this.cleanup.push(
      () => host.removeEventListener("contextmenu", menu),
      ...[liveDesk, replayDesk].map((desk) =>
        desk.subscribe(() => {
          if (this.drawn && deskOf(this.symbol()) === desk) this.update();
        }),
      ),
    );
  }
  dispose(): void {
    for (const end of this.cleanup) end();
    closeMenu();
    this.layer.remove();
  }

  /** Le panneau change de marché : les lignes de l'ancien s'effacent aussitôt. */
  forget(): void {
    for (const { row } of this.shown.values()) row.remove();
    this.shown.clear();
    this.beyond.textContent = this.drawn = "";
    this.drag = null;
  }

  /** Appelée à chaque dessin : les lignes suivent l'échelle. */
  place(scale: PriceScale): void {
    this.scale = scale;
    const symbol = this.symbol();
    const info = instrument(symbol);
    if (!info) return;
    if (symbol !== this.drawn) {
      this.drawn = symbol;
      this.update();
      return;
    }
    let [above, below] = [0, 0];
    for (const [key, { row, line }] of this.shown) {
      const y = this.drag?.key === key ? this.drag.y : scale.y(line.price / info.priceStep);
      if (!Number.isFinite(y) || y < 0 || y > scale.bottom) {
        if (y < 0) above += 1;
        else if (y > scale.bottom) below += 1;
        row.hidden = true;
        continue;
      }
      row.hidden = false;
      row.style.transform = `translateY(${Math.round(y)}px)`;
      row.style.width = `${scale.right}px`;
    }
    const text = [above && `↑ ${above}`, below && `↓ ${below}`].filter(Boolean).join("   ");
    if (this.beyond.textContent !== text) {
      this.beyond.textContent = text;
      this.beyond.title = tr("Ordres hors de l'écran|Orders outside the screen");
    }
    this.beyond.style.top = `${scale.bottom - 20}px`;
    this.beyond.style.width = `${scale.right - 8}px`;
  }

  private lines(info: InstrumentStatus): Line[] {
    const symbol = this.symbol();
    const { positions = [], orders = [] } = deskOf(symbol).value ?? {};
    const held = positions.find((p) => p.symbol === symbol);
    const out: Line[] = [];
    const digits = info.qtyDecimals;
    if (held)
      out.push({
        key: "held",
        price: held.entry,
        tone: "held",
        text: `${signed(held.qty, digits)} ${unitOf(symbol)}   ${signed(held.gain, 2)} $`,
        order: null,
        busy: false,
      });
    for (const o of orders) {
      const price = o.kind === "limit" || o.triggered ? o.limit : o.stop;
      if (o.symbol !== symbol || price === null) continue;
      const left = o.qty - o.filled;
      const name =
        o.role === "target"
          ? "Objectif|Target"
          : o.role === "protection"
            ? "Stop"
            : o.side === "buy"
              ? "Achat|Buy"
              : "Vente|Sell";
      const kind = o.role === "plain" ? ` ${tr(KINDS[o.kind]).toLowerCase()}` : "";
      // Une sortie dit ce qu'elle rapporterait, une entrée sa quantité.
      const gain = held && o.reduceOnly ? (price - held.entry) * left * Math.sign(held.qty) : null;
      out.push({
        key: `${o.id}`,
        price,
        tone: o.side,
        text: `${tr(name)}${kind}   ${gain === null ? write(left, digits) : `${signed(gain, 2)} $`}`,
        order: o,
        busy: o.stage !== "working",
      });
    }
    return out;
  }

  private update(): void {
    const info = instrument(this.symbol());
    const lines = info ? this.lines(info) : [];
    const kept = new Set(lines.map((l) => l.key));
    for (const [key, { row }] of this.shown)
      if (!kept.has(key)) {
        row.remove();
        this.shown.delete(key);
      }
    for (const line of lines) {
      const s = this.shown.get(line.key) ?? this.create(line);
      s.line = line;
      s.row.dataset.tone = line.tone;
      s.row.dataset.busy = `${line.busy}`;
      if (this.drag?.key !== line.key) this.label(s, line.price);
      const end = line.order
        ? `${tr("Annuler l'ordre|Cancel order")} ${line.key}`
        : tr("Fermer la position|Close the position");
      s.end.title = end;
      s.end.setAttribute("aria-label", end);
    }
    if (this.scale) this.place(this.scale);
  }
  private label(s: Shown, price: number): void {
    const digits = instrument(this.symbol())?.priceDecimals ?? 2;
    const text = `${s.line.text}   ${write(price, digits)}`;
    if (s.chip.textContent !== text) s.chip.textContent = text;
  }

  private create(line: Line): Shown {
    const row = document.createElement("div");
    const chip = document.createElement("button");
    const end = document.createElement("button");
    row.className = "trade-line";
    chip.className = "trade-chip";
    end.className = "trade-end";
    end.textContent = "×";
    row.hidden = true;
    row.append(chip, end);
    this.layer.append(row);
    const s: Shown = { row, chip, end, line };
    this.shown.set(line.key, s);
    // La vue sous l'étiquette ne doit ni défiler ni viser.
    for (const type of ["pointerdown", "pointermove", "pointerup", "dblclick", "wheel"] as const)
      row.addEventListener(type, (e) => e.stopPropagation());
    end.addEventListener("click", () => {
      const symbol = this.symbol();
      if (s.line.order) ask(symbol, { kind: "cancel", id: s.line.order.id });
      else ask(symbol, { kind: "close", key: newKey(), symbol, share: 1 });
    });
    if (line.order) this.draggable(s);
    return s;
  }
  private draggable(s: Shown): void {
    const { chip } = s;
    const at = (y: number) => {
      const info = instrument(this.symbol())!;
      const bounded = Math.max(0, Math.min(this.scale!.bottom, y));
      return Math.round(this.scale!.price(bounded)) * info.priceStep;
    };
    const stop = () => {
      this.drag = null;
      s.row.dataset.drag = "false";
      this.update();
    };
    chip.classList.add("movable");
    chip.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !this.scale) return;
      const top = this.host.getBoundingClientRect().top;
      chip.setPointerCapture(e.pointerId);
      this.drag = { key: s.line.key, from: e.clientY, y: e.clientY - top };
      s.row.dataset.drag = "true";
    });
    chip.addEventListener("pointermove", (e) => {
      if (this.drag?.key !== s.line.key || !this.scale) return;
      const top = this.host.getBoundingClientRect().top;
      this.drag.y = Math.max(0, Math.min(this.scale.bottom, e.clientY - top));
      this.label(s, at(this.drag.y));
      this.place(this.scale);
    });
    chip.addEventListener("pointercancel", stop);
    chip.addEventListener("keydown", (e) => {
      if (e.key === "Escape") stop();
    });
    chip.addEventListener("pointerup", (e) => {
      const { drag } = this;
      const { order } = s.line;
      if (drag?.key !== s.line.key || !order) return;
      if (Math.abs(e.clientY - drag.from) > 3) {
        const symbol = this.symbol();
        const price = Number(at(drag.y).toFixed(instrument(symbol)!.priceDecimals));
        const waits = order.kind !== "limit" && !order.triggered;
        const moved = waits ? { stop: price } : { limit: price };
        ask(symbol, { kind: "change", id: order.id, ...moved });
        // L'étiquette reste où elle a été posée jusqu'à la réponse du moteur.
        s.line = { ...s.line, price, busy: true };
      }
      this.drag = null;
      s.row.dataset.drag = "false";
    });
  }

  /** Clic droit : ce qui peut se faire à ce prix. */
  private open(e: MouseEvent): void {
    const { scale } = this;
    const symbol = this.symbol();
    const info = instrument(symbol);
    const box = this.host.getBoundingClientRect();
    const y = e.clientY - box.top;
    const account = deskOf(symbol).value;
    if (!scale || !info || !account || y < 0 || y > scale.bottom) return;
    e.preventDefault();
    const price = Number((Math.round(scale.price(y)) * info.priceStep).toFixed(info.priceDecimals));
    const held = account.positions.find((p) => p.symbol === symbol);
    const last = this.last();
    const qty = quickSize(symbol, price);
    const size = qty ? `${write(qty, info.qtyDecimals)} ${unitOf(symbol)}` : "";
    const items: MenuItem[] = [];
    if (last && qty)
      for (const side of ["buy", "sell"] as const) {
        const waits = side === "buy" ? price > last : price < last;
        items.push({
          text: `${tr(side === "buy" ? "Acheter|Buy" : "Vendre|Sell")}, ${waits ? "stop" : tr("limite|limit")}`,
          detail: size,
          tone: side,
          run: () => quickOrder(symbol, side, price, last, this.origin),
        });
      }
    if (held) {
      const side = held.qty > 0 ? "sell" : "buy";
      const loses = (price - held.mark) * held.qty < 0;
      const kind = loses ? "stop" : "limit";
      const guard = account.orders.find((o) => o.symbol === symbol && o.role === "protection");
      items.push({
        text: loses ? tr("Stop de la position ici|Position stop here") : tr("Sortir ici|Exit here"),
        detail: `${signed((price - held.entry) * held.qty, 2)} $`,
        run: () =>
          loses && guard
            ? ask(symbol, { kind: "change", id: guard.id, stop: price })
            : ask(symbol, {
                kind: "submit",
                orders: [
                  {
                    ...{ key: newKey(), symbol, side, kind, qty: Math.abs(held.qty) },
                    ...{ reduceOnly: true, origin: this.origin },
                    ...(loses ? { stop: price } : { limit: price }),
                  },
                ],
              }),
      });
    }
    // Les alertes ne surveillent que le direct.
    if (last && !isReplay(symbol))
      items.push({
        text: tr("Alerte à ce prix|Alert at this price"),
        run: () => void alertAt(symbol, price, price > last),
      });
    const title = `${slashed(symbol)}   ${write(price, info.priceDecimals)}`;
    openMenu(e.clientX, e.clientY, title, items);
  }
  /** Dernier cours connu : celui que la vue vient de dessiner, à défaut celui de la position. */
  last: () => number | null = () => null;
}

async function alertAt(symbol: string, price: number, up: boolean): Promise<void> {
  const condition = { ...fresh(symbol), value: price, compare: up ? "up" : "down" } as const;
  const name = phrase(condition, tr, (v) => write(v, priceDigits(v)));
  try {
    await saveAlert({
      ...{ id: 0, name, enabled: true, all: true, conditions: [condition] },
      ...{ repeat: null, expires: null, sound: true, desktop: false },
    });
    notify("alert-set", `${tr("Alerte posée|Alert set")} : ${name}`, "ALERTES");
  } catch (e) {
    notify("alert-set", errorText(dictionary(), e));
  }
}

interface MenuItem {
  text: string;
  detail?: string;
  tone?: Side;
  run: () => void;
}
let close: (() => void) | null = null;
export function closeMenu(): void {
  close?.();
}
function openMenu(x: number, y: number, title: string, items: MenuItem[]): void {
  closeMenu();
  const box = document.createElement("div");
  box.className = "price-menu";
  box.setAttribute("role", "menu");
  box.setAttribute("aria-label", title);
  const head = document.createElement("p");
  head.textContent = title;
  box.append(head);
  for (const item of items) {
    const button = document.createElement("button");
    button.setAttribute("role", "menuitem");
    if (item.tone) button.dataset.side = item.tone;
    const name = document.createElement("span");
    name.textContent = item.text;
    const detail = document.createElement("small");
    detail.textContent = item.detail ?? "";
    button.append(name, detail);
    button.addEventListener("click", () => {
      closeMenu();
      item.run();
    });
    box.append(button);
  }
  const foot = document.createElement("p");
  foot.className = "dim";
  foot.textContent = tr("Compte simulé|Simulated account");
  box.append(foot);
  document.body.append(box);
  box.style.left = `${Math.min(x, window.innerWidth - box.offsetWidth - 8)}px`;
  box.style.top = `${Math.min(y, window.innerHeight - box.offsetHeight - 8)}px`;
  const outside = (e: Event) => {
    if (!box.contains(e.target as Node)) closeMenu();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") closeMenu();
    const buttons = [...box.querySelectorAll("button")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  };
  window.addEventListener("pointerdown", outside, true);
  window.addEventListener("keydown", key, true);
  window.addEventListener("blur", closeMenu);
  close = () => {
    close = null;
    window.removeEventListener("pointerdown", outside, true);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("blur", closeMenu);
    box.remove();
  };
  box.querySelector("button")?.focus();
}
