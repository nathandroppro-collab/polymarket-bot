import { useMemo, useState } from "react";
import { NumberField } from "../calc/Fields";
import { formatNumber, formatTime } from "../format";
import { Pick } from "../market/MarketPanel";
import type { ModuleCode, PanelModule, PanelProps } from "../modules";
import {
  Desk,
  LEASTS,
  ORIGINS,
  parseOptionParams,
  SPANS,
  WITHINS,
  type Change,
  type OptionParams,
} from "../options/Desk";
import { deals, matches, netByContract, totals, type Deal } from "../options/flow";
import {
  above,
  atm,
  between,
  crossing,
  DEALERS,
  expectedMove,
  exposures,
  gammaProfile,
  greeksOf,
  ivAt,
  maxPain,
  median,
  payout,
  rank,
  realised,
  slices,
  strikesOf,
  sum,
  wings,
  type Exposure,
  type Slice,
} from "../options/math";
import { useOptions, type Contract, type Print } from "../options/source";
import { Bubbles, ChainTable, ORIGIN_NAMES, Tape } from "../options/views";
import { saveParams } from "../dock";
import { Content, Line, Section } from "../screens/Screen";
import { facts, matrix, plot, surface, table, type Block, type BlockData } from "../screens/model";
import { useTr } from "../screens/useTr";
import { useApp } from "../state";

const M = 1e6;

function useDesk(props: PanelProps) {
  const params = useMemo(() => parseOptionParams(props.params), [props.params]);
  const change: Change = (c) => saveParams(props.id, { ...params, ...c });
  const settings = useApp((s) => s.settings);
  const tr = useTr();
  const date = (ms: number) => formatTime(ms, settings, "date");
  const number = (v: number, digits = 0) => formatNumber(v, settings, digits);
  /** « 98 k » ou « 4 050 » : assez court pour un axe. */
  const short = (v: number) =>
    v >= 10_000 ? `${number(v / 1000, v % 1000 ? 1 : 0)} k` : number(v);
  return { id: props.id, params, change, settings, tr, date, number, short };
}
type Use = ReturnType<typeof useDesk>;

/** Un bloc et son contenu. */
function Put(props: { block: Block; data: BlockData; width?: number }) {
  return (
    <Section title={props.block.title} width={props.width ?? 1}>
      <Content block={props.block} data={props.data} />
    </Section>
  );
}

function ExpiryPick(props: {
  use: Use;
  list: readonly number[];
  all?: boolean;
  shown?: number | undefined;
}) {
  const { params, change, tr, date } = props.use;
  const options = props.list.map((e) => [e, date(e)] as const);
  const value = props.list.includes(params.expiry)
    ? params.expiry
    : props.all
      ? 0
      : (props.shown ?? 0);
  return (
    <Pick
      label={tr("Échéance|Expiry")}
      value={value}
      options={props.all ? [[0, tr("Toutes échéances|All expiries")], ...options] : options}
      onChange={(expiry) => change({ expiry })}
    />
  );
}
function SpanPick({ use: { params, change, tr } }: { use: Use }) {
  return (
    <Pick
      label={tr("Étendue des prix|Price range")}
      value={params.span}
      options={SPANS.map((s) => [s, `± ${s} %`] as const)}
      onChange={(span) => change({ span })}
    />
  );
}
const DEALER_NAMES = {
  classic: "Hypothèse : calls +, puts −|Assumption: calls +, puts −",
  short: "Hypothèse : teneurs vendeurs|Assumption: dealers short",
  flow: "Hypothèse : flux de 24 h|Assumption: 24-hour flow",
};
const DEALER_NOTE =
  "Aucune place ne publie la position des teneurs de marché : ces montants dépendent de l'hypothèse choisie dans la barre d'outils.|No venue publishes market makers' positions: these amounts depend on the assumption chosen in the toolbar.";
function DealerPick({ use: { params, change, tr } }: { use: Use }) {
  return (
    <Pick
      label={tr("Hypothèse|Assumption")}
      value={params.dealers}
      options={DEALERS.map((d) => [d, tr(DEALER_NAMES[d])] as const)}
      onChange={(dealers) => change({ dealers })}
    />
  );
}

/** Écarts au prix, en %, de −n à +n. */
const moves = (most: number, step: number) =>
  Array.from({ length: Math.round((2 * most) / step) + 1 }, (_, i) => -most + i * step);
const percent = (v: number, digits = 0) =>
  `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits).replace(".", ",")} %`;
/** Rang d'un prix sur un axe de prix d'exercice. */
const place = (strikes: number[], price: number) =>
  between(
    strikes.map((k, i) => [k, i]),
    price,
  );
const mark = (strikes: number[], price: number | null, name: string): [number, string][] => {
  const at = price === null ? null : place(strikes, price);
  return at === null ? [] : [[at, name]];
};
/** Les échéances les plus proches des durées voulues, sans doublon. */
function nearest(list: Slice[], days: number[]): Slice[] {
  const chosen = days.map((d) =>
    list.reduce<Slice | null>(
      (best, s) => (!best || Math.abs(s.time * 365 - d) < Math.abs(best.time * 365 - d) ? s : best),
      null,
    ),
  );
  return [...new Set(chosen)].filter((s): s is Slice => s !== null);
}

/** Sans choix, l'échéance où se trouvent le plus de positions. */
const busiest = (list: Slice[]) =>
  list.reduce<Slice | undefined>(
    (best, s) =>
      !best || sum(s.contracts, (c) => c.open) > sum(best.contracts, (c) => c.open) ? s : best,
    undefined,
  );

/** Échéances à venir et sourires, recalculés quand la chaîne change. */
function useSlices(chain: { contracts: Contract[]; receivedMs: number } | null) {
  return useMemo(() => (chain ? slices(chain.contracts, chain.receivedMs) : []), [chain]);
}

