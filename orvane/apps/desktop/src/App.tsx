import { DockviewReact, type DockviewTheme, type IDockviewPanelProps } from "dockview-react";
import { useEffect, useState } from "react";
import { openSound } from "./alerts/sound";
import { useWatching, watchAlerts } from "./alerts/watch";
import { backend } from "./backend";
import { CommandBar } from "./CommandBar";
import { Menu } from "./Menu";
import { activate, attachDock, openPanel, retitlePanels } from "./dock";
import { formatTime, zoneLabel } from "./format";
import { Guard } from "./Guard";
import { errorText } from "./i18n";
import { listenKeyboard } from "./keyboard";
import { SOURCE_NAME, useStatus, watchStatus } from "./market/status";
import { MODULES } from "./modules";
import { comboFor, displayCombo } from "./shortcuts";
import { ReplayChip } from "./replay/Chip";
import { Ticker } from "./Ticker";
import { app, dictionary, dismiss, notify, useApp, useT } from "./state";

const THEME: DockviewTheme = { name: "orvane", className: "orvane-dock", gap: 1 };

const PANELS = Object.fromEntries(
  MODULES.map(({ code, Panel, market, flush }) => [
    code,
    ({ api, params }: IDockviewPanelProps<Record<string, unknown>>) => (
      <div
        className={market || flush ? "panel flush" : "panel"}
        data-panel={code}
        data-id={api.id}
        tabIndex={-1}
      >
        <Guard>
          <Panel id={api.id} params={params} />
        </Guard>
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
      <button className="globe-open" onClick={() => openPanel("GLOBE")}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="6.5" />
          <ellipse cx="8" cy="8" rx="2.8" ry="6.5" />
          <path d="M1.5 8h13M2.6 4.6h10.8M2.6 11.4h10.8" />
        </svg>
        {t.title.GLOBE}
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
      <button
        className="menu-toggle"
        aria-label={t.menu.newWorkspace}
        title={t.menu.newWorkspace}
        onClick={() => openPanel("ESPACES")}
      >
        +
      </button>
      <ReplayChip />
      <Ticker />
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
      <time>{formatTime(now, settings, "full")}</time> {zoneLabel(now, settings)}
    </span>
  );
}

function Source() {
  const t = useT();
  const status = useStatus((s) => s.status);
  if (!status) return <span>{t.noSource}</span>;
  const { connection } = status;
  return (
    <span className={connection === "interrupted" ? "alert" : ""} data-connection={connection}>
      <i className="lamp" aria-hidden="true" />
      {SOURCE_NAME} : {t.connection[connection]}
    </span>
  );
}

function Status() {
  const t = useT();
  const save = useApp((s) => s.save);
  const settings = useApp((s) => s.settings);
  const watching = useWatching();
  return (
    <footer>
      <Source />
      {watching > 0 && (
        <button className="footnote" onClick={() => openPanel("ALERTES")}>
          {t.watching(watching)}
        </button>
      )}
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
  useEffect(watchStatus, []);
  useEffect(watchAlerts, []);
  useEffect(openSound, []);
  useEffect(retitlePanels, [t]);

  return (
    <>
      <Header />
      {backend.testData && (
        <p className="test-data" role="status">
          {t.testData}
        </p>
      )}
      {notices.map((n) => (
        <div className="notice" role="alert" key={n.id}>
          <p>{n.text}</p>
          {n.open && (
            <button
              onClick={() => {
                openPanel(n.open!);
                dismiss(n.id);
              }}
            >
              {t.see}
            </button>
          )}
          <button onClick={() => dismiss(n.id)}>{t.dismiss}</button>
        </div>
      ))}
      <main>
        <Menu />
        <div className="dock">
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
        </div>
      </main>
      <Status />
      {commandText !== null && <CommandBar initial={commandText} />}
    </>
  );
}
