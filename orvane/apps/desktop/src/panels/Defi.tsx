import { average, moved } from "../chain/math";
import { seriesOf } from "../derivs/math";
import { RangePick } from "../macro/controls";
import { Frame, useDesk } from "../macro/Frame";
import { last, outline } from "../macro/math";
import { Past } from "../macro/Past";
import { useSources, type Query, type Ranking, type Series } from "../macro/source";
import type { PanelModule, PanelProps } from "../modules";
import { facts, table, tree, type Cell, type Text } from "../screens/model";
import { Line, Put } from "../screens/Screen";

const BILLION = 1e9;
const RANGES = [3, 6, 12, 24, 60, 0] as const;
/** Familles d'Orvane, faites des catégories de DefiLlama. */
const FAMILIES = {
  lend: [
    "Prêts|Lending",
    "Lending;CDP;CDP Manager;NFT Lending;Uncollateralized Lending;RWA Lending",
  ],
  stake: [
    "Mise en gage|Staking",
    "Liquid Staking;Staking Pool;Restaking;Liquid Restaking;Restaked BTC;Staking Rental",
  ],
  trade: [
    "Échange|Trading",
    "Dexs;DEX Aggregator;Derivatives;Options;Options Vault;Prediction Market;Synthetics;Launchpad;Trading App;Telegram Bot",
  ],
  yield: [
    "Rendement|Yield",
    "Yield;Yield Aggregator;Risk Curators;Basis Trading;Onchain Capital Allocator;Farm;Leveraged Farming;Indexes;Liquidity manager",
  ],
  real: [
    "Dollars et actifs réels|Dollars and real assets",
    "RWA;Stablecoin Issuer;Stablecoin Wrapper;Algo-Stables;Partially Algorithmic Stablecoin",
  ],
  other: ["Autres|Other", ""],
} as const satisfies Record<string, readonly [Text, string]>;
type FamilyId = keyof typeof FAMILIES;
const FAMILY_IDS = Object.keys(FAMILIES) as FamilyId[];
const BY_CATEGORY = new Map(
  FAMILY_IDS.flatMap((id) => FAMILIES[id][1].split(";").map((c) => [c, id] as const)),
);
const familyOf = (category: string): FamilyId => BY_CATEGORY.get(category) ?? "other";

const DEFI = { tab: 0, range: 24, family: "all", stable: false, single: false, least: 5e7 };
const LEASTS = [1e7, 5e7, 2e8, 1e9] as const;
const LEAST_NAMES: Record<number, Text> = {
  [1e7]: "≥ 10 M$",
  [5e7]: "≥ 50 M$",
  [2e8]: "≥ 200 M$",
  [1e9]: "≥ 1 Md$|≥ $1B",
};
const TABS: readonly Text[] = [
  "Réseaux|Chains",
  "Protocoles|Protocols",
  "Frais et échanges|Fees and volumes",
  "Placements|Yields",
];
const NOTES: readonly Text[] = [
  "Dépôts : ce que les utilisateurs ont confié à des programmes, sans banque ni plateforme centralisée. Ponts, plateformes centralisées et mises en gage liquides n'entrent pas dans le total de DefiLlama.|Deposits: what users entrusted to programs, without a bank or a centralised exchange. Bridges, centralised exchanges and liquid staking are left out of DefiLlama's total.",
  "Dépôts, frais payés par les utilisateurs et part gardée par le protocole. Frais par an : ceux des trente derniers jours, rapportés aux dépôts.|Deposits, fees paid by users and the share kept by the protocol. Yearly fees: those of the last thirty days, against deposits.",
  "Trente derniers jours, et comparaison avec les trente d'avant.|Last thirty days, compared with the thirty before.",
  "Rendement par an. « Prime » : payé en jetons du protocole, qui peuvent baisser. « Plusieurs » : plusieurs jetons déposés, donc une perte possible si leurs cours s'écartent. Un rendement élevé paie un risque : programme piraté, jeton qui décroche, retrait bloqué.|Yearly yield. “Bonus”: paid in the protocol's token, which can fall. “Several”: several tokens deposited, so a loss is possible if their prices diverge. A high yield pays for a risk: hacked program, broken peg, frozen withdrawal.",
];
const QUERIES: readonly (readonly Query[])[] = [
  [{ kind: "chains" }, { kind: "protocols" }, { kind: "exchanges" }, { kind: "stables" }],
  [{ kind: "protocols" }],
  [{ kind: "protocols" }, { kind: "exchanges" }],
  [{ kind: "placements" }],
];
const billions = (s: Series | undefined): Series | undefined =>
  s && { ...s, values: s.values.map((v) => v / BILLION) };
