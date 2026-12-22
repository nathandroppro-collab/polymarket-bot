import { useState } from "react";
import { score } from "./commands/search";
import { openPanel } from "./dock";
import { GROUPS, type GroupId } from "./groups";
import { MODULES, type ModuleCode } from "./modules";
import { updateSettings, useApp, useT } from "./state";

const IDS = Object.keys(GROUPS) as GroupId[];

/** Ouvre une fonction. Un point creux : sa source n'est pas encore branchée. */
export function FunctionButton(props: {
  code: ModuleCode;
  /** Réglages voulus à l'ouverture. */
  params?: object | undefined;
  onOpen?: () => void;
}) {
  const t = useT();
  const shown = useApp((s) => s.shown);
  const { code, onOpen } = props;
  const waiting = MODULES.find((m) => m.code === code)?.waiting;
  return (
    <button
      className={waiting ? "function waiting" : "function"}
      title={`${code}${waiting ? ` · ${t.market.notConnected}` : ""}`}
      data-shown={shown.codes.includes(code)}
      aria-current={shown.active === code ? "true" : undefined}
      onClick={() => {
        openPanel(code, props.params);
        onOpen?.();
      }}
    >
      <i aria-hidden="true" />
      <span>{t.title[code]}</span>
      <kbd>{code}</kbd>
    </button>
  );
}

/** Toutes les fonctions, par rubrique, toujours à l'écran. Un point creux : la source n'est pas encore branchée. */
export function Menu() {
  const t = useT();
  const folded = useApp((s) => s.settings.folded);
  const [query, setQuery] = useState("");
  const wanted = query.trim();
  const found = wanted
    ? MODULES.map((m) => ({ m, rank: score(wanted, [m.code, ...m.aliases], t.title[m.code]) }))
        .filter((f) => f.rank > 0)
        .sort((a, b) => b.rank - a.rank)
        .map((f) => f.m.code)
    : null;
  const line = (code: ModuleCode) => (
    <FunctionButton key={code} code={code} onOpen={() => setQuery("")} />
  );
  const all = folded.length === 0;
  return (
    <aside className="menu" aria-label={t.menu.title}>
      <div className="menu-search">
        <input
          type="search"
          value={query}
          placeholder={t.menu.filter}
          aria-label={t.menu.filter}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && found?.[0]) {
              openPanel(found[0]);
              setQuery("");
            } else if (e.key === "Escape") setQuery("");
          }}
        />
        <button
          aria-label={all ? t.menu.fold : t.menu.unfold}
          title={all ? t.menu.fold : t.menu.unfold}
          onClick={() => updateSettings({ folded: all ? IDS : [] })}
        >
          {all ? "−" : "+"}
        </button>
      </div>
      <div className="menu-list">
        {found && (found.length ? found.map(line) : <p>{t.menu.none}</p>)}
        {!found &&
          IDS.map((group) => {
            const unfolded = !folded.includes(group);
            return (
              <section key={group}>
                <button
                  className="group"
                  aria-expanded={unfolded}
                  onClick={() =>
                    updateSettings({
                      folded: unfolded ? [...folded, group] : folded.filter((g) => g !== group),
                    })
                  }
                >
                  <span>{t.menu.groups[group]}</span>
                  <small>{GROUPS[group].length}</small>
                </button>
                {unfolded && GROUPS[group].map(line)}
              </section>
            );
          })}
      </div>
      <p>
        <i aria-hidden="true" /> {t.menu.ready} <i className="hollow-dot" aria-hidden="true" />{" "}
        {t.menu.waiting}
      </p>
    </aside>
  );
}
