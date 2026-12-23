import { useMemo } from "react";
import { showPair } from "../dock";
import { cross, decimals, inDollars, moved } from "../macro/currencies";
import { useDesk } from "../macro/Frame";
import { History } from "../macro/History";
import { at, outline, shift, today } from "../macro/math";
import { useSources, type Series } from "../macro/source";
import { LINKS } from "../market/instruments";
import type { PanelModule, PanelProps } from "../modules";
import type { Row } from "../pairs/assets";
import { moveOf, priceCell, seriesOf, sparkCell } from "../pairs/cells";
import { Details } from "../pairs/Details";
import { LinkPick, PairFrame } from "../pairs/Frame";
import type { SectorId } from "../pairs/sectors";
import type { Base } from "../pairs/stats";
import { useUniverse } from "../pairs/universe";
import { table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section, type RowPick } from "../screens/Screen";

const MOVES = "24 h:p2;7 j|7d:p1;30 j|30d:p1;Année|YTD:p1;1 an|1y:p1;30 jours|30 days:spark";
const line = (r: Row, name?: Text): Cell[] => [
  name ?? r.asset.name,
  priceCell(r),
  moveOf(r, 1),
  moveOf(r, 7),
  moveOf(r, 30),
  moveOf(r, -1),
  moveOf(r, 365),
  sparkCell(r),
  r.asset.symbol,
];

const COINS = "BTC ETH BNB SOL XRP DOGE ADA LINK AVAX".split(" ");
const FUNDS = "SPY QQQ IWM EWJ EWT EWY EWZ KSTR SMH".split(" ");
const PAIRS = "EURUSD USDJPY GBPUSD USDCHF AUDUSD USDCAD USDCNY".split(" ");
const YIELDS: readonly (readonly [string, Text])[] = [
  ["3M", "États-Unis 3 mois|US 3-month"],
  ["2Y", "États-Unis 2 ans|US 2-year"],
  ["10Y", "États-Unis 10 ans|US 10-year"],
  ["30Y", "États-Unis 30 ans|US 30-year"],
];
const WORLD = { tab: 0, link: 1 };
const WORLD_NOTE =
  "En direct : cryptos, or et fonds indiciels, par les paires de Binance. Un jeton de fonds suit l'indice sans en donner le niveau. Devises : cours de midi de la Fed, publiés chaque semaine. Taux : fin de journée.|Live: coins, gold and index funds, through Binance pairs. A fund token follows its index without giving its level. Currencies: the Fed's noon rates, published weekly. Yields: end of day.";

