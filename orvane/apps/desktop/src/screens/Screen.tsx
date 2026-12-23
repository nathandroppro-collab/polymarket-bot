import { useEffect, useMemo, useState, type ReactNode } from "react";
import { backend } from "../backend";
import { formatNumber, formatTime } from "../format";
import { compact } from "../pairs/format";
import { useApp, useT } from "../state";
import { Matrix, Plot, Scatter, Spark, Surface, Tree, type CellPick, type KeyPick } from "./charts";
import {
  tr,
  type Block,
  type BlockData,
  type Cell,
  type Kind,
  type Screen,
  type TableBlock,
  type Text,
} from "./model";

type Sampler = (code: string, block: Block) => BlockData;

/** Aucune source : `null`. En mode test seulement : un contenu fabriqué, sous le bandeau. */
function useSampler(): Sampler | null {
  const [sampler, setSampler] = useState<Sampler | null>(null);
  useEffect(() => {
    if (backend.testData) void import("./sample").then((m) => setSampler(() => m.sample));
  }, []);
  return sampler;
}

const isNumber = (k: Kind) => !["text", "part", "spark"].includes(k.type);

function Value({ kind, cell }: { kind: Kind; cell: Cell | undefined }) {
  const settings = useApp((s) => s.settings);
  if (cell === null || cell === undefined) return <span className="dim">–</span>;
  if (kind.type === "price" && Array.isArray(cell)) {
    const [value = 0, digits = 2, way = 0, turn = 0] = cell;
    // Une clé neuve à chaque changement : l'éclat se rejoue.
    return (
      <span key={turn} className={way ? `tick ${way > 0 ? "rise" : "fall"}` : undefined}>
        {formatNumber(value, settings, digits)}
      </span>
    );
  }
  if (kind.type === "bounds") {
    const ends = Array.isArray(cell) ? cell : [Number(cell)];
    // Deux bornes égales ne font qu'un nombre.
    const shown = [...new Set(ends.map((v) => formatNumber(v, settings, kind.digits)))];
    return shown.join(" – ");
  }
  if (Array.isArray(cell)) return <Spark values={cell} />;
  if (typeof cell === "string") return tr(cell, settings.language);
  switch (kind.type) {
    case "change":
    case "percent": {
      // Une variation qui s'arrondit à zéro n'a ni signe ni couleur.
      const shown = Number(cell.toFixed(kind.digits)) || 0;
      const text = formatNumber(shown, settings, kind.digits);
      return (
        <span className={shown > 0 ? "up" : shown < 0 ? "down" : ""}>
          {shown > 0 && "+"}
          {text}
          {kind.type === "percent" && " %"}
        </span>
      );
    }
    case "rate":
      return `${formatNumber(cell, settings, kind.digits)} %`;
    case "amount":
      return compact(cell, settings);
    case "part":
      return (
        <span className="part">
          <i style={{ width: `${cell * 100}%` }} />
          <b>{formatNumber(cell * 100, settings)} %</b>
        </span>
      );
    case "date":
      return formatTime(cell, settings, "date");
    case "time":
      return formatTime(cell, settings);
    case "number":
      return formatNumber(cell, settings, kind.digits);
    default:
      return cell;
  }
}

/** Un texte long est coupé à l'écran, et entier au survol. */
function look(kind: Kind, cell: Cell | undefined) {
  if (isNumber(kind)) return { className: "num" };
  if (kind.type !== "text" || kind.cut === undefined || typeof cell !== "string") return {};
  return {
    ...{ className: kind.cut ? "cut" : "cut wide", title: cell },
    ...(kind.cut > 0 && { style: { maxWidth: `${kind.cut}em` } }),
  };
}

/** Lignes à choisir : un clic, ou Entrée sur le premier libellé. */
export interface RowPick {
  on: (row: Cell[]) => void;
  is: (row: Cell[]) => boolean;
  /** Couleur de la courbe qui représente cette ligne ailleurs dans l'écran. */
  color?: (row: Cell[]) => string | undefined;
}

