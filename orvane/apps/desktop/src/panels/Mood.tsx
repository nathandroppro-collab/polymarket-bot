import { useMemo } from "react";
import {
  average,
  followed,
  moved,
  network,
  percentile,
  streak,
  ZONES,
  zoneOf,
} from "../chain/math";
import { seriesOf, smooth } from "../derivs/math";
import { CONTRACTS, net, placed } from "../macro/contracts";
import { RangePick } from "../macro/controls";
import { Frame, useDesk } from "../macro/Frame";
import { FUNDS, FUNDS_TITLE, fundsRows } from "../macro/funds";
import { at, last, outline } from "../macro/math";
import { Past } from "../macro/Past";
import { useSources, type Query, type Series, type Source } from "../macro/source";
import { useOptions } from "../options/source";
import type { PanelModule, PanelProps } from "../modules";
import { facts, table, type Cell, type Text } from "../screens/model";
import { Line, Put } from "../screens/Screen";

const RANGES = [3, 6, 12, 24, 60, 0] as const;
const MOOD = { tab: 0, range: 12, gauge: 0 };
const TABS: readonly Text[] = [
  "Peur et avidité|Fear and greed",
  "Jauges|Gauges",
  "Autres marchés|Other markets",
];
const NOTES: readonly Text[] = [
  "Indice d'alternative.me, de 0 (peur) à 100 (avidité), fait de la volatilité, du volume, des réseaux sociaux, de la part du bitcoin et des recherches. Le tableau du bas repose sur peu d'épisodes : les jours d'une même zone se suivent. Il décrit le passé, il ne prédit rien.|alternative.me's index, from 0 (fear) to 100 (greed), built from volatility, volume, social media, bitcoin's share and searches. The lower table rests on few episodes: days of one zone follow each other. It describes the past and predicts nothing.",
  "Chaque jauge est placée dans sa propre histoire : 0 % est son plus bas niveau, 100 % son plus haut. L'humeur d'Orvane est la moyenne de ces places, sans l'indice d'alternative.me.|Each gauge is placed within its own history: 0% is its lowest level, 100% its highest. Orvane's mood is the average of these places, without alternative.me's index.",
  "Où sont les fonds spéculatifs, d'après la CFTC. Le VIX, le rapport put / call des actions et le sondage AAII attendent leur source.|Where hedge funds stand, per the CFTC. The VIX, the equity put / call ratio and the AAII survey await their source.",
];
const ESTIMATED: Text =
  "Humeur d'Orvane : moyenne des places de ses jauges|Orvane's mood: average place of its gauges";
const QUERIES: readonly (readonly Query[])[] = [
  [{ kind: "fear" }, { kind: "closes", symbol: "BTCUSDT" }],
  [
    { kind: "fear" },
    { kind: "network", chain: "btc" },
    { kind: "stables" },
    { kind: "fundings", coin: "BTC" },
    { kind: "ratio", coin: "BTC" },
    { kind: "positions" },
  ],
  [{ kind: "positions" }],
];
const AFTER = [30, 90] as const;
/** Lecture d'une place entre 0 et 1. */
const READINGS: readonly Text[] = [
  "Peur|Fear",
  "Prudence|Caution",
  "Neutre|Neutral",
  "Confiance|Confidence",
  "Avidité|Greed",
];
const reading = (place: number | null): Text | null =>
  place === null ? null : READINGS[Math.min(4, Math.floor(place * 5))]!;
/** Marchés dont la position des fonds dit l'humeur. */
const WATCHED =
  "13874A 209742 239742 1170E1 043602 099741 097741 088691 084691 085692 067651 023651 133741 146021".split(
    " ",
  );
const MARKETS = WATCHED.flatMap((code) => CONTRACTS.find((c) => c.code === code) ?? []);
const BITCOIN = "133741";

const seriesFor = (sources: readonly Source[], kind: Query["kind"]) =>
  sources.find((s) => s.query.kind === kind)?.series ?? new Map<string, Series>();
/** Variation sur trente jours, en %, à chaque date. */
function monthly(s: Series | undefined): Series | undefined {
  if (!s) return undefined;
  const out: Series = { key: "growth", days: [], values: [] };
  s.days.forEach((day, i) => {
    const before = day - 30 < s.days[0]! ? null : at(s, day - 30);
    if (!before) return;
    out.days.push(day);
    out.values.push((s.values[i]! / before - 1) * 100);
  });
  return out;
}

interface Gauge {
  name: Text;
  value: string | null;
  place: number | null;
  /** Période dans laquelle la place est calculée. */
  span: Text;
  series: Series | undefined;
  /** Mois montrés par la petite courbe. */
  months: number;
  digits?: number;
}

