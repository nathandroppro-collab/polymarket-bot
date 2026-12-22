import { useMemo, type ReactNode } from "react";
import type { ModuleCode, PanelModule, PanelProps } from "../modules";
import { areaName, bankName, current, policyArea, sortAreas } from "../macro/areas";
import { RECESSIONS } from "../macro/cycle";
import { decisions, MOVES, sides, type Decision } from "../macro/decisions";
import { AreaPicks, RangePick, RANGES, start, Toggles } from "../macro/controls";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import {
  at,
  change,
  combine,
  extend,
  joinYears,
  last,
  lastMove,
  outline,
  position,
  realRate,
  shift,
  today,
  yearOf,
} from "../macro/math";
import { useSource, useSources, type Query, type Series, type Source } from "../macro/source";
import { facts, matrix, plot, surface, table, type Cell } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const bp = (v: number | null) => (v === null ? null : v * 100);
/* ---------- Banques centrales ---------- */

const BANK = { tab: 0, range: 120, bank: "US", compared: ["US", "XM", "GB", "JP"] as string[] };
const BANK_TABS = ["Fed", "Toutes les banques|All banks", "Comparer|Compare"];
type BankDesk = Desk<typeof BANK>;
const banksFrame = (desk: BankDesk, controls: ReactNode) => ({
  desk,
  tabs: BANK_TABS,
  controls,
});
function Range({
  desk,
}: {
  desk: { params: { range: number }; change: (c: { range: number }) => void };
}) {
  return <RangePick value={desk.params.range} onChange={(range) => desk.change({ range })} />;
}

