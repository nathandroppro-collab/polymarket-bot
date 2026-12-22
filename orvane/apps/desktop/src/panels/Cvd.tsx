import { updatePanel } from "../dock";
import { CvdView } from "../market/CvdView";
import { parseParams } from "../market/instruments";
import { MarketPanel } from "../market/MarketPanel";
import { Anchor, Flagged, Intervals } from "../market/Options";
import { useGpu } from "../market/useGpu";
import type { PanelModule, PanelProps } from "../modules";
import { useT } from "../state";

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const params = parseParams(raw);
  const { create, heading } = useGpu(CvdView, {
    onAnchor: (anchor) => updatePanel(id, { anchor }),
  });
  const props = { id, params };
  return (
    <MarketPanel
      {...props}
      label={t.title.CVD}
      create={create}
      heading={heading}
      controls={
        <>
          <Intervals {...props} />
          {!params.split && <Anchor {...props} cvd />}
          <Flagged {...props} name="split" label={t.flow.split} />
        </>
      }
    />
  );
}

export const module: PanelModule = { code: "CVD", aliases: ["DELTA"], Panel, market: true };
