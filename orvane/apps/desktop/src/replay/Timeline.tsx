import { useState } from "react";
import { formatNumber, formatTime } from "../format";
import { niceStep } from "../market/scale";
import { useSize } from "../screens/size";
import { useApp } from "../state";
import type { Minute, Playing } from "./model";

const [LEFT, RIGHT, TOP, BOTTOM] = [4, 62, 8, 20];
const MINUTE = 60_000;
/** Part de la hauteur donnée au volume. */
const VOLUME = 0.2;
/** Écarts possibles entre deux heures écrites, en minutes. */
const STEPS = [5, 10, 15, 30, 60, 120, 180, 240, 360, 720, 1440];

export interface Mark {
  ms: number;
  price: number;
  isBuy: boolean;
}

/**
 * Cours de la période rejouée. Rien de ce qui suit l'instant rejoué n'est dessiné, pas même
 * l'échelle qu'il faudrait, sauf si `all` le demande. Un clic y mène.
 */
export function Timeline(props: {
  playing: Playing;
  minutes: readonly Minute[];
  marks: readonly Mark[];
  digits: number;
  all: boolean;
  label: string;
  onSeek: (ms: number) => void;
}) {
  const { ref, width, height } = useSize<HTMLDivElement>();
  const settings = useApp((s) => s.settings);
  const [aim, setAim] = useState<number | null>(null);
  const { playing, minutes, digits } = props;
  const { fromMs, toMs, nowMs } = playing;
  const [w, h] = [Math.max(1, width - LEFT - RIGHT), Math.max(1, height - TOP - BOTTOM)];
  const length = Math.max(MINUTE, toMs - fromMs);
  const x = (ms: number) => LEFT + ((ms - fromMs) / length) * w;
  const isPast = (m: Minute) => m[0] + MINUTE <= nowMs;
  const past = minutes.filter(isPast);
  const next = props.all ? minutes.filter((m) => !isPast(m)) : [];
  const shown = [...past, ...next];

  let low = Math.min(...shown.map((m) => m[3]));
  let high = Math.max(...shown.map((m) => m[2]));
  if (!shown.length) [low, high] = [0, 1];
  if (high === low) high += 1;
  const floor = h * (1 - VOLUME);
  const y = (price: number) => TOP + (1 - (price - low) / (high - low)) * (floor - 6);
  const top = Math.max(...shown.map((m) => m[5]), 1e-9);
  const line = (list: readonly Minute[]) =>
    list
      .map((m, i) => {
        // Une minute sans enregistrement interrompt la ligne.
        const isNext = i > 0 && m[0] - list[i - 1]![0] === MINUTE;
        return `${isNext ? "L" : "M"}${x(m[0] + MINUTE).toFixed(1)} ${y(m[4]).toFixed(1)}`;
      })
      .join("");
  const bars = shown
    .map(
      (m) =>
        `M${x(m[0] + MINUTE / 2).toFixed(1)} ${TOP + h}v-${((m[5] / top) * h * VOLUME).toFixed(1)}`,
    )
    .join("");

  const step = niceStep((high - low) / Math.max(1, floor / 30));
  const prices: number[] = [];
  for (let k = Math.ceil(low / step); shown.length && k * step <= high; k++) prices.push(k * step);
  const every = (STEPS.find((s) => ((s * MINUTE) / length) * w >= 62) ?? 1440) * MINUTE;
  const hours: number[] = [];
  for (let ms = Math.ceil(fromMs / every) * every; ms < toMs; ms += every)
    if (x(ms) > LEFT + 16 && x(ms) < LEFT + w - 16) hours.push(ms);

  const at = aim === null ? null : fromMs + ((aim - LEFT) / w) * length;
  const aimed = at === null ? undefined : shown.find((m) => at >= m[0] && at < m[0] + MINUTE);
  return (
    <div
      className="plot timeline"
      ref={ref}
      onPointerMove={(e) => {
        const from = e.clientX - e.currentTarget.getBoundingClientRect().left;
        setAim(from >= LEFT && from <= LEFT + w ? from : null);
      }}
      onPointerLeave={() => setAim(null)}
      onClick={(e) => {
        const from = e.clientX - e.currentTarget.getBoundingClientRect().left;
        if (from >= LEFT && from <= LEFT + w) props.onSeek(fromMs + ((from - LEFT) / w) * length);
      }}
    >
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={props.label}>
          {prices.map((p) => (
            <g key={p}>
              <line x1={LEFT} x2={LEFT + w} y1={y(p)} y2={y(p)} className="grid" />
              <text x={width - 6} y={y(p) + 4} textAnchor="end">
                {formatNumber(p, settings, digits)}
              </text>
            </g>
          ))}
          {hours.map((ms) => (
            <text key={ms} x={x(ms)} y={height - 5} textAnchor="middle">
              {formatTime(ms, settings, "minute")}
            </text>
          ))}
          <path
            d={bars}
            className="timeline-volume"
            strokeWidth={Math.max(1, (w * MINUTE) / length)}
          />
          <path d={line(past)} className="timeline-past" />
          <path d={line(past.length ? [past.at(-1)!, ...next] : next)} className="timeline-next" />
          {props.marks
            .filter((m) => m.ms >= fromMs && m.ms <= (props.all ? toMs : nowMs))
            .map((m) => {
              const [cx, cy, way] = [x(m.ms), y(m.price), m.isBuy ? 1 : -1];
              return (
                <path
                  key={`${m.ms}${m.price}${m.isBuy}`}
                  d={`M${cx} ${cy + 3 * way}l-4 ${7 * way}h8z`}
                  fill={m.isBuy ? "var(--buy)" : "var(--sell)"}
                />
              );
            })}
          <line x1={x(nowMs)} x2={x(nowMs)} y1={TOP} y2={TOP + h} className="timeline-now" />
          {aim !== null && at !== null && (
            <g className="timeline-aim">
              <line x1={aim} x2={aim} y1={TOP} y2={TOP + h} />
              <text
                x={aim > LEFT + w / 2 ? aim - 6 : aim + 6}
                y={TOP + 10}
                textAnchor={aim > LEFT + w / 2 ? "end" : "start"}
              >
                {formatTime(at, settings)}
                {aimed && `   ${formatNumber(aimed[4], settings, digits)}`}
              </text>
            </g>
          )}
        </svg>
      )}
    </div>
  );
}