const ORIGIN = { currency: "BTC", replay: false } as const;
function Gauges(props: {
  sources: ReturnType<typeof useSources>;
  desk: ReturnType<typeof useDesk<typeof MOOD>>;
}) {
  const { sources } = props;
  const { number, signed, tr, params } = props.desk;
  const chain = useOptions("chain", ORIGIN);
  const read = (kind: Query["kind"]) => sources.find((s) => s.query.kind === kind);
  const [fundings, ratio, positions] = [read("fundings"), read("ratio"), read("positions")];
  const n = useMemo(() => network(seriesFor(sources, "network")), [sources]);
  const growth = useMemo(() => {
    const { curves } = sources.find((s) => s.query.kind === "stables")?.contents.stables ?? {};
    return monthly(seriesOf(curves, "total"));
  }, [sources]);
  const mood = read("fear")?.series.get("fear");
  const funding = smooth(seriesOf(fundings?.contents.curves, "okx"), 24);
  const accounts = seriesOf(ratio?.contents.curves, "accounts");
  const bets = positions && net(positions.series, BITCOIN, "fund");
  const rank = bets && placed(bets);
  const flows = average(n.net, 7);
  const leaving = last(flows);
  const [calls, puts] = [true, false].map((call) =>
    (chain?.contracts ?? []).filter((c) => c.call === call).reduce((sum, c) => sum + c.open, 0),
  );
  const year: Text = "Un an|One year";
  const percent = (v: number | undefined, digits: number) =>
    v === undefined ? null : `${signed(v, digits)} %`;
  const inner: Gauge[] = [
    {
      name: "MVRV du bitcoin (Coin Metrics)|Bitcoin MVRV (Coin Metrics)",
      value: number(last(n.mvrv)?.value, 2),
      place: percentile(n.mvrv, 12),
      span: year,
      series: n.mvrv,
      months: 12,
    },
    {
      name: "Stablecoins, variation en 30 jours (DefiLlama)|Stablecoins, 30-day change (DefiLlama)",
      value: percent(last(growth)?.value, 2),
      place: percentile(growth, 12),
      span: year,
      series: growth,
      months: 12,
    },
    {
      name: "Bitcoins sortis des plateformes, 7 jours (Coin Metrics)|Bitcoins leaving exchanges, 7 days (Coin Metrics)",
      value: leaving && `${signed(-leaving.value * 7, 0)} BTC`,
      // Des pièces qui sortent sont gardées, pas vendues : le sens est inversé.
      place: reversed(percentile(flows, 12)),
      span: year,
      series: flows && { ...flows, values: flows.values.map((v) => -v * 7) },
      months: 12,
      digits: 0,
    },
    {
      name: "Fonds spéculatifs, bitcoin du CME (CFTC)|Hedge funds, CME bitcoin (CFTC)",
      value: signed(last(bets)?.value, 0),
      place: rank && last(rank) ? last(rank)!.value / 100 : null,
      span: "3 ans|3 years",
      series: bets,
      months: 36,
      digits: 0,
    },
    {
      name: "Financement annuel du bitcoin (OKX)|Bitcoin yearly funding (OKX)",
      value: percent(last(funding)?.value, 1),
      place: percentile(funding, 3),
      span: "3 mois|3 months",
      series: funding,
      months: 3,
    },
    {
      name: "Acheteurs pour un vendeur (OKX)|Long accounts per short (OKX)",
      value: number(last(accounts)?.value, 2),
      place: percentile(accounts, 1),
      span: "1 mois|1 month",
      series: accounts,
      months: 1,
    },
  ];
  const known = inner.flatMap((g) => g.place ?? []);
  const mean = known.length ? known.reduce((sum, p) => sum + p, 0) / known.length : null;
  const all: Gauge[] = [
    {
      name: "Peur et avidité (alternative.me)|Fear and greed (alternative.me)",
      value: number(last(mood)?.value, 0),
      place: percentile(mood, 12),
      span: year,
      series: mood,
      months: 12,
      digits: 0,
    },
    ...inner,
    {
      name: "Put / call du bitcoin, positions ouvertes (Deribit)|Bitcoin put / call, open interest (Deribit)",
      value: calls ? number(puts! / calls, 2) : null,
      place: null,
      span: "–",
      series: undefined,
      months: 0,
    },
  ];
  const chosen = all[params.gauge]?.series ? all[params.gauge]! : all[0]!;
  return (
    <>
      <Line fixed>
        <Put
          block={facts(
            "Humeur du marché crypto|Crypto market mood",
            "Humeur d'Orvane, sur 100, ESTIMÉE|Orvane's mood, out of 100, ESTIMATED:n0;Lecture|Reading:t;Jauges lues|Gauges read:n0;Peur et avidité (alternative.me)|Fear and greed (alternative.me):n0;Lecture |Reading :t",
          )}
          data={{
            type: "facts",
            values: [
              mean === null ? null : mean * 100,
              reading(mean),
              known.length,
              last(mood)?.value ?? null,
              last(mood) ? ZONES[zoneOf(last(mood)!.value)]!.name : null,
            ],
          }}
        />
      </Line>
      <Line weight={4}>
        <Put
          block={table(
            "Jauge par jauge ; clique sur une ligne pour la voir en grand|Gauge by gauge; click a row to enlarge it",
            "Jauge|Gauge;Valeur|Value:t;Place dans son histoire|Place in its history:part;Lecture|Reading:t;Sur|Over:t;Sa courbe|Its curve:spark",
          )}
          data={{
            type: "table",
            rows: all.map((g): Cell[] => [
              g.name,
              g.value,
              g.place,
              reading(g.place),
              tr(g.span),
              g.series && g.months ? outline(g.series, g.months, 60) : null,
            ]),
          }}
          pick={{
            is: (r) => r[0] === chosen.name,
            on: (r) => props.desk.change({ gauge: all.findIndex((g) => g.name === r[0]) }),
          }}
        />
      </Line>
      {chosen.series && (
        <Line weight={5}>
          <Past
            title={chosen.name}
            curves={[{ name: chosen.name, series: chosen.series }]}
            range={Math.max(params.range, chosen.months)}
            digits={chosen.digits ?? 2}
          />
        </Line>
      )}
    </>
  );
}
const reversed = (place: number | null) => (place === null ? null : 1 - place);

