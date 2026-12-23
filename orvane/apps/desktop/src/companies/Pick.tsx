import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr } from "../screens/model";
import { useApp } from "../state";
import { searchCompanies, useCompanies, type Listed } from "./list";

function Finder(props: {
  at: DOMRect;
  value: string;
  onPick: (c: Listed) => void;
  onClose: () => void;
}) {
  const language = useApp((s) => s.settings.language);
  const list = useCompanies();
  const [text, setText] = useState("");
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
  const found = useMemo(() => searchCompanies(list, text, 60), [list, text]);
  const current = Math.min(index, found.length - 1);
  useEffect(() => {
    box.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [current]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") setIndex(Math.min(current + 1, found.length - 1));
    else if (e.key === "ArrowUp") setIndex(Math.max(current - 1, 0));
    else if (e.key === "Enter" && found[current]) props.onPick(found[current]);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const width = 420;
  return createPortal(
    <div
      ref={box}
      className="finder companies"
      role="dialog"
      aria-label={tr("Choisir une société|Choose a company", language)}
      style={{
        left: Math.max(8, Math.min(props.at.left, window.innerWidth - width - 8)),
        top: props.at.bottom + 4,
        width,
        maxHeight: Math.max(220, Math.min(440, window.innerHeight - props.at.bottom - 12)),
      }}
      onKeyDown={onKeyDown}
    >
      <input
        ref={input}
        value={text}
        placeholder={tr(
          "Symbole ou nom : MSFT, Coca-Cola…|Symbol or name: MSFT, Coca-Cola…",
          language,
        )}
        aria-label={tr("Chercher une société|Search a company", language)}
        spellCheck={false}
        onChange={(e) => {
          setText(e.target.value);
          setIndex(0);
        }}
      />
      <ul role="listbox">
        {found.map((c, i) => (
          <li
            key={c.cik}
            role="option"
            aria-selected={i === current}
            data-current={c.ticker === props.value}
            onMouseMove={() => setIndex(i)}
            onClick={() => props.onPick(c)}
          >
            <b>{c.ticker}</b>
            <span>{c.name}</span>
          </li>
        ))}
      </ul>
      {!found.length && (
        <p>
          {tr(
            list.length ? "Aucune société cotée|No listed company" : "Lecture…|Reading…",
            language,
          )}
        </p>
      )}
    </div>,
    document.body,
  );
}

/** Bouton qui ouvre la recherche parmi les sociétés cotées aux États-Unis. */
export function CompanyPick(props: {
  label: string;
  value: string;
  /** Texte du bouton ; par défaut, le symbole. */
  text?: string;
  onChange: (c: Listed) => void;
}) {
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
        {props.text ?? props.value}
      </button>
      {at && (
        <Finder
          at={at}
          value={props.value}
          onClose={() => setAt(null)}
          onPick={(c) => {
            setAt(null);
            button.current?.focus();
            props.onChange(c);
          }}
        />
      )}
    </>
  );
}
