import { heard } from "../derivs/math";
import { useLiquidations, type Liquidation } from "../derivs/liquidations";
import { showPair } from "../dock";
import { formatTime } from "../format";
import { Frame, useDesk } from "../macro/Frame";
import { LINKS } from "../market/instruments";
import type { PanelModule, PanelProps } from "../modules";
import { LinkPick } from "../pairs/Frame";
import { baseOf } from "../pairs/contracts";
import { backend } from "../backend";
import { facts, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put } from "../screens/Screen";
import { useT } from "../state";
import { useNow } from "../useNow";

const HOUR = 3_600_000;
const SPANS = [24, 72, 168] as const;
const SPAN_NAMES: Record<number, Text> = { 24: "24 h", 72: "3 j|3d", 168: "7 j|7d" };
const NORMAL = { tab: 0, span: 24, link: 1 };
const SHOWN = 150;
const NOTE =
  "Orvane note les liquidations d'OKX tant qu'il est ouvert : la plateforme n'en donne pas le passé. Les heures grisées n'ont pas été écoutées. OKX prévient que ce flux n'est pas le total de ses liquidations ; Binance et Bybit n'y sont pas.|Orvane records OKX liquidations while it is open: the platform does not give the past. Greyed hours were not listened to. OKX warns that this stream is not the total of its liquidations; Binance and Bybit are not in it.";

const amount = (rows: readonly Liquidation[], long?: boolean) =>
  rows.reduce((n, r) => (long === undefined || r[2] === long ? n + r[4] : n), 0);

