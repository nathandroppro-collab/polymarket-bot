import { DENSITIES, PALETTES, THEMES } from "@orvane/ui";
import { useState } from "react";
import type { PanelModule } from "../modules";
import { FORMATS, isContact, LANGUAGES, RECORDING_LIMITS } from "../settings";
import { ACTIONS, actionFor, comboFor, comboOf, displayCombo, isAssignable } from "../shortcuts";
import type { ActionId } from "../shortcuts";
import { updateSettings, useApp, useT } from "../state";

const ZONES = ["UTC", ...Intl.supportedValuesOf("timeZone").filter((z) => z !== "UTC")];

function Choice<T extends string>(props: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <label className="field">
      <span>{props.label}</span>
      <select value={props.value} onChange={(e) => props.onChange(e.target.value as T)}>
        {props.options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Adresse pour la SEC : enregistrée une fois complète, jamais lettre par lettre. */
function Contact() {
  const l = useT().settings;
  const saved = useApp((s) => s.settings.contact);
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? saved;
  const isValid = isContact(shown.trim());
  const save = () => {
    if (text === null || !isValid) return;
    updateSettings({ contact: text.trim() });
    setText(null);
  };
  return (
    <>
      <label className="field">
        <span>{l.contact}</span>
        <input
          type="email"
          autoComplete="off"
          spellCheck={false}
          value={shown}
          placeholder={l.contactNone}
          aria-invalid={!isValid}
          onChange={(e) => setText(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => e.key === "Enter" && save()}
        />
      </label>
      {!isValid && (
        <p className="bad" role="status">
          {l.contactInvalid}
        </p>
      )}
      <p className="dim">{l.contactNote}</p>
    </>
  );
}

function Shortcuts() {
  const t = useT();
  const shortcuts = useApp((s) => s.settings.shortcuts);
  const [editing, setEditing] = useState<ActionId | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const capture = (id: ActionId, e: React.KeyboardEvent) => {
    if (editing !== id) return;
    if (e.key !== "Tab") e.preventDefault();
    if (e.key === "Tab" || e.key === "Escape") {
      setEditing(null);
      return;
    }
    const combo = comboOf(e);
    if (!combo) return;
    const owner = actionFor(combo, shortcuts);
    if (!isAssignable(combo) || (owner && owner !== id)) {
      setProblem(
        owner && owner !== id ? t.settings.conflict(t.actions[owner]) : t.settings.invalid,
      );
      return;
    }
    updateSettings({ shortcuts: { ...shortcuts, [id]: combo } });
    setEditing(null);
    setProblem(null);
  };
  const reset = (id: ActionId) => {
    const original = ACTIONS.find((a) => a.id === id)!.combo;
    const owner = actionFor(original, shortcuts);
    if (owner && owner !== id) {
      setEditing(id);
      setProblem(t.settings.conflict(t.actions[owner]));
      return;
    }
    updateSettings({
      shortcuts: Object.fromEntries(Object.entries(shortcuts).filter(([k]) => k !== id)),
    });
  };

  return (
    <table>
      <caption>{t.settings.shortcuts}</caption>
      <tbody>
        {ACTIONS.map(({ id }) => (
          <tr key={id}>
            <td>{t.actions[id]}</td>
            <td>
              <button
                className="key"
                data-capture={editing === id ? "" : undefined}
                aria-label={`${t.actions[id]} : ${displayCombo(comboFor(id, shortcuts))}`}
                onClick={() => {
                  setEditing(id);
                  setProblem(null);
                }}
                onKeyDown={(e) => capture(id, e)}
                onBlur={() => {
                  setEditing(null);
                  setProblem(null);
                }}
              >
                {editing === id ? t.settings.press : displayCombo(comboFor(id, shortcuts))}
              </button>
              {id in shortcuts && (
                <button className="link" onClick={() => reset(id)}>
                  {t.settings.reset}
                </button>
              )}
              {editing === id && problem && (
                <span className="bad" role="alert">
                  {problem}
                </span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Panel() {
  const t = useT();
  const s = useApp((state) => state.settings);
  const l = t.settings;
  return (
    <>
      <fieldset>
        <legend>{l.appearance}</legend>
        <Choice
          label={l.theme}
          value={s.theme}
          options={THEMES.map((v) => [v, l[v]] as const)}
          onChange={(theme) => updateSettings({ theme })}
        />
        <Choice
          label={l.density}
          value={s.density}
          options={DENSITIES.map((v) => [v, l[v]] as const)}
          onChange={(density) => updateSettings({ density })}
        />
        <Choice
          label={l.palette}
          value={s.palette}
          options={PALETTES.map((v) => [v, l[v]] as const)}
          onChange={(palette) => updateSettings({ palette })}
        />
        <Choice
          label={l.motion}
          value={s.motion ? "on" : "off"}
          options={[
            ["on", l.motionOn],
            ["off", l.motionOff],
          ]}
          onChange={(v) => updateSettings({ motion: v === "on" })}
        />
      </fieldset>
      <fieldset>
        <legend>{l.region}</legend>
        <Choice
          label={l.language}
          value={s.language}
          options={LANGUAGES.map((v) => [v, v === "fr" ? "Français" : "English"] as const)}
          onChange={(language) => updateSettings({ language })}
        />
        <Choice
          label={l.timeZone}
          value={s.timeZone}
          options={[["local", l.local], ...ZONES.map((z) => [z, z] as const)]}
          onChange={(timeZone) => updateSettings({ timeZone })}
        />
        <Choice
          label={l.format}
          value={s.format}
          options={FORMATS.map((f) => [f, `${(1234567.89).toLocaleString(f)}  (${f})`] as const)}
          onChange={(format) => updateSettings({ format })}
        />
      </fieldset>
      <fieldset>
        <legend>{l.recording}</legend>
        <Choice
          label={l.recordTrades}
          value={s.recording.enabled ? "on" : "off"}
          options={[
            ["on", l.on],
            ["off", l.off],
          ]}
          onChange={(v) => updateSettings({ recording: { ...s.recording, enabled: v === "on" } })}
        />
        <Choice
          label={l.limit}
          value={String(s.recording.maxGigabytes)}
          options={RECORDING_LIMITS.map((g) => [String(g), `${g} ${l.gigabytes}`] as const)}
          onChange={(v) =>
            updateSettings({ recording: { ...s.recording, maxGigabytes: Number(v) } })
          }
        />
        <p className="dim">{l.recordingNote}</p>
      </fieldset>
      <fieldset>
        <legend>{l.sources}</legend>
        <Contact />
      </fieldset>
      <Shortcuts />
    </>
  );
}

export const module: PanelModule = { code: "REGLAGES", aliases: ["SETTINGS"], Panel };
