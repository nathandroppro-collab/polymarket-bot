import { useMemo, useState } from "react";
import { formatNumber } from "../format";
import type { Round } from "../macro/source";
import { tr } from "../screens/model";
import { useSize } from "../screens/size";
import { useApp } from "../state";
import { columns, packing } from "./outlook";

const [LEFT, RIGHT, TOP, BOTTOM] = [46, 12, 10, 20];

/** Un point par membre du comité : le taux que chacun juge approprié, à chaque horizon. */
export function Dots({ round, before }: { round: Round; before: Round | undefined }) {
  const { ref, width, height } = useSize<HTMLDivElement>();
  const settings = useApp((s) => s.settings);
  const { language } = settings;
  const [aimed, setAimed] = useState<{ k: number; rate: number; count: number } | null>(null);
  const [now, past] = useMemo(() => [columns(round), before && columns(before)], [round, before]);
  const rates = now.flatMap((c) => c.dots.map(([rate]) => rate));
  const shown = [...rates, ...now.map((c) => c.median), ...(past ?? []).map((c) => c.median)];
  const known = shown.filter((v) => v !== null);
  const [low, high] = [Math.min(...known) - 0.2, Math.max(...known) + 0.2];
  const [w, h] = [Math.max(1, width - LEFT - RIGHT), Math.max(1, height - TOP - BOTTOM)];
  const slot = w / Math.max(1, now.length);
  const y = (rate: number) => TOP + ((high - rate) / (high - low)) * h;
  const { size, wide } = packing(
    now.map((c) => c.dots),
    slot * 0.86,
    h / (high - low),
  );
  const pace = 2 * size + 1;
  const step = high - low > 3 ? 0.5 : 0.25;
  const lines: number[] = [];
  for (let k = Math.ceil(low / step); k * step <= high; k++) lines.push(k * step);
  const number = (v: number, digits = 2) => `${formatNumber(v, settings, digits)} %`;
  const horizon = (name: string) =>
    name === "longer" ? tr("Long terme|Longer run", language) : name;
  return (
    <>
      <p className="legend">
        <span>
          <i style={{ background: "var(--s2)", borderRadius: "50%" }} />
          {tr("Un membre du comité|One committee member", language)}
        </span>
        <span>
          <i style={{ background: "var(--accent)" }} />
          {tr("Médiane|Median", language)}
        </span>
        {past && (
          <span>
            <i style={{ background: "var(--muted)" }} />
            {tr("Médiane d'avant|Previous median", language)}
          </span>
        )}
      </p>
      <div className="plot" ref={ref} onPointerLeave={() => setAimed(null)}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={tr(
              "Taux jugé approprié par chaque membre|Rate each member finds appropriate",
              language,
            )}
          >
            {lines.map((v) => (
              <g key={v}>
                <line x1={LEFT} x2={LEFT + w} y1={y(v)} y2={y(v)} className="grid" />
                <text x={LEFT - 6} y={y(v) + 4} textAnchor="end">
                  {formatNumber(v, settings, 2)}
                </text>
              </g>
            ))}
            {now.map((c, k) => {
              const middle = LEFT + (k + 0.5) * slot;
              const mark = (rate: number, color: string, wide: number) => (
                <line
                  x1={middle - slot * wide}
                  x2={middle + slot * wide}
                  y1={y(rate)}
                  y2={y(rate)}
                  stroke={color}
                  strokeWidth="2"
                />
              );
              const old = past?.find((p) => p.name === c.name)?.median ?? null;
              return (
                <g key={c.name}>
                  <text x={middle} y={height - 5} textAnchor="middle">
                    {horizon(c.name)}
                  </text>
                  {old !== null && mark(old, "var(--muted)", 0.44)}
                  {c.median !== null && mark(c.median, "var(--accent)", 0.44)}
                  {c.dots.map(([rate, count]) => (
                    <g
                      key={rate}
                      onPointerEnter={() => setAimed({ k, rate, count })}
                      data-dots={count}
                    >
                      <rect
                        x={middle - slot / 2}
                        width={slot}
                        y={y(rate) - (Math.ceil(count / wide) * pace) / 2}
                        height={Math.ceil(count / wide) * pace}
                        fill="transparent"
                      />
                      {Array.from({ length: count }, (_, i) => {
                        const line = Math.floor(i / wide);
                        const lines = Math.ceil(count / wide);
                        const here = line < lines - 1 ? wide : count - wide * line;
                        return (
                          <circle
                            key={i}
                            cx={middle + ((i % wide) - (here - 1) / 2) * pace}
                            cy={y(rate) + (line - (lines - 1) / 2) * pace}
                            r={size}
                            fill="var(--s2)"
                          />
                        );
                      })}
                    </g>
                  ))}
                </g>
              );
            })}
          </svg>
        )}
        {aimed && (
          <div
            className="tip"
            style={
              LEFT + (aimed.k + 0.5) * slot > width / 2
                ? { right: width - LEFT - aimed.k * slot }
                : { left: LEFT + (aimed.k + 1) * slot }
            }
          >
            <b>{horizon(now[aimed.k]?.name ?? "")}</b>
            <span>
              {number(aimed.rate, 3)}{" "}
              <b>
                {aimed.count} {tr("membres|members", language)}
              </b>
            </span>
          </div>
        )}
      </div>
    </>
  );
}
