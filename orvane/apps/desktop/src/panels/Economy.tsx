import { useMemo } from "react";
import { areaName, bankName, current, MAJORS, policyArea, sortAreas } from "../macro/areas";
import { AreaPicks, Picks, RangePick, RANGES, start } from "../macro/controls";
import { RECESSIONS } from "../macro/cycle";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { ITEMS, pace, paces, recent } from "../macro/labor";
import {
  at,
  change,
  exact,
  last,
  outline,
  realRate,
  shift,
  since,
  today,
  yearOf,
} from "../macro/math";
import { YEARLY } from "../macro/measures";
import { useSource, useSources, type Series, type Source } from "../macro/source";
import { COUNTRIES } from "../globe/countries";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { facts, matrix, plot, table, type Cell } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

/* ---------- Inflation ---------- */

const PRICES = {
  tab: 0,
  range: 120,
  country: "US",
  compared: ["US", "XM", "GB", "JP"] as string[],
  items: ["CUUR0000SA0", "CUUR0000SA0L1E", "CUUR0000SAH1", "CUUR0000SAF1"] as string[],
};
const PRICE_TABS = [
  "Monde|World",
  "Comparer|Compare",
  "États-Unis, par poste|United States, by item",
];
type PriceDesk = Desk<typeof PRICES>;
const PRICE_COLUMNS =
  "Zone|Area;Inflation:r1;Mois|Month;1 mois, pts|1 month, pts:c1;3 mois|3 months:c1;12 mois|12 months:c1;Plus haut, 10 ans|10-year high:r1;Taux réel|Real rate:n1;10 ans|10 years:spark";