function World(props: PanelProps) {
  const desk = useDesk(props, WORLD, { tab: [0, 1], link: LINKS });
  const { params, change: set, tr } = desk;
  const universe = useUniverse();
  const [money, yields] = useSources([{ kind: "currencies" }, { kind: "yields" }]);
  const byCode = new Map(universe.rows.map((r) => [r.asset.code, r]));
  const pick: RowPick = {
    is: () => false,
    on: (r) => {
      const symbol = r.at(-1);
      if (typeof symbol === "string") showPair(symbol, params.link);
    },
  };
  const rowsOf = (codes: readonly string[], ticker = false) =>
    codes.flatMap((c) => {
      const r = byCode.get(c);
      return r ? [line(r, ticker ? `${tr(r.asset.name)} (${c})` : undefined)] : [];
    });
  const dollars = useMemo(() => inDollars(money!.series), [money]);
  const currencies = [
    ...PAIRS.map((p) => [p, cross(dollars, p.slice(0, 3), p.slice(3))] as const),
    ["Dollar, indice large|Dollar, broad index", money!.series.get("broad")] as const,
  ].flatMap(([name, s]): Cell[][] => {
    const end = s?.days.at(-1);
    if (!s || end === undefined) return [];
    const last = s.values.at(-1)!;
    return [
      [
        name,
        desk.number(last, decimals(last)),
        moved(s, "day", end),
        moved(s, "week", end),
        moved(s, "1", end),
        moved(s, "year", end),
        moved(s, "12", end),
        outline(s, 1, 30),
      ],
    ];
  });
  const rates = YIELDS.flatMap(([key, name]): Cell[][] => {
    const s = yields!.series.get(key);
    const end = s?.days.at(-1);
    if (!s || end === undefined) return [];
    const last = s.values.at(-1)!;
    // Un taux varie en points de base, pas en %.
    const gap = (day: number) => {
      const before = at(s, day);
      return before === null ? null : (last - before) * 100;
    };
    const newYear = Date.UTC(new Date(end * 86_400_000).getUTCFullYear(), 0, 1) / 86_400_000;
    return [
      [
        name,
        last,
        gap(end - 1),
        gap(end - 7),
        gap(shift(end, -1)),
        gap(newYear - 1),
        gap(shift(end, -12)),
        outline(s, 1, 30),
      ],
    ];
  });
  const [since, end] = [Date.UTC(new Date().getUTCFullYear(), 0, 1) / 86_400_000 - 1, today()];
  const curves: { name: Text; series: Series }[] = [];
  for (const [name, code] of [
    ["Bitcoin", "BTC"],
    ["Or, par PAXG|Gold, through PAXG", "PAXG"],
  ] as const) {
    const r = byCode.get(code);
    if (r?.base) curves.push({ name, series: based(seriesOf(r.base, r.quote.last), since) });
  }
  const broad = money!.series.get("broad");
  const euro = dollars.get("EUR");
  for (const [name, s] of [
    ["Dollar, indice large|Dollar, broad index", broad],
    ["Euro en dollars|Euro in dollars", euro],
  ] as const)
    if (s) curves.push({ name, series: based(s, since) });
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      tabs={["Vue d'ensemble|Overview", "Depuis le 1er janvier|Since 1 January"]}
      history={params.tab === 1}
      also={[money!, yields!]}
      note={WORLD_NOTE}
      controls={<LinkPick value={params.link} onChange={(link) => set({ link })} />}
    >
      {params.tab === 0 ? (
        <>
          <Line weight={5}>
            <Put
              block={table(
                "Actions, par des fonds|Equities, through funds",
                `Fonds|Fund;Cours|Price:price;${MOVES}`,
              )}
              data={{ type: "table", rows: rowsOf(FUNDS, true) }}
              pick={pick}
            />
            <Put
              block={table("Cryptomonnaies|Coins", `Nom|Name;Cours|Price:price;${MOVES}`)}
              data={{ type: "table", rows: rowsOf(COINS) }}
              pick={pick}
            />
          </Line>
          <Line weight={5}>
            <Put
              block={table(
                "Devises, cours de la Fed|Currencies, Fed rates",
                `Paire|Pair;Cours|Rate:t;Séance|Day:p2;${MOVES.slice(MOVES.indexOf(";") + 1)}`,
              )}
              data={{ type: "table", rows: currencies }}
            />
            <div className="column">
              <Put
                block={table(
                  "Or|Gold",
                  `Jeton d'une once|One-ounce token;Cours, $|Price, $:price;${MOVES}`,
                )}
                data={{ type: "table", rows: rowsOf(["PAXG", "XAUT"], true) }}
                pick={pick}
              />
              <Put
                block={table(
                  "Taux américains, variation en points de base|US yields, change in basis points",
                  "Échéance|Maturity;Taux, %|Yield, %:n2;Séance|Day:c0;7 j|7d:c0;30 j|30d:c0;Année|YTD:c0;1 an|1y:c0;30 jours|30 days:spark",
                )}
                data={{ type: "table", rows: rates }}
              />
            </div>
          </Line>
        </>
      ) : (
        <Line>
          <Section title="Base 100 au 31 décembre|Base 100 on 31 December">
            <History
              title="Depuis le 1er janvier|Since 1 January"
              curves={curves}
              from={since}
              to={end}
              digits={1}
            />
          </Section>
        </Line>
      )}
    </PairFrame>
  );
}
function based(s: Series, from: number): Series {
  const first = at(s, from) ?? s.values[0]!;
  const kept = s.days.flatMap((d, i) => (d >= from ? [[d, (s.values[i]! / first) * 100]] : []));
  return { key: s.key, days: kept.map((k) => k[0]!), values: kept.map((k) => k[1]!) };
}

