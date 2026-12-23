import { useMemo } from "react";
import { average, network, percentile, total } from "../chain/math";
import { seriesOf } from "../derivs/math";
import { RangePick } from "../macro/controls";
import { Frame, useDesk } from "../macro/Frame";
import { DAY_MS, last } from "../macro/math";
import { Past } from "../macro/Past";
import { NETWORKS, useSources, type Network, type Query } from "../macro/source";
import type { PanelModule, PanelProps } from "../modules";
import { facts, table, type Cell, type Text } from "../screens/model";
import { Line, Put } from "../screens/Screen";

const CODES: Record<Network, string> = { btc: "BTC", eth: "ETH" };
const RANGES = [3, 6, 12, 24, 60, 0] as const;
const ONCHAIN = { tab: 0, chain: "btc" as Network, range: 24 };
const TABS: readonly Text[] = [
  "Activité|Activity",
  "Valorisation|Valuation",
  "Mineurs du bitcoin|Bitcoin miners",
];
const NOTES: readonly Text[] = [
  "Avoirs et flux des plateformes : ceux des adresses que Coin Metrics leur connaît, donc une estimation, provisoire quelques jours. En gris : plus de 1,2 % des avoirs ont bougé en un jour. C'est souvent une plateforme qui change de portefeuille ; ces jours sont écartés du flux net.|Exchange holdings and flows: those of addresses Coin Metrics knows as theirs, hence an estimate, provisional for a few days. Greyed: more than 1.2% of holdings moved in one day. It is often an exchange changing wallets; these days are left out of the net flow.",
  "Cours réalisé : prix moyen auquel les pièces ont bougé pour la dernière fois. Au-dessous, leurs détenteurs perdent en moyenne. MVRV : cours divisé par ce prix. Puell : émission du jour contre sa moyenne d'un an.|Realised price: average price at which coins last moved. Below it, holders lose on average. MVRV: price divided by it. Puell: the day's issuance against its one-year average.",
  "La difficulté s'ajuste tous les 2 016 blocs pour qu'un bloc sorte toutes les dix minutes. Revenu : frais et pièces neuves, pour un pétahash par seconde.|Difficulty adjusts every 2,016 blocks so that one block comes out every ten minutes. Revenue: fees and new coins, for one petahash per second.",
];
const ESTIMATED: Text =
  "Avoirs et flux des plateformes : adresses connues de Coin Metrics|Exchange holdings and flows: addresses known to Coin Metrics";
const SATOSHIS = 1e8;

