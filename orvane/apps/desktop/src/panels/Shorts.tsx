import { useMemo, useState } from "react";
import { backend } from "../backend";
import { CopyLink } from "../macro/CopyLink";
import { Frame, useDesk } from "../macro/Frame";
import { History } from "../macro/History";
import { refresh, useSource, type Series } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { facts, table, tr as translate, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";
import { useApp } from "../state";
import { positions, ranked, RANKINGS, type Position, type Ranking } from "../street/shorts";

const NORMAL = { by: "cover" as Ranking, least: 1_000_000, text: "", chosen: "" };
const LEAST = [0, 100_000, 1_000_000, 5_000_000, 20_000_000] as const;
const NAMES: Record<Ranking, Text> = {
  cover: "Les plus longues à racheter|Longest to cover",
  size: "Les plus grosses positions|Largest positions",
  rise: "Les plus fortes hausses|Largest increases",
  fall: "Les plus fortes baisses|Largest decreases",
  share: "Volume le plus vendu à découvert|Most shorted volume",
};
const MARKETS: Record<string, string> = {
  NNM: "Nasdaq",
  SC: "Nasdaq",
  NYSE: "NYSE",
  ARCA: "NYSE Arca",
  AMEX: "NYSE American",
  BZX: "Cboe BZX",
};
const COLUMNS =
  "Titre|Symbol;Nom|Name:cut@16;Position, actions|Position, shares:amount;Relevé|Report:p1;Un an|One year:p1;Jours de rachat|Days to cover:n1;Volume à découvert|Short volume:part;Un an |One year :spark";

const FILES = "https://www.finra.org/finra-data/browse-catalog";
/** Ajoute des fichiers déjà téléchargés : les conditions de la FINRA l'interdisent à Orvane. */
function AddFiles() {
  const language = useApp((s) => s.settings.language);
  const [state, setState] = useState<Text>("");
  const add = async (files: File[]) => {
    let [done, refused] = [0, 0];
    for (const file of files) {
      setState(`Lecture de ${file.name}…|Reading ${file.name}…`);
      try {
        await backend.giveFile(await file.text());
        done += 1;
      } catch {
        refused += 1;
      }
    }
    refresh({ kind: "shorts" });
    setState(
      `${done} ${done > 1 ? "fichiers ajoutés" : "fichier ajouté"}${refused ? `, ${refused} non reconnu${refused > 1 ? "s" : ""}` : ""}|${done} file${done > 1 ? "s" : ""} added${refused ? `, ${refused} not recognised` : ""}`,
    );
  };
  return (
    <>
      <label className="button">
        {translate("Ajouter des fichiers…|Add files…", language)}
        <input
          type="file"
          multiple
          accept=".csv,.txt"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            // Le même fichier doit pouvoir être choisi deux fois de suite.
            e.target.value = "";
            if (files.length) void add(files);
          }}
        />
      </label>
      <span role="status" className="dim">
        {translate(state, language)}
      </span>
    </>
  );
}

