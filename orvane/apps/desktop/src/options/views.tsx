import { useMemo, useState } from "react";
import { formatNumber, formatTime } from "../format";
import { niceStep } from "../market/scale";
import { useSize } from "../screens/size";
import { useTr } from "../screens/useTr";
import type { Settings } from "../settings";
import { useApp } from "../state";
import type { Deal, Leg, Origin, Shape } from "./flow";
import { greeksOf } from "./math";
import type { Contract } from "./source";

export const SHAPE_NAMES: Record<Shape, string> = {
  single: "Simple|Single",
  callSpread: "Écart de calls|Call spread",
  putSpread: "Écart de puts|Put spread",
  straddle: "Straddle",
  strangle: "Strangle",
  riskReversal: "Risk reversal",
  calendar: "Calendaire|Calendar",
  diagonal: "Diagonale|Diagonal",
  ratio: "Ratio",
  butterfly: "Papillon|Butterfly",
  condor: "Condor",
  ironButterfly: "Papillon de fer|Iron butterfly",
  ironCondor: "Condor de fer|Iron condor",
  custom: "Sur mesure|Custom",
};
export const ORIGIN_NAMES: Record<"all" | Origin, string> = {
  all: "Toutes origines|All origins",
  block: "Bloc|Block",
  combo: "Stratégie|Strategy",
  burst: "Fractionné|Split",
  single: "Simple|Single",
  liquidation: "Liquidation",
};

const strike = (v: number, s: Settings) => formatNumber(v, s, Number.isInteger(v) ? 0 : 1);
export const legText = (l: Leg, s: Settings) =>
  `${formatTime(l.expiry, s, "date")} ${strike(l.strike, s)} ${l.call ? "C" : "P"}`;
/** Milliers et millions de dollars, une décimale. */
export const money = (v: number, s: Settings) =>
  Math.abs(v) >= 1e6
    ? `${formatNumber(v / 1e6, s, Math.abs(v) >= 1e8 ? 0 : 1)} M`
    : Math.abs(v) >= 1000
      ? `${formatNumber(v / 1000, s, Math.abs(v) >= 1e5 ? 0 : 1)} k`
      : formatNumber(v, s);

const signed = (v: number, s: Settings) => `${v > 0 ? "+" : ""}${money(v, s)}`;
const tone = (v: number) => (v > 0 ? "up" : v < 0 ? "down" : "");