function Table(props: { block: TableBlock; rows: Cell[][] | null; pick?: RowPick | undefined }) {
  const { block, rows, pick } = props;
  const language = useApp((s) => s.settings.language);
  const t = useT();
  const [order, setOrder] = useState<{ column: number; down: boolean } | null>(null);
  const [filter, setFilter] = useState("");
  const { columns } = block;
  const all: Cell[][] = rows ?? (block.rows ?? []).map((r) => [r]);
  const shown = useMemo(() => {
    const wanted = filter.trim().toLowerCase();
    const kept = wanted
      ? all.filter((r) =>
          r.some((c) => typeof c === "string" && tr(c, language).toLowerCase().includes(wanted)),
        )
      : all;
    if (!order) return kept;
    const isPrice = columns[order.column]?.kind.type === "price";
    const key = (r: Cell[]) => {
      const c = r[order.column];
      if (Array.isArray(c)) return isPrice ? c[0]! : c.at(-1)! / c[0]!;
      return c ?? null;
    };
    const sign = order.down ? -1 : 1;
    return [...kept].sort((a, b) => {
      const [x, y] = [key(a), key(b)];
      // Une valeur absente reste en bas dans les deux sens.
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return (
        sign *
        (typeof x === "number" && typeof y === "number" ? x - y : `${x}`.localeCompare(`${y}`))
      );
    });
    // `all` est recréé à chaque rendu sans données : ses sources suffisent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, block, order, filter, language]);
  return (
    <>
      {all.length > 12 && !block.bare && (
        <input
          className="filter"
          value={filter}
          placeholder={t.screen.filter}
          aria-label={t.screen.filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <div className="scroll">
        <table className="data">
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th
                  key={c.label}
                  className={isNumber(c.kind) ? "num" : ""}
                  aria-sort={
                    order?.column === i ? (order.down ? "descending" : "ascending") : undefined
                  }
                >
                  <button
                    onClick={() =>
                      setOrder(
                        order?.column === i && !order.down
                          ? null
                          : { column: i, down: order?.column !== i },
                      )
                    }
                  >
                    {tr(c.label, language)}
                    {order?.column === i && (order.down ? " ↓" : " ↑")}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr
                key={i}
                {...(pick && {
                  className: "choice",
                  "aria-selected": pick.is(r),
                  onClick: () => pick.on(r),
                })}
              >
                {columns.map((c, k) => (
                  <td key={c.label} {...look(c.kind, r[k])}>
                    {pick && k === 0 ? (
                      <button>
                        {pick.color && <i style={{ background: pick.color(r) ?? "transparent" }} />}
                        <Value kind={c.kind} cell={r[k]} />
                      </button>
                    ) : (
                      <Value kind={c.kind} cell={r[k]} />
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {all.length === 0 && <p className="dim hollow">{t.screen.empty}</p>}
      </div>
    </>
  );
}

function News({ items }: { items: Extract<BlockData, { type: "news" }>["items"] | null }) {
  const settings = useApp((s) => s.settings);
  const t = useT();
  if (!items) return <p className="dim hollow">{t.screen.empty}</p>;
  return (
    <ul className="news scroll">
      {items.map((n) => (
        <li key={`${n.ms}${n.title}`} data-weight={n.weight}>
          <time>{formatTime(n.ms, settings, "minute")}</time>
          <span>{n.title}</span>
          <span className="dim">
            {n.topic} · {n.source}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Content(props: {
  block: Block;
  data: BlockData | null;
  pick?: RowPick | undefined;
  cell?: CellPick | undefined;
  /** Choix dans une carte ou un nuage. */
  choose?: KeyPick | undefined;
}) {
  const { block, data } = props;
  const language = useApp((s) => s.settings.language);
  switch (block.type) {
    case "table":
      return (
        <Table block={block} rows={data?.type === "table" ? data.rows : null} pick={props.pick} />
      );
    case "plot":
      return <Plot block={block} data={data?.type === "plot" ? data : null} />;
    case "matrix":
      return (
        <Matrix
          block={block}
          data={data?.type === "matrix" ? data.values : null}
          cell={props.cell}
        />
      );
    case "tree":
      return (
        <Tree block={block} items={data?.type === "tree" ? data.items : null} pick={props.choose} />
      );
    case "scatter":
      return (
        <Scatter block={block} data={data?.type === "scatter" ? data : null} pick={props.choose} />
      );
    case "news":
      return <News items={data?.type === "news" ? data.items : null} />;
    case "surface":
      return <Surface block={block} values={data?.type === "surface" ? data.values : null} />;
    case "facts":
      return (
        <dl className="figures">
          {block.items.map((c, i) => {
            const cell = data?.type === "facts" ? data.values[i] : null;
            // Une phrase prend deux cases plutôt que quatre lignes.
            const long = typeof cell === "string" && tr(cell, language).length > 18;
            return (
              <div key={c.label} className={long ? "long" : undefined}>
                <dt>{tr(c.label, language)}</dt>
                <dd>
                  <Value kind={c.kind} cell={cell} />
                </dd>
              </div>
            );
          })}
        </dl>
      );
  }
}

/**
 * Une rangée de blocs ; `fixed` : pas plus haute que son contenu ; `stack` : l'un sous l'autre
 * dans un panneau étroit.
 */
export function Line(props: {
  weight?: number;
  fixed?: boolean;
  stack?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      {...(props.fixed
        ? { className: "line fixed" }
        : {
            className: props.stack ? "line stack" : "line",
            style: { flexGrow: props.weight ?? 1 },
          })}
    >
      {props.children}
    </div>
  );
}
/** `fixed`, dans une colonne : pas plus haut que son contenu. */
export function Section(props: {
  title: Text;
  width?: number;
  fixed?: boolean;
  children: ReactNode;
}) {
  const language = useApp((s) => s.settings.language);
  return (
    <section
      {...(props.fixed ? { className: "fixed" } : { style: { flexGrow: props.width ?? 1 } })}
    >
      <h3>{tr(props.title, language)}</h3>
      {props.children}
    </section>
  );
}

/** Un bloc et son contenu, dans une rangée. */
export function Put(props: {
  block: Block;
  data: BlockData | null;
  width?: number;
  fixed?: boolean;
  pick?: RowPick;
  cell?: CellPick;
  choose?: KeyPick;
}) {
  return (
    <Section
      title={props.block.title}
      width={props.width ?? 1}
      {...(props.fixed && { fixed: true })}
    >
      <Content
        block={props.block}
        data={props.data}
        pick={props.pick}
        cell={props.cell}
        choose={props.choose}
      />
    </Section>
  );
}

export function ScreenPanel({ screen }: { screen: Screen }) {
  const t = useT();
  const language = useApp((s) => s.settings.language);
  const [index, setIndex] = useState(0);
  const sampler = useSampler();
  const { tabs } = screen;
  const tab = tabs[index] ?? tabs[0]!;
  const blocks = useMemo(
    () =>
      tab.rows.map((r) => ({
        weight: r.weight,
        blocks: r.blocks.map(([block, width]) => ({
          block,
          width,
          data: sampler ? sampler(screen.code, block) : null,
        })),
      })),
    [tab, sampler, screen.code],
  );
  return (
    <div className="screen">
      <div className="tools">
        <span className="segments" role="tablist">
          {tabs.map((x, i) => (
            <button
              key={x.name}
              role="tab"
              aria-selected={i === index}
              aria-pressed={i === index}
              onClick={() => setIndex(i)}
            >
              {tr(x.name, language)}
            </button>
          ))}
        </span>
        <span className="quality" data-quality={backend.testData ? "estimated" : "none"}>
          {backend.testData ? t.screen.test : t.market.notConnected}
        </span>
      </div>
      <p
        className="needs"
        title={`${t.screen.needs(tr(screen.needs, language), screen.phase)}${screen.note ? ` ${tr(screen.note, language)}` : ""}`}
      >
        <strong>{t.market.notConnected}.</strong>{" "}
        {t.screen.needs(tr(screen.needs, language), screen.phase)}
        {screen.note && ` ${tr(screen.note, language)}`}
      </p>
      <div className="blocks">
        {blocks.map((r, i) => (
          <Line key={i} weight={r.weight} fixed={r.blocks.every((b) => b.block.type === "facts")}>
            {r.blocks.map(({ block, width, data }, k) => (
              <Section key={k} title={block.title} width={width}>
                <Content block={block} data={data} />
              </Section>
            ))}
          </Line>
        ))}
      </div>
    </div>
  );
}
