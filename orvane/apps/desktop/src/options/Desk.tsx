import { useEffect, useState, type ReactNode } from "react";
import { backend } from "../backend";
import { saveParams } from "../dock";
import { formatTime } from "../format";
import { Pick } from "../market/MarketPanel";
import { useApp, useT } from "../state";
import { useTr } from "../screens/useTr";
import { DEALERS, type Dealers } from "./math";
import { CURRENCIES, quality, useFailure, type Answers, type Currency, type Kind } from "./source";
import type { Filter } from "./flow";

export const PROVIDER = "Deribit";

/** Réglages des écrans d'options ; chacun n'utilise que ceux qu'il montre. */
export interface OptionParams extends Filter {
  currency: Currency;
  tab: number;
  /** Échéance choisie, en ms ; 0 : toutes, ou la première. */
  expiry: number;
  dealers: Dealers;
  /** Écart au prix du dernier prix d'exercice montré, en %. */
  span: number;
  /** Prix visé, en dollars ; 0 : le prix actuel. */
  target: number;
}
export const SPANS = [5, 10, 20, 35, 60] as const;
export const LEASTS = [0, 1_000, 10_000, 50_000, 100_000, 500_000] as const;
export const WITHINS = [0, 1, 7, 30, 90] as const;
export const ORIGINS = ["all", "block", "combo", "burst", "single", "liquidation"] as const;
const DEFAULTS: OptionParams = {
  currency: "BTC",
  tab: 0,
  expiry: 0,
  dealers: "classic",
  span: 20,
  target: 0,
  origin: "all",
  type: "all",
  side: "all",
  within: 0,
  least: 1_000,
};
const ALLOWED: { [K in keyof OptionParams]?: readonly unknown[] } = {
  currency: CURRENCIES,
  dealers: DEALERS,
  span: SPANS,
  origin: ORIGINS,
  type: ["all", "call", "put"],
  side: ["all", "bought", "sold"],
  within: WITHINS,
  least: LEASTS,
};
export function parseOptionParams(raw: unknown): OptionParams {
  const out: Record<string, unknown> = { ...DEFAULTS };
  const given = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  for (const key of Object.keys(DEFAULTS) as (keyof OptionParams)[]) {
    const v = given[key];
    const allowed = ALLOWED[key];
    if (allowed ? allowed.includes(v) : typeof v === "number" && Number.isFinite(v) && v >= 0)
      out[key] = v;
  }
  return out as unknown as OptionParams;
}
export type Change = (change: Partial<OptionParams>) => void;

type Read = { [K in Kind]?: Answers[K] | null };
function useQuality(read: Read) {
  const answers = (Object.keys(read) as Kind[]).map((kind) => ({
    kind,
    value: read[kind] ?? null,
  }));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return quality(answers, Math.max(now, ...answers.map((a) => a.value?.receivedMs ?? 0)));
}
/** Écrite à part : l'heure avance sans redessiner l'écran. */
function Tag({ read, estimated }: { read: Read; estimated: boolean }) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const state = useQuality(read);
  if (state.quality === "none") return <span className="quality" data-quality="none" />;
  const shown = state.quality === "live" && estimated ? "estimated" : state.quality;
  return (
    <span className="quality" data-quality={shown} title={state.error ?? undefined}>
      {t.quality[shown]} · {backend.testData ? "TEST" : PROVIDER} ·{" "}
      {formatTime(state.updatedMs, settings)}
    </span>
  );
}

function Failure(props: { kind: Kind; currency: Currency }) {
  return <span>{useFailure(props.kind, props.currency)}</span>;
}

export function Desk(props: {
  id: string;
  params: OptionParams;
  read: Read;
  tabs: readonly string[];
  controls?: ReactNode;
  /** Hypothèse ou méthode à connaître pour lire l'écran. */
  note?: string;
  /** Les valeurs reposent sur une hypothèse, pas sur une mesure. */
  estimated?: boolean;
  /** L'écran montre ou utilise les positions ouvertes, que Deribit publie en retard. */
  positions?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  const tr = useTr();
  const { id, params, read, tabs } = props;
  const change: Change = (c) => saveParams(id, { ...params, ...c });
  const ready = Object.values(read).every((v) => v !== null);
  return (
    <div className="screen">
      <div className="tools">
        <Pick
          label={tr("Sous-jacent|Underlying")}
          value={params.currency}
          options={CURRENCIES.map((c) => [c, c] as const)}
          onChange={(currency) => change({ currency, expiry: 0, target: 0 })}
        />
        {tabs.length > 1 && (
          <span className="segments" role="tablist">
            {tabs.map((name, i) => (
              <button
                key={name}
                role="tab"
                aria-selected={i === params.tab}
                aria-pressed={i === params.tab}
                onClick={() => change({ tab: i })}
              >
                {tr(name)}
              </button>
            ))}
          </span>
        )}
        {props.controls}
        <Tag read={read} estimated={props.estimated ?? false} />
        {props.positions && (
          <span
            className="quality"
            data-quality="delayed"
            title={tr(
              "Deribit publie toujours les positions ouvertes avec 8 heures de retard.|Deribit always publishes open interest 8 hours late.",
            )}
          >
            {t.quality.delayed} · {tr("positions d'il y a 8 h|open interest from 8 h ago")}
          </span>
        )}
      </div>
      {props.note && (
        <p className="needs" title={tr(props.note)}>
          {tr(props.note)}
        </p>
      )}
      {ready ? (
        <div className="blocks">{props.children}</div>
      ) : (
        <div className="surface">
          <div className="missing">
            {backend.engine ? (
              <>
                <span>{t.market.connecting(PROVIDER)}</span>
                {(Object.keys(read) as Kind[]).map((kind) => (
                  <Failure key={kind} kind={kind} currency={params.currency} />
                ))}
              </>
            ) : (
              <>
                <strong>{t.market.notConnected}</strong>
                <span>{t.market.required(PROVIDER)}</span>
                <span>{t.market.desktopOnly}</span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
