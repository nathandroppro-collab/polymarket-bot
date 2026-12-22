import { useMemo } from "react";
import { Pick } from "../market/MarketPanel";
import type { PanelProps } from "../modules";
import { plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";
import { areaName, sortAreas } from "./areas";
import { AreaPicks, RangePick, start } from "./controls";
import { Frame, useDesk, type Desk } from "./Frame";
import { History } from "./History";
import { last } from "./math";
import { useSources, type Query, type Series, type Source } from "./source";

/** Une mesure, lue pays par pays. */
export interface Reading {
  id: string;
  name: Text;
  unit?: string;
  digits?: number;
  read: (sources: readonly Source[], code: string) => Series | undefined;
}
/** Écran « un tableau du monde, un pays en détail, quatre pays comparés ». */
export interface World {
  queries: readonly Query[];
  areas: (sources: readonly Source[]) => string[];
  title: Text;
  /** Colonnes qui suivent le nom de la zone. */
  columns: string;
  row: (sources: readonly Source[], code: string) => Cell[];
  /** Graphiques du pays choisi. */
  charts: readonly { title: Text; curves: readonly Reading[]; zero?: boolean }[];
  /** Mesures à comparer ; la première est aussi classée en barres. */
  readings: readonly Reading[];
  note: Text;
}
const TABS = ["Monde|World", "Comparer|Compare"];
const NORMAL = {
  tab: 0,
  range: 240,
  country: "US",
  measure: "",
  compared: ["US", "XM", "CN", "JP"] as string[],
};
const RANGES = [60, 120, 240, 0];
/** Nombre de zones montrées à chaque bout du classement. */
const ENDS = 12;
type WorldDesk = Desk<typeof NORMAL>;
interface Props {
  desk: WorldDesk;
  world: World;
  sources: readonly Source[];
  codes: string[];
}
const ends = (sources: readonly Source[]) =>
  Math.max(...sources.map((s) => s.last ?? -Infinity), 1);

function WorldTable({ desk, world, sources, codes }: Props) {
  const { params, change: save, tr, language } = desk;
  const names = useMemo(
    () => new Map(codes.map((c) => [areaName(c, language), c])),
    [codes, language],
  );
  const chosen = codes.includes(params.country) ? params.country : (codes[0] ?? "US");
  const [first] = world.readings;
  const rows = useMemo(
    () => codes.map((c): Cell[] => [areaName(c, language), ...world.row(sources, c)]),
    [codes, language, sources, world],
  );
  const ranked = useMemo(
    () =>
      codes
        // Un ensemble (« 4T ») n'a pas sa place dans un classement de pays.
        .filter((code) => /^[A-Z]{2}$/.test(code))
        .map((code) => ({ code, value: last(first!.read(sources, code))?.value ?? null }))
        .filter((r): r is { code: string; value: number } => r.value !== null)
        .sort((a, b) => b.value - a.value),
    [codes, first, sources],
  );
  const shown =
    ranked.length > 2 * ENDS ? [...ranked.slice(0, ENDS), ...ranked.slice(-ENDS)] : ranked;
  const end = ends(sources);
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
      }
      sources={sources}
      note={world.note}
    >
      <Line weight={3}>
        <Put
          width={7}
          block={table(world.title, `Zone|Area;${world.columns}`)}
          data={{ type: "table", rows }}
          pick={{
            is: (r) => names.get(String(r[0])) === chosen,
            on: (r) => save({ country: names.get(String(r[0])) ?? chosen }),
          }}
        />
        <div className="column" style={{ flexGrow: 4 }}>
          {world.charts.map((chart) => {
            const curves = chart.curves.map((c) => ({
              name: c.name,
              series: c.read(sources, chosen),
            }));
            const known = curves.map((c) => c.series?.days[0] ?? end - 1);
            const [one] = chart.curves;
            return (
              <Section
                key={chart.title}
                title={`${areaName(chosen, language)} : ${tr(chart.title)}`}
              >
                <History
                  title={chart.title}
                  curves={curves}
                  from={start(params.range, end, Math.min(...known))}
                  to={end}
                  digits={one?.digits ?? 1}
                  {...(one?.unit && { unit: one.unit })}
                  {...(chart.zero && { zero: true })}
                />
              </Section>
            );
          })}
        </div>
      </Line>
      <Line>
        <Put
          block={plot(
            `${tr(first!.name)}${ranked.length > 2 * ENDS ? tr(", les plus hauts et les plus bas|, highest and lowest") : ""}`,
            first!.name,
            { style: "bars", digits: first!.digits ?? 1, unit: first!.unit ?? "" },
          )}
          data={{
            type: "plot",
            x: shown.map((r) => r.code),
            values: [shown.map((r) => r.value)],
            ...(ranked.length > 2 * ENDS && { marks: [[ENDS - 0.5, ""]] as [number, Text][] }),
          }}
        />
      </Line>
    </Frame>
  );
}
function WorldCompare({ desk, world, sources, codes }: Props) {
  const { params, change: save, tr, language } = desk;
  const reading = world.readings.find((r) => r.id === params.measure) ?? world.readings[0]!;
  const chosen = params.compared.length ? params.compared : NORMAL.compared;
  const curves = chosen.map((c) => ({
    name: areaName(c, language),
    series: reading.read(sources, c),
  }));
  const end = ends(sources);
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <>
          <Pick
            label={tr("Mesure|Measure")}
            value={reading.id}
            options={world.readings.map((r) => [r.id, tr(r.name)] as const)}
            onChange={(measure) => save({ measure })}
          />
          <AreaPicks
            value={chosen}
            options={codes}
            language={language}
            onChange={(compared) => save({ compared })}
          />
          <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
        </>
      }
      sources={sources}
      note={world.note}
    >
      <Line weight={3}>
        <Section title={reading.unit ? `${tr(reading.name)}, ${reading.unit}` : reading.name}>
          <History
            title={reading.name}
            curves={curves}
            from={start(
              params.range,
              end,
              Math.min(end - 1, ...curves.map((c) => c.series?.days[0] ?? end - 1)),
            )}
            to={end}
            digits={reading.digits ?? 1}
            {...(reading.unit && { unit: reading.unit })}
          />
        </Section>
      </Line>
      <Line>
        <Put
          block={table(world.title, `Zone|Area;${world.columns}`)}
          data={{
            type: "table",
            rows: chosen.map((c): Cell[] => [areaName(c, language), ...world.row(sources, c)]),
          }}
        />
      </Line>
    </Frame>
  );
}

/** Fabrique le panneau ; `first` : pays montré au départ. */
export function worldPanel(world: World, first: Partial<typeof NORMAL> = {}) {
  const normal = { ...NORMAL, ...first };
  return function WorldPanel(props: PanelProps) {
    const desk = useDesk(props, normal, { tab: [0, 1], range: RANGES });
    const sources = useSources(world.queries);
    const { language } = desk;
    const codes = useMemo(() => sortAreas(world.areas(sources), language), [language, sources]);
    const Screen = desk.params.tab === 1 ? WorldCompare : WorldTable;
    return <Screen desk={desk} world={world} sources={sources} codes={codes} />;
  };
}