function Panel(props: PanelProps) {
  const desk = useDesk(props, MOOD, { tab: [0, 1, 2], range: RANGES });
  const { params, change: set, tr } = desk;
  const sources = useSources(QUERIES[params.tab]!);
  const mood = sources[0]!.series.get("fear");
  const close = sources[1]?.series.get("close");
  const end = last(mood);
  const before = (days: number) => (end ? at(mood, end.day - days) : null);
  const outcomes = useMemo(
    () =>
      followed(
        seriesFor(sources, "fear").get("fear"),
        seriesFor(sources, "closes").get("close"),
        AFTER,
      ),
    [sources],
  );
  const positions = params.tab === 2 ? sources[0]! : null;
  const places = (code: string) => {
    const s = positions && net(positions.series, code, "fund");
    return s ? placed(s) : undefined;
  };
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      note={NOTES[params.tab]!}
      sources={sources}
      {...(params.tab === 1 && { estimated: ESTIMATED })}
      controls={
        <RangePick value={params.range} options={RANGES} onChange={(r) => set({ range: r })} />
      }
    >
      {params.tab === 0 && (
        <>
          <Line fixed>
            <Put
              block={facts(
                "Peur et avidité, source : alternative.me|Fear and greed, source: alternative.me",
                "Indice|Index:n0;Lecture|Reading:t;Hier|Yesterday:n0;Il y a 7 jours|7 days ago:n0;Il y a 30 jours|30 days ago:n0;Place sur un an|Place over one year:part;Jours d'affilée dans cette zone|Days in a row in this zone:n0;Bitcoin, 30 jours|Bitcoin, 30 days:p1",
              )}
              data={{
                type: "facts",
                values: [
                  end?.value ?? null,
                  end ? ZONES[zoneOf(end.value)]!.name : null,
                  before(1),
                  before(7),
                  before(30),
                  percentile(mood, 12),
                  streak(mood) || null,
                  moved(close, 30),
                ],
              }}
            />
          </Line>
          <Line weight={3}>
            <Past
              title="Indice peur et avidité, alternative.me|Fear and greed index, alternative.me"
              curves={[{ name: "Indice|Index", series: mood }]}
              range={params.range}
              digits={0}
              zero
            />
          </Line>
          <Line weight={3} stack>
            <Past
              title="Bitcoin, $, échelle logarithmique|Bitcoin, $, log scale"
              curves={[{ name: "Bitcoin", series: close }]}
              range={params.range}
              digits={0}
              log
              width={4}
            />
            <Put
              width={5}
              block={table(
                "Ce que le bitcoin a fait ensuite, depuis 2018|What bitcoin did next, since 2018",
                "Zone de l'indice|Index zone:t;Jours|Days:n0;Médiane à 30 j|Median at 30d:p1;Hausses à 30 j|Rises at 30d:part;Médiane à 90 j|Median at 90d:p1;Hausses à 90 j|Rises at 90d:part",
              )}
              data={{
                type: "table",
                rows: outcomes.map((o, i): Cell[] => [
                  `${tr(ZONES[i]!.name)}, ${i ? ZONES[i - 1]!.most + 1 : 0}–${ZONES[i]!.most}`,
                  o.days,
                  ...o.outcomes.flatMap((x): Cell[] => [x?.median ?? null, x?.up ?? null]),
                ]),
              }}
            />
          </Line>
        </>
      )}
      {params.tab === 1 && <Gauges sources={sources} desk={desk} />}
      {positions && (
        <>
          <Line weight={3}>
            <Put
              block={table(FUNDS_TITLE, FUNDS)}
              data={{ type: "table", rows: fundsRows(positions, MARKETS) }}
            />
          </Line>
          <Line weight={2}>
            <Past
              title="Place des fonds dans leurs trois dernières années, %|Funds' place within their last three years, %"
              curves={[
                { name: "S&P 500", series: places("13874A") },
                { name: "Or|Gold", series: places("088691") },
                { name: "Pétrole WTI|WTI crude oil", series: places("067651") },
                { name: "Bitcoin", series: places(BITCOIN) },
              ]}
              range={params.range}
              digits={0}
              unit="%"
            />
          </Line>
        </>
      )}
    </Frame>
  );
}

export const modules: PanelModule[] = [
  { code: "SENTIMENT", aliases: ["HUMEUR", "FEAR"], Panel, flush: true },
];
