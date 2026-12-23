import { useState } from "react";
import { NumberInput } from "../calc/Fields";
import { errorText } from "../i18n";
import { tr as translate, type Text } from "../screens/model";
import { Line, Section } from "../screens/Screen";
import { useApp, useT } from "../state";
import type { Account } from "./desk";
import type { Action, Settings } from "./model";

const VENUES: Record<keyof Settings["fees"], Text> = {
  binance: "Binance, comptant|Binance, spot",
  okx: "OKX, perpétuels|OKX, perpetuals",
  hyperliquid: "Hyperliquid, cryptos|Hyperliquid, crypto",
  markets: "Hyperliquid, indices et matières|Hyperliquid, indices and goods",
};

/** Capital, frais, délai et limites du compte simulé. */
export function Rules({ account }: { account: Account }) {
  const t = useT();
  const language = useApp((s) => s.settings.language);
  const tr = (text: Text) => translate(text, language);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [asks, setAsks] = useState(false);
  const s = draft ?? account.settings;
  const set = (part: Partial<Settings>) => setDraft({ ...s, ...part });
  const limits = (part: Partial<Settings["limits"]>) => set({ limits: { ...s.limits, ...part } });
  const act = (action: Action) =>
    account.desk
      .act(action)
      .then(() => {
        setDraft(null);
        setRefused(null);
      })
      .catch((e: unknown) => setRefused(errorText(t, e)));
  const row = (name: Text, value: number, onChange: (v: number) => void, note?: Text) => (
    <tr key={name}>
      <td>{tr(name)}</td>
      <td>
        <NumberInput label={tr(name)} value={value} min={0} onChange={onChange} />
      </td>
      <td className="dim">{note && tr(note)}</td>
    </tr>
  );
  return (
    <>
      <Line weight={3} stack>
        <Section title="Compte et délai|Account and delay">
          <div className="scroll">
            <table className="data">
              <tbody>
                {row(
                  "Capital de départ, $|Starting capital, $",
                  s.capital,
                  (capital) => set({ capital }),
                  "Pris en compte à la prochaine remise à zéro|Used at the next reset",
                )}
                {row(
                  "Délai d'envoi, ms|Sending delay, ms",
                  s.latencyMs,
                  (latencyMs) => set({ latencyMs }),
                  "Entre ta demande et son arrivée à la bourse|Between your request and its arrival",
                )}
                {row(
                  "Intérêt d'une vente au comptant, % par an|Spot short interest, % per year",
                  s.borrow,
                  (borrow) => set({ borrow }),
                  "Une hypothèse : le taux réel dépend de la plateforme|An assumption: the real rate depends on the platform",
                )}
              </tbody>
            </table>
          </div>
        </Section>
        <Section title="Limites vérifiées avant chaque envoi|Limits checked before each order">
          <div className="scroll">
            <table className="data">
              <tbody>
                {row("Perte du jour, $|Daily loss, $", s.limits.dailyLoss, (dailyLoss) =>
                  limits({ dailyLoss }),
                )}
                <tr>
                  <td>{tr("À cette perte|At this loss")}</td>
                  <td colSpan={2}>
                    <span className="segments">
                      <button
                        aria-pressed={s.limits.closes}
                        onClick={() => limits({ closes: true })}
                      >
                        {tr("Tout fermer|Close everything")}
                      </button>
                      <button
                        aria-pressed={!s.limits.closes}
                        onClick={() => limits({ closes: false })}
                      >
                        {tr("Bloquer seulement|Only block")}
                      </button>
                    </span>
                  </td>
                </tr>
                {row("Ordre le plus gros, $|Largest order, $", s.limits.order, (order) =>
                  limits({ order }),
                )}
                {row(
                  "Exposition, × le capital|Exposure, × capital",
                  s.limits.exposure,
                  (exposure) => limits({ exposure }),
                )}
                {row("Ordres par seconde|Orders per second", s.limits.perSecond, (v) =>
                  limits({ perSecond: Math.round(v) }),
                )}
              </tbody>
            </table>
          </div>
        </Section>
        <Section title="Frais, % du montant|Fees, % of the amount">
          <div className="scroll">
            <table className="data">
              <thead>
                <tr>
                  {["Plateforme|Platform", "Au repos|Resting", "Immédiat|Immediate"].map((h) => (
                    <th key={h} className="head">
                      {tr(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(Object.keys(VENUES) as (keyof Settings["fees"])[]).map((v) => (
                  <tr key={v}>
                    <td>{tr(VENUES[v])}</td>
                    {(["maker", "taker"] as const).map((k) => (
                      <td key={k}>
                        <NumberInput
                          label={`${tr(VENUES[v])}, ${k === "maker" ? tr("au repos|resting") : tr("immédiat|immediate")}`}
                          value={s.fees[v][k]}
                          onChange={(value) =>
                            set({ fees: { ...s.fees, [v]: { ...s.fees[v], [k]: value } } })
                          }
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      </Line>
      <Line fixed>
        <Section fixed title="Appliquer|Apply">
          <div className="tools">
            <button
              className="primary"
              disabled={!draft}
              onClick={() => void act({ kind: "configure", settings: s })}
            >
              {tr("Enregistrer les réglages|Save settings")}
            </button>
            {draft && <button onClick={() => setDraft(null)}>{tr("Annuler|Cancel")}</button>}
            {asks ? (
              <>
                <span>
                  {tr(
                    "Positions, ordres et historique seront effacés.|Positions, orders and history will be erased.",
                  )}
                </span>
                <button
                  onClick={() => {
                    setAsks(false);
                    void act({ kind: "reset" });
                  }}
                >
                  {tr("Effacer et repartir|Erase and restart")}
                </button>
                <button onClick={() => setAsks(false)}>{tr("Garder|Keep")}</button>
              </>
            ) : (
              <button onClick={() => setAsks(true)}>
                {tr("Remettre le compte à zéro|Reset the account")}
              </button>
            )}
          </div>
          {refused && (
            <p className="prose bad" role="alert">
              {refused}
            </p>
          )}
        </Section>
      </Line>
    </>
  );
}
