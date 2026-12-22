import { useState } from "react";
import { score } from "./commands/search";
import { openPanel } from "./dock";
import { GROUPS, MODULES, type GroupId, type ModuleCode } from "./modules";
import { updateSettings, useApp, useT } from "./state";

const IDS = Object.keys(GROUPS) as GroupId[];

/** Toutes les fonctions, par rubrique, toujours à l'écran. Un point creux : la source n'est pas encore branchée. */
export function Menu() {
  const t = useT();
  const folded = useApp((s) => s.settings.folded);
  const shown = useApp((s) => s.shown);
  const [query, setQuery] = useState("");
  const wanted = query.trim();
  const found = wanted
    ? MODULES.map((m) => ({ m, rank: score(wanted, [m.code, ...m.aliases], t.title[m.code]) }))
        .filter((f) => f.rank > 0)
        .sort((a, b) => b.rank - a.rank)
        .map((f) => f.m.code)
    : null;
  const open = (code: ModuleCode) => {
    openPanel(code);
    setQuery("");
  };
  const line = (code: ModuleCode) => {
    const waiting = MODULES.find((m) => m.code === code)?.waiting;
    return (
      <button
        key={code}
        className={waiting ? "function waiting" : "function"}
        title={`${code}${waiting ? ` · ${t.market.notConnected}` : ""}`}
        data-shown={shown.codes.includes(code)}
        aria-current={shown.active === code ? "true" : undefined}
        onClick={() => open(code)}
      >
        <i aria-hidden="true" />
        <span>{t.title[code]}</span>
        <kbd>{code}</kbd>
      </button>
    );
  };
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
            if (e.key === "Enter" && found?.[0]) open(found[0]);
            else if (e.key === "Escape") setQuery("");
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