function Panel(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { by: RANKINGS, least: LEAST });
  const { params, change, tr, number, date } = desk;
  const source = useSource({ kind: "shorts" });
  const { shorts } = source.contents;
  const all = useMemo(() => (shorts ? positions(shorts) : []), [shorts]);
  const shown = useMemo(
    () => ranked(all, params.by, params.least, params.text),
    [all, params.by, params.least, params.text],
  );
  const chosen = all.find((p) => p.symbol === params.chosen) ?? shown[0];
  const days = useMemo(() => shorts?.days ?? [], [shorts]);
  const history = useMemo((): Series => {
    const known = (chosen?.positions ?? []).flatMap((v, i) =>
      v === null ? [] : [[days[i]!, v] as const],
    );
    return { key: "now", days: known.map(([d]) => d), values: known.map(([, v]) => v / 1e6) };
  }, [chosen, days]);
  const total = useMemo(
    (): Series => ({
      key: "total",
      days,
      values: days.map((_, i) => all.reduce((n, p) => n + (p.positions[i] ?? 0), 0) / 1e9),
    }),
    [all, days],
  );
  const row = (p: Position): Cell[] => [
    ...[p.symbol, p.name, p.now, p.move, p.year, p.cover, p.monthShare],
    p.same.length > 1 ? p.same : null,
  ];
  const [from, to] = [days[0] ?? 0, days.at(-1) ?? 1];
  return (
    <Frame
      desk={{ ...desk, params: {}, change: () => undefined }}
      controls={
        <>
          <Pick
            label={tr("Classement|Ranking")}
            value={params.by}
            options={RANKINGS.map((r) => [r, tr(NAMES[r])] as const)}
            onChange={(by) => change({ by })}
          />
          <Pick
            label={tr("Volume moyen d'une séance|Average session volume")}
            value={params.least}
            options={LEAST.map(
              (n) =>
                [
                  n,
                  n
                    ? `${tr("Plus de|Over")} ${number(n, 0)} ${tr("actions par jour|shares a day")}`
                    : tr("Tous les titres|All stocks"),
                ] as const,
            )}
            onChange={(least) => change({ least })}
          />
          <label className="entry">
            <input
              type="search"
              value={params.text}
              placeholder={tr("Titre ou société|Symbol or company")}
              aria-label={tr("Titre ou société|Symbol or company")}
              onChange={(e) => change({ text: e.target.value })}
            />
          </label>
          {!backend.testData && days.length > 0 && <AddFiles />}
        </>
      }
      sources={[source]}
      waiting={
        shorts && !days.length ? (
          <>
            <strong>{tr("Relevés à télécharger soi-même|Reports to download yourself")}</strong>
            <span>
              {tr(
                "La FINRA les publie gratuitement, mais ses conditions interdisent qu'un programme les prenne. Un seul relevé suffit pour les classements ; vingt-quatre donnent un an d'histoire.|FINRA publishes them for free, but its terms forbid a program from taking them. One report is enough for the rankings; twenty-four give a year of history.",
              )}
            </span>
            <span>{tr("Relevés, deux par mois :|Reports, twice a month:")}</span>
            <CopyLink link={`${FILES}/equity-short-interest/files`} />
            <span>
              {tr(
                "Volume quotidien, facultatif : fichiers « FINRA Consolidated NMS ».|Daily volume, optional: “FINRA Consolidated NMS” files.",
              )}
            </span>
            <CopyLink link={`${FILES}/short-sale-volume-data/daily-short-sale-volume-files`} />
            <AddFiles />
          </>
        ) : undefined
      }
      note="Positions relevées deux fois par mois, publiées sept jours ouvrés plus tard. Le volume à découvert ne couvre que les échanges hors bourse déclarés à la FINRA, sur vingt séances ; il comprend les teneurs de marché. Les bons de souscription ne sont pas classés.|Positions reported twice a month, published seven business days later. Short volume only covers off-exchange trades reported to FINRA, over twenty sessions; it includes market makers. Warrants are not ranked."
    >
      <Line weight={3}>
        <Put
          width={5}
          block={{ ...table(NAMES[params.by], COLUMNS), bare: true }}
          data={{ type: "table", rows: shown.map(row) }}
          pick={{
            is: (r) => r[0] === chosen?.symbol,
            on: (r) => change({ chosen: String(r[0]) }),
          }}
        />
        <div className="column" style={{ flexGrow: 3 }}>
          <Put
            fixed
            block={facts(
              chosen ? `${chosen.symbol}, ${chosen.name}` : "Titre choisi|Chosen stock",
              "Position, actions|Position, shares:amount;Depuis le relevé d'avant|Since the last report:p1;Volume moyen|Average volume:amount;Jours de rachat|Days to cover:n1;À découvert, 20 séances|Short volume, 20 sessions:r1;Dernière séance|Last session:r1;Bourse|Exchange:t",
            )}
            data={{
              type: "facts",
              values: chosen
                ? [
                    ...[chosen.now, chosen.move, chosen.volume, chosen.cover],
                    chosen.monthShare === null ? null : chosen.monthShare * 100,
                    chosen.dayShare === null ? null : chosen.dayShare * 100,
                    MARKETS[chosen.market] ?? chosen.market,
                  ]
                : [],
            }}
          />
          <Section title="Position du titre choisi, millions d'actions|Position in the chosen stock, million shares">
            <History
              title="Position vendeuse|Short position"
              curves={[{ name: chosen?.symbol ?? "–", series: history }]}
              from={from}
              to={to}
              dots={(chosen?.splits ?? []).flatMap((i) =>
                typeof chosen?.positions[i] === "number"
                  ? [{ day: days[i]!, value: chosen.positions[i] / 1e6 }]
                  : [],
              )}
              zero
              fill
            />
          </Section>
          {chosen?.splits && (
            <p className="needs">
              {tr("Division d'actions|Stock split")}{" "}
              {chosen.splits.map((i) => date(days[i])).join(", ")}
              {tr(
                " : les positions d'avant ne se comparent pas.|: earlier positions do not compare.",
              )}
            </p>
          )}
        </div>
      </Line>
      <Line weight={1}>
        <Section title="Positions de tous les titres cotés suivis, milliards d'actions|Positions in all listed stocks followed, billion shares">
          <History
            title="Toutes les positions|All positions"
            curves={[{ name: "Toutes|All", series: total }]}
            from={from}
            to={to}
            digits={1}
          />
        </Section>
      </Line>
    </Frame>
  );
}

export const module: PanelModule = {
  code: "DECOUVERT",
  aliases: ["SHORT", "SI"],
  Panel,
  flush: true,
};