function Onchain(props: PanelProps) {
  const desk = useDesk(props, ONCHAIN, { tab: [0, 1, 2], chain: NETWORKS, range: RANGES });
  const { params, change: set, tr, number, date } = desk;
  // Les mineurs ne concernent que le bitcoin.
  const chain = params.tab === 2 ? "btc" : params.chain;
  const code = CODES[chain];
  const queries: Query[] = [
    { kind: "network", chain },
    ...(params.tab === 2 ? ([{ kind: "mempool" }, { kind: "mining" }] as const) : []),
  ];
  const sources = useSources(queries);
  const [own, pool, mining] = sources;
  const n = useMemo(() => network(own!.series), [own]);
  const { range } = params;
  const end = last(n.held)?.day ?? null;
  const bands = [...n.shuffled].map((d) => [d - 0.5, d + 0.5] as const);
  const price = last(n.price)?.value ?? null;
  const usd = (v: number | null | undefined) =>
    v === null || v === undefined || price === null ? null : v * price;
  const held = last(n.held)?.value ?? null;
  const supply = last(n.supply)?.value ?? null;
  const realised = last(n.realised)?.value ?? null;
  const waiting = pool?.contents.mempool;
  const groups = mining?.contents.mining?.pools ?? [];
  const found = groups.reduce((sum, g) => sum + g.blocks, 0);
  const curves = mining?.contents.mining?.curves;
  const hash = seriesOf(curves, "hash");
  const adjustment = waiting?.adjustment;
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      note={NOTES[params.tab]!}
      sources={sources}
      {...(params.tab === 0 && { estimated: ESTIMATED })}
      controls={
        <>
          {params.tab !== 2 && (
            <span className="segments" role="group" aria-label={tr("Réseau|Network")}>
              {NETWORKS.map((c) => (
                <button key={c} aria-pressed={c === chain} onClick={() => set({ chain: c })}>
                  {CODES[c]}
                </button>
              ))}
            </span>
          )}
          <RangePick value={range} options={RANGES} onChange={(r) => set({ range: r })} />
        </>
      }
    >
      {params.tab === 0 && (
        <>
          <Line fixed>
            <Put
              block={facts(
                `${code}, ${date(own!.last)}`,
                `Adresses actives, moyenne 7 j|Active addresses, 7d average:n0;Transactions, moyenne 7 j|Transactions, 7d average:n0;Frais du jour, $|Day's fees, $:amount;Pièces neuves du jour, $|Day's new coins, $:amount;Part détenue par les plateformes|Share held by exchanges:part;Flux net, 7 j, ${code}|Net flow, 7d, ${code}:c0;Flux net, 30 j, ${code}|Net flow, 30d, ${code}:c0;Jours écartés, 30 j|Days left out, 30d:n0`,
              )}
              data={{
                type: "facts",
                values: [
                  last(n.addresses)?.value ?? null,
                  last(n.transactions)?.value ?? null,
                  usd(last(n.fees)?.value),
                  usd(last(n.issued)?.value),
                  held !== null && supply ? held / supply : null,
                  total(n.net, 7),
                  total(n.net, 30),
                  end === null ? null : [...n.shuffled].filter((d) => d > end - 30).length,
                ],
              }}
            />
          </Line>
          <Line weight={3} stack>
            <Past
              title={`Avoirs des plateformes, ${code}|Exchange holdings, ${code}`}
              curves={[{ name: "Avoirs|Holdings", series: n.held }]}
              range={range}
              digits={0}
              bands={bands}
            />
            <Past
              title={`Entrées moins sorties des plateformes, moyenne de 7 jours, ${code}|Exchange inflows minus outflows, 7-day average, ${code}`}
              curves={[{ name: "Flux net|Net flow", series: average(n.net, 7) }]}
              range={range}
              digits={0}
              bands={bands}
              zero
            />
          </Line>
          <Line weight={3} stack>
            <Past
              title="Adresses actives par jour, moyenne de 7 jours|Active addresses per day, 7-day average"
              curves={[{ name: "Adresses|Addresses", series: n.addresses }]}
              range={range}
              digits={0}
            />
            <Past
              title="Transactions par jour, moyenne de 7 jours|Transactions per day, 7-day average"
              curves={[{ name: "Transactions", series: n.transactions }]}
              range={range}
              digits={0}
            />
          </Line>
        </>
      )}
      {params.tab === 1 && (
        <>
          <Line fixed>
            <Put
              block={facts(
                `${code}, ${date(own!.last)}`,
                "Cours, $|Price, $:t;Cours réalisé, $|Realised price, $:t;Écart|Gap:p1;MVRV:n2;Place du MVRV dans son histoire|MVRV place in its history:part;Gain latent, part de la valeur|Unrealised gain, share of value:p1;Puell:n2",
              )}
              data={{
                type: "facts",
                values: [
                  price === null ? null : number(price, 0),
                  realised === null ? null : number(realised, 0),
                  price && realised ? (price / realised - 1) * 100 : null,
                  last(n.mvrv)?.value ?? null,
                  percentile(n.mvrv, 0),
                  last(n.latent)?.value ?? null,
                  last(n.puell)?.value ?? null,
                ],
              }}
            />
          </Line>
          <Line weight={4}>
            <Past
              title="Cours et cours réalisé, $, échelle logarithmique|Price and realised price, $, log scale"
              curves={[
                { name: "Cours|Price", series: n.price },
                { name: "Cours réalisé|Realised price", series: n.realised },
              ]}
              range={range}
              digits={0}
              log
            />
          </Line>
          <Line weight={3} stack>
            <Past
              title="MVRV : cours divisé par le cours réalisé|MVRV: price over realised price"
              curves={[{ name: "MVRV", series: n.mvrv }]}
              range={range}
            />
            <Past
              title="Gain latent moyen, % de la valeur|Average unrealised gain, % of value"
              curves={[{ name: "Gain latent|Unrealised gain", series: n.latent }]}
              range={range}
              digits={1}
              unit="%"
              zero
            />
            <Past
              title="Puell : émission du jour contre un an|Puell: day's issuance against one year"
              curves={[{ name: "Puell", series: n.puell }]}
              range={range}
            />
          </Line>
        </>
      )}
      {params.tab === 2 && (
        <>
          <Line fixed>
            <Put
              block={facts(
                "Bitcoin, en ce moment|Bitcoin, right now",
                "Puissance, EH/s|Hash rate, EH/s:n0;Bloc moyen|Average block:t;Prochain ajustement|Next adjustment:p2;Dans|In:t;Ajustement précédent|Previous adjustment:p2;Transactions en attente|Waiting transactions:n0;Frais pour le bloc suivant, sat/vB|Next-block fee, sat/vB:n0;Revenu, $ par PH/s et par jour|Revenue, $ per PH/s per day:n1",
              )}
              data={{
                type: "facts",
                values: [
                  last(hash)?.value ?? null,
                  adjustment ? `${number(adjustment.average / 60_000, 1)} ${tr("min|min")}` : null,
                  adjustment?.change ?? null,
                  adjustment
                    ? `${number(adjustment.blocks, 0)} ${tr("blocs|blocks")}, ${date(adjustment.ms / DAY_MS)}`
                    : null,
                  adjustment?.previous ?? null,
                  waiting?.waiting ?? null,
                  waiting?.advised[0] ?? null,
                  last(n.revenue)?.value ?? null,
                ],
              }}
            />
          </Line>
          <Line weight={3} stack>
            <Past
              title="Puissance de calcul, moyenne de 7 jours, EH/s|Hash rate, 7-day average, EH/s"
              curves={[{ name: "Puissance|Hash rate", series: average(hash, 7) }]}
              range={range}
              digits={0}
            />
            <Past
              title="Revenu des mineurs, moyenne de 7 jours, $ par PH/s et par jour|Miner revenue, 7-day average, $ per PH/s per day"
              curves={[{ name: "Revenu|Revenue", series: average(n.revenue, 7) }]}
              range={range}
              digits={1}
            />
          </Line>
          <Line weight={2} stack>
            <Put
              block={table(
                "Prochains blocs, avec les transactions en attente|Next blocks, from waiting transactions",
                "Bloc|Block:t;Frais médian, sat/vB|Median fee, sat/vB:n2;Du plus bas au plus haut|Low to high:t;Transactions:n0;Frais, BTC|Fees, BTC:n3",
              )}
              data={{
                type: "table",
                rows: (waiting?.next ?? []).map((b, i): Cell[] => [
                  `+${i + 1}`,
                  b.median,
                  `${number(b.range[0], 2)} – ${number(b.range.at(-1), b.range.at(-1)! < 10 ? 2 : 0)}`,
                  b.transactions,
                  b.fees / SATOSHIS,
                ]),
              }}
            />
            <Put
              block={table(
                "Groupes de mineurs, sept derniers jours|Mining pools, last seven days",
                "Groupe|Pool;Blocs trouvés|Blocks found:n0;Part|Share:part",
              )}
              data={{
                type: "table",
                rows: groups.map((g): Cell[] => [
                  g.name,
                  g.blocks,
                  found ? g.blocks / found : null,
                ]),
              }}
            />
          </Line>
        </>
      )}
    </Frame>
  );
}

export const modules: PanelModule[] = [
  { code: "ONCHAIN", aliases: ["RESEAU", "GLASSNODE"], Panel: Onchain, flush: true },
];
