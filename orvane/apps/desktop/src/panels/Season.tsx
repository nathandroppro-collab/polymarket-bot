import { useMemo } from "react";
import { cross, inDollars } from "../macro/currencies";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { shift, today } from "../macro/math";
import {
  dailyReturns,
  following,
  fullYears,
  meanPath,
  monthDay,
  months,
  path,
  summary,
  weekday,
  YEAR_DAYS,
} from "../macro/season";
import { useSource, type Query, type Series, type Source } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { facts, matrix, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put } from "../screens/Screen";

/** Paires de Binance cotées depuis au moins cinq ans, puis cours de la Fed. */
const COINS =
  "BTC ETH BNB SOL XRP ADA DOGE TRX LINK LTC BCH XLM ZEC HBAR AVAX DOT UNI AAVE NEAR PAXG".split(
    " ",
  );
const PAIRS =
  "EURUSD USDJPY GBPUSD USDCHF AUDUSD USDCAD NZDUSD EURGBP EURJPY EURCHF GBPJPY USDCNY USDMXN USDINR USDBRL USDSEK USDNOK".split(
    " ",
  );
const MARKETS: readonly (readonly [string, Text])[] = [
  ...COINS.map((c) => [`${c}USDT`, `${c} / USDT`] as const),
  ...PAIRS.map((p) => [p, `${p.slice(0, 3)} / ${p.slice(3)}`] as const),
  ["broad", "Dollar, indice large|Dollar, broad index"],
];
const isCoin = (market: string) => market.endsWith("USDT");
const queryOf = (market: string): Query =>
  isCoin(market) ? { kind: "closes", symbol: market } : { kind: "currencies" };
const read = (source: Source, market: string): Series | undefined =>
  isCoin(market)
    ? source.series.get("close")
    : market === "broad"
      ? source.series.get("broad")
      : cross(inDollars(source.series), market.slice(0, 3), market.slice(3));

const NORMAL = { tab: 0, market: "BTCUSDT", years: 0, measure: "mean" };
const YEARS = [0, 5, 3];
const TABS = ["Mois|Months", "Jours|Days", "Parcours de l'année|Path of the year"];
type SeasonDesk = Desk<typeof NORMAL>;
const MONTHS: Text[] = (
  "janv.|Jan févr.|Feb mars|Mar avr.|Apr mai|May juin|Jun juil.|Jul août|Aug " +
  "sept.|Sep oct.|Oct nov.|Nov déc.|Dec"
).split(" ");
const DAYS: Text[] =
  "lundi|Monday mardi|Tuesday mercredi|Wednesday jeudi|Thursday vendredi|Friday samedi|Saturday dimanche|Sunday".split(
    " ",
  );
const NOTE =
  "Calculé par Orvane sur les clôtures. Peu d'années : une moyenne passée décrit, elle ne prédit pas. Le mois en cours se voit dans la grille, mais ne compte pas dans les moyennes.|Computed by Orvane from closes. Few years: a past average describes, it does not predict. The current month shows in the grid but does not count in the averages.";

interface Props {
  desk: SeasonDesk;
  source: Source;
  series: Series;
  /** Première année retenue. */
  first: number;
}
const yearOfDay = (day: number) => new Date(day * 86_400_000).getUTCFullYear();

