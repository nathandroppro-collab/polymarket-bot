import { useMemo } from "react";
import { RangePick, start } from "../macro/controls";
import { RECESSIONS } from "../macro/cycle";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { at, combine, last, outline, today } from "../macro/math";
import {
  AHEAD,
  alerts,
  monthEnd,
  monthly,
  outlook,
  over,
  reachable,
  sahm,
  sampled,
  SPANS,
  type Alert,
} from "../macro/recession";
import { useSource, type Series, type Source } from "../macro/source";
import type { PanelModule, PanelProps } from "../modules";
import { facts, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const NORMAL = { tab: 0, range: 0, signal: "10-1" };
const RANGES = [60, 120, 240, 0];
const TABS = ["Signaux|Signals", "Alertes passées|Past alerts"];
const NOTE =
  "Probabilité calculée par Orvane : un probit sur la pente 10 ans − 1 an, ajusté sur les récessions datées par le NBER depuis 1962. Ce n'est ni le modèle de la Fed, ni une certitude.|Probability computed by Orvane: a probit on the 10-year minus 1-year slope, fitted on NBER recessions since 1962. It is neither the Fed's model nor a certainty.";
type CycleDesk = Desk<typeof NORMAL>;

interface Signal {
  id: string;
  name: Text;
  /** Seuil écrit, et test qui déclenche l'alerte. */
  limit: Text;
  on: (v: number) => boolean;
  unit: string;
  digits: number;
  series: Series;
}
interface Sources {
  yields: Source;
  policy: Source;
  labor: Source;
  housing: Source;
}
const slope = (yields: Source, long: string, short: string) =>
  monthly(combine("slope", [yields.series.get(long), yields.series.get(short)], (a, b) => a - b));
const below = (v: number) => v < 0;
function signals({ yields, policy, labor, housing }: Sources): Signal[] {
  const curve = (id: string, name: Text, long: string, short: string): Signal => ({
    ...{ id, name, limit: "< 0", on: below, unit: "%", digits: 2 },
    series: slope(yields, long, short),
  });
  const jobless = labor.series.get("LNS14000000");
  return [
    curve("10-1", "Pente 10 ans − 1 an|10-year minus 1-year", "10Y", "1Y"),
    curve("10-2", "Pente 10 ans − 2 ans|10-year minus 2-year", "10Y", "2Y"),
    curve("10-3", "Pente 10 ans − 3 mois|10-year minus 3-month", "10Y", "3M"),
    {
      id: "fed",
      name: "Taux de la Fed, écart sur deux ans|Fed rate, change over two years",
      limit: "≥ +2",
      on: (v: number) => v >= 2,
      unit: "%",
      digits: 2,
      series: over(sampled(policy.series.get("US"), policy.last ?? today()), 24),
    },
    {
      id: "homes",
      name: "Prix réels du logement, un an|Real house prices, one year",
      limit: "< 0 %",
      on: below,
      unit: "%",
      digits: 1,
      series: housing.series.get("R|771|US") ?? { key: "homes", days: [], values: [] },
    },
    {
      id: "sahm",
      name: "Chômage, règle de Sahm|Unemployment, Sahm rule",
      limit: "≥ 0,50|≥ 0.50",
      on: (v: number) => v >= 0.5,
      unit: "",
      digits: 2,
      series: jobless ? sahm(jobless) : { key: "sahm", days: [], values: [] },
    },
  ];
}
const NEEDED = ["yields", "policy", "labor", "housing"] as const;
function useSignals() {
  const yields = useSource({ kind: "yields" });
  const policy = useSource({ kind: "policy" });
  const labor = useSource({ kind: "labor" });
  const housing = useSource({ kind: "housing" });
  const sources = useMemo(
    () => ({ yields, policy, labor, housing }),
    [housing, labor, policy, yields],
  );
  const list = useMemo(() => signals(sources), [sources]);
  return { sources, list };
}
const mean = (values: readonly number[]) =>
  values.length ? values.reduce((n, v) => n + v, 0) / values.length : null;

function Signals({ desk }: { desk: CycleDesk }) {
  const { params, change: save, tr, month, number } = desk;
  const { sources, list } = useSignals();
  const now = sources.yields.last ?? today();
  const model = useMemo(() => outlook(list[0]!.series, now), [list, now]);
  const next = last(model?.odds);
  const chosen = list.find((s) => s.id === params.signal) ?? list[0]!;
  const level = (id: string) => last(list.find((s) => s.id === id)?.series)?.value ?? null;
  const end = next?.day ?? now;
  const [, previous] = RECESSIONS.at(-1)!;
  const stated = useMemo(
    () =>
      list.map((s) => {
        const all = alerts(s.series, s.on);
        const hits = all.filter((a) => a.result === "recession");
        const announced = new Set(hits.map((a) => a.first + a.lead!)).size;
        return { all, hits, announced, possible: reachable(s.series).length };
      }),
    [list],
  );
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
      }
      sources={NEEDED.map((k) => sources[k])}
      needed={[sources.yields]}
      estimated="probabilité de récession|recession probability"
      note={NOTE}
    >
      <Line fixed>
        <Put
          block={facts(
            "États-Unis|United States",
            `${tr("Probabilité de récession en|Recession probability for")} ${month(next?.day)}:r0;Pente 10 ans − 1 an|10-year minus 1-year:c2;Pente 10 ans − 3 mois|10-year minus 3-month:c2;Règle de Sahm, seuil 0,50|Sahm rule, threshold 0.50:n2;Taux de la Fed sur deux ans, pts|Fed rate over two years, pts:c2;Dernière récession|Last recession;Mois écoulés depuis|Months since:n0`,
          )}
          data={{
            type: "facts",
            values: [
              next?.value ?? null,
              level("10-1"),
              level("10-3"),
              level("sahm"),
              level("fed"),
              `${month(RECESSIONS.at(-1)![0])} – ${month(previous)}`,
              Math.floor((today() - previous) / 30.44),
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Section title="Probabilité de récession, calculée un an plus tôt, %|Recession probability, computed a year earlier, %">
          <History
            title="Probabilité de récession|Recession probability"
            curves={[{ name: "Probabilité|Probability", series: model?.odds }]}
            from={start(params.range, end, model?.odds.days[0] ?? end - 1)}
            to={end}
            digits={0}
            unit="%"
            bands={RECESSIONS}
            zero
            fill
          />
        </Section>
        <Section title={`${tr(chosen.name)}${chosen.unit && `, ${chosen.unit}`}`}>
          <History
            title={chosen.name}
            curves={[{ name: chosen.name, series: chosen.series }]}
            from={start(params.range, end, chosen.series.days[0] ?? end - 1)}
            to={end}
            digits={chosen.digits}
            unit={chosen.unit}
            bands={RECESSIONS}
            zero
          />
        </Section>
      </Line>
      <Line weight={2}>
        <Put
          block={table(
            "Signaux suivis, et ce qu'ils ont valu|Signals followed, and what they were worth",
            "Signal;Niveau|Level:n2;Seuil|Threshold;État|State;Depuis|Since;Récessions annoncées|Recessions announced;Délai moyen, mois|Average lead, months:n0;Délais extrêmes, mois|Lead range, months;Fausses alertes|False alarms:n0;Dix ans|Ten years:spark",
          )}
          data={{
            type: "table",
            rows: list.map((s, i): Cell[] => {
              const { all, hits, announced, possible } = stated[i]!;
              const now = last(s.series);
              const leads = hits.map((a) => a.lead!);
              return [
                tr(s.name),
                now?.value ?? null,
                tr(s.limit),
                now ? (s.on(now.value) ? tr("alerte|alert") : tr("calme|quiet")) : null,
                month(s.series.days[0]),
                possible ? `${number(announced, 0)} ${tr("sur|of")} ${number(possible, 0)}` : null,
                mean(leads),
                leads.length ? `${Math.min(...leads)} – ${Math.max(...leads)}` : null,
                all.filter((a) => a.result === "false").length,
                outline(s.series, 120),
              ];
            }),
          }}
          pick={{
            is: (r) => r[0] === tr(chosen.name),
            on: (r) => save({ signal: list.find((s) => tr(s.name) === r[0])?.id ?? "10-1" }),
          }}
        />
      </Line>
    </Frame>
  );
}

const RESULTS: Record<Alert["result"], Text> = {
  recession: "récession|recession",
  false: "fausse alerte|false alarm",
  late: "née pendant une récession|born during a recession",
  open: "trop tôt pour juger|too early to tell",
};
function Alerts({ desk }: { desk: CycleDesk }) {
  const { params, change: save, tr, month } = desk;
  const { sources, list } = useSignals();
  const chosen = list.find((s) => s.id === params.signal) ?? list[0]!;
  const all = useMemo(() => alerts(chosen.series, chosen.on).reverse(), [chosen]);
  const now = sources.yields.last ?? today();
  const model = useMemo(() => outlook(list[0]!.series, now), [list, now]);
  const end = Math.max(now, chosen.series.days.at(-1) ?? 0);
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <>
          <span className="toggles">
            {list.map((s) => (
              <button
                key={s.id}
                className="toggle"
                aria-pressed={s.id === chosen.id}
                onClick={() => save({ signal: s.id })}
              >
                {tr(s.name)}
              </button>
            ))}
          </span>
        </>
      }
      sources={NEEDED.map((k) => sources[k])}
      needed={[sources.yields]}
      estimated="probabilité de récession|recession probability"
      note="Une alerte compte si une récession commence dans les 24 mois, ou pendant qu'elle dure encore. Celles nées pendant une récession n'annoncent rien.|An alert counts if a recession starts within 24 months, or while it still lasts. Those born during a recession announce nothing."
    >
      <Line weight={2}>
        <Section title={`${tr(chosen.name)}${chosen.unit && `, ${chosen.unit}`}`}>
          <History
            title={chosen.name}
            curves={[{ name: chosen.name, series: chosen.series }]}
            from={chosen.series.days[0] ?? end - 1}
            to={end}
            digits={chosen.digits}
            unit={chosen.unit}
            bands={RECESSIONS}
            zero
          />
        </Section>
      </Line>
      <Line weight={2}>
        <Put
          width={3}
          block={table(
            `${tr(chosen.name)} : ${tr("alertes|alerts")}`,
            "Début|Start;Fin|End;Durée, mois|Length, months:n0;Valeur extrême|Extreme value:n2;Suite|What followed;Début de la récession|Recession start;Délai, mois|Lead, months:n0",
          )}
          data={{
            type: "table",
            rows: all.map((a): Cell[] => [
              month(monthEnd(a.first)),
              month(monthEnd(a.last)),
              a.last - a.first + 1,
              a.peak,
              tr(RESULTS[a.result]),
              a.lead === null ? null : month(monthEnd(a.first + a.lead)),
              a.lead,
            ]),
          }}
        />
        <Put
          width={2}
          block={table(
            "Ce que disait le modèle, un an avant|What the model said a year earlier",
            "Récession|Recession;Premier mois|First month:r0;Plus haut des 12 mois d'avant|Highest in the 12 months before:r0",
          )}
          data={{
            type: "table",
            rows: SPANS.filter(([a]) => model && monthEnd(a) > model.odds.days[0]!)
              .map(([a, b]): Cell[] => [
                `${month(monthEnd(a))} – ${month(monthEnd(b))}`,
                at(model!.odds, monthEnd(a)),
                Math.max(
                  ...Array.from({ length: AHEAD }, (_, k) => at(model!.odds, monthEnd(a - k)) ?? 0),
                ),
              ])
              .reverse(),
          }}
        />
      </Line>
    </Frame>
  );
}
function Cycle(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { tab: [0, 1], range: RANGES });
  return desk.params.tab === 1 ? <Alerts desk={desk} /> : <Signals desk={desk} />;
}
export const modules: PanelModule[] = [
  { code: "RECESSION", aliases: ["CYCLE"], Panel: Cycle, flush: true },
];
