import { useMemo } from "react";
import { showPair } from "../dock";
import { CONTRACTS, HOLDERS, net, placed, weekly, type Group } from "../macro/contracts";
import { RangePick, start } from "../macro/controls";
import { useDesk } from "../macro/Frame";
import { History, type Curve } from "../macro/History";
import { combine, last, today } from "../macro/math";
import { months, summary } from "../macro/season";
import { useSources, type Derivative, type Series, type Source } from "../macro/source";
import { LINKS } from "../market/instruments";
import type { PanelModule, PanelProps } from "../modules";
import type { Row } from "../pairs/assets";
import { moveOf, priceCell, seriesOf, sparkCell } from "../pairs/cells";
import { describeContract, goodOf } from "../pairs/contracts";
import { Details } from "../pairs/Details";
import { LinkPick, PairFrame } from "../pairs/Frame";
import type { SectorId } from "../pairs/sectors";
import { correlation, paired } from "../pairs/stats";
import { useUniverse } from "../pairs/universe";
import { VENUE_NAMES } from "../pairs/venue";
import { yearly } from "../derivs/math";
import { facts, matrix, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section, type RowPick } from "../screens/Screen";

const PERPETUAL =
  "Contrats perpétuels d'OKX et d'Hyperliquid : ils suivent le marché officiel jour et nuit, mais leurs volumes et leurs positions sont les leurs, pas ceux du CME ou du LME.|Perpetual contracts of OKX and Hyperliquid: they follow the official market day and night, but volumes and positions are their own, not those of the CME or the LME.";
const VENUES = ["okx", "hyperliquid"] as const;
const STATES = VENUES.map((venue) => ({ kind: "derivatives", venue }) as const);

/** Contrats d'un secteur sur les deux plateformes, le plus échangé d'abord. */
function useGoods(sectors: readonly SectorId[]) {
  const universe = useUniverse(VENUES);
  const states = useSources(STATES);
  const [okx, hyperliquid] = states.map((s) => s.contents.derivatives);
  const bySymbol = useMemo(
    () => new Map([...(okx ?? []), ...(hyperliquid ?? [])].map((d) => [d.symbol, d])),
    [okx, hyperliquid],
  );
  const rows = universe.rows
    .filter((r) => sectors.includes(r.asset.sector))
    .sort((a, b) => b.quote.volume - a.quote.volume);
  /** Contrat retenu pour une matière : celui qu'ouvre son nom, ou l'autre s'il manque. */
  const best = (code: string): Row | undefined => {
    const symbol = goodOf(code);
    const wanted = symbol && describeContract(symbol).code;
    return rows.find((r) => r.asset.symbol === symbol) ?? rows.find((r) => r.asset.code === wanted);
  };
  return { universe, states, bySymbol, rows, best };
}

const COLUMNS =
  "Contrat|Contract;Plateforme|Platform;Cours|Price:price;24 h:p2;7 j|7d:p1;30 j|30d:p1;90 j|90d:p1;Échangé, $|Traded, $:amount;Positions, $:amount;Financement, %/an|Funding, %/yr:c1;30 jours|30 days:spark";
const line = (r: Row, state: Derivative | undefined): Cell[] => [
  r.asset.name,
  VENUE_NAMES[r.asset.venue],
  priceCell(r),
  moveOf(r, 1),
  moveOf(r, 7),
  moveOf(r, 30),
  moveOf(r, 90),
  r.quote.volume,
  state?.interest ?? null,
  state && state.funding !== null ? yearly(state.funding, state.hours) : null,
  sparkCell(r),
  r.asset.symbol,
];
interface Choice {
  chosen: string;
  link: number;
}
const pickOf = (
  desk: { params: Choice; change: (c: Partial<Choice>) => void },
  chosen: Row | undefined,
): RowPick => ({
  is: (r) => r.at(-1) === chosen?.asset.symbol,
  on: (r) => {
    const symbol = r.at(-1) as string;
    desk.change({ chosen: symbol });
    showPair(symbol, desk.params.link);
  },
});
const closesOf = (r: Row | undefined): Series | undefined =>
  r?.base ? seriesOf(r.base, r.quote.last) : undefined;
const ratio = (a: Series | undefined, b: Series | undefined, key: string): Series =>
  combine(key, [a, b], (x, y) => (y ? x / y : null));

/** Une courbe sous son titre, sur la période choisie. */
function Past(props: {
  title: Text;
  curves: readonly Curve[];
  range: number;
  digits?: number;
  unit?: string;
  zero?: boolean;
  rebased?: boolean;
  width?: number;
}) {
  const known = props.curves.filter((c) => c.series?.days.length);
  const first = Math.min(...known.map((c) => c.series!.days[0]!));
  const { title, curves, range, width = 1, ...rest } = props;
  const end = today();
  return (
    <Section title={title} width={width}>
      <History
        title={title}
        curves={curves}
        from={known.length ? start(range, end, first) : end - 30}
        to={end}
        fill={curves.length === 1}
        {...rest}
      />
    </Section>
  );
}