function ByMonth({ desk, series, first }: Props) {
  const { params, tr, number } = desk;
  const all = useMemo(() => months(series).filter((m) => m.year >= first), [first, series]);
  const by = useMemo(
    () =>
      MONTHS.map((_, k) =>
        summary(all.filter((m) => m.month === k && !m.open).map((m) => m.value)),
      ),
    [all],
  );
  const years = [...new Set(all.map((m) => m.year))].sort((a, b) => b - a);
  const now = all.at(-1);
  const pick = params.measure === "median" ? "median" : "mean";
  const ranked = by
    .map((s, k) => ({ k, value: s?.[pick] ?? null }))
    .filter((r): r is { k: number; value: number } => r.value !== null)
    .sort((a, b) => b.value - a.value);
  const ahead = following(series, today(), 30).filter((f) => f.year >= first);
  const next = summary(ahead.map((f) => f.value));
  const name = (r: { k: number; value: number } | undefined) =>
    r ? `${tr(MONTHS[r.k]!)} ${r.value > 0 ? "+" : ""}${number(r.value, 1)} %` : null;
  const closed = new Set(fullYears(series));
  return (
    <>
      <Line fixed>
        <Put
          block={facts(
            tr(MARKETS.find(([m]) => m === params.market)![1]),
            `${now ? `${tr(MONTHS[now.month]!)} ${now.year}` : ""}${now?.open ? tr(", en cours|, so far") : ""}:p1;${tr("Même mois, moyenne|Same month, average")}:p1;Meilleur mois|Best month;Pire mois|Worst month;30 jours suivants, moyenne|Next 30 days, average:p1;Hausses|Rises;Pire cas|Worst case:p1`,
          )}
          data={{
            type: "facts",
            values: [
              now?.value ?? null,
              (now && by[now.month]?.[pick]) ?? null,
              name(ranked[0]),
              name(ranked.at(-1)),
              next?.[pick] ?? null,
              next ? `${Math.round(next.up * next.count)} ${tr("sur|of")} ${next.count}` : null,
              next?.worst ?? null,
            ],
          }}
        />
      </Line>
      <Line weight={2}>
        <Put
          block={plot(
            pick === "median"
              ? "Rendement médian de chaque mois, %|Median return of each month, %"
              : "Rendement moyen de chaque mois, %|Average return of each month, %",
            "Rendement|Return",
            { style: "bars", digits: 1, unit: "%" },
          )}
          data={{
            type: "plot",
            x: MONTHS.map((m) => tr(m)),
            values: [by.map((s) => s?.[pick] ?? null)],
          }}
        />
      </Line>
      <Line weight={5}>
        <Put
          width={7}
          block={matrix(
            "Rendement de chaque mois, %|Return of each month, %",
            years.join(";"),
            [...MONTHS, "Année|Year"].join(";"),
            // Une année pèse plus qu'un mois : elle ne doit pas effacer les autres teintes.
            { digits: 1, limit: Math.max(1, ...all.map((m) => Math.abs(m.value))) },
          )}
          data={{
            type: "matrix",
            values: years.map((y) => {
              const own = all.filter((m) => m.year === y);
              const total = own.reduce((n, m) => n * (1 + m.value / 100), 1);
              return [
                ...MONTHS.map((_, k) => own.find((m) => m.month === k)?.value ?? null),
                // Une année entamée en route n'a pas de rendement annuel.
                closed.has(y) || y === years[0] ? (total - 1) * 100 : null,
              ];
            }),
          }}
        />
        <Put
          width={5}
          block={table(
            "Régularité|Consistency",
            "Mois|Month;Moyenne|Average:p1;Médiane|Median:p1;En hausse|Rising:part;Meilleur|Best:p1;Pire|Worst:p1;Années|Years:n0",
          )}
          data={{
            type: "table",
            rows: by.map((s, k): Cell[] => [
              tr(MONTHS[k]!),
              s?.mean ?? null,
              s?.median ?? null,
              s?.up ?? null,
              s?.best ?? null,
              s?.worst ?? null,
              s?.count ?? 0,
            ]),
          }}
        />
      </Line>
    </>
  );
}

function ByDay({ desk, series, first }: Props) {
  const { params, tr } = desk;
  const pick = params.measure === "median" ? "median" : "mean";
  const all = useMemo(
    () => dailyReturns(series).filter((d) => yearOfDay(d.day) >= first),
    [first, series],
  );
  const open = useMemo(() => new Set(all.map((d) => weekday(d.day))), [all]);
  const days = DAYS.map((name, k) => ({ name, k })).filter(({ k }) => open.has(k));
  const stats = useMemo(() => {
    const of = (keep: (day: number) => boolean) =>
      summary(all.filter((d) => keep(d.day)).map((d) => d.value));
    const month = (day: number) => new Date(day * 86_400_000).getUTCMonth();
    return {
      week: DAYS.map((_, k) => of((d) => weekday(d) === k)),
      date: Array.from({ length: 31 }, (_, i) => of((d) => monthDay(d) === i + 1)),
      both: DAYS.map((_, k) => MONTHS.map((_, m) => of((d) => weekday(d) === k && month(d) === m))),
    };
  }, [all]);
  const points = (v: number | null | undefined) => (v === null || v === undefined ? null : v * 100);
  return (
    <>
      <Line weight={2}>
        <Put
          width={2}
          block={plot(
            "Par jour de la semaine, points de base|By weekday, basis points",
            "Rendement|Return",
            { style: "bars", digits: 0 },
          )}
          data={{
            type: "plot",
            x: days.map((d) => `${tr(d.name).slice(0, 3)}.`),
            values: [days.map((d) => points(stats.week[d.k]?.[pick]))],
          }}
        />
        <Put
          width={3}
          block={plot(
            "Par jour du mois, points de base|By day of the month, basis points",
            "Rendement|Return",
            { style: "bars", digits: 0 },
          )}
          data={{
            type: "plot",
            x: stats.date.map((_, i) => String(i + 1)),
            values: [stats.date.map((s) => points(s?.[pick]))],
          }}
        />
      </Line>
      <Line weight={2}>
        <Put
          block={matrix(
            "Jour de la semaine et mois, points de base|Weekday and month, basis points",
            days.map((d) => d.name).join(";"),
            MONTHS.join(";"),
            { digits: 0 },
          )}
          data={{
            type: "matrix",
            values: days.map((d) => stats.both[d.k]!.map((s) => points(s?.[pick]))),
          }}
        />
      </Line>
      <Line weight={2}>
        <Put
          block={table(
            "Régularité|Consistency",
            "Jour|Day;Moyenne, pb|Average, bp:c0;Médiane, pb|Median, bp:c0;Jours en hausse|Rising days:part;Meilleur|Best:p1;Pire|Worst:p1;Jours comptés|Days counted:n0",
          )}
          data={{
            type: "table",
            rows: days.map((d): Cell[] => {
              const s = stats.week[d.k];
              return [
                tr(d.name),
                points(s?.mean),
                points(s?.median),
                s?.up ?? null,
                s?.best ?? null,
                s?.worst ?? null,
                s?.count ?? 0,
              ];
            }),
          }}
        />
      </Line>
    </>
  );
}

