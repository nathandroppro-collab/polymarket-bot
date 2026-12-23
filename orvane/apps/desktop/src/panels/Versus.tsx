import { useMemo } from "react";
import { MOST, RangePick, start } from "../macro/controls";
import { useDesk } from "../macro/Frame";
import { History } from "../macro/History";
import { today } from "../macro/math";
import type { Series } from "../macro/source";
import type { PanelModule, PanelProps } from "../modules";
import { CLASSES, classesOf, inClass, type ClassId, type Row } from "../pairs/assets";
import { seriesOf } from "../pairs/cells";
import { ClassPick, PairFrame, VenuePick } from "../pairs/Frame";
import { shortOf, slashed } from "../pairs/registry";
import {
  correlation,
  deviation,
  drawdown,
  mean,
  paired,
  regress,
  returns,
  type Base,
} from "../pairs/stats";
import { SymbolPick } from "../pairs/SymbolPick";
import { useUniverse } from "../pairs/universe";
import { VENUES, venuesOf, type Venue } from "../pairs/venue";
import { useWatched } from "../pairs/watched";
import { SERIES } from "../screens/charts";
import { matrix, scatter, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const YEAR = 365;
/** Série ramenée à 100 au premier jour montré. */
const based = (s: Series, from: number): Series => {
  const i = Math.max(
    0,
    s.days.findIndex((d) => d >= from),
  );
  const first = s.values[i]!;
  return {
    key: s.key,
    days: s.days.slice(i),
    values: s.values.slice(i).map((v) => (v / first) * 100),
  };
};

/** Jusqu'à quatre paires, chacune choisie parmi toutes. */
function PairPicks(props: {
  value: readonly string[];
  onChange: (v: string[]) => void;
  tr: (t: Text) => string;
}) {
  const { value, onChange, tr } = props;
  return (
    <>
      {value.map((symbol, i) => (
        <span key={i} className="swatch" style={{ borderColor: SERIES[i] }}>
          <SymbolPick
            label={`${tr("Paire|Pair")} ${i + 1}`}
            value={symbol}
            onChange={(s) => {
              if (!value.includes(s)) onChange(value.map((v, k) => (k === i ? s : v)));
            }}
          />
          {value.length > 1 && (
            <button
              aria-label={`${tr("Retirer|Remove")} ${slashed(symbol)}`}
              onClick={() => onChange(value.filter((_, k) => k !== i))}
            >
              ×
            </button>
          )}
        </span>
      ))}
      {value.length < MOST && (
        <SymbolPick
          label={tr("Ajouter une paire|Add a pair")}
          text={tr("+ Ajouter|+ Add")}
          value=""
          onChange={(s) => {
            if (!value.includes(s)) onChange([...value, s]);
          }}
        />
      )}
    </>
  );
}

const COMPARE = {
  tab: 0,
  pairs: ["BTCUSDT", "ETHUSDT", "PAXGUSDT", "SPYBUSDT"] as readonly string[],
  range: 12,
};
const COMPARE_NOTE =
  "Clôtures de minuit UTC. Sharpe sans taux sans risque. Les jetons d'actions existent depuis l'été 2026 : leur bilan porte sur moins d'un an.|Midnight UTC closes. Sharpe without a risk-free rate. Share tokens exist since summer 2026: their summary covers less than a year.";

function Compare(props: PanelProps) {
  const desk = useDesk(props, COMPARE, { tab: [0] });
  const { params, change: set, tr } = desk;
  const universe = useUniverse(venuesOf(params.pairs));
  const rows = params.pairs.flatMap((s) => universe.rows.find((r) => r.asset.symbol === s) ?? []);
  const known = rows.filter((r): r is Row & { base: Base } => r.base !== null);
  const all = known.map((r) => seriesOf(r.base, r.quote.last));
  const last = today();
  const wanted = start(params.range, last, Math.min(last, ...all.map((s) => s.days[0]!)));
  // Toutes les courbes partent du même jour : celui où la plus jeune existe.
  const from = Math.max(wanted, ...all.map((s) => s.days[0]!));
  const stats = known.map((r, i) => {
    const cut = all[i]!.values.slice(all[i]!.days.findIndex((d) => d >= from));
    const daily = returns(cut);
    const years = daily.length / YEAR;
    const total = cut.at(-1)! / cut[0]! - 1;
    const yearly = years > 0 ? ((1 + total) ** (1 / years) - 1) * 100 : null;
    const risk = daily.length > 10 ? deviation(daily) * Math.sqrt(YEAR) * 100 : null;
    return {
      row: r,
      total: total * 100,
      yearly,
      risk,
      worst: drawdown(cut),
      daily,
      days: cut.length,
    };
  });
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      note={COMPARE_NOTE}
      controls={
        <>
          <PairPicks value={params.pairs} onChange={(pairs) => set({ pairs })} tr={tr} />
          <RangePick
            value={params.range}
            options={[1, 3, 6, 12, 24, 0]}
            onChange={(range) => set({ range })}
          />
        </>
      }
    >
      <Line weight={3}>
        <Section
          title={`${tr("Base 100 au|Base 100 on")} ${desk.date(from)}${from > wanted ? tr(", premier jour de la plus récente|, first day of the youngest") : ""}`}
        >
          {all.length > 0 && (
            <History
              title="Rendement cumulé, base 100|Cumulative return, base 100"
              curves={known.map((r, i) => ({ name: r.asset.code, series: based(all[i]!, from) }))}
              from={from}
              to={last}
              digits={1}
            />
          )}
        </Section>
      </Line>
      <Line weight={2}>
        <Put
          width={7}
          block={table(
            "Bilan sur la période|Summary over the period",
            "Paire|Pair;Nom|Name:cut@12;Rendement|Return:p1;Par an|Per year:p1;Volatilité|Volatility:r0;Sharpe:n2;Pire baisse|Worst drop:p1;Jours|Days:n0",
          )}
          data={{
            type: "table",
            rows: stats.map((s): Cell[] => [
              s.row.asset.code,
              s.row.asset.name,
              s.total,
              // En dessous de six mois, annualiser n'a pas de sens.
              s.days >= 180 ? s.yearly : null,
              s.risk,
              s.risk && s.days >= 180 ? (mean(s.daily) * YEAR * 100) / s.risk : null,
              s.worst,
              s.days,
              s.row.asset.symbol,
            ]),
          }}
        />
        <Put
          width={4}
          block={matrix(
            "Corrélation des rendements quotidiens|Correlation of daily returns",
            stats.map((s) => s.row.asset.code).join(";") || " ",
            stats.map((s) => s.row.asset.code).join(";") || " ",
            { digits: 2, limit: 1 },
          )}
          data={{
            type: "matrix",
            values: stats.map((a) =>
              stats.map((b) => (a === b ? null : correlation(a.daily, b.daily))),
            ),
          }}
        />
      </Line>
    </PairFrame>
  );
}

