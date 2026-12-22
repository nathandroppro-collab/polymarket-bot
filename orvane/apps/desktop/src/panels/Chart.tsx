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
