import { useMemo } from "react";
import { areaName, bankName, sortAreas } from "../macro/areas";
import { AreaPicks, RangePick, start, Toggles } from "../macro/controls";
import {
  areaOf,
  basket,
  before,
  cross,
  decimals,
  forward,
  G10,
  HORIZON_IDS,
  HORIZONS,
  inDollars,
  moved,
  pip,
  strength,
  strengths,
  usual,
  volatilities,
  volatility,
  worstFall,
  type Horizon,
} from "../macro/currencies";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { at, last, outline, position, realRate, shift, since, today } from "../macro/math";
import { useSource, type Series } from "../macro/source";
import { COUNTRIES, currencyName } from "../globe/countries";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { facts, matrix, plot, table, type Cell } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const PUBLISHED =
  "Cours de midi à New York, publiés par la Fed une fois par semaine pour la semaine écoulée : pas des cours en direct.|Noon rates in New York, published by the Fed once a week for the past week: not live prices.";
/** Trois mois de séances. */
const QUARTER = 63;

function useCurrencies() {
  const source = useSource({ kind: "currencies" });
  const all = useMemo(() => inDollars(source.series), [source]);
  return { source, all, end: all.get("EUR")?.days.at(-1) ?? today() };
}
function HorizonPick(props: {
  desk: { tr: (t: string) => string; params: { horizon: string } };
  onChange: (h: Horizon) => void;
}) {
  const { desk } = props;
  return (
    <span className="segments" role="group" aria-label={desk.tr("Variation sur|Change over")}>
      {HORIZONS.map(([id, name]) => (
        <button
          key={id}
          aria-pressed={id === desk.params.horizon}
          onClick={() => props.onChange(id)}
        >
          {desk.tr(name)}
        </button>
      ))}
    </span>
  );
}
/** Un réglage retenu sous forme de texte, relu parmi les choix permis. */
const horizonOf = (text: string) => HORIZON_IDS.find((h) => h === text) ?? "week";

/** Les cours de la Fed commencent ici en 2017 : dix ans de plus n'apporteraient rien. */
const RANGES = [1, 3, 6, 12, 24, 60, 0];

/* ---------- Paires ---------- */

const PAIRS =
  "EURUSD USDJPY GBPUSD USDCHF AUDUSD USDCAD NZDUSD EURGBP EURJPY EURCHF GBPJPY USDSEK USDNOK USDCNY USDMXN USDBRL USDINR USDKRW USDZAR USDSGD".split(
    " ",
  );
const split = (pair: string): [string, string] => [pair.slice(0, 3), pair.slice(3)];
const FX = {
  tab: 0,
  range: 24,
  horizon: "week",
  pair: "EURUSD",
  shown: ["EURUSD", "USDJPY", "GBPUSD"] as string[],
};
const FX_TABS = ["Tableau|Board", "Comparer|Compare", "Dollar"];
type FxDesk = Desk<typeof FX>;
const isPair = (all: ReadonlyMap<string, Series>, pair: string) =>
  split(pair).every((c) => all.has(c)) && pair.length === 6;

