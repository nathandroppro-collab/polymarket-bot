import { useMemo } from "react";
import { useDesk } from "../macro/Frame";
import { History } from "../macro/History";
import { shift, today } from "../macro/math";
import type { Series } from "../macro/source";
import type { PanelModule, PanelProps } from "../modules";
import { inClass, type ClassId, type Row } from "../pairs/assets";
import { breadth, histogram } from "../pairs/breadth";
import { moveOf } from "../pairs/cells";
import { ClassPick, FLOORS, FloorPick, PairFrame, VenuePick } from "../pairs/Frame";
import { groupIndex, quadrant, rotation, type Rotation } from "../pairs/rotation";
import { isShareSector, SECTORS, type SectorId } from "../pairs/sectors";
import { average, type Base } from "../pairs/stats";
import { useUniverse } from "../pairs/universe";
import { VENUES, type Venue } from "../pairs/venue";
import { facts, plot, scatter, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const KINDS = ["all", "coins", "shares"] as const satisfies readonly ClassId[];
const BREADTH = { tab: 0, venue: "binance", kind: "coins", floor: 1e6, months: 12 };
const EDGES = [-20, -10, -5, -2, 0, 2, 5, 10, 20];
const BINS: Text[] = [
  "≤ −20",
  "−20 à −10|−20 to −10",
  "−10 à −5|−10 to −5",
  "−5 à −2|−5 to −2",
  "−2 à 0|−2 to 0",
  "0 à 2|0 to 2",
  "2 à 5|2 to 5",
  "5 à 10|5 to 10",
  "10 à 20|10 to 20",
  "≥ 20",
];
const NOTE =
  "Calculé par Orvane sur les paires contre dollar ou les contrats en cotation aujourd'hui : ceux qui ont disparu manquent au passé.|Computed by Orvane from the dollar pairs or contracts listed today: those since removed are missing from the past.";

const series = (key: string, days: readonly number[], values: readonly number[]): Series => {
  const kept = days.map((d, i) => [d, values[i]!] as const).filter(([, v]) => !Number.isNaN(v));
  return { key, days: kept.map((k) => k[0]), values: kept.map((k) => k[1]) };
};
const part = (list: readonly (boolean | null)[]) => {
  const known = list.filter((v) => v !== null);
  return known.length ? known.filter(Boolean).length / known.length : null;
};
const median = (values: readonly number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1]! + s[s.length >> 1]!) / 2 : null;
};

/** L'histoire ne dépend que des paires retenues, pas de leurs cours. */
function usePast(bases: ReadonlyMap<string, Base>, names: string) {
  return useMemo(() => {
    const kept = names.split(" ").flatMap((s) => bases.get(s) ?? []);
    const end = Math.max(...kept.map((b) => b.first + b.closes.length - 1));
    return kept.length ? breadth(kept, end) : null;
  }, [bases, names]);
}

