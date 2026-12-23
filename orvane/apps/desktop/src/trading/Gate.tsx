import type { ReactNode } from "react";
import { backend } from "../backend";
import { tr as translate, type Text } from "../screens/model";
import { useApp, useT } from "../state";
import type { Account } from "./desk";

const SIMULATED: Text = "COMPTE SIMULÉ · aucun ordre réel|SIMULATED ACCOUNT · no real order";
const REPLAYED: Text = "COMPTE DU REPLAY · aucun ordre réel|REPLAY ACCOUNT · no real order";

/** Étiquette d'origine et attente communes aux écrans du compte simulé. */
export function useGate(account: Account | null): { live: ReactNode; waiting?: ReactNode } {
  const t = useT();
  const language = useApp((s) => s.settings.language);
  const tr = (text: Text) => translate(text, language);
  const live = (
    <span className="quality" data-quality={account?.error ? "interrupted" : "estimated"}>
      {account?.error
        ? `${t.quality.interrupted} · ${account.error}`
        : tr(account?.desk.isReplayed ? REPLAYED : SIMULATED)}
    </span>
  );
  if (account) return { live };
  return {
    live,
    waiting: backend.engine ? (
      <span>{t.market.connecting(tr("Compte simulé|Simulated account"))}</span>
    ) : (
      <>
        <strong>{t.market.notConnected}</strong>
        <span>{t.market.required(tr("Moteur d'Orvane|Orvane engine"))}</span>
        <span>{t.market.desktopOnly}</span>
      </>
    ),
  };
}
