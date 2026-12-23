import { useMemo } from "react";
import { areaName, isGroup, sortAreas } from "../macro/areas";
import { MOST } from "../macro/controls";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { last, today, yearOf } from "../macro/math";
import { useSource, type Projected } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { SERIES } from "../screens/charts";
import { facts, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section, type RowPick } from "../screens/Screen";
import { Dots } from "../street/Dots";
import {
  exerciseDay,
  exercises,
  firstForecast,
  growthIn,
  medians,
  projected,
  revisions,
} from "../street/outlook";

const NORMAL = {
  tab: 0,
  meeting: 0,
  line: "rate" as Projected["key"],
  exercise: "",
  item: "HIC",
  areas: ["US", "XM", "CN", "JP"] as string[],
};
const TABS = ["Fed", "BCE|ECB", "Monde|World"];
type OutlookDesk = Desk<typeof NORMAL>;

function Panel(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { tab: [0, 1, 2], line: Object.keys(LINES) });
  const View = [Fed, Frankfurt, World][desk.params.tab]!;
  return <View desk={desk} />;
}

/* ---------- Fed ---------- */

const LINES: Record<Projected["key"], Text> = {
  rate: "Taux directeur|Policy rate",
  inflation: "Inflation (PCE)",
  core: "Inflation sous-jacente|Core inflation",
  growth: "Croissance du PIB|GDP growth",
  jobless: "Chômage|Unemployment",
};
const KEYS = Object.keys(LINES) as Projected["key"][];

function Fed({ desk }: { desk: OutlookDesk }) {
  const { params, change, tr, date } = desk;
  const source = useSource({ kind: "rounds" });
  const rounds = useMemo(() => source.contents.rounds ?? [], [source]);
  const at = Math.max(
    0,
    params.meeting ? rounds.findIndex((r) => r.day === params.meeting) : rounds.length - 1,
  );
  const [round, before] = [rounds[at], rounds[at - 1]];
  const horizons = round?.horizons ?? [];
  const horizon = (h: string) => (h === "longer" ? tr("Long terme|Longer run") : h);
  const name = (key: Projected["key"]) => tr(LINES[key]);
  const line = (key: Projected["key"]) => round?.lines.find((l) => l.key === key);
  const old = (key: Projected["key"], h: string) =>
    before?.lines.find((l) => l.key === key)?.median[before.horizons.indexOf(h)] ?? null;
  const rows = KEYS.flatMap((key): Cell[][] => {
    const l = line(key);
    return [
      [name(key), tr("Médiane|Median"), ...horizons.map((_, i) => l?.median[i] ?? null)],
      ["", tr("Réunion d'avant|Previous meeting"), ...horizons.map((h) => old(key, h))],
      [
        "",
        tr("Sans les extrêmes|Without extremes"),
        ...horizons.map((_, i) => l?.central[i] ?? null),
      ],
      ["", tr("Tous les membres|All members"), ...horizons.map((_, i) => l?.range[i] ?? null)],
    ];
  });
  // Les années de la dernière réunion, et le long terme.
  const followed = (rounds.at(-1)?.horizons ?? []).filter(
    (_, i, all) => i < 3 || i === all.length - 1,
  );
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <Pick
          label={tr("Réunion|Meeting")}
          value={round?.day ?? 0}
          options={[...rounds].reverse().map((r) => [r.day, date(r.day)] as const)}
          onChange={(day) => change({ meeting: day === rounds.at(-1)?.day ? 0 : day })}
        />
      }
      sources={[source]}
      note="Quatre fois par an, chaque membre du comité de la Fed dit la croissance, l'inflation, le chômage et le taux qu'il attend en fin d'année. Ce sont des avis individuels, et non une promesse du comité.|Four times a year, each member of the Fed's committee gives the growth, inflation, unemployment and rate they expect at year end. These are individual views, not a committee promise."
    >
      <Line weight={4}>
        <Section
          width={3}
          title={`Taux jugé approprié par chaque membre, ${date(round?.day)}|Rate each member finds appropriate, ${date(round?.day)}`}
        >
          {round && <Dots round={round} before={before} />}
        </Section>
        <Section
          width={3}
          title={`${tr(LINES[params.line])} : médiane, réunion après réunion, %|${tr(LINES[params.line])}: median, meeting after meeting, %`}
        >
          <History
            title="Médianes de la Fed|Fed medians"
            curves={followed.map((h) => ({
              name: horizon(h),
              series: medians(rounds, params.line, h),
              step: true,
            }))}
            from={rounds[0]?.day ?? 0}
            to={Math.max(today(), rounds.at(-1)?.day ?? 1)}
            digits={1}
            unit="%"
          />
        </Section>
      </Line>
      <Line weight={3}>
        <Put
          block={table(
            "Projections, en % ; un clic trace la ligne|Projections, in %; click to plot a line",
            ["Variable", "Lecture|Reading", ...horizons.map((h) => `${horizon(h)}:b1`)].join(";"),
          )}
          data={{ type: "table", rows }}
          pick={{
            is: (r) => rows.indexOf(r) >> 2 === KEYS.indexOf(params.line),
            on: (r) => change({ line: KEYS[rows.indexOf(r) >> 2] ?? "rate" }),
          }}
        />
      </Line>
    </Frame>
  );
}

