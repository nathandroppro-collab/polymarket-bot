import { formatNumber, formatTime } from "../format";
import { Frame, useDesk } from "../macro/Frame";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { compact } from "../pairs/format";
import { shortOf } from "../pairs/registry";
import { SymbolPick } from "../pairs/SymbolPick";
import { VENUE_NAMES, venueOf } from "../pairs/venue";
import { facts, plot, scatter, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";
import { liveDesk, replayDesk, useAccount, type Account } from "../trading/desk";
import { useGate } from "../trading/Gate";
import {
  costOf,
  feeOf,
  KINDS,
  originText,
  SIDES,
  type Cost,
  type Finished,
} from "../trading/model";
import { useCosts } from "../trading/useCosts";

const NORMAL = {
  tab: 0,
  by: "kind",
  side: "buy",
  fees: true,
  /** Ordres du compte du replay, au lieu de ceux du direct. */
  replayed: false,
  markets: ["BTCUSDT", "BTC-USDT-SWAP", "hl:BTC"] as readonly string[],
};
const TABS: Text[] = ["Mes ordres|My orders", "Avant d'envoyer|Before sending"];
const NOTES: Text[] = [
  "Chaque ordre exécuté du compte simulé, comparé au milieu du carnet au moment de ta décision. Négatif : ce que l'exécution a coûté. Un ordre au repos peut rapporter l'écart.|Every filled order of the simulated account, against the mid price when you decided. Negative: what execution cost. A resting order can earn the spread.",
  "Prix moyen d'un ordre immédiat, lu dans le carnet de chaque marché en ce moment, contre son milieu. Un tiret : la partie connue du carnet ne suffit pas.|Average price of an immediate order, read from each market's book right now, against its mid price. A dash: the known part of the book is not deep enough.",
];
const BY = {
  kind: "Par type|By type",
  market: "Par marché|By market",
  origin: "Par origine|By origin",
};
/** Montants comparés, en dollars. */
const AMOUNTS = [1e3, 1e4, 5e4, 1e5, 5e5, 1e6, 5e6];
const MOST = 4;

type Priced = Finished & { cost: Cost; amount: number };
const PARTS = ["delay", "spread", "depth", "waiting", "fees", "total"] as const;
/** Moyenne pondérée par les montants, au signe d'une performance : un coût est négatif. */
function mean(list: readonly Priced[], part: (typeof PARTS)[number]): number | null {
  const whole = list.reduce((n, o) => n + o.amount, 0);
  return whole ? -list.reduce((n, o) => n + o.cost[part] * o.amount, 0) / whole : null;
}

function Panel(props: PanelProps) {
  const desk = useDesk(props, NORMAL, {
    tab: [0, 1],
    by: Object.keys(BY),
    side: ["buy", "sell"],
    fees: [true, false],
    replayed: [true, false],
  });
  const { params, change: set, tr } = desk;
  const account = useAccount(params.replayed ? replayDesk : liveDesk);
  const gate = useGate(account);
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      note={NOTES[params.tab]!}
      sources={[]}
      needed={[]}
      {...gate}
      controls={
        params.tab === 0 ? (
          <>
            <Pick
              label={tr("Compte|Account")}
              value={params.replayed ? 1 : 0}
              options={[
                [0, tr("Compte simulé|Simulated account")],
                [1, tr("Compte du replay|Replay account")],
              ]}
              onChange={(v) => set({ replayed: v === 1 })}
            />
            <Pick
              label={tr("Regrouper|Group")}
              value={params.by}
              options={Object.entries(BY).map(([k, name]) => [k, tr(name)] as const)}
              onChange={(by) => set({ by })}
            />
          </>
        ) : (
          <>
            {params.markets.map((symbol, i) => (
              <span key={symbol} className="link-group">
                <SymbolPick
                  label={`${tr("Marché|Market")} ${i + 1}`}
                  value={symbol}
                  onChange={(s) =>
                    set({ markets: params.markets.map((x, k) => (k === i ? s : x)) })
                  }
                />
                {params.markets.length > 1 && (
                  <button
                    aria-label={`${tr("Retirer le marché|Remove market")} ${i + 1}`}
                    onClick={() => set({ markets: params.markets.filter((_, k) => k !== i) })}
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
            {params.markets.length < MOST && (
              <SymbolPick
                label={tr("Ajouter un marché|Add a market")}
                text="+"
                value=""
                onChange={(s) => {
                  if (!params.markets.includes(s)) set({ markets: [...params.markets, s] });
                }}
              />
            )}
            <span className="segments">
              {(["buy", "sell"] as const).map((s) => (
                <button key={s} aria-pressed={s === params.side} onClick={() => set({ side: s })}>
                  {tr(SIDES[s])}
                </button>
              ))}
            </span>
            <button
              className="toggle"
              aria-pressed={params.fees}
              onClick={() => set({ fees: !params.fees })}
            >
              {tr("Frais compris|Fees included")}
            </button>
          </>
        )
      }
    >
      {account &&
        (params.tab === 0 ? (
          <Mine desk={desk} account={account} />
        ) : (
          <Before desk={desk} account={account} />
        ))}
    </Frame>
  );
}
type Desk = ReturnType<typeof useDesk<typeof NORMAL>>;

function Mine({ desk, account }: { desk: Desk; account: Account }) {
  const { params, tr, settings } = desk;
  const orders = account.finished.flatMap((o): Priced[] => {
    const cost = costOf(o);
    return cost ? [{ ...o, cost, amount: (o.average ?? 0) * o.filled }] : [];
  });
  const whole = orders.reduce((n, o) => n + o.amount, 0);
  const groups = new Map<string, Priced[]>();
  for (const o of orders) {
    const key =
      params.by === "market"
        ? shortOf(o.symbol)
        : tr(params.by === "origin" ? originText(o.origin) : KINDS[o.kind]);
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  const passive = orders.reduce((n, o) => n + o.passive * o.amount, 0);
  const digits = (v: number) => (v < 1 ? 6 : v < 1000 ? 3 : 2);
  const price = (v: number | null) => (v === null ? null : desk.number(v, digits(v)));
  return (
    <>
      <Line fixed>
        <Put
          block={facts(
            "Bilan, pondéré par les montants|Summary, weighted by amount",
            "Ordres exécutés|Filled orders:n0;Montant, $|Amount, $:amount;Coût total, pb|Total cost, bp:c2;Dont frais, pb|Of which fees, bp:c2;Dont carnet, pb|Of which book, bp:c2;Dont délai, pb|Of which delay, bp:c2;Exécuté au repos|Filled resting:part;Coût, $|Cost, $:c2",
          )}
          data={{
            type: "facts",
            values: [
              orders.length,
              whole,
              mean(orders, "total"),
              mean(orders, "fees"),
              orders.length
                ? mean(orders, "spread")! + mean(orders, "depth")! + mean(orders, "waiting")!
                : null,
              mean(orders, "delay"),
              whole ? passive / whole : null,
              orders.length ? (mean(orders, "total")! * whole) / 10_000 : null,
            ],
          }}
        />
      </Line>
      <Line weight={2} stack>
        <Put
          width={3}
          block={table(
            `${tr("Contre le cours de décision, pb|Against the decision price, bp")}, ${tr(BY[params.by as keyof typeof BY]).toLowerCase()}`,
            "Groupe|Group;Ordres|Orders:n0;Montant, $|Amount, $:amount;Délai|Delay:c2;Écart|Spread:c2;Profondeur|Depth:c2;Attente|Waiting:c2;Frais|Fees:c2;Total:c2",
          )}
          data={{
            type: "table",
            rows: [...groups]
              .sort((a, b) => b[1].length - a[1].length)
              .map(([name, list]): Cell[] => [
                name,
                list.length,
                list.reduce((n, o) => n + o.amount, 0),
                ...PARTS.map((p) => mean(list, p)),
              ]),
          }}
        />
        <Put
          width={2}
          block={scatter(
            "Coût selon le montant|Cost by amount",
            "Montant, milliers de $|Amount, $ thousand",
            "Total, pb|Total, bp",
            0,
            10,
          )}
          data={{
            type: "scatter",
            points: orders.slice(-300).map((o) => ({
              label: `${shortOf(o.symbol)} ${tr(SIDES[o.side])}`,
              x: o.amount / 1000,
              y: -o.cost.total,
              tone: o.passive > 0.5 ? 1 : 0,
            })),
            tones: ["Immédiat|Immediate", "Au repos|Resting"],
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          block={table(
            "Chaque ordre, pb|Each order, bp",
            "Heure|Time:t;Marché|Market;Sens|Side;Type;Montant, $|Amount, $:amount;Décision|Decision:t;Arrivée|Arrival:t;Prix moyen|Average:t;Délai|Delay:c2;Écart|Spread:c2;Profondeur|Depth:c2;Attente|Waiting:c2;Frais|Fees:c2;Total:c2",
          )}
          data={{
            type: "table",
            rows: [...orders]
              .reverse()
              .map((o): Cell[] => [
                `${formatTime(o.doneMs, settings, "day")} ${formatTime(o.doneMs, settings)}`,
                shortOf(o.symbol),
                SIDES[o.side],
                KINDS[o.kind],
                o.amount,
                price(o.decided),
                price(o.arrived),
                price(o.average),
                ...PARTS.map((p) => -o.cost[p]),
              ]),
          }}
        />
      </Line>
    </>
  );
}

function Before({ desk, account }: { desk: Desk; account: Account }) {
  const { params, tr, settings } = desk;
  const { markets, side, fees } = params;
  const list = useCosts(markets, AMOUNTS);
  const known = new Map(list.map((c) => [c.symbol, c]));
  const name = (s: string) => `${shortOf(s)}, ${VENUE_NAMES[venueOf(s)]}`;
  const more = (s: string) => (fees ? feeOf(account.settings, s).taker * 100 : 0);
  const costs = (s: string) => {
    const c = known.get(s);
    return AMOUNTS.map((_, i) => {
      const v = c?.[side === "buy" ? "buy" : "sell"][i] ?? null;
      return v === null ? null : v + more(s);
    });
  };
  const size = (v: number) => `${compact(v, settings)} $`;
  const cheapest = AMOUNTS.map((_, i) => {
    const all = markets.flatMap((s) => {
      const v = costs(s)[i];
      return v === null || v === undefined ? [] : [{ s, v }];
    });
    return all.sort((a, b) => a.v - b.v)[0] ?? null;
  });
  const title: Text =
    side === "buy"
      ? "Acheter tout de suite, pb au-dessus du milieu|Buy now, bp above mid"
      : "Vendre tout de suite, pb sous le milieu|Sell now, bp below mid";
  return (
    <>
      <Line weight={2}>
        <Put
          block={table(
            title,
            `Marché|Market;Achat|Bid:t;Vente|Ask:t;Écart, pb|Spread, bp:n3;${AMOUNTS.map((a) => `${size(a)}:n2`).join(";")}`,
          )}
          data={{
            type: "table",
            rows: [
              ...markets.map((s): Cell[] => {
                const c = known.get(s);
                const digits = c ? (c.bid < 1 ? 6 : c.bid < 1000 ? 3 : 2) : 2;
                return [
                  name(s),
                  c ? formatNumber(c.bid, settings, digits) : null,
                  c ? formatNumber(c.ask, settings, digits) : null,
                  c ? (c.ask / c.bid - 1) * 10_000 : null,
                  ...costs(s),
                ];
              }),
              [
                "Le moins cher|Cheapest",
                null,
                null,
                null,
                ...cheapest.map((c) => (c ? VENUE_NAMES[venueOf(c.s)] : null)),
              ],
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          block={plot(
            `${tr("Coût selon le montant, pb|Cost by amount, bp")}${fees ? `, ${tr("frais compris|fees included")}` : ""}`,
            markets.map(name).join(";"),
            { digits: 2, x: AMOUNTS.map(size).join(";") },
          )}
          data={{ type: "plot", x: AMOUNTS.map(size), values: markets.map(costs) }}
        />
      </Line>
      <Line fixed>
        <Section fixed title="Lire ce tableau|Reading this table">
          <div className="prose">
            <p>
              {tr(
                "Un point de base vaut 0,01 % : 5 pb sur 10 000 $ font 5 $. Aller et retour coûtent les deux sens. Les contrats perpétuels paient en plus un financement tant qu'ils sont gardés.|One basis point is 0.01%: 5 bp on $10,000 is $5. A round trip costs both sides. Perpetual contracts also pay funding while held.",
              )}
            </p>
          </div>
        </Section>
      </Line>
    </>
  );
}

export const modules: PanelModule[] = [
  { code: "EXECUTION", aliases: ["TCA", "SLIPPAGE"], Panel, flush: true },
];