function usePrices() {
  const prices = useSource({ kind: "prices" });
  const policy = useSource({ kind: "policy" });
  /** Dernier mois publié, puis fin des courbes : le taux directeur est connu plus tard. */
  const latest = prices.last ?? today();
  return { prices, policy, latest, end: Math.max(latest, policy.last ?? latest) };
}
function PriceWorld({ desk }: { desk: PriceDesk }) {
  const { params, change: save, tr, month, language } = desk;
  const { prices, policy, latest, end } = usePrices();
  const codes = sortAreas(current(prices, "", 400), language);
  const names = new Map(codes.map((c) => [areaName(c, language), c]));
  const chosen = codes.includes(params.country) ? params.country : "US";
  const mine = prices.series.get(chosen);
  const rate = policy.series.get(policyArea(chosen));
  const majors = MAJORS.filter((c) => codes.includes(c));
  const months = Array.from({ length: 12 }, (_, i) => shift(latest, i - 11));
  return (
    <Frame
      desk={desk}
      tabs={PRICE_TABS}
      controls={<RangePick value={params.range} onChange={(range) => save({ range })} />}
      sources={[prices, policy]}
      note="Hausse des prix à la consommation sur un an, réunie par la BRI. Taux réel : taux directeur moins cette inflation.|Consumer prices over a year, gathered by the BIS. Real rate: policy rate minus this inflation."
    >
      <Line>
        <Put
          width={6}
          block={table("Inflation par pays|Inflation by country", PRICE_COLUMNS)}
          data={{
            type: "table",
            rows: codes.map((c): Cell[] => {
              const s = prices.series.get(c)!;
              const level = last(s)!;
              const real = last(realRate(policy.series.get(policyArea(c)), s));
              return [
                areaName(c, language),
                level.value,
                month(level.day),
                change(s, 1),
                change(s, 3),
                change(s, 12),
                Math.max(...since(s, shift(level.day, -120)).values),
                real?.value ?? null,
                outline(s, 120),
              ];
            }),
          }}
          pick={{
            is: (r) => names.get(String(r[0])) === chosen,
            on: (r) => save({ country: names.get(String(r[0])) ?? "US" }),
          }}
        />
        <div className="column" style={{ flexGrow: 5 }}>
          <Section title={`${areaName(chosen, language)}, %`}>
            <History
              title="Inflation et taux directeur|Inflation and policy rate"
              curves={[
                { name: "Inflation sur un an|Yearly inflation", series: mine },
                {
                  name: `${tr("Taux directeur|Policy rate")} (${bankName(policyArea(chosen), language)})`,
                  series: rate,
                  step: true,
                },
              ]}
              from={start(params.range, end, mine?.days[0] ?? end - 1)}
              to={end}
              unit="%"
            />
          </Section>
          <Put
            block={matrix(
              "Douze derniers mois, %|Last twelve months, %",
              majors.map((c) => areaName(c, language)).join(";"),
              months.map((d) => month(d).slice(0, 2)).join(";"),
              { scale: "plain", digits: 1 },
            )}
            data={{
              type: "matrix",
              values: majors.map((c) => {
                const s = prices.series.get(c);
                // Un trimestre publié vaut pour ses mois ; un mois pas encore publié reste vide.
                return months.map((d) => (s && d <= last(s)!.day ? at(s, d) : null));
              }),
            }}
          />
        </div>
      </Line>
    </Frame>
  );
}
function PriceCompare({ desk }: { desk: PriceDesk }) {
  const { params, change: save, tr, language } = desk;
  const { prices, policy, end } = usePrices();
  const codes = sortAreas(current(prices, "", 400), language);
  const chosen = params.compared.length ? params.compared : PRICES.compared;
  const curves = chosen.map((c) => ({ name: areaName(c, language), series: prices.series.get(c) }));
  const real = useMemo(
    () =>
      chosen.map((c) => ({
        name: areaName(c, language),
        series: realRate(policy.series.get(policyArea(c)), prices.series.get(c)),
      })),
    [chosen, language, policy, prices],
  );
  const from = start(
    params.range,
    end,
    Math.min(end - 1, ...curves.map((c) => c.series?.days[0] ?? end)),
  );
  return (
    <Frame
      desk={desk}
      tabs={PRICE_TABS}
      controls={
        <>
          <AreaPicks
            value={chosen}
            options={codes}
            language={language}
            onChange={(compared) => save({ compared })}
          />
          <RangePick value={params.range} onChange={(range) => save({ range })} />
        </>
      }
      sources={[prices, policy]}
    >
      <Line weight={3}>
        <Section title="Inflation sur un an, %|Yearly inflation, %">
          <History title={tr("Inflation")} curves={curves} from={from} to={end} unit="%" />
        </Section>
      </Line>
      <Line weight={2}>
        <Section title="Taux directeur moins inflation, %|Policy rate minus inflation, %">
          <History title="Taux réel|Real rate" curves={real} from={from} to={end} unit="%" />
        </Section>
      </Line>
    </Frame>
  );
}
/** Indices corrigés des saisons : les seuls dont la variation d'un mois à l'autre a un sens. */
const [ALL, CORE] = ["CUSR0000SA0", "CUSR0000SA0L1E"];
/** Prix à la production, demande finale. */
const FACTORY = "WPUFD4";
/** Le BLS ne remet que dix ans à la fois : les hausses sur un an commencent en 2018. */
const ITEM_RANGES = [12, 24, 60, 0];
function PriceItems({ desk }: { desk: PriceDesk }) {
  const { params, change: save, tr, month, number } = desk;
  const labor = useSource({ kind: "labor" });
  const lines = useMemo(
    () =>
      [...ITEMS, [FACTORY, "Prix à la production|Producer prices"] as const].map(([key, name]) => ({
        ...{ key, name, series: paces(labor.series.get(key)) },
      })),
    [labor],
  );
  const get = (key: string) => lines.find((l) => l.key === key)?.series;
  const end = last(get("CUUR0000SA0"))?.day ?? today();
  const range = ITEM_RANGES.includes(params.range) ? params.range : 0;
  const names = lines.map((l) => [l.key, tr(l.name)] as const);
  const wanted = params.items.filter((k) => names.some(([key]) => key === k));
  const chosen = wanted.length ? wanted : PRICES.items;
  const [all, core] = [labor.series.get(ALL), labor.series.get(CORE)];
  const [monthly, underlying] = [paces(all, 1), paces(core, 1)];
  const bars = recent(underlying, last(core)?.day ?? end, 24);
  const ranked = lines
    .filter((l) => l.key !== FACTORY && last(l.series))
    .sort((a, b) => last(b.series)!.value - last(a.series)!.value);
  const ends = [0, ...ranked.map((l) => last(l.series)!.value)];
  const [low, high] = [Math.min(...ends), Math.max(...ends)];
  /** Place d'une valeur sur la largeur, de 0 à 100. */
  const place = (v: number) => ((v - low) / (high - low || 1)) * 100;
  return (
    <Frame
      desk={desk}
      tabs={PRICE_TABS}
      controls={
        <>
          <Picks value={chosen} options={names} onChange={(items) => save({ items })} />
          <RangePick value={range} options={ITEM_RANGES} onChange={(r) => save({ range: r })} />
        </>
      }
      sources={[labor]}
      note="Chiffres du BLS. Sur un an : indices bruts. Sur un mois et en rythme annuel : indices corrigés des saisons. Octobre 2025 n'a jamais paru : aucune variation ne s'y appuie.|BLS figures. Over a year: unadjusted indexes. Over a month and annualised: seasonally adjusted indexes. October 2025 was never published: no change relies on it."
    >
      <Line fixed>
        <Put
          block={facts(
            `${tr("États-Unis,|United States,")} ${month(end)}`,
            "Inflation sur un an|Inflation over a year:r1;Hors énergie et alimentation|Excluding food and energy:r1;Sur un mois|Over a month:p2;Sous-jacente, un mois|Core, one month:p2;Sous-jacente, 3 mois annualisés|Core, 3 months annualised:r1;Sous-jacente, 6 mois annualisés|Core, 6 months annualised:r1;Prix à la production, un an|Producer prices, one year:r1",
          )}
          data={{
            type: "facts",
            values: [
              last(get("CUUR0000SA0"))?.value ?? null,
              last(get("CUUR0000SA0L1E"))?.value ?? null,
              last(monthly)?.value ?? null,
              last(underlying)?.value ?? null,
              pace(core, 3, { annual: true }),
              pace(core, 6, { annual: true }),
              last(get(FACTORY))?.value ?? null,
            ],
          }}
        />
      </Line>
      <Line weight={4}>
        <Section width={3} title="Hausse sur un an, %|Rise over a year, %">
          <History
            title="Hausse sur un an|Rise over a year"
            curves={chosen.map((key) => ({
              name: lines.find((l) => l.key === key)!.name,
              series: get(key),
            }))}
            from={start(range, end, get("CUUR0000SA0")?.days[0] ?? end - 1)}
            to={end}
            digits={1}
            unit="%"
            zero
            bands={RECESSIONS}
          />
        </Section>
        <Put
          width={2}
          block={plot(
            "Hausse d'un mois sur l'autre, %|Month-on-month rise, %",
            "Ensemble|All items;Hors énergie et alimentation|Excluding food and energy",
            { style: "bars", digits: 2, unit: "%" },
          )}
          data={{
            type: "plot",
            x: bars.map((b) => month(b.day)),
            values: [bars.map((b) => exact(monthly, b.day)), bars.map((b) => b.value)],
          }}
        />
      </Line>
      <Line weight={4}>
        <Put
          width={3}
          block={table(
            "Postes du panier|Basket items",
            "Poste|Item;Sur un an|Over a year:r1;Trois mois avant|Three months earlier:r1;Un an avant|A year earlier:r1;Plus bas depuis 2018|Low since 2018:r1;Plus haut|High:r1;Depuis 2018|Since 2018:spark",
          )}
          data={{
            type: "table",
            rows: lines.map(({ name, series: s }): Cell[] => {
              const now = last(s);
              return [
                tr(name),
                now?.value ?? null,
                now && exact(s, shift(now.day, -3)),
                now && exact(s, shift(now.day, -12)),
                now && Math.min(...s.values),
                now && Math.max(...s.values),
                outline(s, 600),
              ];
            }),
          }}
          pick={{
            is: (r) => chosen.some((key) => names.find(([k]) => k === key)?.[1] === r[0]),
            on: (r) => {
              const key = names.find(([, n]) => n === r[0])?.[0];
              if (key && !chosen.includes(key)) save({ items: [key, ...chosen.slice(0, 3)] });
            },
          }}
        />
        <Section
          width={2}
          title="Du plus cher au moins cher, sur un an, %|Highest to lowest, over a year, %"
        >
          <ol className="ranks">
            {ranked.map((l) => {
              const v = last(l.series)!.value;
              return (
                <li key={l.key}>
                  <span>{tr(l.name)}</span>
                  <i>
                    <b
                      data-down={v < 0}
                      style={{
                        left: `${place(Math.min(0, v))}%`,
                        width: `${Math.abs(place(v) - place(0))}%`,
                      }}
                    />
                  </i>
                  <span className="num">{number(v, 1)}</span>
                </li>
              );
            })}
          </ol>
        </Section>
      </Line>
    </Frame>
  );
}
function Prices(props: PanelProps) {
  const desk = useDesk(props, PRICES, { tab: [0, 1, 2], range: RANGES });
  const View = [PriceWorld, PriceCompare, PriceItems][desk.params.tab]!;
  return <View desk={desk} />;
}

