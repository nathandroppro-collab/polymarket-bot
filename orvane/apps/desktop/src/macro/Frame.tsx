import { useMemo, type ReactNode } from "react";
import { backend } from "../backend";
import { saveParams } from "../dock";
import { formatNumber, formatTime } from "../format";
import type { PanelProps } from "../modules";
import { tr as translate, type Text } from "../screens/model";
import { useApp, useT } from "../state";
import { monthOf, noon } from "./math";
import { MOST } from "./controls";
import { originOf, type Source } from "./source";

type Value = string | number | boolean | readonly string[];
/** Réglages d'un écran : ce qui est illisible ou interdit reprend la valeur d'origine. */
export function readParams<T extends object>(
  raw: unknown,
  normal: T,
  allowed: { [K in keyof T]?: readonly unknown[] },
): T {
  const given = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const out = { ...normal } as Record<string, unknown>;
  for (const [key, usual] of Object.entries(normal) as [string, Value][]) {
    const v = given[key];
    const list = allowed[key as keyof T];
    if (list ? list.includes(v) : Array.isArray(usual) ? isNames(v) : typeof v === typeof usual)
      if (typeof v !== "number" || Number.isFinite(v)) out[key] = v;
  }
  return out as T;
}
const isNames = (v: unknown) =>
  Array.isArray(v) && v.length <= MOST && v.every((x) => typeof x === "string");

export function useDesk<T extends object>(
  props: PanelProps,
  normal: T,
  allowed: { [K in keyof T]?: readonly unknown[] } = {},
) {
  // `normal` et `allowed` sont des constantes de module.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const params = useMemo(() => readParams(props.params, normal, allowed), [props.params]);
  const settings = useApp((s) => s.settings);
  const { language } = settings;
  const number = (v: number | null | undefined, digits = 2) =>
    v === null || v === undefined ? "–" : formatNumber(v, settings, digits);
  return {
    id: props.id,
    params,
    change: (c: Partial<T>) => saveParams(props.id, { ...params, ...c }),
    settings,
    language,
    tr: (text: Text) => translate(text, language),
    number,
    signed: (v: number | null | undefined, digits = 2) =>
      v === null || v === undefined
        ? "–"
        : `${v > 0 ? "+" : ""}${formatNumber(v, settings, digits)}`,
    date: (day: number | null | undefined) =>
      day === null || day === undefined
        ? "–"
        : formatTime(noon(day), { ...settings, timeZone: "UTC" }, "date"),
    month: (day: number | null | undefined) =>
      day === null || day === undefined ? "–" : monthOf(day),
  };
}
export type Desk<T extends object> = ReturnType<typeof useDesk<T>>;

/** Une ligne par organisme : le plus en retard de ses chiffres fait foi. */
function gather(sources: readonly Source[]) {
  const byName = new Map<string, Source & { count: number }>();
  for (const s of sources) {
    const [name] = originOf(s.query);
    const known = byName.get(name);
    if (!known) {
      byName.set(name, { ...s, count: 1 });
      continue;
    }
    known.count += 1;
    known.error ??= s.error;
    known.pending ||= s.pending;
    known.last = Math.max(known.last ?? -Infinity, s.last ?? -Infinity);
    if (!Number.isFinite(known.last)) known.last = null;
    // Ce qui n'est pas encore arrivé n'a pas d'heure de lecture.
    const read = [known.receivedMs, s.receivedMs].filter((ms) => ms > 0);
    known.receivedMs = read.length ? Math.min(...read) : 0;
  }
  // Une source en panne se voit sans défiler.
  return [...byName].sort(([, a], [, b]) => Number(!!b.error) - Number(!!a.error));
}
export function Origins(props: {
  sources: readonly Source[];
  estimated?: Text | undefined;
  live?: ReactNode;
}) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const tr = (text: Text) => translate(text, settings.language);
  return (
    <div className="origins">
      {props.live}
      {props.estimated && (
        <span className="quality" data-quality="estimated" title={tr(props.estimated)}>
          {t.quality.estimated} · {tr(props.estimated)}
        </span>
      )}
      {gather(props.sources).map(([name, s]) => {
        const quality = s.error ? "interrupted" : originOf(s.query)[1];
        return (
          <span
            key={name}
            className="quality"
            data-quality={quality}
            title={
              s.error ??
              tr(
                "Date des derniers chiffres, puis heure de lecture|Date of the latest figures, then time read",
              )
            }
          >
            {t.quality[quality]} · {backend.testData ? "TEST" : tr(name)}
            {s.last !== null &&
              ` · ${formatTime(noon(s.last), { ...settings, timeZone: "UTC" }, "date")}`}
            {s.receivedMs > 0 &&
              ` · ${tr("lu à|read at")} ${formatTime(s.receivedMs, settings, "minute")}`}
            {s.error && ` · ${s.error}`}
          </span>
        );
      })}
    </div>
  );
}

/** Écran alimenté par des sources officielles : outils, blocs, puis l'origine de chaque chiffre. */
export function Frame(props: {
  desk: {
    id: string;
    params: { tab?: number };
    change: (c: { tab: number }) => void;
    tr: (t: Text) => string;
  };
  tabs?: readonly Text[];
  controls?: ReactNode;
  note?: Text;
  sources: readonly Source[];
  /** Sources sans lesquelles l'écran est vide ; par défaut, la première. */
  needed?: readonly Source[];
  /** Ce qui est calculé ici et non publié. */
  estimated?: Text;
  /** Étiquette d'un flux en direct, avant les autres. */
  live?: ReactNode;
  /** Ce que l'écran attend, à la place de son contenu. */
  waiting?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  const { desk, tabs = [], sources } = props;
  const { tr } = desk;
  const needed = props.needed ?? sources.slice(0, 1);
  const arrived = needed.some((s) => s.receivedMs);
  // Une source en panne ne cache pas ce que les autres ont donné : son étiquette dit la panne.
  const missing = needed.filter((s) => !s.receivedMs && !(arrived && s.error));
  const names = [...new Set(missing.map((s) => tr(originOf(s.query)[0])))].join(", ");
  return (
    <div className="screen">
      {(tabs.length > 1 || props.controls) && (
        <div className="tools">
          {tabs.length > 1 && (
            <span className="segments" role="tablist">
              {tabs.map((name, i) => (
                <button
                  key={name}
                  role="tab"
                  aria-selected={i === desk.params.tab}
                  aria-pressed={i === desk.params.tab}
                  onClick={() => desk.change({ tab: i })}
                >
                  {tr(name)}
                </button>
              ))}
            </span>
          )}
          {props.controls}
        </div>
      )}
      {props.note && (
        <p className="needs" title={tr(props.note)}>
          {tr(props.note)}
        </p>
      )}
      {props.waiting ? (
        <div className="surface">
          <div className="missing">{props.waiting}</div>
        </div>
      ) : missing.length ? (
        <div className="surface">
          <div className="missing">
            {backend.engine ? (
              <>
                <span>{t.market.connecting(names)}</span>
                {[...new Set(missing.map((s) => s.error))].map(
                  (e) => e && <span key={e}>{e}</span>,
                )}
              </>
            ) : (
              <>
                <strong>{t.market.notConnected}</strong>
                <span>{t.market.required(names)}</span>
                <span>{t.market.desktopOnly}</span>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="blocks">{props.children}</div>
      )}
      {!missing.length && !props.waiting && (
        <Origins sources={sources} estimated={props.estimated} live={props.live} />
      )}
    </div>
  );
}
