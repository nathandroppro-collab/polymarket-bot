import { useMemo } from "react";
import { formatTime } from "../format";
import { CopyLink } from "../macro/CopyLink";
import { Frame, useDesk } from "../macro/Frame";
import { useSource, type Announcer } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const WHO: Record<Announcer, Text> = {
  fed: "Réserve fédérale|Federal Reserve",
  ecb: "Banque centrale européenne|European Central Bank",
  boe: "Banque d'Angleterre|Bank of England",
  boc: "Banque du Canada|Bank of Canada",
  okx: "OKX",
  deribit: "Deribit",
};
const NAMES: Partial<Record<string, Text>> = WHO;
const NORMAL = { from: "all", text: "", chosen: "" };

function Panel(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { from: ["all", ...Object.keys(WHO)] });
  const { params, change, tr, settings } = desk;
  const source = useSource({ kind: "headlines" });
  const list = useMemo(
    () =>
      (source.contents.news ?? [])
        .map((n) => ({ ...n, ms: Date.parse(n.date), who: NAMES[n.kind] ?? n.kind }))
        .filter((n) => Number.isFinite(n.ms))
        .sort((a, b) => b.ms - a.ms),
    [source],
  );
  const wanted = params.text.trim().toLowerCase();
  const shown = list.filter(
    (n) =>
      (params.from === "all" || n.kind === params.from) &&
      (!wanted || `${n.title} ${n.detail}`.toLowerCase().includes(wanted)),
  );
  const chosen = shown.find((n) => n.link === params.chosen) ?? shown[0];
  const counts = (Object.keys(WHO) as Announcer[]).map((k): Cell[] => {
    const own = list.filter((n) => n.kind === k);
    return [tr(WHO[k]), own.length, own[0]?.ms ?? null];
  });
  return (
    <Frame
      desk={{ ...desk, params: {}, change: () => undefined }}
      controls={
        <>
          <Pick
            label={tr("Émetteur|Issuer")}
            value={params.from}
            options={[
              ["all", tr("Tous les émetteurs|All issuers")] as const,
              ...(Object.keys(WHO) as Announcer[]).map((k) => [k, tr(WHO[k])] as const),
            ]}
            onChange={(from) => change({ from })}
          />
          <label className="entry">
            <input
              type="search"
              value={params.text}
              placeholder={tr("Chercher un mot|Search a word")}
              aria-label={tr("Chercher un mot|Search a word")}
              onChange={(e) => change({ text: e.target.value })}
            />
          </label>
        </>
      }
      sources={[source]}
      note="Communiqués lus à la source, sans intermédiaire. Les titres restent dans la langue de l'émetteur. Les agences de presse ne sont pas là : leurs dépêches sont payantes.|Press releases read at the source, with no intermediary. Titles stay in the issuer's language. News agencies are not here: their wires are paid."
    >
      <Line weight={1}>
        <Put
          width={6}
          block={{
            ...table(
              "Annonces officielles|Official announcements",
              "Date:date;Heure|Time:t;Émetteur|Issuer;Titre|Title:cut@0",
            ),
            bare: true,
          }}
          data={{
            type: "table",
            rows: shown.map((n): Cell[] => [
              n.ms,
              formatTime(n.ms, settings, "minute"),
              tr(n.who),
              n.title,
            ]),
          }}
          pick={{
            is: (r) => chosen !== undefined && r[0] === chosen.ms && r[3] === chosen.title,
            on: (r) =>
              change({ chosen: shown.find((n) => n.ms === r[0] && n.title === r[3])?.link ?? "" }),
          }}
        />
        <div className="column" style={{ flexGrow: 4 }}>
          <Section title="Annonce choisie|Chosen announcement">
            {chosen && (
              <div className="prose">
                <p>
                  <strong lang="en">{chosen.title}</strong>
                </p>
                <p>{`${tr(chosen.who)} · ${formatTime(chosen.ms, settings, "full")}`}</p>
                {chosen.detail && <p lang="en">{chosen.detail}</p>}
                <CopyLink link={chosen.link} />
              </div>
            )}
          </Section>
          <Put
            block={table(
              "Par émetteur|By issuer",
              "Émetteur|Issuer;Annonces|Announcements:n0;La dernière|Latest:date",
            )}
            data={{ type: "table", rows: counts }}
          />
        </div>
      </Line>
    </Frame>
  );
}

export const module: PanelModule = {
  code: "ACTU",
  aliases: ["NEWS"],
  Panel,
  flush: true,
};
