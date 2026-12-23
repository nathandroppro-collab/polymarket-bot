import { useMemo, useState } from "react";
import { openPanel } from "../dock";
import { formatNumber } from "../format";
import { RangePick, start } from "../macro/controls";
import { History } from "../macro/History";
import { facts, tr, type Cell, type Text } from "../screens/model";
import { Put, Section } from "../screens/Screen";
import { useApp } from "../state";
import { activity, capOf, moveOf, seriesOf } from "./cells";
import { compact } from "./format";
import { slashed } from "./registry";
import { SECTORS } from "./sectors";
import { average, place, rsi } from "./stats";
import type { Row } from "./assets";
import { MOST_SYMBOLS } from "./lists";
import { VENUE_NAMES } from "./venue";
import { useWatch, useWatched } from "./watched";

const SCREENS = [
  ["GRAPH", "Graphique|Chart"],
  ["DOM", "Carnet|Book"],
  ["FLOW", "Footprint"],
  ["HEAT", "Heatmap"],
  ["INFO", "Fiche|Profile"],
] as const;

/** Suit une paire, ou l'oublie dans la liste affichée. */
export function Star({ symbol }: { symbol: string }) {
  const language = useApp((s) => s.settings.language);
  const [watch, save] = useWatch();
  const watched = useWatched();
  if (!watch) return null;
  const list = watch.lists[watch.current]!;
  const here = list.symbols.includes(symbol);
  const change = (symbols: string[]) =>
    save({
      ...watch,
      lists: watch.lists.map((l, i) => (i === watch.current ? { ...l, symbols } : l)),
    });
  return (
    <button
      className="toggle"
      aria-pressed={here}
      disabled={!here && list.symbols.length >= MOST_SYMBOLS}
      title={`${tr("Liste|List", language)} « ${list.name} »`}
      onClick={() =>
        change(here ? list.symbols.filter((s) => s !== symbol) : [...list.symbols, symbol])
      }
    >
      {here || watched.has(symbol) ? "★ " : "☆ "}
      {tr(here ? "Suivie|Watched" : "Suivre|Watch", language)}
    </button>
  );
}

/** Écrans d'une paire, ouverts d'un clic. */
export function Open({ symbol, without }: { symbol: string; without?: string }) {
  const language = useApp((s) => s.settings.language);
  return (
    <span className="segments">
      {SCREENS.filter(([code]) => code !== without).map(([code, name]) => (
        <button key={code} onClick={() => openPanel(code, { symbol })}>
          {tr(name, language)}
        </button>
      ))}
    </span>
  );
}

/** Résumé d'une paire et de son année, à côté d'une liste. */
export function Details({ row }: { row: Row }) {
  const settings = useApp((s) => s.settings);
  const { language } = settings;
  const [range, setRange] = useState(12);
  const { asset, quote, base } = row;
  const series = useMemo(() => base && seriesOf(base, quote.last), [base, quote.last]);
  const name = tr(asset.name, language);
  const title: Text = [
    asset.code,
    ...(name === asset.code || name === asset.code.replace(" perp", "") ? [] : [name]),
    ...(asset.venue === "binance" ? [] : [VENUE_NAMES[asset.venue]]),
  ].join(" · ");
  const last = series?.days.at(-1);
  const mean = base && average(base, quote.last, 200);
  const values: [Text, Cell][] = [
    ["Cours|Price:t", `${formatNumber(quote.last, settings, asset.digits)} ${asset.quote}`],
    ["24 h:p2", moveOf(row, 1)],
    ["7 jours|7 days:p1", moveOf(row, 7)],
    ["30 jours|30 days:p1", moveOf(row, 30)],
    ["Un an|One year:p1", moveOf(row, 365)],
    ["Échangé en 24 h|Traded in 24h:amount", quote.volume],
    ["Contre l'habitude|Versus usual:n1", activity(row)],
    ["Capitalisation|Market cap:amount", capOf(row)],
    ["RSI 14:n0", base && rsi(base, quote.last)],
    [
      "Contre la moyenne 200 j|Versus 200-day average:p1",
      mean ? (quote.last / mean - 1) * 100 : null,
    ],
    ["Volatilité sur 30 j|30-day volatility:r0", base?.volatility ?? null],
    ["Place sur un an|One-year range:part", base && place(base, quote.last)],
  ];
  // Un jeton d'action n'a pas de capitalisation connue ici : la case disparaît.
  const kept = values.filter(
    ([name, v]) => !(asset.share && name.startsWith("Capitalisation")) || v,
  );
  return (
    <>
      <Section fixed title={title}>
        <div className="tools">
          <Open symbol={asset.symbol} />
          <Star symbol={asset.symbol} />
        </div>
      </Section>
      <Put
        fixed
        block={facts(
          `${slashed(asset.symbol)} · ${tr(SECTORS[asset.sector], language)}`,
          kept.map(([name]) => name).join(";"),
        )}
        data={{ type: "facts", values: kept.map(([, v]) => v) }}
      />
      {series && last !== undefined && (
        <Section
          width={3}
          title={tr("Clôtures quotidiennes et cours|Daily closes and price", language)}
        >
          <div className="tools">
            <RangePick value={range} options={[1, 3, 6, 12, 24, 0]} onChange={setRange} />
          </div>
          <History
            title={title}
            curves={[{ name: asset.code, series }]}
            from={start(range, last, series.days[0]!)}
            to={last}
            digits={Math.min(asset.digits, 6)}
          />
        </Section>
      )}
    </>
  );
}
export { compact };
