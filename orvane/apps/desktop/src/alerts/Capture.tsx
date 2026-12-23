import { useState } from "react";
import { formatNumber, formatTime } from "../format";
import { niceStep } from "../market/scale";
import { useSize } from "../screens/size";
import { tr } from "../screens/model";
import { useApp } from "../state";
import { priceDigits, type Fired } from "./model";

const [LEFT, RIGHT, TOP, BOTTOM] = [4, 66, 8, 20];

/** Barres qui ont précédé un déclenchement, avec les seuils de cours de l'alerte. */
export function Capture({ fired }: { fired: Fired }) {
  const { ref, width, height } = useSize<HTMLDivElement>();
  const settings = useApp((s) => s.settings);
  const { language } = settings;
  const [at, setAt] = useState<number | null>(null);
  const { bars, price } = fired;
  const symbol = fired.conditions.find((c) => c.measure !== "fed")?.symbol;
  const levels = fired.conditions
    .filter((c) => c.measure === "price" && c.symbol === symbol)
    .map((c) => c.value);
  const all = [...bars.flatMap((b) => [b[2], b[3]]), ...(price === null ? [] : [price])];
  let [low, high] = [Math.min(...all), Math.max(...all)];
  // Un seuil lointain n'écrase pas les barres.
  const near = levels.filter((v) => v > low - (high - low) && v < high + (high - low));
  [low, high] = [Math.min(low, ...near), Math.max(high, ...near)];
  const margin = (high - low || high || 1) * 0.06;
  [low, high] = [low - margin, high + margin];
  const [w, h] = [Math.max(1, width - LEFT - RIGHT), Math.max(1, height - TOP - BOTTOM)];
  const slot = w / Math.max(1, bars.length);
  const px = (i: number) => LEFT + (i + 0.5) * slot;
  const py = (v: number) => TOP + h - ((v - low) / (high - low)) * h;
  const digits = priceDigits(price ?? high);
  const step = niceStep((high - low) / Math.max(1, h / 34));
  const ticks: number[] = [];
  for (let k = Math.ceil(low / step); k * step <= high; k++) ticks.push(k * step);
  const every = Math.max(1, Math.ceil(bars.length / Math.max(1, w / 62)));
  const write = (v: number) => formatNumber(v, settings, digits);
  const shown = at === null ? null : bars[at];
  return (
    <div
      className="plot"
      ref={ref}
      onPointerMove={(e) => {
        const x = e.clientX - e.currentTarget.getBoundingClientRect().left - LEFT;
        const i = Math.floor(x / slot);
        setAt(i >= 0 && i < bars.length ? i : null);
      }}
      onPointerLeave={() => setAt(null)}
    >
      {!bars.length && (
        <p className="missing">
          {tr(
            "Barres inconnues : le marché n'était pas ouvert dans Orvane à ce moment.|Unknown bars: the market was not open in Orvane at that time.",
            language,
          )}
        </p>
      )}
      {width > 0 && bars.length > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={tr("Barres avant le déclenchement|Bars before the trigger", language)}
        >
          {ticks.map((v) => (
            <g key={v}>
              <line x1={LEFT} x2={LEFT + w} y1={py(v)} y2={py(v)} className="grid" />
              <text x={width - 6} y={py(v) + 4} textAnchor="end">
                {write(v)}
              </text>
            </g>
          ))}
          {bars.map(
            ([ms], i) =>
              i % every === every >> 1 && (
                <text key={ms} x={px(i)} y={height - 5} textAnchor="middle">
                  {formatTime(
                    ms,
                    settings,
                    ["4h", "1d"].includes(fired.interval) ? "day" : "minute",
                  )}
                </text>
              ),
          )}
          {bars.map(([ms, open, top, bottom, close], i) => (
            <g key={ms} fill={close >= open ? "var(--buy)" : "var(--sell)"}>
              <rect
                x={px(i) - 0.5}
                width={1}
                y={py(top)}
                height={Math.max(1, py(bottom) - py(top))}
              />
              <rect
                x={px(i) - Math.max(1, slot * 0.35)}
                width={Math.max(2, slot * 0.7)}
                y={py(Math.max(open, close))}
                height={Math.max(1, Math.abs(py(open) - py(close)))}
              />
            </g>
          ))}
          <g className="aim">
            {near.map((v) => (
              <g key={v}>
                <line x1={LEFT} x2={LEFT + w} y1={py(v)} y2={py(v)} />
                <text x={LEFT + 4} y={py(v) - 4}>
                  {write(v)}
                </text>
              </g>
            ))}
          </g>
          {price !== null && (
            <circle
              cx={px(bars.length - 1)}
              cy={py(price)}
              r="4"
              fill="var(--accent)"
              stroke="var(--panel)"
              strokeWidth="2"
            />
          )}
          {at !== null && <line x1={px(at)} x2={px(at)} y1={TOP} y2={TOP + h} className="zero" />}
        </svg>
      )}
      {shown && (
        <div
          className="tip"
          style={px(at!) > width / 2 ? { right: width - px(at!) + 8 } : { left: px(at!) + 8 }}
        >
          <b>
            {formatTime(shown[0], settings, "date")} {formatTime(shown[0], settings, "minute")}
          </b>
          {(
            [
              ["Ouverture|Open", shown[1]],
              ["Plus haut|High", shown[2]],
              ["Plus bas|Low", shown[3]],
              ["Clôture|Close", shown[4]],
            ] as const
          ).map(([name, v]) => (
            <span key={name}>
              {tr(name, language)} <b>{write(v)}</b>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
