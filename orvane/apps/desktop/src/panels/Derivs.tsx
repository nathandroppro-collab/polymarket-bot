import { useMemo, useState } from "react";
import {
  annualBasis,
  constantBasis,
  cumulative,
  added,
  liquidationLevels,
  MIXES,
  perEight,
  seriesOf,
  settles,
  smooth,
  sum,
  yearly,
  type Coin,
  type Mix,
} from "../derivs/math";
import { GROUPS, useStates, type GroupId } from "../derivs/useStates";
import { showPair } from "../dock";
import { Frame, useDesk } from "../macro/Frame";
import { History } from "../macro/History";
import { DAY_MS } from "../macro/math";
import {
  PLACE_NAMES,
  PLACES,
  useSources,
  type Place,
  type Predicted,
  type Series,
} from "../macro/source";
import { LINKS } from "../market/instruments";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { LinkPick } from "../pairs/Frame";
import { compact } from "../pairs/format";
import { goodOf } from "../pairs/contracts";
import { facts, matrix, plot, scatter, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";
import { useHour } from "../useNow";

const MOST = 80;
/** Plateformes dont Hyperliquid relaie le financement prévu. */
const RELAYED = [
  ["BinPerp", "Binance"],
  ["BybitPerp", "Bybit"],
] as const;
const DAYS = [1, 3, 7, 20, 90] as const;
const DAY_NAMES: Record<number, Text> = {
  1: "24 h",
  3: "3 j|3d",
  7: "7 j|7d",
  20: "20 j|20d",
  90: "90 j|90d",
};
/** Cryptomonnaie choisie parmi les plus grosses positions ouvertes, ou tapée. */
function CoinPick(props: {
  value: string;
  list: readonly Coin[];
  onChange: (coin: string) => void;
  tr: (t: Text) => string;
}) {
  const options = props.list.slice(0, 60).map((c) => c.name);
  if (!options.includes(props.value)) options.unshift(props.value);
  return (
    <Pick
      label={props.tr("Cryptomonnaie|Coin")}
      value={props.value}
      options={options.map((c) => [c, c] as const)}
      onChange={props.onChange}
    />
  );
}
function DaysPick(props: {
  value: number;
  options: readonly number[];
  onChange: (days: number) => void;
  tr: (t: Text) => string;
}) {
  return (
    <span className="segments range" role="group" aria-label={props.tr("Période|Period")}>
      {props.options.map((d) => (
        <button key={d} aria-pressed={d === props.value} onClick={() => props.onChange(d)}>
          {props.tr(DAY_NAMES[d]!)}
        </button>
      ))}
    </span>
  );
}
const relayed = (list: readonly Predicted[] | undefined, venue: string, base: string) =>
  list?.find((p) => p.venue === venue && p.base === base);

const CRYPTO = { tab: 0, coin: "BTC", days: 20, mix: "usual", kind: "coins", link: 1 };
const TABS = [
  "Une cryptomonnaie|One coin",
  "Toutes|All",
  "Liquidations probables|Likely liquidations",
];
const NOTE =
  "Contrats perpétuels d'OKX, d'Hyperliquid, de Kraken et de Deribit. Binance et Bybit, les plus gros, ne sont pas lus directement : seul leur financement prévu est connu, relayé par Hyperliquid. Un financement positif est payé par les acheteurs aux vendeurs.|Perpetual contracts of OKX, Hyperliquid, Kraken and Deribit. Binance and Bybit, the largest, are not read directly: only their predicted funding is known, relayed by Hyperliquid. A positive funding is paid by buyers to sellers.";
const MIX_NAMES: Record<Mix, Text> = {
  low: "Leviers faibles|Low leverage",
  usual: "Leviers moyens|Medium leverage",
  high: "Leviers forts|High leverage",
};

function Crypto(props: PanelProps) {
  const desk = useDesk(props, CRYPTO, {
    tab: [0, 1, 2],
    days: DAYS,
    mix: Object.keys(MIXES),
    kind: Object.keys(GROUPS),
    link: LINKS,
  });
  const { params, change: set, tr, number, signed, settings } = desk;
  const { coin } = params;
  const { states, list, sources, familyOf } = useStates();
  const [relays, interest, ratio, fundings, flows] = useSources([
    { kind: "predicted" },
    { kind: "interest", coin },
    { kind: "ratio", coin },
    { kind: "fundings", coin },
    { kind: "flows", coin },
  ]);
  const predicted = relays!.contents.predicted;
  const chosen = list.find((c) => c.name === coin);
  const now = useHour();
  const from = now - params.days;
  const venues = PLACES.flatMap((place) => {
    const own = chosen?.by[place];
    return own ? [{ place, own }] : [];
  });
  const total = chosen?.all;
  const hourly = seriesOf(interest!.contents.curves, "interest.1h");
  const open = params.days > 20 ? seriesOf(interest!.contents.curves, "interest.1d") : hourly;
  const accounts = seriesOf(ratio!.contents.curves, "accounts");
  const before = hourly?.values.at(-25);
  const rates = PLACES.map((place) => ({
    name: PLACE_NAMES[place],
    // Un jour glissant : certaines plateformes paient toutes les heures, d'autres toutes les huit.
    series: smooth(seriesOf(fundings!.contents.curves, place), 24),
  })).filter((c) => c.series);
  const read = (name: string) => seriesOf(flows!.contents.curves, name);
  const pairs = (names: readonly string[], side: string) =>
    added(
      names.map((n) => read(`${n}.${side}`)),
      side,
    );
  const spot = cumulative(
    pairs(["binance.spot", "okx.spot"], "buy"),
    pairs(["binance.spot", "okx.spot"], "sell"),
    from,
  );
  const perps = cumulative(read("okx.perp.buy"), read("okx.perp.sell"), from);
  const line = (name: Text, own: NonNullable<ReturnType<typeof sum>>): Cell[] => [
    name,
    own.interest,
    total ? own.interest / total.interest : null,
    own.volume,
    own.funding === null ? null : (own.funding * 8) / 8760,
    own.funding,
    own.basis === null ? null : own.basis * 100,
  ];
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      note={NOTE}
      sources={
        params.tab === 1
          ? [...sources, relays!]
          : [...sources, relays!, interest!, fundings!, flows!]
      }
      needed={sources.every((s) => !s.receivedMs) ? [sources[0]!] : []}
      {...(params.tab === 2 && {
        estimated:
          "Modèle : hausses des positions ouvertes chez OKX, prises au cours de l'heure, moitié achats, moitié ventes, selon des leviers supposés|Model: rises of OKX open interest, taken at the hour's price, half long, half short, with assumed leverages",
      })}
      controls={
        params.tab === 1 ? (
          <span className="segments">
            {(Object.keys(GROUPS) as GroupId[]).map((k) => (
              <button key={k} aria-pressed={k === params.kind} onClick={() => set({ kind: k })}>
                {tr(GROUPS[k])}
              </button>
            ))}
          </span>
        ) : (
          <>
            <CoinPick
              value={coin}
              list={list.filter((c) => familyOf(c.name) === "coins")}
              onChange={(c) => set({ coin: c })}
              tr={tr}
            />
            {params.tab === 0 && (
              <DaysPick
                value={params.days}
                options={DAYS}
                onChange={(days) => set({ days })}
                tr={tr}
              />
            )}
            {params.tab === 2 && (
              <Pick
                label={tr("Leviers supposés|Assumed leverages")}
                value={params.mix as Mix}
                options={(Object.keys(MIXES) as Mix[]).map((m) => [m, tr(MIX_NAMES[m])] as const)}
                onChange={(mix) => set({ mix })}
              />
            )}
            <LinkPick value={params.link} onChange={(link) => set({ link })} />
          </>
        )
      }
    >
      {params.tab === 0 && (
        <>
          <Line fixed>
            <Put
              block={facts(
                `${coin}, ${tr("contrats perpétuels|perpetual contracts")}`,
                "Cours de référence|Mark price:t;Positions ouvertes, $|Open interest, $:amount;Échangé en 24 h, $|Traded in 24h, $:amount;Financement annuel|Yearly funding:p1;Base, pb|Basis, bp:c1;Positions OKX, 24 h|OKX positions, 24h:p1;Acheteurs pour un vendeur, OKX|Long accounts per short, OKX:n2",
              )}
              data={{
                type: "facts",
                values: [
                  total?.mark
                    ? number(total.mark, total.mark < 1 ? 5 : total.mark < 1000 ? 3 : 1)
                    : null,
                  total?.interest ?? null,
                  total?.volume ?? null,
                  total?.funding ?? null,
                  total && total.basis !== null ? total.basis * 100 : null,
                  before && hourly ? (hourly.values.at(-1)! / before - 1) * 100 : null,
                  accounts?.values.at(-1) ?? null,
                ],
              }}
            />
          </Line>
          <Line weight={3} stack>
            <Put
              width={5}
              block={table(
                "Positions et financement par plateforme|Positions and funding by platform",
                "Plateforme|Platform;Positions, $|Positions, $:amount;Part|Share:part;Échangé 24 h, $|Traded 24h, $:amount;Par 8 h, %|Per 8h, %:c4;Par an, %|Per year, %:c1;Base, pb|Basis, bp:c1",
              )}
              data={{
                type: "table",
                rows: [
                  ...venues
                    .sort((a, b) => b.own.interest - a.own.interest)
                    .map(({ place, own }) => line(PLACE_NAMES[place], own)),
                  ...RELAYED.flatMap(([venue, name]): Cell[][] => {
                    const p = relayed(predicted, venue, coin);
                    return p
                      ? [
                          [
                            `${name}, prévu|${name}, predicted`,
                            null,
                            null,
                            null,
                            perEight(p.funding, p.hours),
                            yearly(p.funding, p.hours),
                            null,
                          ],
                        ]
                      : [];
                  }),
                ],
              }}
            />
            <Section
              width={4}
              title="Positions ouvertes chez OKX, millions de $|Open interest at OKX, $ million"
            >
              <History
                title="Positions ouvertes|Open interest"
                curves={[{ name: "OKX", series: scaled(open, 1e-6) }]}
                from={from}
                to={now}
                digits={0}
                hours
                fill
              />
            </Section>
          </Line>
          <Line weight={3} stack>
            <Section
              width={5}
              title="Financement annuel, moyenne d'un jour, %|Yearly funding, one-day average, %"
            >
              <History
                title="Financement annuel|Yearly funding"
                curves={rates}
                from={from}
                to={now}
                digits={1}
                unit="%"
                hours
                zero
              />
            </Section>
            <Section
              width={4}
              title={`${tr("Achats moins ventes, cumulés|Buys minus sells, cumulative")}, ${coin}`}
            >
              <History
                title="Delta cumulé|Cumulative delta"
                curves={[
                  { name: "Comptant : Binance et OKX|Spot: Binance and OKX", series: spot },
                  { name: "Perpétuel : OKX|Perpetual: OKX", series: perps },
                ]}
                from={Math.max(from, now - 20)}
                to={now}
                digits={0}
                hours
                zero
              />
            </Section>
          </Line>
        </>
      )}
      {params.tab === 1 && (
        <Line>
          <Put
            block={table(
              "Tous les contrats perpétuels, les plus grosses positions d'abord|Every perpetual contract, largest positions first",
              [
                "Nom|Name;Positions, $|Positions, $:amount;Échangé 24 h, $|Traded 24h, $:amount;Rotation|Turnover:n1;Moyenne, %/an|Average, %/yr:c1",
                ...PLACES.map((p) => `${PLACE_NAMES[p]}, %/an|${PLACE_NAMES[p]}, %/yr:c1`),
                ...RELAYED.map(([, n]) => `${n} prévu|${n} predicted:c1`),
                "Base, pb|Basis, bp:c1",
              ].join(";"),
            )}
            data={{
              type: "table",
              rows: list
                .filter((c) => familyOf(c.name) === params.kind)
                .slice(0, MOST)
                .map((c): Cell[] => [
                  c.name,
                  c.all.interest,
                  c.all.volume,
                  c.all.interest ? c.all.volume / c.all.interest : null,
                  c.all.funding,
                  ...PLACES.map((p: Place) => c.by[p]?.funding ?? null),
                  ...RELAYED.map(([venue]) => {
                    const p = relayed(predicted, venue, c.name);
                    return p ? yearly(p.funding, p.hours) : null;
                  }),
                  c.all.basis === null ? null : c.all.basis * 100,
                ]),
            }}
            pick={{
              is: (r) => r[0] === coin,
              on: (r) => {
                const name = r[0] as string;
                if (params.kind === "coins") set({ coin: name, tab: 0 });
                const symbol =
                  goodOf(name) ??
                  (states.okx.some((d) => d.base === name) ? `${name}-USDT-SWAP` : `hl:${name}`);
                showPair(symbol, params.link);
              },
            }}
          />
        </Line>
      )}
      {params.tab === 2 && (
        <Likely
          interest={hourly}
          price={read("binance.close")}
          now={total?.mark ?? null}
          mix={params.mix as Mix}
          write={(v) => compact(v, settings)}
          tr={tr}
          number={number}
          signed={signed}
        />
      )}
    </Frame>
  );
}
const scaled = (s: Series | undefined, k: number): Series | undefined =>
  s && { ...s, values: s.values.map((v) => v * k) };

