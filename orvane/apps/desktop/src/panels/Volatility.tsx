import { useMemo } from "react";
import { Picks, RangePick, start } from "../macro/controls";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { last, noon, outline } from "../macro/math";
import { useSource, type Series } from "../macro/source";
import type { PanelModule, PanelProps } from "../modules";
import { facts, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";
import {
  afterwards,
  BOUNDS,
  path,
  rankOf,
  ratio,
  realised,
  spikes,
  STEPS,
} from "../street/volatility";

const NAMES: readonly (readonly [string, Text])[] = [
  ["VIX", "VIX, S&P 500 à 30 jours|VIX, S&P 500 over 30 days"],
  ["VIX9D", "VIX9D, à 9 jours|VIX9D, over 9 days"],
  ["VIX3M", "VIX3M, à 3 mois|VIX3M, over 3 months"],
  ["VIX6M", "VIX6M, à 6 mois|VIX6M, over 6 months"],
  ["VXN", "VXN, Nasdaq 100"],
  ["OVX", "OVX, pétrole|OVX, oil"],
  ["GVZ", "GVZ, or|GVZ, gold"],
  ["VVIX", "VVIX, volatilité du VIX|VVIX, volatility of the VIX"],
  ["SKEW", "SKEW, risque de krach|SKEW, tail risk"],
];
const NORMAL = { tab: 0, range: 24, level: -1, shown: ["VIX", "VXN", "OVX", "GVZ"] as string[] };
const RANGES = [6, 12, 24, 60, 120, 0] as const;
/** Tranche choisie ; -1 : celle d'aujourd'hui. */
const LEVELS = [-1, 0, ...BOUNDS.map((_, i) => i + 1)];
const TABS = ["Aujourd'hui|Today", "Histoire|History", "Et ensuite ?|And then?"];
type VixDesk = Desk<typeof NORMAL>;
/** Valeur d'il y a `n` séances. */
const ago = (s: Series | undefined, n: number) => s?.values.at(-1 - n) ?? null;
const less = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);
const YEAR = 252;

function Panel(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { tab: [0, 1, 2], range: RANGES, level: LEVELS });
  const source = useSource({ kind: "volatility" });
  const View = [Today, Past, Next][desk.params.tab]!;
  return <View desk={desk} source={source} />;
}
type ViewProps = { desk: VixDesk; source: ReturnType<typeof useSource> };

