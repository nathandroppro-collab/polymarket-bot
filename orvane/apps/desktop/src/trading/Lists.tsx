import { useState } from "react";
import { parseNumber } from "../calc/Fields";
import { formatNumber, formatTime } from "../format";
import { errorText } from "../i18n";
import { shortOf } from "../pairs/registry";
import { tr as translate, type Text } from "../screens/model";
import { useApp, useT } from "../state";
import type { Account } from "./desk";
import { KINDS, newKey, originText, SIDES, type Action, type Working } from "./model";

function useWords() {
  const settings = useApp((s) => s.settings);
  return {
    settings,
    tr: (text: Text) => translate(text, settings.language),
    number: (v: number | null | undefined, digits: number) =>
      v === null || v === undefined ? "–" : formatNumber(v, settings, digits),
  };
}
const inked = (v: number) => (v > 0.005 ? "up" : v < -0.005 ? "down" : "");
const plus = (v: number) => (v > 0 ? "+" : "");

/** Envoie une demande ; le refus du moteur s'affiche sous la liste. */
function useAct({ desk }: Account) {
  const t = useT();
  const [refused, setRefused] = useState<string | null>(null);
  const act = (action: Action) => {
    setRefused(null);
    desk.act(action).catch((e: unknown) => setRefused(errorText(t, e)));
  };
  const said = refused && (
    <p className="prose bad" role="alert">
      {refused}
    </p>
  );
  return { act, said };
}

/** Part d'une position que ses stops fermeraient, de 0 à 1. */
function guarded({ positions, orders }: Account, symbol: string): number {
  const held = positions.find((p) => p.symbol === symbol)?.qty ?? 0;
  const stops = orders.filter((o) => o.symbol === symbol && o.reduceOnly && o.stop !== null);
  const left = stops.reduce((sum, o) => sum + o.qty - o.filled, 0);
  return held ? Math.min(1, left / Math.abs(held)) : 0;
}

