import { useMemo } from "react";
import { added, moved } from "../chain/math";
import { seriesOf } from "../derivs/math";
import { RangePick } from "../macro/controls";
import { Frame, useDesk } from "../macro/Frame";
import { combine } from "../macro/math";
import { Past } from "../macro/Past";
import { useSource, type Curve, type Series, type Stable } from "../macro/source";
import type { PanelModule, PanelProps } from "../modules";
import { facts, matrix, table, type Cell, type Text } from "../screens/model";
import { Line, Put } from "../screens/Screen";

const BILLION = 1e9;
const RANGES = [3, 6, 12, 24, 60, 0] as const;
const STABLES = { tab: 0, range: 24 };
const TABS: readonly Text[] = ["Offre|Supply", "Réseaux|Chains", "Écarts au dollar|Dollar gaps"];
const NOTES: readonly Text[] = [
  "Un stablecoin est un jeton qui vise un cours fixe, presque toujours un dollar. Leur offre est la réserve d'achat du marché : elle monte quand l'argent entre. Montants au pair pour le dollar, au cours du jour pour l'euro et les autres monnaies.|A stablecoin is a token aiming at a fixed price, almost always one dollar. Their supply is the market's buying reserve: it rises when money comes in. Amounts at par for the dollar, at the day's price for the euro and other currencies.",
  "Montant de stablecoins présent sur chaque réseau, et celui qui y domine.|Amount of stablecoins on each chain, and the dominant one.",
  "Jetons de plus de dix millions de dollars qui visent un dollar. Un jeton qui verse des intérêts dans son cours vaut plus d'un dollar sans être en difficulté.|Tokens above ten million dollars aiming at one dollar. A token that pays interest through its price is worth more than a dollar without being in trouble.",
];
const BACKINGS: Record<Stable["backing"], Text> = {
  fiat: "Monnaie et bons|Cash and bills",
  crypto: "Cryptomonnaies|Crypto",
  algorithmic: "Algorithme|Algorithm",
};
/** Écart au dollar à partir duquel un jeton est compté, en points de base. */
const FAR = 50;
const LEAST = 1e7;
const TOP = 8;

const change = (now: number, before: number | null) => (before ? (now / before - 1) * 100 : null);
const billions = (s: Series | undefined): Series | undefined =>
  s && { ...s, values: s.values.map((v) => v / BILLION) };
/** Écart au dollar, en points de base ; rien pour une autre monnaie. */
const gapOf = (s: Stable) => (s.peg === "USD" && s.price !== null ? (s.price - 1) * 10_000 : null);