/** Position nette des fonds spéculatifs sur les marchés à terme officiels. */
function funds(source: Source, group: Group): Cell[][] {
  return CONTRACTS.filter((c) => c.group === group).map((c): Cell[] => {
    const s = net(source.series, c.code, "fund");
    const place = s && last(placed(s))?.value;
    return [
      c.name,
      last(s)?.value ?? null,
      weekly(s),
      place === undefined ? null : place / 100,
      s ? s.values.slice(-52) : null,
    ];
  });
}
const FUNDS =
  "Marché officiel|Official market;Position nette, contrats|Net position, contracts:c0;Semaine|Week:c0;Place sur 3 ans|Place over 3 years:part;Un an|One year:spark";
const fundsTitle: Text = `${HOLDERS.fund.split("|")[0]!}, rapport de la CFTC|${HOLDERS.fund.split("|")[1]!}, CFTC report`;

const YEAR = new Date().getUTCFullYear();
const METALS = { tab: 0, chosen: goodOf("XAU")!, range: 12, link: 1 };
const MONTHS =
  "janv.|Jan;févr.|Feb;mars|Mar;avr.|Apr;mai|May;juin|Jun;juil.|Jul;août|Aug;sept.|Sep;oct.|Oct;nov.|Nov;déc.|Dec";
const RANGES = [1, 3, 6, 12, 0] as const;

function Metals(props: PanelProps) {
  const desk = useDesk(props, METALS, { tab: [0, 1], range: RANGES, link: LINKS });
  const { params, change: set, tr, number } = desk;
  const { universe, states, bySymbol, rows, best } = useGoods(["metal"]);
  const [positions, now, before, money, token] = useSources([
    { kind: "positions" },
    { kind: "curve", year: YEAR, real: true },
    { kind: "curve", year: YEAR - 1, real: true },
    { kind: "currencies" },
    { kind: "closes", symbol: "PAXGUSDT" },
  ]);
  const chosen = rows.find((r) => r.asset.symbol === params.chosen) ?? rows[0];
  const [gold, silver, platinum, palladium, copper] = ["XAU", "XAG", "XPT", "XPD", "XCU"].map(best);
  const real = useMemo(() => {
    const [a, b] = [before!.series.get("10Y"), now!.series.get("10Y")];
    return a && b
      ? { key: "10Y", days: [...a.days, ...b.days], values: [...a.values, ...b.values] }
      : (b ?? a);
  }, [before, now]);
  const dollar = money!.series.get("broad");
  const price = (r: Row | undefined) => (r ? number(r.quote.last, r.asset.digits) : null);
  const per = (a: Row | undefined, b: Row | undefined) =>
    a && b ? a.quote.last / b.quote.last : null;
  const [goldPast, silverPast] = [closesOf(gold), closesOf(silver)];
  const long = token!.series.get("close");
  const season = useMemo(() => {
    const all = months(long).filter((m) => !m.open);
    return Array.from({ length: 12 }, (_, m) =>
      summary(all.filter((x) => x.month === m).map((x) => x.value)),
    );
  }, [long]);
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      tabs={["Métaux|Metals", "Ce qui porte l'or|What drives gold"]}
      history={false}
      note={PERPETUAL}
      also={params.tab === 0 ? [...states, positions!] : [now!, money!, positions!, token!]}
      controls={
        <>
          <LinkPick value={params.link} onChange={(link) => set({ link })} />
          <RangePick value={params.range} options={RANGES} onChange={(range) => set({ range })} />
        </>
      }
    >
      <Line fixed>
        <Put
          block={facts(
            "En direct, en dollars|Live, in dollars",
            "Or, l'once|Gold, ounce:t;Argent, l'once|Silver, ounce:t;Platine, l'once|Platinum, ounce:t;Palladium, l'once|Palladium, ounce:t;Cuivre, la livre|Copper, pound:t;Or / argent|Gold / silver:n1;Or / platine|Gold / platinum:n2;Taux réel à 10 ans|10-year real yield:r2",
          )}
          data={{
            type: "facts",
            values: [
              price(gold),
              price(silver),
              price(platinum),
              price(palladium),
              price(copper),
              per(gold, silver),
              per(gold, platinum),
              last(real)?.value ?? null,
            ],
          }}
        />
      </Line>
      {params.tab === 0 ? (
        <>
          <Line weight={4}>
            <div className="column" style={{ flexGrow: 9 }}>
              <Put
                block={table("Contrats perpétuels|Perpetual contracts", COLUMNS)}
                data={{
                  type: "table",
                  rows: rows.map((r) => line(r, bySymbol.get(r.asset.symbol))),
                }}
                pick={pickOf(desk, chosen)}
              />
              <Put
                block={table(fundsTitle, FUNDS)}
                data={{ type: "table", rows: funds(positions!, "metal") }}
              />
            </div>
            <div className="column aside" style={{ flexGrow: 4 }}>
              {chosen && <Details row={chosen} />}
            </div>
          </Line>
          <Line weight={2}>
            <Past
              title="Once d'or en onces d'argent|Ounce of gold in ounces of silver"
              curves={[
                { name: "Or / argent|Gold / silver", series: ratio(goldPast, silverPast, "gs") },
              ]}
              range={params.range}
              digits={1}
            />
            <Past
              title="Base 100 : or, argent, platine, cuivre|Base 100: gold, silver, platinum, copper"
              curves={[
                { name: "Or|Gold", series: goldPast },
                { name: "Argent|Silver", series: silverPast },
                { name: "Platine|Platinum", series: closesOf(platinum) },
                { name: "Cuivre|Copper", series: closesOf(copper) },
              ]}
              range={params.range}
              rebased
            />
          </Line>
        </>
      ) : (
        <>
          <Line weight={3}>
            <Past
              title="Or, l'once en dollars|Gold, ounce in dollars"
              curves={[{ name: "Or|Gold", series: goldPast }]}
              range={params.range}
              digits={0}
            />
            <Past
              title="Taux réel américain à 10 ans, %|US 10-year real yield, %"
              curves={[{ name: "Taux réel|Real yield", series: real }]}
              range={params.range}
              unit="%"
            />
          </Line>
          <Line weight={3}>
            <Past
              title="Dollar, indice large de la Fed|Dollar, the Fed's broad index"
              curves={[{ name: "Dollar", series: dollar }]}
              range={params.range}
              digits={1}
            />
            <Past
              title="Fonds spéculatifs sur l'or, contrats nets (CFTC)|Hedge funds on gold, net contracts (CFTC)"
              curves={[
                {
                  name: "Position nette|Net position",
                  series: net(positions!.series, "088691", "fund"),
                },
              ]}
              range={params.range}
              digits={0}
              zero
            />
          </Line>
          <Line weight={2}>
            <Put
              block={plot(
                `${tr("Variation moyenne de l'or par mois, %, par le jeton PAXG depuis|Average gold change by month, %, through the PAXG token since")} ${long ? desk.month(long.days[0]) : "–"}`,
                "Moyenne|Average",
                { style: "bars", x: MONTHS, digits: 1, unit: "%" },
              )}
              data={{
                type: "plot",
                x: MONTHS.split(";"),
                values: [season.map((s) => s?.mean ?? null)],
              }}
            />
          </Line>
        </>
      )}
    </PairFrame>
  );
}