const CORR = {
  tab: 0,
  venue: "binance",
  kind: "coins",
  set: "top",
  days: 90,
  a: "ETHUSDT",
  b: "BTCUSDT",
};
const SETS: readonly (readonly [string, Text])[] = [
  ["top", "Les plus échangées|Most traded"],
  ["watch", "Mes listes|My lists"],
];
const WINDOWS = [30, 90, 180, 365] as const;
const WIDE = 24;

function Windows(props: { value: number; onChange: (d: number) => void; tr: (t: Text) => string }) {
  return (
    <span className="segments range" role="group" aria-label={props.tr("Fenêtre|Window")}>
      {WINDOWS.map((d) => (
        <button key={d} aria-pressed={d === props.value} onClick={() => props.onChange(d)}>
          {d} {props.tr("j|d")}
        </button>
      ))}
    </span>
  );
}
/** Mesure glissante entre deux paires, une valeur par jour. */
function rolling(
  a: Base,
  b: Base,
  window: number,
  f: (x: number[], y: number[]) => number | null,
): Series {
  const [x, y] = paired(a, b, 10_000);
  const end = Math.min(a.first + a.closes.length, b.first + b.closes.length) - 1;
  const out: Series = { key: "rolling", days: [], values: [] };
  for (let i = window; i <= x.length; i++) {
    const v = f(x.slice(i - window, i), y.slice(i - window, i));
    if (v === null) continue;
    out.days.push(end - (x.length - i));
    out.values.push(v);
  }
  return out;
}

function useMatrix(bases: ReadonlyMap<string, Base>, names: string, days: number) {
  return useMemo(() => {
    const list = names ? names.split(" ").map((s) => bases.get(s)!) : [];
    return list.map((a) => list.map((b) => (a === b ? null : correlation(...paired(a, b, days)))));
  }, [bases, names, days]);
}