function Likely(props: {
  interest: Series | undefined;
  price: Series | undefined;
  now: number | null;
  mix: Mix;
  write: (v: number) => string;
  tr: (t: Text) => string;
  number: (v: number, digits: number) => string;
  signed: (v: number, digits: number) => string;
}) {
  const { interest, price, now, mix, tr, number, signed } = props;
  const found = useMemo(
    () => (now ? liquidationLevels(interest, price, now, mix) : null),
    [interest, price, now, mix],
  );
  const digits = now && now < 1 ? 5 : now && now < 1000 ? 3 : 0;
  const middle = (i: number) => (found ? found.low + (i + 0.5) * found.step : 0);
  const at = (i: number) => number(now! * (1 + middle(i) / 100), digits);
  const walls = found
    ? [
        ...found.longs.map((v, i) => ({ v, i, long: true })),
        ...found.shorts.map((v, i) => ({ v, i, long: false })),
      ]
        .filter((w) => w.v > 0)
        .sort((a, b) => b.v - a.v)
        .slice(0, 14)
    : [];
  const near = (long: boolean, far: number) =>
    found
      ? (long ? found.longs : found.shorts).reduce(
          (n, v, i) => n + (Math.abs(middle(i)) <= far ? v : 0),
          0,
        )
      : null;
  return (
    <>
      <Line fixed>
        <Put
          block={facts(
            "Montants qui seraient liquidés, $ ESTIMÉ|Amounts that would be liquidated, $ ESTIMATED",
            "Acheteurs, baisse de 2 %|Longs, 2% fall:amount;Acheteurs, baisse de 5 %|Longs, 5% fall:amount;Acheteurs, baisse de 10 %|Longs, 10% fall:amount;Vendeurs, hausse de 2 %|Shorts, 2% rise:amount;Vendeurs, hausse de 5 %|Shorts, 5% rise:amount;Vendeurs, hausse de 10 %|Shorts, 10% rise:amount",
          )}
          data={{
            type: "facts",
            values: [
              near(true, 2),
              near(true, 5),
              near(true, 10),
              near(false, 2),
              near(false, 5),
              near(false, 10),
            ],
          }}
        />
      </Line>
      <Line weight={4} stack>
        <Put
          width={3}
          block={plot(
            "Niveaux de liquidation, millions de $ ESTIMÉ|Liquidation levels, $ million ESTIMATED",
            "Vendeurs liquidés à la hausse|Shorts liquidated on a rise;Acheteurs liquidés à la baisse|Longs liquidated on a fall",
            { style: "bars", opposite: true, digits: 2 },
          )}
          data={
            found && {
              type: "plot",
              x: found.longs.map((_, i) => at(i)),
              values: [found.shorts.map((v) => v / 1e6), found.longs.map((v) => -v / 1e6)],
              marks: [[found.longs.length / 2 - 0.5, "Cours|Price"]],
            }
          }
        />
        <Put
          width={2}
          block={table(
            "Plus gros niveaux ESTIMÉS|Largest ESTIMATED levels",
            "Cours|Price:t;Distance:t;Côté liquidé|Liquidated side;Montant, $|Amount, $:amount",
          )}
          data={{
            type: "table",
            rows: walls.map((w): Cell[] => [
              at(w.i),
              `${signed(middle(w.i), 1)} %`,
              w.long ? "Acheteurs|Longs" : "Vendeurs|Shorts",
              w.v,
            ]),
          }}
        />
      </Line>
      <p className="needs">
        {tr(
          "À lire comme une carte de zones, pas comme des chiffres : personne ne publie les leviers réels. Le modèle ne connaît que vingt jours, et les seules positions d'OKX.|Read it as a map of zones, not as figures: nobody publishes real leverages. The model only knows twenty days, and only OKX positions.",
        )}
      </p>
    </>
  );
}