const INDICES = { tab: 0, link: 1, chosen: "SPYBUSDT" };
const REGIONS: readonly (readonly [Text, readonly string[]])[] = [
  ["Amériques|Americas", ["SPY", "QQQ", "IWM", "EWZ", "EWZS"]],
  ["Asie|Asia", ["EWJ", "EWT", "EWY", "KSTR"]],
];
/** Fonds suivis, quand leur jeton est coté. */
const OTHERS: readonly (readonly [Text, readonly SectorId[]])[] = [
  ["Secteurs|Sectors", ["theme"]],
  ["Fonds à levier et volatilité|Leveraged and volatility funds", ["leverage"]],
];

function Indices(props: PanelProps) {
  const desk = useDesk(props, INDICES, { tab: [0], link: LINKS });
  const { params, change: set, tr } = desk;
  const universe = useUniverse();
  const shares = universe.rows.filter((r) => r.asset.share);
  const chosen = shares.find((r) => r.asset.symbol === params.chosen) ?? shares[0];
  const pick: RowPick = {
    is: (r) => r.at(-1) === chosen?.asset.symbol,
    on: (r) => {
      const symbol = r.at(-1) as string;
      set({ chosen: symbol });
      showPair(symbol, params.link);
    },
  };
  const columns = `Fonds|Fund;Cours, $|Price, $:price;24 h:p2;7 j|7d:p1;30 j|30d:p1;Depuis la cotation|Since listing:p1;30 jours|30 days:spark`;
  const cells = (rows: readonly Row[]) =>
    rows.map((r): Cell[] => [
      `${tr(r.asset.name)}${tr(r.asset.name) === r.asset.code ? "" : ` (${r.asset.code})`}`,
      priceCell(r),
      moveOf(r, 1),
      moveOf(r, 7),
      moveOf(r, 30),
      r.base ? sinceStart(r.base, r.quote.last) : null,
      sparkCell(r),
      r.asset.symbol,
    ]);
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      history={false}
      note="Cours en direct, jour et nuit, de jetons Binance adossés à des fonds cotés à New York. Ils suivent les indices ; ce n'en sont pas les niveaux. L'Europe n'a pas encore de jeton.|Live prices, day and night, of Binance tokens backed by funds listed in New York. They follow the indices; they are not their levels. Europe has no token yet."
      controls={<LinkPick value={params.link} onChange={(link) => set({ link })} />}
    >
      <Line>
        <div className="column" style={{ flexGrow: 6 }}>
          {REGIONS.map(([title, codes]) => (
            <Put
              key={title}
              block={table(title, columns)}
              data={{
                type: "table",
                rows: cells(codes.flatMap((c) => shares.find((r) => r.asset.code === c) ?? [])),
              }}
              pick={pick}
            />
          ))}
          {OTHERS.map(([title, sectors]) => (
            <Put
              key={title}
              block={table(title, columns)}
              data={{
                type: "table",
                rows: cells(shares.filter((r) => sectors.includes(r.asset.sector))),
              }}
              pick={pick}
            />
          ))}
        </div>
        <div className="column aside" style={{ flexGrow: 5 }}>
          {chosen && <Details row={chosen} />}
        </div>
      </Line>
    </PairFrame>
  );
}
const sinceStart = (b: Base, price: number) => (price / b.closes[0]! - 1) * 100;

export const modules: PanelModule[] = [
  { code: "MONDE", aliases: ["WORLD"], Panel: World, flush: true },
  { code: "INDICES", aliases: ["WEI", "BOURSES"], Panel: Indices, flush: true },
];
