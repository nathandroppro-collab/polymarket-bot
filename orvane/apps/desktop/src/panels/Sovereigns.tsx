import { useMemo } from "react";
import { areaName } from "../macro/areas";
import { AreaPicks, MOST, RangePick, start } from "../macro/controls";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { at, change as moved, last, outline, shift } from "../macro/math";
import { useSources, type Source } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { matrix, plot, table, type Cell } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";
import { DAILY, MONTHLY, spreadTo, termName, TERMS, yieldOf } from "../street/yields";

const NORMAL = {
  tab: 0,
  range: 24,
  shown: ["US|10Y", "DE|10Y", "JP|10Y", "GB|10Y"] as string[],
  areas: ["US", "DE", "JP", "GB"] as string[],
  country: "US",
  far: ["FR", "IT", "ES", "US"] as string[],
  base: "DE",
};
const RANGES = [3, 6, 12, 24, 60, 120] as const;
const TABS = ["Rendements|Yields", "Courbes|Curves", "Écarts à dix ans|Ten-year spreads"];
const QUERIES = [{ kind: "yields" }, { kind: "sovereigns" }] as const;
const COUNTRIES: readonly string[] = [...DAILY, ...MONTHLY];
const TERM_NAMES = TERMS.map(termName);
const NOTE =
  "États-Unis (Fed), Allemagne (Bundesbank), Japon (ministère des Finances), Royaume-Uni (Banque d'Angleterre) et Canada (Banque du Canada) publient chaque jour ; les autres pays de la zone euro n'ont ici que la moyenne du mois à dix ans, calculée par la BCE.|The United States (Fed), Germany (Bundesbank), Japan (Ministry of Finance), the United Kingdom (Bank of England) and Canada (Bank of Canada) publish daily; other euro area countries only have the monthly ten-year average, computed by the ECB.";
type YieldDesk = Desk<typeof NORMAL>;
type Pair = readonly [Source, Source];

function Panel(props: PanelProps) {
  const desk = useDesk(props, NORMAL, {
    tab: [0, 1, 2],
    range: RANGES,
    country: DAILY,
    base: DAILY,
  });
  const [fed, others] = useSources(QUERIES);
  const sources = useMemo((): Pair => [fed!, others!], [fed, others]);
  const View = [Levels, Curves, Spreads][desk.params.tab]!;
  return <View desk={desk} sources={sources} />;
}
type ViewProps = { desk: YieldDesk; sources: Pair };
const points = (v: number | null) => (v === null ? null : v * 100);

function Levels({ desk, sources }: ViewProps) {
  const { params, change, language, tr } = desk;
  const { shown } = params;
  const end = Math.max(...sources.map((s) => s.last ?? 0));
  const name = (key: string) => {
    const [code = "", term = ""] = key.split("|");
    return `${areaName(code, language)}, ${tr(termName(term))}`;
  };
  const toggle = (key: string) =>
    shown.includes(key) ? shown.filter((k) => k !== key) : [...shown, key].slice(-MOST);
  const row = (code: string): Cell[] => {
    const s = yieldOf(sources, code, "10Y");
    const [now, two] = [last(s), last(yieldOf(sources, code, "2Y"))];
    // Un taux mensuel n'a pas de variation d'une semaine.
    const week = now && (DAILY as readonly string[]).includes(code) ? at(s, now.day - 7) : null;
    const gap = code === "DE" ? null : (last(spreadTo(sources, code, "DE"))?.value ?? null);
    return [
      areaName(code, language),
      now?.value ?? null,
      points(week === null || !now ? null : now.value - week),
      points(moved(s, 1)),
      points(moved(s, 12)),
      gap,
      now && two ? points(now.value - two.value) : null,
      now ? now.day * 86_400_000 : null,
      outline(s, 24),
    ];
  };
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <RangePick value={params.range} options={RANGES} onChange={(range) => change({ range })} />
      }
      sources={sources}
      needed={sources}
      note={NOTE}
    >
      <Line weight={2}>
        <Put
          width={3}
          block={matrix(
            "Rendement, % ; un clic trace l'échéance|Yield, %; click to plot a maturity",
            DAILY.map((c) => areaName(c, language)).join(";"),
            TERM_NAMES.join(";"),
            { scale: "plain" },
          )}
          data={{
            type: "matrix",
            values: DAILY.map((code) =>
              TERMS.map((t) => last(yieldOf(sources, code, t))?.value ?? null),
            ),
          }}
          cell={{
            is: (i, k) => shown.includes(`${DAILY[i]}|${TERMS[k]}`),
            on: (i, k) => {
              const next = toggle(`${DAILY[i]}|${TERMS[k]}`);
              if (next.length) change({ shown: next });
            },
          }}
        />
        <Section title="Échéances choisies, %|Chosen maturities, %" width={4}>
          <History
            title="Rendements|Yields"
            curves={shown.map((key) => {
              const [code = "", term = ""] = key.split("|");
              return { name: name(key), series: yieldOf(sources, code, term) };
            })}
            from={start(params.range, end, 0)}
            to={end}
            unit="%"
          />
        </Section>
      </Line>
      <Line weight={3}>
        <Put
          block={table(
            "Dix ans, variations en points de base|Ten years, changes in basis points",
            "Pays|Country;Rendement|Yield:r2;Semaine|Week:c0;Un mois|One month:c0;Un an|One year:c0;Écart à l'Allemagne|Spread to Germany:c0;Pente 2-10 ans|2-10y slope:c0;Date:date;Deux ans|Two years:spark",
          )}
          data={{ type: "table", rows: COUNTRIES.map(row) }}
        />
      </Line>
    </Frame>
  );
}