const ENERGY = { tab: 0, chosen: goodOf("WTI")!, range: 6, link: 1 };
/** Gallons dans un baril : le fioul se cote au gallon. */
const GALLONS = 42;

function Energy(props: PanelProps) {
  const desk = useDesk(props, ENERGY, { tab: [0], range: RANGES, link: LINKS });
  const { params, change: set, number } = desk;
  const { universe, states, bySymbol, rows, best } = useGoods(["energy"]);
  const [positions] = useSources([{ kind: "positions" }]);
  const chosen = rows.find((r) => r.asset.symbol === params.chosen) ?? rows[0];
  const [wti, brent, gas, oil] = ["WTI", "BRENT", "NATGAS", "HO"].map(best);
  const [a, b, o] = [closesOf(wti), closesOf(brent), closesOf(oil)];
  const gap = combine("gap", [b, a], (x, y) => x - y);
  const margin = combine("margin", [o, a], (x, y) => x * GALLONS - y);
  const price = (r: Row | undefined) => (r ? number(r.quote.last, 2) : null);
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      history={false}
      note={`${PERPETUAL.split("|")[0]!} La courbe à terme et les stocks américains attendent leur source : voir COURBES et STOCKS.|${PERPETUAL.split("|")[1]!} The forward curve and US inventories await their source: see COURBES and STOCKS.`}
      also={[...states, positions!]}
      controls={
        <>
          <LinkPick value={params.link} onChange={(link) => set({ link })} />
          <RangePick value={params.range} options={RANGES} onChange={(range) => set({ range })} />
        </>
      }
    >
      <Line fixed>
        <Put
          block={facts(
            "En direct, en dollars|Live, in dollars",
            "WTI, le baril|WTI, barrel:t;Brent, le baril|Brent, barrel:t;Brent moins WTI|Brent minus WTI:c2;Gaz naturel|Natural gas:t;Fioul, le gallon|Heating oil, gallon:t;Fioul moins WTI, le baril|Heating oil minus WTI, barrel:c2",
          )}
          data={{
            type: "facts",
            values: [
              price(wti),
              price(brent),
              wti && brent ? brent.quote.last - wti.quote.last : null,
              gas ? number(gas.quote.last, 3) : null,
              oil ? number(oil.quote.last, 4) : null,
              oil && wti ? oil.quote.last * GALLONS - wti.quote.last : null,
            ],
          }}
        />
      </Line>
      <Line weight={4}>
        <div className="column" style={{ flexGrow: 9 }}>
          <Put
            block={table("Contrats perpétuels|Perpetual contracts", COLUMNS)}
            data={{ type: "table", rows: rows.map((r) => line(r, bySymbol.get(r.asset.symbol))) }}
            pick={pickOf(desk, chosen)}
          />
          <Put
            block={table(fundsTitle, FUNDS)}
            data={{ type: "table", rows: funds(positions!, "energy") }}
          />
        </div>
        <div className="column aside" style={{ flexGrow: 4 }}>
          {chosen && <Details row={chosen} />}
        </div>
      </Line>
      <Line weight={2}>
        <Past
          title="Brent moins WTI, $ par baril|Brent minus WTI, $ per barrel"
          curves={[{ name: "Écart|Gap", series: gap }]}
          range={params.range}
        />
        <Past
          title="Fioul moins WTI, $ par baril : marge brute de raffinage|Heating oil minus WTI, $ per barrel: gross refining margin"
          curves={[{ name: "Marge|Margin", series: margin }]}
          range={params.range}
        />
      </Line>
    </PairFrame>
  );
}