function Correlations(props: PanelProps) {
  const desk = useDesk(props, CORR, {
    tab: [0],
    venue: VENUES,
    kind: Object.keys(CLASSES),
    set: SETS.map(([s]) => s),
    days: WINDOWS,
  });
  const { params, change: set, tr } = desk;
  const watched = useWatched();
  const universe = useUniverse(
    params.set === "watch" ? venuesOf([...watched]) : [params.venue as Venue],
  );
  const rows = universe.rows
    .filter((r) =>
      params.set === "watch"
        ? watched.has(r.asset.symbol)
        : inClass(r.asset, params.kind as ClassId),
    )
    .filter((r): r is Row & { base: Base } => (r.base?.closes.length ?? 0) > 30)
    .sort((a, b) => b.quote.volume - a.quote.volume)
    .slice(0, WIDE);
  const names = rows.map((r) => r.asset.symbol).join(" ");
  const { bases } = universe;
  const values = useMatrix(bases, names, params.days);
  const [a, b] = [bases.get(params.a), bases.get(params.b)];
  const moving = useMemo(
    () => (a && b && a !== b ? rolling(a, b, params.days, correlation) : null),
    [a, b, params.days],
  );
  const averages = values.map((v) => {
    const known = v.filter((c) => c !== null);
    return known.length ? mean(known) : null;
  });
  const codes = rows.map((r) => r.asset.code).join(";") || " ";
  const end = moving?.days.at(-1);
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      note="Corrélation des rendements quotidiens, clôtures de minuit UTC. Une case choisie montre son histoire dessous. Elle décrit le passé et change vite dans une chute.|Correlation of daily returns, midnight UTC closes. A chosen cell shows its history below. It describes the past and changes fast in a fall."
      controls={
        <>
          <span className="segments">
            {SETS.map(([s, name]) => (
              <button key={s} aria-pressed={s === params.set} onClick={() => set({ set: s })}>
                {tr(name)}
              </button>
            ))}
          </span>
          {params.set === "top" && (
            <>
              <VenuePick value={params.venue} onChange={(venue) => set({ venue, kind: "all" })} />
              <ClassPick
                options={classesOf(universe.assets)}
                value={params.kind as ClassId}
                onChange={(kind) => set({ kind })}
              />
            </>
          )}
          <Windows value={params.days} onChange={(days) => set({ days })} tr={tr} />
        </>
      }
    >
      <Line weight={5}>
        <Put
          width={8}
          block={matrix(
            `${tr("Corrélation sur|Correlation over")} ${params.days} ${tr("jours|days")}`,
            codes,
            codes,
            { digits: 2, limit: 1 },
          )}
          data={{ type: "matrix", values }}
          cell={{
            is: (i, k) => rows[i]?.asset.symbol === params.a && rows[k]?.asset.symbol === params.b,
            on: (i, k) => set({ a: rows[i]!.asset.symbol, b: rows[k]!.asset.symbol }),
          }}
        />
        <Put
          width={3}
          block={table(
            "Corrélation moyenne avec les autres|Average correlation with the others",
            "Paire|Pair;Moyenne|Average:n2;Avec le bitcoin|With bitcoin:n2",
          )}
          data={{
            type: "table",
            rows: rows
              .map((r, i): Cell[] => {
                const btc = bases.get("BTCUSDT");
                return [
                  r.asset.code,
                  averages[i] ?? null,
                  btc && btc !== r.base ? correlation(...paired(r.base, btc, params.days)) : null,
                ];
              })
              .sort((x, y) => Number(x[1] ?? 9) - Number(y[1] ?? 9)),
          }}
        />
      </Line>
      <Line weight={2}>
        <Section
          title={`${shortOf(params.a)} × ${shortOf(params.b)} : ${tr("corrélation glissante sur|rolling correlation over")} ${params.days} ${tr("jours|days")}`}
        >
          {moving && end !== undefined && (
            <History
              title="Corrélation glissante|Rolling correlation"
              curves={[{ name: "Corrélation|Correlation", series: moving }]}
              from={moving.days[0]!}
              to={end}
              digits={2}
            />
          )}
        </Section>
      </Line>
    </PairFrame>
  );
}

const REGRESSION = { tab: 0, x: "BTCUSDT", y: "ETHUSDT", days: 180 };