/* ---------- Fiche pays ---------- */

const COUNTRY = {
  tab: 0,
  range: 120,
  country: "FR",
  compared: ["FR", "DE", "US", "CN"] as string[],
  measure: "growth",
};
const COUNTRY_TABS = ["Fiche|Profile", "Chiffres annuels|Yearly figures", "Comparer|Compare"];
type CountryDesk = Desk<typeof COUNTRY>;
const CODES = COUNTRIES.map((c) => c.code);
const YEARLY_QUERIES = YEARLY.flatMap((m) => m.queries);
/** Chiffres annuels d'un pays, dans l'ordre de `YEARLY`. */
function useYearly() {
  const sources = useSources(YEARLY_QUERIES);
  const read = (code: string) => YEARLY.map((m, i) => m.read([sources[i]!], code));
  return { sources, read };
}
const ordered = (language: "fr" | "en") =>
  [...CODES].sort((a, b) => areaName(a, language).localeCompare(areaName(b, language), language));
const yearsOf = (series: readonly (Series | undefined)[]) =>
  series.reduce((most, s) => Math.max(most, s?.days.length ? yearOf(s.days.at(-1)!) : 0), 0);

function CountryPick({ desk }: { desk: CountryDesk }) {
  const { params, change: save, tr, language } = desk;
  const options = useMemo(
    () => ordered(language).map((c) => [c, areaName(c, language)] as const),
    [language],
  );
  return (
    <Pick
      label={tr("Pays|Country")}
      value={params.country}
      options={options}
      onChange={(country) => save({ country })}
    />
  );
}

