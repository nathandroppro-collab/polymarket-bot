import { useState, type ReactNode } from "react";
import { statistics, tradeR, tradeResult, type Trade } from "../calc/finance";
import { NumberField, Result, Signed, useNumber } from "../calc/Fields";
import { useDocument } from "../calc/useDocument";
import { formatTime } from "../format";
import { Pick } from "../market/MarketPanel";
import type { PanelModule } from "../modules";
import { shortOf } from "../pairs/registry";
import { Plot } from "../screens/charts";
import { plot } from "../screens/model";
import { useTr } from "../screens/useTr";
import { useApp } from "../state";
import { liveDesk, replayDesk, useAccount } from "../trading/desk";
import { numbers } from "./Risk";

interface Entry extends Trade {
  ms: number;
  symbol: string;
  setup: string;
  note: string;
}
const DRAFT = { ms: 0, entry: 0, exit: 0, quantity: 1, stop: 0, fees: 0 };
const parseNumbers = numbers(DRAFT);
const parse = (raw: unknown): Entry[] =>
  (Array.isArray(raw) ? (raw as Partial<Entry>[]) : []).map((e) => ({
    ...parseNumbers(e),
    long: e.long !== false,
    symbol: e.symbol ?? "",
    setup: e.setup ?? "",
    note: e.note ?? "",
  }));
const CURVE = plot("Résultat cumulé|Cumulative result", "Résultat|Result", {
  style: "area",
  digits: 2,
  x: "0",
});

const FROM = {
  hand: "Saisis à la main|Entered by hand",
  live: "Compte simulé|Simulated account",
  replay: "Compte du replay|Replay account",
};
/** Trades saisis à la main, ou ceux que l'un des comptes simulés a fermés. */
function Panel() {
  const x = useTr();
  const [from, setFrom] = useState<keyof typeof FROM>("hand");
  const live = useAccount(liveDesk);
  const replay = useAccount(replayDesk);
  const accounts = { hand: null, live, replay };
  const account = accounts[from];
  const sources = (
    <span className="segments">
      {(Object.keys(FROM) as (keyof typeof FROM)[]).map((k) => (
        <button
          key={k}
          aria-pressed={k === from}
          disabled={k !== "hand" && !accounts[k]}
          onClick={() => setFrom(k)}
        >
          {x(FROM[k])}
        </button>
      ))}
    </span>
  );
  if (!account) return <Book key="hand" sources={sources} />;
  return (
    <Book
      key={from}
      sources={sources}
      closed={account.rounds.map((r) => ({
        ms: r.closedMs,
        symbol: shortOf(r.symbol),
        long: r.long,
        entry: r.entry,
        exit: r.exit,
        quantity: r.qty,
        stop: r.stop ?? 0,
        fees: r.fees + r.carry,
        setup: shortOf(r.symbol),
        note: r.estimated ? x("ESTIMÉ|ESTIMATED") : "",
      }))}
    />
  );
}

