import { useState, type ReactNode } from "react";
import { NumberInput } from "../calc/Fields";
import { formatNumber } from "../format";
import { errorText } from "../i18n";
import { useStatus } from "../market/status";
import { unitOf } from "../pairs/registry";
import { useBook } from "../pairs/useBook";
import { tr as translate, type Text } from "../screens/model";
import { useApp, useT } from "../state";
import type { Account } from "./desk";
import { feeOf, KINDS, newKey, sizeOf, type NewOrder, type Side } from "./model";
import { outlook, price, type Level, type Plan } from "./plan";
import { setPrefs, sizingOf, usePrefs } from "./prefs";

const PLAN: Plan = {
  side: "buy",
  kind: "market",
  limit: 0,
  stop: 0,
  trail: 1,
  guard: { unit: "percent", value: 1 },
  follows: false,
  breakEven: 0,
  targets: [],
  postOnly: false,
  reduceOnly: false,
};
const PLAN_KINDS = ["market", "limit", "stop", "stopLimit", "trailing", "oco"] as const;
const KIND_NAMES: Record<Plan["kind"], Text> = { ...KINDS, oco: "OCO" };
const HINTS: Partial<Record<Plan["kind"], Text>> = {
  stop: "Part au marché quand le cours touche le prix du stop.|Sent at market when the price touches the stop.",
  stopLimit:
    "Devient un ordre limite quand le cours touche le stop : il peut ne pas s'exécuter.|Becomes a limit order when the price touches the stop: it may not fill.",
  trailing:
    "Le stop suit le cours à cette distance, sans jamais reculer.|The stop follows the price at this distance, and never moves back.",
  oco: "Une limite et un stop de même sens : le premier exécuté annule l'autre.|A limit and a stop on the same side: the first filled cancels the other.",
};
const MODES = {
  qty: "Quantité|Quantity",
  amount: "Montant|Amount",
  risk: "Risque|Risk",
} satisfies Record<string, Text>;

function Row(props: { name: string; children: ReactNode; note?: ReactNode }) {
  return (
    <div className="order-row">
      <span>{props.name}</span>
      {props.children}
      {props.note !== undefined && <small>{props.note}</small>}
    </div>
  );
}