function CountryProfile({ desk }: { desk: CountryDesk }) {
  const { params, change: save, tr, language } = desk;
  const { country, range } = params;
  const [policy, prices, effective, housing, credit] = useSources([
    { kind: "policy" },
    { kind: "prices" },
    { kind: "effective" },
    { kind: "housing" },
    { kind: "credit" },
  ]) as [Source, Source, Source, Source, Source];
  const { sources: world, read } = useYearly();
  const yearly = read(country);
  const [gdp, growth, head, people, average, jobless, balance] = yearly;
  const area = policyArea(country);
  const rate = policy.series.get(area);
  const inflation = prices.series.get(country);
  const real = realRate(rate, inflation);
  const debt = credit.series.get(`G|${country}`) ?? yearly[9];
  const value = (s: Series | undefined) => last(s)?.value ?? null;
  const year = (s: Series | undefined) => {
    const end = last(s);
    return end ? ` ${yearOf(end.day)}` : "";
  };
  const end = Math.max(policy.last ?? 0, prices.last ?? 0) || today();
  const from = (...all: (Series | undefined)[]) =>
    start(range, end, Math.min(end - 1, ...all.map((s) => s?.days[0] ?? end)));
  const name = areaName(country, language);
  const recent = growth ? since(growth, shift(end, -12 * 26)) : undefined;
  const chart = (
    title: string,
    curves: { name: string; series: Series | undefined; step?: boolean }[],
    more: { digits?: number; unit?: string; zero?: boolean } = {},
  ) => (
    <Section title={title}>
      <History
        title={title}
        curves={curves}
        from={from(...curves.map((c) => c.series))}
        to={end}
        digits={1}
        unit="%"
        {...more}
      />
    </Section>
  );
  return (
    <Frame
      desk={desk}
      tabs={COUNTRY_TABS}
      controls={
        <>
          <CountryPick desk={desk} />
          <RangePick value={range} onChange={(r) => save({ range: r })} />
        </>
      }
      sources={[policy, prices, effective, housing, credit, ...world]}
      needed={[policy, prices, world[0]!]}
    >
      <Line fixed>
        <Put
          block={facts(
            name,
            [
              `${tr("PIB|GDP")}${year(gdp)}, ${tr("Md$|$bn")}:n0`,
              `${tr("PIB par habitant|GDP per head")}, $:n0`,
              `Population${year(people)}, M:n1`,
              `${tr("Croissance|Growth")}${year(growth)}:p1`,
              inflation
                ? `${tr("Inflation sur un an|Yearly inflation")}:r1`
                : `${tr("Inflation moyenne|Average inflation")}${year(average)}:r1`,
              `${tr("Taux directeur|Policy rate")}:r2`,
              `${tr("Taux réel|Real rate")}:r1`,
              `${tr("Chômage|Unemployment")}${year(jobless)}:r1`,
              `${tr("Dette publique / PIB|Public debt / GDP")}:r0`,
              `${tr("Compte courant / PIB|Current account / GDP")}${year(balance)}:r1`,
            ].join(";"),
          )}
          data={{
            type: "facts",
            values: [
              value(gdp),
              value(head),
              value(people),
              value(growth),
              value(inflation ?? average),
              value(rate),
              value(real),
              value(jobless),
              value(debt),
              value(balance),
            ],
          }}
        />
      </Line>
      <Line>
        {chart(tr("Inflation et taux directeur, %|Inflation and policy rate, %"), [
          { name: tr("Inflation sur un an|Yearly inflation"), series: inflation ?? average },
          { name: bankName(area, language), series: rate, step: true },
        ])}
        <Put
          block={plot("Croissance du PIB, %|GDP growth, %", "Croissance|Growth", {
            style: "bars",
            digits: 1,
            unit: "%",
          })}
          data={
            recent?.days.length
              ? {
                  type: "plot",
                  x: recent.days.map((d) => String(yearOf(d))),
                  values: [recent.values],
                }
              : null
          }
        />
      </Line>
      <Line>
        {chart(
          tr("Change effectif réel, indice|Real effective exchange rate, index"),
          [{ name: tr("Indice|Index"), series: effective.series.get(`R|${country}`) }],
          { unit: "" },
        )}
        {chart(
          tr("Prix réels du logement, indice|Real house prices, index"),
          [{ name: tr("Indice|Index"), series: housing.series.get(`R|628|${country}`) }],
          { unit: "" },
        )}
        {chart(tr("Crédit et dette, % du PIB|Credit and debt, % of GDP"), [
          { name: tr("Ménages|Households"), series: credit.series.get(`H|${country}`) },
          { name: tr("Entreprises|Companies"), series: credit.series.get(`N|${country}`) },
          { name: tr("État|Government"), series: credit.series.get(`G|${country}`) },
        ])}
      </Line>
    </Frame>
  );
}