function OptionsPanel(props: PanelProps) {
  const u = useDesk(props);
  const { params, tr, date } = u;
  const chain = useOptions("chain", params.currency);
  const past = useOptions("past", params.currency);
  const all = useSlices(chain);
  const [dollars, setDollars] = useState(false);
  const s = all.find((x) => x.expiry === params.expiry) ?? busiest(all);
  const { span } = params;
  const shown = useMemo(
    () => s?.contracts.filter((c) => Math.abs(c.strike / c.forward - 1) * 100 <= span) ?? [],
    [s, span],
  );
  const now = chain?.receivedMs ?? 0;
  const level = rank(past?.indexDays.slice(-365).map((d) => d[1]) ?? []);
  const part = (list: Contract[], call: boolean, key: "open" | "volume") =>
    sum(
      list.filter((c) => c.call === call),
      (c) => c[key],
    );
  return (
    <Desk
      id={u.id}
      params={params}
      read={{ chain, past }}
      tabs={["Chaîne|Chain", "Échéances|Expiries"]}
      positions
      controls={
        params.tab === 0 && (
          <>
            <ExpiryPick use={u} list={all.map((x) => x.expiry)} shown={s?.expiry} />
            <SpanPick use={u} />
            <button className="toggle" aria-pressed={dollars} onClick={() => setDollars(!dollars)}>
              {tr("Prix en $|Prices in $")}
            </button>
          </>
        )
      }
    >
      {chain && s && params.tab === 0 && (
        <>
          <Line fixed>
            <Put
              block={facts(
                `${params.currency} · ${date(s.expiry)}`,
                "Indice|Index:n2;Prix à terme|Forward:n2;IV à la monnaie|ATM IV:r1;DVOL:r1;Rang sur un an|One-year rank:part;Mouvement attendu, 1 σ|Expected move, 1 σ:r1;Put / call:n2;Max pain:n0",
              )}
              data={{
                type: "facts",
                values: [
                  chain.index,
                  s.forward,
                  atm(s),
                  past?.indexHours.at(-1)?.[1] ?? null,
                  level?.rank ?? null,
                  expectedMove(s),
                  part(s.contracts, false, "open") / (part(s.contracts, true, "open") || Infinity),
                  maxPain(s.contracts),
                ],
              }}
            />
          </Line>
          <Line weight={6}>
            <Section title="Calls à gauche, puts à droite|Calls on the left, puts on the right">
              <ChainTable contracts={shown} now={now} dollars={dollars} />
            </Section>
          </Line>
        </>
      )}
      {chain && params.tab === 1 && (
        <Line>
          <Put
            width={3}
            block={table(
              "Résumé par échéance|Summary by expiry",
              "Échéance|Expiry:date;Jours|Days:n1;IV à la monnaie|ATM IV:r1;Skew 25Δ:c1;Mouvement 1 σ|1 σ move:r1;OI calls:n0;OI puts:n0;Put / call:n2;Volume:n0;Max pain:n0",
            )}
            data={{
              type: "table",
              rows: all.map((x) => {
                const [calls, puts] = [
                  part(x.contracts, true, "open"),
                  part(x.contracts, false, "open"),
                ];
                return [
                  x.expiry,
                  x.time * 365,
                  atm(x),
                  wings(x)?.reversal ?? null,
                  expectedMove(x),
                  calls,
                  puts,
                  calls ? puts / calls : null,
                  sum(x.contracts, (c) => c.volume),
                  maxPain(x.contracts),
                ];
              }),
            }}
          />
          <Put
            width={2}
            block={plot("Position ouverte par échéance|Open interest by expiry", "Calls;Puts", {
              style: "bars",
              opposite: true,
              digits: 0,
            })}
            data={{
              type: "plot",
              x: all.map((x) => date(x.expiry)),
              values: [
                all.map((x) => part(x.contracts, true, "open")),
                all.map((x) => -part(x.contracts, false, "open")),
              ],
            }}
          />
        </Line>
      )}
    </Desk>
  );
}

const GRID = moves(30, 5);
function VolPanel(props: PanelProps) {
  const u = useDesk(props);
  const { params, tr, date } = u;
  const chain = useOptions("chain", params.currency);
  const past = useOptions("past", params.currency);
  const all = useSlices(chain);
  const grid = useMemo(
    () => all.map((s) => GRID.map((m) => ivAt(s, s.forward * (1 + m / 100)))),
    [all],
  );
  const names = all.map((s) => date(s.expiry)).join(";");
  const heads = GRID.map((m) => percent(m)).join(";");
  const fine = moves(params.span, params.span / 20);
  const near = nearest(all, [7, 30, 90, 180]);
  const closes = useMemo(() => past?.closes.slice(0, -1).map((c) => c[1]) ?? [], [past]);
  return (
    <Desk
      id={u.id}
      params={params}
      read={{ chain, past }}
      tabs={["Surface", "Sourire|Smile", "Historique|History"]}
      controls={params.tab === 1 && <SpanPick use={u} />}
    >
      {chain && params.tab === 0 && (
        <>
          <Line weight={3}>
            <Put
              block={surface(
                "Volatilité implicite, % ; glisser pour tourner|Implied volatility, %; drag to turn",
                names,
                heads,
              )}
              data={{ type: "surface", values: grid }}
            />
            <Put
              block={matrix(
                "Selon l'écart au prix à terme|By distance from the forward",
                names,
                heads,
                { scale: "plain", digits: 1 },
              )}
              data={{ type: "matrix", values: grid }}
            />
          </Line>
          <Line weight={2}>
            <Put
              block={plot(
                "Structure par terme|Term structure",
                "À la monnaie|ATM;Réalisée sur la même durée|Realised over the same time",
                { unit: "%" },
              )}
              data={{
                type: "plot",
                x: all.map((s) => date(s.expiry)),
                values: [
                  all.map(atm),
                  all.map((s) => {
                    const days = Math.round(s.time * 365);
                    return days >= 7 && days < closes.length
                      ? (realised(closes, days).at(-1) ?? null)
                      : null;
                  }),
                ],
              }}
            />
          </Line>
        </>
      )}
      {chain && params.tab === 1 && (
        <Line>
          <Put
            block={plot(
              "Volatilité selon l'écart au prix à terme|Volatility by distance from the forward",
              near.map((s) => date(s.expiry)).join(";"),
              { unit: "%" },
            )}
            data={{
              type: "plot",
              x: fine.map((m) => percent(m, 1)),
              values: near.map((s) => fine.map((m) => ivAt(s, s.forward * (1 + m / 100)))),
              marks: [[20, tr("Monnaie|ATM")]],
            }}
          />
        </Line>
      )}
      {past && params.tab === 2 && <History use={u} past={past} closes={closes} />}
    </Desk>
  );
}

