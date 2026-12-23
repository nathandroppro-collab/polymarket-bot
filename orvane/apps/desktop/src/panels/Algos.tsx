import { useState } from "react";
import { NumberField } from "../calc/Fields";
import { formatTime } from "../format";
import { errorText } from "../i18n";
import { Frame, useDesk } from "../macro/Frame";
import { History } from "../macro/History";
import { DAY_MS } from "../macro/math";
import { Pick } from "../market/MarketPanel";
import { useStatus } from "../market/status";
import type { PanelModule, PanelProps } from "../modules";
import { shortOf, unitOf } from "../pairs/registry";
import { SymbolPick } from "../pairs/SymbolPick";
import { useBook } from "../pairs/useBook";
import { tr as translate, type Text } from "../screens/model";
import { Line, Section } from "../screens/Screen";
import { useApp, useT } from "../state";
import { deskOf, useAccount } from "../trading/desk";
import { useGate } from "../trading/Gate";
import { newKey, SIDES, type Action, type NewAlgo, type Run, type Style } from "../trading/model";
import { useCosts } from "../trading/useCosts";
import { useNow } from "../useNow";

const NORMAL = { tab: 0, symbol: "BTCUSDT", chosen: 0 };
const NOTE: Text =
  "Un gros ordre découpé par le moteur, sur le compte simulé. Chaque tranche passe par les mêmes limites qu'un ordre du ticket. Au redémarrage d'Orvane, un algorithme reste en pause.|A large order sliced by the engine, on the simulated account. Each slice goes through the same limits as a ticket order. When Orvane restarts, an algorithm stays paused.";
const STYLES: Record<Style, [Text, Text]> = {
  twap: [
    "TWAP",
    "Parts égales, à intervalles presque réguliers.|Equal parts, at almost regular intervals.",
  ],
  vwap: [
    "VWAP",
    "Parts proportionnelles au volume habituel de chaque heure, sur vingt jours.|Parts in proportion to the usual volume of each hour, over twenty days.",
  ],
  share: [
    "Part du volume|Share of volume",
    "Suit le marché : plus il échange, plus l'algorithme avance.|Follows the market: the more it trades, the faster the algorithm goes.",
  ],
  iceberg: [
    "Iceberg",
    "Un ordre limite dont une petite partie seulement est affichée.|A limit order with only a small part shown.",
  ],
};
const PHASES: Record<Run["phase"], Text> = {
  running: "En route|Running",
  paused: "En pause|Paused",
  done: "Terminé|Done",
  stopped: "Arrêté|Stopped",
};

type Draft = Omit<NewAlgo, "key" | "symbol">;
const DRAFT: Draft = {
  side: "buy",
  style: "twap",
  qty: 0,
  minutes: 30,
  slices: 15,
  passive: false,
  limit: null,
  shown: null,
  share: 0.05,
  reduceOnly: false,
};

