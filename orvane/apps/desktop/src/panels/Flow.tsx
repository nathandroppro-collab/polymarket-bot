import { updatePanel } from "../dock";
import { formatNumber } from "../format";
import { FlowView } from "../market/FlowView";
import { Line, Part } from "../market/Drawer";
import {
  ABSORPTIONS,
  CELLS,
  COLUMNS,
  IMBALANCES,
  LEAST,
  MOST_COLUMNS,
  parseParams,
  RATIOS,
  STACKS,
  TINTS,
} from "../market/instruments";
import { MarketPanel, Pick } from "../market/MarketPanel";
import { Area, Big, Flagged, Intervals, usePriceStep } from "../market/Options";
import { useGpu } from "../market/useGpu";
import type { PanelModule, PanelProps } from "../modules";
import { useApp, useT } from "../state";

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const params = parseParams(raw);
  const price = usePriceStep(params.symbol);
  const { create, heading } = useGpu(FlowView);
  const props = { id, params };
  const { columns } = params;
  return (
    <MarketPanel
      {...props}
      label={t.title.FLOW}
      create={create}
      heading={heading}
      controls={
        <>
          <Intervals {...props} />
          <Pick
            label={t.flow.cells}
            value={params.cells}
            options={CELLS.map((c) => [c, c ? t.flow.row(price(c)) : t.flow.auto] as const)}
            onChange={(cells) => updatePanel(id, { cells })}
          />
          <Big {...props} />
        </>
      }
      drawer={
        <>
          <Part title={t.flow.columns}>
            <div className="flags" role="group" aria-label={t.flow.columns}>
              {COLUMNS.map((c) => {
                const on = columns.includes(c);
                const locked = on ? columns.length === 1 : columns.length === MOST_COLUMNS;
                return (
                  <button
                    key={c}
                    className="toggle"
                    aria-pressed={on}
                    disabled={locked}
                    onClick={() =>
                      updatePanel(id, {
                        columns: on ? columns.filter((x) => x !== c) : [...columns, c],
                      })
                    }
                  >
                    {t.flow.column_[c]}
                  </button>
                );
              })}
            </div>
            <Line label={t.flow.tint}>
              <Pick
                label={t.flow.tint}
                value={params.tint}
                options={TINTS.map((c) => [c, t.flow.tints[c]] as const)}
                onChange={(tint) => updatePanel(id, { tint })}
              />
            </Line>
          </Part>
          <Part title={t.flow.imbalanceTitle}>
            <Line label={t.flow.compare} hint={t.flow.imbalance}>
              <Pick
                label={t.flow.imbalance}
                value={params.imbalance}
                options={IMBALANCES.map((i) => [i, t.flow.imbalances[i]] as const)}
                onChange={(imbalance) => updatePanel(id, { imbalance })}
              />
            </Line>
            {params.imbalance !== "off" && (
              <>
                <Line label={t.flow.ratioShort} hint={t.flow.ratio}>
                  <Pick
                    label={t.flow.ratio}
                    value={params.ratio}
                    options={RATIOS.map((r) => [r, t.flow.times(`${r}`)] as const)}
                    onChange={(ratio) => updatePanel(id, { ratio })}
                  />
                </Line>
                <Line label={t.flow.leastShort} hint={t.flow.least}>
                  <Pick
                    label={t.flow.least}
                    value={params.least}
                    options={LEAST.map(
                      (n) =>
                        [
                          n,
                          n < 0
                            ? t.flow.adaptive
                            : n
                              ? t.flow.above(formatNumber(n, settings))
                              : t.flow.noLeast,
                        ] as const,
                    )}
                    onChange={(least) => updatePanel(id, { least })}
                  />
                </Line>
                <Line label={t.flow.stackShort} hint={t.flow.stack}>
                  <Pick
                    label={t.flow.stack}
                    value={params.stack}
                    options={STACKS.map((n) => [n, t.flow.stacked(n)] as const)}
                    onChange={(stack) => updatePanel(id, { stack })}
                  />
                </Line>
              </>
            )}
          </Part>
          <Part title={t.flow.signals}>
            <div className="flags">
              <Flagged {...props} name="signals" label={t.flow.signals} hint={t.flow.signalsHint} />
            </div>
            {params.signals && (
              <Line label="Absorption" hint={t.flow.absorption}>
                <Pick
                  label={t.flow.absorption}
                  value={params.absorption}
                  options={ABSORPTIONS.map(
                    (a) => [a, a ? t.flow.absorptionFrom(`${a}`) : t.flow.noAbsorption] as const,
                  )}
                  onChange={(absorption) => updatePanel(id, { absorption })}
                />
              </Line>
            )}
          </Part>
          <Part title={t.flow.around}>
            <div className="flags">
              <Flagged {...props} name="visible" label={t.flow.visible} hint={t.flow.visibleHint} />
              <Flagged {...props} name="vwap" label={t.flow.dayVwap} />
              <Flagged {...props} name="stats" label={t.flow.stats_} />
            </div>
            <Line label="Value area">
              <Area {...props} />
            </Line>
          </Part>
        </>
      }
    />
  );
}

export const module: PanelModule = {
  code: "FLOW",
  aliases: ["FOOTPRINT", "ORDERFLOW"],
  Panel,
  market: true,
};