function History(props: {
  use: Use;
  past: NonNullable<ReturnType<typeof useOptions<"past">>>;
  closes: number[];
}) {
  const { past, closes } = props;
  const { settings, date } = props.use;
  const real = realised(closes, 30);
  const days = past.closes.slice(0, -1).slice(-365);
  // Une journée va de minuit à minuit pour le DVOL, de 8 h à 8 h pour le contrat perpétuel.
  const day = (ms: number) => Math.floor(ms / 86_400_000);
  const index = new Map(past.indexDays.map(([ms, v]) => [day(ms), v]));
  const implied = days.map(([ms]) => index.get(day(ms)) ?? null);
  const shown = real.slice(-365);
  const windows = [7, 14, 30, 60, 90, 180];
  const cone = windows.map((n) => realised(closes, n).filter((v): v is number => v !== null));
  return (
    <>
      <Line>
        <Put
          width={3}
          block={plot(
            "Implicite à 30 jours (DVOL) et réalisée sur 30 jours|30-day implied (DVOL) and 30-day realised",
            "Implicite|Implied;Réalisée|Realised",
            { unit: "%" },
          )}
          data={{ type: "plot", x: days.map(([ms]) => date(ms)), values: [implied, shown] }}
        />
        <Put
          width={2}
          block={plot(
            "Cône de volatilité réalisée, 400 jours|Realised volatility cone, 400 days",
            "Maximum;Médiane|Median;Minimum;Actuelle|Current",
            { unit: "%" },
          )}
          data={{
            type: "plot",
            x: windows.map((n) => `${n} j|${n}d`),
            values: [
              cone.map((c) => Math.max(...c)),
              cone.map(median),
              cone.map((c) => Math.min(...c)),
              cone.map((c) => c.at(-1) ?? null),
            ],
          }}
        />
      </Line>
      <Line>
        <Put
          width={3}
          block={plot(
            "Prime de variance : implicite moins réalisée|Variance premium: implied minus realised",
            "Écart|Spread",
            { style: "bars", unit: "%" },
          )}
          data={{
            type: "plot",
            x: days.map(([ms]) => date(ms)),
            values: [
              implied.map((v, i) => {
                const r = shown[i];
                return v === null || r === null || r === undefined ? null : v - r;
              }),
            ],
          }}
        />
        <Put
          width={2}
          block={plot("DVOL, 30 jours, par heure|DVOL, 30 days, hourly", "DVOL", { unit: "%" })}
          data={{
            type: "plot",
            x: past.indexHours.map(
              ([ms]) => `${formatTime(ms, settings, "day")} ${formatTime(ms, settings, "minute")}`,
            ),
            values: [past.indexHours.map((d) => d[1])],
          }}
        />
      </Line>
    </>
  );
}
function RealisePanel(props: PanelProps) {
  const u = useDesk(props);
  const past = useOptions("past", u.params.currency);
  const closes = useMemo(() => past?.closes.slice(0, -1).map((c) => c[1]) ?? [], [past]);
  const index = past?.indexDays.slice(-365).map((d) => d[1]) ?? [];
  const level = rank(index);
  const real = realised(closes, 30).at(-1) ?? null;
  const implied = past?.indexHours.at(-1)?.[1] ?? null;
  return (
    <Desk
      id={u.id}
      params={u.params}
      read={{ past }}
      tabs={["Implicite et réalisée|Implied and realised"]}
    >
      {past && (
        <>
          <Line fixed>
            <Put
              block={facts(
                u.params.currency,
                "DVOL:r1;Réalisée 30 j|30-day realised:r1;Prime|Premium:c1;Rang sur un an|One-year rank:part;Percentile sur un an|One-year percentile:part;Mouvement par jour attendu|Expected daily move:r2",
              )}
              data={{
                type: "facts",
                values: [
                  implied,
                  real,
                  implied !== null && real !== null ? implied - real : null,
                  level?.rank ?? null,
                  level?.percentile ?? null,
                  implied === null ? null : implied / Math.sqrt(365),
                ],
              }}
            />
          </Line>
          <History use={u} past={past} closes={closes} />
        </>
      )}
    </Desk>
  );
}

const NONE: Print[] = [];
/** Contrats retenus et leurs expositions, selon l'hypothèse et l'échéance choisies. */
function useExposures(params: OptionParams) {
  const chain = useOptions("chain", params.currency);
  const trades = useOptions("trades", params.currency);
  const { dealers, expiry, span } = params;
  const prints = dealers === "flow" ? (trades?.prints ?? NONE) : NONE;
  const net = useMemo(() => netByContract(prints), [prints]);
  const list = useMemo(() => {
    if (!chain) return [];
    const open = chain.contracts.filter((c) => c.expiry > chain.receivedMs);
    return open.some((c) => c.expiry === expiry) ? open.filter((c) => c.expiry === expiry) : open;
  }, [chain, expiry]);
  const values = useMemo(
    () => (chain ? exposures(list, dealers, net, chain.receivedMs) : []),
    [chain, list, dealers, net],
  );
  const index = chain?.index ?? 0;
  const strikes = useMemo(
    () => strikesOf(list).filter((k) => Math.abs(k / index - 1) * 100 <= span),
    [list, index, span],
  );
  const expiries = useMemo(
    () => [...new Set(chain?.contracts.map((c) => c.expiry) ?? [])].sort((a, b) => a - b),
    [chain],
  );
  return { chain, trades, net, list, values, strikes, expiries };
}
const byStrike = (
  values: Exposure[],
  strikes: number[],
  key: "gamma" | "delta" | "vanna" | "charm",
  call?: boolean,
) => {
  const total = new Map<number, number>();
  for (const e of values)
    if (call === undefined || e.call === call)
      total.set(e.strike, (total.get(e.strike) ?? 0) + e[key]);
  return strikes.map((k) => (total.get(k) ?? 0) / M);
};
const total = (values: Exposure[], key: "gamma" | "delta" | "vanna" | "charm") =>
  values.reduce((n, e) => n + e[key], 0) / M;