/* ---------- Banque centrale européenne ---------- */

const ITEMS: readonly (readonly [string, Text, string])[] = [
  ["HIC", "Inflation", "%"],
  ["HEF", "Inflation sans énergie ni alimentation|Inflation without energy and food", "%"],
  ["HEG", "Prix de l'énergie|Energy prices", "%"],
  ["HIF", "Prix alimentaires|Food prices", "%"],
  ["HSE", "Prix des services|Services prices", "%"],
  ["YER", "Croissance du PIB|GDP growth", "%"],
  ["PCR", "Consommation des ménages|Household consumption", "%"],
  ["GCR", "Dépenses publiques|Government spending", "%"],
  ["ITR", "Investissement|Investment", "%"],
  ["XTR", "Exportations|Exports", "%"],
  ["MTR", "Importations|Imports", "%"],
  ["URX", "Chômage, % des actifs|Unemployment, % of labour force", "%"],
  ["LNN", "Emploi|Employment", "%"],
  ["CEX", "Salaire par tête|Pay per employee", "%"],
  ["ULA", "Coût du travail par produit|Unit labour cost", "%"],
  ["STN", "Hypothèse : taux à trois mois|Assumption: three-month rate", "%"],
  ["LTN", "Hypothèse : taux à dix ans|Assumption: ten-year rate", "%"],
  ["GAS", "Hypothèse : gaz, €/MWh|Assumption: gas, €/MWh", "€"],
  ["ELEC", "Hypothèse : électricité, €/MWh|Assumption: power, €/MWh", "€"],
  ["ETS", "Hypothèse : carbone, €/t|Assumption: carbon, €/t", "€"],
  ["SED", "Solde public, % du PIB|Budget balance, % of GDP", "%"],
  ["MAL", "Dette publique, % du PIB|Public debt, % of GDP", "%"],
];
const TOPICS: readonly (readonly [string, Text, string])[] = [
  ["HICP", "Inflation", "HIC"],
  ["CORE", "Inflation sous-jacente|Core inflation", "HEF"],
  ["RGDP", "Croissance du PIB|GDP growth", "YER"],
  ["UNEM", "Chômage|Unemployment", "URX"],
];
const SEASONS: Record<string, Text> = {
  W: "mars|March",
  G: "juin|June",
  S: "septembre|September",
  A: "décembre|December",
};

