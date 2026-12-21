import { useCallback, useState } from "react";
import { updatePanel } from "../dock";
import { formatNumber, formatTime } from "../format";
import { DomView } from "../market/DomView";
import type { ViewData } from "../market/frame";
import { GROUPS, parseParams, type MarketParams } from "../market/instruments";
import { MarketPanel, Pick } from "../market/MarketPanel";
import { useStatus } from "../market/status";
import type { PanelModule, PanelProps } from "../modules";
import { useApp, useT } from "../state";

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const params = parseParams(raw);
  const [manual, setManual] = useState(false);
  const [since, setSince] = useState(0);
  const step = useStatus(
    (s) => s.status?.markets.find((m) => m.symbol === params.symbol)?.priceStep,
  );
  const create = useCallback(
    (host: HTMLElement, p: MarketParams, onView: (v: ViewData) => void) =>
      new DomView(host, p, onView, { onManual: setManual, onSince: setSince }),
    [],
  );
  return (
    <MarketPanel
      id={id}
      params={params}
      label={t.title.DOM}
      create={create}
      controls={
        <Pick
          label={t.market.step}
          value={params.group}
          options={GROUPS.map((g) => {
            const value = g * (step ?? 1);
            const digits = value < 1 ? Math.ceil(-Math.log10(value)) : 0;
            return [g, step ? formatNumber(value, settings, digits) : `${g} ticks`] as const;
          })}
          onChange={(group) => updatePanel(id, { group })}
        />
      }
      action={(view) => manual && <button onClick={() => view.center()}>{t.market.center}</button>}
      heading={
        <div className="heads dom-heads">
          <span>{t.market.sold}</span>
          <span>{t.market.bid}</span>
          <span title={since ? t.market.since(formatTime(since, settings)) : undefined}>
            {t.market.price}
          </span>
          <span>{t.market.ask}</span>
          <span>{t.market.bought}</span>
          <small>{since > 0 && t.market.since(formatTime(since, settings))}</small>
        </div>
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