const BASE = { tab: 0, coin: "BTC" };
const BASE_COINS = ["BTC", "ETH"] as const;
const BASE_NOTE =
  "La base est l'écart entre un contrat daté et le comptant, ramené à l'année. Elle dit ce que rapporte l'achat au comptant contre la vente du contrat, avant frais. Les contrats à moins d'une semaine de l'échéance sont écartés.|The basis is the gap between a dated contract and spot, per year. It tells what buying spot against selling the contract earns, before fees. Contracts within a week of expiry are left out.";

function Basis(props: PanelProps) {
  const desk = useDesk(props, BASE, { tab: [0, 1], coin: BASE_COINS });
  const { params, change: set, tr, number } = desk;
  const { coin } = params;
  const { states, list, sources, familyOf } = useStates();
  const [relays, daily] = useSources([{ kind: "predicted" }, { kind: "basis", coin }]);
  const [now] = useState(() => Date.now());
  const dated = PLACES.flatMap((place) =>
    states[place].flatMap((d) => {
      if (d.base !== coin || d.expires === null) return [];
      const basis = annualBasis(d.mark, d.index, d.expires, now);
      return basis === null || !d.interest
        ? []
        : [{ d, place, basis, days: (d.expires - now) / DAY_MS, expires: d.expires }];
    }),
  ).sort((a, b) => a.expires - b.expires || (b.d.interest ?? 0) - (a.d.interest ?? 0));
  const past = useMemo(() => constantBasis(daily!.contents.curves, 90), [daily]);
  const top = list.filter((c) => familyOf(c.name) === "coins").slice(0, 26);
  const last = past.days.at(-1);
  const near = (days: number) =>
    dated.filter((x) => Math.abs(x.days - days) < days / 3).map((x) => x.basis);
  const mean = (v: number[]) => (v.length ? v.reduce((n, x) => n + x, 0) / v.length : null);
  const own = list.find((c) => c.name === coin)?.all;
  return (
    <Frame
      desk={desk}
      tabs={["Futures datés|Dated futures", "Financement|Funding"]}
      note={BASE_NOTE}
      sources={params.tab === 0 ? [...sources, daily!] : [...sources, relays!]}
      needed={sources.every((s) => !s.receivedMs) ? [sources[0]!] : []}
      controls={
        params.tab === 0 && (
          <span className="segments">
            {BASE_COINS.map((c) => (
              <button key={c} aria-pressed={c === coin} onClick={() => set({ coin: c })}>
                {c}
              </button>
            ))}
          </span>
        )
      }
    >
      {params.tab === 0 ? (
        <>
          <Line fixed>
            <Put
              block={facts(
                `${coin}, ${tr("base annuelle|yearly basis")}`,
                "À un mois|One month:r1;À trois mois|Three months:r1;À six mois|Six months:r1;Financement des perpétuels, par an|Perpetual funding, per year:r1;Positions datées, $|Dated positions, $:amount",
              )}
              data={{
                type: "facts",
                values: [
                  mean(near(30)),
                  mean(near(90)),
                  mean(near(180)),
                  own?.funding ?? null,
                  dated.reduce((n, x) => n + (x.d.interest ?? 0), 0),
                ],
              }}
            />
          </Line>
          <Line weight={3} stack>
            <Put
              width={1}
              block={scatter(
                "Base annuelle par échéance, %|Yearly basis by expiry, %",
                "Jours jusqu'à l'échéance|Days to expiry",
                "Base annuelle, %|Yearly basis, %",
                " ",
                1,
              )}
              data={{
                type: "scatter",
                tones: PLACES.map((p) => (dated.some((x) => x.place === p) ? PLACE_NAMES[p] : "")),
                points: dated.map((x) => ({
                  label: `${PLACE_NAMES[x.place]} ${desk.date(x.expires / DAY_MS)}`,
                  // Une échéance se lit une fois, sur le point le plus haut.
                  short: dated.some((o) => o.expires === x.expires && o.basis > x.basis)
                    ? ""
                    : desk.date(x.expires / DAY_MS),
                  x: x.days,
                  y: x.basis,
                  tone: PLACES.indexOf(x.place),
                })),
              }}
            />
            <Section
              width={1}
              title="Base à trois mois chez OKX, clôtures quotidiennes, %|Three-month basis at OKX, daily closes, %"
            >
              {last !== undefined && (
                <History
                  title="Base à trois mois|Three-month basis"
                  curves={[{ name: coin, series: past }]}
                  from={past.days[0]!}
                  to={last}
                  digits={1}
                  unit="%"
                  zero
                  fill
                />
              )}
            </Section>
          </Line>
          <Line weight={3}>
            <Put
              block={table(
                "Contrats datés|Dated contracts",
                "Plateforme|Platform;Échéance|Expiry:t;Réglé en|Settled in;Jours|Days:n0;Cours|Price:t;Écart, $|Gap, $:c1;Base annuelle, %|Yearly basis, %:c2;Positions, $|Positions, $:amount;Échangé 24 h, $|Traded 24h, $:amount",
              )}
              data={{
                type: "table",
                rows: dated.map(({ d, place, basis, days, expires }): Cell[] => [
                  PLACE_NAMES[place],
                  desk.date(expires / DAY_MS),
                  settles(place, d.symbol, d.base),
                  days,
                  number(d.mark, 1),
                  d.mark! - d.index!,
                  basis,
                  d.interest,
                  d.volume,
                ]),
              }}
            />
          </Line>
        </>
      ) : (
        <Line>
          <Put
            block={matrix(
              "Financement annuel en cours, %|Current yearly funding, %",
              top.map((c) => c.name).join(";") || " ",
              [
                ...PLACES.map((p) => PLACE_NAMES[p]),
                ...RELAYED.map(([, n]) => `${n} prévu|${n} predicted`),
              ].join(";"),
              { digits: 1, limit: 30 },
            )}
            data={{
              type: "matrix",
              values: top.map((c) => [
                ...PLACES.map((p) => c.by[p]?.funding ?? null),
                ...RELAYED.map(([venue]) => {
                  const p = relayed(relays!.contents.predicted, venue, c.name);
                  return p ? yearly(p.funding, p.hours) : null;
                }),
              ]),
            }}
          />
        </Line>
      )}
    </Frame>
  );
}

export const modules: PanelModule[] = [
  { code: "CRYPTO", aliases: ["FUNDING", "PERP"], Panel: Crypto, flush: true },
  { code: "BASE", aliases: ["BASIS"], Panel: Basis, flush: true },
];
