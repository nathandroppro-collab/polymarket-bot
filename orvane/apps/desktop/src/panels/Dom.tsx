import { useCallback, useRef, useState } from "react";
import { updatePanel } from "../dock";
import { formatNumber, formatTime } from "../format";
import { DomView } from "../market/DomView";
import type { ViewData } from "../market/frame";
import { GROUPS, parseParams, WALLS, type MarketParams } from "../market/instruments";
import { MarketPanel, Pick } from "../market/MarketPanel";
import { Flagged } from "../market/Options";
import { useStatus } from "../market/status";
import type { PanelModule, PanelProps } from "../modules";
import { app, dictionary, useApp, useT } from "../state";

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const params = parseParams(raw);
  const [manual, setManual] = useState(false);
  const [since, setSince] = useState(0);
  const balance = useRef<HTMLSpanElement>(null);
  const step = useStatus(
    (s) => s.status?.markets.find((m) => m.symbol === params.symbol)?.priceStep,
  );
  const create = useCallback(
    (host: HTMLElement, p: MarketParams, onView: (v: ViewData) => void) =>
      new DomView(host, p, onView, {
        onManual: setManual,
        onSince: setSince,
        onBalance: (share) => {
          const text = dictionary().flow.balance(formatNumber(share, app.get().settings));
          if (balance.current && balance.current.textContent !== text)
            balance.current.textContent = text;
        },
      }),
    [],
  );
  return (
    <MarketPanel
      id={id}
      params={params}
      label={t.title.DOM}
      create={create}
      controls={
        <>
          <Pick
            label={t.market.step}
            value={params.group}
            options={GROUPS.map((g) => {
              if (!g) return [g, "Auto"] as const;
              const value = g * (step ?? 1);
              const digits = value < 1 ? Math.ceil(-Math.log10(value)) : 0;
              return [g, step ? formatNumber(value, settings, digits) : `${g} ticks`] as const;
            })}
            onChange={(group) => updatePanel(id, { group })}
          />
          <Pick
            label={t.flow.wallHint}
            value={params.wall}
            options={WALLS.map((w) => [w, w ? t.flow.wallFrom(w) : t.flow.noWall] as const)}
            onChange={(wall) => updatePanel(id, { wall })}
          />
          <Flagged
            {...{ id, params }}
            name="cumulative"
            label={t.flow.total}
            hint={t.flow.totalHint}
          />
          <Flagged
            {...{ id, params }}
            name="clicks"
            label={t.flow.clicks}
            hint={t.flow.clicksHint}
          />
        </>
      }
      action={(view) => manual && <button onClick={() => view.center()}>{t.market.center}</button>}
      heading={
        <p className="readout">
          <span ref={balance} />
          {since > 0 && `   ${t.market.since(formatTime(since, settings))}`}
        </p>
      }
    />
  );
}

export const module: PanelModule = {
  code: "DOM",
  aliases: ["CARNET", "BOOK"],
  Panel,
  market: true,
};