function FxBoard({ desk }: { desk: FxDesk }) {
  const { params, change: save, tr, date, language } = desk;
  const { source, all, end } = useCurrencies();
  const horizon = horizonOf(params.horizon);
  const pair = isPair(all, params.pair) ? params.pair : "EURUSD";
  const [base, quote] = split(pair);
  const chosen = useMemo(() => cross(all, base, quote), [all, base, quote]);
  const table_ = useMemo(
    () => PAIRS.map((p) => ({ pair: p, series: cross(all, ...split(p)) })),
    [all],
  );
  const force = strength(G10.map((c) => moved(all.get(c), horizon, end)));
  const level = last(chosen)?.value ?? null;
  // Une monnaie demandée par la barre de commande peut manquer à la source : cela se dit.
  const absent = `${split(params.pair).join("/")} : la Fed ne cote pas cette monnaie. EUR/USD s'affiche à la place.|${split(params.pair).join("/")}: the Fed does not quote this currency. EUR/USD is shown instead.`;
  const set = (a: string, b: string) => a !== b && save({ pair: usual(a, b).join("") });
  const codes = [...all.keys()].sort((a, b) =>
    currencyName(a, language).localeCompare(currencyName(b, language), language),
  );
  const options = codes.map((c) => [c, `${c} · ${currencyName(c, language)}`] as const);
  return (
    <Frame
      desk={desk}
      tabs={FX_TABS}
      controls={
        <>
          <Pick
            label={tr("Première monnaie|First currency")}
            value={base}
            options={options.filter(([c]) => c !== quote)}
            onChange={(c) => set(c, quote)}
          />
          <Pick
            label={tr("Contre|Against")}
            value={quote}
            options={options.filter(([c]) => c !== base)}
            onChange={(c) => set(base, c)}
          />
          <HorizonPick desk={desk} onChange={(h) => save({ horizon: h })} />
          <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
        </>
      }
      sources={[source]}
      note={pair === params.pair ? PUBLISHED : absent}
    >
      <Line weight={4}>
        <Put
          width={5}
          block={matrix(
            `${tr("Variation de la ligne contre la colonne depuis le|Change of the row against the column since")} ${date(before(horizon, end))}, %`,
            G10.join(";"),
            G10.join(";"),
          )}
          data={{
            type: "matrix",
            values: G10.map((a) =>
              G10.map((b) => (a === b ? null : moved(cross(all, a, b), horizon, end))),
            ),
          }}
          cell={{
            is: (i, k) => usual(G10[i]!, G10[k]!).join("") === pair,
            on: (i, k) => set(G10[i]!, G10[k]!),
          }}
        />
        <Put
          width={3}
          block={plot(
            "Force : variation moyenne contre les neuf autres, %|Strength: average change against the nine others, %",
            "Force|Strength",
            { style: "bars", digits: 2, unit: "%", x: G10.join(";") },
          )}
          data={{ type: "plot", x: G10, values: [force] }}
        />
      </Line>
      <Line weight={5}>
        <Put
          width={5}
          block={table(
            `${tr("Paires, au|Pairs, on")} ${date(end)}`,
            `Paire|Pair;Cours|Rate;${HORIZONS.map(([, name]) => `${name}:p2`).join(";")};Volatilité 3M|3M volatility:r1;Place sur un an|Place over a year:part;Un an|One year:spark`,
          )}
          data={{
            type: "table",
            rows: table_.map(({ pair: p, series }): Cell[] => {
              const now = last(series)?.value ?? null;
              return [
                p,
                now === null ? null : desk.number(now, decimals(now)),
                ...HORIZON_IDS.map((h) => moved(series, h, end)),
                volatility(series, QUARTER),
                position(series, 12),
                outline(series, 12),
              ];
            }),
          }}
          pick={{ is: (r) => r[0] === pair, on: (r) => save({ pair: String(r[0]) }) }}
        />
        <Section
          width={4}
          title={`${pair} : ${tr("un|one")} ${currencyName(base, language)} ${tr("en|in")} ${currencyName(quote, language)}`}
        >
          <History
            title={pair}
            curves={[{ name: pair, series: chosen }]}
            from={start(params.range, end, chosen.days[0] ?? end - 1)}
            to={end}
            digits={level === null ? 4 : decimals(level)}
          />
        </Section>
      </Line>
    </Frame>
  );
}
function FxCompare({ desk }: { desk: FxDesk }) {
  const { params, change: save, tr } = desk;
  const { source, all, end } = useCurrencies();
  const curves = useMemo(
    () =>
      params.shown
        .filter((p) => isPair(all, p))
        .map((p) => ({ name: p, series: cross(all, ...split(p)) })),
    [all, params.shown],
  );
  const wide = useMemo(
    () => curves.map((c) => ({ name: c.name, series: volatilities(c.series, QUARTER) })),
    [curves],
  );
  const from = start(params.range, end, all.get("EUR")?.days[0] ?? end - 1);
  return (
    <Frame
      desk={desk}
      tabs={FX_TABS}
      controls={
        <>
          <Toggles
            options={PAIRS}
            value={params.shown}
            label={(p) => p}
            onChange={(shown) => save({ shown })}
          />
          <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
        </>
      }
      sources={[source]}
      note={PUBLISHED}
    >
      <Line weight={3}>
        <Section title="Cours, base 100 au début de la période|Rate, base 100 at the start of the period">
          <History title="Cours|Rate" curves={curves} from={from} to={end} rebased />
        </Section>
      </Line>
      <Line weight={2}>
        <Section
          title={tr(
            "Volatilité des trois derniers mois, annualisée, %|Volatility over the last three months, annualised, %",
          )}
        >
          <History
            title="Volatilité|Volatility"
            curves={wide}
            from={from}
            to={end}
            digits={1}
            unit="%"
          />
        </Section>
      </Line>
    </Frame>
  );
}
function FxDollar({ desk }: { desk: FxDesk }) {
  const { params, change: save, tr, language } = desk;
  const { source, all, end } = useCurrencies();
  const effective = useSource({ kind: "effective" });
  const [broad, major] = [source.series.get("broad"), source.series.get("major")];
  const real = effective.series.get("R|US");
  const from = (s: Series | undefined, to: number) => start(params.range, to, s?.days[0] ?? to - 1);
  const others = [...all.keys()].filter((c) => c !== "USD");
  const last_ = effective.last ?? end;
  return (
    <Frame
      desk={desk}
      tabs={FX_TABS}
      controls={
        <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
      }
      sources={[source, effective]}
      note="Indice large : dollar contre 26 monnaies, pondéré par les échanges commerciaux. Une baisse en bas de tableau est une hausse du dollar.|Broad index: the dollar against 26 currencies, weighted by trade. A fall in the table is a rise of the dollar."
    >
      <Line weight={4}>
        <Section width={3} title="Indices du dollar de la Fed|The Fed's dollar indexes">
          <History
            title="Dollar"
            curves={[
              { name: "Indice large|Broad index", series: broad },
              { name: "Économies avancées|Advanced economies", series: major },
            ]}
            from={from(broad, end)}
            to={end}
          />
        </Section>
        <Section
          width={2}
          title="Dollar réel, corrigé des prix, indice BRI|Real dollar, adjusted for prices, BIS index"
        >
          <History
            title="Dollar réel|Real dollar"
            curves={[{ name: "Dollar réel|Real dollar", series: real }]}
            from={from(real, last_)}
            to={last_}
          />
        </Section>
      </Line>
      <Line weight={5}>
        <Put
          block={table(
            "Chaque monnaie contre le dollar|Each currency against the dollar",
            `Monnaie|Currency;Code;${tr("Pour un dollar|Per dollar")};${HORIZONS.map(([, name]) => `${name}:p2`).join(";")};Volatilité 3M|3M volatility:r1;Place sur un an|Place over a year:part;Cinq ans|Five years:spark`,
          )}
          data={{
            type: "table",
            rows: others.map((c): Cell[] => {
              const s = all.get(c)!;
              const rate = 1 / last(s)!.value;
              return [
                currencyName(c, language),
                c,
                desk.number(rate, decimals(rate)),
                ...HORIZON_IDS.map((h) => moved(s, h, end)),
                volatility(s, QUARTER),
                position(s, 12),
                outline(s, 60),
              ];
            }),
          }}
        />
      </Line>
    </Frame>
  );
}
function Fx(props: PanelProps) {
  const desk = useDesk(props, FX, { tab: [0, 1, 2], range: RANGES, horizon: HORIZON_IDS });
  if (desk.params.tab === 1) return <FxCompare desk={desk} />;
  if (desk.params.tab === 2) return <FxDollar desk={desk} />;
  return <FxBoard desk={desk} />;
}