function BreadthPanel(props: PanelProps) {
  const desk = useDesk(props, BREADTH, {
    tab: [0],
    venue: VENUES,
    kind: KINDS,
    floor: FLOORS,
  });
  const { params, change: set, tr } = desk;
  const universe = useUniverse([params.venue as Venue]);
  const rows = universe.rows.filter(
    (r) => inClass(r.asset, params.kind as ClassId) && r.quote.volume >= params.floor,
  );
  const names = rows.flatMap((r) => (r.base ? [r.asset.symbol] : [])).join(" ");
  const past = usePast(universe.bases, names);
  const moves = rows.map((r) => moveOf(r, 1)!);
  const [up, down] = [moves.filter((m) => m > 0).length, moves.filter((m) => m < 0).length];
  const volume = (list: readonly Row[]) => list.reduce((n, r) => n + r.quote.volume, 0);
  const above = (n: 50 | 200) =>
    part(
      rows.map((r) => {
        const mean = r.base && average(r.base, r.quote.last, n);
        return mean ? r.quote.last > mean : null;
      }),
    );
  const aged = rows.filter((r) => (r.base?.closes.length ?? 0) >= 90);
  const { coins } = universe;
  const last = past?.days.at(-1) ?? today() - 1;
  const from = shift(last, -params.months);
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      shows={["tracks", "coins"]}
      note={NOTE}
      controls={
        <>
          <VenuePick value={params.venue} onChange={(venue) => set({ venue })} />
          <ClassPick
            options={KINDS}
            value={params.kind as ClassId}
            onChange={(kind) => set({ kind })}
          />
          <FloorPick value={params.floor} onChange={(floor) => set({ floor })} />
        </>
      }
    >
      <Line fixed>
        <Put
          block={facts(
            `${rows.length} ${tr("paires, sur 24 heures|pairs, over 24 hours")}`,
            [
              "En hausse|Rising:n0;En baisse|Falling:n0;Variation médiane|Median change:p2",
              "Volume en hausse|Rising volume:part;Au-dessus de la moyenne 50 j|Above 50-day average:part",
              "Au-dessus de la moyenne 200 j|Above 200-day average:part",
              "Plus hauts d'un an|One-year highs:n0;Plus bas d'un an|One-year lows:n0",
              ...(params.kind === "coins" && coins
                ? [
                    "Capitalisation totale|Total market cap:amount;Part du bitcoin|Bitcoin share:r1;Part de l'ether|Ether share:r1",
                  ]
                : []),
            ].join(";"),
          )}
          data={{
            type: "facts",
            values: [
              up,
              down,
              median(moves),
              volume(rows.filter((r) => moveOf(r, 1)! > 0)) / (volume(rows) || 1),
              above(50),
              above(200),
              aged.filter((r) => r.quote.high >= r.base!.high).length,
              aged.filter((r) => r.quote.low <= r.base!.low).length,
              ...(params.kind === "coins" && coins
                ? [coins.total, coins.bitcoin, coins.ether]
                : []),
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Section title={tr("Paires au-dessus de leur moyenne, %|Pairs above their average, %")}>
          {past && (
            <History
              title="Paires au-dessus de leur moyenne|Pairs above their average"
              curves={[
                { name: "50 jours|50 days", series: series("50", past.days, past.above50) },
                { name: "200 jours|200 days", series: series("200", past.days, past.above200) },
              ]}
              from={from}
              to={last}
              digits={0}
              unit="%"
            />
          )}
        </Section>
        <Section
          title={tr("Cumul des hausses moins les baisses|Cumulative advances minus declines")}
        >
          {past && (
            <History
              title="Ligne des hausses et des baisses|Advance-decline line"
              curves={[{ name: "Cumul|Cumulative", series: series("line", past.days, past.line) }]}
              from={from}
              to={last}
              digits={0}
            />
          )}
        </Section>
      </Line>
      <Line weight={2}>
        <Put
          width={3}
          block={plot(
            "Nouveaux plus hauts et plus bas d'un an, 60 derniers jours|New one-year highs and lows, last 60 days",
            "Plus hauts|Highs;Plus bas|Lows",
            { style: "bars", digits: 0, opposite: true },
          )}
          data={
            past && {
              type: "plot",
              x: past.days.slice(-60).map((d) => desk.date(d).slice(0, 5)),
              values: [past.highs.slice(-60), past.lows.slice(-60).map((v) => -v)],
            }
          }
        />
        <Put
          width={2}
          block={plot(
            "Répartition des variations sur 24 h, %|Distribution of 24h changes, %",
            "Paires|Pairs",
            {
              style: "bars",
              digits: 0,
            },
          )}
          data={{ type: "plot", x: BINS.map((b) => tr(b)), values: [histogram(moves, EDGES)] }}
        />
      </Line>
    </PairFrame>
  );
}

const ROTATION = { tab: 0, venue: "binance", kind: "coins", against: "bitcoin", chosen: "" };
const AGAINST: readonly (readonly [string, Text])[] = [
  ["bitcoin", "Contre le bitcoin|Versus bitcoin"],
  ["market", "Contre l'ensemble|Versus all"],
];
const QUADRANTS: Text[] = [
  "En tête|Leading",
  "Ralentit|Weakening",
  "En retard|Lagging",
  "S'améliore|Improving",
];
const LENGTH = 220;
const ROTATION_NOTE =
  "Force : écart entre le rapport du secteur à la référence et sa moyenne de 60 jours, en %. Élan : gain de force en 10 jours, en points. Traînée : huit semaines. Indices à poids égaux, calculés par Orvane.|Strength: gap between the sector's ratio to the reference and its 60-day average, in %. Momentum: strength gained in 10 days, in points. Trail: eight weeks. Equal-weight indices computed by Orvane.";

function RotationPanel(props: PanelProps) {
  const desk = useDesk(props, ROTATION, {
    tab: [0],
    venue: VENUES,
    kind: ["coins", "shares"],
    against: AGAINST.map(([a]) => a),
  });
  const { params, change: set, tr } = desk;
  const universe = useUniverse([params.venue as Venue]);
  const { assets, bases } = universe;
  const isShares = params.kind === "shares";
  const against = isShares ? "market" : params.against;
  const found = useMemo(() => {
    const groups = new Map<SectorId, Base[]>();
    for (const a of assets) {
      // Chez Binance, une même cryptomonnaie se cote aussi en euros ou en bitcoins.
      if (a.venue === "binance" && a.quote !== "USDT") continue;
      if (!inClass(a, isShares ? "shares" : "coins")) continue;
      const base = bases.get(a.symbol);
      if (base) groups.set(a.sector, [...(groups.get(a.sector) ?? []), base]);
    }
    const all = [...groups.values()].flat();
    const end = Math.max(...all.map((b) => b.first + b.closes.length - 1));
    // Les jetons d'actions n'existent que depuis l'été 2026.
    const length = isShares ? 150 : LENGTH;
    const bitcoin = ["BTCUSDT", "BTC-USDT-SWAP", "hl:BTC"].map((s) => bases.get(s)).find(Boolean);
    const reference = groupIndex(against === "bitcoin" && bitcoin ? [bitcoin] : all, end, length);
    return [...groups]
      .filter(([id, own]) => own.length >= 3 && isShareSector(id) === isShares)
      .flatMap(([id, own]) => {
        const r = rotation(groupIndex(own, end, length), reference);
        return r ? [{ id, count: own.length, r }] : [];
      })
      .sort((a, b) => a.r.strength - b.r.strength)
      .reverse();
  }, [against, assets, bases, isShares]);
  const chosen = found.find((f) => f.id === params.chosen) ?? found[0];
  const nameOf = (id: SectorId) => tr(SECTORS[id]);
  const byName = (name: string) => found.find((f) => nameOf(f.id) === name);
  const trailOf = (r: Rotation) => r.trail.map((p) => [p.strength, p.momentum] as const);
  return (
    <PairFrame
      desk={desk}
      universe={universe}
      shows={["tracks"]}
      note={ROTATION_NOTE}
      controls={
        <>
          <VenuePick value={params.venue} onChange={(venue) => set({ venue, chosen: "" })} />
          <ClassPick
            options={["coins", "shares"]}
            value={params.kind as ClassId}
            onChange={(kind) => set({ kind, chosen: "" })}
          />
          {!isShares && (
            <span className="segments">
              {AGAINST.map(([a, name]) => (
                <button key={a} aria-pressed={a === against} onClick={() => set({ against: a })}>
                  {tr(name)}
                </button>
              ))}
            </span>
          )}
        </>
      }
    >
      <Line weight={3}>
        <Put
          width={6}
          block={scatter(
            "Force relative et élan|Relative strength and momentum",
            "Force, %|Strength, %",
            "Élan, points|Momentum, points",
            " ",
            2,
          )}
          data={{
            type: "scatter",
            cross: [0, 0],
            points: found.map(({ id, r }) => ({
              label: nameOf(id),
              x: r.strength,
              y: r.momentum,
              tone: [2, 0, 3, 1][quadrant(r)]!,
              trail: trailOf(r),
            })),
          }}
          choose={{
            is: (name) => byName(name)?.id === chosen?.id,
            on: (name) => set({ chosen: byName(name)?.id ?? "" }),
          }}
        />
        <Put
          width={5}
          block={table(
            "Secteurs|Sectors",
            "Secteur|Sector;Position|Position;Force, %|Strength, %:c1;Élan|Momentum:c1;Paires|Pairs:n0;Rapport|Ratio:spark",
          )}
          data={{
            type: "table",
            rows: found.map(({ id, count, r }): Cell[] => [
              nameOf(id),
              tr(QUADRANTS[quadrant(r)]!),
              r.strength,
              r.momentum,
              count,
              r.ratio.filter((_, i) => i % 3 === 0),
              id,
            ]),
          }}
          pick={{
            is: (r) => r.at(-1) === chosen?.id,
            on: (r) => set({ chosen: r.at(-1) as string }),
          }}
        />
      </Line>
      {chosen && (
        <Line weight={2}>
          <Put
            block={plot(
              `${nameOf(chosen.id)} : ${tr("rapport à la référence, 100 au départ|ratio to the reference, 100 at start")}`,
              "Rapport|Ratio",
              { style: "line", digits: 1 },
            )}
            data={{
              type: "plot",
              x: chosen.r.ratio.map((_, i) =>
                desk.date(today() - 1 - (chosen.r.ratio.length - 1 - i)).slice(0, 5),
              ),
              values: [chosen.r.ratio],
            }}
          />
        </Line>
      )}
    </PairFrame>
  );
}

export const modules: PanelModule[] = [
  { code: "AMPLEUR", aliases: ["BREADTH"], Panel: BreadthPanel, flush: true },
  { code: "ROTATION", aliases: ["RRG", "SECTEURS"], Panel: RotationPanel, flush: true },
];
