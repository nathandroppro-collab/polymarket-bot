import { useMemo } from "react";
import {
  added,
  cumulative,
  gap,
  premium,
  priced,
  seriesOf,
  tether,
  type Fees,
} from "../derivs/math";
import { Frame, useDesk } from "../macro/Frame";
import { History } from "../macro/History";
import { SPOT_VENUES, useSources, type Depth, type SpotVenue } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { facts, matrix, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";
import { useHour } from "../useNow";

const NAMES: Record<SpotVenue, string> = {
  binance: "Binance",
  okx: "OKX",
  coinbase: "Coinbase",
  kraken: "Kraken",
};
const COINS = ["BTC", "ETH", "SOL", "XRP", "DOGE", "ADA", "LINK", "LTC", "AVAX", "BCH"] as const;
const coins = COINS.map((c) => [c, c] as const);

/** Frais d'un ordre immédiat à l'entrée, publiés pour l'Europe : voir la décision 0013. */
const USUAL: Fees = { binance: 0.1, okx: 0.2, coinbase: 0.5, kraken: 0.8 };
const ARBITRAGE = {
  tab: 0,
  coin: "BTC",
  binance: USUAL.binance,
  okx: USUAL.okx,
  coinbase: USUAL.coinbase,
  kraken: USUAL.kraken,
};
const ARBITRAGE_NOTE =
  "Acheter au meilleur prix de vente d'une plateforme et vendre au meilleur prix d'achat d'une autre. Les prix en USDT sont ramenés en dollars. Un écart net ne tient compte ni des quantités disponibles, ni du virement entre plateformes. Règle tes frais : ils dépendent de ton compte.|Buy at one platform's best ask and sell at another's best bid. USDT prices are converted to dollars. A net gap ignores available quantities and transfers between platforms. Set your fees: they depend on your account.";

function Arbitrage(props: PanelProps) {
  const desk = useDesk(props, ARBITRAGE, { tab: [0], coin: COINS });
  const { params, change: set, tr, number } = desk;
  const [now, hourly] = useSources([{ kind: "spots" }, { kind: "premium" }]);
  const spots = now!.contents.spots ?? [];
  const list = priced(spots, params.coin);
  const best = COINS.flatMap((coin) => {
    const all = priced(spots, coin);
    return all.flatMap((a) =>
      all.flatMap((b) => (a.venue === b.venue ? [] : [{ coin, a, b, ...gap(a, b, params) }])),
    );
  })
    .sort((x, y) => y.net - x.net)
    .slice(0, 40);
  // La dernière heure entière : celle en cours n'est pas finie.
  const until = useHour() - 1 / 24;
  const { curves } = hourly!.contents;
  const past = useMemo(() => premium(curves, until), [curves, until]);
  const bitcoin = priced(spots, "BTC");
  const middle = (venue: SpotVenue) => {
    const p = bitcoin.find((x) => x.venue === venue);
    return p && (p.bid + p.ask) / 2;
  };
  const [here, there] = [middle("coinbase"), middle("binance")];
  const dollar = tether(spots);
  const top = best[0];
  return (
    <Frame
      desk={desk}
      note={ARBITRAGE_NOTE}
      sources={[now!, hourly!]}
      controls={
        <>
          <Pick
            label={tr("Cryptomonnaie|Coin")}
            value={params.coin}
            options={coins}
            onChange={(coin) => set({ coin })}
          />
          <span className="dim">{tr("Frais, %|Fees, %")}</span>
          {SPOT_VENUES.map((v) => (
            <label key={v} className="fee">
              {NAMES[v]}
              <input
                type="number"
                min={0}
                max={5}
                step={0.01}
                value={params[v]}
                aria-label={`${tr("Frais|Fees")} ${NAMES[v]}, %`}
                onChange={(e) => {
                  const fee = Number(e.target.value);
                  if (fee >= 0 && fee <= 5) set({ [v]: fee });
                }}
              />
            </label>
          ))}
        </>
      }
    >
      <Line fixed>
        <Put
          block={facts(
            "En ce moment|Right now",
            "Un USDT, en dollars|One USDT, in dollars:t;Prime de Coinbase, pb|Coinbase premium, bp:c1;Meilleur écart brut, pb|Best gross gap, bp:c1;Après frais, pb|After fees, bp:c1;Trajet|Route:t",
          )}
          data={{
            type: "facts",
            values: [
              dollar === null ? null : number(dollar, 5),
              here && there ? (here / there - 1) * 10_000 : null,
              top?.gross ?? null,
              top?.net ?? null,
              top ? `${top.coin} : ${NAMES[top.a.venue]} → ${NAMES[top.b.venue]}` : null,
            ],
          }}
        />
      </Line>
      <Line weight={3} stack>
        <Put
          width={2}
          block={matrix(
            `${params.coin} : ${tr("acheter en ligne, vendre en colonne, pb avant frais|buy in row, sell in column, bp before fees")}`,
            list.map((p) => NAMES[p.venue]).join(";") || " ",
            list.map((p) => NAMES[p.venue]).join(";") || " ",
            { digits: 1, limit: 12 },
          )}
          data={{
            type: "matrix",
            values: list.map((a) =>
              list.map((b) => (a.venue === b.venue ? null : gap(a, b, params).gross)),
            ),
          }}
        />
        <Put
          width={3}
          block={table(
            "Écarts après frais, les meilleurs d'abord|Gaps after fees, best first",
            "Crypto|Coin;Acheter chez|Buy at;À|At:t;Vendre chez|Sell at;À |At :t;Brut, pb|Gross, bp:c1;Après frais, pb|After fees, bp:c1",
          )}
          data={{
            type: "table",
            rows: best.map((x): Cell[] => {
              const digits = x.a.ask < 1 ? 5 : x.a.ask < 1000 ? 3 : 2;
              return [
                x.coin,
                NAMES[x.a.venue],
                number(x.a.ask, digits),
                NAMES[x.b.venue],
                number(x.b.bid, digits),
                x.gross,
                x.net,
              ];
            }),
          }}
        />
      </Line>
      <Line weight={2}>
        <Section title="Prime du bitcoin chez Coinbase contre Binance, points de base, par heure|Bitcoin premium at Coinbase versus Binance, basis points, hourly">
          {past && past.days.length > 0 && (
            <History
              title="Prime de Coinbase|Coinbase premium"
              curves={[{ name: "Prime|Premium", series: past }]}
              from={past.days[0]!}
              to={past.days.at(-1)!}
              digits={1}
              unit="pb"
              hours
              zero
              fill
            />
          )}
        </Section>
      </Line>
    </Frame>
  );
}

const AGREGE = { tab: 0, coin: "BTC", days: 3 };
const DAYS = [1, 3, 7, 20] as const;
const DAY_NAMES: Record<number, Text> = { 1: "24 h", 3: "3 j|3d", 7: "7 j|7d", 20: "20 j|20d" };
const FLOWS = [
  ["binance.spot", "Binance, comptant|Binance, spot"],
  ["okx.spot", "OKX, comptant|OKX, spot"],
  ["okx.perp", "OKX, perpétuel|OKX, perpetual"],
] as const;
const AGREGE_NOTE =
  "Achats et ventes agressifs, heure par heure : Binance et OKX sont les seules à les publier. Volumes et profondeurs : quatre plateformes au comptant, relues toutes les trente secondes.|Aggressive buys and sells, hour by hour: only Binance and OKX publish them. Volumes and depths: four spot platforms, read every thirty seconds.";

function Aggregate(props: PanelProps) {
  const desk = useDesk(props, AGREGE, { tab: [0], coin: COINS, days: DAYS });
  const { params, change: set, tr, number } = desk;
  const { coin } = params;
  const [flows, spots, depths] = useSources([
    { kind: "flows", coin },
    { kind: "spots" },
    { kind: "depths", coin },
  ]);
  const { curves } = flows!.contents;
  const to = useHour();
  const from = to - params.days;
  const read = (name: string) => [
    seriesOf(curves, `${name}.buy`),
    seriesOf(curves, `${name}.sell`),
  ];
  const totals = FLOWS.map(([name, label]) => {
    const [buy, sell] = read(name);
    return { name: label, series: cumulative(buy, sell, from) };
  });
  const sum = cumulative(
    added(
      FLOWS.map(([n]) => seriesOf(curves, `${n}.buy`)),
      "buy",
    ),
    added(
      FLOWS.map(([n]) => seriesOf(curves, `${n}.sell`)),
      "sell",
    ),
    from,
  );
  const own = (spots!.contents.spots ?? []).filter((s) => s.base === coin);
  const volume = own.reduce((n, s) => n + (s.volume ?? 0), 0);
  const deltaOf = (name: string) => {
    const [buy, sell] = read(name);
    return cumulative(buy, sell, to - 1)?.values.at(-1) ?? null;
  };
  const depthOf = (venue: SpotVenue): Depth | undefined =>
    depths!.contents.depths?.find((d) => d.venue === venue);
  const both = (d: Depth | undefined, k: number) => {
    const [b, a] = [d?.bids[k], d?.asks[k]];
    return typeof b === "number" && typeof a === "number" ? { b, a } : null;
  };
  return (
    <Frame
      desk={desk}
      note={AGREGE_NOTE}
      sources={[flows!, spots!, depths!]}
      controls={
        <>
          <Pick
            label={tr("Cryptomonnaie|Coin")}
            value={coin}
            options={coins}
            onChange={(c) => set({ coin: c })}
          />
          <span className="segments range" role="group" aria-label={tr("Période|Period")}>
            {DAYS.map((d) => (
              <button key={d} aria-pressed={d === params.days} onClick={() => set({ days: d })}>
                {tr(DAY_NAMES[d]!)}
              </button>
            ))}
          </span>
        </>
      }
    >
      <Line weight={5}>
        <Section
          title={`${tr("Achats moins ventes, cumulés par plateforme|Buys minus sells, cumulative by platform")}, ${coin}`}
        >
          <History
            title="Delta cumulé|Cumulative delta"
            curves={[...totals, { name: "Ensemble|Total", series: sum }]}
            from={from}
            to={to}
            digits={0}
            hours
            zero
          />
        </Section>
      </Line>
      <Line weight={3} stack>
        <Put
          width={2}
          block={table(
            "Chaque plateforme au comptant|Each spot platform",
            `Plateforme|Platform;Volume 24 h, ${coin}|24h volume, ${coin}:amount;Part|Share:part;Delta 24 h, ${coin}|24h delta, ${coin}:c0;Écart, pb|Spread, bp:n2;Achats à 1 %, $|Bids within 1%, $:amount;Ventes à 1 %, $|Asks within 1%, $:amount;Équilibre|Balance:part`,
          )}
          data={{
            type: "table",
            rows: SPOT_VENUES.flatMap((venue): Cell[][] => {
              const s = own.find((x) => x.venue === venue);
              if (!s) return [];
              const near = both(depthOf(venue), 2);
              return [
                [
                  NAMES[venue],
                  s.volume,
                  s.volume !== null && volume ? s.volume / volume : null,
                  venue === "binance" || venue === "okx" ? deltaOf(`${venue}.spot`) : null,
                  (s.ask / s.bid - 1) * 10_000,
                  near?.b ?? null,
                  near?.a ?? null,
                  near ? near.b / (near.a + near.b) : null,
                ],
              ];
            }),
          }}
        />
        <Put
          width={1}
          block={table(
            "Profondeur des quatre carnets réunis, $|Depth of the four books together, $",
            "Autour du cours|Around the price;Achats|Bids:amount;Ventes|Asks:amount;Équilibre|Balance:part;Carnets|Books:n0",
          )}
          data={{
            type: "table",
            rows: [0.1, 0.5, 1, 2].map((far, k): Cell[] => {
              const known = SPOT_VENUES.flatMap((v) => both(depthOf(v), k) ?? []);
              const [b, a] = [
                known.reduce((n, x) => n + x.b, 0),
                known.reduce((n, x) => n + x.a, 0),
              ];
              return [
                `± ${number(far, far < 1 ? 1 : 0)} %`,
                known.length ? b : null,
                known.length ? a : null,
                known.length ? b / (a + b) : null,
                known.length,
              ];
            }),
          }}
        />
      </Line>
    </Frame>
  );
}

export const modules: PanelModule[] = [
  { code: "ARBITRAGE", aliases: ["ECARTS"], Panel: Arbitrage, flush: true },
  { code: "AGREGE", aliases: ["MULTI", "CONSOLIDE"], Panel: Aggregate, flush: true },
];