/** Ce qui a été liquidé sur les contrats perpétuels d'OKX, contrat par contrat. */
function Liquid(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { tab: [0], span: SPANS, link: LINKS });
  const { params, change: set, tr, number, settings } = desk;
  const t = useT();
  const now = useNow(10_000);
  const { rows, listened, live, error } = useLiquidations();
  const from = now - params.span * HOUR;
  const shown = rows.filter((r) => r[0] >= from);
  const listening = heard(listened, from, now);
  const largest = shown.reduce<Liquidation | null>((a, r) => (a && a[4] >= r[4] ? a : r), null);

  // Une barre par heure de l'utilisateur, ou par groupe d'heures sur les longues périodes.
  const step = params.span === 24 ? HOUR : params.span === 72 ? 3 * HOUR : 6 * HOUR;
  const last = Math.floor(now / step) * step;
  const slots = Array.from({ length: (params.span * HOUR) / step }, (_, i) => i);
  const first = last - (slots.length - 1) * step;
  const sums = slots.map(() => [0, 0] as [number, number]);
  for (const r of rows) {
    const slot = sums[Math.floor((r[0] - first) / step)];
    if (slot) slot[r[2] ? 1 : 0] += r[4];
  }
  const silent = slots.filter(
    (i) => heard(listened, first + i * step, first + (i + 1) * step) === 0,
  );
  const gaps: [number, number][] = [];
  for (const i of silent) {
    const before = gaps.at(-1);
    if (before && before[1] === i - 1) before[1] = i;
    else gaps.push([i, i]);
  }
  const heardAt = (i: number) => !silent.includes(i) || sums[i]![0] + sums[i]![1] > 0;

  const byContract = new Map<string, Liquidation[]>();
  for (const r of shown) byContract.set(r[1], [...(byContract.get(r[1]) ?? []), r]);
  const all = amount(shown);
  const contracts = [...byContract]
    .map(([symbol, own]) => ({ symbol, own, total: amount(own) }))
    .sort((a, b) => b.total - a.total);
  const pick = {
    is: () => false,
    on: (r: Cell[]) => showPair(r.at(-1) as string, params.link),
  };
  const price = (v: number) => number(v, v < 1 ? 5 : v < 1000 ? 3 : 1);
  const quality = !live ? "interrupted" : backend.testData ? "estimated" : "live";
  return (
    <Frame
      desk={desk}
      note={NOTE}
      sources={[]}
      needed={[]}
      live={
        <span className="quality" data-quality={quality} title={error ?? undefined}>
          {t.quality[quality]} · {backend.testData ? "TEST" : "OKX, liquidations"}
          {error && ` · ${error}`}
        </span>
      }
      {...(!backend.engine && {
        waiting: (
          <>
            <strong>{t.market.notConnected}</strong>
            <span>{t.market.required("OKX")}</span>
            <span>{t.market.desktopOnly}</span>
          </>
        ),
      })}
      controls={
        <>
          <span className="segments range" role="group" aria-label={tr("Période|Period")}>
            {SPANS.map((s) => (
              <button key={s} aria-pressed={s === params.span} onClick={() => set({ span: s })}>
                {tr(SPAN_NAMES[s]!)}
              </button>
            ))}
          </span>
          <LinkPick value={params.link} onChange={(link) => set({ link })} />
        </>
      }
    >
      <Line fixed>
        <Put
          block={facts(
            `${tr("Contrats perpétuels d'OKX|OKX perpetual contracts")}, ${tr(SPAN_NAMES[params.span]!)}`,
            "Acheteurs liquidés, $|Longs liquidated, $:amount;Vendeurs liquidés, $|Shorts liquidated, $:amount;Part des acheteurs|Share of longs:part;Liquidations:n0;Plus grosse, $|Largest, $:amount;Son contrat|Its contract:t;Écoute|Listened:t",
          )}
          data={{
            type: "facts",
            values: [
              amount(shown, true),
              amount(shown, false),
              all ? amount(shown, true) / all : null,
              shown.length,
              largest?.[4] ?? null,
              largest ? baseOf(largest[1]) : null,
              `${number(listening, listening < 10 ? 1 : 0)} h / ${params.span} h`,
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          block={plot(
            `${tr("Montants liquidés, milliers de $, par|Liquidated amounts, $ thousand, by")} ${step / HOUR === 1 ? tr("heure|hour") : `${step / HOUR} h`}`,
            "Vendeurs liquidés|Shorts liquidated;Acheteurs liquidés|Longs liquidated",
            { style: "bars", opposite: true, digits: 1 },
          )}
          data={{
            type: "plot",
            x: slots.map((i) =>
              formatTime(first + i * step, settings, params.span === 24 ? "minute" : "day"),
            ),
            values: [
              slots.map((i) => (heardAt(i) ? sums[i]![0] / 1000 : null)),
              slots.map((i) => (heardAt(i) ? -sums[i]![1] / 1000 : null)),
            ],
            gaps,
          }}
        />
      </Line>
      <Line weight={4} stack>
        <Put
          width={3}
          block={table(
            "Dernières|Latest",
            "Heure|Time:t;Contrat|Contract;Liquidé|Liquidated;Prix|Price:t;Montant, $|Amount, $:amount",
          )}
          data={{
            type: "table",
            rows: [...shown]
              .sort((a, b) => b[0] - a[0])
              .slice(0, SHOWN)
              .map(([ms, symbol, long, at, value]): Cell[] => [
                `${formatTime(ms, settings, "day")} ${formatTime(ms, settings)}`,
                baseOf(symbol),
                long ? "Acheteur|Long" : "Vendeur|Short",
                price(at),
                value,
                symbol,
              ]),
          }}
          pick={pick}
        />
        <Put
          width={2}
          block={table(
            "Par contrat|By contract",
            "Contrat|Contract;Acheteurs, $|Longs, $:amount;Vendeurs, $|Shorts, $:amount;Part|Share:part;Nombre|Count:n0",
          )}
          data={{
            type: "table",
            rows: contracts.map(({ symbol, own, total }): Cell[] => [
              baseOf(symbol),
              amount(own, true) || null,
              amount(own, false) || null,
              all ? total / all : null,
              own.length,
              symbol,
            ]),
          }}
          pick={pick}
        />
      </Line>
    </Frame>
  );
}

export const modules: PanelModule[] = [
  { code: "LIQUID", aliases: ["LIQUIDATIONS"], Panel: Liquid, flush: true },
];
