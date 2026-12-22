import { useCallback, useRef } from "react";
import { updatePanel } from "../dock";
import type { ViewData } from "../market/frame";
import { ABSORPTIONS, parseParams, type MarketParams } from "../market/instruments";
import { MarketPanel, Pick } from "../market/MarketPanel";
import { Big, Intervals, Toggle } from "../market/Options";
import { SIGNAL_KINDS } from "../market/signals";
import { SignalsView } from "../market/SignalsView";
import type { PanelModule, PanelProps } from "../modules";
import { useT } from "../state";

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const params = parseParams(raw);
  const { kinds } = params;
  const count = useRef<HTMLParagraphElement>(null);
  const props = { id, params };
  const create = useCallback(
    (host: HTMLElement, p: MarketParams, onView: (v: ViewData) => void) =>
      new SignalsView(host, p, onView, (text) => {
        if (count.current) count.current.textContent = text;
      }),
    [],
  );
  return (
    <MarketPanel
      {...props}
      label={t.title.SIGFLUX}
      create={create}
      controls={
        <>
          <Intervals {...props} />
          <Big {...props} />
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
      heading={
        <>
          <div className="flags" role="group" aria-label={t.flow.kinds}>
            {SIGNAL_KINDS.map((k) => (
              <Toggle
                key={k}
                on={kinds.includes(k)}
                label={t.flow.kindNames[k]}
                hint={t.flow.kindHints[k]}
                onChange={(on) =>
                  updatePanel(id, { kinds: on ? [...kinds, k] : kinds.filter((x) => x !== k) })
                }
              />
            ))}
          </div>
          <p className="readout" ref={count} />
        </>
      }
    />
  );
}

export const module: PanelModule = {
  code: "SIGFLUX",
  aliases: ["FLOWSIG"],
  Panel,
  market: true,
};
