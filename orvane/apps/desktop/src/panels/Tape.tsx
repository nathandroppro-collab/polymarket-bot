import { useCallback, useRef, useState } from "react";
import { updatePanel } from "../dock";
import { formatNumber } from "../format";
import type { ViewData } from "../market/frame";
import { MINIMUMS, parseParams, SIDES, type MarketParams } from "../market/instruments";
import { MarketPanel, Pick } from "../market/MarketPanel";
import { Big, Flagged, Segments } from "../market/Options";
import { TapeView } from "../market/TapeView";
import type { PanelModule, PanelProps } from "../modules";
import { useApp, useT } from "../state";

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const params = parseParams(raw);
  const [paused, setPaused] = useState(false);
  const speed = useRef<HTMLParagraphElement>(null);
  const props = { id, params };
  const create = useCallback(
    (host: HTMLElement, p: MarketParams, onView: (v: ViewData) => void) =>
      new TapeView(host, p, onView, setPaused, (text) => {
        if (speed.current) speed.current.textContent = text;
      }),
    [],
  );
  return (
    <MarketPanel
      id={id}
      params={params}
      label={t.title.TAPE}
      create={create}
      controls={
        <>
          <Pick
            label={t.market.minimum}
            value={params.minimum}
            options={MINIMUMS.map(
              (m) => [m, m ? `≥ ${formatNumber(m, settings)}` : t.market.all] as const,
            )}
            onChange={(minimum) => updatePanel(id, { minimum })}
          />
          <Segments
            label={t.flow.side}
            value={params.side}
            options={SIDES.map((s, i) => [s, t.flow.sides[i]!] as const)}
            onChange={(side) => updatePanel(id, { side })}
          />
          <Flagged {...props} name="grouped" label={t.flow.grouped} hint={t.flow.groupedHint} />
          <Flagged {...props} name="sound" label={t.flow.sound} hint={t.flow.soundHint} />
          {params.sound && <Big {...props} />}
        </>
      }
      action={(view) => paused && <button onClick={() => view.follow()}>{t.market.follow}</button>}
      heading={
        <>
          <p className="readout" ref={speed} />
          <div className="heads tape-heads">
            <span>{t.market.time}</span>
            <span>{t.market.price}</span>
            <span>{t.market.quantity}</span>
            <span>{t.market.amount}</span>
          </div>
        </>
      }
    />
  );
}

export const module: PanelModule = {
  code: "TAPE",
  aliases: ["TS", "TRANSACTIONS"],
  Panel,
  market: true,
};