/** Gamma par prix d'exercice et par échéance, du prix le plus haut au plus bas. */
function gammaMatrix(u: Use, values: Exposure[], strikes: number[], expiries: number[]) {
  const columns = expiries.slice(0, 7);
  const cells = new Map<string, number>();
  for (const e of values) {
    const key = `${e.strike}|${e.expiry}`;
    cells.set(key, (cells.get(key) ?? 0) + e.gamma / M);
  }
  const rows = [...strikes].reverse();
  return {
    block: matrix(
      "Gamma par prix d'exercice et échéance, M$|Gamma by strike and expiry, $M",
      rows.map(u.short).join(";"),
      columns.map(u.date).join(";"),
      { digits: 1 },
    ),
    data: {
      type: "matrix" as const,
      values: rows.map((k) => columns.map((e) => cells.get(`${k}|${e}`) ?? null)),
    },
  };
}

function GexPanel(props: PanelProps) {
  const u = useDesk(props);
  const { params, tr, short } = u;
  const { chain, trades, net, list, values, strikes, expiries } = useExposures(params);
  const { span, dealers } = params;
  const path = useMemo(() => moves(span, span / 30).map((m) => m / 100), [span]);
  const wide = useMemo(() => moves(40, 0.5).map((m) => m / 100), []);
  const { profile, zero } = useMemo(() => {
    const at = chain?.receivedMs ?? 0;
    const run = (steps: number[]) => gammaProfile(list, dealers, net, at, steps);
    return { profile: run(path), zero: crossing(wide, run(wide)) };
  }, [chain, list, dealers, net, path, wide]);
  const index = chain?.index ?? 0;
  const flip = zero === null ? null : index * (1 + zero);
  const gross = (call: boolean) => {
    const all = byStrike(values, strikes, "gamma", call).map(Math.abs);
    const most = Math.max(...all);
    return most > 0 ? (strikes[all.indexOf(most)] ?? null) : null;
  };
  const [callWall, putWall] = [gross(true), gross(false)];
  const sumGamma = total(values, "gamma");
  const grid = gammaMatrix(u, values, strikes, expiries);
  return (
    <Desk
      id={u.id}
      params={params}
      read={{ chain, trades }}
      tabs={["Gamma"]}
      estimated
      positions={params.dealers !== "flow"}
      note={DEALER_NOTE}
      controls={
        <>
          <ExpiryPick use={u} list={expiries} all />
          <SpanPick use={u} />
          <DealerPick use={u} />
        </>
      }
    >
      {chain && (
        <>
          <Line fixed>
            <Put
              block={facts(
                "Niveaux|Levels",
                "Prix|Price:n0;Gamma net, M$ pour 1 %|Net gamma, $M per 1%:c1;Gamma nul|Zero gamma:n0;Mur de calls|Call wall:n0;Mur de puts|Put wall:n0;Delta, M$|Delta, $M:c0;Vanna, M$ par point|Vanna, $M per point:c1;Charm, M$ par jour|Charm, $M per day:c1;Régime|Regime:t",
              )}
              data={{
                type: "facts",
                values: [
                  index,
                  sumGamma,
                  flip,
                  callWall,
                  putWall,
                  total(values, "delta"),
                  total(values, "vanna"),
                  total(values, "charm"),
                  sumGamma >= 0
                    ? "Mouvements freinés|Moves dampened"
                    : "Mouvements amplifiés|Moves amplified",
                ],
              }}
            />
          </Line>
          <Line weight={5}>
            <Put
              width={3}
              block={plot(
                "Couverture par prix d'exercice, M$ pour 1 %|Hedging by strike, $M per 1%",
                "Calls;Puts",
                { style: "bars", opposite: true, digits: 2 },
              )}
              data={{
                type: "plot",
                x: strikes.map(short),
                values: [
                  byStrike(values, strikes, "gamma", true),
                  byStrike(values, strikes, "gamma", false),
                ],
                marks: [
                  ...mark(strikes, index, tr("Prix|Price")),
                  ...mark(strikes, flip, tr("Gamma nul|Zero gamma")),
                ],
              }}
            />
            <Put width={2} block={grid.block} data={grid.data} />
          </Line>
          <Line weight={3}>
            <Put
              block={plot(
                "Gamma net si le prix se déplaçait, M$ pour 1 %|Net gamma if price moved, $M per 1%",
                "Gamma net|Net gamma",
                { style: "area", digits: 1 },
              )}
              data={{
                type: "plot",
                x: path.map((m) => short(Math.round((index * (1 + m)) / 10) * 10)),
                values: [profile.map((v) => v / M)],
                marks: [
                  [30, tr("Prix|Price")],
                  ...(zero !== null && Math.abs(zero) * 100 < params.span
                    ? ([[30 + (zero * 100 * 30) / params.span, tr("Gamma nul|Zero gamma")]] as [
                        number,
                        string,
                      ][])
                    : []),
                ],
              }}
            />
          </Line>
        </>
      )}
    </Desk>
  );
}

function GrecsPanel(props: PanelProps) {
  const u = useDesk(props);
  const { params, tr, short } = u;
  const { chain, trades, values, strikes, expiries } = useExposures(params);
  const grid = gammaMatrix(u, values, strikes, expiries);
  const marks = mark(strikes, chain?.index ?? null, tr("Prix|Price"));
  const x = strikes.map(short);
  const bars = (title: string, name: string, key: "vanna" | "charm") => (
    <Put
      block={plot(title, name, { style: "bars", digits: 2 })}
      data={{ type: "plot", x, values: [byStrike(values, strikes, key)], marks }}
    />
  );
  return (
    <Desk
      id={u.id}
      params={params}
      read={{ chain, trades }}
      tabs={["Expositions|Exposures"]}
      estimated
      positions={params.dealers !== "flow"}
      note={DEALER_NOTE}
      controls={
        <>
          <ExpiryPick use={u} list={expiries} all />
          <SpanPick use={u} />
          <DealerPick use={u} />
        </>
      }
    >
      {chain && (
        <>
          <Line>
            <Put
              block={plot("Delta par prix d'exercice, M$|Delta by strike, $M", "Calls;Puts", {
                style: "bars",
              })}
              data={{
                type: "plot",
                x,
                values: [
                  byStrike(values, strikes, "delta", true),
                  byStrike(values, strikes, "delta", false),
                ],
                marks,
              }}
            />
            {bars(
              "Vanna : delta gagné pour un point de volatilité, M$|Vanna: delta gained per volatility point, $M",
              "Vanna",
              "vanna",
            )}
          </Line>
          <Line>
            {bars(
              "Charm : delta gagné par jour qui passe, M$|Charm: delta gained per passing day, $M",
              "Charm",
              "charm",
            )}
            <Put block={grid.block} data={grid.data} />
          </Line>
        </>
      )}
    </Desk>
  );
}

