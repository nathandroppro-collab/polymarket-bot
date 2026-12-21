import { useCallback, useRef, useState } from "react";
import { updatePanel } from "../dock";
import { ChartView } from "../market/ChartView";
import type { ViewData } from "../market/frame";
import { INTERVALS, parseParams, type MarketParams } from "../market/instruments";
import { MarketPanel } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { useT } from "../state";

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const params = parseParams(raw);
  const readout = useRef<HTMLParagraphElement>(null);
  const [failed, setFailed] = useState(false);
  const create = useCallback(
    (host: HTMLElement, p: MarketParams, onView: (v: ViewData) => void) =>
      new ChartView(host, p, {
        onView,
        onReadout: (text) => {
          if (readout.current && readout.current.textContent !== text)
            readout.current.textContent = text;
        },
        onApi: (api) => {
          host.dataset.api = api ?? "";
          setFailed(api === null);
        },
      }),
    [],
  );
  return (
    <MarketPanel
      id={id}
      params={params}
      label={t.title.GRAPH}
      create={create}
      controls={
        <span className="segments" role="group" aria-label={t.market.interval}>
          {INTERVALS.map((interval) => (
            <button
              key={interval}
              aria-pressed={interval === params.interval}
              onClick={() => updatePanel(id, { interval })}
            >
              {interval}
            </button>
          ))}
        </span>
      }
      heading={
        <>
          {failed && <p className="bad">{t.market.noGpu}</p>}
          <p className="readout" ref={readout} />
        </>
      }
    />
  );
}

export const module: PanelModule = {
  code: "GRAPH",
  aliases: ["CHART", "GRAPHIQUE"],
  Panel,
  market: true,
};
