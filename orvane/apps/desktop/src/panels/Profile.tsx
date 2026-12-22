import { updatePanel } from "../dock";
import { SPANS } from "../market/frame";
import { parseParams, PROFILES } from "../market/instruments";
import { MarketPanel, Pick } from "../market/MarketPanel";
import { Area, Segments } from "../market/Options";
import { ProfileView } from "../market/ProfileView";
import { useGpu } from "../market/useGpu";
import type { PanelModule, PanelProps } from "../modules";
import { useT } from "../state";

function Panel({ id, params: raw }: PanelProps) {
  const t = useT();
  const params = parseParams(raw);
  const { create, heading } = useGpu(ProfileView);
  return (
    <MarketPanel
      id={id}
      params={params}
      label={t.title.PROFIL}
      create={create}
      heading={heading}
      controls={
        <>
          <Pick
            label={t.flow.span}
            value={params.span}
            options={SPANS.map((s) => [s, t.flow.spans[s]] as const)}
            onChange={(span) => updatePanel(id, { span })}
          />
          <Segments
            label={t.flow.profile}
            value={params.profile}
            options={PROFILES.map((p) => [p, t.flow.profiles[p]] as const)}
            onChange={(profile) => updatePanel(id, { profile })}
          />
          <Area id={id} params={params} />
        </>
      }
    />
  );
}

export const module: PanelModule = {
  code: "PROFIL",
  aliases: ["PROFILE", "VP"],
  Panel,
  market: true,
};