function SkewPanel(props: PanelProps) {
  const u = useDesk(props);
  const { params, tr, date } = u;
  const chain = useOptions("chain", params.currency);
  const all = useSlices(chain);
  const near = nearest(all, [7, 30, 90, 180]);
  const deltas = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5];
  const axis = [
    ...deltas.slice(0, -1).map((d) => [1 - d, `P ${Math.round(d * 100)}`] as const),
    [0.5, "50"] as const,
    ...deltas
      .slice(0, -1)
      .reverse()
      .map((d) => [d, `C ${Math.round(d * 100)}`] as const),
  ];
  const levels = all.map((s) => wings(s));
  return (
    <Desk id={u.id} params={params} read={{ chain }} tabs={["Asymétrie|Skew"]}>
      {chain && (
        <>
          <Line>
            <Put
              width={3}
              block={plot(
                "Volatilité selon le delta : puts à gauche, calls à droite|Volatility by delta: puts left, calls right",
                near.map((s) => date(s.expiry)).join(";"),
                { unit: "%" },
              )}
              data={{
                type: "plot",
                x: axis.map(([, name]) => name),
                values: near.map((s) => {
                  const points = s.smile.map((p): [number, number] => [p.delta, p.iv]);
                  return axis.map(([d]) => between(points, d));
                }),
                marks: [[9, tr("Monnaie|ATM")]],
              }}
            />
            <Put
              width={2}
              block={plot("Call moins put à 25 delta|25-delta call minus put", "Risk reversal", {
                style: "bars",
                unit: "%",
              })}
              data={{
                type: "plot",
                x: all.map((s) => date(s.expiry)),
                values: [levels.map((l) => l?.reversal ?? null)],
              }}
            />
          </Line>
          <Line>
            <Put
              block={table(
                "Par échéance|By expiry",
                "Échéance|Expiry:date;Jours|Days:n1;Prix à terme|Forward:n2;À la monnaie|ATM:r1;Risk reversal 25Δ:c1;Butterfly 25Δ:n1;Put 25Δ:r1;Call 25Δ:r1",
              )}
              data={{
                type: "table",
                rows: all.map((s, i) => {
                  const points = s.smile.map((p): [number, number] => [p.delta, p.iv]);
                  const l = levels[i];
                  return [
                    s.expiry,
                    s.time * 365,
                    s.forward,
                    atm(s),
                    l?.reversal ?? null,
                    l?.butterfly ?? null,
                    between(points, 0.75),
                    between(points, 0.25),
                  ];
                }),
              }}
            />
          </Line>
        </>
      )}
    </Desk>
  );
}

function DouleurPanel(props: PanelProps) {
  const u = useDesk(props);
  const { params, tr, short } = u;
  const chain = useOptions("chain", params.currency);
  const all = useSlices(chain);
  const chosen = all.find((s) => s.expiry === params.expiry);
  const list = chosen?.contracts ?? all.flatMap((s) => s.contracts);
  const index = chain?.index ?? 0;
  const strikes = strikesOf(list).filter((k) => Math.abs(k / index - 1) * 100 <= params.span);
  const held = (call: boolean) => {
    const sums = new Map<number, number>();
    for (const c of list)
      if (c.call === call) sums.set(c.strike, (sums.get(c.strike) ?? 0) + c.open);
    return strikes.map((k) => (call ? 1 : -1) * (sums.get(k) ?? 0));
  };
  // La douleur maximale n'a de sens que pour une échéance.
  const one = chosen ?? busiest(all);
  const pain = one ? maxPain(one.contracts) : null;
  const paid = one ? strikes.map((k) => payout(one.contracts, k)) : [];
  const marks = mark(strikes, index, tr("Prix|Price"));
  return (
    <Desk
      id={u.id}
      params={params}
      read={{ chain }}
      tabs={["Positions ouvertes|Open interest"]}
      positions
      controls={
        <>
          <ExpiryPick use={u} list={all.map((s) => s.expiry)} all />
          <SpanPick use={u} />
        </>
      }
    >
      {chain && one && (
        <>
          <Line weight={3}>
            <Put
              block={plot(
                "Contrats ouverts par prix d'exercice|Open contracts by strike",
                "Calls;Puts",
                { style: "bars", opposite: true, digits: 0 },
              )}
              data={{
                type: "plot",
                x: strikes.map(short),
                values: [held(true), held(false)],
                marks: [
                  ...marks,
                  ...(chosen ? mark(strikes, pain, tr("Douleur maximale|Max pain")) : []),
                ],
              }}
            />
          </Line>
          <Line weight={2}>
            <Put
              block={table(
                "Par échéance|By expiry",
                "Échéance|Expiry:date;Calls:n0;Puts:n0;Put / call:n2;Douleur maximale|Max pain:n0;Écart au prix|From price:p1;Notionnel, M$|Notional, $M:n0",
              )}
              data={{
                type: "table",
                rows: all.map((s) => {
                  const [calls, puts] = [true, false].map((call) =>
                    sum(
                      s.contracts.filter((c) => c.call === call),
                      (c) => c.open,
                    ),
                  ) as [number, number];
                  const p = maxPain(s.contracts);
                  return [
                    s.expiry,
                    calls,
                    puts,
                    calls ? puts / calls : null,
                    p,
                    p === null ? null : (p / index - 1) * 100,
                    ((calls + puts) * index) / M,
                  ];
                }),
              }}
            />
            <Put
              block={plot(
                `Payé aux acheteurs selon le prix final, M$ · ${u.date(one.expiry)}|Paid to buyers by settlement price, $M · ${u.date(one.expiry)}`,
                "Calls;Puts;Total",
                {},
              )}
              data={{
                type: "plot",
                x: strikes.map(short),
                values: [
                  paid.map((p) => p.calls / M),
                  paid.map((p) => p.puts / M),
                  paid.map((p) => (p.calls + p.puts) / M),
                ],
                marks: [...marks, ...mark(strikes, pain, tr("Douleur maximale|Max pain"))],
              }}
            />
          </Line>
        </>
      )}
    </Desk>
  );
}

