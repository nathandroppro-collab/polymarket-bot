import { useMemo } from "react";
import { areaName, sortAreas } from "../macro/areas";
import { AreaPicks, RangePick, start } from "../macro/controls";
import { RECESSIONS } from "../macro/cycle";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { average, gap, gaps, pace, paces, recent } from "../macro/labor";
import { change, exact, last, outline, shift, today, yearOf } from "../macro/math";
import { useSource } from "../macro/source";
import type { PanelModule, PanelProps } from "../modules";
import { facts, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const NORMAL = {
  tab: 0,
  range: 60,
  country: "FR",
  compared: ["FR", "DE", "US", "ES"] as string[],
};
/** Le BLS ne remet que dix ans à la fois sans inscription. */
const RANGES = [12, 24, 60, 0];
const TABS = ["États-Unis|United States", "Chômage dans le monde|World unemployment"];
type JobsDesk = Desk<typeof NORMAL>;

/** Séries du BLS, corrigées des variations saisonnières. */
const [PAYROLLS, PRIVATE, JOBLESS, WIDE, ACTIVE, EMPLOYED, PAY, HOURS, OPENINGS, QUITS, PRICES] = [
  "CES0000000001",
  "CES0500000001",
  "LNS14000000",
  "LNS13327709",
  "LNS11300000",
  "LNS12300000",
  "CES0500000003",
  "CES0500000002",
  "JTS000000000000000JOL",
  "JTS000000000000000QUL",
  "CUSR0000SA0",
] as const;
const LINES: [key: string, name: Text, unit: Text, digits: number, relative?: true][] = [
  [PAYROLLS, "Emplois hors agriculture|Nonfarm payrolls", "milliers|thousands", 0],
  [PRIVATE, "dont secteur privé|of which private", "milliers|thousands", 0],
  [JOBLESS, "Chômage|Unemployment", "%", 1],
  [WIDE, "Chômage élargi (U-6)|Wider unemployment (U-6)", "%", 1],
  [ACTIVE, "Taux de participation|Participation rate", "%", 1],
  [EMPLOYED, "Taux d'emploi|Employment ratio", "%", 1],
  [PAY, "Salaire horaire|Hourly earnings", "$", 2, true],
  [HOURS, "Heures par semaine|Weekly hours", "h", 1],
  [OPENINGS, "Postes à pourvoir|Job openings", "milliers|thousands", 0],
  [QUITS, "Démissions|Quits", "milliers|thousands", 0],
];
function States({ desk }: { desk: JobsDesk }) {
  const { params, change: save, tr, month, number, signed } = desk;
  const labor = useSource({ kind: "labor" });
  const get = (key: string) => labor.series.get(key);
  const jobs = get(PAYROLLS);
  const end = last(jobs)?.day ?? today();
  const created = useMemo(() => gaps(labor.series.get(PAYROLLS)), [labor]);
  const smooth = useMemo(() => average(created, 3), [created]);
  const pay = useMemo(() => paces(labor.series.get(PAY)), [labor]);
  const prices = useMemo(() => paces(labor.series.get(PRICES)), [labor]);
  const count = params.range || created.days.length;
  const bars = recent(created, end, Math.min(count, created.days.length));
  const openings = last(get(OPENINGS));
  const from = start(params.range, end, jobs?.days[0] ?? end - 1);
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <RangePick
          value={RANGES.includes(params.range) ? params.range : 60}
          options={RANGES}
          onChange={(range) => save({ range })}
        />
      }
      sources={[labor]}
      note="Chiffres du BLS, corrigés des saisons et souvent révisés les mois suivants. Octobre 2025 n'a jamais paru pour le chômage et les prix : la courbe saute ce mois et aucune variation ne s'y appuie.|BLS figures, seasonally adjusted and often revised later. October 2025 was never published for unemployment and prices: the curve skips it and no change relies on it."
    >
      <Line fixed>
        <Put
          block={facts(
            `${tr("Rapport sur l'emploi,|Employment report,")} ${month(end)}`,
            "Emplois créés, milliers|Jobs added, thousands:c0;Moyenne de trois mois|Three-month average:c0;Chômage|Unemployment:r1;Sur un an, pts|Over a year, pts:c1;Chômage élargi (U-6)|Wider unemployment (U-6):r1;Salaire horaire, un an|Hourly earnings, one year:p1;Participation:r1;Postes à pourvoir, milliers|Job openings, thousands:n0",
          )}
          data={{
            type: "facts",
            values: [
              last(created)?.value ?? null,
              last(smooth)?.value ?? null,
              last(get(JOBLESS))?.value ?? null,
              gap(get(JOBLESS), 12),
              last(get(WIDE))?.value ?? null,
              pace(get(PAY), 12),
              last(get(ACTIVE))?.value ?? null,
              openings?.value ?? null,
            ],
          }}
        />
      </Line>
      <Line weight={2}>
        <Put
          width={3}
          block={plot(
            "Emplois créés chaque mois, milliers|Jobs added each month, thousands",
            "Emplois créés|Jobs added",
            { style: "bars", digits: 0 },
          )}
          data={{
            type: "plot",
            x: bars.map((b) => month(b.day)),
            values: [bars.map((b) => b.value)],
          }}
        />
        <Section width={2} title="Chômage, %|Unemployment, %">
          <History
            title="Chômage|Unemployment"
            curves={[
              { name: "Chômage|Unemployment", series: get(JOBLESS) },
              { name: "Chômage élargi (U-6)|Wider unemployment (U-6)", series: get(WIDE) },
            ]}
            from={from}
            to={end}
            digits={1}
            unit="%"
            bands={RECESSIONS}
          />
        </Section>
      </Line>
      <Line weight={2}>
        <Section title="Salaires et prix, sur un an, %|Earnings and prices, over a year, %">
          <History
            title="Salaires et prix|Earnings and prices"
            curves={[
              { name: "Salaire horaire|Hourly earnings", series: pay },
              { name: "Prix à la consommation|Consumer prices", series: prices },
            ]}
            from={start(params.range, end, pay.days[0] ?? end - 1)}
            to={end}
            digits={1}
            unit="%"
            bands={RECESSIONS}
          />
        </Section>
        <Section title="Postes à pourvoir et démissions, milliers|Job openings and quits, thousands">
          <History
            title="Postes à pourvoir et démissions|Job openings and quits"
            curves={[
              { name: "Postes à pourvoir|Job openings", series: get(OPENINGS) },
              { name: "Démissions|Quits", series: get(QUITS) },
            ]}
            from={from}
            to={end}
            digits={0}
            bands={RECESSIONS}
          />
        </Section>
      </Line>
      <Line weight={3}>
        <Put
          block={table(
            "Marché du travail américain|US labour market",
            "Indicateur|Indicator;Unité|Unit;Dernier|Latest:n1;Mois|Month;Mois d'avant|Month before:n1;Sur un mois|Over a month:n1;Sur trois mois|Over three months:n1;Sur un an|Over a year:n1;Plus bas depuis 2017|Low since 2017:n1;Plus haut|High:n1;Depuis 2017|Since 2017:spark",
          )}
          data={{
            type: "table",
            rows: LINES.map(([key, name, unit, digits, relative]): Cell[] => {
              const s = get(key);
              const now = last(s);
              // Un salaire se lit en %, un taux ou un nombre de postes en écart.
              const move = (months: number) =>
                relative
                  ? pace(s, months) === null
                    ? null
                    : `${signed(pace(s, months), 1)} %`
                  : gap(s, months) === null
                    ? null
                    : signed(gap(s, months), digits);
              const write = (v: number | null | undefined) =>
                v === null || v === undefined ? null : number(v, digits);
              return [
                tr(name),
                tr(unit),
                write(now?.value),
                month(now?.day),
                write(now && exact(s, shift(now.day, -1))),
                move(1),
                move(3),
                move(12),
                write(s && Math.min(...s.values)),
                write(s && Math.max(...s.values)),
                outline(s, 600),
              ];
            }),
          }}
        />
      </Line>
    </Frame>
  );
}