function CountryYears({ desk }: { desk: CountryDesk }) {
  const { params, tr, language } = desk;
  const { sources, read } = useYearly();
  const yearly = read(params.country);
  const latest = yearsOf(yearly) || yearOf(today()) - 1;
  // La plus récente d'abord : elle reste visible dans un panneau étroit.
  const years = Array.from({ length: 12 }, (_, i) => latest - i);
  return (
    <Frame desk={desk} tabs={COUNTRY_TABS} controls={<CountryPick desk={desk} />} sources={sources}>
      <Line weight={3}>
        <Put
          block={table(
            `${areaName(params.country, language)}, ${tr("chiffres annuels|yearly figures")}`,
            [
              "Indicateur|Indicator",
              "Unité|Unit",
              ...years.map((y) => `${y}:n1`),
              "Depuis 1990|Since 1990:spark",
            ].join(";"),
          )}
          data={{
            type: "table",
            rows: YEARLY.map((m, i): Cell[] => {
              const s = yearly[i];
              const by = new Map(s?.days.map((d, k) => [yearOf(d), s.values[k]!]));
              return [
                tr(m.name),
                m.unit,
                ...years.map((y) => by.get(y) ?? null),
                (s?.values.length ?? 0) > 1 ? outline(s, 600) : null,
              ];
            }),
          }}
        />
      </Line>
      <Line weight={2}>
        {[
          [1, "bars"],
          [5, "bars"],
          [6, "bars"],
        ].map(([i, style]) => {
          const m = YEARLY[Number(i)]!;
          const s = yearly[Number(i)];
          return (
            <Put
              key={m.id}
              block={plot(`${tr(m.name)}, ${m.unit}`, m.name, {
                style: style as "bars",
                digits: 1,
                unit: m.unit,
              })}
              data={
                s?.days.length
                  ? { type: "plot", x: s.days.map((d) => String(yearOf(d))), values: [s.values] }
                  : null
              }
            />
          );
        })}
      </Line>
    </Frame>
  );
}