function Regression(props: PanelProps) {
  const desk = useDesk(props, REGRESSION, { tab: [0], days: WINDOWS });
  const { params, change: set, tr, number } = desk;
  const universe = useUniverse(venuesOf([params.x, params.y]));
  const { bases } = universe;
  const [a, b] = [bases.get(params.x), bases.get(params.y)];
  const found = useMemo(() => {
    if (!a || !b || a === b) return null;
    const pair = paired(a, b, params.days).map((v) => v.map((r) => r * 100)) as [
      number[],
      number[],
    ];
    const fit = regress(...pair);
    if (!fit) return null;
    const window = Math.min(60, Math.floor(params.days / 2));
    const beta = rolling(a, b, window, (x, y) => regress(x, y)?.beta ?? null);
    return { pair, fit, window, beta };
  }, [a, b, params.days]);
  const names = [shortOf(params.x), shortOf(params.y)] as const;
  const end = found?.beta.days.at(-1);
  const row = (name: Text, value: number | null, error: number | null = null): Cell[] => [
    name,
    value,
    error,
    value !== null && error ? value / error : null,
  ];
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      note="Moindres carrés sur les rendements quotidiens, en %. t au-delà de 2 : la valeur se distingue de zéro. Durbin-Watson près de 2 : les écarts d'un jour ne disent rien du suivant.|Least squares on daily returns, in %. t beyond 2: the value differs from zero. Durbin-Watson near 2: one day's gap says nothing of the next."
      controls={
        <>
          <span className="dim">{tr("Expliquer|Explain")}</span>
          <SymbolPick
            label={tr("Paire expliquée|Explained pair")}
            value={params.y}
            onChange={(y) => set({ y })}
          />
          <span className="dim">{tr("par|with")}</span>
          <SymbolPick
            label={tr("Paire de référence|Reference pair")}
            value={params.x}
            onChange={(x) => set({ x })}
          />
          <Windows value={params.days} onChange={(days) => set({ days })} tr={tr} />
        </>
      }
    >
      <Line weight={3}>
        <Put
          width={6}
          block={scatter(
            `${names[1]} ${tr("contre|versus")} ${names[0]}, ${tr("rendements quotidiens, %|daily returns, %")}`,
            names[0],
            names[1],
            60,
            2,
          )}
          data={
            found && {
              type: "scatter",
              line: [found.fit.alpha, found.fit.beta],
              cross: [0, 0],
              points: found.pair[0].map((x, i) => ({
                label: `${number(x, 2)} % ; ${number(found.pair[1][i], 2)} %`,
                x,
                y: found.pair[1][i]!,
              })),
            }
          }
        />
        <Put
          width={4}
          block={table(
            found
              ? `${found.fit.count} ${tr("jours|days")} : ${names[1]} = ${number(found.fit.alpha, 2)} ${found.fit.beta < 0 ? "−" : "+"} ${number(Math.abs(found.fit.beta), 2)} × ${names[0]}`
              : "Résultat|Result",
            "Mesure|Measure;Valeur|Value:n3;Erreur type|Standard error:n3;t:n1",
          )}
          data={{
            type: "table",
            rows: found
              ? [
                  row("Bêta|Beta", found.fit.beta, found.fit.betaError),
                  row(
                    "Constante, % par jour|Alpha, % a day",
                    found.fit.alpha,
                    found.fit.alphaError,
                  ),
                  row("R² : part expliquée|R²: explained share", found.fit.r2),
                  row("Écart quotidien restant, %|Remaining daily gap, %", found.fit.residual),
                  row("Durbin-Watson", found.fit.watson),
                ]
              : [],
          }}
        />
      </Line>
      <Line weight={2}>
        <Section
          title={`${tr("Bêta glissant sur|Rolling beta over")} ${found?.window ?? 60} ${tr("jours|days")}`}
        >
          {found && end !== undefined && (
            <History
              title="Bêta glissant|Rolling beta"
              curves={[{ name: "Bêta|Beta", series: found.beta }]}
              from={found.beta.days[0]!}
              to={end}
              digits={2}
            />
          )}
        </Section>
      </Line>
    </PairFrame>
  );
}

export const modules: PanelModule[] = [
  { code: "COMPARE", aliases: ["COMP", "PERFORMANCE"], Panel: Compare, flush: true },
  { code: "CORR", aliases: ["CORRELATION", "BETA"], Panel: Correlations, flush: true },
  { code: "REGRESSION", aliases: ["HRA", "BETAS"], Panel: Regression, flush: true },
];