function Today({ desk, source }: ViewProps) {
  const { params, tr, change } = desk;
  const { series } = source;
  const [vix, near, far] = [series.get("VIX"), series.get("VIX3M"), series.get("VIX6M")];
  const actual = useMemo(() => realised(series.get("SPX")), [series]);
  const now = last(vix)?.value ?? null;
  const quarter = last(near)?.value ?? null;
  const curve = (n: number) => [
    ago(series.get("VIX9D"), n),
    ago(vix, n),
    ago(near, n),
    ago(far, n),
  ];
  const row = ([key, name]: (typeof NAMES)[number]): Cell[] => {
    const s = series.get(key);
    const end = ago(s, 0);
    return [
      tr(name),
      end,
      less(end, ago(s, 1)),
      less(end, ago(s, 5)),
      less(end, ago(s, 21)),
      rankOf(s, YEAR),
      rankOf(s),
      outline(s, 12),
    ];
  };
  const slope =
    now === null || quarter === null
      ? null
      : now < quarter
        ? "Montante, comme d'habitude|Upward, as usual"
        : "Inversée : tension immédiate|Inverted: immediate stress";
  const end = source.last ?? 0;
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <RangePick value={params.range} options={RANGES} onChange={(range) => change({ range })} />
      }
      sources={[source]}
      estimated="Volatilité réalisée et rangs, calculés sur les clôtures|Realised volatility and ranks, computed on closes"
      note="Chaque indice dit la variation annuelle, en %, que les options attendent sur sa durée. Au-dessus de la volatilité réalisée, les options sont chères.|Each index tells the yearly move, in %, that options expect over its term. Above realised volatility, options are expensive."
    >
      <Line fixed>
        <Put
          block={facts(
            "À la clôture|At the close",
            "VIX:n2;Séance|Session:c2;S&P 500 réalisée, 20 j|S&P 500 realised, 20d:n2;Prime des options|Option premium:c2;VIX / VIX3M:n2;Courbe|Curve:t;SKEW:n1",
          )}
          data={{
            type: "facts",
            values: [
              now,
              less(now, ago(vix, 1)),
              last(actual)?.value ?? null,
              less(now, last(actual)?.value ?? null),
              now !== null && quarter ? now / quarter : null,
              slope && tr(slope),
              ago(series.get("SKEW"), 0),
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          width={5}
          block={table(
            "Indices, en points|Indices, in points",
            "Indice|Index:cut@15;Clôture|Close:n2;Séance|Session:c2;5 séances|5 sessions:c2;Un mois|One month:c2;Rang, 1 an|Rank, 1y:part;Rang, tout|Rank, all:part;Un an|One year:spark",
          )}
          data={{ type: "table", rows: NAMES.map(row) }}
        />
        <Put
          width={3}
          block={plot(
            "Courbe du VIX|VIX curve",
            "Dernière séance|Last session;5 séances avant|5 sessions before;Un mois avant|A month before",
            { digits: 2 },
          )}
          data={{
            type: "plot",
            x: ["9 j|9d", "30 j|30d", "3 mois|3m", "6 mois|6m"],
            values: [curve(0), curve(5), curve(21)],
          }}
        />
      </Line>
      <Line weight={3}>
        <Section title="VIX et volatilité réalisée du S&P 500|VIX and realised S&P 500 volatility">
          <History
            title="VIX et volatilité réalisée|VIX and realised volatility"
            curves={[
              { name: "VIX", series: vix },
              { name: "Réalisée, 20 séances|Realised, 20 sessions", series: actual },
            ]}
            from={start(params.range, end, vix?.days[0] ?? end - 1)}
            to={end}
          />
        </Section>
      </Line>
    </Frame>
  );
}

function Past({ desk, source }: ViewProps) {
  const { params, change, tr } = desk;
  const { series } = source;
  const slope = useMemo(() => ratio(series.get("VIX"), series.get("VIX3M")), [series]);
  const end = source.last ?? 0;
  const first = Math.min(...params.shown.map((k) => series.get(k)?.days[0] ?? end - 1));
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <>
          <Picks
            value={params.shown}
            options={NAMES.map(([k, name]) => [k, tr(name)] as const)}
            onChange={(shown) => change({ shown })}
          />
          <RangePick
            value={params.range}
            options={RANGES}
            onChange={(range) => change({ range })}
          />
        </>
      }
      sources={[source]}
      note="Quand le VIX dépasse le VIX3M, le rapport passe au-dessus de 1 : la crainte porte sur les jours qui viennent.|When the VIX rises above the VIX3M, the ratio goes above 1: fear is about the coming days."
    >
      <Line weight={3}>
        <Section title="Indices, en points|Indices, in points">
          <History
            title="Indices de volatilité|Volatility indices"
            curves={params.shown.map((k) => ({
              name: NAMES.find(([n]) => n === k)?.[1] ?? k,
              series: series.get(k),
            }))}
            from={start(params.range, end, first)}
            to={end}
          />
        </Section>
      </Line>
      <Line weight={2}>
        <Section title="VIX / VIX3M">
          <History
            title="VIX / VIX3M"
            curves={[{ name: "VIX / VIX3M", series: slope }]}
            from={start(params.range, end, slope.days[0] ?? end - 1)}
            to={end}
          />
        </Section>
        <Section title="S&P 500, échelle logarithmique|S&P 500, log scale">
          <History
            title="S&P 500"
            curves={[{ name: "S&P 500", series: series.get("SPX") }]}
            from={start(params.range, end, series.get("SPX")?.days[0] ?? end - 1)}
            to={end}
            digits={0}
            log
          />
        </Section>
      </Line>
    </Frame>
  );
}