/** Jour et mois de chaque rang d'une année de 365 jours. */
const DATES = Array.from({ length: YEAR_DAYS }, (_, i) => {
  const d = new Date(Date.UTC(2001, 0, 1 + i));
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
});
function ByYear({ desk, series, first }: Props) {
  const { tr } = desk;
  const years = useMemo(() => fullYears(series).filter((y) => y >= first), [first, series]);
  const year = yearOfDay(today());
  const lines = useMemo(
    () => ({
      mean: meanPath(series, years),
      now: path(series, year),
      before: path(series, year - 1),
    }),
    [series, year, years],
  );
  const all = useMemo(() => months(series), [series]);
  const none = DATES.map(() => null);
  const title: Text = "Depuis le 1er janvier, %|Since 1 January, %";
  return (
    <>
      <Line weight={3}>
        <Put
          block={plot(
            title,
            [
              years.length
                ? `${tr("moyenne|average")} ${years[0]!}–${years.at(-1)!}`
                : tr("moyenne|average"),
              String(year),
              String(year - 1),
            ].join(";"),
            { digits: 1, unit: "%" },
          )}
          data={{
            type: "plot",
            x: DATES,
            values: [lines.mean, lines.now ?? none, lines.before ?? none],
          }}
        />
      </Line>
      <Line weight={2}>
        <Put
          block={table(
            "Année par année|Year by year",
            "Année|Year;Rendement|Return:p1;Plus bas|Lowest:p1;Plus haut|Highest:p1;Meilleur mois|Best month;Rendement |Return :p1;Pire mois|Worst month;Rendement  |Return  :p1;Parcours|Path:spark",
          )}
          data={{
            type: "table",
            rows: [...(lines.now ? [year] : []), ...[...years].reverse()].map((y): Cell[] => {
              const way = path(series, y)!.filter((v) => v !== null);
              const own = all.filter((m) => m.year === y).sort((a, b) => b.value - a.value);
              const [best, worst] = [own[0], own.at(-1)];
              return [
                y === year ? `${y}, ${tr("en cours|so far")}` : String(y),
                way.at(-1) ?? null,
                Math.min(...way),
                Math.max(...way),
                best ? tr(MONTHS[best.month]!) : null,
                best?.value ?? null,
                worst ? tr(MONTHS[worst.month]!) : null,
                worst?.value ?? null,
                way.filter((_, i) => i % 6 === 0 || i === way.length - 1).map((v) => 100 + v),
              ];
            }),
          }}
        />
      </Line>
    </>
  );
}

function Season(props: PanelProps) {
  const desk = useDesk(props, NORMAL, {
    tab: [0, 1, 2],
    market: MARKETS.map(([m]) => m),
    years: YEARS,
    measure: ["mean", "median"],
  });
  const { params, change: save, tr } = desk;
  const source = useSource(queryOf(params.market));
  const series = useMemo(() => read(source, params.market), [params.market, source]);
  const first = params.years ? yearOfDay(shift(today(), -12 * params.years)) : 0;
  const View = [ByMonth, ByDay, ByYear][params.tab]!;
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <>
          <Pick
            label={tr("Instrument")}
            value={params.market}
            options={MARKETS.map(([m, name]) => [m, tr(name)] as const)}
            onChange={(market) => save({ market })}
          />
          <Pick
            label={tr("Années retenues|Years kept")}
            value={params.years}
            options={YEARS.map(
              (y) =>
                [
                  y,
                  y
                    ? tr(`${y} dernières années|Last ${y} years`)
                    : tr("Toutes les années|All years"),
                ] as const,
            )}
            onChange={(years) => save({ years })}
          />
          {params.tab < 2 && (
            <span className="segments">
              {(["mean", "median"] as const).map((m) => (
                <button
                  key={m}
                  aria-pressed={params.measure === m}
                  onClick={() => save({ measure: m })}
                >
                  {tr(m === "mean" ? "Moyenne|Average" : "Médiane|Median")}
                </button>
              ))}
            </span>
          )}
        </>
      }
      sources={[source]}
      note={NOTE}
    >
      {series && <View desk={desk} source={source} series={series} first={first} />}
    </Frame>
  );
}
export const modules: PanelModule[] = [
  { code: "SAISON", aliases: ["SEAG", "SEASONALITY"], Panel: Season, flush: true },
];
