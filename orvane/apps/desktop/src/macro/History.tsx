import { useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { formatNumber, formatTime, zoneOffset } from "../format";
import type { Settings } from "../settings";
import { niceStep } from "../market/scale";
import { SERIES } from "../screens/charts";
import { tr, type Text } from "../screens/model";
import { useSize } from "../screens/size";
import { useApp } from "../state";
import { at, DAY_MS, noon, rank } from "./math";
import type { Series } from "./source";

export interface Curve {
  name: Text;
  series: Series | undefined;
  /** Une valeur tient jusqu'à la suivante : un taux directeur, une fourchette. */
  step?: boolean;
  /** Rang de sa couleur, si la courbe est nommée ailleurs dans l'écran. */
  color?: number;
}
const [LEFT, RIGHT, TOP, BOTTOM] = [4, 66, 8, 20];
/** Jour visé, commun à tous les graphiques datés. */
const useAim = create<{ day: number | null }>(() => ({ day: null }));

/** Pas de l'axe du temps, en mois ou en jours. */
const STEPS = [
  { days: 1 },
  { days: 7 },
  { days: 14 },
  { months: 1 },
  { months: 3 },
  { months: 6 },
  { months: 12 },
  { months: 24 },
  { months: 60 },
  { months: 120 },
  { months: 240 },
];
const DAYS_A_MONTH = 30.44;
function dates(from: number, to: number, most: number): { day: number; label: string }[] {
  const step =
    STEPS.find((s) => (to - from) / (s.days ?? s.months * DAYS_A_MONTH) <= most) ?? STEPS.at(-1)!;
  const out: { day: number; label: string }[] = [];
  const pad = (n: number) => String(n).padStart(2, "0");
  if (step.days) {
    // Le 5 janvier 1970 était un lundi.
    const first = Math.ceil((from - 4) / step.days) * step.days + 4;
    for (let day = first; day <= to; day += step.days) {
      const d = new Date(noon(day));
      out.push({ day, label: `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}` });
    }
    return out;
  }
  const months = step.months!;
  const start = new Date(noon(from));
  let m = start.getUTCFullYear() * 12 + start.getUTCMonth();
  m = Math.ceil(m / months) * months;
  for (; ; m += months) {
    const [year, month] = [Math.floor(m / 12), m % 12];
    const day = Date.UTC(year, month, 1) / 86_400_000;
    if (day > to) return out;
    if (day >= from)
      out.push({ day, label: months >= 12 ? `${year}` : `${pad(month + 1)}/${pad(year % 100)}` });
  }
}

/** Heures entre deux repères d'un axe horaire. */
const HOURS = [1, 2, 3, 6, 12, 24, 48, 168, 336, 720];
function clock(from: number, to: number, most: number, settings: Settings) {
  const step = (HOURS.find((h) => ((to - from) * 24) / h <= most) ?? HOURS.at(-1)!) / 24;
  // Les repères tombent sur des heures rondes de l'utilisateur, pas de Greenwich.
  const shift = zoneOffset(to * DAY_MS, settings) / DAY_MS;
  const out: { day: number; label: string }[] = [];
  for (let k = Math.ceil((from + shift) / step - 1e-6); k * step - shift <= to; k++) {
    const day = k * step - shift;
    const isMidnight = Math.abs(k * step - Math.round(k * step)) < 1e-6;
    // Une seconde de trop peu, en virgule flottante, écrirait 9:59 pour 10:00.
    const ms = Math.round((day * DAY_MS) / 1000) * 1000;
    out.push({ day, label: formatTime(ms, settings, isMidnight ? "day" : "minute") });
  }
  return out;
}

/** Repères d'une échelle logarithmique, bornes en puissances de dix : 1, 2, 5, 10… */
function decades(low: number, high: number, height: number): number[] {
  const out: number[] = [];
  const wide = (steps: readonly number[]) => (high - low) * steps.length * 22 > height;
  const steps = [
    [1, 1.5, 2, 3, 4, 5, 6, 8],
    [1, 2, 3, 5],
    [1, 2, 5],
    [1, 3],
  ].find((s) => !wide(s)) ?? [1];
  for (let k = Math.floor(low); k <= high; k++)
    for (const s of steps) {
      const at = k + Math.log10(s);
      if (at >= low && at <= high) out.push(s * 10 ** k);
    }
  return out;
}

/** Contour entre deux séries : l'une à l'aller, l'autre au retour. */
function around(
  low: Series,
  high: Series,
  from: number,
  to: number,
  px: (day: number) => number,
  py: (v: number) => number,
): string {
  const first = Math.max(0, rank(low.days, from));
  const end = Math.min(low.days.length - 1, rank(low.days, to) + 1);
  const point = (s: Series, i: number) =>
    `${px(s.days[i]!).toFixed(1)} ${py(s.values[i]!).toFixed(1)}`;
  const [there, back]: string[][] = [[], []];
  for (let i = first; i <= end; i++) {
    there!.push(point(high, i));
    back!.unshift(point(low, i));
  }
  return there!.length ? `M${[...there!, ...back!].join("L")}Z` : "";
}

/** Tracé : par colonne de pixels, l'entrée, les extrêmes et la sortie suffisent à l'œil. */
function trace(
  s: Series,
  from: number,
  to: number,
  px: (day: number) => number,
  py: (v: number) => number,
  step: boolean,
): string {
  const first = Math.max(0, rank(s.days, from));
  const end = Math.min(s.days.length - 1, rank(s.days, to) + 1);
  let path = "";
  let before: number | null = null;
  const go = (x: number, y: number) => {
    if (before === null) path = `M${x.toFixed(1)} ${y.toFixed(1)}`;
    else if (step) path += `H${x.toFixed(1)}V${y.toFixed(1)}`;
    else path += `L${x.toFixed(1)} ${y.toFixed(1)}`;
    before = y;
  };
  let i = first;
  while (i <= end) {
    const column = Math.floor(px(s.days[i]!));
    let [low, high, k] = [i, i, i];
    while (k + 1 <= end && Math.floor(px(s.days[k + 1]!)) === column) {
      k += 1;
      if (s.values[k]! < s.values[low]!) low = k;
      if (s.values[k]! > s.values[high]!) high = k;
    }
    for (const j of [...new Set([i, Math.min(low, high), Math.max(low, high), k])])
      go(px(s.days[j]!), py(s.values[j]!));
    i = k + 1;
  }
  // Un palier vaut jusqu'au bord : sa dernière valeur est toujours en vigueur.
  const tail = s.days[end];
  if (step && tail !== undefined && tail < to) path += `H${px(to).toFixed(1)}`;
  return path;
}

/**
 * Courbes datées sur un seul axe. Molette : agrandir autour du curseur ; glisser : se déplacer ;
 * double-clic : revenir à la période choisie.
 */
export function History(props: {
  title: Text;
  curves: readonly Curve[];
  from: number;
  to: number;
  digits?: number;
  unit?: string;
  /** Périodes grisées, en jours. */
  bands?: readonly (readonly [number, number])[];
  /** Toutes les courbes partent de 100. */
  rebased?: boolean;
  zero?: boolean;
  fill?: boolean;
  /** Les dates sont précises à l'heure, et se lisent dans le fuseau de l'utilisateur. */
  hours?: boolean;
  /** Pas du curseur sur un axe horaire, en parts de jour ; une heure par défaut. */
  grain?: number;
  /** Moments à repérer sur la première courbe. */
  dots?: readonly { day: number; value: number }[];
  /** Une même hauteur vaut un même pourcentage : pour un cours sur plusieurs années. */
  log?: boolean;
  /** Un instant à repérer, tel que maintenant quand la suite est déjà connue. */
  mark?: { day: number; name: Text };
  /** Fourchette habituelle, derrière les courbes ; ses deux séries ont les mêmes jours. */
  envelope?: { name: Text; low: Series; high: Series } | null;
}) {
  const { curves, digits = 2, unit = "", bands = [], rebased = false, envelope, mark } = props;
  const { ref, width, height } = useSize<HTMLDivElement>();
  const settings = useApp((s) => s.settings);
  const { language } = settings;
  const ink = (i: number) => SERIES[curves[i]?.color ?? i];
  const aimed = useAim((s) => s.day);
  const [moved, setMoved] = useState<{ base: string; from: number; to: number } | null>(null);
  const drag = useRef<{ x: number; from: number; to: number } | null>(null);
  const base = `${props.from}|${props.to}`;
  const view = moved?.base === base ? moved : { from: props.from, to: props.to };
  const { from, to } = view;

  const shown = useMemo(
    () =>
      curves.map((c) => {
        const { series } = c;
        if (!series?.days.length || !rebased) return series;
        const first = at(series, from) ?? series.values[0]!;
        return { ...series, values: series.values.map((v) => (v / first) * 100) };
      }),
    [curves, rebased, from],
  );
  const [w, h] = [Math.max(1, width - LEFT - RIGHT), Math.max(1, height - TOP - BOTTOM)];
  const { hours = false, log = false, grain = 24, dots = [] } = props;
  const up = (v: number) => (log ? Math.log10(Math.max(v, 1e-12)) : v);
  const px = (day: number) => LEFT + ((day - from) / Math.max(hours ? 0.01 : 1, to - from)) * w;
  const round = (day: number) => (hours ? Math.round(day * grain) / grain : Math.round(day));
  const range = useMemo(() => {
    let [low, high] = [Infinity, -Infinity];
    for (const s of [...shown, envelope?.low, envelope?.high]) {
      if (!s?.days.length) continue;
      const first = Math.max(0, rank(s.days, from));
      for (let i = first; i <= Math.max(first, rank(s.days, to)) && i < s.values.length; i++) {
        if (log && s.values[i]! <= 0) continue;
        low = Math.min(low, s.values[i]!);
        high = Math.max(high, s.values[i]!);
      }
    }
    if (log && low <= high) [low, high] = [Math.log10(low), Math.log10(high)];
    if (props.zero && !log) [low, high] = [Math.min(low, 0), Math.max(high, 0)];
    if (low > high) return null;
    const margin = (high - low || Math.abs(high) || 1) * 0.05;
    return { low: low - margin, high: high + margin };
  }, [shown, envelope, from, to, props.zero, log]);
  const { low, high } = range ?? { low: 0, high: 1 };
  const py = (v: number) => TOP + h - ((up(v) - low) / (high - low)) * h;
  const step = niceStep((high - low) / Math.max(1, h / 34));
  const ticks: number[] = [];
  if (log) ticks.push(...decades(low, high, h));
  else for (let k = Math.ceil(low / step); k * step <= high; k++) ticks.push(k * step || 0);
  let decimals = 0;
  while (decimals < 6 && Math.abs(step * 10 ** decimals - Math.round(step * 10 ** decimals)) > 1e-6)
    decimals += 1;
  const axis = useMemo(
    () =>
      hours ? clock(from, to, Math.max(1, w / 62), settings) : dates(from, to, Math.max(1, w / 62)),
    [from, to, w, hours, settings],
  );
  const paths = useMemo(
    () =>
      shown.map((s, i) =>
        s?.days.length ? trace(s, from, to, px, py, curves[i]!.step ?? false) : "",
      ),
    // `px` et `py` ne dépendent que de ces valeurs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, curves, from, to, w, h, low, high],
  );
  const wide = useMemo(
    () => (envelope ? around(envelope.low, envelope.high, from, to, px, py) : ""),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [envelope, from, to, w, h, low, high],
  );
  const write = (v: number) =>
    `${formatNumber(v, settings, rebased ? 1 : digits)}${unit && !rebased ? ` ${unit}` : ""}`;

  const day = aimed !== null && aimed >= from && aimed <= to ? aimed : null;
  const values = shown.map((s) => (day === null ? null : at(s, day)));
  const [least, most] = [envelope?.low, envelope?.high].map((s) =>
    day === null ? null : at(s, day),
  );
  /** Dernières valeurs à droite de l'axe, écartées pour rester lisibles. */
  const chips = shown
    .map((s, i) => {
      const v = s && s.days[0]! <= to ? at(s, to) : null;
      return v === null ? null : { i, v, y: py(v) };
    })
    .filter((c) => c !== null)
    .sort((a, b) => a.y - b.y);
  chips.forEach((c, k) => {
    const above = chips[k - 1];
    if (above && c.y - above.y < 15) c.y = above.y + 15;
  });
  // En bas du cadre, seules remontent celles qui se touchent.
  let floor = TOP + h - 6;
  for (const c of [...chips].reverse()) {
    c.y = Math.min(c.y, floor);
    floor = c.y - 15;
  }

  const move = (a: number, b: number) => {
    // Cinq jours au moins, douze heures pour un axe horaire ; un siècle au plus.
    const span = Math.min(36_525, Math.max(hours ? 0.5 : 5, b - a));
    const middle = (a + b) / 2;
    setMoved({ base, from: round(middle - span / 2), to: round(middle + span / 2) });
  };
  return (
    <>
      {(curves.length > 1 || envelope) && (
        <p className="legend">
          {curves.map((c, i) => (
            <span key={c.name}>
              <i style={{ background: ink(i) }} />
              {tr(c.name, language)}
            </span>
          ))}
          {envelope && (
            <span>
              <i className="band" />
              {tr(envelope.name, language)}
            </span>
          )}
        </p>
      )}
      <div
        className="plot dated"
        ref={ref}
        onWheel={(e) => {
          const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
          const aim = from + ((x - LEFT) / w) * (to - from);
          const k = Math.exp(e.deltaY * 0.0015);
          move(aim - (aim - from) * k, aim + (to - aim) * k);
        }}
        onDoubleClick={() => setMoved(null)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, from, to };
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onPointerMove={(e) => {
          const { current } = drag;
          if (current && Math.abs(e.clientX - current.x) > 2) {
            const by = ((e.clientX - current.x) / w) * (current.to - current.from);
            move(current.from - by, current.to - by);
            return;
          }
          const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
          useAim.setState({ day: round(from + ((x - LEFT) / w) * (to - from)) });
        }}
        onPointerLeave={() => useAim.setState({ day: null })}
      >
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={tr(props.title, language)}>
            <clipPath id={`cut-${width}-${height}`}>
              <rect x={LEFT} y={TOP - 2} width={w} height={h + 4} />
            </clipPath>
            {bands.map(
              ([a, b]) =>
                b > from &&
                a < to && (
                  <rect
                    key={a}
                    className="band"
                    x={Math.max(LEFT, px(a))}
                    width={Math.max(1, Math.min(LEFT + w, px(b)) - Math.max(LEFT, px(a)))}
                    y={TOP}
                    height={h}
                  />
                ),
            )}
            {ticks.map((v) => (
              <g key={v}>
                <line x1={LEFT} x2={LEFT + w} y1={py(v)} y2={py(v)} className="grid" />
                {range && chips.every((c) => Math.abs(c.y - py(v)) >= 13) && (
                  <text x={width - 6} y={py(v) + 4} textAnchor="end">
                    {formatNumber(v, settings, log ? Math.max(0, -Math.floor(up(v))) : decimals)}
                  </text>
                )}
              </g>
            ))}
            {axis.map((t) => (
              <g key={t.day}>
                <line x1={px(t.day)} x2={px(t.day)} y1={TOP} y2={TOP + h} className="grid" />
                {px(t.day) < LEFT + w - 14 && (
                  <text x={px(t.day) + 3} y={height - 5}>
                    {t.label}
                  </text>
                )}
              </g>
            ))}
            {!log && low < 0 && high > 0 && (
              <line x1={LEFT} x2={LEFT + w} y1={py(0)} y2={py(0)} className="zero" />
            )}
            <g clipPath={`url(#cut-${width}-${height})`}>
              {wide && <path className="band" d={wide} />}
              {props.fill && paths[0] && (
                <path
                  d={`${paths[0]}L${px(Math.min(to, shown[0]!.days.at(-1)!))} ${py(Math.max(low, Math.min(0, high)))}L${px(Math.max(from, shown[0]!.days[0]!))} ${py(Math.max(low, Math.min(0, high)))}Z`}
                  fill={ink(0)}
                  opacity="0.14"
                />
              )}
              {paths.map(
                (d, i) => d && <path key={i} d={d} fill="none" stroke={ink(i)} strokeWidth="1.6" />,
              )}
              {dots.map((p) => (
                <circle
                  key={p.day}
                  cx={px(p.day)}
                  cy={py(p.value)}
                  r="4"
                  fill="var(--accent)"
                  stroke="var(--panel)"
                  strokeWidth="1.5"
                />
              ))}
            </g>
            {mark && mark.day >= from && mark.day <= to && (
              <g className="aim">
                <line x1={px(mark.day)} x2={px(mark.day)} y1={TOP} y2={TOP + h} />
                <text
                  x={px(mark.day) + (px(mark.day) > LEFT + w / 2 ? -5 : 5)}
                  y={TOP + 9}
                  textAnchor={px(mark.day) > LEFT + w / 2 ? "end" : "start"}
                >
                  {tr(mark.name, language)}
                </text>
              </g>
            )}
            {day !== null && (
              <line x1={px(day)} x2={px(day)} y1={TOP} y2={TOP + h} className="zero" />
            )}
            {day !== null &&
              values.map(
                (v, i) =>
                  v !== null && (
                    <circle
                      key={i}
                      cx={px(day)}
                      cy={py(v)}
                      r="3.5"
                      fill={ink(i)}
                      stroke="var(--panel)"
                      strokeWidth="2"
                    />
                  ),
              )}
            {chips.map((c) => (
              <g key={c.i} className="chip">
                <rect x={LEFT + w + 2} y={c.y - 7} width={RIGHT - 4} height={14} />
                <rect
                  x={LEFT + w + 2}
                  y={c.y - 7}
                  width={3}
                  height={14}
                  style={{ fill: ink(c.i) }}
                />
                <text x={width - 6} y={c.y + 4} textAnchor="end">
                  {formatNumber(c.v, settings, rebased ? 1 : digits)}
                </text>
              </g>
            ))}
          </svg>
        )}
        {!shown.some((s) => s?.days.length) && (
          <p className="missing">
            {tr("Aucun chiffre publié pour ce choix|No published figure for this choice", language)}
          </p>
        )}
        {day !== null && values.some((v) => v !== null) && (
          <div
            className="tip"
            style={px(day) > width / 2 ? { right: width - px(day) + 10 } : { left: px(day) + 10 }}
          >
            <b>
              {hours
                ? `${formatTime(day * DAY_MS, settings, "date")} ${formatTime(day * DAY_MS, settings, "minute")}`
                : formatTime(noon(day), { ...settings, timeZone: "UTC" }, "date")}
            </b>
            {curves.map((c, i) => (
              <span key={c.name}>
                <i style={{ background: ink(i) }} />
                {tr(c.name, language)} <b>{values[i] === null ? "–" : write(values[i]!)}</b>
              </span>
            ))}
            {envelope && typeof least === "number" && typeof most === "number" && (
              <span>
                <i className="band" />
                {tr(envelope.name, language)}{" "}
                <b>
                  {write(least)} – {write(most)}
                </b>
              </span>
            )}
          </div>
        )}
      </div>
    </>
  );
}
