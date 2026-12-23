import { useEffect, useRef, useState, type ReactNode } from "react";
import { openPanel, updatePanel } from "../dock";
import { formatTime } from "../format";
import { tr } from "../screens/model";
import { app, dictionary, useApp, useT } from "../state";
import { SymbolPick } from "../pairs/SymbolPick";
import { liveOf, slashed } from "../pairs/registry";
import { isReplay } from "../pairs/venue";
import { usePlaying } from "../replay/player";
import { onReplayJump } from "./feed";
import type { Quality, ViewData } from "./frame";
import { LINKS, type MarketParams } from "./instruments";
import { sourceOf, useStatus } from "./status";

const TAG_MS = 250;
/** Paires que le moteur ouvre à la demande : voir `crates/engine/src/extra.rs`. */
const MOST_OPENED = 16;

export function Pick<T extends string | number>(props: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange(value: T): void;
}) {
  const index = props.options.findIndex(([v]) => v === props.value);
  return (
    <select
      aria-label={props.label}
      title={props.label}
      value={index}
      onChange={(e) => props.onChange(props.options[Number(e.target.value)]![0])}
    >
      {props.options.map(([value, label], i) => (
        <option key={value} value={i}>
          {label}
        </option>
      ))}
    </select>
  );
}

/** Une vue dessinée hors de React, dans l'élément du panneau. */
interface View {
  configure(params: MarketParams): void;
  /** Renvoie vrai si la touche a servi. */
  key(key: string): boolean;
  dispose(): void;
}

function useView<V extends View>(
  params: MarketParams,
  create: (host: HTMLElement, params: MarketParams, onView: (v: ViewData) => void) => V,
) {
  const host = useRef<HTMLDivElement>(null);
  const tag = useRef<HTMLSpanElement>(null);
  const [view, setView] = useState<V | null>(null);
  const [quality, setQuality] = useState<Quality>("none");
  const latest = useRef({ params, create });
  const wanted = JSON.stringify(params);

  useEffect(() => {
    latest.current = { params, create };
  });
  useEffect(() => {
    const element = host.current!;
    let shown = 0;
    // L'étiquette est écrite sans passer par React, quatre fois par seconde au plus.
    const onView = ({ quality: q, updatedMs }: ViewData) => {
      setQuality(q);
      const now = performance.now();
      if (!tag.current || (now - shown < TAG_MS && tag.current.dataset.quality === q)) return;
      shown = now;
      const t = dictionary();
      tag.current.dataset.quality = q;
      tag.current.textContent =
        q === "none"
          ? ""
          : `${t.quality[q]} · ${tr(sourceOf(latest.current.params.symbol), app.get().settings.language)} · ${formatTime(updatedMs, app.get().settings)}`;
    };
    const v = latest.current.create(element, latest.current.params, onView);
    setView(v);
    const panel = element.closest<HTMLElement>("[data-panel]");
    const onKey = (e: KeyboardEvent) => {
      const field = e.target instanceof HTMLElement && e.target.matches("select, input");
      if (field || e.ctrlKey || e.altKey || e.metaKey) return;
      if (v.key(e.key)) e.preventDefault();
    };
    panel?.addEventListener("keydown", onKey);
    return () => {
      panel?.removeEventListener("keydown", onKey);
      v.dispose();
    };
  }, []);
  useEffect(() => {
    view?.configure(latest.current.params);
  }, [view, wanted]);
  useEffect(
    () =>
      onReplayJump(() => {
        const { params: now } = latest.current;
        if (!view || !isReplay(now.symbol)) return;
        // Changer de marché et revenir : la vue oublie tout ce qu'elle savait.
        view.configure({ ...now, symbol: "" });
        view.configure(now);
      }),
    [view],
  );
  return { host, tag, view, quality };
}

function Closed({ id, symbol }: { id: string; symbol: string }) {
  const language = useApp((s) => s.settings.language);
  const playing = usePlaying();
  if (playing?.isLoading || playing?.symbols.includes(symbol))
    return (
      <div className="missing">
        {tr("Lecture de l'enregistrement…|Reading the recording…", language)}
      </div>
    );
  return (
    <div className="missing">
      <strong>{tr("Ce replay n'est pas ouvert|This replay is not open", language)}</strong>
      <span>
        <button onClick={() => openPanel("REPLAY")}>
          {tr("Choisir un enregistrement|Choose a recording", language)}
        </button>{" "}
        <button onClick={() => updatePanel(id, { symbol: liveOf(symbol) })}>
          {tr("Revenir au direct|Back to live", language)}
        </button>
      </span>
    </div>
  );
}

function Missing({ symbol }: { symbol: string }) {
  const t = useT();
  const status = useStatus((s) => s.status);
  const language = useApp((s) => s.settings.language);
  const source = tr(sourceOf(symbol), language);
  const opened = status?.opened.find((o) => o.symbol === symbol);
  const known = opened ?? status?.markets.some((m) => m.symbol === symbol);
  if (opened?.connection === "interrupted")
    return (
      <div className="missing">
        <strong>{t.market.unavailable(slashed(symbol))}</strong>
        <span>{opened.reason}</span>
      </div>
    );
  if (status?.connection === "live" && !known && status.opened.length >= MOST_OPENED)
    return <div className="missing">{t.market.tooMany(MOST_OPENED)}</div>;
  if (opened || status?.connection === "connecting" || status?.connection === "live")
    return <div className="missing">{t.market.connecting(source)}</div>;
  return (
    <div className="missing">
      <strong>{t.market.notConnected}</strong>
      <span>{t.market.required(source)}</span>
      <span>{status ? status.reason : t.market.desktopOnly}</span>
    </div>
  );
}

export function MarketPanel<V extends View>(props: {
  id: string;
  params: MarketParams;
  label: string;
  create: (host: HTMLElement, params: MarketParams, onView: (v: ViewData) => void) => V;
  controls: ReactNode;
  /** Réglages détaillés, dans un volet à droite. */
  drawer?: ReactNode;
  /** Ligne sous la barre d'outils. */
  heading?: ReactNode;
  action?: (view: V) => ReactNode;
}) {
  const t = useT();
  const { id, params } = props;
  const [open, setOpen] = useState(false);
  const { host, tag, view, quality } = useView(params, props.create);
  return (
    <div className="market">
      <div className="tools">
        <SymbolPick
          label={t.market.symbol}
          value={params.symbol}
          onChange={(symbol) => updatePanel(id, { symbol })}
          replay
        />
        {props.controls}
        <span className="link-group" data-link={params.link}>
          <Pick
            label={t.market.link}
            value={params.link}
            options={LINKS.map(
              (l) => [l, l === 0 ? t.market.unlinked : t.market.group(l)] as const,
            )}
            onChange={(link) => updatePanel(id, { link })}
          />
        </span>
        {props.drawer && (
          <button className="toggle" aria-pressed={open} onClick={() => setOpen(!open)}>
            {t.flow.options}
          </button>
        )}
        {view && props.action?.(view)}
        <span ref={tag} className="quality" data-quality="none" />
      </div>
      {props.heading}
      <div className="stage">
        <div
          className="surface"
          ref={host}
          role="img"
          aria-label={`${props.label} ${params.symbol}`}
        >
          {quality === "none" &&
            (isReplay(params.symbol) ? (
              <Closed id={id} symbol={params.symbol} />
            ) : (
              <Missing symbol={params.symbol} />
            ))}
        </div>
        {open && (
          <aside className="drawer" aria-label={t.flow.options}>
            {props.drawer}
          </aside>
        )}
      </div>
    </div>
  );
}
