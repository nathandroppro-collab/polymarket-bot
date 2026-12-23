import { showPair } from "../dock";
import { useDesk, type Desk } from "../macro/Frame";
import { LINKS } from "../market/instruments";
import type { PanelModule, PanelProps } from "../modules";
import {
  activity,
  FULL,
  moveOf,
  PERIODS,
  PERIOD_NAMES,
  priceCell,
  sparkCell,
  type Period,
  capOf,
} from "../pairs/cells";
import { compact } from "../pairs/format";
import { ClassPick, FLOORS, FloorPick, LinkPick, PairFrame, VenuePick } from "../pairs/Frame";
import { SECTORS, type SectorId } from "../pairs/sectors";
import { place, rsi } from "../pairs/stats";
import { CLASSES, classesOf, inClass, type ClassId, type Row } from "../pairs/assets";
import { useUniverse, type Universe } from "../pairs/universe";
import { VENUES, type Venue } from "../pairs/venue";
import { scatter, table, tree, type Cell, type Leaf, type Text } from "../screens/model";
import { Line, Put, type RowPick } from "../screens/Screen";

const CLASS_IDS = Object.keys(CLASSES) as ClassId[];
const TOP = 40;

/** Une variation connue, prête à classer. */
interface Moved {
  row: Row;
  move: number;
}
const moved = (rows: readonly Row[], period: Period): Moved[] =>
  rows.flatMap((row) => {
    const move = moveOf(row, period);
    return move === null ? [] : [{ row, move }];
  });
const median = (values: readonly number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : null;
};

export function PeriodPick(props: {
  value: number;
  onChange: (p: Period) => void;
  tr: (t: Text) => string;
}) {
  return (
    <span className="segments range" role="group" aria-label={props.tr("Période|Period")}>
      {PERIODS.map((p) => (
        <button key={p} aria-pressed={p === props.value} onClick={() => props.onChange(p)}>
          {props.tr(PERIOD_NAMES[p])}
        </button>
      ))}
    </span>
  );
}

const NORMAL = {
  tab: 0,
  venue: "binance",
  kind: "all",
  period: 1,
  floor: 1e6,
  link: 1,
  chosen: "",
};
type MoversDesk = Desk<typeof NORMAL>;
const TABS = ["Classements|Rankings", "Activité|Activity", "Extrêmes|Extremes", "Nuage|Scatter"];

function useSelection(desk: MoversDesk, universe: Universe) {
  const { params, change: set } = desk;
  const rows = universe.rows.filter(
    (r) => inClass(r.asset, params.kind as ClassId) && r.quote.volume >= params.floor,
  );
  const choose = (symbol: string) => {
    set({ chosen: symbol });
    showPair(symbol, params.link);
  };
  const pick: RowPick = {
    is: (r) => r.at(-1) === params.chosen,
    on: (r) => choose(r.at(-1) as string),
  };
  return { rows, pick, choose };
}

