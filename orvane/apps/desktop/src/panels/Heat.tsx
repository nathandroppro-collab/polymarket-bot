import { useState } from "react";
import { HeatSettings, Looks } from "../market/HeatSettings";
import { HeatView, type HeatEvents } from "../market/HeatView";
import { parseParams } from "../market/instruments";
import { MarketPanel } from "../market/MarketPanel";
import { useGpu } from "../market/useGpu";
import type { PanelModule, PanelProps } from "../modules";
import { useT } from "../state";

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const params = parseParams(raw);
  const [frozen, onFrozen] = useState(false);
  const { create, heading } = useGpu<HeatView, HeatEvents>(HeatView, { onFrozen });
  return (
    <MarketPanel
      id={id}
      params={params}
      label={t.title.HEAT}
      create={create}
      heading={
        <>
          {heading}
          <p className="legend heat-legend">
            {t.flow.legend.map((name, i) => (
              <span key={name}>
                <i data-mark={i} />
                {name}
              </span>
            ))}
          </p>
        </>
      }
      controls={<Looks id={id} params={params} />}
      drawer={<HeatSettings id={id} params={params} />}
      action={(view) => (
        <>
          <button title={t.flow.dayHint} onClick={() => view.day()}>
            {t.flow.day}
          </button>
          {frozen ? (
            <button onClick={() => view.follow()}>{t.market.follow}</button>
          ) : (
            <button onClick={() => view.freeze()}>{t.flow.freeze}</button>
          )}
        </>
      )}
    />
  );
}

export const module: PanelModule = {
  code: "HEAT",
  aliases: ["HEATMAP"],
  Panel,
  market: true,
};