function DistribPanel(props: PanelProps) {
  const u = useDesk(props);
  const { params, change, tr, date, short, number } = u;
  const chain = useOptions("chain", params.currency);
  const all = useSlices(chain);
  const near = nearest(all, [7, 30, 90]);
  const index = chain?.index ?? 0;
  const target = params.target || Math.round(index);
  const width = params.span / 10;
  const edges = moves(params.span + width / 2, width).map((m) => index * (1 + m / 100));
  const share = (s: Slice, low: number, high: number) => {
    const [a, b] = above(s, [low, high]);
    return a === null || a === undefined || b === null || b === undefined ? null : a - b;
  };
  return (
    <Desk
      id={u.id}
      params={params}
      read={{ chain }}
      tabs={["Prix attendu|Expected price"]}
      estimated
      note="Probabilités tirées des prix d'options (neutres au risque) : ce que le marché paie, pas une prévision.|Probabilities drawn from option prices (risk-neutral): what the market pays for, not a forecast."
      controls={
        <>
          <SpanPick use={u} />
          <NumberField
            label={tr("Prix visé, $|Target price, $")}
            value={target}
            min={1}
            onChange={(v) => change({ target: v })}
          />
        </>
      }
    >
      {chain && (
        <>
          <Line weight={3}>
            <Put
              block={plot(
                `Probabilité de finir dans chaque tranche de ${number(width, 1)} %|Probability of ending in each ${number(width, 1)}% band`,
                near.map((s) => date(s.expiry)).join(";"),
                { digits: 1, unit: "%" },
              )}
              data={{
                type: "plot",
                x: edges.slice(1).map((e, i) => short(Math.round((e + edges[i]!) / 20) * 10)),
                values: near.map((s) =>
                  edges.slice(1).map((e, i) => {
                    const p = share(s, edges[i]!, e);
                    return p === null ? null : Math.max(0, p * 100);
                  }),
                ),
                marks: [
                  [10, tr("Prix|Price")],
                  ...mark(
                    edges.slice(1).map((e, i) => (e + edges[i]!) / 2),
                    target,
                    tr("Visé|Target"),
                  ).filter(() => params.target > 0),
                ],
              }}
            />
          </Line>
          <Line weight={2}>
            <Put
              block={table(
                "Probabilités|Probabilities",
                `Échéance|Expiry:date;Sous −20 %|Below −20%:part;Sous −10 %|Below −10%:part;Entre ±5 %|Within ±5%:part;Au-dessus de +10 %|Above +10%:part;Au-dessus de +20 %|Above +20%:part;Au-dessus de ${number(target)} $|Above ${number(target)} $:part;Mouvement 1 σ|1 σ move:r1`,
              )}
              data={{
                type: "table",
                rows: all.map((s) => {
                  const over = above(
                    s,
                    [0.8, 0.9, 0.95, 1.05, 1.1, 1.2].map((m) => index * m),
                  );
                  const under = (v: number | null | undefined) =>
                    v === null || v === undefined ? null : 1 - v;
                  const [a, b, c, d, e, f] = over;
                  return [
                    s.expiry,
                    under(a),
                    under(b),
                    c === null || c === undefined || d === null || d === undefined
                      ? null
                      : Math.max(0, c - d),
                    e ?? null,
                    f ?? null,
                    above(s, [target])[0] ?? null,
                    expectedMove(s),
                  ];
                }),
              }}
            />
          </Line>
        </>
      )}
    </Desk>
  );
}

const MOST_ROWS = 150;
/** Contrats échangés dans la journée qui passent les filtres, du plus au moins échangé. */
function scan(
  chain: { contracts: Contract[]; receivedMs: number; index: number },
  params: OptionParams,
) {
  const { within, type, span, currency } = params;
  const all = slices(chain.contracts, chain.receivedMs);
  const now = chain.receivedMs;
  return all
    .filter((s) => !within || s.time * 365 <= within)
    .flatMap((s) => {
      const middle = atm(s);
      return s.contracts
        .filter(
          (c) =>
            (type === "all" || c.call === (type === "call")) &&
            Math.abs(c.strike / chain.index - 1) * 100 <= span &&
            c.volume > 0,
        )
        .map((c) => {
          const mid = c.bid && c.ask ? (c.bid + c.ask) / 2 : null;
          // Vendre un call couvert, ou un put garanti par son prix d'exercice.
          const outside = c.call ? c.strike > c.forward : c.strike < c.forward;
          const capital = c.call ? 1 : c.strike / c.forward;
          return [
            c.name.slice(currency.length + 1),
            c.expiry,
            c.volume,
            c.open,
            c.open ? c.volume / c.open : null,
            c.iv,
            middle === null ? null : c.iv - middle,
            greeksOf(c, now).delta,
            c.mark * c.forward,
            mid && c.bid && c.ask ? ((c.ask - c.bid) / mid) * 100 : null,
            outside && c.bid ? (c.bid / capital / s.time) * 100 : null,
          ];
        });
    })
    .sort((a, b) => (b[2] as number) - (a[2] as number));
}
function OptscanPanel(props: PanelProps) {
  const u = useDesk(props);
  const { params, change, tr } = u;
  const chain = useOptions("chain", params.currency);
  // Recalculé quand la chaîne ou un filtre change : rien d'autre ne redessine ce panneau.
  const rows = chain ? scan(chain, params) : [];
  return (
    <Desk
      id={u.id}
      params={params}
      read={{ chain }}
      tabs={["Contrats échangés|Traded contracts"]}
      positions
      controls={
        <>
          <TypePick use={u} />
          <WithinPick use={u} />
          <SpanPick use={u} />
        </>
      }
    >
      {chain && (
        <Line>
          <Put
            block={table(
              `${Math.min(MOST_ROWS, rows.length)} contrats les plus échangés sur ${rows.length}|${Math.min(MOST_ROWS, rows.length)} most traded contracts of ${rows.length}`,
              "Contrat|Contract:t;Échéance|Expiry:date;Volume 24 h:n1;Position ouverte|Open interest:n1;Volume / OI:n2;IV:r1;IV − ATM:c1;Delta:c2;Prix, $|Price, $:n0;Écart bid-ask|Bid-ask spread:r1;Rendement annualisé à la vente|Annualised yield when sold:r1",
            )}
            data={{ type: "table", rows: rows.slice(0, MOST_ROWS) }}
          />
        </Line>
      )}
      {chain && !rows.length && (
        <button className="toggle" onClick={() => change({ within: 0, type: "all", span: 60 })}>
          {tr("Effacer les filtres|Clear filters")}
        </button>
      )}
    </Desk>
  );
}
function TypePick({ use: { params, change, tr } }: { use: Use }) {
  return (
    <Pick
      label={tr("Type d'option|Option type")}
      value={params.type}
      options={[
        ["all", tr("Calls et puts|Calls and puts")],
        ["call", "Calls"],
        ["put", "Puts"],
      ]}
      onChange={(type) => change({ type })}
    />
  );
}
function WithinPick({ use: { params, change, tr } }: { use: Use }) {
  return (
    <Pick
      label={tr("Durée restante|Time left")}
      value={params.within}
      options={WITHINS.map(
        (d) => [d, d ? tr(`≤ ${d} j|≤ ${d}d`) : tr("Toutes durées|Any time left")] as const,
      )}
      onChange={(within) => change({ within })}
    />
  );
}