export function Positions(props: { account: Account; onPick: (symbol: string) => void }) {
  const { settings, tr, number } = useWords();
  const { act, said } = useAct(props.account);
  const list = props.account.positions;
  return (
    <>
      <div className="scroll">
        <table className="data">
          <thead>
            <tr>
              {[
                "Marché|Market",
                "Position",
                "Entrée|Entry",
                "Cours|Price",
                "Résultat, $|Result, $",
                "Stop",
                "%",
                "R",
                "Montant, $|Amount, $",
                "Depuis|Since",
              ].map((h, i) => (
                <th key={h} className={i > 0 && i < 9 ? "head num" : "head"}>
                  {tr(h)}
                </th>
              ))}
              <th className="head" />
              <th className="head pinned" />
            </tr>
          </thead>
          <tbody>
            {list.map((p) => {
              const share = p.entry ? (p.gain / (p.entry * Math.abs(p.qty))) * 100 : 0;
              const risk =
                p.firstStop === null ? 0 : Math.abs(p.entry - p.firstStop) * Math.abs(p.qty);
              const part = guarded(props.account, p.symbol);
              const close = (share: number) => (
                <button
                  key={share}
                  aria-label={`${tr("Fermer|Close")} ${share * 100} % ${shortOf(p.symbol)}`}
                  onClick={() => act({ kind: "close", key: newKey(), symbol: p.symbol, share })}
                >
                  {share === 1 ? tr("Fermer|Close") : `${share * 100} %`}
                </button>
              );
              return (
                <tr key={p.symbol} data-symbol={p.symbol}>
                  <td>
                    <button onClick={() => props.onPick(p.symbol)}>{shortOf(p.symbol)}</button>
                  </td>
                  <td className={`num ${p.qty > 0 ? "up" : "down"}`}>
                    {plus(p.qty)}
                    {number(p.qty, p.qtyDigits)}
                  </td>
                  <td className="num">{number(p.entry, p.priceDigits)}</td>
                  <td
                    className="num"
                    title={p.isCut ? tr("Dernier cours connu|Last known price") : ""}
                  >
                    {number(p.mark, p.priceDigits)}
                    {p.isCut && " ?"}
                  </td>
                  <td className={`num ${inked(p.gain)}`}>
                    {plus(p.gain)}
                    {number(p.gain, 2)}
                  </td>
                  <td className="num">
                    {number(p.stop, p.priceDigits)}
                    {p.stop !== null && part < 0.995 && (
                      <em
                        className="partial"
                        title={tr(
                          "Ce stop ne ferme qu'une partie de la position|This stop closes only part of the position",
                        )}
                      >
                        {" "}
                        {number(part * 100, 0)} %
                      </em>
                    )}
                  </td>
                  <td className={`num ${inked(share)}`}>
                    {plus(share)}
                    {number(share, 2)}
                  </td>
                  <td className={`num ${inked(p.gain)}`}>
                    {risk ? `${plus(p.gain)}${number(p.gain / risk, 2)}` : "–"}
                  </td>
                  <td className="num">{number(p.amount, 0)}</td>
                  <td>
                    {formatTime(p.openedMs, settings, "day")}{" "}
                    {formatTime(p.openedMs, settings, "minute")}
                  </td>
                  <td className="actions">
                    {[0.25, 0.5].map(close)}
                    <button
                      onClick={() => act({ kind: "reverse", key: newKey(), symbol: p.symbol })}
                    >
                      {tr("Inverser|Reverse")}
                    </button>
                    <button
                      disabled={p.stop === null}
                      title={tr(
                        "Ramène le stop au prix d'entrée|Moves the stop to the entry price",
                      )}
                      onClick={() => act({ kind: "breakEven", symbol: p.symbol })}
                    >
                      {tr("Stop à l'entrée|Stop to entry")}
                    </button>
                  </td>
                  <td className="actions pinned">{close(1)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!list.length && (
          <p className="dim hollow">{tr("Aucune position ouverte.|No open position.")}</p>
        )}
      </div>
      {said}
    </>
  );
}

/** Prix d'un ordre, modifiable sur place : Entrée valide, Échap annule. */
function PriceCell(props: { order: Working; onChange: (action: Action) => void }) {
  const { order: o } = props;
  const { tr, number } = useWords();
  const [text, setText] = useState<string | null>(null);
  const waits = o.kind !== "limit" && !o.triggered;
  const value = waits ? o.stop : o.limit;
  if (value === null) return "–";
  const done = () => {
    const v = text === null ? null : parseNumber(text);
    setText(null);
    if (v === null || v <= 0 || v === value) return;
    props.onChange({ kind: "change", id: o.id, ...(waits ? { stop: v } : { limit: v }) });
  };
  return (
    <input
      className="number"
      inputMode="decimal"
      aria-label={`${tr("Prix de l'ordre|Order price")} ${o.id}`}
      value={text ?? number(value, o.priceDigits)}
      onChange={(e) => setText(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setText(null);
      }}
    />
  );
}

const STAGES: Record<Working["stage"], Text> = {
  sent: "En route|On its way",
  working: "En attente|Working",
  changing: "Modification…|Changing…",
};
export function Orders({ account }: { account: Account }) {
  const { settings, tr, number } = useWords();
  const { act, said } = useAct(account);
  const { orders: list, positions: marks } = account;
  return (
    <>
      <div className="scroll">
        <table className="data">
          <thead>
            <tr>
              {[
                "Marché|Market",
                "Sens|Side",
                "Type",
                "Reste|Left",
                "Prix|Price",
                "Devant lui|Ahead",
                "Lié|Linked",
                "Sorties prévues|Planned exits",
                "Origine|Origin",
                "État|State",
                "Envoyé|Sent",
              ].map((h, i) => (
                <th key={h} className={i > 2 && i < 6 ? "head num" : "head"}>
                  {tr(h)}
                </th>
              ))}
              <th className="head pinned" />
            </tr>
          </thead>
          <tbody>
            {list.map((o) => {
              const role =
                o.role === "target"
                  ? "Objectif|Target"
                  : o.role === "protection"
                    ? "Protection"
                    : KINDS[o.kind];
              const held = marks.some((p) => p.symbol === o.symbol);
              return (
                <tr key={o.id} data-order={o.id}>
                  <td>{shortOf(o.symbol)}</td>
                  <td className={o.side === "buy" ? "up" : "down"}>{tr(SIDES[o.side])}</td>
                  <td>
                    {tr(role)}
                    {o.trail !== null && ` ${number(o.trail, o.priceDigits)}`}
                  </td>
                  <td className="num">{number(o.qty - o.filled, o.qtyDigits)}</td>
                  <td className="num">
                    <PriceCell order={o} onChange={act} />
                  </td>
                  <td className="num">{o.ahead === null ? "–" : number(o.ahead, o.qtyDigits)}</td>
                  <td>{o.group !== null && (held || o.role === "plain") ? `#${o.group}` : "–"}</td>
                  <td>{o.exits.map((v) => number(v, o.priceDigits)).join(" · ") || "–"}</td>
                  <td>{tr(originText(o.origin))}</td>
                  <td>{tr(STAGES[o.stage])}</td>
                  <td>{formatTime(o.sentMs, settings)}</td>
                  <td className="actions pinned">
                    <button
                      aria-label={`${tr("Annuler l'ordre|Cancel order")} ${o.id}`}
                      onClick={() => act({ kind: "cancel", id: o.id })}
                    >
                      {tr("Annuler|Cancel")}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!list.length && (
          <p className="dim hollow">{tr("Aucun ordre en attente.|No working order.")}</p>
        )}
      </div>
      {said}
    </>
  );
}