/* ---------- Taux croisés ---------- */

const CROSS = { tab: 0, horizon: "day", base: "EUR", quote: "USD", range: 12 };
const CROSS_TABS = ["Dix monnaies|Ten currencies", "Toutes|All"];
function Crosses(props: PanelProps) {
  const desk = useDesk(props, CROSS, { tab: [0, 1], range: RANGES, horizon: HORIZON_IDS });
  const { params, change: save, tr, date, number, language } = desk;
  const { source, all, end } = useCurrencies();
  const horizon = horizonOf(params.horizon);
  const codes = params.tab ? [...G10, ...[...all.keys()].filter((c) => !G10.includes(c))] : G10;
  const known = (c: string, other: string) => (all.has(c) ? c : other);
  const [base, quote] = [known(params.base, "EUR"), known(params.quote, "USD")];
  const chosen = useMemo(() => cross(all, base, quote), [all, base, quote]);
  const rates = codes.map((a) =>
    codes.map((b) => {
      const [x, y] = [last(all.get(a)), last(all.get(b))];
      return a === b || !x || !y ? null : x.value / y.value;
    }),
  );
  const cell = {
    is: (i: number, k: number) => codes[i] === base && codes[k] === quote,
    on: (i: number, k: number) => save({ base: codes[i]!, quote: codes[k]! }),
  };
  const level = last(chosen)?.value ?? null;
  const digits = level === null ? 4 : decimals(level);
  const year = since(chosen, shift(end, -12)).values;
  return (
    <Frame
      desk={desk}
      tabs={CROSS_TABS}
      controls={
        <>
          <button
            title={tr("Inverser la paire|Swap the pair")}
            onClick={() => save({ base: quote, quote: base })}
          >
            {base} ⇄ {quote}
          </button>
          <HorizonPick desk={desk} onChange={(h) => save({ horizon: h })} />
          <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
        </>
      }
      sources={[source]}
      note={PUBLISHED}
    >
      <Line weight={4}>
        <Section
          title={`${tr("Une unité de la ligne vaut… de la colonne, au|One unit of the row is worth… of the column, on")} ${date(end)}`}
        >
          <Rates codes={codes} values={rates} cell={cell} number={number} />
        </Section>
      </Line>
      <Line weight={4}>
        <Put
          width={3}
          block={matrix(
            `${tr("Variation depuis le|Change since")} ${date(before(horizon, end))}, %`,
            codes.join(";"),
            codes.join(";"),
          )}
          data={{
            type: "matrix",
            values: codes.map((a) =>
              codes.map((b) => (a === b ? null : moved(cross(all, a, b), horizon, end))),
            ),
          }}
          cell={cell}
        />
        <div className="column" style={{ flexGrow: 2 }}>
          <Section
            title={`${base}${quote} : ${currencyName(base, language)} / ${currencyName(quote, language)}`}
          >
            <History
              title={`${base}${quote}`}
              curves={[{ name: `${base}${quote}`, series: chosen }]}
              from={start(params.range, end, chosen.days[0] ?? end - 1)}
              to={end}
              digits={digits}
            />
          </Section>
          <Put
            fixed
            block={facts(
              "Sur un an|Over a year",
              `Dernier|Last:n${digits};Plus haut|High:n${digits};Plus bas|Low:n${digits};Volatilité 3M|3M volatility:r1`,
            )}
            data={{
              type: "facts",
              values: [level, Math.max(...year), Math.min(...year), volatility(chosen, QUARTER)],
            }}
          />
        </div>
      </Line>
    </Frame>
  );
}
/** Cours croisés : chaque case garde cinq chiffres utiles, du yen à la livre. */
function Rates(props: {
  codes: readonly string[];
  values: (number | null)[][];
  cell: { is: (i: number, k: number) => boolean; on: (i: number, k: number) => void };
  number: (v: number | null, digits?: number) => string;
}) {
  const { codes, values, cell, number } = props;
  return (
    <div className="scroll">
      <table className="matrix">
        <thead>
          <tr>
            <th />
            {codes.map((c) => (
              <th key={c} className="num">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {codes.map((a, i) => (
            <tr key={a}>
              <th scope="row">{a}</th>
              {codes.map((b, k) => {
                const v = values[i]?.[k] ?? null;
                return v === null ? (
                  <td key={b} className="num dim">
                    –
                  </td>
                ) : (
                  <td
                    key={b}
                    className="num"
                    data-choice
                    aria-selected={cell.is(i, k)}
                    onClick={() => cell.on(i, k)}
                  >
                    {number(v, decimals(v))}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- Force des devises ---------- */

const FORCE = {
  horizon: "1",
  range: 12,
  shown: ["USD", "EUR", "JPY", "GBP"] as string[],
};
function Strength(props: PanelProps) {
  const desk = useDesk(props, FORCE, { range: RANGES, horizon: HORIZON_IDS });
  const { params, change: save, tr, date, language } = desk;
  const { source, all, end } = useCurrencies();
  const horizon = horizonOf(params.horizon);
  const by = HORIZON_IDS.map((h) => strength(G10.map((c) => moved(all.get(c), h, end))));
  const now = by[HORIZON_IDS.indexOf(horizon)]!;
  const order = G10.map((_, i) => i).sort((a, b) => (now[b] ?? 0) - (now[a] ?? 0));
  const time = useMemo(() => strengths(all, G10), [all]);
  const chosen = params.shown.filter((c) => G10.includes(c));
  return (
    <Frame
      desk={{ ...desk, params: {}, change: () => undefined }}
      controls={
        <>
          <Toggles
            options={G10}
            value={chosen}
            label={(c) => c}
            onChange={(shown) => save({ shown })}
          />
          <HorizonPick desk={desk} onChange={(h) => save({ horizon: h })} />
          <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
        </>
      }
      sources={[source]}
      note={`${tr("Force : variation moyenne d'une monnaie contre les neuf autres.|Strength: average change of a currency against the nine others.")} ${tr(PUBLISHED)}`}
    >
      <Line weight={3}>
        <Put
          width={2}
          block={plot(
            `${tr("Force depuis le|Strength since")} ${date(before(horizon, end))}, %`,
            "Force|Strength",
            { style: "bars", digits: 2, unit: "%", x: order.map((i) => G10[i]!).join(";") },
          )}
          data={{
            type: "plot",
            x: order.map((i) => G10[i]!),
            values: [order.map((i) => now[i] ?? null)],
          }}
        />
        <Put
          width={3}
          block={table(
            "Force contre les neuf autres, %|Strength against the nine others, %",
            `Monnaie|Currency;Code;${HORIZONS.map(([, name]) => `${name}:p2`).join(";")};Un an|One year:spark`,
          )}
          data={{
            type: "table",
            rows: order.map((i): Cell[] => [
              currencyName(G10[i]!, language),
              G10[i]!,
              ...by.map((list) => list[i] ?? null),
              outline(time.get(G10[i]!), 12),
            ]),
          }}
        />
      </Line>
      <Line weight={3}>
        <Section title="Force dans le temps, base 100 au début de la période|Strength over time, base 100 at the start of the period">
          <History
            title="Force|Strength"
            curves={chosen.map((c) => ({ name: c, series: time.get(c) }))}
            from={start(params.range, end, time.get("USD")?.days[0] ?? end - 1)}
            to={end}
            rebased
          />
        </Section>
      </Line>
    </Frame>
  );
}

/* ---------- Portage et termes ---------- */

const CARRY = { range: 60, pair: "USDJPY" };
const CARRY_PAIRS =
  "EURUSD USDJPY GBPUSD USDCHF AUDUSD USDCAD NZDUSD EURJPY GBPJPY AUDJPY USDSEK USDNOK USDCNY USDMXN USDBRL USDINR USDZAR".split(
    " ",
  );
const TERMS = [
  [1 / 12, "1M"],
  [3 / 12, "3M"],
  [6 / 12, "6M"],
  [1, "1A|1Y"],
] as const;
function Carry(props: PanelProps) {
  const desk = useDesk(props, CARRY, { range: RANGES, pair: CARRY_PAIRS });
  const { params, change: save, tr, number, language } = desk;
  const { source, all, end } = useCurrencies();
  const policy = useSource({ kind: "policy" });
  const rate = (c: string) => policy.series.get(areaOf(c) ?? "");
  const level = (c: string) => last(rate(c))?.value ?? null;
  const gap = (a: string, b: string) => {
    const [x, y] = [level(a), level(b)];
    return x === null || y === null ? null : x - y;
  };
  const best = useMemo(
    () => basket(all, (c) => policy.series.get(areaOf(c) ?? ""), G10, 3),
    [all, policy],
  );
  const [base, quote] = split(params.pair);
  const difference = useMemo(() => {
    const [a, b] = [rate(base), rate(quote)];
    if (!a || !b) return undefined;
    const days = [...new Set([...a.days, ...b.days])].sort((x, y) => x - y);
    const both = days.filter((d) => at(a, d) !== null && at(b, d) !== null);
    return {
      key: params.pair,
      days: both,
      values: both.map((d) => at(a, d)! - at(b, d)!),
    } satisfies Series;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [policy, params.pair]);
  const chosen = useMemo(() => cross(all, base, quote), [all, base, quote]);
  const from = start(params.range, end, chosen.days[0] ?? end - 1);
  const names = (list: readonly string[] | undefined) => (list ?? []).join(", ") || "–";
  const ordered = [...G10].sort((a, b) => (level(b) ?? 0) - (level(a) ?? 0));
  return (
    <Frame
      desk={{ ...desk, params: {}, change: () => undefined }}
      controls={
        <RangePick value={params.range} options={RANGES} onChange={(range) => save({ range })} />
      }
      sources={[source, policy]}
      needed={[source, policy]}
      estimated="termes et panier|forwards and basket"
      note="Portage : taux directeur de la monnaie achetée moins celui de la monnaie vendue. Les points de terme découlent de ces taux et du dernier cours ; ceux du marché diffèrent.|Carry: policy rate of the bought currency minus that of the sold one. Forward points follow from these rates and the latest price; market ones differ."
    >
      <Line weight={4}>
        <Put
          width={3}
          block={matrix(
            "Portage : acheter la ligne, vendre la colonne, % par an|Carry: buy the row, sell the column, % a year",
            ordered.join(";"),
            ordered.join(";"),
          )}
          data={{
            type: "matrix",
            values: ordered.map((a) => ordered.map((b) => (a === b ? null : gap(a, b)))),
          }}
        />
        <Put
          width={5}
          block={table(
            "Portage et points de terme|Carry and forward points",
            `Paire|Pair;Cours|Rate;Portage|Carry:p2;${tr("Volatilité 3M|3M volatility")}:r1;${tr("Portage / volatilité|Carry / volatility")}:c2;${TERMS.map(([, name]) => `${tr("Points|Points")} ${tr(name)}:c1`).join(";")}`,
          )}
          data={{
            type: "table",
            rows: CARRY_PAIRS.map((p): Cell[] => {
              const [a, b] = split(p);
              const s = cross(all, a, b);
              const spot = last(s)?.value ?? null;
              const [x, y] = [level(a), level(b)];
              const carry = gap(a, b);
              const wide = volatility(s, QUARTER);
              return [
                p,
                spot === null ? null : number(spot, decimals(spot)),
                carry,
                wide,
                carry === null || !wide ? null : carry / wide,
                ...TERMS.map(([years]) =>
                  spot === null || x === null || y === null
                    ? null
                    : (forward(spot, x, y, years) - spot) / pip(spot),
                ),
              ];
            }),
          }}
          pick={{ is: (r) => r[0] === params.pair, on: (r) => save({ pair: String(r[0]) }) }}
        />
      </Line>
      <Line weight={3}>
        <Section
          title={`${params.pair} : ${tr("écart de taux directeurs, %|policy rate gap, %")} (${[base, quote].map((c) => bankName(areaOf(c) ?? "", language)).join(" − ")})`}
        >
          <History
            title="Écart de taux|Rate gap"
            curves={[{ name: params.pair, series: difference, step: true }]}
            from={from}
            to={end}
            unit="%"
            zero
          />
        </Section>
        <Section title={`${params.pair} : ${tr("cours|rate")}`}>
          <History
            title={params.pair}
            curves={[{ name: params.pair, series: chosen }]}
            from={from}
            to={end}
            digits={decimals(last(chosen)?.value ?? 1)}
          />
        </Section>
        <div className="column">
          <Put
            fixed
            block={facts(
              `${tr("Panier de portage, achats :|Carry basket, bought:")} ${names(best?.bought)} ; ${tr("ventes :|sold:")} ${names(best?.sold)}`,
              "Depuis 2017|Since 2017:p1;Un an|One year:p1;Pire baisse|Worst fall:p1",
            )}
            data={{
              type: "facts",
              values: best
                ? [
                    last(best.series)!.value - 100,
                    moved(best.series, "12", end),
                    worstFall(best.series),
                  ]
                : [null, null, null],
            }}
          />
          <Section title="Valeur du panier, 100 en 2017|Basket value, 100 in 2017">
            <History
              title="Panier de portage|Carry basket"
              curves={[{ name: "Panier|Basket", series: best?.series }]}
              from={start(params.range, end, best?.series.days[0] ?? end - 1)}
              to={end}
              digits={1}
            />
          </Section>
        </div>
      </Line>
    </Frame>
  );
}

/* ---------- Juste valeur ---------- */

const PARITY = {
  tab: 0,
  range: 0,
  country: "JP",
  compared: ["US", "XM", "JP", "CH"] as string[],
};
const PARITY_TABS = ["Écart à la juste valeur|Gap to fair value", "Comparer|Compare"];
function Parity(props: PanelProps) {
  const desk = useDesk(props, PARITY, { tab: [0, 1], range: RANGES });
  const { params, change: save, tr, language, number } = desk;
  const { source, all, end } = useCurrencies();
  const effective = useSource({ kind: "effective" });
  const parity = useSource({ kind: "world", indicator: "PA.NUS.PPP" });
  const policy = useSource({ kind: "policy" });
  const prices = useSource({ kind: "prices" });
  const latest = effective.last ?? end;
  const range = (
    <RangePick value={params.range} options={RANGES} onChange={(r) => save({ range: r })} />
  );
  const sources = [parity, source, effective, policy, prices];
  const note =
    "Parité : taux de change auquel un même panier coûte autant qu'aux États-Unis (Banque mondiale). Un pays pauvre est presque toujours sous sa parité : comparez des pays de niveau proche.|Parity: exchange rate at which the same basket costs as much as in the US (World Bank). A poor country is almost always below its parity: compare countries of similar income.";
  if (params.tab === 1) {
    const codes = sortAreas(
      [...effective.series.keys()].filter((k) => k.startsWith("R|")).map((k) => k.slice(2)),
      language,
    );
    const chosen = params.compared.length ? params.compared : PARITY.compared;
    const curves = chosen.map((c) => ({
      name: areaName(c, language),
      series: effective.series.get(`R|${c}`),
    }));
    return (
      <Frame
        desk={desk}
        tabs={PARITY_TABS}
        controls={
          <>
            <AreaPicks
              value={chosen}
              options={codes}
              language={language}
              onChange={(compared) => save({ compared })}
            />
            {range}
          </>
        }
        sources={[effective]}
        note="Change effectif réel : monnaie contre celles des partenaires commerciaux, corrigée des prix. Au-dessus de sa moyenne, elle est chère.|Real effective rate: a currency against those of its trading partners, adjusted for prices. Above its average, it is expensive."
      >
        <Line>
          <Section title="Change effectif réel, 2020 = 100|Real effective exchange rate, 2020 = 100">
            <History
              title="Change effectif réel|Real effective exchange rate"
              curves={curves}
              from={start(params.range, latest, curves[0]?.series?.days[0] ?? latest - 1)}
              to={latest}
              digits={1}
            />
          </Section>
        </Line>
      </Frame>
    );
  }
  const real = (code: string) =>
    last(realRate(policy.series.get(code), prices.series.get(code)))?.value ?? null;
  const american = real("US");
  const rows = COUNTRIES.flatMap(({ code, currency }) => {
    const [ppp, rate] = [last(parity.series.get(code)), last(all.get(currency))];
    if (!ppp || !rate || code === "US" || ppp.day < latest - 900) return [];
    if (!effective.series.has(`R|${code}`)) return [];
    return [{ code, currency, ppp: ppp.value, gap: (ppp.value * rate.value - 1) * 100 }];
  }).sort((a, b) => b.gap - a.gap);
  const names = new Map(rows.map((r) => [areaName(r.code, language), r.code]));
  const found = rows.some((r) => r.code === params.country);
  const chosen = found ? params.country : "JP";
  const absent = `${areaName(params.country, "fr")} : parité ou cours du dollar non publié. Le Japon s'affiche à la place.|${areaName(params.country, "en")}: parity or dollar rate not published. Japan is shown instead.`;
  const mine = effective.series.get(`R|${chosen}`);
  /** Écart de l'indice à sa moyenne des dix dernières années. */
  const away = (code: string) => {
    const s = effective.series.get(`R|${code}`);
    const now = last(s);
    if (!s || !now) return null;
    const { values } = since(s, shift(now.day, -120));
    return (now.value / (values.reduce((n, v) => n + v, 0) / values.length) - 1) * 100;
  };
  const bars = rows.filter((r) => !["LK", "VE"].includes(r.code)).slice(0, 60);
  return (
    <Frame
      desk={desk}
      tabs={PARITY_TABS}
      controls={range}
      sources={sources}
      needed={[parity, source, effective]}
      note={found ? note : absent}
    >
      <Line weight={3}>
        <Put
          block={plot(
            "Monnaie chère (+) ou bon marché (−) face au dollar, selon la parité, %|Expensive (+) or cheap (−) against the dollar, by parity, %",
            "Écart|Gap",
            { style: "bars", digits: 0, unit: "%", x: bars.map((r) => r.code).join(";") },
          )}
          data={{ type: "plot", x: bars.map((r) => r.code), values: [bars.map((r) => r.gap)] }}
        />
      </Line>
      <Line weight={4}>
        <Put
          width={5}
          block={table(
            "Trois mesures|Three measures",
            "Pays|Country;Monnaie|Currency;Pour un dollar|Per dollar;Parité|Parity;Écart à la parité|Gap to parity:p1;Change réel contre dix ans|Real rate vs ten years:p1;Taux réel contre États-Unis, pts|Real rate vs US, pts:c1;Dix ans|Ten years:spark",
          )}
          data={{
            type: "table",
            rows: rows.map((r): Cell[] => {
              const rate = 1 / last(all.get(r.currency))!.value;
              const zone = r.currency === "EUR" ? "XM" : r.code;
              const [a, b] = [
                last(realRate(policy.series.get(zone), prices.series.get(r.code)))?.value ?? null,
                american,
              ];
              return [
                areaName(r.code, language),
                r.currency,
                number(rate, decimals(rate)),
                number(r.ppp, decimals(r.ppp)),
                r.gap,
                away(r.code),
                a === null || b === null ? null : a - b,
                outline(effective.series.get(`R|${r.code}`), 120),
              ];
            }),
          }}
          pick={{
            is: (r) => names.get(String(r[0])) === chosen,
            on: (r) => save({ country: names.get(String(r[0])) ?? "JP" }),
          }}
        />
        <Section
          width={3}
          title={`${areaName(chosen, language)} : ${tr("change effectif réel, 2020 = 100|real effective rate, 2020 = 100")}`}
        >
          <History
            title="Change effectif réel|Real effective exchange rate"
            curves={[{ name: areaName(chosen, language), series: mine }]}
            from={start(params.range, latest, mine?.days[0] ?? latest - 1)}
            to={latest}
            digits={1}
          />
        </Section>
      </Line>
    </Frame>
  );
}
/** Monnaie d'un pays, contre le dollar ou, pour les États-Unis, contre l'euro. */
const pairOf = (country: string) => {
  const currency = COUNTRIES.find((c) => c.code === country)?.currency ?? "EUR";
  return usual(currency === "USD" ? "EUR" : currency, "USD").join("");
};
export const modules: PanelModule[] = [
  {
    ...{ code: "FX", aliases: ["DEVISES", "FOREX"], Panel: Fx, flush: true },
    country: (country) => ({ tab: 0, pair: pairOf(country) }),
  },
  { code: "CROISES", aliases: ["FXC", "CROSS"], Panel: Crosses, flush: true },
  { code: "FORCEFX", aliases: ["WCRS", "CLASSEMENT"], Panel: Strength, flush: true },
  { code: "PORTAGE", aliases: ["FRD", "CARRY", "FORWARDS"], Panel: Carry, flush: true },
  {
    ...{ code: "PARITES", aliases: ["REER", "PPA"], Panel: Parity, flush: true },
    country: (country) => ({ tab: 0, country }),
  },
];
