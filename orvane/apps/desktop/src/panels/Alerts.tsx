import { useState } from "react";
import { Capture } from "../alerts/Capture";
import {
  COMPARES,
  fresh,
  gapOf,
  LIVES,
  MEASURES,
  measuresOf,
  MOST_CONDITIONS,
  outcomes,
  phrase,
  priceDigits,
  propose,
  REPEATS,
  settingsOf,
  STATES,
  type Alert,
  type Compare,
  type Condition,
  type Tested,
  type Watched,
} from "../alerts/model";
import { ring } from "../alerts/sound";
import { deleteAlert, notificationState, saveAlert, useAlerts } from "../alerts/watch";
import { backend } from "../backend";
import { NumberInput } from "../calc/Fields";
import { formatTime } from "../format";
import { errorText } from "../i18n";
import { Frame, useDesk } from "../macro/Frame";
import { History } from "../macro/History";
import { DAY_MS } from "../macro/math";
import { INTERVALS, MINUTES } from "../market/instruments";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { useQuotes } from "../pairs/quotes";
import { shortOf } from "../pairs/registry";
import { SymbolPick } from "../pairs/SymbolPick";
import { venueOf } from "../pairs/venue";
import { facts, table, tr as translate, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";
import { useT } from "../state";

const HOUR_MS = 3_600_000;
const NORMAL = { tab: 0, chosen: 0 };
const NOTE: Text =
  "Le moteur relit les alertes deux fois par seconde tant qu'Orvane tourne, même si cet écran est fermé. Arrêté, il ne surveille rien. Une alerte peut suivre plusieurs marchés et plusieurs périodes.|The engine reads alerts twice a second while Orvane runs, even with this screen closed. Stopped, it watches nothing. One alert can follow several markets and several intervals.";

interface Draft extends Alert {
  /** Durée de vie, en heures ; -1 : la fin déjà enregistrée. */
  life: number;
}
const blank = (symbol = "BTCUSDT"): Draft => ({
  id: 0,
  name: "",
  enabled: true,
  all: true,
  conditions: [fresh(symbol)],
  repeat: null,
  expires: null,
  sound: true,
  desktop: false,
  life: 0,
});
const change = <T,>(list: readonly T[], at: number, part: Partial<T>): T[] =>
  list.map((x, i) => (i === at ? { ...x, ...part } : x));

/** Dernier cours de chaque marché, pour proposer un seuil. */
function usePrices(symbols: readonly string[]) {
  const venues = new Set(symbols.map(venueOf));
  const boards = {
    binance: useQuotes(venues.has("binance") ? "binance" : null),
    okx: useQuotes(venues.has("okx") ? "okx" : null),
    hyperliquid: useQuotes(venues.has("hyperliquid") ? "hyperliquid" : null),
  };
  return (symbol: string) => boards[venueOf(symbol)].quotes.get(symbol)?.last ?? null;
}

function Conditions(props: {
  conditions: Condition[];
  now: (c: Condition, i: number) => number | null;
  onChange: (list: Condition[]) => void;
  tr: (t: Text) => string;
  number: (v: number | null, digits: number) => string;
}) {
  const { conditions, tr, number } = props;
  const set = (i: number, part: Partial<Condition>) => props.onChange(change(conditions, i, part));
  return (
    <div className="rules">
      {conditions.map((c, i) => {
        const m = MEASURES[c.measure];
        const now = props.now(c, i);
        const digits = m.digits < 0 ? priceDigits(now ?? c.value) : m.digits;
        const rank = conditions.length > 1 ? ` ${i + 1}` : "";
        return (
          <span key={i} className="rule">
            {c.measure !== "fed" && (
              <SymbolPick
                label={`${tr("Marché|Market")}${rank}`}
                value={c.symbol}
                onChange={(symbol) => {
                  const kept = measuresOf(symbol).includes(c.measure) ? c.measure : "price";
                  // Un cours n'a de sens que pour son marché.
                  if (kept === "price") set(i, { ...fresh(symbol), compare: c.compare });
                  else set(i, { symbol });
                }}
              />
            )}
            <Pick
              label={`${tr("Mesure|Measure")}${rank}`}
              value={c.measure}
              options={measuresOf(c.symbol).map((id) => [id, tr(MEASURES[id].name)] as const)}
              onChange={(measure) => set(i, { ...fresh(c.symbol, measure), interval: c.interval })}
            />
            {m.interval && (
              <Pick
                label={`${tr("Période|Interval")}${rank}`}
                value={c.interval}
                options={INTERVALS.map((id) => [id, id] as const)}
                onChange={(interval) => set(i, { interval })}
              />
            )}
            <Pick
              label={`${tr("Comparaison|Comparison")}${rank}`}
              value={c.compare}
              options={(Object.keys(COMPARES) as Compare[]).map((id) => [id, tr(COMPARES[id])])}
              onChange={(compare) => set(i, { compare })}
            />
            <NumberInput
              label={`${tr("Seuil|Threshold")}${rank}`}
              value={c.value}
              onChange={(value) => set(i, { value })}
            />
            {m.unit && <span>{tr(m.unit)}</span>}
            {now !== null && (
              <small className="dim">
                {tr("à présent|now")} {number(now, digits)}
              </small>
            )}
            {conditions.length > 1 && (
              <button
                aria-label={`${tr("Retirer la condition|Remove condition")} ${i + 1}`}
                onClick={() => props.onChange(conditions.filter((_, k) => k !== i))}
              >
                ×
              </button>
            )}
          </span>
        );
      })}
      {conditions.length < MOST_CONDITIONS && (
        <button
          onClick={() => props.onChange([...conditions, fresh(conditions.at(-1)!.symbol, "rsi")])}
        >
          {tr("+ Ajouter une condition|+ Add a condition")}
        </button>
      )}
    </div>
  );
}

function Trial(props: { result: Tested; alert: Alert; desk: Desk; onClose: () => void }) {
  const { result, alert } = props;
  const { tr, number, signed, settings } = props.desk;
  const { closes, hits } = result;
  const after = outcomes(hits);
  const symbol = alert.conditions[0]!.symbol;
  const said = (k: number) => {
    const { mean, rises, count } = after[k]!;
    return mean === null
      ? null
      : `${signed(mean)} %, ${number(rises * 100, 0)} % ${tr("de hausses|rises")} (${count})`;
  };
  const blind = result.blind.map((i) => tr(MEASURES[alert.conditions[i]!.measure].name));
  const impossible = alert.all && blind.length > 0;
  const minutes = MINUTES[INTERVALS.indexOf(result.interval)]!;
  const series = {
    key: symbol,
    days: closes.map(([ms]) => ms / DAY_MS),
    values: closes.map(([, close]) => close),
  };
  const digits = priceDigits(closes.at(-1)?.[1] ?? 0);
  return (
    <>
      <Line fixed>
        <Put
          block={facts(
            "Essai sur le passé|Trial on the past",
            "Déclenchements|Triggers:n0;Du|From:t;Au|To:t;Barres|Bars:t;1 h après|1h later:t;4 h après|4h later:t;1 jour après|1 day later:t",
          )}
          data={{
            type: "facts",
            values: [
              impossible || !closes.length ? null : hits.length,
              result.fromMs ? formatTime(result.fromMs, settings, "date") : null,
              result.toMs ? formatTime(result.toMs, settings, "date") : null,
              result.interval,
              said(0),
              said(1),
              said(2),
            ],
          }}
        />
      </Line>
      <Line weight={3} stack>
        <Section
          width={3}
          title={`${shortOf(symbol)}, ${tr("clôtures et déclenchements|closes and triggers")}`}
        >
          {closes.length > 1 ? (
            <History
              title="Essai sur le passé|Trial on the past"
              curves={[{ name: shortOf(symbol), series }]}
              from={series.days[0]!}
              to={series.days.at(-1)!}
              digits={digits}
              dots={hits.map((h) => ({ day: h.ms / DAY_MS, value: h.price }))}
              hours
              grain={1440 / Math.min(60, minutes)}
            />
          ) : (
            <p className="prose">
              {tr(
                "Aucune barre reçue pour ce marché : l'essai n'a rien parcouru.|No bar received for this market: the trial covered nothing.",
              )}
            </p>
          )}
        </Section>
        <Put
          width={2}
          block={table(
            "Chaque déclenchement|Each trigger",
            `Heure|Time:t;Cours|Price:n${digits};1 h|1h:p2;4 h|4h:p2;1 jour|1 day:p2`,
          )}
          data={{
            type: "table",
            rows: [...hits]
              .reverse()
              .map((h): Cell[] => [
                `${formatTime(h.ms, settings, "date")} ${formatTime(h.ms, settings, "minute")}`,
                h.price,
                ...h.after,
              ]),
          }}
        />
      </Line>
      <Line fixed>
        <Section fixed title="Lire cet essai|Reading this trial">
          <div className="prose">
            {blind.length > 0 && (
              <p>
                {tr("Sans passé|Without a past")} : {blind.join(", ")}.{" "}
                {impossible
                  ? tr(
                      "Toutes les conditions étant demandées à la fois, l'essai ne peut rien dire.|As all conditions are required together, the trial cannot tell anything.",
                    )
                  : tr(
                      "Les déclenchements dus à ces conditions manquent.|Triggers due to these conditions are missing.",
                    )}
              </p>
            )}
            <p>
              {tr(
                "Chaque barre est jugée à sa clôture ; pour un cours, le plus haut et le plus bas comptent. Frais et glissement ne sont pas comptés. Une moyenne sur quelques cas ne prédit rien.|Each bar is judged at its close; for a price, the high and the low count. Fees and slippage are not included. An average over a few cases predicts nothing.",
              )}
            </p>
            <p>
              <button onClick={props.onClose}>{tr("Fermer l'essai|Close the trial")}</button>
            </p>
          </div>
        </Section>
      </Line>
    </>
  );
}

type Desk = ReturnType<typeof useDesk<typeof NORMAL>>;

function Alerts(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { tab: [0] });
  const { tr, settings } = desk;
  const t = useT();
  const { list, fired, error } = useAlerts();
  const [draft, setDraft] = useState<Draft>(blank);
  const [trial, setTrial] = useState<{ alert: Alert; result: Tested } | null>(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [permission, setPermission] = useState(notificationState);
  const price = usePrices(draft.conditions.map((c) => c.symbol));
  const known = list?.find((a) => a.id === draft.id);
  const number = (v: number | null | undefined, digits: number) => desk.number(v, digits);
  const say = (c: Condition) => phrase(c, tr, number);
  const set = (part: Partial<Draft>) => {
    setDraft({ ...draft, ...part });
    setRefused(null);
  };
  const conditions = draft.conditions.map((c) =>
    c.measure === "price" && c.value === 0
      ? { ...c, value: propose(price(c.symbol) ?? 0, c.compare) }
      : c,
  );
  const wanted = (): Alert => {
    const { life, ...alert } = draft;
    const joint = draft.all ? tr(" et | and ") : tr(" ou | or ");
    return {
      ...alert,
      conditions,
      name: draft.name.trim() || conditions.map(say).join(joint).slice(0, 80),
      expires: life < 0 ? draft.expires : life ? Date.now() + life * HOUR_MS : null,
    };
  };
  const act = (what: () => Promise<void>) => {
    setBusy(true);
    setRefused(null);
    what()
      .catch((e: unknown) => setRefused(errorText(t, e)))
      .finally(() => setBusy(false));
  };
  const edit = (a: Watched) => {
    setDraft({ ...settingsOf(a), enabled: true, life: a.expires === null ? 0 : -1 });
    setRefused(null);
  };
  const chosen =
    fired.find((f) => f.id === desk.params.chosen) ?? fired.findLast((f) => f.bars.length > 0);
  const when = (ms: number) =>
    `${formatTime(ms, settings, "day")} ${formatTime(ms, settings, "second")}`;
  return (
    <Frame
      desk={desk}
      note={NOTE}
      sources={[]}
      needed={[]}
      live={
        <span className="quality" data-quality={error ? "interrupted" : "live"}>
          {error
            ? `${t.quality.interrupted} · ${error}`
            : backend.testData
              ? "TEST"
              : tr("Moteur d'Orvane|Orvane engine")}
        </span>
      }
      {...(!backend.engine && {
        waiting: (
          <>
            <strong>{t.market.notConnected}</strong>
            <span>{t.market.required(tr("Moteur d'Orvane|Orvane engine"))}</span>
            <span>{t.market.desktopOnly}</span>
          </>
        ),
      })}
    >
      <Line fixed>
        <Section
          fixed
          title={
            draft.id
              ? `${tr("Modifier|Edit")} : ${known?.name ?? draft.name}`
              : "Nouvelle alerte|New alert"
          }
        >
          <Conditions
            conditions={conditions}
            now={(c, i) =>
              c.measure === "price"
                ? price(c.symbol)
                : known && JSON.stringify(known.conditions[i]) === JSON.stringify(c)
                  ? (known.values[i] ?? null)
                  : null
            }
            onChange={(next) => set({ conditions: next })}
            tr={tr}
            number={number}
          />
          <div className="tools">
            {draft.conditions.length > 1 && (
              <span className="segments">
                <button aria-pressed={draft.all} onClick={() => set({ all: true })}>
                  {tr("Toutes à la fois|All together")}
                </button>
                <button aria-pressed={!draft.all} onClick={() => set({ all: false })}>
                  {tr("Une seule suffit|Any of them")}
                </button>
              </span>
            )}
            <input
              className="wide"
              value={draft.name}
              maxLength={80}
              placeholder={tr("Nom de l'alerte (facultatif)|Alert name (optional)")}
              aria-label={tr("Nom de l'alerte|Alert name")}
              onChange={(e) => set({ name: e.target.value })}
            />
            <Pick
              label={tr("Répétition|Repeat")}
              value={draft.repeat ?? 0}
              options={REPEATS.map(([v, name]) => [v ?? 0, tr(name)] as const)}
              onChange={(v) => set({ repeat: v || null })}
            />
            <Pick
              label={tr("Fin|End")}
              value={draft.life}
              options={[
                ...(draft.expires !== null
                  ? [[-1, `${tr("Finit le|Expires")} ${when(draft.expires)}`] as const]
                  : []),
                ...LIVES.map(([v, name]) => [v, tr(name)] as const),
              ]}
              onChange={(life) => set({ life })}
            />
            <button
              className="toggle"
              aria-pressed={draft.sound}
              onClick={() => {
                if (!draft.sound) ring();
                set({ sound: !draft.sound });
              }}
            >
              {tr("Son|Sound")}
            </button>
            <button
              className="toggle"
              aria-pressed={draft.desktop}
              onClick={() => {
                set({ desktop: !draft.desktop });
                if (!draft.desktop && notificationState() === "default")
                  void Notification.requestPermission().then(setPermission);
              }}
            >
              {tr("Notification du système|System notification")}
            </button>
            <button
              disabled={busy}
              onClick={() =>
                act(async () => {
                  const alert = wanted();
                  setTrial({ alert, result: await backend.testAlert(alert) });
                })
              }
            >
              {tr("Essayer sur le passé|Try on the past")}
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await saveAlert(wanted());
                  setDraft(blank(draft.conditions[0]!.symbol));
                })
              }
            >
              {draft.id ? tr("Enregistrer|Save") : tr("Créer l'alerte|Create alert")}
            </button>
            {draft.id > 0 && (
              <button onClick={() => setDraft(blank())}>{tr("Annuler|Cancel")}</button>
            )}
          </div>
          {refused && (
            <p className="prose bad" role="alert">
              {refused}
            </p>
          )}
          {draft.desktop && permission !== "granted" && permission !== "default" && (
            <p className="prose bad">
              {permission === "absent"
                ? tr(
                    "Ce navigateur ne permet pas les notifications à cette adresse : il faut localhost ou une adresse en https.|This browser does not allow notifications at this address: it needs localhost or an https address.",
                  )
                : tr(
                    "Les notifications sont refusées dans le navigateur. Autorise-les pour cette adresse, dans ses réglages.|Notifications are blocked in the browser. Allow them for this address in its settings.",
                  )}
            </p>
          )}
        </Section>
      </Line>
      {trial && <Trial {...trial} desk={desk} onClose={() => setTrial(null)} />}
      <Line weight={3}>
        <Section title={`${tr("Alertes|Alerts")}, ${list?.length ?? 0}`}>
          <div className="scroll">
            <table className="data alerts">
              <thead>
                <tr>
                  {[
                    "État|State",
                    "Nom|Name",
                    "Conditions, valeur à présent|Conditions, current value",
                    "Répétition|Repeat",
                    "Fin|End",
                    "Déclenchée|Triggered",
                    "Prévient par|Tells by",
                    "",
                  ].map((h) => (
                    <th key={h} className="head">
                      {tr(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list?.map((a) => (
                  <tr key={a.id} data-state={a.state} aria-selected={a.id === draft.id}>
                    <td>
                      <i className="lamp" aria-hidden="true" />
                      {tr(STATES[a.state])}
                    </td>
                    <td>
                      <b>{a.name}</b>
                    </td>
                    <td>
                      {a.conditions.map((c, i) => {
                        const value = a.values[i] ?? null;
                        const { digits, unit } = MEASURES[c.measure];
                        const gap = gapOf(c, value);
                        return (
                          <span key={i} className="condition" data-met={a.met[i] ?? false}>
                            {i > 0 && <em>{a.all ? tr("et|and") : tr("ou|or")}</em>}
                            {say(c)}
                            {a.state === "watching" && (
                              <small>
                                {value === null
                                  ? tr("pas encore lue|not read yet")
                                  : `${number(value, digits < 0 ? priceDigits(value) : digits)} ${tr(unit)}`}
                                {gap !== null && `, ${desk.signed(gap)} %`}
                              </small>
                            )}
                          </span>
                        );
                      })}
                    </td>
                    <td>{tr(REPEATS.find(([v]) => v === a.repeat)?.[1] ?? `${a.repeat} min`)}</td>
                    <td>{a.expires === null ? "–" : when(a.expires)}</td>
                    <td>{a.firedMs === null ? "–" : when(a.firedMs)}</td>
                    <td>
                      {[
                        tr("l'écran|the screen"),
                        a.sound && tr("un son|a sound"),
                        a.desktop && tr("le système|the system"),
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </td>
                    <td className="actions">
                      <button
                        disabled={busy || a.state === "expired"}
                        onClick={() =>
                          act(async () => {
                            const enabled = a.state !== "watching";
                            await saveAlert({ ...settingsOf(a), enabled });
                          })
                        }
                      >
                        {a.state === "watching" ? tr("Pause") : tr("Relancer|Restart")}
                      </button>
                      <button onClick={() => edit(a)}>{tr("Modifier|Edit")}</button>
                      <button
                        disabled={busy}
                        onClick={() =>
                          act(async () => {
                            await deleteAlert(a.id);
                            if (draft.id === a.id) setDraft(blank());
                          })
                        }
                      >
                        {tr("Supprimer|Delete")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list?.length === 0 && (
              <p className="dim hollow">
                {tr(
                  "Aucune alerte. Compose la première au-dessus : un marché, une mesure, un seuil.|No alert. Build the first one above: a market, a measure, a threshold.",
                )}
              </p>
            )}
          </div>
        </Section>
      </Line>
      <Line weight={3} stack>
        <Put
          width={3}
          block={table(
            "Déclenchements|Triggers",
            "Heure|Time:t;Alerte|Alert:cut@16;Marché|Market;Cours|Price:t;15 min après|15 min later:p2;Valeurs|Values:cut@0",
          )}
          data={{
            type: "table",
            rows: [...fired].reverse().map((f): Cell[] => {
              const symbol = f.conditions.find((c) => c.measure !== "fed")?.symbol;
              const values = f.conditions.map((c, i) => {
                const v = f.values[i] ?? null;
                const { digits, name, unit } = MEASURES[c.measure];
                return `${tr(name)} ${number(v, digits < 0 ? priceDigits(v ?? 0) : digits)} ${tr(unit)}`.trim();
              });
              return [
                when(f.ms),
                f.name,
                symbol ? shortOf(symbol) : null,
                f.price === null ? null : number(f.price, priceDigits(f.price)),
                f.later,
                values.join(" · "),
                f.id,
              ];
            }),
          }}
          pick={{
            is: (r) => r.at(-1) === chosen?.id,
            on: (r) => desk.change({ chosen: r.at(-1) as number }),
          }}
        />
        <Section
          width={2}
          title={
            chosen
              ? `${chosen.name}, ${when(chosen.ms)}, ${chosen.interval}`
              : "Au moment du déclenchement|At the trigger"
          }
        >
          {chosen ? (
            <Capture fired={chosen} />
          ) : (
            <p className="dim hollow">
              {translate(
                "Les barres qui précèdent un déclenchement s'affichent ici.|The bars before a trigger show here.",
                settings.language,
              )}
            </p>
          )}
        </Section>
      </Line>
    </Frame>
  );
}

export const modules: PanelModule[] = [
  { code: "ALERTES", aliases: ["ALERTS", "ALERTE"], Panel: Alerts, flush: true },
];
