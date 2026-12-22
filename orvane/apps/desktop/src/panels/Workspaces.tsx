import { useState } from "react";
import {
  activate,
  createWorkspace,
  deleteWorkspace,
  renameWorkspace,
  TEMPLATES,
  type Template,
} from "../dock";
import { Pick } from "../market/MarketPanel";
import { formatTime } from "../format";
import { errorText } from "../i18n";
import type { PanelModule } from "../modules";
import { useApp, useT } from "../state";

type Mode = { id: number; kind: "rename" | "delete" } | null;

function Panel() {
  const t = useT();
  const { workspaces, activeId, settings } = useApp();
  const [mode, setMode] = useState<Mode>(null);
  const [draft, setDraft] = useState("");
  const [created, setCreated] = useState("");
  const [template, setTemplate] = useState<Template>("flow");
  const [problem, setProblem] = useState<string | null>(null);

  const attempt = async (work: Promise<void>, after?: () => void) => {
    try {
      await work;
      setProblem(null);
      setMode(null);
      after?.();
    } catch (e) {
      setProblem(errorText(t, e));
    }
  };

  return (
    <>
      <table>
        <thead>
          <tr>
            <th>{t.ws.name}</th>
            <th>{t.ws.updated}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {workspaces.map((w) => (
            <tr key={w.id}>
              <th scope="row">
                {mode?.id === w.id && mode.kind === "rename" ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void attempt(renameWorkspace(w.id, draft));
                    }}
                  >
                    <input
                      autoFocus
                      aria-label={t.ws.name}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => e.key === "Escape" && setMode(null)}
                    />
                    <button>{t.ws.save}</button>
                    <button type="button" onClick={() => setMode(null)}>
                      {t.ws.cancel}
                    </button>
                  </form>
                ) : (
                  w.name
                )}
              </th>
              <td className="nowrap">{formatTime(w.updatedAtMs, settings, "full")}</td>
              <td className="nowrap">
                {mode?.id === w.id && mode.kind === "delete" ? (
                  <>
                    <button className="bad" onClick={() => void attempt(deleteWorkspace(w.id))}>
                      {t.ws.confirm}
                    </button>
                    <button onClick={() => setMode(null)}>{t.ws.cancel}</button>
                  </>
                ) : (
                  <>
                    {w.id === activeId ? (
                      <span className="active">{t.ws.active}</span>
                    ) : (
                      <button onClick={() => void attempt(activate(w.id))}>{t.ws.open}</button>
                    )}
                    <button
                      onClick={() => {
                        setDraft(w.name);
                        setMode({ id: w.id, kind: "rename" });
                      }}
                    >
                      {t.ws.rename}
                    </button>
                    <button
                      onClick={() => void attempt(createWorkspace(t.ws.copyOf(w.name), w.id))}
                    >
                      {t.ws.duplicate}
                    </button>
                    {workspaces.length > 1 && (
                      <button onClick={() => setMode({ id: w.id, kind: "delete" })}>
                        {t.ws.delete}
                      </button>
                    )}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void attempt(createWorkspace(created, template), () => setCreated(""));
        }}
      >
        <input
          aria-label={t.ws.newName}
          placeholder={t.ws.newName}
          value={created}
          onChange={(e) => setCreated(e.target.value)}
        />
        <Pick
          label={t.menu.template}
          value={template}
          options={(Object.keys(TEMPLATES) as Template[]).map(
            (k) => [k, t.menu.templates[k]] as const,
          )}
          onChange={(k: Template) => setTemplate(k)}
        />
        <button>{t.ws.create}</button>
      </form>
      {problem && (
        <p className="bad" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

export const module: PanelModule = { code: "ESPACES", aliases: ["WORKSPACES"], Panel };