function World({ desk }: { desk: JobsDesk }) {
  const { params, change: save, language } = desk;
  const source = useSource({ kind: "world", indicator: "SL.UEM.TOTL.ZS" });
  const codes = useMemo(
    () =>
      sortAreas(
        // Un chiffre trop ancien ne se compare plus aux autres.
        [...source.series]
          .filter(([, s]) => (last(s)?.day ?? 0) > (source.last ?? 0) - 3 * 366)
          .map(([code]) => code)
          .filter((code) => /^[A-Z]{2}$/.test(code) && areaName(code, language) !== code),
        language,
      ),
    [language, source],
  );
  const names = new Map(codes.map((c) => [areaName(c, language), c]));
  const chosen = params.compared.length ? params.compared : NORMAL.compared;
  const end = source.last ?? today();
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <AreaPicks
          value={chosen}
          options={codes}
          language={language}
          onChange={(compared) => save({ compared })}
        />
      }
      sources={[source]}
      note="Part des actifs sans emploi, estimée chaque année par l'Organisation internationale du travail et publiée par la Banque mondiale.|Share of the labour force without work, estimated every year by the International Labour Organization and published by the World Bank."
    >
      <Line>
        <Put
          width={3}
          block={table(
            "Chômage par pays|Unemployment by country",
            "Pays|Country;Chômage|Unemployment:r1;Année|Year;Sur un an, pts|Over a year, pts:c1;Sur cinq ans, pts|Over five years, pts:c1;Plus bas depuis 1991|Low since 1991:r1;Plus haut|High:r1;Depuis 1991|Since 1991:spark",
          )}
          data={{
            type: "table",
            rows: codes.map((c): Cell[] => {
              const s = source.series.get(c)!;
              const now = last(s)!;
              return [
                areaName(c, language),
                now.value,
                String(yearOf(now.day)),
                change(s, 12),
                change(s, 60),
                Math.min(...s.values),
                Math.max(...s.values),
                outline(s, 600),
              ];
            }),
          }}
          pick={{
            is: (r) => chosen.includes(names.get(String(r[0])) ?? ""),
            on: (r) => {
              const code = names.get(String(r[0]));
              if (code && !chosen.includes(code)) save({ compared: [code, ...chosen.slice(0, 3)] });
            },
          }}
        />
        <Section width={2} title="Chômage, %|Unemployment, %">
          <History
            title="Chômage|Unemployment"
            curves={chosen.map((c) => ({
              name: areaName(c, language),
              series: source.series.get(c),
            }))}
            from={Math.min(end - 1, ...chosen.map((c) => source.series.get(c)?.days[0] ?? end - 1))}
            to={end}
            digits={1}
            unit="%"
          />
        </Section>
      </Line>
    </Frame>
  );
}
function Jobs(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { tab: [0, 1], range: RANGES });
  return desk.params.tab === 1 ? <World desk={desk} /> : <States desk={desk} />;
}
export const modules: PanelModule[] = [
  {
    ...{ code: "EMPLOI", aliases: ["JOBS", "NFP"], Panel: Jobs, flush: true },
    // Les chiffres mensuels ne couvrent que les États-Unis.
    country: (code) =>
      code === "US" ? { tab: 0 } : { tab: 1, compared: [...new Set([code, "US", "DE", "FR"])] },
  },
];