function Panel(props: PanelProps) {
  const desk = useDesk(props, STABLES, { tab: [0, 1, 2], range: RANGES });
  const { params, change: set, tr, number } = desk;
  const source = useSource({ kind: "stables" });
  const { list = [], chains = [], curves } = source.contents.stables ?? {};
  const past = useMemo(
    () =>
      (curves ?? []).map((c: Curve) => ({
        key: c.key,
        series: billions(seriesOf(curves, c.key)),
      })),
    [curves],
  );
  const whole = past.find((c) => c.key === "total")?.series;
  const sum = list.reduce((n, s) => n + s.now, 0);
  const share = (code: string) => {
    const s = list.find((x) => x.code === code);
    return s && sum ? s.now / sum : null;
  };
  const far = list
    .filter((s) => s.now >= LEAST && gapOf(s) !== null)
    .sort((a, b) => Math.abs(gapOf(b)!) - Math.abs(gapOf(a)!));
  const top = list.slice(0, TOP);
  const places = chains.slice(0, TOP).map(([name]) => name);
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      note={NOTES[params.tab]!}
      sources={[source]}
      controls={
        params.tab !== 2 && (
          <RangePick value={params.range} options={RANGES} onChange={(r) => set({ range: r })} />
        )
      }
    >
      {params.tab === 0 && (
        <>
          <Line fixed>
            <Put
              block={facts(
                "Tous les stablecoins|All stablecoins",
                "En circulation, $|Outstanding, $:amount;7 jours|7 days:p2;30 jours|30 days:p2;Un an|One year:p1;Part de l'USDT|USDT share:part;Part de l'USDC|USDC share:part;Loin du dollar, plus de 0,5 %|Off the dollar, above 0.5%:n0",
              )}
              data={{
                type: "facts",
                values: [
                  sum || null,
                  moved(whole, 7),
                  moved(whole, 30),
                  moved(whole, 365),
                  share("USDT"),
                  share("USDC"),
                  far.filter((s) => Math.abs(gapOf(s)!) > FAR).length,
                ],
              }}
            />
          </Line>
          <Line weight={3} stack>
            <Past
              title="En circulation, milliards de $|Outstanding, $ billion"
              curves={past.slice(0, 4).map((c) => ({
                name: c.key === "total" ? "Ensemble|Total" : c.key,
                series: c.series,
              }))}
              range={params.range}
              digits={1}
            />
            <Past
              title="Argent entré en 30 jours, milliards de $|Money in over 30 days, $ billion"
              curves={[{ name: "30 jours|30 days", series: added(whole, 30) }]}
              range={params.range}
              digits={1}
              zero
            />
          </Line>
          <Line weight={4}>
            <Put
              block={table(
                "Jeton par jeton|Token by token",
                "Jeton|Token;Nom|Name:cut@16;Garanti par|Backed by;Monnaie|Currency;En circulation, $|Outstanding, $:amount;Part|Share:part;24 h:p2;7 j|7d:p2;30 j|30d:p2;Cours, $|Price, $:t;Écart, pb|Gap, bp:c0;Réseau principal|Main chain;Réseaux|Chains:n0",
              )}
              data={{
                type: "table",
                rows: list.map((s): Cell[] => [
                  s.code,
                  s.name,
                  BACKINGS[s.backing],
                  s.peg,
                  s.now,
                  sum ? s.now / sum : null,
                  change(s.now, s.day),
                  change(s.now, s.week),
                  change(s.now, s.month),
                  s.price === null ? null : number(s.price, 4),
                  gapOf(s),
                  s.chains[0]?.[0] ?? null,
                  s.chains.length,
                ]),
              }}
            />
          </Line>
        </>
      )}
      {params.tab === 1 && (
        <Line stack>
          <Put
            width={3}
            block={table(
              "Réseau par réseau|Chain by chain",
              "Réseau|Chain;Stablecoins, $:amount;Part|Share:part;Le premier|Largest;Sa part ici|Its share here:part;Jetons|Tokens:n0",
            )}
            data={{
              type: "table",
              rows: chains.map(([chain, amount]): Cell[] => {
                const here = list.flatMap((s) => {
                  const own = s.chains.find(([c]) => c === chain)?.[1];
                  return own ? [{ code: s.code, own }] : [];
                });
                const first = here.sort((a, b) => b.own - a.own)[0];
                return [
                  chain,
                  amount,
                  sum ? amount / sum : null,
                  first?.code ?? null,
                  first ? first.own / amount : null,
                  here.length,
                ];
              }),
            }}
          />
          <div className="column" style={{ flexGrow: 4 }}>
            <Put
              block={matrix(
                "Milliards de $ par jeton et par réseau|$ billion by token and chain",
                top.map((s) => s.code).join(";") || " ",
                places.join(";") || " ",
                { digits: 1, limit: 40 },
              )}
              data={{
                type: "matrix",
                values: top.map((s) =>
                  places.map((c) => {
                    const own = s.chains.find(([name]) => name === c)?.[1];
                    return own ? own / BILLION : null;
                  }),
                ),
              }}
            />
            <Past
              title="Part de l'USDT et de l'USDC, %|USDT and USDC share, %"
              curves={["USDT", "USDC"].map((code) => ({
                name: code,
                series: combine(
                  code,
                  [past.find((c) => c.key === code)?.series, whole],
                  (own, all) => (all ? (own / all) * 100 : null),
                ),
              }))}
              range={params.range}
              digits={1}
              unit="%"
            />
          </div>
        </Line>
      )}
      {params.tab === 2 && (
        <Line>
          <Put
            block={table(
              tr("Les plus éloignés d'un dollar d'abord|Farthest from one dollar first"),
              "Jeton|Token;Nom|Name;Garanti par|Backed by;Cours, $|Price, $:t;Écart, pb|Gap, bp:c0;En circulation, $|Outstanding, $:amount;7 j|7d:p2;30 j|30d:p2;Réseau principal|Main chain",
            )}
            data={{
              type: "table",
              rows: far.map((s): Cell[] => [
                s.code,
                s.name,
                BACKINGS[s.backing],
                number(s.price, 4),
                gapOf(s),
                s.now,
                change(s.now, s.week),
                change(s.now, s.month),
                s.chains[0]?.[0] ?? null,
              ]),
            }}
          />
        </Line>
      )}
    </Frame>
  );
}

export const modules: PanelModule[] = [
  { code: "STABLES", aliases: ["STABLECOINS"], Panel, flush: true },
];