const GOODS = { tab: 0, chosen: goodOf("XAU")!, range: 6, link: 1 };
const SHOWN = ["XAU", "XAG", "XPT", "XPD", "XCU", "WTI", "BRENT", "NATGAS"] as const;
const DAYS = 90;

function Goods(props: PanelProps) {
  const desk = useDesk(props, GOODS, { tab: [0], range: RANGES, link: LINKS });
  const { params, change: set } = desk;
  const { universe, states, bySymbol, best } = useGoods(["metal", "energy", "goods"]);
  const [positions] = useSources([{ kind: "positions" }]);
  const kept = SHOWN.flatMap((c) => best(c) ?? []);
  const chosen = kept.find((r) => r.asset.symbol === params.chosen) ?? kept[0];
  const names = kept.map((r) => r.asset.code).join(";") || " ";
  const values = kept.map((a) =>
    kept.map((b) =>
      a === b || !a.base || !b.base ? null : correlation(...paired(a.base, b.base, DAYS)),
    ),
  );
  const curve = (code: string): Curve => {
    const r = best(code);
    return { name: r?.asset.name ?? code, series: closesOf(r) };
  };
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      history={false}
      note={`${PERPETUAL.split("|")[0]!} Aucune source gratuite ne cote l'agriculture en direct : seules ses positions sont là.|${PERPETUAL.split("|")[1]!} No free source quotes farm goods live: only their positions are here.`}
      also={[...states, positions!]}
      controls={
        <>
          <LinkPick value={params.link} onChange={(link) => set({ link })} />
          <RangePick value={params.range} options={RANGES} onChange={(range) => set({ range })} />
        </>
      }
    >
      <Line weight={5}>
        <div className="column" style={{ flexGrow: 9 }}>
          <Put
            block={table("Métaux et énergie|Metals and energy", COLUMNS)}
            data={{ type: "table", rows: kept.map((r) => line(r, bySymbol.get(r.asset.symbol))) }}
            pick={pickOf(desk, chosen)}
          />
          <Put
            block={table(
              "Agriculture : fonds spéculatifs, rapport de la CFTC|Farm goods: hedge funds, CFTC report",
              FUNDS,
            )}
            data={{ type: "table", rows: funds(positions!, "farm") }}
          />
        </div>
        <div className="column aside" style={{ flexGrow: 4 }}>
          {chosen && <Details row={chosen} />}
        </div>
      </Line>
      <Line weight={3} stack>
        <Past
          title="Base 100 : or, cuivre, WTI, gaz naturel|Base 100: gold, copper, WTI, natural gas"
          curves={["XAU", "XCU", "WTI", "NATGAS"].map(curve)}
          range={params.range}
          rebased
          width={5}
        />
        <Put
          width={4}
          block={matrix(
            `Corrélation sur ${DAYS} jours|Correlation over ${DAYS} days`,
            names,
            names,
            {
              limit: 1,
            },
          )}
          data={{ type: "matrix", values }}
        />
      </Line>
    </PairFrame>
  );
}
export const modules: PanelModule[] = [
  { code: "METAUX", aliases: ["METALS"], Panel: Metals, flush: true },
  { code: "ENERGIE", aliases: ["ENERGY"], Panel: Energy, flush: true },
  { code: "MATIERES", aliases: ["GLCO", "CMDS", "COMMO"], Panel: Goods, flush: true },
];