function CountryCompare({ desk }: { desk: CountryDesk }) {
  const { params, change: save, tr, language } = desk;
  const { sources, read } = useYearly();
  const chosen = params.compared.length ? params.compared : COUNTRY.compared;
  const index = Math.max(
    0,
    YEARLY.findIndex((m) => m.id === params.measure),
  );
  const measure = YEARLY[index]!;
  const all = chosen.map((c) => read(c));
  const end = Math.max(...all.map((list) => last(list[index])?.day ?? 0)) || today();
  const curves = chosen.map((c, i) => ({ name: areaName(c, language), series: all[i]![index] }));
  return (
    <Frame
      desk={desk}
      tabs={COUNTRY_TABS}
      controls={
        <>
          <AreaPicks
            value={chosen}
            options={ordered(language)}
            language={language}
            onChange={(compared) => save({ compared })}
          />
          <Pick
            label={tr("Indicateur|Indicator")}
            value={measure.id}
            options={YEARLY.map((m) => [m.id, tr(m.name)] as const)}
            onChange={(id) => save({ measure: id })}
          />
        </>
      }
      sources={sources}
    >
      <Line weight={3}>
        <Section title={`${tr(measure.name)}, ${measure.unit}`}>
          <History
            title={measure.name}
            curves={curves}
            from={Math.min(end - 1, ...curves.map((c) => c.series?.days[0] ?? end))}
            to={end}
            digits={measure.digits}
            unit={measure.unit}
          />
        </Section>
      </Line>
      <Line weight={2}>
        <Put
          block={table(
            "Dernières valeurs connues|Latest known values",
            [
              "Indicateur|Indicator",
              "Unité|Unit",
              ...chosen.map((c) => `${areaName(c, language)}:n1`),
            ].join(";"),
          )}
          data={{
            type: "table",
            rows: YEARLY.map((m, i): Cell[] => [
              tr(m.name),
              m.unit,
              ...all.map((list) => last(list[i])?.value ?? null),
            ]),
          }}
          pick={{
            is: (r) => r[0] === tr(measure.name),
            on: (r) => save({ measure: YEARLY.find((m) => tr(m.name) === r[0])?.id ?? "growth" }),
          }}
        />
      </Line>
    </Frame>
  );
}
function Country(props: PanelProps) {
  const desk = useDesk(props, COUNTRY, { tab: [0, 1, 2], range: RANGES, country: CODES });
  if (desk.params.tab === 1) return <CountryYears desk={desk} />;
  if (desk.params.tab === 2) return <CountryCompare desk={desk} />;
  return <CountryProfile desk={desk} />;
}

export const modules: PanelModule[] = [
  {
    ...{ code: "INFLATION", aliases: ["CPI", "PRIX"], Panel: Prices, flush: true },
    country: (country) => ({ tab: 0, country }),
  },
  {
    ...{ code: "PAYS", aliases: ["COUN", "COUNTRY"], Panel: Country, flush: true },
    country: (country) => ({ tab: 0, country }),
  },
];
