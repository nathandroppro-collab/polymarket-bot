import { useEffect, useRef, useState } from "react";
import { openPanel } from "./dock";
import { formatNumber } from "./format";
import { subscribe } from "./market/feed";
import { BAR, type Quality } from "./market/frame";
import { change } from "./pairs/quote";
import { useQuotes } from "./pairs/quotes";
import { MAIN, shortOf } from "./pairs/registry";
import { instrument } from "./market/status";
import { useApp, useT } from "./state";

/** Un prix d'en-tête change au plus quatre fois par seconde : au-delà, on ne le lit plus. */
const EVERY_MS = 250;

function Price({ symbol }: { symbol: string }) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const [shown, setShown] = useState<{ last: number; open: number; quality: Quality } | null>(null);
  const label = useRef<HTMLElement>(null);
  const before = useRef(0);
  useEffect(() => {
    let asked = 0;
    return subscribe({
      dirty: false,
      draw: () => undefined,
      request() {
        const now = performance.now();
        if (now - asked < EVERY_MS) return null;
        asked = now;
        return { kind: "graph", symbol, interval: "1d", epoch: -1, from: 0, anchor: 0 };
      },
      receive({ body, quality }) {
        const at = body.length - BAR;
        if (quality === "none" || at < 2) return;
        const [open, last] = [body[at + 1]!, body[at + 4]!];
        setShown((s) =>
          s?.last === last && s.open === open && s.quality === quality
            ? s
            : { last, open, quality },
        );
      },
    });
  }, [symbol]);
  const last = shown?.last ?? 0;
  useEffect(() => {
    const change = before.current ? last - before.current : 0;
    before.current = last;
    if (change && document.documentElement.dataset["motion"] === "on")
      label.current?.animate(
        [{ color: `var(--${change > 0 ? "buy" : "sell"})` }, { color: "var(--text)" }],
        { duration: 220, easing: "ease-out" },
      );
  }, [last]);
  const info = instrument(symbol);
  if (!shown || !info) return null;
  const change = (shown.last / shown.open - 1) * 100;
  const rounded = Number(change.toFixed(2)) || 0;
  return (
    <button
      className="price"
      title={`${t.dayChange} ${t.quality[shown.quality]}`}
      onClick={() => openPanel("GRAPH", { symbol })}
    >
      <span>{shortOf(symbol)}</span>
      <b ref={label}>{formatNumber(shown.last * info.priceStep, settings, info.priceDecimals)}</b>
      <span className={rounded > 0 ? "up" : rounded < 0 ? "down" : ""}>
        {rounded > 0 && "+"}
        {formatNumber(rounded, settings, 2)} %
      </span>
      {shown.quality !== "live" && <small className="alert">{t.quality[shown.quality]}</small>}
    </button>
  );
}

/** Marchés mondiaux par les contrats d'Hyperliquid, dont un seul flux léger les donne tous. */
const WORLD = ["xyz:SP500", "xyz:GOLD", "xyz:XYZ100", "xyz:CL", "xyz:EUR"] as const;

function World() {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const { quotes, live } = useQuotes("hyperliquid");
  return WORLD.map((symbol) => {
    const quote = quotes.get(symbol);
    if (!quote) return null;
    const { last, way, turn } = quote;
    const digits = last >= 10_000 ? 0 : last >= 1000 ? 1 : last >= 10 ? 2 : 4;
    const day = Number(change(quote).toFixed(2)) || 0;
    const quality = live ? t.quality.live : t.quality.interrupted;
    return (
      <button
        key={symbol}
        className="price"
        title={`${t.dayTurn} Hyperliquid, ${quality}`}
        onClick={() => openPanel("GRAPH", { symbol })}
      >
        <span>{shortOf(symbol)}</span>
        <b key={turn} className={way ? `tick ${way > 0 ? "rise" : "fall"}` : undefined}>
          {formatNumber(last, settings, digits)}
        </b>
        <span className={day > 0 ? "up" : day < 0 ? "down" : ""}>
          {day > 0 && "+"}
          {formatNumber(day, settings, 2)} %
        </span>
        {!live && <small className="alert">{t.quality.interrupted}</small>}
      </button>
    );
  });
}

/** Ce qui ne tient pas dans l'en-tête passe à une seconde ligne, cachée. */
export function Ticker() {
  return (
    <div className="ticker">
      {MAIN.map((s) => (
        <Price key={s} symbol={s} />
      ))}
      <World />
    </div>
  );
}