function Movers(props: PanelProps) {
  const desk = useDesk(props, NORMAL, {
    tab: [0, 1, 2, 3],
    venue: VENUES,
    kind: CLASS_IDS,
    period: PERIODS,
    floor: FLOORS,
    link: LINKS,
  });
  const { params, change: set, tr } = desk;
  const universe = useUniverse([params.venue as Venue]);
  const { rows, pick, choose } = useSelection(desk, universe);
  const period = params.period as Period;
  const all = moved(rows, period);
  const name = tr(PERIOD_NAMES[period]);
  const columns = `Paire|Pair;Nom|Name:cut@10;${name}:p2;Cours|Price:price;Échangé|Traded:amount;Activité|Activity:n1;30 jours|30 days:spark`;
  const line = ({ row, move }: Moved): Cell[] => [
    row.asset.code,
    row.asset.name,
    move,
    priceCell(row),
    row.quote.volume,
    activity(row),
    sparkCell(row),
    row.asset.symbol,
  ];
  const ranked = (list: Moved[], sign: 1 | -1) =>
    list
      .filter((m) => m.move * sign > 0)
      .sort((a, b) => sign * (b.move - a.move))
      .slice(0, TOP)
      .map(line);
  const busy = all.filter((m) => activity(m.row) !== null);
  const edge = (high: boolean) =>
    all
      .flatMap((m) => {
        const at = m.row.base && place(m.row.base, m.row.quote.last);
        // Moins d'un trimestre d'histoire : un extrême d'un an n'aurait pas de sens.
        return at === null || m.row.base!.closes.length < 90 ? [] : [{ ...m, at }];
      })
      .sort((a, b) => (high ? b.at - a.at : a.at - b.at))
      .slice(0, TOP)
      .map(({ row, move, at }): Cell[] => [
        row.asset.code,
        row.asset.name,
        at,
        move,
        row.base && rsi(row.base, row.quote.last),
        priceCell(row),
        sparkCell(row, 90),
        row.asset.symbol,
      ]);
  const extremes = `Paire|Pair;Nom|Name:cut@10;Place sur un an|One-year range:part;${name}:p2;RSI:n0;Cours|Price:price;90 jours|90 days:spark`;
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      tabs={TABS}
      history={params.tab > 0 || period !== 1}
      controls={
        <>
          <VenuePick value={params.venue} onChange={(venue) => set({ venue, kind: "all" })} />
          <ClassPick
            value={params.kind as ClassId}
            options={classesOf(universe.assets)}
            onChange={(kind) => set({ kind })}
          />
          <FloorPick value={params.floor} onChange={(floor) => set({ floor })} />
          <LinkPick value={params.link} onChange={(link) => set({ link })} />
          <PeriodPick value={period} onChange={(p) => set({ period: p })} tr={tr} />
        </>
      }
    >
      {params.tab === 0 && (
        <Line>
          <Put
            block={table(`${tr("Plus fortes hausses|Top gainers")}, ${name}`, columns)}
            data={{ type: "table", rows: ranked(all, 1) }}
            pick={pick}
          />
          <Put
            block={table(`${tr("Plus fortes baisses|Top losers")}, ${name}`, columns)}
            data={{ type: "table", rows: ranked(all, -1) }}
            pick={pick}
          />
        </Line>
      )}
      {params.tab === 1 && (
        <Line>
          <Put
            block={table(
              "Volume inhabituel : 24 h contre une journée ordinaire|Unusual volume: 24h versus a usual day",
              columns,
            )}
            data={{
              type: "table",
              rows: [...busy]
                .sort((a, b) => activity(b.row)! - activity(a.row)!)
                .slice(0, TOP)
                .map(line),
            }}
            pick={pick}
          />
          <Put
            block={table("Plus échangées en 24 h|Most traded over 24h", columns)}
            data={{
              type: "table",
              rows: [...all]
                .sort((a, b) => b.row.quote.volume - a.row.quote.volume)
                .slice(0, TOP)
                .map(line),
            }}
            pick={pick}
          />
        </Line>
      )}
      {params.tab === 2 && (
        <Line>
          <Put
            block={table("Près du plus haut d'un an|Near the one-year high", extremes)}
            data={{ type: "table", rows: edge(true) }}
            pick={pick}
          />
          <Put
            block={table("Près du plus bas d'un an|Near the one-year low", extremes)}
            data={{ type: "table", rows: edge(false) }}
            pick={pick}
          />
        </Line>
      )}
      {params.tab === 3 && (
        <Line>
          <Put
            block={scatter(
              `${tr("Variation et activité|Change and activity")}, ${name}`,
              "Activité, 1 = journée ordinaire|Activity, 1 = usual day",
              "Variation, %|Change, %",
              " ",
              1,
            )}
            data={{
              type: "scatter",
              cross: [1, 0],
              tones: [
                "Cryptos, matières, devises|Coins, commodities, FX",
                "Actions et fonds|Shares and funds",
              ],
              points: busy
                // Au-delà de dix fois l'habitude, un seul point écraserait tous les autres.
                .map((m) => ({ ...m, x: Math.min(10, activity(m.row)!) }))
                .sort((a, b) => b.row.quote.volume - a.row.quote.volume)
                .slice(0, 150)
                .map(({ row, move, x }) => ({
                  label: row.asset.code,
                  x,
                  y: move,
                  tone: row.asset.share ? 1 : 0,
                })),
            }}
            choose={{
              is: (code) => rows.find((r) => r.asset.symbol === params.chosen)?.asset.code === code,
              on: (code) => {
                const row = rows.find((r) => r.asset.code === code);
                if (row) choose(row.asset.symbol);
              },
            }}
          />
        </Line>
      )}
    </PairFrame>
  );
}

const MAP = {
  tab: 0,
  venue: "binance",
  kind: "coins",
  period: 1,
  size: "cap",
  link: 1,
  chosen: "",
};
const MAP_TABS = ["Carte|Map", "Secteurs|Sectors"];
const SIZES: readonly (readonly [string, Text])[] = [
  ["cap", "Taille : capitalisation|Size: market cap"],
  ["volume", "Taille : montant échangé|Size: traded value"],
];

