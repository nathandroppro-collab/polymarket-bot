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
import { goodOf } from "../pairs/contracts";
import { useUniverse } from "../pairs/universe";
import { VENUES } from "../pairs/venue";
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
const FUNDS = "IWM EWJ EWT EWY EWZ KSTR SMH".split(" ");
/** Contrats perpétuels : indices, matières premières, devises. */
const LEVELS = "SP500 NASDAQ NIKKEI KOSPI NIFTY".split(" ");
const GOODS = "XAU XAG XCU WTI BRENT NATGAS".split(" ");
const MONEY = "EUR GBP JPY".split(" ");
const PAIRS = "USDCHF AUDUSD USDCAD USDCNY".split(" ");
/** Rangées d'un ensemble de contrats, chacun chez la plateforme où il s'échange le mieux. */
const contracts = (rows: readonly Row[], names: readonly string[]): Row[] =>
  names.flatMap((n) => rows.find((r) => r.asset.symbol === goodOf(n)) ?? []);
const YIELDS: readonly (readonly [string, Text])[] = [
  ["3M", "États-Unis 3 mois|US 3-month"],
  ["2Y", "États-Unis 2 ans|US 2-year"],
  ["10Y", "États-Unis 10 ans|US 10-year"],
  ["30Y", "États-Unis 30 ans|US 30-year"],
];
const WORLD = { tab: 0, link: 1 };
const WORLD_NOTE =
  "En direct : indices, matières premières et trois devises par contrats perpétuels d'Hyperliquid et d'OKX, qui suivent le marché officiel jour et nuit ; cryptos et fonds par les paires de Binance. Autres devises : cours de midi de la Fed, publiés chaque semaine. Taux : fin de journée.|Live: indices, commodities and three currencies through perpetual contracts of Hyperliquid and OKX, which follow the official market day and night; coins and funds through Binance pairs. Other currencies: the Fed's noon rates, published weekly. Yields: end of day.";

function World(props: PanelProps) {
  const desk = useDesk(props, WORLD, { tab: [0, 1], link: LINKS });
  const { params, change: set, tr } = desk;
  const universe = useUniverse(VENUES);
  const [money, yields] = useSources([{ kind: "currencies" }, { kind: "yields" }]);
  const byCode = new Map(
    universe.rows.filter((r) => r.asset.venue === "binance").map((r) => [r.asset.code, r]),
  );
  const perpetual = (names: readonly string[]) =>
    contracts(universe.rows, names).map((r) => line(r));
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
  for (const [name, r] of [
    ["S&P 500", contracts(universe.rows, ["SP500"])[0]],
    ["Bitcoin", byCode.get("BTC")],
    ["Or|Gold", contracts(universe.rows, ["XAU"])[0]],
  ] as const)
    if (r?.base) curves.push({ name, series: based(seriesOf(r.base, r.quote.last), since) });
  const broad = money!.series.get("broad");
  if (broad)
    curves.push({ name: "Dollar, indice large|Dollar, broad index", series: based(broad, since) });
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
            <div className="column">
              <Put
                block={table(
                  "Indices boursiers|Stock indices",
                  `Indice|Index;Niveau|Level:price;${MOVES}`,
                )}
                data={{ type: "table", rows: perpetual(LEVELS) }}
                pick={pick}
              />
              <Put
                block={table(
                  "Actions, par des fonds|Equities, through funds",
                  `Fonds|Fund;Cours|Price:price;${MOVES}`,
                )}
                data={{ type: "table", rows: rowsOf(FUNDS, true) }}
                pick={pick}
              />
            </div>
            <div className="column">
              <Put
                block={table(
                  "Matières premières|Commodities",
                  `Nom|Name;Cours, $|Price, $:price;${MOVES}`,
                )}
                data={{ type: "table", rows: perpetual(GOODS) }}
                pick={pick}
              />
              <Put
                block={table("Cryptomonnaies|Coins", `Nom|Name;Cours|Price:price;${MOVES}`)}
                data={{ type: "table", rows: rowsOf(COINS) }}
                pick={pick}
              />
            </div>
          </Line>
          <Line weight={3}>
            <div className="column">
              <Put
                block={table(
                  "Devises en direct|Live currencies",
                  `Paire|Pair;Cours|Rate:price;${MOVES}`,
                )}
                data={{ type: "table", rows: perpetual(MONEY) }}
                pick={pick}
              />
              <Put
                block={table(
                  "Devises, cours de la Fed|Currencies, Fed rates",
                  `Paire|Pair;Cours|Rate:t;Séance|Day:p2;${MOVES.slice(MOVES.indexOf(";") + 1)}`,
                )}
                data={{ type: "table", rows: currencies }}
              />
            </div>
            <div className="column">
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

const INDICES = { tab: 0, link: 1, chosen: goodOf("SP500")! };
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
  const universe = useUniverse(["binance", "hyperliquid"]);
  const shares = universe.rows.filter((r) => r.asset.share && r.asset.venue === "binance");
  const levels = contracts(universe.rows, LEVELS);
  const chosen =
    [...levels, ...shares].find((r) => r.asset.symbol === params.chosen) ?? levels[0] ?? shares[0];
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
      `${tr(r.asset.name)}${tr(r.asset.name) === r.asset.code || !r.asset.share ? "" : ` (${r.asset.code})`}`,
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
      note="Indices : contrats perpétuels d'Hyperliquid, qui suivent le niveau de l'indice jour et nuit. Fonds : jetons de Binance adossés à des fonds cotés à New York. L'Europe n'a pas encore de contrat assez échangé.|Indices: perpetual contracts of Hyperliquid, which follow the index level day and night. Funds: Binance tokens backed by funds listed in New York. Europe has no contract traded enough yet."
      controls={<LinkPick value={params.link} onChange={(link) => set({ link })} />}
    >
      <Line>
        <div className="column" style={{ flexGrow: 6 }}>
          <Put
            block={table(
              "Indices, en points|Indices, in points",
              columns
                .replace("Fonds|Fund", "Indice|Index")
                .replace("Cours, $|Price, $", "Niveau|Level"),
            )}
            data={{ type: "table", rows: cells(levels) }}
            pick={pick}
          />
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
