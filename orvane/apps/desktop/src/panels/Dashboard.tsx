import { useMemo } from "react";
import { COUNTRIES } from "../globe/countries";
import { areaName, bankName, policyArea, sortAreas } from "../macro/areas";
import {
  before,
  CATALOG,
  counterpart,
  FAMILIES,
  moved,
  offered,
  origin,
  parseCurve,
  type CurveChoice,
  type Family,
  type Indicator,
} from "../macro/catalog";
import { MOST, RangePick, start } from "../macro/controls";
import { RECESSIONS } from "../macro/cycle";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { at, last, outline, position, since, today, yearOf } from "../macro/math";
import { useSources, type Query, type Series } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { SERIES } from "../screens/charts";
import { table, type Cell } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const NORMAL = {
  tab: 0,
  country: "US",
  family: "all",
  chosen: "policy",
  range: 120,
  curves: ["US|policy", "US|inflation-us", "US|y10", "XM|policy"] as string[],
  based: false,
};
const RANGES = [12, 24, 60, 120, 240, 0];
const TABS = ["Tableau|Dashboard", "Explorateur|Explorer"];
type MacroDesk = Desk<typeof NORMAL>;
const AREAS = ["XM", ...COUNTRIES.map((c) => c.code)];

const keyOf = (q: Query) => JSON.stringify(q);
/** Chaque source n'est demandée qu'une fois, quel que soit le nombre d'indicateurs. */
function useIndicators(list: readonly Indicator[]) {
  const queries = useMemo(
    () => [...new Map(list.flatMap((i) => i.queries.map((q) => [keyOf(q), q] as const))).values()],
    [list],
  );
  const sources = useSources(queries);
  return useMemo(() => {
    const by = new Map(sources.map((s) => [keyOf(s.query), s]));
    const of = (i: Indicator) => i.queries.map((q) => by.get(keyOf(q))!);
    return { sources, of, read: (i: Indicator, code: string) => i.read(of(i), code) };
  }, [sources]);
}
const useAreas = (language: "fr" | "en") =>
  useMemo(
    () => sortAreas(AREAS, language).map((c) => [c, areaName(c, language)] as const),
    [language],
  );
/** « 4,13 % », « 27 292 Md$ », « 58 k ». */
const unitOf = (i: Indicator, language: "fr" | "en") =>
  i.unit === "Md$" && language === "en"
    ? "$bn"
    : i.unit === "k"
      ? language === "fr"
        ? "milliers"
        : "thousand"
      : i.unit;