/** Saisie d'un ordre pour le compte simulé. */
export function OrderForm({ symbol, account }: { symbol: string; account: Account }) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const tr = (text: Text) => translate(text, settings.language);
  const prefs = usePrefs();
  const book = useBook(symbol);
  const info = useStatus((s) => s.status?.markets.find((m) => m.symbol === symbol));
  const [plan, setPlan] = useState<Plan>(PLAN);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const set = (part: Partial<Plan>) => {
    setPlan({ ...plan, ...part });
    setRefused(null);
  };
  const { side, kind } = plan;
  const digits = info?.priceDecimals ?? 2;
  const tick = info?.priceStep ?? 0.01;
  const write = (v: number | null | undefined, d = digits) =>
    v === null || v === undefined ? "–" : formatNumber(v, settings, d);
  const best = book ? (side === "buy" ? book.ask : book.bid) : null;
  const priced = best === null ? null : price(plan, best, tick);
  const fee = feeOf(account.settings, symbol);
  const sizing = sizingOf(prefs, symbol);
  const qty = priced
    ? sizeOf(sizing, {
        price: priced.entry,
        stop: priced.exits?.stop ?? null,
        equity: account.equity,
        step: info?.qtyStep ?? 1e-5,
        fee,
      })
    : null;
  const unit = unitOf(symbol);
  const amount = (v: number | null) => (v === null ? "–" : `${formatNumber(v, settings, 2)} $`);
  const seen = priced && qty ? outlook(plan, priced, qty, fee) : null;
  const held = account.positions.find((p) => p.symbol === symbol);
  const wrong =
    priced?.exits &&
    ((priced.exits.stop !== null &&
      (side === "buy" ? priced.exits.stop >= priced.entry : priced.exits.stop <= priced.entry)) ||
      priced.exits.targets.some((x) =>
        side === "buy" ? x.price <= priced.entry : x.price >= priced.entry,
      ));
  const shares = plan.targets.reduce((n, x) => n + x.share, 0);

  const send = () => {
    if (!priced || !qty) return;
    const common = { symbol, side, qty, reduceOnly: plan.reduceOnly, origin: "ticket" as const };
    const { limit, stop, trail, exits } = priced;
    const orders: NewOrder[] =
      kind === "oco"
        ? [
            { ...common, key: newKey(), kind: "limit", limit },
            { ...common, key: newKey(), kind: "stop", stop },
          ]
        : [{ ...common, key: newKey(), kind, limit, stop, trail, exits, postOnly: plan.postOnly }];
    setBusy(true);
    setRefused(null);
    account.desk
      .act({ kind: "submit", orders, linked: kind === "oco" })
      .catch((e: unknown) => setRefused(errorText(t, e)))
      .finally(() => setBusy(false));
  };
  const field = (name: Text, value: number, onChange: (v: number) => void) => (
    <NumberInput label={tr(name)} value={value} min={0} onChange={onChange} />
  );
  const units = (l: Level, choices: readonly Level["unit"][], onChange: (l: Level) => void) => (
    <span className="segments">
      {choices.map((u) => (
        <button
          key={u}
          aria-pressed={l.unit === u}
          onClick={() => onChange({ unit: u, value: u === l.unit ? l.value : usual(u) })}
        >
          {{ percent: "%", price: tr("prix|price"), multiple: "R" }[u]}
        </button>
      ))}
    </span>
  );
  const usual = (u: Level["unit"]) =>
    u === "price" ? Number((priced?.entry ?? 0).toFixed(digits)) : u === "percent" ? 1 : 2;
  const sides: [Side, Text, number | undefined][] = [
    ["sell", "Vendre|Sell", book?.bid],
    ["buy", "Acheter|Buy", book?.ask],
  ];
  const canExit = kind !== "oco" && !plan.reduceOnly;
  return (
    <div className="order">
      <div className="order-sides">
        {sides.map(([s, name, at]) => (
          <button key={s} data-side={s} aria-pressed={s === side} onClick={() => set({ side: s })}>
            <span>{tr(name)}</span>
            <b>{write(at)}</b>
          </button>
        ))}
      </div>
      <span className="segments wrap" role="group" aria-label={tr("Type d'ordre|Order type")}>
        {PLAN_KINDS.map((k) => (
          <button key={k} aria-pressed={k === kind} onClick={() => set({ kind: k })}>
            {tr(KIND_NAMES[k])}
          </button>
        ))}
      </span>
      {HINTS[kind] && <p className="dim">{tr(HINTS[kind])}</p>}
      {priced?.limit !== null && priced?.limit !== undefined && (
        <Row name={tr("Prix limite|Limit price")}>
          {field("Prix limite|Limit price", priced.limit, (limit) => set({ limit }))}
        </Row>
      )}
      {priced?.stop !== null && priced?.stop !== undefined && (
        <Row name={tr("Prix du stop|Stop price")}>
          {field("Prix du stop|Stop price", priced.stop, (stop) => set({ stop }))}
        </Row>
      )}
      {kind === "trailing" && (
        <Row name={tr("Distance, %")} note={write(priced?.trail)}>
          {field("Distance, %", plan.trail, (trail) => set({ trail }))}
        </Row>
      )}
      <Row
        name={tr("Taille|Size")}
        note={qty === null ? undefined : `${write(qty, info?.qtyDecimals ?? 5)} ${unit}`}
      >
        <span className="segments">
          {(Object.keys(MODES) as (keyof typeof MODES)[]).map((m) => (
            <button key={m} aria-pressed={m === sizing.mode} onClick={() => setPrefs({ mode: m })}>
              {tr(MODES[m])}
            </button>
          ))}
        </span>
        {sizing.mode === "qty" ? (
          <NumberInput
            label={`${tr("Quantité|Quantity")}, ${unit}`}
            value={sizing.qty}
            min={0}
            onChange={(v) => setPrefs({ qty: { ...prefs.qty, [symbol]: v } })}
          />
        ) : sizing.mode === "amount" ? (
          <NumberInput
            label={tr("Montant, $|Amount, $")}
            value={sizing.amount}
            min={0}
            onChange={(v) => setPrefs({ amount: v })}
          />
        ) : (
          <NumberInput
            label={tr("Risque, % du capital|Risk, % of capital")}
            value={sizing.risk}
            min={0}
            onChange={(v) => setPrefs({ risk: v })}
          />
        )}
      </Row>
      {canExit && (
        <>
          <Row
            name={tr("Stop de protection|Protective stop")}
            note={plan.guard ? write(priced?.exits?.stop) : undefined}
          >
            <button
              className="toggle"
              aria-pressed={plan.guard !== null}
              onClick={() => set({ guard: plan.guard ? null : PLAN.guard })}
            >
              {plan.guard ? tr("Oui|Yes") : tr("Non|No")}
            </button>
            {plan.guard && (
              <>
                {field("Stop de protection|Protective stop", plan.guard.value, (value) =>
                  set({ guard: { ...plan.guard!, value } }),
                )}
                {units(plan.guard, ["percent", "price"], (guard) => set({ guard }))}
              </>
            )}
          </Row>
          {plan.guard && (
            <Row name={tr("Il avance|It moves")}>
              <button
                className="toggle"
                aria-pressed={plan.follows}
                onClick={() => set({ follows: !plan.follows })}
              >
                {tr("avec le cours|with the price")}
              </button>
              <button
                className="toggle"
                aria-pressed={plan.breakEven > 0}
                onClick={() => set({ breakEven: plan.breakEven ? 0 : 1 })}
              >
                {tr("à l'entrée après 1 R|to entry after 1 R")}
              </button>
            </Row>
          )}
          {plan.targets.map((target, i) => {
            const change = (part: Partial<Plan["targets"][number]>) =>
              set({
                targets: plan.targets.map((x, k) => (k === i ? { ...x, ...part } : x)),
              });
            return (
              <Row
                key={i}
                name={`${tr("Objectif|Target")} ${i + 1}`}
                note={write(priced?.exits?.targets[i]?.price)}
              >
                {field(`Objectif ${i + 1}|Target ${i + 1}`, target.value, (value) =>
                  change({ value }),
                )}
                {units(
                  target,
                  plan.guard ? ["multiple", "percent", "price"] : ["percent", "price"],
                  change,
                )}
                <NumberInput
                  label={`${tr("Part sortie|Share taken")} ${i + 1}, %`}
                  value={target.share}
                  percent
                  min={0}
                  onChange={(share) => change({ share })}
                />
                <span className="dim">%</span>
                <button
                  aria-label={`${tr("Retirer l'objectif|Remove target")} ${i + 1}`}
                  onClick={() => set({ targets: plan.targets.filter((_, k) => k !== i) })}
                >
                  ×
                </button>
              </Row>
            );
          })}
          {plan.targets.length < 3 && (
            <button
              className="order-more"
              onClick={() =>
                set({
                  targets: [
                    ...plan.targets,
                    {
                      unit: plan.guard ? "multiple" : "percent",
                      value: plan.targets.length + 2,
                      share: Number(Math.max(0, 1 - shares).toFixed(2)) || 0.25,
                    },
                  ],
                })
              }
            >
              {tr("+ Objectif de sortie|+ Exit target")}
            </button>
          )}
        </>
      )}
      <span className="toggles">
        {(kind === "limit" || kind === "stopLimit") && (
          <button
            className="toggle"
            aria-pressed={plan.postOnly}
            title={tr(
              "Refusé s'il devait s'exécuter dès son arrivée : les frais au repos sont garantis.|Refused if it would fill on arrival: resting fees are guaranteed.",
            )}
            onClick={() => set({ postOnly: !plan.postOnly })}
          >
            {tr("Passif seulement|Post only")}
          </button>
        )}
        <button
          className="toggle"
          aria-pressed={plan.reduceOnly}
          title={tr(
            "Ne fait que fermer une position, jamais en ouvrir une.|Only closes a position, never opens one.",
          )}
          onClick={() => set({ reduceOnly: !plan.reduceOnly })}
        >
          {tr("Réduire seulement|Reduce only")}
        </button>
      </span>
      <dl className="figures">
        {(
          [
            ["Montant|Amount", amount(seen?.amount ?? null)],
            ["Frais, aller-retour|Fees, round trip", amount(seen?.fees ?? null)],
            [
              "Perte au stop|Loss at stop",
              seen?.loss
                ? `${amount(seen.loss)} · ${formatNumber((seen.loss / account.equity) * 100, settings, 2)} %`
                : "–",
            ],
            ["Gain aux objectifs|Gain at targets", amount(seen?.gain ?? null)],
            ["Gain / perte|Gain / loss", seen?.ratio ? write(seen.ratio, 2) : "–"],
            ["Frais couverts à|Fees covered at", write(seen?.even)],
          ] as const
        ).map(([name, value]) => (
          <div key={name}>
            <dt>{tr(name)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {wrong && (
        <p className="bad">
          {tr(
            "Le stop doit être du côté de la perte, et les objectifs du côté du gain.|The stop must be on the losing side, and targets on the winning side.",
          )}
        </p>
      )}
      {shares > 1.0001 && canExit && (
        <p className="bad">
          {tr("Les objectifs sortent plus de 100 %.|Targets take out more than 100%.")}
        </p>
      )}
      {sizing.mode === "risk" && priced && !priced.exits?.stop && (
        <p className="bad">
          {tr(
            "Une taille par risque demande un stop de protection.|Sizing by risk needs a protective stop.",
          )}
        </p>
      )}
      <button
        className="order-send"
        data-side={side}
        disabled={busy || !qty || !priced || !!wrong || shares > 1.0001}
        onClick={send}
      >
        {side === "buy" ? tr("Acheter|Buy") : tr("Vendre|Sell")}{" "}
        {qty ? `${write(qty, info?.qtyDecimals ?? 5)} ${unit}` : ""}
        {held && plan.reduceOnly ? ` · ${tr("ferme|closes")}` : ""}
      </button>
      {refused && (
        <p className="bad" role="alert">
          {refused}
        </p>
      )}
    </div>
  );
}