/** Transactions, de la plus récente à la plus ancienne. Le trait à gauche croît avec la prime. */
export function Tape(props: {
  deals: readonly Deal[];
  contracts: ReadonlyMap<string, Contract>;
  picked: number | null;
  onPick: (id: number | null) => void;
}) {
  const tr = useTr();
  const settings = useApp((s) => s.settings);
  const { deals, contracts, picked } = props;
  const most = Math.max(1, ...deals.map((d) => d.premium));
  return (
    <div className="scroll">
      <table className="data tape">
        <thead>
          <tr>
            {["Heure|Time", "Contrats|Contracts", "Stratégie|Strategy", "Origine|Origin"].map(
              (h) => (
                <th key={h}>{tr(h)}</th>
              ),
            )}
            {[
              "Quantité|Size",
              "Prix|Price",
              "Prime $|Premium $",
              "Delta $",
              "IV",
              "Écart réf.|Vs mark",
              "Vol. / OI",
            ].map((h) => (
              <th key={h} className="num">
                {tr(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {deals.map((d) => {
            const [a] = d.legs as [Leg];
            const one = d.legs.length === 1;
            const c = one ? contracts.get(a.name) : undefined;
            return (
              <tr
                key={d.id}
                data-origin={d.origin}
                aria-selected={picked === d.id}
                onClick={() => props.onPick(picked === d.id ? null : d.id)}
              >
                <td
                  style={{
                    boxShadow: `inset ${Math.round(1 + 5 * Math.sqrt(d.premium / most))}px 0 ${d.delta >= 0 ? "var(--buy)" : "var(--sell)"}`,
                  }}
                >
                  {formatTime(d.ms, settings)}
                </td>
                <td>
                  {d.legs.slice(0, picked === d.id ? undefined : 2).map((l) => (
                    <span key={`${l.name}${l.bought}`} className="leg">
                      <b className={l.bought ? "up" : "down"}>
                        {l.bought ? tr("Achat|Buy") : tr("Vente|Sell")}
                      </b>{" "}
                      {!one && `${formatNumber(l.amount, settings, 1)} × `}
                      {legText(l, settings)}
                    </span>
                  ))}
                  {d.legs.length > 2 && picked !== d.id && (
                    <span className="dim">+{d.legs.length - 2}</span>
                  )}
                </td>
                <td>{tr(SHAPE_NAMES[d.shape])}</td>
                <td>
                  {tr(ORIGIN_NAMES[d.origin])}
                  {d.origin === "burst" && ` ×${d.executions}`}
                </td>
                <td className="num">
                  {one
                    ? formatNumber(a.amount, settings, 1)
                    : `${d.legs.length} ${tr("jambes|legs")}`}
                </td>
                <td className="num">{one ? formatNumber(a.price, settings, 4) : "–"}</td>
                <td className="num">
                  <b>{money(d.premium, settings)}</b>
                </td>
                <td className={`num ${tone(d.delta)}`}>{signed(d.delta, settings)}</td>
                <td className="num">
                  {one && a.iv > 0 ? `${formatNumber(a.iv, settings, 1)} %` : "–"}
                </td>
                <td className="num">
                  {d.edge > 0 && "+"}
                  {formatNumber(Number(d.edge.toFixed(1)) || 0, settings, 1)} %
                </td>
                <td className="num">
                  {c && c.open > 0 ? formatNumber(c.volume / c.open, settings, 2) : "–"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const [LEFT, RIGHT, TOP, BOTTOM] = [6, 62, 8, 20];
const MOST_BUBBLES = 500;
/** Chaque jambe à son heure et à son prix d'exercice ; la surface est la prime. */
export function Bubbles(props: {
  deals: readonly Deal[];
  /** Prix du sous-jacent : heure, valeur. */
  path: readonly (readonly [number, number])[];
  range: readonly [number, number];
  picked: number | null;
  onPick: (id: number | null) => void;
}) {
  const { ref, width, height } = useSize<HTMLDivElement>();
  const tr = useTr();
  const settings = useApp((s) => s.settings);
  const [over, setOver] = useState<{ deal: Deal; leg: Leg; x: number; y: number } | null>(null);
  const { deals, path, range, picked, onPick } = props;
  const [w, h] = [Math.max(1, width - LEFT - RIGHT), Math.max(1, height - TOP - BOTTOM)];
  const from = path[0]?.[0] ?? 0;
  const to = Math.max(from + 1, path.at(-1)?.[0] ?? 1);
  const [low, high] = range;
  const px = (ms: number) => LEFT + ((ms - from) / (to - from)) * w;
  const py = (v: number) => TOP + h - ((v - low) / (high - low)) * h;
  const dots = useMemo(
    () =>
      deals
        .flatMap((deal) => {
          const whole = deal.legs.reduce((n, l) => n + l.price * l.amount, 0) || 1;
          return deal.legs.map((leg) => ({
            deal,
            leg,
            premium: (deal.premium * leg.price * leg.amount) / whole,
          }));
        })
        .filter((d) => d.leg.strike >= low && d.leg.strike <= high)
        .sort((a, b) => b.premium - a.premium)
        .slice(0, MOST_BUBBLES),
    [deals, low, high],
  );
  const most = dots[0]?.premium ?? 1;
  const largest = Math.min(26, h / 9);
  const step = niceStep((high - low) / Math.max(1, h / 34));
  const ticks: number[] = [];
  for (let k = Math.ceil(low / step); k * step <= high; k++) ticks.push(k * step);
  const hours = Math.max(1, Math.ceil((to - from) / 3_600_000 / Math.max(1, w / 80)));
  const times: number[] = [];
  for (let ms = Math.ceil(from / 3_600_000) * 3_600_000; ms <= to; ms += hours * 3_600_000)
    times.push(ms);
  return (
    <>
      <p className="legend bubbles">
        <span>
          <i data-dot="buy" />
          {tr("Acheté|Bought")}
        </span>
        <span>
          <i data-dot="sell" />
          {tr("Vendu|Sold")}
        </span>
        <span>
          <i data-dot="call" />
          Call
        </span>
        <span>
          <i data-dot="put" />
          Put
        </span>
        <span>
          {tr(
            "Surface = prime. Trait : prix du sous-jacent.|Area = premium. Line: underlying price.",
          )}
        </span>
      </p>
      <div className="plot" ref={ref} onPointerLeave={() => setOver(null)}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={tr("Carte des transactions|Trade map")}
          >
            {ticks.map((v) => (
              <g key={v}>
                <line x1={LEFT} x2={LEFT + w} y1={py(v)} y2={py(v)} className="grid" />
                <text x={width - 6} y={py(v) + 4} textAnchor="end">
                  {strike(v, settings)}
                </text>
              </g>
            ))}
            {times.map((ms) => (
              <text key={ms} x={px(ms)} y={height - 5} textAnchor="middle">
                {px(ms) > 24 && px(ms) < LEFT + w - 12 && formatTime(ms, settings, "minute")}
              </text>
            ))}
            <path
              d={path
                .map(([ms, v], i) => `${i ? "L" : "M"}${px(ms).toFixed(1)} ${py(v).toFixed(1)}`)
                .join("")}
              className="spot"
            />
            {dots.map(({ deal, leg, premium }) => (
              <circle
                key={`${deal.id}${leg.name}${leg.bought}`}
                cx={px(deal.ms)}
                cy={py(leg.strike)}
                r={Math.max(1.5, largest * Math.sqrt(premium / most))}
                className={`bubble ${leg.bought ? "buy" : "sell"} ${leg.call ? "call" : "put"}`}
                data-picked={picked === deal.id}
                onPointerEnter={() => setOver({ deal, leg, x: px(deal.ms), y: py(leg.strike) })}
                onClick={() => onPick(picked === deal.id ? null : deal.id)}
              />
            ))}
          </svg>
        )}
        {over && (
          <div
            className="tip"
            style={{
              top: Math.min(over.y + 8, Math.max(0, height - 96)),
              ...(over.x > width / 2 ? { right: width - over.x + 10 } : { left: over.x + 10 }),
            }}
          >
            <b>
              {over.leg.bought ? tr("Achat|Buy") : tr("Vente|Sell")}{" "}
              {formatNumber(over.leg.amount, settings, 1)} × {legText(over.leg, settings)}
            </b>
            <span>
              {formatTime(over.deal.ms, settings)} · {tr(ORIGIN_NAMES[over.deal.origin])} ·{" "}
              {tr(SHAPE_NAMES[over.deal.shape])}
            </span>
            <span>
              {tr("Prime|Premium")} <b>{money(over.deal.premium, settings)} $</b> · Delta{" "}
              <b>{signed(over.deal.delta, settings)} $</b>
            </span>
          </div>
        )}
      </div>
    </>
  );
}

const HEADS = ["Delta", "Gamma", "Theta", "OI", "Vol.", "IV", "Bid", "Ask"];
/** Calls à gauche, puts à droite, fond plus clair dans la monnaie. */
export function ChainTable(props: { contracts: Contract[]; now: number; dollars: boolean }) {
  const settings = useApp((s) => s.settings);
  const { contracts, now, dollars } = props;
  const rows = new Map<number, [Contract?, Contract?]>();
  for (const c of contracts) {
    const pair = rows.get(c.strike) ?? [];
    pair[c.call ? 0 : 1] = c;
    rows.set(c.strike, pair);
  }
  const list = [...rows].sort(([a], [b]) => a - b);
  const most = Math.max(1, ...contracts.map((c) => c.open));
  const forward = contracts[0]?.forward ?? 0;
  const n = (v: number, digits = 0) => formatNumber(v, settings, digits);
  const price = (v: number | null, c: Contract) =>
    v === null ? "–" : dollars ? n(v * c.forward) : n(v, 4);
  const cells = (c: Contract | undefined, side: string) => {
    if (!c) return HEADS.map((h) => <td key={side + h} />);
    const g = greeksOf(c, now);
    const inside = c.call ? c.strike < c.forward : c.strike > c.forward;
    const bar = Math.round((c.open / most) * 100);
    const out = [
      n(g.delta, 2),
      n(g.gamma, 6),
      n(g.theta),
      n(c.open),
      n(c.volume),
      `${n(c.iv, 1)} %`,
      price(c.bid, c),
      price(c.ask, c),
    ].map((text, i) => (
      <td
        key={`${side}${HEADS[i]}`}
        className={`num${inside ? " inside" : ""}`}
        style={
          i === 3
            ? {
                backgroundImage: `linear-gradient(to ${side === "c" ? "left" : "right"}, color-mix(in srgb, var(${c.call ? "--buy" : "--sell"}) 32%, transparent) ${bar}%, transparent ${bar}%)`,
              }
            : undefined
        }
      >
        {text}
      </td>
    ));
    return side === "c" ? out : out.reverse();
  };
  const nearest = list.find(([k]) => k >= forward)?.[0];
  return (
    <div className="scroll">
      <table className="data chain">
        <thead>
          <tr>
            {HEADS.map((h) => (
              <th key={`c${h}`} className="num">
                {h}
              </th>
            ))}
            <th className="num">Strike</th>
            {[...HEADS].reverse().map((h) => (
              <th key={`p${h}`} className="num">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {list.map(([k, [call, put]]) => {
            return (
              <tr key={k} className={k === nearest ? "money" : ""}>
                {cells(call, "c")}
                <th scope="row" className="num">
                  {strike(k, settings)}
                </th>
                {cells(put, "p")}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