function Frankfurt({ desk }: { desk: OutlookDesk }) {
  const { params, change, tr } = desk;
  const source = useSource({ kind: "projections" });
  const all = useMemo(() => exercises(source), [source]);
  const code = all.includes(params.exercise) ? params.exercise : (all.at(-1) ?? "");
  const before = all[all.indexOf(code) - 1] ?? "";
  const first = code ? yearOf(exerciseDay(code)) : yearOf(today());
  const years = [first, first + 1, first + 2, first + 3];
  const label = (c: string) => (c ? `${tr(SEASONS[c[0]!] ?? "")} 20${c.slice(1)}` : "–");
  const item = ITEMS.find(([k]) => k === params.item) ?? ITEMS[0]!;
  const row = ([key, name]: (typeof ITEMS)[number]): Cell[] => [
    tr(name),
    ...years.map((y) => projected(source, code, key, y)),
    ...years.slice(0, 2).map((y) => {
      const [now, old] = [projected(source, code, key, y), projected(source, before, key, y)];
      return now === null || old === null ? null : now - old;
    }),
  ];
  const survey = (topic: string, horizon: number | string) =>
    source.series.get(`S|${topic}|${horizon}`);
  const round = last(survey("HICP", "LT"))?.day;
  const far = [first, first + 1, "LT"] as const;
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <Pick
          label={tr("Exercice|Exercise")}
          value={code}
          options={[...all].reverse().map((c) => [c, label(c)] as const)}
          onChange={(c) => change({ exercise: c === all.at(-1) ? "" : c })}
        />
      }
      sources={[source]}
      note="Projections des services de la BCE pour la zone euro, revues chaque trimestre, et enquête menée auprès d'une soixantaine de prévisionnistes. Les hypothèses de marché sont celles que la BCE a retenues ce jour-là.|ECB staff projections for the euro area, revised every quarter, and a survey of about sixty forecasters. Market assumptions are those the ECB used that day."
    >
      <Line weight={3}>
        <Put
          width={4}
          block={table(
            `Projections de ${label(code)}, zone euro ; un clic trace la ligne|Projections of ${label(code)}, euro area; click to plot a line`,
            `Poste|Item:cut@20;${years.map((y) => `${y}:n1`).join(";")};Révision ${years[0]}|Revision ${years[0]}:c1;Révision ${years[1]}|Revision ${years[1]}:c1`,
          )}
          data={{ type: "table", rows: ITEMS.map(row) }}
          pick={{
            is: (r) => r[0] === tr(item[1]),
            on: (r) => change({ item: ITEMS.find(([, name]) => tr(name) === r[0])![0] }),
          }}
        />
        <div className="column" style={{ flexGrow: 4 }}>
          <Section
            title={`${tr(item[1])} : la projection, exercice après exercice|${tr(item[1])}: the projection, round after round`}
          >
            <History
              title="Révisions|Revisions"
              curves={years.slice(0, 3).map((y) => ({
                name: String(y),
                series: revisions(source, item[0], y),
                step: true,
              }))}
              from={exerciseDay(
                all[Math.max(0, all.length - 12)] ?? `W${String(first - 2).slice(2)}`,
              )}
              to={today()}
              digits={1}
              unit={item[2]}
            />
          </Section>
        </div>
      </Line>
      <Line weight={2}>
        <Put
          width={4}
          block={table(
            `Prévisionnistes interrogés par la BCE, ${desk.month(round)}|Forecasters surveyed by the ECB, ${desk.month(round)}`,
            `Attente, %|Expectation, %;${first}:n2;Écart à la BCE|Gap to ECB:c2;${first + 1}:n2;Écart à la BCE |Gap to ECB :c2;Long terme|Longer term:n2;Depuis dix ans|Over ten years:spark`,
          )}
          data={{
            type: "table",
            rows: TOPICS.map(([topic, name, key]): Cell[] => {
              const values = far.map((h) => last(survey(topic, h))?.value ?? null);
              const gap = (i: 0 | 1) => {
                const staff = projected(source, code, key, first + i);
                const v = values[i] ?? null;
                return staff === null || v === null ? null : v - staff;
              };
              const long = survey(topic, "LT")?.values ?? [];
              return [
                tr(name),
                ...[values[0]!, gap(0), values[1]!, gap(1), values[2]!],
                long.length > 1 ? long : null,
              ];
            }),
          }}
        />
        <Section
          title="Inflation attendue par les prévisionnistes, %|Inflation expected by forecasters, %"
          width={4}
        >
          <History
            title="Inflation attendue|Expected inflation"
            curves={far.map((h) => ({
              name: h === "LT" ? "Long terme|Longer term" : String(h),
              series: survey("HICP", h),
              step: true,
            }))}
            from={survey("HICP", "LT")?.days[0] ?? 0}
            to={today()}
            unit="%"
          />
        </Section>
      </Line>
    </Frame>
  );
}