function Board({ desk }: { desk: MacroDesk }) {
  const { params, change: save, tr, number, signed, date, month, language } = desk;
  const { country } = params;
  const areas = useAreas(language);
  const list = useMemo(
    () => offered(country).filter((i) => params.family === "all" || i.family === params.family),
    [country, params.family],
  );
  const { sources, read } = useIndicators(list);
  const rows = useMemo(
    () =>
      list
        .map((i) => ({ i, s: read(i, country) }))
        .filter((r): r is { i: Indicator; s: Series } => (r.s?.days.length ?? 0) > 0),
    [country, list, read],
  );
  const wanted = counterpart(params.chosen, country);
  const chosen = rows.find((r) => r.i === wanted) ?? rows[0];
  const when = (i: Indicator, day: number) => (i.yearly ? String(yearOf(day)) : date(day));
  const write = (i: Indicator, v: number | null) =>
    v === null ? null : `${number(v, i.digits)}${i.unit ? ` ${unitOf(i, language)}` : ""}`;
  const shift = (i: Indicator, v: number | null) =>
    v === null
      ? null
      : `${signed(v, i.level ? 1 : i.digits)}${i.level ? " %" : i.unit === "%" ? " pt" : ""}`;
  const curve = chosen && `${country}|${chosen.i.id}`;
  const kept = params.curves.flatMap((c) => parseCurve(c)?.text ?? []);
  const end = last(chosen?.s)?.day ?? today();
  const stats = chosen && summary(chosen.s, start(params.range, end, chosen.s.days[0]!), end);
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <>
          <Pick
            label={tr("Pays|Country")}
            value={country}
            options={areas}
            onChange={(c) => save({ country: c })}
          />
          <span className="segments">
            {(["all", ...Object.keys(FAMILIES)] as ("all" | Family)[]).map((f) => (
              <button
                key={f}
                aria-pressed={params.family === f}
                onClick={() => save({ family: f })}
              >
                {tr(f === "all" ? "Tout|All" : FAMILIES[f])}
              </button>
            ))}
          </span>
        </>
      }
      sources={sources}
      needed={sources.some((s) => s.receivedMs) ? [] : sources.slice(0, 1)}
      note="Un indicateur absent n'est pas publié pour ce pays. Variation en % pour un niveau, en points pour un taux ; place : 0 au plus bas de dix ans, 100 au plus haut.|A missing indicator is not published for this country. Changes are in % for levels, in points for rates; place: 0 at the ten-year low, 100 at the high."
    >
      <Line>
        <Put
          width={7}
          block={table(
            `${areaName(country, language)} : ${number(rows.length, 0)} ${tr("indicateurs|indicators")}`,
            "Indicateur|Indicator;Dernier|Latest:n0;Date;Précédent|Previous:n0;Sur un an|Over a year:n0;Place, 10 ans|Place, 10 y:part;Dix ans|Ten years:spark",
          )}
          data={{
            type: "table",
            rows: rows.map(({ i, s }): Cell[] => {
              const now = last(s)!;
              return [
                tr(i.name),
                write(i, now.value),
                when(i, now.day),
                write(i, before(i, s)),
                shift(i, moved(i, s, 12)),
                position(s, 120),
                outline(s, 120),
              ];
            }),
          }}
          pick={{
            is: (r) => r[0] === (chosen && tr(chosen.i.name)),
            on: (r) =>
              save({ chosen: rows.find((x) => tr(x.i.name) === r[0])?.i.id ?? params.chosen }),
          }}
        />
        <div className="column" style={{ flexGrow: 5 }}>
          {chosen && (
            <>
              <Section
                width={3}
                title={`${tr(chosen.i.name)}${chosen.i.unit ? `, ${unitOf(chosen.i, language)}` : ""}`}
              >
                <div className="tools">
                  <RangePick
                    value={params.range}
                    options={RANGES}
                    onChange={(range) => save({ range })}
                  />
                  <button
                    disabled={!curve || kept.includes(curve)}
                    onClick={() =>
                      save({ tab: 1, curves: [curve!, ...kept].slice(0, MOST), based: false })
                    }
                  >
                    {tr("Comparer dans l'explorateur|Compare in the explorer")}
                  </button>
                </div>
                <History
                  title={chosen.i.name}
                  curves={[
                    {
                      name:
                        chosen.i.id === "policy"
                          ? bankName(policyArea(country), language)
                          : chosen.i.name,
                      series: chosen.s,
                      ...(chosen.i.step && { step: true }),
                    },
                  ]}
                  from={start(params.range, end, chosen.s.days[0]!)}
                  to={end}
                  digits={chosen.i.digits}
                  unit={unitOf(chosen.i, language)}
                  {...(country === "US" && { bands: RECESSIONS })}
                />
              </Section>
              <Section fixed title="Sur cette période|Over this period">
                <dl className="figures">
                  {(
                    [
                      ["Plus bas|Low", write(chosen.i, stats!.low)],
                      ["Plus haut|High", write(chosen.i, stats!.high)],
                      ["Moyenne|Average", write(chosen.i, stats!.mean)],
                      ["Variation|Change", shift(chosen.i, stats!.move(chosen.i))],
                      [
                        "Depuis|Since",
                        chosen.i.yearly ? String(yearOf(stats!.first)) : month(stats!.first),
                      ],
                      ["Source", origin(chosen.i, language)],
                    ] as const
                  ).map(([name, value]) => (
                    <div key={name}>
                      <dt>{tr(name)}</dt>
                      <dd>{value ?? "–"}</dd>
                    </div>
                  ))}
                </dl>
              </Section>
            </>
          )}
        </div>
      </Line>
    </Frame>
  );
}

