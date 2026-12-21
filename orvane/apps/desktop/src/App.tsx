import { DockviewReact, type DockviewTheme } from "dockview-react";
import { useEffect, useState } from "react";
import { backend } from "./backend";
import { CommandBar } from "./CommandBar";
import { activate, attachDock, retitlePanels } from "./dock";
import { formatTime, zoneLabel } from "./format";
import { errorText } from "./i18n";
import { listenKeyboard } from "./keyboard";
import { MODULES } from "./modules";
import { comboFor, displayCombo } from "./shortcuts";
import { app, dictionary, dismiss, notify, useApp, useT } from "./state";

const THEME: DockviewTheme = { name: "orvane", className: "orvane-dock", gap: 1 };

const PANELS = Object.fromEntries(
  MODULES.map(({ code, Panel }) => [
    code,
    () => (
      <div className="panel" data-panel={code} tabIndex={-1}>
        <Panel />
      </div>
    ),
  ]),
);

function Empty() {
  const t = useT();
  return (
    <div className="empty">
      <h2>{t.emptyTitle}</h2>
      <p>{t.emptyBody}</p>
    </div>
  );
}

function Mark() {
  return (
    <svg className="mark" viewBox="180 270 664 560" aria-hidden="true">
      <path d="M184 712V568H376V424H568V280H840V424H712V568H520V712Z" fill="var(--accent)" />
      <rect x="184" y="776" width="656" height="48" fill="var(--muted)" />
    </svg>
  );
}

function Header() {
  const t = useT();
  const { workspaces, activeId } = useApp();
  const combo = useApp((s) => comboFor("commandBar", s.settings.shortcuts));
  const open = (id: number) =>
    activate(id).catch((e: unknown) => notify("action", errorText(dictionary(), e)));
  return (
    <header>
      <Mark />
      <h1>Orvane</h1>
      <button className="command-open" onClick={() => app.set({ commandText: "" })}>
        <span>{t.command}</span>
        <kbd>{displayCombo(combo)}</kbd>
      </button>
      <nav aria-label={t.workspaces}>
        {workspaces.map((w) => (
          <button
            key={w.id}
            aria-current={w.id === activeId ? "page" : undefined}
            onClick={() => void open(w.id)}
          >
            {w.name}
          </button>
        ))}
      </nav>
    </header>
  );
}

function Clock() {
  const settings = useApp((s) => s.settings);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  return (
    <span>
      <time>{formatTime(now, settings, true)}</time> {zoneLabel(now, settings)}
    </span>
  );
}

function Status() {
  const t = useT();
  const save = useApp((s) => s.save);
  const settings = useApp((s) => s.settings);
  return (
    <footer>
      <span>{t.noSource}</span>
      <span className={save.kind === "failed" ? "bad" : ""} data-save={save.kind}>
        {save.kind === "idle" && t.notSaved}
        {save.kind === "saving" && t.saving}
        {save.kind === "failed" && t.saveFailed}
        {save.kind === "saved" && t.saved(formatTime(save.at, settings))}
      </span>
      <Clock />
    </footer>
  );
}

export function App() {
  const t = useT();
  const notices = useApp((s) => s.notices);
  const commandText = useApp((s) => s.commandText);
  useEffect(listenKeyboard, []);
  useEffect(retitlePanels, [t]);

  return (
    <>
      <Header />
      {notices.map((n) => (
        <div className="notice" role="alert" key={n.id}>
          <p>{n.text}</p>
          <button onClick={() => dismiss(n.id)}>{t.dismiss}</button>
        </div>
      ))}
      <main>
        <DockviewReact
          theme={THEME}
          components={PANELS}
          watermarkComponent={Empty}
          disableFloatingGroups
          announcements={false}
          dndStrategy="pointer"
          onReady={({ api }) => {
            attachDock(api);
            // Deux images : la première est calculée, la seconde prouve qu'elle est affichée.
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                void backend.uptimeMs().then((startupMs) => app.set({ startupMs }));
              }),
            );
          }}
        />
      </main>
      <Status />
      {commandText !== null && <CommandBar initial={commandText} />}
    </>
  );
}
