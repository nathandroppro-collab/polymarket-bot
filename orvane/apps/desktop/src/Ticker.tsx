import { useEffect, useRef, useState } from "react";
import { openPanel } from "./dock";
import { formatNumber } from "./format";
import { subscribe } from "./market/feed";
import { BAR, LEVELS, type Quality } from "./market/frame";
import { SYMBOLS, type MarketSymbol } from "./market/instruments";
import { instrument } from "./market/status";
import { useApp, useT } from "./state";

/** Un prix d'en-tête change au plus quatre fois par seconde : au-delà, on ne le lit plus. */
const EVERY_MS = 250;

function Price({ symbol }: { symbol: MarketSymbol }) {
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
        if (quality === "none" || at < 2 + LEVELS) return;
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
      <span>{SYMBOLS[symbol][0]}</span>
      <b ref={label}>{formatNumber(shown.last * info.priceStep, settings, info.priceDecimals)}</b>
      <span className={rounded > 0 ? "up" : rounded < 0 ? "down" : ""}>
        {rounded > 0 && "+"}
        {formatNumber(rounded, settings, 2)} %
      </span>
      {shown.quality !== "live" && <small className="alert">{t.quality[shown.quality]}</small>}
    </button>
  );
}

export function Ticker() {
  return (
    <div className="ticker">
      {(Object.keys(SYMBOLS) as MarketSymbol[]).map((s) => (
        <Price key={s} symbol={s} />
      ))}
    </div>
  );
}
