import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fold } from "../commands/search";
import { formatNumber } from "../format";
import { tr } from "../screens/model";
import { useApp } from "../state";
import { compact } from "./format";
import { change } from "./quote";
import { usePlaying } from "../replay/player";
import { slashed } from "./registry";
import { CLASSES, classesOf, inClass, type ClassId, type Row } from "./assets";
import { useUniverse } from "./universe";
import { isReplay, VENUE_NAMES, VENUES, type Venue } from "./venue";
import { useWatched } from "./watched";

const MOST = 80;

/** Range une recherche : code exact, début du code, début du nom, puis le reste. */
function rankOf(r: Row, wanted: string, language: "fr" | "en"): number {
  const code = r.asset.code.toUpperCase();
  const base = r.asset.pair.base.toUpperCase();
  const symbol = r.asset.symbol.toUpperCase();
  const name = fold(tr(r.asset.name, language)).toUpperCase();
  // Le code exact d'abord, comme dans la barre de commande : BTC mène à la paire de Binance.
  if (code === wanted || symbol === wanted) return 5;
  if (base === wanted || name === wanted) return 4;
  if (code.startsWith(wanted) || base.startsWith(wanted)) return 3;
  if (name.startsWith(wanted)) return 2;
  return name.includes(wanted) || symbol.includes(wanted) ? 1 : 0;
}

function Finder(props: {
  at: DOMRect;
  value: string;
  replayed: readonly string[];
  onPick: (symbol: string) => void;
  onClose: () => void;
}) {
  const settings = useApp((s) => s.settings);
  const { language } = settings;
  const { assets, rows, boards } = useUniverse(VENUES, false);
  const watched = useWatched();
  const [text, setText] = useState("");
  const [kind, setKind] = useState<ClassId>("all");
  const [venue, setVenue] = useState<Venue | null>(null);
  const [index, setIndex] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const { onClose } = props;
  useEffect(() => {
    input.current?.focus();
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [onClose]);
  const wanted = fold(text.trim()).toUpperCase();
  const list = useMemo(
    () =>
      rows
        .filter((r) => (!venue || r.asset.venue === venue) && (wanted || inClass(r.asset, kind)))
        .map((r) => ({
          r,
          rank: wanted ? rankOf(r, wanted, language) : watched.has(r.asset.symbol) ? 2 : 1,
        }))
        .filter((x) => x.rank > 0)
        .sort((a, b) => b.rank - a.rank || b.r.quote.volume - a.r.quote.volume)
        .slice(0, MOST)
        .map((x) => x.r),
    [kind, language, rows, venue, wanted, watched],
  );
  const current = Math.min(index, list.length - 1);
  useEffect(() => {
    box.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [current]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") setIndex(Math.min(current + 1, list.length - 1));
    else if (e.key === "ArrowUp") setIndex(Math.max(current - 1, 0));
    else if (e.key === "Enter" && list[current]) props.onPick(list[current].asset.symbol);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const width = 500;
  const { innerWidth, innerHeight } = window;
  const height = Math.min(480, innerHeight - props.at.bottom - 12);
  const error = boards.map(([, b]) => b.error).find(Boolean);
  return createPortal(
    <div
      ref={box}
      className="finder"
      role="dialog"
      aria-label={tr("Choisir une paire ou un contrat|Choose a pair or a contract", language)}
      style={{
        left: Math.max(8, Math.min(props.at.left, innerWidth - width - 8)),
        top: props.at.bottom + 4,
        width,
        maxHeight: Math.max(220, height),
      }}
      onKeyDown={onKeyDown}
    >
      <input
        ref={input}
        value={text}
        placeholder={tr(
          "Code ou nom : SOL, or, S&P 500, NVIDIA…|Code or name: SOL, gold, S&P 500, NVIDIA…",
          language,
        )}
        aria-label={tr("Chercher une paire|Search a pair", language)}
        spellCheck={false}
        onChange={(e) => {
          setText(e.target.value);
          setIndex(0);
        }}
      />
      {props.replayed.length > 0 && (
        <span className="segments" data-replay>
          {props.replayed.map((s) => (
            <button key={s} aria-pressed={s === props.value} onClick={() => props.onPick(s)}>
              REPLAY {slashed(s)}
            </button>
          ))}
        </span>
      )}
      <span className="segments">
        {([null, ...VENUES] as const).map((v) => (
          <button key={v ?? "all"} aria-pressed={v === venue} onClick={() => setVenue(v)}>
            {v ? VENUE_NAMES[v] : tr("Toutes les plateformes|All platforms", language)}
          </button>
        ))}
      </span>
      {!wanted && (
        <span className="segments">
          {classesOf(assets).map((k) => (
            <button key={k} aria-pressed={k === kind} onClick={() => setKind(k)}>
              {tr(CLASSES[k], language)}
            </button>
          ))}
        </span>
      )}
      <ul role="listbox">
        {list.map((r, i) => {
          const move = change(r.quote);
          return (
            <li
              key={r.asset.symbol}
              role="option"
              aria-selected={i === current}
              data-current={r.asset.symbol === props.value}
              onMouseMove={() => setIndex(i)}
              onClick={() => props.onPick(r.asset.symbol)}
            >
              <b>{r.asset.code}</b>
              <span>{tr(r.asset.name, language)}</span>
              <span className="dim">{VENUE_NAMES[r.asset.venue]}</span>
              <span className="num">{formatNumber(r.quote.last, settings, r.asset.digits)}</span>
              <span className={`num ${move > 0 ? "up" : move < 0 ? "down" : ""}`}>
                {move > 0 && "+"}
                {formatNumber(move, settings, 2)} %
              </span>
              <span className="num dim">{compact(r.quote.volume, settings)}</span>
            </li>
          );
        })}
      </ul>
      {!list.length && (
        <p>
          {error ??
            tr(
              rows.length ? "Aucune paire|No pair" : "Lecture des paires…|Reading pairs…",
              language,
            )}
        </p>
      )}
    </div>,
    document.body,
  );
}

/** Bouton qui ouvre la recherche parmi toutes les paires et tous les contrats. */
export function SymbolPick(props: {
  label: string;
  value: string;
  onChange: (symbol: string) => void;
  /** Texte du bouton ; par défaut, la paire choisie. */
  text?: string;
  /** Reste ouvert après un choix, pour en faire plusieurs. */
  stay?: boolean;
  /** L'écran sait montrer un marché rejoué. */
  replay?: boolean;
}) {
  const playing = usePlaying();
  const [at, setAt] = useState<DOMRect | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        className={props.text ? "toggle" : "picker"}
        aria-label={props.label}
        aria-haspopup="dialog"
        aria-expanded={at !== null}
        title={props.label}
        onClick={() => setAt(at ? null : button.current!.getBoundingClientRect())}
      >
        {props.text ?? `${isReplay(props.value) ? "REPLAY " : ""}${slashed(props.value)}`}
      </button>
      {at && (
        <Finder
          at={at}
          value={props.value}
          replayed={props.replay ? (playing?.symbols ?? []) : []}
          onClose={() => setAt(null)}
          onPick={(symbol) => {
            if (!props.stay) {
              setAt(null);
              button.current?.focus();
            }
            if (symbol !== props.value) props.onChange(symbol);
          }}
        />
      )}
    </>
  );
}