const BIN = 15 * 60_000;
function FluxPanel(props: PanelProps) {
  const u = useDesk(props);
  const { params, change, tr, settings, number, short } = u;
  const chain = useOptions("chain", params.currency);
  const trades = useOptions("trades", params.currency);
  const [choice, setChoice] = useState<{ currency: string; id: number | null } | null>(null);
  const picked = choice?.currency === params.currency ? choice.id : null;
  const setPicked = (id: number | null) => setChoice({ currency: params.currency, id });
  const prints = trades?.prints ?? NONE;
  const all = useMemo(() => deals(prints), [prints]);
  const { origin, type, side, within, least } = params;
  const kept = useMemo(
    () => all.filter((d) => matches(d, { origin, type, side, within, least })),
    [all, origin, type, side, within, least],
  );
  const recent = useMemo(() => {
    const list = [...kept].sort((a, b) => b.ms - a.ms || b.id - a.id);
    const top = list.slice(0, MOST_ROWS);
    const chosen = picked === null ? undefined : list.find((d) => d.id === picked);
    return chosen && !top.includes(chosen) ? [chosen, ...top] : top;
  }, [kept, picked]);
  const byName = useMemo(() => new Map(chain?.contracts.map((c) => [c.name, c]) ?? []), [chain]);
  const t = useMemo(() => totals(kept), [kept]);
  /** Un point par quart d'heure : prix, primes nettes cumulées, delta et vega du quart d'heure. */
  const bins = useMemo(() => {
    const first = Math.floor((prints[0]?.ms ?? 0) / BIN);
    const last = Math.floor((prints.at(-1)?.ms ?? 0) / BIN);
    const out = Array.from({ length: prints.length ? last - first + 1 : 0 }, (_, i) => ({
      ms: (first + i) * BIN,
      price: 0,
      list: [] as Deal[],
    }));
    for (const p of prints) out[Math.floor(p.ms / BIN) - first]!.price = p.index;
    for (const d of kept) out[Math.floor(d.ms / BIN) - first]?.list.push(d);
    let known = prints[0]?.index ?? 0;
    for (const b of out) b.price = known = b.price || known;
    return out;
  }, [prints, kept]);
  const path = useMemo(() => {
    const out: [number, number][] = [];
    for (const p of prints) if (p.ms - (out.at(-1)?.[0] ?? 0) >= 120_000) out.push([p.ms, p.index]);
    return out;
  }, [prints]);
  const index = chain?.index ?? 0;
  // La carte ne glisse pas à chaque variation du prix : son milieu avance par paliers.
  const middle = Math.round(index / 200) * 200;
  const range: [number, number] = [
    middle * (1 - params.span / 100),
    middle * (1 + params.span / 100),
  ];
  const strikes = strikesOf(chain?.contracts ?? []).filter((k) => k >= range[0] && k <= range[1]);
  const contracts = useMemo(() => {
    const sums = new Map<
      string,
      { bought: number; sold: number; premium: number; count: number }
    >();
    for (const d of kept) {
      const whole = d.legs.reduce((n, l) => n + l.price * l.amount, 0) || 1;
      for (const l of d.legs) {
        const s = sums.get(l.name) ?? { bought: 0, sold: 0, premium: 0, count: 0 };
        s[l.bought ? "bought" : "sold"] += l.amount;
        s.premium += (d.premium * l.price * l.amount) / whole;
        s.count += 1;
        sums.set(l.name, s);
      }
    }
    return [...sums].sort((a, b) => b[1].premium - a[1].premium);
  }, [kept]);
  const net = (call: boolean) => {
    const sums = new Map<number, number>();
    for (const [name, s] of contracts) {
      const c = byName.get(name);
      if (c?.call === call) sums.set(c.strike, (sums.get(c.strike) ?? 0) + s.bought - s.sold);
    }
    return strikes.map((k) => sums.get(k) ?? 0);
  };
  const cumulative = () => {
    let [calls, puts] = [0, 0];
    const out: [number[], number[]] = [[], []];
    for (const b of bins) {
      const s = totals(b.list);
      out[0].push((calls += s.callsBought - s.callsSold) / M);
      out[1].push((puts += s.putsBought - s.putsSold) / M);
    }
    return out;
  };
  const hours = bins.map((b) => formatTime(b.ms, settings, "minute"));
  const k = (v: number) => v / 1000;
  return (
    <Desk
      id={u.id}
      params={params}
      read={{ chain, trades }}
      tabs={["Transactions|Trades", "Carte|Map", "Cumul|Cumulative", "Contrats|Contracts"]}
      positions={params.tab === 3}
      controls={
        <>
          <Pick
            label={tr("Origine|Origin")}
            value={origin}
            options={ORIGINS.map((o) => [o, tr(ORIGIN_NAMES[o])] as const)}
            onChange={(v) => change({ origin: v })}
          />
          <TypePick use={u} />
          <Pick
            label={tr("Sens de l'ordre agressif|Aggressor side")}
            value={side}
            options={[
              ["all", tr("Achats et ventes|Buys and sells")],
              ["bought", tr("Achats|Buys")],
              ["sold", tr("Ventes|Sells")],
            ]}
            onChange={(v) => change({ side: v })}
          />
          <WithinPick use={u} />
          <Pick
            label={tr("Prime minimale|Minimum premium")}
            value={least}
            options={LEASTS.map(
              (v) => [v, v ? `≥ ${number(v / 1000)} k$` : tr("Toutes primes|Any premium")] as const,
            )}
            onChange={(v) => change({ least: v })}
          />
          {(params.tab === 1 || params.tab === 3) && <SpanPick use={u} />}
        </>
      }
    >
      {chain && trades && (
        <>
          <Line fixed>
            <Put
              block={facts(
                `${number(kept.length)} transactions sur ${number(all.length)}, depuis le ${formatTime(trades.since, settings, "day")} à ${formatTime(trades.since, settings, "minute")}|${number(kept.length)} of ${number(all.length)} trades since ${formatTime(trades.since, settings, "day")} ${formatTime(trades.since, settings, "minute")}`,
                "Prime totale, M$|Total premium, $M:n1;Calls achetés, k$|Calls bought, $k:n0;Calls vendus, k$|Calls sold, $k:n0;Puts achetés, k$|Puts bought, $k:n0;Puts vendus, k$|Puts sold, $k:n0;Delta net, M$|Net delta, $M:c1;Vega net, k$ par point|Net vega, $k per point:c1;Put / call en prime|Put / call by premium:n2",
              )}
              data={{
                type: "facts",
                values: [
                  t.premium / M,
                  k(t.callsBought),
                  k(t.callsSold),
                  k(t.putsBought),
                  k(t.putsSold),
                  t.delta / M,
                  k(t.vega),
                  t.callsBought + t.callsSold > 0
                    ? (t.putsBought + t.putsSold) / (t.callsBought + t.callsSold)
                    : null,
                ],
              }}
            />
          </Line>
          {params.tab === 0 && (
            <Line weight={6}>
              <Section title="Le trait à gauche grossit avec la prime ; sa couleur est celle du delta pris|The bar on the left grows with the premium; its colour is that of the delta taken">
                <Tape deals={recent} contracts={byName} picked={picked} onPick={setPicked} />
              </Section>
            </Line>
          )}
          {params.tab === 1 && (
            <>
              <Line weight={5}>
                <Section title="Transactions par heure et prix d'exercice|Trades by time and strike">
                  <Bubbles
                    deals={kept}
                    path={path}
                    range={range}
                    picked={picked}
                    onPick={setPicked}
                  />
                </Section>
              </Line>
              {picked !== null && (
                <Line weight={1}>
                  <Section title="Transaction choisie|Selected trade">
                    <Tape
                      deals={kept.filter((d) => d.id === picked)}
                      contracts={byName}
                      picked={picked}
                      onPick={setPicked}
                    />
                  </Section>
                </Line>
              )}
            </>
          )}
          {params.tab === 2 && (
            <>
              <Line weight={3}>
                <Put
                  block={plot(
                    "Primes achetées moins vendues, cumulées, M$|Premium bought minus sold, cumulative, $M",
                    "Calls;Puts",
                    { digits: 2 },
                  )}
                  data={{ type: "plot", x: hours, values: cumulative() }}
                />
              </Line>
              <Line weight={2}>
                <Put
                  block={plot(
                    "Delta pris par quart d'heure, M$|Delta taken per quarter hour, $M",
                    "Delta",
                    { style: "bars", digits: 2 },
                  )}
                  data={{
                    type: "plot",
                    x: hours,
                    values: [bins.map((b) => totals(b.list).delta / M)],
                  }}
                />
                <Put
                  block={plot("Prix du sous-jacent, $|Underlying price, $", params.currency, {
                    digits: 0,
                  })}
                  data={{ type: "plot", x: hours, values: [bins.map((b) => b.price)] }}
                />
              </Line>
            </>
          )}
          {params.tab === 3 && (
            <>
              <Line weight={2}>
                <Put
                  block={plot(
                    "Contrats achetés moins vendus, par prix d'exercice|Contracts bought minus sold, by strike",
                    "Calls;Puts",
                    { style: "bars", digits: 1 },
                  )}
                  data={{
                    type: "plot",
                    x: strikes.map(short),
                    values: [net(true), net(false)],
                    marks: mark(strikes, index, tr("Prix|Price")),
                  }}
                />
              </Line>
              <Line weight={3}>
                <Put
                  block={table(
                    "Contrats les plus traités en prime|Most traded contracts by premium",
                    "Contrat|Contract:t;Échéance|Expiry:date;Prime, k$|Premium, $k:n0;Transactions|Trades:n0;Achetés|Bought:n1;Vendus|Sold:n1;Solde|Net:c1;Position ouverte|Open interest:n1;Flux / OI|Flow / OI:n2;IV:r1",
                  )}
                  data={{
                    type: "table",
                    rows: contracts.slice(0, 60).map(([name, s]) => {
                      const c = byName.get(name);
                      return [
                        name.slice(params.currency.length + 1),
                        c?.expiry ?? null,
                        k(s.premium),
                        s.count,
                        s.bought,
                        s.sold,
                        s.bought - s.sold,
                        c?.open ?? null,
                        c?.open ? (s.bought + s.sold) / c.open : null,
                        c?.iv ?? null,
                      ];
                    }),
                  }}
                />
              </Line>
            </>
          )}
        </>
      )}
    </Desk>
  );
}

const panel = (code: ModuleCode, aliases: string, Panel: PanelModule["Panel"]): PanelModule => ({
  code,
  aliases: aliases.split(" "),
  Panel,
  flush: true,
});

export const modules: PanelModule[] = [
  panel("OPTIONS", "CHAINEOPT OMON", OptionsPanel),
  panel("VOL", "VOLATILITE SURFACE", VolPanel),
  panel("GEX", "GAMMA EXPOSITION", GexPanel),
  panel("FLUX", "OPTFLOW SWEEPS", FluxPanel),
  panel("GRECS", "VANNA CHARM DEX", GrecsPanel),
  panel("SKEW", "ASYMETRIE RISKREVERSAL", SkewPanel),
  panel("REALISE", "HVT CONE", RealisePanel),
  panel("DOULEUR", "MAXPAIN OI", DouleurPanel),
  panel("DISTRIB", "PROBABILITES DENSITE", DistribPanel),
  panel("OPTSCAN", "OSCH", OptscanPanel),
];