function FedDesk({ desk }: { desk: BankDesk }) {
  const { params, tr, number, signed, date } = desk;
  const overnight = useSource({ kind: "overnight" });
  const agenda = useSource({ kind: "agenda" });
  const questions = useSource({ kind: "questions", topic: "rates" });
  const prices = useSource({ kind: "prices" });
  const [high, low] = [overnight.series.get("target.high"), overnight.series.get("target.low")];
  const effective = overnight.series.get("EFFR");
  const now = today();
  const calendar = agenda.contents.agenda;
  const meetings = calendar?.meetings ?? [];
  const odds = decisions(questions.contents.questions ?? [], calendar).filter(
    (d) => d.area === "US" && d.day >= now,
  );
  const next = meetings.find((m) => m.last >= now);
  const move = lastMove(high);
  const [top, bottom] = [last(high), last(low)];
  const inflation = last(prices.series.get("US"));
  const target = top && bottom ? (top.value + bottom.value) / 2 : null;
  const days = (first: number, end: number) =>
    first === end ? date(first) : `${date(first).slice(0, 2)}–${date(end)}`;
  const end = overnight.last ?? now;
  const near = odds[0];
  return (
    <Frame
      {...banksFrame(desk, <Range desk={desk} />)}
      sources={[overnight, agenda, questions, prices]}
    >
      <Line fixed>
        <Put
          block={facts(
            "Réserve fédérale|Federal Reserve",
            "Fourchette cible|Target range;Taux effectif|Effective rate:r2;Dernière décision, pb|Last move, bp:c0;Décidée le|Decided on;Prochaine réunion|Next meeting;Dans|In;Hausse attendue par les parieurs|Hike priced by bettors:part;Inflation sur un an|Yearly inflation:r1;Taux réel|Real rate:r2",
          )}
          data={{
            type: "facts",
            values: [
              top && bottom ? `${number(bottom.value)} – ${number(top.value)} %` : null,
              last(effective)?.value ?? null,
              bp(move?.by ?? null),
              move && date(move.day - 1),
              next ? days(next.first, next.last) : null,
              next ? `${Math.max(0, next.last - now)} ${tr("j|d")}` : null,
              near ? sides(near)[2] : null,
              inflation?.value ?? null,
              target !== null && inflation ? target - inflation.value : null,
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Section title="Fourchette cible et taux effectif, %|Target range and effective rate, %">
          <History
            title="Fourchette cible et taux effectif|Target range and effective rate"
            curves={[
              { name: "Haut de fourchette|Upper limit", series: high, step: true },
              { name: "Taux effectif|Effective rate", series: effective },
              { name: "Bas de fourchette|Lower limit", series: low, step: true },
            ]}
            from={start(params.range, end, effective?.days[0] ?? end - 1)}
            to={end}
            unit="%"
            bands={RECESSIONS}
          />
        </Section>
      </Line>
      <Line weight={3}>
        <Put
          width={3}
          block={table(
            "Réunions du comité|Committee meetings",
            "Dates;Projections;Décision, pb|Decision, bp:c0;Fourchette après|Range after;Baisse|Cut:part;Statu quo|Hold:part;Hausse|Hike:part;Attendu, pb|Expected, bp:c0",
          )}
          data={{
            type: "table",
            rows: meetings
              .filter((m) => m.last > now - 190)
              .map((m): Cell[] => {
                const past = m.last < end;
                const after = past ? at(high, m.last + 1) : null;
                const before = past ? at(high, m.first - 1) : null;
                const d = odds.find((o) => o.day === m.last);
                return [
                  days(m.first, m.last),
                  m.projections ? tr("oui|yes") : "",
                  after !== null && before !== null ? bp(after - before) : null,
                  after === null ? null : `${number(at(low, m.last + 1))} – ${number(after)} %`,
                  ...(d ? sides(d) : [null, null, null]),
                  d?.expected ?? null,
                ];
              }),
          }}
        />
        {near && (
          <Put
            width={2}
            block={plot(
              `${tr("Probabilités, réunion du|Probabilities, meeting of")} ${date(near.day)}, %`,
              "Probabilité|Probability",
              { style: "bars", digits: 0, unit: "%" },
            )}
            data={{
              type: "plot",
              x: MOVES.map((m) =>
                Math.abs(m) === 50 ? `${signed(m, 0)} ${tr("et plus|or more")}` : signed(m, 0),
              ),
              values: [near.odds.map((p) => p * 100)],
            }}
          />
        )}
      </Line>
    </Frame>
  );
}

const RATE_COLUMNS =
  "Zone|Area;Taux|Rate:r2;Dernier, pb|Last, bp:c0;Depuis|Since;12 mois, pb|12m, bp:c0;Inflation:r1;Réel|Real:n1;10 ans|10 years:spark";
function WorldDesk({ desk }: { desk: BankDesk }) {
  const { params, change: save, tr, date, month, language } = desk;
  const policy = useSource({ kind: "policy" });
  const prices = useSource({ kind: "prices" });
  const end = policy.last ?? today();
  const codes = sortAreas(current(policy), language);
  const names = new Map(codes.map((c) => [areaName(c, language), c]));
  const chosen = codes.includes(params.bank) ? params.bank : "US";
  const rate = policy.series.get(chosen);
  const inflation = prices.series.get(chosen);
  const real = realRate(rate, inflation);
  return (
    <Frame
      {...banksFrame(desk, <Range desk={desk} />)}
      sources={[policy, prices]}
      note="Taux réel : taux directeur moins dernière inflation publiée sur un an. Au-delà de deux ans, la BRI date un changement à la fin de son mois.|Real rate: policy rate minus latest published yearly inflation. Beyond two years, the BIS dates a change at the end of its month."
    >
      <Line weight={3}>
        <Put
          width={6}
          block={table("Taux directeurs|Policy rates", RATE_COLUMNS)}
          data={{
            type: "table",
            rows: codes.map((c): Cell[] => {
              const s = policy.series.get(c);
              const move = lastMove(s);
              const [level, price] = [last(s), last(prices.series.get(c))];
              const recent = move && move.day > shift(end, -23);
              return [
                areaName(c, language),
                level?.value ?? null,
                bp(move?.by ?? null),
                move && (recent ? date(move.day) : month(move.day)),
                bp(change(s, 12)),
                price?.value ?? null,
                level && price ? level.value - price.value : null,
                outline(s, 120),
              ];
            }),
          }}
          pick={{
            is: (r) => names.get(String(r[0])) === chosen,
            on: (r) => save({ bank: names.get(String(r[0])) ?? "US" }),
          }}
        />
        <div className="column" style={{ flexGrow: 5 }}>
          <Section title={`${bankName(chosen, language)}, %`}>
            <History
              title="Taux directeur et inflation|Policy rate and inflation"
              curves={[
                { name: "Taux directeur|Policy rate", series: rate, step: true },
                { name: "Inflation sur un an|Yearly inflation", series: inflation },
              ]}
              from={start(
                params.range,
                end,
                Math.min(rate?.days[0] ?? end, inflation?.days[0] ?? end),
              )}
              to={end}
              unit="%"
            />
          </Section>
          <Section title={tr("Taux réel, %|Real rate, %")}>
            <History
              title="Taux réel|Real rate"
              curves={[{ name: "Taux réel|Real rate", series: real }]}
              from={start(params.range, end, real.days[0] ?? end)}
              to={end}
              unit="%"
              zero
              fill
            />
          </Section>
        </div>
      </Line>
    </Frame>
  );
}
function CompareDesk({ desk }: { desk: BankDesk }) {
  const { params, change: save, tr, language } = desk;
  const policy = useSource({ kind: "policy" });
  const prices = useSource({ kind: "prices" });
  const codes = sortAreas(current(policy), language);
  const chosen = params.compared.length ? params.compared : BANK.compared;
  const end = policy.last ?? today();
  const curves = (source: Source, step: boolean) =>
    chosen.map((c) => ({ name: areaName(c, language), series: source.series.get(c), step }));
  const real = useMemo(
    () =>
      chosen.map((c) => ({
        name: areaName(c, language),
        series: realRate(policy.series.get(c), prices.series.get(c)),
      })),
    [chosen, language, policy, prices],
  );
  const first = (list: { series: Series | undefined }[]) =>
    Math.min(end - 1, ...list.map((c) => c.series?.days[0] ?? end));
  const parts = [
    ["Taux directeur, %|Policy rate, %", curves(policy, true)],
    ["Inflation sur un an, %|Yearly inflation, %", curves(prices, false)],
    ["Taux réel, %|Real rate, %", real],
  ] as const;
  return (
    <Frame
      {...banksFrame(
        desk,
        <>
          <AreaPicks
            value={chosen}
            options={codes}
            language={language}
            onChange={(compared) => save({ compared })}
          />
          <Range desk={desk} />
        </>,
      )}
      sources={[policy, prices]}
    >
      {parts.map(([title, list]) => (
        <Line key={title}>
          <Section title={tr(title)}>
            <History
              title={title}
              curves={list}
              from={start(params.range, end, first(list))}
              to={end}
              unit="%"
            />
          </Section>
        </Line>
      ))}
    </Frame>
  );
}
function Banks(props: PanelProps) {
  const desk = useDesk(props, BANK, { tab: [0, 1, 2], range: RANGES });
  if (desk.params.tab === 1) return <WorldDesk desk={desk} />;
  if (desk.params.tab === 2) return <CompareDesk desk={desk} />;
  return <FedDesk desk={desk} />;
}

/* ---------- Courbe des taux américains ---------- */

const MATURITIES = "1M 3M 6M 1Y 2Y 3Y 5Y 7Y 10Y 20Y 30Y".split(" ");
const TODAY_MATURITIES = "1M 1.5M 2M 3M 4M 6M 1Y 2Y 3Y 5Y 7Y 10Y 20Y 30Y".split(" ");
/** « 10Y » se lit « 10A » en français. */
const maturity = (key: string, language: "fr" | "en") =>
  (language === "fr" ? key.replace("Y", "A") : key).replace(".", language === "fr" ? "," : ".");

/**
 * Histoire de la Fed prolongée par le dernier jour publié au Trésor. L'année d'avant donne en
 * plus les échéances que la Fed ne publie pas (1,5, 2 et 4 mois), et tient lieu de fichier
 * courant les premiers jours de janvier.
 */
function useYields() {
  const year = yearOf(today());
  const sources = useSources([
    { kind: "yields" },
    { kind: "curve", year: year - 1, real: false },
    { kind: "curve", year, real: false },
  ]);
  const series = useMemo(() => {
    const all = new Map<string, Series>();
    for (const m of TODAY_MATURITIES) {
      const s = sources
        .map((source) => source.series.get(m))
        .reduce<Series | undefined>((long, fresh) => extend(long, fresh), undefined);
      if (s) all.set(m, s);
    }
    return all;
  }, [sources]);
  const end = Math.max(...sources.map((s) => s.last ?? -Infinity));
  return { sources, series, end: Number.isFinite(end) ? end : today() };
}
const CURVE = {
  tab: 0,
  range: 24,
  shown: ["2Y", "10Y", "30Y"] as string[],
  spreads: ["10Y-2Y", "10Y-3M"] as string[],
};
const CURVE_TABS = ["Courbe|Curve", "Historique|History", "Écarts|Spreads", "Relief|Surface"];
const SPREADS = ["10Y-2Y", "10Y-3M", "30Y-5Y", "30Y-10Y", "5Y-2Y", "2Y-3M"];

function Curves(props: PanelProps) {
  const desk = useDesk(props, CURVE, { tab: [0, 1, 2, 3], range: RANGES });
  const { params, change: save, tr, date, language } = desk;
  const { sources, series, end } = useYields();
  const name = (key: string) => maturity(key, language);
  const spread = (key: string) => {
    const [a = "", b = ""] = key.split("-");
    return combine(key, [series.get(a), series.get(b)], (x, y) => (x - y) * 100);
  };
  const spreads = useMemo(
    () => params.spreads.map((key) => ({ key, series: spread(key) })),
    // `spread` ne dépend que des séries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [params.spreads, series],
  );
  const from = start(params.range, end, series.get("10Y")?.days[0] ?? end - 1);
  const frame = (controls: ReactNode, children: ReactNode) => (
    <Frame
      desk={desk}
      tabs={CURVE_TABS}
      controls={controls}
      sources={sources}
      needed={[sources[0]!, sources[2]!]}
    >
      {children}
    </Frame>
  );
  const range = <Range desk={desk} />;
  if (params.tab === 1)
    return frame(
      <>
        <Toggles
          options={MATURITIES}
          value={params.shown}
          label={name}
          onChange={(shown) => save({ shown })}
        />
        {range}
      </>,
      <Line>
        <Section title="Rendements du Trésor américain, %|US Treasury yields, %">
          <History
            title="Rendements|Yields"
            curves={params.shown.map((m) => ({ name: name(m), series: series.get(m) }))}
            from={from}
            to={end}
            unit="%"
            bands={RECESSIONS}
          />
        </Section>
      </Line>,
    );
  if (params.tab === 2) {
    /** Jours de suite, jusqu'au dernier, où l'écart est négatif. */
    const inverted = (s: Series) => {
      let i = s.values.length - 1;
      while (i >= 0 && s.values[i]! < 0) i -= 1;
      return s.values.length - 1 - i;
    };
    return frame(
      <>
        <Toggles
          options={SPREADS}
          value={params.spreads}
          label={(o) => o.split("-").map(name).join(" − ")}
          onChange={(next) => save({ spreads: next })}
        />
        {range}
      </>,
      <>
        <Line weight={4}>
          <Section title="Pente de la courbe, points de base ; en gris, les récessions|Curve slope, basis points; recessions in grey">
            <History
              title="Pente|Slope"
              curves={spreads.map((s) => ({
                name: s.key.split("-").map(name).join(" − "),
                series: s.series,
              }))}
              from={from}
              to={end}
              digits={0}
              unit={tr("pb|bp")}
              bands={RECESSIONS}
              zero
            />
          </Section>
        </Line>
        <Line weight={2}>
          <Put
            block={table(
              "Écarts|Spreads",
              "Écart|Spread;Dernier, pb|Latest, bp:n0;1 mois|1 month:c0;1 an|1 year:c0;Séances inversées de suite|Days inverted in a row:n0;Place sur 10 ans|Place over 10 years:part;10 ans|10 years:spark",
            )}
            data={{
              type: "table",
              rows: SPREADS.map((key): Cell[] => {
                const s = spread(key);
                return [
                  key.split("-").map(name).join(" − "),
                  last(s)?.value ?? null,
                  change(s, 1),
                  change(s, 12),
                  inverted(s),
                  position(s, 120),
                  outline(s, 120),
                ];
              }),
            }}
          />
        </Line>
      </>,
    );
  }
  if (params.tab === 3) {
    const rows = 26;
    const days = Array.from({ length: rows }, (_, i) =>
      Math.round(from + ((end - from) * i) / (rows - 1)),
    );
    return frame(
      range,
      <Line>
        <Put
          block={surface(
            "Toute la courbe dans le temps, %|The whole curve over time, %",
            days.map(date).join(";"),
            MATURITIES.map(name).join(";"),
          )}
          data={{
            type: "surface",
            values: days.map((d) =>
              MATURITIES.map((m) => {
                const s = series.get(m);
                return s && s.days[0]! <= d ? at(s, d) : null;
              }),
            ),
          }}
        />
      </Line>,
    );
  }

  const known = TODAY_MATURITIES.filter((m) => series.has(m) && last(series.get(m))!.day === end);
  const past = [
    { day: end, name: date(end) },
    { day: shift(end, 0) - 7, name: tr("une semaine avant|a week before") },
    { day: shift(end, -1), name: tr("un mois avant|a month before") },
    { day: shift(end, -12), name: tr("un an avant|a year before") },
  ];
  const slope = (a: string, b: string) => last(spread(`${a}-${b}`))?.value ?? null;
  const level = (m: string) => last(series.get(m))?.value ?? null;
  return frame(
    null,
    <>
      <Line fixed>
        <Put
          block={facts(
            `${tr("Trésor américain, le|US Treasury, on")} ${date(end)}`,
            `${["3M", "2Y", "5Y", "10Y", "30Y"].map((m) => `${name(m)}:r2`).join(";")};${name("10Y")} − ${name("2Y")}, ${tr("pb|bp")}:n0;${name("10Y")} − ${name("3M")}, ${tr("pb|bp")}:n0`,
          )}
          data={{
            type: "facts",
            values: [
              ...["3M", "2Y", "5Y", "10Y", "30Y"].map(level),
              slope("10Y", "2Y"),
              slope("10Y", "3M"),
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          block={plot("Courbe des taux, %|Yield curve, %", past.map((p) => p.name).join(";"), {
            x: known.map(name).join(";"),
            digits: 2,
            unit: "%",
          })}
          data={{
            type: "plot",
            x: known.map(name),
            values: past.map((p) => known.map((m) => at(series.get(m), p.day))),
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          block={table(
            "Variations, points de base|Changes, basis points",
            "Échéance|Maturity;Rendement|Yield:r2;Séance|Day:c0;Semaine|Week:c0;Mois|Month:c0;3 mois|3 months:c0;An|Year:c0;Place sur un an|Place over a year:part;Un an|One year:spark",
          )}
          data={{
            type: "table",
            rows: known.map((m): Cell[] => {
              const s = series.get(m)!;
              const value = last(s)!.value;
              const by = (day: number) => {
                const before = at(s, day);
                return before === null ? null : (value - before) * 100;
              };
              return [
                name(m),
                value,
                by(end - 1),
                by(end - 7),
                bp(change(s, 1)),
                bp(change(s, 3)),
                bp(change(s, 12)),
                position(s, 12),
                outline(s, 12),
              ];
            }),
          }}
        />
      </Line>
    </>,
  );
}

/* ---------- Taux réels ---------- */

const REAL_MATURITIES = ["5Y", "7Y", "10Y", "20Y", "30Y"];
const REAL = { range: 24 };
const REAL_RANGES = [3, 6, 12, 24, 60, 120, 0];
/** Inflation attendue de l'année 5 à l'année 10, tirée des deux échéances. */
const forward = (five: number, ten: number) =>
  (((1 + ten / 100) ** 10 / (1 + five / 100) ** 5) ** (1 / 5) - 1) * 100;
function Real(props: PanelProps) {
  const desk = useDesk(props, REAL, { range: REAL_RANGES });
  const { params, tr, date, language } = desk;
  const { sources, series, end } = useYields();
  const year = yearOf(today());
  // La courbe réelle commence en 2003 et se lit année par année.
  const first = params.range ? yearOf(shift(end, -params.range)) : 2003;
  const queries = Array.from({ length: year - first + 1 }, (_, i): Query => ({
    kind: "curve",
    year: first + i,
    real: true,
  }));
  const parts = useSources(queries);
  const { real, inflation } = useMemo(() => {
    const maps = parts.map((p) => p.series);
    const reals = new Map(REAL_MATURITIES.map((m) => [m, joinYears(maps, m)]));
    const expected = new Map(
      REAL_MATURITIES.map((m) => [
        m,
        combine(m, [reals.get(m), series.get(m)], (r, nominal) => nominal - r),
      ]),
    );
    expected.set("5Y5Y", combine("5Y5Y", [expected.get("5Y"), expected.get("10Y")], forward));
    return { real: reals, inflation: expected };
  }, [parts, series]);
  const newest = parts.at(-1)!;
  const from = start(params.range, end, real.get("10Y")?.days[0] ?? end - 1);
  const name = (m: string) => maturity(m, language);
  const day = last(real.get("10Y"))?.day ?? end;
  const month = shift(day, -1);
  const chart = (title: string, curves: { name: string; series: Series | undefined }[]) => (
    <Section title={title}>
      <History title={title} curves={curves} from={from} to={end} unit="%" />
    </Section>
  );
  return (
    <Frame
      desk={{ ...desk, params: {}, change: () => undefined }}
      controls={
        <RangePick
          value={params.range}
          options={REAL_RANGES}
          onChange={(range) => desk.change({ range })}
        />
      }
      sources={[...sources, ...parts]}
      needed={[sources[0]!, newest]}
      note="Inflation attendue : rendement nominal moins rendement indexé sur l'inflation, à la même échéance.|Expected inflation: nominal yield minus inflation-indexed yield at the same maturity."
    >
      <Line weight={3}>
        {chart("Inflation attendue par le marché, %|Market-implied inflation, %", [
          { name: name("5Y"), series: inflation.get("5Y") },
          { name: name("10Y"), series: inflation.get("10Y") },
          { name: "5A dans 5A|5Y5Y forward", series: inflation.get("5Y5Y") },
        ])}
        {chart("Rendement réel, %|Real yield, %", [
          { name: name("5Y"), series: real.get("5Y") },
          { name: name("10Y"), series: real.get("10Y") },
          { name: name("30Y"), series: real.get("30Y") },
        ])}
      </Line>
      <Line weight={2}>
        <Put
          width={3}
          block={table(
            `${tr("Ce que contient le taux nominal, le|What the nominal yield contains, on")} ${date(day)}`,
            "Échéance|Maturity;Nominal:r2;Réel|Real:r2;Inflation attendue|Expected inflation:r2;Nominal, 1 mois, pb|Nominal, 1m, bp:c0;Réel, 1 mois, pb|Real, 1m, bp:c0;Inflation, 1 mois, pb|Inflation, 1m, bp:c0;Un an|One year:spark",
          )}
          data={{
            type: "table",
            rows: REAL_MATURITIES.map((m): Cell[] => {
              const all = [series.get(m), real.get(m), inflation.get(m)];
              const now = all.map((s) => at(s, day));
              const before = all.map((s) => at(s, month));
              return [
                name(m),
                ...now,
                ...now.map((v, i) =>
                  v === null || before[i] === null ? null : (v - before[i]!) * 100,
                ),
                outline(inflation.get(m), 12),
              ];
            }),
          }}
        />
        <Put
          width={2}
          block={plot(
            "Les trois courbes, %|The three curves, %",
            "Nominal;Réel|Real;Inflation attendue|Expected inflation",
            {
              x: REAL_MATURITIES.map(name).join(";"),
              digits: 2,
              unit: "%",
            },
          )}
          data={{
            type: "plot",
            x: REAL_MATURITIES.map(name),
            values: [series, real, inflation].map((all) =>
              REAL_MATURITIES.map((m) => at(all.get(m), day)),
            ),
          }}
        />
      </Line>
    </Frame>
  );
}

/* ---------- Marché monétaire ---------- */

const MONEY = { range: 12 };
const OVERNIGHT = ["SOFR", "EFFR", "OBFR", "BGCR", "TGCR"];
function Money(props: PanelProps) {
  const desk = useDesk(props, MONEY, { range: RANGES });
  const { params, tr, date } = desk;
  const source = useSource({ kind: "overnight" });
  const { series } = source;
  const get = (key: string) => series.get(key);
  const end = source.last ?? today();
  const billions = useMemo(() => {
    const s = get("RRP");
    return s && { ...s, values: s.values.map((v) => v / 1e9) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series]);
  const stress = useMemo(
    () => combine("stress", [get("SOFR"), get("EFFR")], (a, b) => (a - b) * 100),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series],
  );
  const from = (s: Series | undefined) => start(params.range, end, s?.days[0] ?? end - 1);
  const mean = (key: string) => last(get(key))?.value ?? null;
  return (
    <Frame
      desk={{ ...desk, params: {}, change: () => undefined }}
      controls={<Range desk={desk} />}
      sources={[source]}
    >
      <Line fixed>
        <Put
          block={facts(
            "SOFR, moyennes composées|SOFR, compounded averages",
            "30 jours|30 days:r3;90 jours|90 days:r3;180 jours|180 days:r3;Indice|Index:n5;SOFR − EFFR, pb|SOFR − EFFR, bp:n0;Prises en pension, Md$|Reverse repos, $bn:n1",
          )}
          data={{
            type: "facts",
            values: [
              mean("SOFRAI.30"),
              mean("SOFRAI.90"),
              mean("SOFRAI.180"),
              mean("SOFRAI.index"),
              last(stress)?.value ?? null,
              last(billions)?.value ?? null,
            ],
          }}
        />
      </Line>
      <Line fixed>
        <Put
          block={table(
            "Taux au jour le jour|Overnight rates",
            "Taux|Rate;Jour|Date;Dernier|Latest:r2;Séance, pb|Day, bp:c0;Mois, pb|Month, bp:c0;1er centile|1st percentile:r2;25e|25th:r2;75e|75th:r2;99e|99th:r2;Volume, Md$|Volume, $bn:n0;Un an|One year:spark",
          )}
          data={{
            type: "table",
            rows: OVERNIGHT.filter((k) => get(k)).map((k): Cell[] => {
              const s = get(k)!;
              const day = s.days.at(-1)!;
              const previous = s.values.at(-2);
              return [
                k,
                date(day),
                s.values.at(-1)!,
                previous === undefined ? null : (s.values.at(-1)! - previous) * 100,
                bp(change(s, 1)),
                ...["p1", "p25", "p75", "p99"].map((p) => at(get(`${k}.${p}`), day)),
                at(get(`${k}.volume`), day),
                outline(s, 12),
              ];
            }),
          }}
        />
      </Line>
      <Line weight={3}>
        <Section
          width={3}
          title="SOFR dans la fourchette de la Fed, %|SOFR within the Fed's range, %"
        >
          <History
            title="SOFR et fourchette|SOFR and range"
            curves={[
              { name: "SOFR", series: get("SOFR") },
              { name: "99e centile|99th percentile", series: get("SOFR.p99") },
              { name: "Haut de fourchette|Upper limit", series: get("target.high"), step: true },
              { name: "Bas de fourchette|Lower limit", series: get("target.low"), step: true },
            ]}
            from={from(get("SOFR"))}
            to={end}
            unit="%"
          />
        </Section>
        <Section
          width={2}
          title="Tension : SOFR moins taux effectif, pb|Stress: SOFR minus effective rate, bp"
        >
          <History
            title="Tension|Stress"
            curves={[{ name: tr("Écart|Spread"), series: stress }]}
            from={from(stress)}
            to={end}
            digits={0}
            unit={tr("pb|bp")}
            zero
            fill
          />
        </Section>
      </Line>
      <Line weight={2}>
        <Section title="Volume du SOFR, Md$|SOFR volume, $bn">
          <History
            title="Volume du SOFR|SOFR volume"
            curves={[{ name: "SOFR", series: get("SOFR.volume") }]}
            from={from(get("SOFR.volume"))}
            to={end}
            digits={0}
            unit="Md$"
            fill
          />
        </Section>
        <Section title="Prises en pension auprès de la Fed, Md$|Reverse repos at the Fed, $bn">
          <History
            title="Prises en pension|Reverse repos"
            curves={[{ name: "RRP", series: billions }]}
            from={from(billions)}
            to={end}
            digits={1}
            unit="Md$"
            fill
          />
        </Section>
      </Line>
    </Frame>
  );
}

/* ---------- Probabilités des décisions ---------- */

const ODDS = { bank: "US" };
function Odds(props: PanelProps) {
  const desk = useDesk(props, ODDS);
  const { params, change: save, tr, date, signed, language } = desk;
  const questions = useSource({ kind: "questions", topic: "rates" });
  const agenda = useSource({ kind: "agenda" });
  const policy = useSource({ kind: "policy" });
  const now = today();
  const all = decisions(questions.contents.questions ?? [], agenda.contents.agenda).filter(
    (d) => d.day >= now,
  );
  const codes = sortAreas([...new Set(all.map((d) => d.area))], language);
  const names = new Map(codes.map((c) => [areaName(c, language), c]));
  const chosen = codes.includes(params.bank) ? params.bank : (codes[0] ?? "US");
  const mine = all.filter((d) => d.area === chosen);
  const rate = (code: string) => last(policy.series.get(policyArea(code)))?.value ?? null;
  const level = rate(chosen);
  // Sans taux actuel, il n'y a pas de point de départ : la courbe reste vide.
  const path = mine.map((_, i) =>
    level === null ? null : mine.slice(0, i + 1).reduce((v, d) => v + d.expected / 100, level),
  );
  const moves = MOVES.map((m) =>
    Math.abs(m) === 50 ? `${signed(m, 0)} ${tr("et plus|or more")}` : signed(m, 0),
  );
  const next = (code: string): Decision | undefined => all.find((d) => d.area === code);
  return (
    <Frame
      desk={{ ...desk, params: {}, change: () => undefined }}
      sources={[questions, policy, agenda]}
      estimated="taux attendus|expected rates"
      note="Prix des paris de Polymarket, une question par réunion, ramenés à 100 % : ce que parient ses utilisateurs, pas une prévision officielle. « 50 et plus » compte pour 50.|Polymarket betting prices, one question per meeting, scaled to 100%: what its users bet, not an official forecast. “50 or more” counts as 50."
    >
      <Line weight={4}>
        <Put
          width={3}
          block={table(
            "Prochaine décision de chaque banque|Next decision of each bank",
            "Zone|Area;Taux|Rate:r2;Décision ou clôture|Decision or close;Baisse|Cut:part;Statu quo|Hold:part;Hausse|Hike:part;Attendu, pb|Expected, bp:c0;Échangé, $|Traded, $:n0",
          )}
          data={{
            type: "table",
            rows: codes.map((c): Cell[] => {
              const d = next(c)!;
              return [
                areaName(c, language),
                rate(c),
                date(d.day),
                ...sides(d),
                d.expected,
                d.volume,
              ];
            }),
          }}
          pick={{
            is: (r) => names.get(String(r[0])) === chosen,
            on: (r) => save({ bank: names.get(String(r[0])) ?? "US" }),
          }}
        />
        <Put
          width={2}
          block={plot(
            `${bankName(chosen, language)} : ${tr("taux attendu après chaque réunion, %|expected rate after each meeting, %")}`,
            "Attendu|Expected",
            { digits: 2, unit: "%" },
          )}
          data={{
            type: "plot",
            x: [tr("actuel|now"), ...mine.map((d) => date(d.day))],
            values: [[level, ...path]],
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          width={3}
          block={matrix(
            `${bankName(chosen, language)} : ${tr("probabilité de chaque décision, %|probability of each decision, %")}`,
            mine.map((d) => date(d.day)).join(";"),
            moves.join(";"),
            { scale: "plain", digits: 0 },
          )}
          data={{ type: "matrix", values: mine.map((d) => d.odds.map((p) => p * 100)) }}
        />
        <Put
          width={2}
          block={table(
            "Ce qui a changé en une semaine, points|What changed in a week, points",
            "Réunion|Meeting;Baisse|Cut:c1;Statu quo|Hold:c1;Hausse|Hike:c1",
          )}
          data={{
            type: "table",
            rows: mine.map((d): Cell[] => {
              const add = (...v: (number | null | undefined)[]) =>
                v.every((x) => x === null || x === undefined)
                  ? null
                  : v.reduce<number>((n, x) => n + (x ?? 0), 0) * 100;
              const [a, b, c, e, f] = d.week;
              return [date(d.day), add(a, b), add(c), add(e, f)];
            }),
          }}
        />
      </Line>
    </Frame>
  );
}

const panel = (
  code: ModuleCode,
  aliases: string[],
  Panel: PanelModule["Panel"],
  country?: (code: string) => object,
): PanelModule => ({ code, aliases, Panel, flush: true, ...(country && { country }) });
export const modules: PanelModule[] = [
  panel("BANQUES", ["CENTRALBANKS", "FED", "BCE"], Banks, (code) =>
    policyArea(code) === "US" ? { tab: 0 } : { tab: 1, bank: policyArea(code) },
  ),
  panel("TAUX", ["RATES", "COURBE"], Curves),
  panel("REELS", ["BREAKEVEN", "TIPS"], Real),
  panel("MONETAIRE", ["BTMM", "SOFR"], Money),
  panel("PROBAS", ["WIRP", "FEDWATCH"], Odds, (code) => ({ bank: policyArea(code) })),
];