function Next({ desk, source }: ViewProps) {
  const { tr, number, params, change } = desk;
  const [vix, index] = [source.series.get("VIX"), source.series.get("SPX")];
  const buckets = useMemo(() => afterwards(vix, index), [vix, index]);
  const peaks = useMemo(() => spikes(vix, index), [vix, index]);
  const now = last(vix)?.value ?? 0;
  const end = source.last ?? 0;
  const name = (from: number | null, to: number | null) =>
    from === null
      ? `${tr("Moins de|Under")} ${to}`
      : to === null
        ? `${from} ${tr("et plus|and above")}`
        : `${number(from, 0)} – ${number(to, 0)}`;
  const current = buckets.findIndex((b) => b.to === null || now < b.to);
  const chosen = buckets[params.level] ?? buckets[current];
  const [after, usual] = useMemo(
    () => [
      path(vix, index, chosen ?? { from: null, to: null }),
      path(vix, index, { from: null, to: null }),
    ],
    [vix, index, chosen],
  );
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      sources={[source]}
      estimated="Moyennes calculées par Orvane|Averages computed by Orvane"
      note="Ce que le S&P 500 a fait après chaque séance depuis 1990, dividendes non compris. Les périodes se recouvrent, et le passé ne dit pas la suite : c'est un repère, pas un signal.|What the S&P 500 did after each session since 1990, excluding dividends. Periods overlap, and the past does not tell what comes next: a landmark, not a signal."
    >
      <Line weight={2}>
        <Put
          block={table(
            "Le S&P 500 ensuite, selon le niveau du VIX|The S&P 500 afterwards, by VIX level",
            "VIX;Séances|Sessions:part;1 mois|1 month:p1;En hausse|Up:part;3 mois|3 months:p1;En hausse |Up :part;1 an|1 year:p1;En hausse  |Up  :part;Pire année|Worst year:p1",
          )}
          data={{
            type: "table",
            rows: buckets.map((b): Cell[] => [
              name(b.from, b.to),
              b.share,
              ...[0, 1, 2].flatMap((i) => [b.means[i] ?? null, b.ups[i] ?? null]),
              b.worst,
            ]),
          }}
          pick={{
            is: (r) => chosen !== undefined && r[0] === name(chosen.from, chosen.to),
            on: (r) => change({ level: buckets.findIndex((b) => r[0] === name(b.from, b.to)) }),
          }}
          width={3}
        />
        <Put
          width={2}
          block={plot(
            "S&P 500 dans l'année qui suit, moyenne en %|S&P 500 over the following year, average in %",
            `${tr("VIX de|VIX of")} ${chosen ? name(chosen.from, chosen.to).toLowerCase() : "–"};Toutes les séances|All sessions`,
            { digits: 1, unit: "%" },
          )}
          data={{
            type: "plot",
            x: STEPS.map((n) => `${n} s`),
            values: [after, usual],
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          width={2}
          block={table(
            "Grandes frayeurs ; chute depuis le plus haut de trois mois|Great scares; fall from the three-month high",
            "Date:date;VIX:n1;S&P 500, chute|S&P 500, fall:p1;Un an après|One year later:p1",
          )}
          data={{
            type: "table",
            rows: peaks.map((p): Cell[] => [noon(p.day), p.value, p.fall, p.after]),
          }}
        />
        <Section title="VIX depuis 1990|VIX since 1990" width={3}>
          <History
            title="VIX depuis 1990|VIX since 1990"
            curves={[{ name: "VIX", series: vix }]}
            from={vix?.days[0] ?? end - 1}
            to={end}
            dots={peaks}
          />
        </Section>
      </Line>
    </Frame>
  );
}

export const module: PanelModule = {
  code: "VIX",
  aliases: ["VOLINDEX", "SKEW", "VVIX"],
  Panel,
  flush: true,
};