/* ---------- Banque mondiale ---------- */

/** Le monde, puis les économies avancées et les régions. */
const GROUPS = "XW 5R XM Z4 8S Z7 ZJ ZQ ZG".split(" ");

function World({ desk }: { desk: OutlookDesk }) {
  const { params, change, language, date } = desk;
  const source = useSource({ kind: "prospects" });
  const first = firstForecast(source) ?? yearOf(today());
  const codes = useMemo(
    () =>
      sortAreas(
        [...source.series.keys()].filter((k) => k !== "updated"),
        language,
      ),
    [source, language],
  );
  const groups = GROUPS.filter((c) => codes.includes(c));
  const countries = codes.filter((c) => !isGroup(c));
  const years = [first - 2, first - 1, first, first + 1, first + 2];
  const areas = params.areas.filter((a) => codes.includes(a));
  const label = (y: number) => (y >= first ? `${y} p` : String(y));
  const falling = countries.filter((c) => (growthIn(source, c, first) ?? 0) < 0).length;
  const row = (c: string): Cell[] => {
    const values = years.map((y) => growthIn(source, c, y));
    const [now = null, next = null] = values.slice(2);
    return [areaName(c, language), ...values, now === null || next === null ? null : next - now];
  };
  const columns = (title: Text) =>
    `${title};${years.map((y) => `${label(y)}:c1`).join(";")};Accélération|Acceleration:c1`;
  const pick = (list: readonly string[]): RowPick => ({
    is: (r) => areas.some((a) => areaName(a, language) === r[0]),
    color: (r) => SERIES[areas.findIndex((a) => areaName(a, language) === r[0])],
    on: (r) => {
      const code = list.find((c) => areaName(c, language) === r[0])!;
      const next = areas.includes(code)
        ? areas.filter((a) => a !== code)
        : [...areas, code].slice(-MOST);
      if (next.length) change({ areas: next });
    },
  });
  const updated = date(source.series.get("updated")?.days[0]);
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      sources={[source]}
      note={`Perspectives économiques mondiales de la Banque mondiale, mises à jour le ${updated}. « p » : une année prévue. Un clic trace un pays ou une région, quatre au plus.|World Bank Global Economic Prospects, updated on ${updated}. “p”: a forecast year. Click to plot a country or a region, four at most.`}
    >
      <Line fixed>
        <Put
          block={facts(
            "Croissance mondiale|World growth",
            `${years.map((y) => `${label(y)}:r1`).join(";")};Pays en recul, ${label(first)}|Shrinking countries, ${label(first)}:n0;sur|out of:n0`,
          )}
          data={{
            type: "facts",
            values: [
              ...years.map((y) => growthIn(source, "XW", y)),
              ...[falling, countries.length],
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          width={3}
          block={plot(
            "Croissance du PIB, %|GDP growth, %",
            areas.map((a) => areaName(a, language)).join(";"),
            { style: "bars", digits: 1, unit: "%" },
          )}
          data={{
            type: "plot",
            x: [first - 3, ...years].map(label),
            values: areas.map((a) => [first - 3, ...years].map((y) => growthIn(source, a, y))),
          }}
        />
        <Put
          width={2}
          block={table("Régions, %|Regions, %", columns("Région|Region"))}
          data={{ type: "table", rows: groups.map(row) }}
          pick={pick(groups)}
        />
      </Line>
      <Line weight={3}>
        <Put
          block={table("Pays, croissance en %|Countries, growth in %", columns("Pays|Country"))}
          data={{ type: "table", rows: countries.map(row) }}
          pick={pick(countries)}
        />
      </Line>
    </Frame>
  );
}

export const module: PanelModule = {
  code: "CONSENSUS",
  aliases: ["ECFC", "DOTS", "SEP"],
  Panel,
  flush: true,
};