/** `closed` : trades déjà connus, à la place de ceux que l'utilisateur saisit. */
function Book({ sources, closed }: { sources: ReactNode; closed?: Entry[] }) {
  const x = useTr();
  const n = useNumber();
  const settings = useApp((s) => s.settings);
  const [written, save] = useDocument("journal", parse);
  const entries = closed ?? written;
  const [draft, setDraft] = useState<Entry>({
    ...DRAFT,
    long: true,
    symbol: "",
    setup: "",
    note: "",
  });
  if (!entries) return null;
  const sorted = [...entries].sort((a, b) => a.ms - b.ms);
  const s = statistics(sorted);
  const set = (part: Partial<Entry>) => setDraft({ ...draft, ...part });
  const ready = draft.symbol !== "" && draft.entry > 0 && draft.exit > 0 && draft.quantity > 0;
  const setups = [...new Set(sorted.map((e) => e.setup))];
  return (
    <div className="calc">
      {sources}
      {!closed && (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready) return;
            save([...entries, { ...draft, ms: Date.now() }]);
            set({ entry: 0, exit: 0, stop: 0, note: "" });
          }}
        >
          <label className="entry">
            <span>{x("Symbole|Symbol")}</span>
            <input
              value={draft.symbol}
              onChange={(e) => set({ symbol: e.target.value.toUpperCase() })}
            />
          </label>
          <label className="entry">
            <span>{x("Sens|Side")}</span>
            <Pick
              label={x("Sens|Side")}
              value={draft.long ? 1 : 0}
              options={[
                [1, x("Achat|Long")],
                [0, x("Vente|Short")],
              ]}
              onChange={(v) => set({ long: v === 1 })}
            />
          </label>
          <NumberField
            label={x("Entrée|Entry")}
            value={draft.entry}
            onChange={(entry) => set({ entry })}
            min={0}
          />
          <NumberField
            label={x("Sortie|Exit")}
            value={draft.exit}
            onChange={(exit) => set({ exit })}
            min={0}
          />
          <NumberField
            label={x("Quantité|Quantity")}
            value={draft.quantity}
            onChange={(quantity) => set({ quantity })}
            min={0}
          />
          <NumberField
            label={x("Stop, 0 si aucun|Stop, 0 if none")}
            value={draft.stop}
            onChange={(stop) => set({ stop })}
            min={0}
          />
          <NumberField
            label={x("Frais|Fees")}
            value={draft.fees}
            onChange={(fees) => set({ fees })}
            min={0}
          />
          <label className="entry">
            <span>{x("Configuration|Setup")}</span>
            <input value={draft.setup} onChange={(e) => set({ setup: e.target.value })} />
          </label>
          <label className="entry wide">
            <span>Note</span>
            <input value={draft.note} onChange={(e) => set({ note: e.target.value })} />
          </label>
          <button disabled={!ready}>{x("Ajouter le trade|Add trade")}</button>
        </form>
      )}
      <Result
        items={[
          ["Trades", s.count],
          [x("Résultat|Result"), <Signed key="t" value={s.total} />],
          [
            x("Trades gagnants|Winning trades"),
            s.winRate === null ? "–" : `${n(s.winRate * 100, 1)} %`,
          ],
          ["Profit factor", n(s.factor)],
          [x("Résultat moyen|Average result"), <Signed key="e" value={s.expectancy} />],
          [x("R moyen|Average R"), <Signed key="r" value={s.averageR} />],
          [x("Gain moyen|Average win"), n(s.averageWin)],
          [x("Perte moyenne|Average loss"), n(s.averageLoss)],
          [x("Repli maximal|Max drawdown"), n(s.drawdown)],
        ]}
      />
      {s.count > 0 && (
        <>
          <div className="line">
            <section style={{ flexGrow: 2 }}>
              <h3>{x(CURVE.title)}</h3>
              <Plot
                block={CURVE}
                data={{ x: ["0", ...s.curve.map((_, i) => `${i + 1}`)], values: [[0, ...s.curve]] }}
              />
            </section>
            <section>
              <h3>{x(closed ? "Par marché|By market" : "Par configuration|By setup")}</h3>
              <div className="scroll">
                <table className="data">
                  <tbody>
                    {setups.map((name) => {
                      const r = statistics(sorted.filter((e) => e.setup === name));
                      return (
                        <tr key={name}>
                          <td>{name || x("Sans nom|Unnamed")}</td>
                          <td className="num">{r.count}</td>
                          <td className="num">{n(r.winRate! * 100, 0)} %</td>
                          <td className="num">
                            <Signed value={r.total} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
          <div className="scroll fixed">
            <table className="data">
              <thead>
                <tr>
                  {[
                    closed ? "Fermé le|Closed" : "Saisi le|Entered",
                    "Symbole|Symbol",
                    "Sens|Side",
                    "Entrée|Entry",
                    "Sortie|Exit",
                    "Quantité|Quantity",
                    "Résultat|Result",
                    "R",
                    "Configuration|Setup",
                    "Note",
                    "",
                  ].map((h) => (
                    <th key={h} className="head">
                      {x(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...sorted].reverse().map((e) => (
                  <tr key={e.ms}>
                    <td>{formatTime(e.ms, settings, "full")}</td>
                    <td>{e.symbol}</td>
                    <td>{e.long ? x("Achat|Long") : x("Vente|Short")}</td>
                    <td>{n(e.entry)}</td>
                    <td>{n(e.exit)}</td>
                    <td>{n(e.quantity, 4)}</td>
                    <td>
                      <Signed value={tradeResult(e)} />
                    </td>
                    <td>
                      <Signed value={tradeR(e)} />
                    </td>
                    <td>{e.setup}</td>
                    <td>{e.note}</td>
                    <td>
                      {!closed && (
                        <button onClick={() => save(entries.filter((o) => o !== e))}>
                          {x("Supprimer|Delete")}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
export const module: PanelModule = { code: "JOURNAL", aliases: ["TRADES"], Panel };