function MapPanel(props: PanelProps) {
  const desk = useDesk(props, MAP, {
    tab: [0, 1],
    venue: VENUES,
    kind: CLASS_IDS,
    period: PERIODS,
    size: SIZES.map(([s]) => s),
    link: LINKS,
  });
  const { params, change: set, tr, settings, signed } = desk;
  const universe = useUniverse([params.venue as Venue]);
  const period = params.period as Period;
  const rows = universe.rows.filter((r) => inClass(r.asset, params.kind as ClassId));
  // Aucune source gratuite ne donne la capitalisation des sociétés.
  const byCap = params.size === "cap" && params.kind === "coins" && universe.coins !== null;
  const sizeOf = (r: Row) => (byCap ? (capOf(r) ?? 0) : r.quote.volume);
  const known = moved(rows, period).filter((m) => sizeOf(m.row) > 0);
  const sectors = (Object.keys(SECTORS) as SectorId[])
    .map((id) => ({ id, own: known.filter((m) => m.row.asset.sector === id) }))
    .filter((s) => s.own.length)
    .map((s) => ({ ...s, size: s.own.reduce((n, m) => n + sizeOf(m.row), 0) }))
    .sort((a, b) => b.size - a.size);
  const choose = (symbol: string) => {
    set({ chosen: symbol });
    showPair(symbol, params.link);
  };
  const leaf = ({ row, move }: Moved, group: number): Leaf => ({
    label: row.asset.code,
    group,
    // La racine carrée laisse voir les petites à côté du bitcoin.
    size: Math.sqrt(sizeOf(row)),
    value: move,
    key: row.asset.symbol,
    hint: `${tr(row.asset.name)} · ${signed(move, 2)} % · ${tr("échangé|traded")} ${compact(row.quote.volume, settings)}${row.asset.coin ? ` · ${tr("capitalisation|market cap")} ${compact(capOf(row)!, settings)}` : ""}`,
  });
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      tabs={MAP_TABS}
      history={period !== 1}
      shows={["tracks", "coins"]}
      controls={
        <>
          <VenuePick value={params.venue} onChange={(venue) => set({ venue })} />
          <ClassPick
            value={params.kind as ClassId}
            options={classesOf(universe.assets)}
            onChange={(kind) => set({ kind })}
          />
          {params.kind === "coins" && (
            <span className="segments">
              {SIZES.map(([s, name]) => (
                <button key={s} aria-pressed={s === params.size} onClick={() => set({ size: s })}>
                  {tr(name)}
                </button>
              ))}
            </span>
          )}
          <LinkPick value={params.link} onChange={(link) => set({ link })} />
          <PeriodPick value={period} onChange={(p) => set({ period: p })} tr={tr} />
        </>
      }
    >
      {params.tab === 0 ? (
        <Line>
          <Put
            block={tree(
              `${tr(byCap ? "Surface : racine de la capitalisation|Area: square root of market cap" : "Surface : racine du montant échangé en 24 h|Area: square root of 24h traded value")}. ${tr("Couleur : variation|Colour: change")}, ${tr(PERIOD_NAMES[period])}`,
              sectors.map((s) => SECTORS[s.id]).join(";"),
              FULL[period],
            )}
            data={{
              type: "tree",
              items: sectors.flatMap((s, i) =>
                [...s.own]
                  .sort((a, b) => sizeOf(b.row) - sizeOf(a.row))
                  .slice(0, 40)
                  .map((m) => leaf(m, i)),
              ),
            }}
            choose={{ is: (key) => key === params.chosen, on: choose }}
          />
        </Line>
      ) : (
        <Line>
          <Put
            block={table(
              `${tr("Secteurs|Sectors")}, ${tr(PERIOD_NAMES[period])}`,
              `Secteur|Sector;Paires|Pairs:n0;Médiane|Median:p2;En hausse|Rising:part;${byCap ? "Capitalisation|Market cap" : "Échangé en 24 h|Traded in 24h"}:amount;Part|Share:part;Meilleure|Best;Variation|Change:p1;Pire|Worst;Variation |Change :p1`,
            )}
            data={{
              type: "table",
              rows: sectors.map(({ id, own, size }): Cell[] => {
                const sorted = [...own].sort((a, b) => b.move - a.move);
                const [best, worst] = [sorted[0]!, sorted.at(-1)!];
                return [
                  SECTORS[id],
                  own.length,
                  median(own.map((m) => m.move)),
                  own.filter((m) => m.move > 0).length / own.length,
                  size,
                  size / sectors.reduce((n, s) => n + s.size, 0),
                  best.row.asset.code,
                  best.move,
                  worst.row.asset.code,
                  worst.move,
                ];
              }),
            }}
          />
        </Line>
      )}
    </PairFrame>
  );
}

export const modules: PanelModule[] = [
  { code: "ACTIFS", aliases: ["MOST", "MOVERS", "HAUSSES", "BAISSES"], Panel: Movers, flush: true },
  { code: "CARTE", aliases: ["MAP", "TREEMAP"], Panel: MapPanel, flush: true },
];
