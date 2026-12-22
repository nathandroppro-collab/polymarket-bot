import { useState } from "react";
import { openPanel } from "./dock";
import { GROUPS, MODULES, type GroupId } from "./modules";
import { updateSettings, useT } from "./state";

/** Toutes les fonctions, par rubrique. Un point creux : la source n'est pas encore branchée. */
export function Menu() {
  const t = useT();
  const [closed, setClosed] = useState<readonly GroupId[]>([]);
  return (
    <aside className="menu" aria-label={t.menu.title}>
      {(Object.keys(GROUPS) as GroupId[]).map((group) => {
        const open = !closed.includes(group);
        return (
          <section key={group}>
            <button
              className="group"
              aria-expanded={open}
              onClick={() =>
                setClosed(open ? [...closed, group] : closed.filter((g) => g !== group))
              }
            >
              {t.menu.groups[group]}
            </button>
            {open &&
              GROUPS[group].map((code) => {
                const waiting = MODULES.find((m) => m.code === code)?.waiting;
                return (
                  <button
                    key={code}
                    className={waiting ? "function waiting" : "function"}
                    title={`${code}${waiting ? ` · ${t.market.notConnected}` : ""}`}
                    onClick={() => openPanel(code)}
                  >
                    <i aria-hidden="true" />
                    <span>{t.title[code]}</span>
                    <kbd>{code}</kbd>
                  </button>
                );
              })}
          </section>
        );
      })}
      <p>
        <i aria-hidden="true" /> {t.menu.ready} <i className="hollow-dot" aria-hidden="true" />{" "}
        {t.menu.waiting}
      </p>
      <button className="link" onClick={() => updateSettings({ menu: false })}>
        {t.menu.hide}
      </button>
    </aside>
  );
}