function Curves({ desk, sources }: ViewProps) {
  const { params, change, language, tr } = desk;
  const { areas, country } = params;
  const end = Math.max(...sources.map((s) => s.last ?? 0));
  const curve = (code: string, day: number) =>
    TERMS.map((t) => {
      const s = yieldOf(sources, code, t);
      return s ? at(s, day) : null;
    });
  const past = [0, 1, 12] as const;
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <AreaPicks
          value={areas.filter((a) => (DAILY as readonly string[]).includes(a))}
          options={DAILY}
          language={language}
          onChange={(next) => change({ areas: next })}
        />
      }
      sources={sources}
      needed={sources}
      note={NOTE}
    >
      <Line weight={1}>
        <Put
          block={plot(
            "Courbes du jour, %|Today's curves, %",
            areas.map((a) => areaName(a, language)).join(";"),
            { digits: 2, unit: "%", bridge: true },
          )}
          data={{ type: "plot", x: TERM_NAMES, values: areas.map((a) => curve(a, end)) }}
        />
        <div className="column">
          <div className="tools">
            <Pick
              label={tr("Pays|Country")}
              value={country as (typeof DAILY)[number]}
              options={DAILY.map((c) => [c, areaName(c, language)] as const)}
              onChange={(c) => change({ country: c })}
            />
          </div>
          <Put
            block={plot(
              `${areaName(country, "fr")}, la courbe dans le temps, %|${areaName(country, "en")}, the curve over time, %`,
              "Aujourd'hui|Today;Un mois avant|A month before;Un an avant|A year before",
              { digits: 2, unit: "%", bridge: true },
            )}
            data={{
              type: "plot",
              x: TERM_NAMES,
              values: past.map((m) => curve(country, m ? shift(end, -m) : end)),
            }}
          />
        </div>
      </Line>
      <Line weight={1}>
        <Put
          block={matrix(
            "Variation sur un mois, en points de base|Change over a month, in basis points",
            DAILY.map((c) => areaName(c, language)).join(";"),
            TERM_NAMES.join(";"),
            { digits: 0 },
          )}
          data={{
            type: "matrix",
            values: DAILY.map((code) =>
              TERMS.map((t) => points(moved(yieldOf(sources, code, t), 1))),
            ),
          }}
        />
        <Put
          block={matrix(
            "Variation sur un an, en points de base|Change over a year, in basis points",
            DAILY.map((c) => areaName(c, language)).join(";"),
            TERM_NAMES.join(";"),
            { digits: 0 },
          )}
          data={{
            type: "matrix",
            values: DAILY.map((code) =>
              TERMS.map((t) => points(moved(yieldOf(sources, code, t), 12))),
            ),
          }}
        />
      </Line>
    </Frame>
  );
}

function Spreads({ desk, sources }: ViewProps) {
  const { params, change, language, tr } = desk;
  const { base } = params;
  const others = COUNTRIES.filter((c) => c !== base);
  const far = params.far.filter((c) => c !== base);
  const spreads = useMemo(
    () => new Map(COUNTRIES.map((c) => [c, spreadTo(sources, c, base)])),
    [sources, base],
  );
  const end = Math.max(...sources.map((s) => s.last ?? 0));
  const row = (code: string): Cell[] => {
    const s = spreads.get(code);
    const now = last(s);
    return [
      areaName(code, language),
      now?.value ?? null,
      moved(s, 1),
      moved(s, 12),
      s?.values.length ? Math.min(...s.values) : null,
      s?.values.length ? Math.max(...s.values) : null,
      outline(s, 60),
    ];
  };
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <>
          <AreaPicks
            value={far}
            options={others}
            language={language}
            onChange={(next) => change({ far: next })}
          />
          <Pick
            label={tr("Écart avec|Spread to")}
            value={base as (typeof DAILY)[number]}
            options={DAILY.map(
              (c) => [c, `${tr("contre|versus")} ${areaName(c, language)}`] as const,
            )}
            onChange={(b) => change({ base: b })}
          />
          <RangePick
            value={params.range}
            options={RANGES}
            onChange={(range) => change({ range })}
          />
        </>
      }
      sources={sources}
      needed={sources}
      note={NOTE}
      estimated="Écarts calculés par Orvane ; un pays mensuel se compare à la moyenne du même mois|Spreads computed by Orvane; a monthly country is compared with the average of the same month"
    >
      <Line weight={3}>
        <Section title="Écart de rendement à dix ans, points de base|Ten-year yield spread, basis points">
          <History
            title="Écarts à dix ans|Ten-year spreads"
            curves={far.map((c) => ({ name: areaName(c, language), series: spreads.get(c) }))}
            from={start(params.range, end, 0)}
            to={end}
            digits={0}
          />
        </Section>
      </Line>
      <Line weight={3}>
        <Put
          block={table(
            "Tous les pays, points de base|All countries, basis points",
            "Pays|Country;Écart|Spread:c0;Un mois|One month:c0;Un an|One year:c0;Plus bas, dix ans|Ten-year low:n0;Plus haut, dix ans|Ten-year high:n0;Cinq ans|Five years:spark",
          )}
          data={{ type: "table", rows: others.map(row) }}
        />
      </Line>
    </Frame>
  );
}

export const module: PanelModule = {
  code: "SOUVERAINS",
  aliases: ["WB", "BONDS"],
  Panel,
  flush: true,
};
