import { useState } from "react";
import { formatNumber } from "../format";
import { niceStep } from "../market/scale";
import { create } from "zustand";
import { useApp } from "../state";
import {
  tr,
  type BlockData,
  type Leaf,
  type MatrixBlock,
  type PlotBlock,
  type ScatterBlock,
  type ScatterPoint,
  type SurfaceBlock,
  type TreeBlock,
} from "./model";
import { useSize } from "./size";
import { squarify } from "./treemap";

export const SERIES = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)"];
const [LEFT, RIGHT, TOP, BOTTOM] = [4, 58, 8, 20];

/** Repère commun : les courbes qui partagent les mêmes abscisses se lisent ensemble. */
const useAim = create<{ axis: string; at: number | null }>(() => ({ axis: "", at: null }));

/** Séries sur un seul axe, avec croix et valeurs au survol. Sans données : la grille seule. */
export function Plot({
  block,
  data,
}: {
  block: PlotBlock;
  data: Omit<Extract<BlockData, { type: "plot" }>, "type"> | null;
}) {
  const { ref, width, height } = useSize<HTMLDivElement>();
  const settings = useApp((s) => s.settings);
  const names = block.series.map((s) => tr(s, settings.language));
  const x = (data?.x ?? block.x ?? []).map((s) => tr(s, settings.language));
  const axis = `${x.length}|${x[0]}|${x.at(-1)}`;
  const at = useAim((s) => (data && s.axis === axis ? s.at : null));
  const setAt = (next: number | null) => useAim.setState({ axis, at: next });
  const { style, digits } = block;
  const values = data?.values ?? [];
  const known = values.flat().filter((v): v is number => v !== null);
  const totals =
    style === "stack" ? x.map((_, i) => values.reduce((n, s) => n + (s[i] ?? 0), 0)) : [];
  let low = Math.min(...known, ...(style === "line" || style === "area" ? [] : [0]));
  let high = Math.max(...known, ...totals, ...(style === "line" || style === "area" ? [] : [0]));
  if (!known.length) [low, high] = [0, 1];
  if (high === low) high += 1;
  const [w, h] = [Math.max(1, width - LEFT - RIGHT), Math.max(1, height - TOP - BOTTOM)];
  const y = (v: number) => TOP + h - ((v - low) / (high - low)) * h;
  const slot = w / Math.max(1, x.length);
  const point = style === "line" || style === "area";
  const px = (i: number) =>
    point ? LEFT + (x.length > 1 ? (i / (x.length - 1)) * w : w / 2) : LEFT + (i + 0.5) * slot;
  const step = niceStep((high - low) / Math.max(1, h / 34));
  const ticks: number[] = [];
  for (let k = Math.ceil(low / step); k * step <= high; k++) ticks.push(k * step || 0);
  let decimals = 0;
  while (decimals < 6 && Math.abs(step * 10 ** decimals - Math.round(step * 10 ** decimals)) > 1e-6)
    decimals += 1;
  // Une échéance est courte, une date est longue : chacune prend la place qu'il lui faut.
  const label = Math.max(24, 12 + 7.2 * Math.max(0, ...x.map((name) => name.length)));
  const every = Math.max(1, Math.ceil(x.length / Math.max(1, w / label)));
  // Une date est longue : la première est décalée pour tenir dans le cadre.
  const shift = block.x ? 0 : every >> 1;
  const number = (v: number) =>
    `${formatNumber(v, settings, digits)}${block.unit && ` ${block.unit}`}`;
  const line = (s: (number | null)[]) => {
    let path = "";
    let down = false;
    s.forEach((v, i) => {
      if (v !== null) path += `${down ? "L" : "M"}${px(i).toFixed(1)} ${y(v).toFixed(1)}`;
      down = v !== null || (down && !!block.bridge);
    });
    return path;
  };
  const { opposite } = block;
  const lanes = style === "stack" || opposite ? 1 : Math.max(1, values.length);
  const color = (s: number, v: number) =>
    opposite || values.length === 1
      ? opposite
        ? s === 0
          ? "var(--buy)"
          : "var(--sell)"
        : low < 0
          ? v >= 0
            ? "var(--buy)"
            : "var(--sell)"
          : SERIES[0]
      : SERIES[s];

  return (
    <>
      {names.length > 1 && (
        <p className="legend">
          {names.map((n, s) => (
            <span key={n}>
              <i style={{ background: opposite ? color(s, 0) : SERIES[s] }} />
              {n}
            </span>
          ))}
        </p>
      )}
      <div
        className="plot"
        ref={ref}
        onPointerMove={(e) => {
          const from = e.clientX - e.currentTarget.getBoundingClientRect().left - LEFT;
          const i = point ? Math.round((from / w) * (x.length - 1)) : Math.floor(from / slot);
          setAt(data && i >= 0 && i < x.length ? i : null);
        }}
        onPointerLeave={() => setAt(null)}
      >
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={tr(block.title, settings.language)}
          >
            {ticks.map((v) => (
              <g key={v}>
                <line x1={LEFT} x2={LEFT + w} y1={y(v)} y2={y(v)} className="grid" />
                {data && (
                  <text x={width - 6} y={y(v) + 4} textAnchor="end">
                    {formatNumber(v, settings, decimals)}
                  </text>
                )}
              </g>
            ))}
            {x.map(
              (name, i) =>
                i % every === shift && (
                  <text
                    key={i}
                    x={Math.max(LEFT + name.length * 3.1, px(i))}
                    y={height - 5}
                    textAnchor="middle"
                  >
                    {name}
                  </text>
                ),
            )}
            {style === "area" && values[0] && (
              <path
                d={`${line(values[0])}L${px(x.length - 1)} ${TOP + h}L${px(0)} ${TOP + h}Z`}
                fill={SERIES[0]}
                opacity="0.14"
              />
            )}
            {point &&
              values.map((s, i) => (
                <path key={i} d={line(s)} fill="none" stroke={SERIES[i]} strokeWidth="1.6" />
              ))}
            {!point &&
              values.map((s, k) =>
                s.map((v, i) => {
                  if (v === null) return null;
                  const below =
                    style === "stack"
                      ? values.slice(0, k).reduce((n, other) => n + (other[i] ?? 0), 0)
                      : 0;
                  const wide = Math.min(28, slot * 0.72) / lanes;
                  const left = px(i) - (wide * lanes) / 2 + (lanes > 1 ? k * wide : 0);
                  const [a, b] = [y(below + v), y(below)];
                  return (
                    <rect
                      key={`${k}-${i}`}
                      x={left}
                      y={Math.min(a, b)}
                      width={Math.max(1, wide - 1)}
                      height={Math.max(1, Math.abs(a - b) - (style === "stack" ? 1 : 0))}
                      fill={color(k, v)}
                    />
                  );
                }),
              )}
            {data?.gaps?.map(([a, b]) => (
              <rect
                key={a}
                className="band"
                x={px(a) - slot / 2}
                width={(b - a + 1) * slot}
                y={TOP}
                height={h}
              />
            ))}
            {low < 0 && high > 0 && (
              <line x1={LEFT} x2={LEFT + w} y1={y(0)} y2={y(0)} className="zero" />
            )}
            {data?.marks?.map(([i, name], k) => (
              <g key={name} className="aim">
                <line x1={px(i)} x2={px(i)} y1={TOP} y2={TOP + h} />
                <text
                  x={px(i) + (px(i) > width * 0.75 ? -4 : 4)}
                  y={TOP + 10 + k * 13}
                  textAnchor={px(i) > width * 0.75 ? "end" : "start"}
                >
                  {tr(name, settings.language)}
                </text>
              </g>
            ))}
            {at !== null && <line x1={px(at)} x2={px(at)} y1={TOP} y2={TOP + h} className="zero" />}
          </svg>
        )}
        {at !== null && (
          <div
            className="tip"
            style={px(at) > width / 2 ? { right: width - px(at) + 8 } : { left: px(at) + 8 }}
          >
            <b>{x[at]}</b>
            {names.map((n, s) => {
              const v = values[s]?.[at];
              return (
                <span key={n}>
                  <i style={{ background: color(s, v ?? 0) }} />
                  {n} <b>{v === null || v === undefined ? "–" : number(v)}</b>
                </span>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

/** Deux mesures, un repère par point ; le plus proche du curseur donne ses valeurs. */
/** Choix d'un élément nommé : une case de la carte, un point du nuage. */
export interface KeyPick {
  on: (key: string) => void;
  is: (key: string) => boolean;
}

export function Scatter({
  block,
  data,
  pick,
}: {
  block: ScatterBlock;
  data: Extract<BlockData, { type: "scatter" }> | null;
  pick?: KeyPick | undefined;
}) {
  const { ref, width, height } = useSize<HTMLDivElement>();
  const settings = useApp((s) => s.settings);
  const { language } = settings;
  const [at, setAt] = useState<number | null>(null);
  const points = data?.points ?? null;
  const list: readonly ScatterPoint[] = points ?? [];
  const { line, cross } = data ?? {};
  const bounds = (values: number[]): [number, number] => {
    if (!values.length) return [0, 1];
    const [low, high] = [Math.min(...values), Math.max(...values)];
    const margin = (high - low || 1) * 0.08;
    return [low - margin, high + margin];
  };
  const all = [...list.map((p) => [p.x, p.y] as const), ...list.flatMap((p) => p.trail ?? [])];
  if (cross && all.length) all.push(cross);
  const [x0, x1] = bounds(all.map((p) => p[0]));
  const [y0, y1] = bounds(all.map((p) => p[1]));
  const [w, h] = [Math.max(1, width - LEFT - RIGHT), Math.max(1, height - 24 - 36)];
  const px = (v: number) => LEFT + ((v - x0) / (x1 - x0)) * w;
  const py = (v: number) => 24 + h - ((v - y0) / (y1 - y0)) * h;
  const ticks = (low: number, high: number, room: number) => {
    const step = niceStep((high - low) / Math.max(1, room));
    const out: number[] = [];
    for (let k = Math.ceil(low / step); k * step <= high; k++) out.push(k * step || 0);
    return out;
  };
  const write = (v: number) => formatNumber(v, settings, Math.abs(x1 - x0) < 8 ? 1 : 0);
  const near = at === null ? null : list[at];
  /** Chaque nom prend la première place libre autour de son point ; sans place, le survol le donne. */
  // Un nom ne recouvre ni un autre nom, ni un point.
  const placed = list.map((p) => ({ x: px(p.x) - 4, y: py(p.y) + 5, w: 8 }));
  const labels = list.map((p) => {
    const text = tr(p.short ?? p.label, language);
    if (!block.names || !text) return null;
    const size = text.length * 6;
    const [cx, cy] = [px(p.x), py(p.y)];
    for (const [x, y] of [
      [cx + 8, cy + 4],
      [cx - 8 - size, cy + 4],
      [cx - size / 2, cy - 9],
      [cx - size / 2, cy + 18],
    ] as const) {
      const free = placed.every((o) => x + size < o.x || o.x + o.w < x || Math.abs(o.y - y) > 13);
      if (x < 0 || x + size > LEFT + w || !free) continue;
      placed.push({ x, y, w: size });
      return { text, x, y };
    }
    return null;
  });
  return (
    <>
      {data?.tones && (
        <p className="legend">
          {data.tones.map(
            (name, i) =>
              name && (
                <span key={name}>
                  <i style={{ background: SERIES[i] }} />
                  {tr(name, language)}
                </span>
              ),
          )}
        </p>
      )}
      <div
        className="plot"
        ref={ref}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const [mx, my] = [e.clientX - box.left, e.clientY - box.top];
          const far = list.map((p) => Math.hypot(px(p.x) - mx, py(p.y) - my));
          setAt(far.length ? far.indexOf(Math.min(...far)) : null);
        }}
        onPointerLeave={() => setAt(null)}
        onClick={() => near && pick?.on(near.label)}
        style={pick && { cursor: "pointer" }}
      >
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={tr(block.title, language)}>
            {ticks(y0, y1, h / 34).map((v) => (
              <g key={v}>
                <line x1={LEFT} x2={LEFT + w} y1={py(v)} y2={py(v)} className="grid" />
                {points && (
                  <text x={width - 6} y={py(v) + 4} textAnchor="end">
                    {write(v)}
                  </text>
                )}
              </g>
            ))}
            {ticks(x0, x1, w / 84).map((v) => (
              <g key={v}>
                <line x1={px(v)} x2={px(v)} y1={24} y2={24 + h} className="grid" />
                {points && (
                  <text x={px(v)} y={height - 21} textAnchor="middle">
                    {write(v)}
                  </text>
                )}
              </g>
            ))}
            <text x={width - 6} y={14} textAnchor="end">
              {tr(block.y, language)}
            </text>
            <text x={LEFT + w} y={height - 5} textAnchor="end">
              {tr(block.x, language)}
            </text>
            {near && (
              <>
                <line x1={px(near.x)} x2={px(near.x)} y1={24} y2={24 + h} className="zero" />
                <line x1={LEFT} x2={LEFT + w} y1={py(near.y)} y2={py(near.y)} className="zero" />
              </>
            )}
            {cross && (
              <>
                <line x1={px(cross[0])} x2={px(cross[0])} y1={24} y2={24 + h} className="zero" />
                <line
                  x1={LEFT}
                  x2={LEFT + w}
                  y1={py(cross[1])}
                  y2={py(cross[1])}
                  className="zero"
                />
              </>
            )}
            {line && (
              <path
                d={cut(line, [x0, x1], [y0, y1])
                  .map(([x, y], i) => `${i ? "L" : "M"}${px(x)},${py(y)}`)
                  .join("")}
                className="fit"
              />
            )}
            {list.map(
              (p, i) =>
                p.trail && (
                  <path
                    key={`${p.label} trace`}
                    d={[...p.trail, [p.x, p.y] as const]
                      .map(([x, y], k) => `${k ? "L" : "M"}${px(x)},${py(y)}`)
                      .join("")}
                    className="trail"
                    data-on={i === at || (pick?.is(p.label) ?? false)}
                  />
                ),
            )}
            {list.map((p, i) => (
              <g key={i}>
                <circle
                  cx={px(p.x)}
                  cy={py(p.y)}
                  r={i === at || pick?.is(p.label) ? 6 : 4}
                  fill={SERIES[p.tone ?? 0]}
                  stroke="var(--panel)"
                  strokeWidth="1"
                />
                {labels[i] && (
                  <text x={labels[i].x} y={labels[i].y}>
                    {labels[i].text}
                  </text>
                )}
              </g>
            ))}
          </svg>
        )}
        {near && (
          <div
            className="tip"
            style={
              px(near.x) > width / 2
                ? { right: width - px(near.x) + 10 }
                : { left: px(near.x) + 10 }
            }
          >
            <b>{tr(near.label, language)}</b>
            <span>
              {tr(block.x, language)} <b>{formatNumber(near.x, settings, 2)}</b>
            </span>
            <span>
              {tr(block.y, language)} <b>{formatNumber(near.y, settings, 2)}</b>
            </span>
          </div>
        )}
      </div>
    </>
  );
}

export function Spark({ values }: { values: number[] }) {
  // Une seule valeur ne fait pas une courbe.
  if (values.length < 2) return "–";
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const points = values.map(
    (v, i) =>
      `${((i / (values.length - 1)) * 68).toFixed(1)},${(15 - ((v - low) / (high - low || 1)) * 13).toFixed(1)}`,
  );
  return (
    <svg className="spark" width="68" height="16" aria-hidden="true">
      <polyline points={points.join(" ")} />
    </svg>
  );
}

/** Intensité de fond d'une valeur, de 0 à 62 %. */
const tint = (ink: string, part: number) =>
  `color-mix(in srgb, var(--${ink}) ${Math.round(Math.min(1, Math.abs(part)) * 62)}%, transparent)`;

/** Cases à choisir : rang de la ligne et de la colonne. */
export interface CellPick {
  on: (row: number, column: number) => void;
  is: (row: number, column: number) => boolean;
}

export function Matrix(props: {
  block: MatrixBlock;
  data: (number | null)[][] | null;
  cell?: CellPick | undefined;
}) {
  const { block, data, cell } = props;
  const settings = useApp((s) => s.settings);
  const { language } = settings;
  const known = (data ?? []).flat().filter((v): v is number => v !== null);
  const [low, high] = [Math.min(...known), Math.max(...known)];
  const most = block.limit ?? Math.max(...known.map(Math.abs));
  const fill = (v: number) =>
    block.scale === "signed"
      ? tint(v >= 0 ? "buy" : "sell", v / most)
      : tint("s1", 0.08 + (0.92 * (v - low)) / (high - low || 1));
  return (
    <div className="scroll">
      <table className="matrix">
        <thead>
          <tr>
            <th />
            {block.columns.map((c) => (
              <th key={c} className="num">
                {tr(c, language)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((r, i) => (
            <tr key={r}>
              <th scope="row">{tr(r, language)}</th>
              {block.columns.map((c, k) => {
                const v = data?.[i]?.[k];
                return (
                  <td
                    key={c}
                    className="num"
                    style={typeof v === "number" ? { background: fill(v) } : undefined}
                    {...(cell &&
                      typeof v === "number" && {
                        "data-choice": true,
                        "aria-selected": cell.is(i, k),
                        onClick: () => cell.on(i, k),
                      })}
                  >
                    {typeof v === "number"
                      ? formatNumber(Number(v.toFixed(block.digits)) || 0, settings, block.digits)
                      : "–"}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Morceau d'une droite qui tient dans le cadre. */
function cut(
  [start, slope]: readonly [number, number],
  [x0, x1]: readonly [number, number],
  [y0, y1]: readonly [number, number],
): [number, number][] {
  let [a, b] = [x0, x1];
  if (slope !== 0) {
    const ends = [(y0 - start) / slope, (y1 - start) / slope].sort((p, q) => p - q);
    [a, b] = [Math.max(a, ends[0]!), Math.min(b, ends[1]!)];
  } else if (start < y0 || start > y1) return [];
  return a < b ? [a, b].map((x): [number, number] => [x, start + slope * x]) : [];
}

export function Tree({
  block,
  items,
  pick,
}: {
  block: TreeBlock;
  items: Leaf[] | null;
  pick?: KeyPick | undefined;
}) {
  const { ref, width, height } = useSize<HTMLDivElement>();
  const settings = useApp((s) => s.settings);
  // Sans données, les groupes gardent leur place, de taille égale.
  const groups = block.groups.map((name, g) => {
    const inside = (items ?? []).filter((i) => i.group === g);
    return {
      name: tr(name, settings.language),
      items: inside,
      size: items ? inside.reduce((n, i) => n + i.size, 0) : 1,
    };
  });
  const boxes = squarify(groups, { x: 0, y: 0, w: width, h: height });
  return (
    <div className="tree" ref={ref}>
      {boxes.map(({ item: g, x, y, w, h }) => (
        <div key={g.name} style={{ left: x, top: y, width: w, height: h }} className="branch">
          <b>{g.name}</b>
          {squarify(g.items, { x: 0, y: 18, w: w - 1, h: h - 19 }).map(({ item, ...b }) => (
            <span
              key={item.key ?? item.label}
              className="leaf"
              title={
                item.hint ??
                `${tr(item.label, settings.language)} ${formatNumber(item.value, settings, 2)} %`
              }
              {...(pick &&
                item.key && {
                  role: "button",
                  "aria-pressed": pick.is(item.key),
                  onClick: () => pick.on(item.key!),
                })}
              style={{
                left: b.x,
                top: b.y,
                width: b.w - 1,
                height: b.h - 1,
                background: tint(
                  item.value >= 0 ? "buy" : "sell",
                  0.12 + (Math.abs(item.value) / (block.full ?? 5)) * 0.7,
                ),
              }}
            >
              {b.w > 40 && b.h > 30 ? (
                <>
                  <b>{tr(item.label, settings.language)}</b>
                  <br />
                  {item.value > 0 && "+"}
                  {formatNumber(item.value, settings, 1)} %
                </>
              ) : (
                b.w > 26 && b.h > 14 && tr(item.label, settings.language)
              )}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Une graduation sur combien, pour que deux textes voisins ne se touchent pas. */
function every([x, y]: [number, number], [nextX, nextY]: [number, number], width: number): number {
  const [across, down] = [Math.abs(nextX - x), Math.abs(nextY - y)];
  return [2, 3, 4, 6].find((n) => n * across >= width || n * down >= 13) ?? 8;
}

/** Nappe en perspective cavalière ; plus haut : plus dense. */
export function Surface({
  block,
  values,
}: {
  block: SurfaceBlock;
  values: (number | null)[][] | null;
}) {
  const { ref, width, height } = useSize<HTMLDivElement>();
  const settings = useApp((s) => s.settings);
  const { language } = settings;
  const [turn, setTurn] = useState(0.55);
  const [rows, columns] = [block.rows.length, block.columns.length];
  const known = (values ?? []).flat().filter((v): v is number => v !== null);
  const [low, high] = known.length ? [Math.min(...known), Math.max(...known)] : [0, 1];
  // La teinte s'arrête au 95e centile : une seule pointe n'éteint pas le reste.
  const bright = [...known].sort((a, b) => a - b)[Math.floor(known.length * 0.95)] ?? high;
  // À droite, il reste la place d'une date.
  const room = Math.max(60, (width * 0.53 - 62) * Math.SQRT2);
  const size = Math.min(width * 0.62, room, height * 1.35);
  const place = (r: number, c: number, z: number): [number, number] => {
    const [a, b] = [c / (columns - 1) - 0.5, r / (rows - 1) - 0.5];
    const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
    const across = a * cos - b * sin;
    const deep = a * sin + b * cos;
    const up = ((z - low) / (high - low || 1)) * height * 0.36;
    return [width * 0.47 + across * size, height * 0.62 + deep * size * 0.42 - up];
  };
  const z = (r: number, c: number) => values?.[r]?.[c] ?? low;
  const tiles: { key: string; depth: number; points: string; level: number }[] = [];
  for (let r = 0; r < rows - 1; r++)
    for (let c = 0; c < columns - 1; c++) {
      const corners = [
        [r, c],
        [r, c + 1],
        [r + 1, c + 1],
        [r + 1, c],
      ] as const;
      // Un coin sans cotation : la facette reste vide plutôt que devinée.
      if (values && corners.some(([i, k]) => (values[i]?.[k] ?? null) === null)) continue;
      const mean = corners.reduce((n, [i, k]) => n + z(i, k), 0) / 4;
      tiles.push({
        key: `${r}-${c}`,
        depth: (c / columns - 0.5) * Math.sin(turn) + (r / rows - 0.5) * Math.cos(turn),
        points: corners
          .map(([i, k]) =>
            place(i, k, z(i, k))
              .map((v) => v.toFixed(1))
              .join(","),
          )
          .join(" "),
        level: Math.min(1, (mean - low) / (bright - low || 1)),
      });
    }
  tiles.sort((a, b) => a.depth - b.depth);
  return (
    <div
      className="plot"
      ref={ref}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) =>
        e.buttons === 1 && setTurn((v) => Math.max(0.05, Math.min(1.5, v + e.movementX / 200)))
      }
    >
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={tr(block.title, language)}>
          {tiles.map((q) => (
            <polygon
              key={q.key}
              points={q.points}
              className="tile"
              fill={
                values
                  ? `color-mix(in srgb, var(--s1) ${Math.round(16 + q.level * 80)}%, var(--panel))`
                  : "none"
              }
            />
          ))}
          {block.columns.map((c, k) => {
            if (k % every(place(rows - 1, 0, low), place(rows - 1, 1, low), 36)) return null;
            const [x, y] = place(rows - 1, k, low);
            return (
              <text key={c} x={x} y={y + 16} textAnchor="middle">
                {tr(c, language)}
              </text>
            );
          })}
          {block.rows.map((name, i) => {
            if (i % every(place(0, columns - 1, low), place(1, columns - 1, low), 54)) return null;
            const [x, y] = place(i, columns - 1, low);
            return (
              <text key={name} x={x + 12} y={y + 4}>
                {tr(name, language)}
              </text>
            );
          })}
        </svg>
      )}
    </div>
  );
}
