import { updatePanel } from "../dock";
import { ChartView } from "../market/ChartView";
import { parseParams } from "../market/instruments";
import { MarketPanel } from "../market/MarketPanel";
import { Anchor, Flagged, Intervals } from "../market/Options";
import { useGpu } from "../market/useGpu";
import type { PanelModule, PanelProps } from "../modules";
import { useT } from "../state";

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const params = parseParams(raw);
  const { create, heading } = useGpu(ChartView, {
    onAnchor: (anchor) => updatePanel(id, { anchor }),
    onZone: (zone) => updatePanel(id, { zone }),
  });
  const props = { id, params };
  return (
    <MarketPanel
      {...props}
      label={t.title.GRAPH}
      create={create}
      heading={heading}
      controls={
        <>
          <Intervals {...props} />
          <Anchor {...props} />
          <Flagged {...props} name="levels" label={t.flow.showLevels} hint={t.flow.levelsHint} />
          <Flagged {...props} name="pocs" label={t.flow.showPocs} hint={t.flow.pocsHint} />
          <button
            title={t.flow.zoneHint}
            disabled={!params.zone}
            onClick={() => updatePanel(id, { zone: null })}
          >
            {params.zone ? t.flow.clearZone : t.flow.noZone}
          </button>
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
