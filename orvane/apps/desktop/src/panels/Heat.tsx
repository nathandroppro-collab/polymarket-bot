import { useState } from "react";
import { updatePanel } from "../dock";
import { formatNumber } from "../format";
import { HeatView, type HeatEvents } from "../market/HeatView";
import { ABSORPTIONS, BUBBLES, CONTRASTS, parseParams, SCALES } from "../market/instruments";
import { MarketPanel, Pick } from "../market/MarketPanel";
import { useGpu } from "../market/useGpu";
import type { PanelModule, PanelProps } from "../modules";
import { useApp, useT } from "../state";

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const settings = useApp((s) => s.settings);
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
      controls={
        <>
          <Pick
            label={t.flow.scale}
            value={params.scale}
            options={SCALES.map((s) => [s, t.flow.scales[s]] as const)}
            onChange={(scale) => updatePanel(id, { scale })}
          />
          <Pick
            label={t.flow.contrast}
            value={params.contrast}
            options={CONTRASTS.map(
              (c) => [c, t.flow.contrastOf(formatNumber(c, settings, 1))] as const,
            )}
            onChange={(contrast) => updatePanel(id, { contrast })}
          />
          <Pick
            label={t.flow.bubbles}
            value={params.bubbles}
            options={BUBBLES.map((b, i) => [b, t.flow.bubbleSizes[i]!] as const)}
            onChange={(bubbles) => updatePanel(id, { bubbles })}
          />
          <Pick
            label={t.flow.absorption}
            value={params.absorption}
            options={ABSORPTIONS.map(
              (a) => [a, a ? t.flow.absorptionFrom(`${a}`) : t.flow.noAbsorption] as const,
            )}
            onChange={(absorption) => updatePanel(id, { absorption })}
          />
        </>
      }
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