/** Extrêmes et moyenne des chiffres publiés entre deux jours. */
function summary(s: Series, from: number, to: number) {
  const { days, values } = since(s, from);
  const count = days.filter((d) => d <= to).length;
  const kept = count ? values.slice(0, count) : [at(s, to) ?? NaN];
  const [first, end] = [at(s, from) ?? kept[0]!, kept.at(-1)!];
  return {
    first: Math.max(from, s.days[0]!),
    low: Math.min(...kept, first),
    high: Math.max(...kept, first),
    mean: kept.reduce((n, v) => n + v, 0) / kept.length,
    move: (i: Indicator) => (i.level ? (first ? (end / first - 1) * 100 : null) : end - first),
  };
}

function Explorer({ desk }: { desk: MacroDesk }) {
  const { params, change: save, tr, number, signed, date, language } = desk;
  const areas = useAreas(language);
  const curves = useMemo(
    () =>
      params.curves
        .map(parseCurve)
        .filter((c): c is CurveChoice => c !== null)
        .map((c, i) => ({ ...c, i })),
    [params.curves],
  );
  const list = useMemo(() => curves.map((c) => c.indicator), [curves]);
  const { sources, read } = useIndicators(list);
  const lines = useMemo(
    () => curves.map((c) => ({ ...c, series: read(c.indicator, c.code) })),
    [curves, read],
  );
  const set = (k: number, text: string | null) =>
    save({
      curves:
        text === null
          ? curves.filter((_, n) => n !== k).map((c) => c.text)
          : curves.map((c, n) => (n === k ? text : c.text)),
    });
  const next = AREAS.find((c) => !curves.some((x) => x.code === c)) ?? "US";
  const end = Math.max(0, ...lines.map((l) => last(l.series)?.day ?? 0)) || today();
  const first = Math.min(end - 1, ...lines.map((l) => l.series?.days[0] ?? end));
  const from = start(params.range, end, first);
  const name = (l: (typeof lines)[number]) =>
    `${areaName(l.code, language)}, ${tr(l.indicator.name)}`;
  // Une seule unité par graphique : deux échelles sur le même axe se lisent mal.
  const units = useMemo(() => {
    const groups = new Map<string, typeof lines>();
    for (const l of lines) {
      const unit = params.based && l.indicator.level ? "100" : l.indicator.unit;
      groups.set(unit, [...(groups.get(unit) ?? []), l]);
    }
    return [...groups];
  }, [lines, params.based]);
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <>
          <span className="segments">
            {[false, true].map((b) => (
              <button
                key={String(b)}
                aria-pressed={params.based === b}
                onClick={() => save({ based: b })}
              >
                {tr(b ? "Base 100" : "Valeurs|Values")}
              </button>
            ))}
          </span>
          <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
        </>
      }
      sources={sources}
      note="Un graphique par unité, le même jour visé partout. Base 100 : les niveaux partent de 100 au début de la période ; les taux gardent leur valeur.|One chart per unit, the same day aimed at everywhere. Base 100: levels start at 100 at the beginning of the range; rates keep their value."
    >
      <Line>
        <div className="column" style={{ flexGrow: 2 }}>
          <Section fixed title="Courbes|Curves">
            <ul className="curves">
              {lines.map((l, k) => {
                const choices = offered(l.code);
                return (
                  <li key={k} style={{ borderColor: SERIES[k] }}>
                    <Pick
                      label={`${tr("Pays, courbe|Country, curve")} ${k + 1}`}
                      value={l.code}
                      options={areas}
                      // Un indicateur propre à un pays ne suit pas : le premier de la liste.
                      onChange={(code) =>
                        set(
                          k,
                          `${code}|${(counterpart(l.indicator.id, code) ?? offered(code)[0]!).id}`,
                        )
                      }
                    />
                    <Pick
                      label={`${tr("Indicateur, courbe|Indicator, curve")} ${k + 1}`}
                      value={l.indicator.id}
                      options={choices.map((i) => [i.id, tr(i.name)] as const)}
                      onChange={(id) => set(k, `${l.code}|${id}`)}
                    />
                    <button
                      aria-label={`${tr("Retirer la courbe|Remove curve")} ${k + 1}`}
                      disabled={lines.length < 2}
                      onClick={() => set(k, null)}
                    >
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
            <button
              disabled={lines.length >= MOST}
              onClick={() =>
                save({
                  curves: [
                    ...curves.map((c) => c.text),
                    `${next}|${counterpart(curves.at(-1)?.indicator.id ?? "", next)?.id ?? "policy"}`,
                  ],
                })
              }
            >
              {tr("Ajouter une courbe|Add a curve")}
            </button>
          </Section>
          <Put
            block={table(
              "Sur cette période|Over this period",
              "Courbe|Curve:cut@0;Dernier|Latest:n0;Bas|Low:n0;Haut|High:n0;Variation|Change:n0",
            )}
            data={{
              type: "table",
              rows: lines.map((l): Cell[] => {
                const { indicator: i, series: s } = l;
                if (!s?.days.length) return [name(l), null, null, null, null];
                const stats = summary(s, start(params.range, end, s.days[0]!), end);
                const move = stats.move(i);
                return [
                  name(l),
                  number(last(s)!.value, i.digits),
                  number(stats.low, i.digits),
                  number(stats.high, i.digits),
                  move === null
                    ? null
                    : `${signed(move, i.level ? 1 : i.digits)}${i.level ? " %" : ""}`,
                ];
              }),
            }}
          />
          <Section fixed title="Origine|Origin">
            <div className="prose">
              {lines.map((l, k) => (
                <p key={k}>
                  {name(l)} :{" "}
                  {l.series?.days.length
                    ? `${origin(l.indicator, language)}, ${tr("jusqu'au|up to")} ${date(last(l.series)!.day)}`
                    : tr("non publié pour ce pays|not published for this country")}
                </p>
              ))}
            </div>
          </Section>
        </div>
        <div className="column" style={{ flexGrow: 5 }}>
          {units.map(([unit, group]) => (
            <Section
              key={unit}
              title={
                unit === "100"
                  ? "Base 100 au début de la période|100 at the start of the range"
                  : unit
                    ? unitOf(group[0]!.indicator, language)
                    : "Indice|Index"
              }
            >
              <History
                title={group.map(name).join(", ")}
                curves={group.map((l) => ({
                  name: name(l),
                  series: l.series,
                  ...(l.indicator.step && { step: true }),
                  color: l.i,
                }))}
                from={from}
                to={end}
                digits={Math.max(...group.map((l) => l.indicator.digits))}
                unit={unit === "100" ? "" : unitOf(group[0]!.indicator, language)}
                rebased={unit === "100"}
              />
            </Section>
          ))}
        </div>
      </Line>
    </Frame>
  );
}

function Dashboard(props: PanelProps) {
  const desk = useDesk(props, NORMAL, {
    tab: [0, 1],
    country: AREAS,
    family: ["all", ...Object.keys(FAMILIES)],
    chosen: CATALOG.map((i) => i.id),
    range: RANGES,
  });
  return desk.params.tab === 1 ? <Explorer desk={desk} /> : <Board desk={desk} />;
}
export const modules: PanelModule[] = [
  {
    ...{ code: "MACRO", aliases: ["ECONOMIE"], Panel: Dashboard, flush: true },
    country: (country) => ({ tab: 0, country }),
  },
];