function Panel(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { tab: [0] });
  const { params, change: save, tr, number, settings } = desk;
  const { symbol } = params;
  const t = useT();
  const account = useAccount(deskOf(symbol));
  const gate = useGate(account);
  const [draft, setDraft] = useState<Draft>(DRAFT);
  const [refused, setRefused] = useState<string | null>(null);
  const info = useStatus((s) => s.status?.markets.find((m) => m.symbol === symbol));
  const book = useBook(symbol);
  const set = (part: Partial<Draft>) => {
    setDraft({ ...draft, ...part });
    setRefused(null);
  };
  const act = (action: Action) => {
    setRefused(null);
    deskOf(symbol)
      .act(action)
      .catch((e: unknown) => setRefused(errorText(t, e)));
  };
  const { style, side, qty } = draft;
  const isTimed = style === "twap" || style === "vwap";
  const middle = book ? (book.bid + book.ask) / 2 : null;
  const amount = middle ? qty * middle : 0;
  const parts = isTimed ? Math.max(1, draft.slices) : 1;
  const [now] = useCosts([symbol], [Math.max(1, amount), Math.max(1, amount / parts)]);
  const [whole, sliced] = now?.[side === "buy" ? "buy" : "sell"] ?? [];
  const list = [...(account?.algos ?? [])].reverse();
  const chosen = list.find((a) => a.id === params.chosen) ?? list[0];
  const digits = info?.priceDecimals ?? 2;
  return (
    <Frame
      desk={desk}
      note={NOTE}
      sources={[]}
      needed={[]}
      {...gate}
      controls={
        <SymbolPick
          label={t.market.symbol}
          value={symbol}
          onChange={(s) => {
            save({ symbol: s });
            set({ qty: 0, limit: null, shown: null });
          }}
          replay
        />
      }
    >
      <Line stack weight={3}>
        <Section title={`${tr("Nouvel algorithme|New algorithm")}, ${shortOf(symbol)}`} width={0}>
          <div className="order">
            <span className="segments wrap">
              {(Object.keys(STYLES) as Style[]).map((s) => (
                <button key={s} aria-pressed={s === style} onClick={() => set({ style: s })}>
                  {tr(STYLES[s][0])}
                </button>
              ))}
            </span>
            <p className="dim">{tr(STYLES[style][1])}</p>
            <div className="form">
              <label className="entry">
                <span>{tr("Sens|Side")}</span>
                <Pick
                  label={tr("Sens|Side")}
                  value={side}
                  options={(["buy", "sell"] as const).map((s) => [s, tr(SIDES[s])] as const)}
                  onChange={(s) => set({ side: s })}
                />
              </label>
              <NumberField
                label={`${tr("Quantité|Quantity")}, ${unitOf(symbol)}`}
                value={qty}
                min={0}
                onChange={(v) => set({ qty: v })}
              />
              {style !== "iceberg" && (
                <NumberField
                  label={tr("Durée, minutes|Length, minutes")}
                  value={draft.minutes}
                  min={0}
                  onChange={(minutes) => set({ minutes })}
                />
              )}
              {isTimed && (
                <NumberField
                  label={tr("Tranches|Slices")}
                  value={draft.slices}
                  min={2}
                  onChange={(v) => set({ slices: Math.round(v) })}
                />
              )}
              {style === "share" && (
                <NumberField
                  label={tr("Part du volume|Share of volume")}
                  percent
                  value={draft.share ?? 0}
                  min={0}
                  onChange={(share) => set({ share })}
                />
              )}
              {style === "iceberg" && (
                <NumberField
                  label={tr("Quantité affichée|Shown quantity")}
                  value={draft.shown ?? 0}
                  min={0}
                  onChange={(shown) => set({ shown })}
                />
              )}
              <NumberField
                label={
                  style === "iceberg"
                    ? tr("Prix limite|Limit price")
                    : tr("Prix à ne pas dépasser, 0 : aucun|Worst price, 0: none")
                }
                value={
                  draft.limit ??
                  (style === "iceberg" && book
                    ? Number((side === "buy" ? book.bid : book.ask).toFixed(digits))
                    : 0)
                }
                min={0}
                onChange={(v) => set({ limit: v || null })}
              />
            </div>
            <span className="toggles">
              {style !== "iceberg" && (
                <button
                  className="toggle"
                  aria-pressed={draft.passive}
                  title={tr(
                    "Attend au meilleur prix, puis traverse l'écart à la fin de chaque tranche|Waits at the best price, then crosses the spread at the end of each slice",
                  )}
                  onClick={() => set({ passive: !draft.passive })}
                >
                  {tr("Patient")}
                </button>
              )}
              <button
                className="toggle"
                aria-pressed={draft.reduceOnly}
                onClick={() => set({ reduceOnly: !draft.reduceOnly })}
              >
                {tr("Réduire seulement|Reduce only")}
              </button>
            </span>
            <dl className="figures">
              {(
                [
                  ["Montant|Amount", amount ? `${number(amount, 0)} $` : "–"],
                  [
                    "Tout de suite, pb|All at once, bp",
                    amount && whole !== undefined ? number(whole) : "–",
                  ],
                  [
                    "Par tranche, pb|Per slice, bp",
                    amount && isTimed && sliced !== undefined ? number(sliced) : "–",
                  ],
                  [
                    "Chaque tranche|Each slice",
                    isTimed && qty
                      ? `${number(qty / parts, info?.qtyDecimals ?? 5)} / ${number((draft.minutes * 60) / parts, 0)} s`
                      : "–",
                  ],
                ] as const
              ).map(([name, value]) => (
                <div key={name}>
                  <dt>{tr(name)}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <button
              className="order-send"
              data-side={side}
              disabled={!qty || !book}
              onClick={() =>
                act({
                  kind: "startAlgo",
                  algo: {
                    ...draft,
                    key: newKey(),
                    symbol,
                    limit:
                      draft.limit ??
                      (style === "iceberg" && book ? (side === "buy" ? book.bid : book.ask) : null),
                  },
                })
              }
            >
              {tr("Lancer|Start")}
            </button>
            {refused && (
              <p className="bad" role="alert">
                {refused}
              </p>
            )}
          </div>
        </Section>
        <Section title={`${tr("Algorithmes|Algorithms")}, ${list.length}`}>
          <Runs
            list={list}
            chosen={chosen?.id ?? 0}
            onPick={(id) => save({ chosen: id })}
            act={act}
          />
        </Section>
      </Line>
      <Line weight={2}>
        <Section
          title={
            chosen
              ? `${tr("Algorithme|Algorithm")} ${chosen.id}, ${shortOf(chosen.symbol)} : ${tr("prévu et réalisé, %|planned and done, %")}`
              : "Prévu et réalisé, %|Planned and done, %"
          }
        >
          {chosen ? (
            <Progress run={chosen} />
          ) : (
            <p className="dim hollow">
              {translate(
                "La progression de l'algorithme choisi s'affiche ici.|The progress of the chosen algorithm shows here.",
                settings.language,
              )}
            </p>
          )}
        </Section>
      </Line>
    </Frame>
  );
}

function Runs(props: {
  list: Run[];
  chosen: number;
  onPick: (id: number) => void;
  act: (a: Action) => void;
}) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const tr = (text: Text) => translate(text, settings.language);
  const number = (v: number, digits: number) =>
    v.toLocaleString(settings.format, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  /** Positif : mieux que la référence, en points de base. */
  const better = (r: Run, reference: number | null) => {
    if (r.average === null || !reference) return "–";
    const v = (r.side === "buy" ? 1 : -1) * (reference / r.average - 1) * 10_000;
    return (
      <span className={v > 0.005 ? "up" : v < -0.005 ? "down" : ""}>
        {v > 0 && "+"}
        {number(v, 2)}
      </span>
    );
  };
  return (
    <div className="scroll">
      <table className="data">
        <thead>
          <tr>
            {[
              "Algorithme|Algorithm",
              "Marché|Market",
              "Sens|Side",
              "Avancement|Progress",
              "Quantité|Quantity",
              "Prix moyen|Average price",
              "Contre VWAP, pb|Versus VWAP, bp",
              "Contre départ, pb|Versus start, bp",
              "Fin|End",
              "État|State",
              "",
            ].map((h) => (
              <th key={h} className="head">
                {tr(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.list.map((r) => (
            <tr
              key={r.id}
              className="choice"
              aria-selected={r.id === props.chosen}
              onClick={() => props.onPick(r.id)}
            >
              <td>
                <button>
                  {r.id} · {tr(STYLES[r.style][0])}
                </button>
              </td>
              <td>{shortOf(r.symbol)}</td>
              <td className={r.side === "buy" ? "up" : "down"}>{tr(SIDES[r.side])}</td>
              <td>
                <span className="part">
                  <i style={{ width: `${(r.filled / r.qty) * 100}%` }} />
                  <b>{number((r.filled / r.qty) * 100, 0)} %</b>
                </span>
              </td>
              <td className="num">{number(r.qty, r.qtyDigits)}</td>
              <td className="num">{r.average === null ? "–" : number(r.average, r.priceDigits)}</td>
              <td className="num">{better(r, r.vwap)}</td>
              <td className="num">{better(r, r.arrival)}</td>
              <td>{r.endMs === null ? "–" : formatTime(r.endMs, settings, "minute")}</td>
              <td title={r.reason ?? ""}>
                {tr(PHASES[r.phase])}
                {r.reason &&
                  ` : ${r.reason === "restart" ? tr("redémarrage|restart") : (t.errors[r.reason] ?? r.reason)}`}
              </td>
              <td className="actions">
                {r.phase === "running" && (
                  <button onClick={() => props.act({ kind: "pauseAlgo", id: r.id })}>
                    {tr("Pause")}
                  </button>
                )}
                {r.phase === "paused" && (
                  <button onClick={() => props.act({ kind: "resumeAlgo", id: r.id })}>
                    {tr("Reprendre|Resume")}
                  </button>
                )}
                {(r.phase === "running" || r.phase === "paused") && (
                  <button onClick={() => props.act({ kind: "stopAlgo", id: r.id })}>
                    {tr("Arrêter|Stop")}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!props.list.length && (
        <p className="dim hollow">
          {tr(
            "Aucun algorithme. Choisis une quantité et une durée, puis « Lancer ».|No algorithm. Choose a quantity and a length, then “Start”.",
          )}
        </p>
      )}
    </div>
  );
}

function Progress({ run }: { run: Run }) {
  const now = useNow(1000);
  const series = (points: readonly (readonly [number, number])[], key: string) => ({
    key,
    days: points.map(([ms]) => ms / DAY_MS),
    values: points.map(([, share]) => share * 100),
  });
  const last = run.track.at(-1)?.[0] ?? run.startMs;
  const end = Math.max(run.endMs ?? 0, run.phase === "running" ? now : last);
  const curves = [
    { name: "Réalisé|Done", series: series(run.track, "done"), step: true },
    ...(run.plan.length
      ? [
          {
            name: "Prévu|Planned",
            series: series([[run.startMs, 0], ...run.plan], "plan"),
            step: true,
          },
        ]
      : []),
  ];
  return (
    <History
      title="Prévu et réalisé, %|Planned and done, %"
      curves={curves}
      from={run.startMs / DAY_MS}
      to={end / DAY_MS}
      digits={0}
      unit="%"
      zero
      hours
      grain={8640}
    />
  );
}

export const modules: PanelModule[] = [
  { code: "ALGOS", aliases: ["TWAP", "VWAPX", "ICEBERGS"], Panel, flush: true },
];