const change = (now: number, before: number | null) => (before ? (now / before - 1) * 100 : null);
/** Histoire d'un classement, en moyenne de sept jours : les fins de semaine sont creuses. */
const weekly = (r: Ranking | undefined) => average(r && seriesOf([r.curve], "total"), 7);
const millions = (r: Ranking | undefined): Series | undefined => {
  const s = weekly(r);
  return s && { ...s, values: s.values.map((v) => v / 1e6) };
};

function Panel(props: PanelProps) {
  const desk = useDesk(props, DEFI, {
    tab: [0, 1, 2, 3],
    range: RANGES,
    family: ["all", ...FAMILY_IDS],
    least: LEASTS,
  });
  const { params, change: set, tr } = desk;
  const sources = useSources(QUERIES[params.tab]!);
  const read = (kind: Query["kind"]) => sources.find((s) => s.query.kind === kind)?.contents;
  const chains = read("chains")?.chains;
  const protocols = read("protocols")?.protocols;
  const exchanges = read("exchanges")?.exchanges;
  const dollars = read("stables")?.stables?.chains;
  const { curves } = chains ?? {};
  const whole = billions(seriesOf(curves, "total"));
  const largest = (curves ?? [])
    .slice(1, 5)
    .map((c) => ({ name: c.key, series: billions(seriesOf(curves, c.key)) }));
  const sum = last(whole)?.value ?? null;
  const ranked = (title: Text, r: Ranking | undefined) => (
    <Put
      block={table(
        title,
        "Protocole|Protocol;Famille|Family;Réseau|Chain;24 h, $:amount;7 j, $|7d, $:amount;30 j, $|30d, $:amount;Contre avant|Versus before:p1;Part|Share:part",
      )}
      data={{
        type: "table",
        rows: (r?.list ?? []).map((p): Cell[] => [
          p.name,
          FAMILIES[familyOf(p.category)][0],
          p.chain,
          p.day,
          p.week,
          p.month,
          change(p.month, p.before),
          r?.total[2] ? p.month / r.total[2] : null,
        ]),
      }}
    />
  );
  const kept = (protocols?.list ?? []).filter(
    (p) => params.family === "all" || familyOf(p.category) === params.family,
  );
  const placed = (read("placements")?.placements ?? []).filter(
    (p) =>
      p.tvl >= params.least &&
      (!params.stable || p.stable) &&
      (!params.single || p.exposure !== "multi"),
  );
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      note={NOTES[params.tab]!}
      sources={sources}
      controls={
        <>
          {(params.tab === 0 || params.tab === 2) && (
            <RangePick value={params.range} options={RANGES} onChange={(r) => set({ range: r })} />
          )}
          {params.tab === 1 && (
            <span className="segments">
              {(["all", ...FAMILY_IDS] as const).map((id) => (
                <button
                  key={id}
                  aria-pressed={id === params.family}
                  onClick={() => set({ family: id })}
                >
                  {tr(id === "all" ? "Toutes|All" : FAMILIES[id][0])}
                </button>
              ))}
            </span>
          )}
          {params.tab === 3 && (
            <>
              <span className="segments" role="group" aria-label={tr("Dépôts|Deposits")}>
                {LEASTS.map((v) => (
                  <button
                    key={v}
                    aria-pressed={v === params.least}
                    onClick={() => set({ least: v })}
                  >
                    {tr(LEAST_NAMES[v]!)}
                  </button>
                ))}
              </span>
              <button
                className="toggle"
                aria-pressed={params.stable}
                onClick={() => set({ stable: !params.stable })}
              >
                {tr("Stablecoins seulement|Stablecoins only")}
              </button>
              <button
                className="toggle"
                aria-pressed={params.single}
                onClick={() => set({ single: !params.single })}
              >
                {tr("Un seul jeton|Single token")}
              </button>
            </>
          )}
        </>
      }
    >
      {params.tab === 0 && (
        <>
          <Line fixed>
            <Put
              block={facts(
                "Finance décentralisée|Decentralised finance",
                "Dépôts, $|Deposits, $:amount;7 jours|7 days:p1;30 jours|30 days:p1;Un an|One year:p1;Frais payés en 24 h, $|Fees paid in 24h, $:amount;Échangé en 24 h, $|Traded in 24h, $:amount;Part du premier réseau|Largest chain's share:part",
              )}
              data={{
                type: "facts",
                values: [
                  sum === null ? null : sum * BILLION,
                  moved(whole, 7),
                  moved(whole, 30),
                  moved(whole, 365),
                  protocols?.fees.total[0] ?? null,
                  exchanges?.total[0] ?? null,
                  chains?.list[0] && sum ? chains.list[0].tvl / BILLION / sum : null,
                ],
              }}
            />
          </Line>
          <Line weight={3} stack>
            <Past
              title="Dépôts, milliards de $|Deposits, $ billion"
              curves={[{ name: "Ensemble|Total", series: whole }]}
              range={params.range}
              digits={1}
            />
            <Past
              title="Les quatre premiers réseaux, base 100|Top four chains, base 100"
              curves={largest}
              range={params.range}
              rebased
            />
          </Line>
          <Line weight={4} stack>
            <Put
              width={5}
              block={table(
                "Réseau par réseau|Chain by chain",
                "Réseau|Chain;Jeton|Token;Dépôts, $|Deposits, $:amount;Part|Share:part;7 j|7d:p1;30 j|30d:p1;Un an|One year:p1;Stablecoins, $:amount;90 jours|90 days:spark",
              )}
              data={{
                type: "table",
                rows: (chains?.list ?? []).map((c): Cell[] => {
                  const past = seriesOf(curves, c.name);
                  return [
                    c.name,
                    c.code,
                    c.tvl,
                    sum ? c.tvl / BILLION / sum : null,
                    moved(past, 7),
                    moved(past, 30),
                    moved(past, 365),
                    dollars?.find(([name]) => name === c.name)?.[1] ?? null,
                    outline(past, 3, 40),
                  ];
                }),
              }}
            />
            <Put
              width={4}
              block={tree(
                "Dépôts par famille ; couleur : 7 jours|Deposits by family; colour: 7 days",
                FAMILY_IDS.map((id) => FAMILIES[id][0]).join(";"),
                15,
              )}
              data={{
                type: "tree",
                items: (protocols?.list ?? []).slice(0, 70).map((p) => ({
                  label: p.name,
                  size: p.tvl,
                  value: p.week ?? 0,
                  group: FAMILY_IDS.indexOf(familyOf(p.category)),
                })),
              }}
            />
          </Line>
        </>
      )}
      {params.tab === 1 && (
        <Line>
          <Put
            block={table(
              "Les plus gros dépôts d'abord|Largest deposits first",
              "Protocole|Protocol;Famille|Family;Réseau principal|Main chain;Réseaux|Chains:n0;Dépôts, $|Deposits, $:amount;24 h:p1;7 j|7d:p1;Frais 24 h, $|24h fees, $:amount;Frais 30 j, $|30d fees, $:amount;Frais par an, % des dépôts|Yearly fees, % of deposits:r2;Gardés 30 j, $|Kept 30d, $:amount;Part gardée|Share kept:part",
            )}
            data={{
              type: "table",
              rows: kept.map((p): Cell[] => [
                p.name,
                FAMILIES[familyOf(p.category)][0],
                p.chain,
                p.chains,
                p.tvl,
                p.day,
                p.week,
                p.fees,
                p.fees_month,
                p.fees_month === null ? null : ((p.fees_month / p.tvl) * 36_500) / 30,
                p.kept_month,
                p.kept_month !== null && p.fees_month && p.fees_month > 0
                  ? Math.min(1, Math.max(0, p.kept_month / p.fees_month))
                  : null,
              ]),
            }}
          />
        </Line>
      )}
      {params.tab === 2 && (
        <>
          <Line weight={2} stack>
            <Past
              title="Frais payés par jour, moyenne de 7 jours, millions de $|Fees paid per day, 7-day average, $ million"
              curves={[{ name: "Frais|Fees", series: millions(protocols?.fees) }]}
              range={params.range}
              digits={1}
            />
            <Past
              title="Échangé par jour, moyenne de 7 jours, milliards de $|Traded per day, 7-day average, $ billion"
              curves={[{ name: "Échangé|Traded", series: billions(weekly(exchanges)) }]}
              range={params.range}
              digits={1}
            />
          </Line>
          <Line weight={3} stack>
            {ranked("Frais payés, par protocole|Fees paid, by protocol", protocols?.fees)}
            {ranked("Bourses décentralisées|Decentralised exchanges", exchanges)}
          </Line>
        </>
      )}
      {params.tab === 3 && (
        <Line>
          <Put
            block={table(
              `${placed.length} ${tr("placements|yields")}`,
              "Protocole|Protocol;Réseau|Chain;Jeton|Token:cut@18;Dépôts, $|Deposits, $:amount;Rendement|Yield:r2;Prime en jetons|Token bonus:r2;Total:r2;Moyenne 30 j|30d average:r2;Dépôt de|Deposit of",
            )}
            data={{
              type: "table",
              rows: placed.map((p): Cell[] => [
                p.project,
                p.chain,
                p.symbol,
                p.tvl,
                p.base,
                p.reward,
                p.total,
                p.mean,
                p.exposure === "multi" ? "Plusieurs|Several" : "Un seul|One",
              ]),
            }}
          />
        </Line>
      )}
    </Frame>
  );
}

export const modules: PanelModule[] = [
  { code: "DEFI", aliases: ["TVL", "PROTOCOLES"], Panel, flush: true },
];
