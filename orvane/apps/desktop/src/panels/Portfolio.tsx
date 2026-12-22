import { NumberInput, Result, Signed, useNumber } from "../calc/Fields";
import { useDocument } from "../calc/useDocument";
import type { PanelModule } from "../modules";
import { useTr } from "../screens/useTr";
import { numbers } from "./Risk";

interface Position {
  symbol: string;
  group: string;
  quantity: number;
  entry: number;
  price: number;
}
const START: Position = { symbol: "", group: "", quantity: 1, entry: 0, price: 0 };
const parsePosition = numbers(START);
const parse = (raw: unknown): Position[] =>
  (Array.isArray(raw) ? (raw as Partial<Position>[]) : []).map((p) => ({
    ...parsePosition(p),
    symbol: p.symbol ?? "",
    group: p.group ?? "",
  }));

function Panel() {
  const x = useTr();
  const n = useNumber();
  const [positions, save] = useDocument("portefeuille", parse);
  if (!positions) return null;
  const change = (i: number, part: Partial<Position>) =>
    save(positions.map((p, k) => (k === i ? { ...p, ...part } : p)));
  const sum = (f: (p: Position) => number) => positions.reduce((a, p) => a + f(p), 0);
  const value = (p: Position) => p.quantity * p.price;
  const gain = (p: Position) => p.quantity * (p.price - p.entry);
  const gross = sum((p) => Math.abs(value(p)));
  const cost = sum((p) => Math.abs(p.quantity * p.entry));
  const groups = [...new Set(positions.map((p) => p.group))];
  const weights = positions.map((p) => Math.abs(value(p)) / (gross || 1));
  return (
    <div className="calc">
      <Result
        items={[
          [x("Valeur nette|Net value"), n(sum(value))],
          [x("Exposition brute|Gross exposure"), n(gross)],
          [x("Gain latent|Open profit"), <Signed key="g" value={sum(gain)} />],
          [
            x("Gain latent, % du coût|Open profit, % of cost"),
            cost ? <Signed key="p" value={(sum(gain) / cost) * 100} /> : "–",
          ],
          [
            x("Plus grosse position|Largest position"),
            positions.length ? `${n(Math.max(...weights) * 100, 1)} %` : "–",
          ],
        ]}
      />
      <div className="scroll fixed">
        <table className="data">
          <thead>
            <tr>
              {[
                "Symbole|Symbol",
                "Classe|Class",
                "Quantité, négative si vendue|Quantity, negative if short",
                "Prix d'entrée|Entry price",
                "Prix actuel, saisi|Current price, typed",
                "Valeur|Value",
                "Gain|Profit",
                "Poids|Weight",
                "",
              ].map((h) => (
                <th key={h} className="head">
                  {x(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {positions.map((p, i) => (
              <tr key={i}>
                <td>
                  <input
                    aria-label={x("Symbole|Symbol")}
                    value={p.symbol}
                    onChange={(e) => change(i, { symbol: e.target.value.toUpperCase() })}
                  />
                </td>
                <td>
                  <input
                    aria-label={x("Classe|Class")}
                    value={p.group}
                    onChange={(e) => change(i, { group: e.target.value })}
                  />
                </td>
                <td>
                  <NumberInput
                    label={x("Quantité|Quantity")}
                    value={p.quantity}
                    onChange={(quantity) => change(i, { quantity })}
                  />
                </td>
                <td>
                  <NumberInput
                    label={x("Prix d'entrée|Entry price")}
                    value={p.entry}
                    onChange={(entry) => change(i, { entry })}
                    min={0}
                  />
                </td>
                <td>
                  <NumberInput
                    label={x("Prix actuel|Current price")}
                    value={p.price}
                    onChange={(price) => change(i, { price })}
                    min={0}
                  />
                </td>
                <td>{n(value(p))}</td>
                <td>
                  <Signed value={gain(p)} />
                </td>
                <td>{n(weights[i]! * 100, 1)} %</td>
                <td>
                  <button onClick={() => save(positions.filter((_, k) => k !== i))}>
                    {x("Retirer|Remove")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button onClick={() => save([...positions, START])}>
          {x("Ajouter une position|Add a position")}
        </button>
      </div>
      {positions.length > 0 && (
        <table className="data narrow">
          <caption>{x("Répartition par classe|Breakdown by class")}</caption>
          <tbody>
            {groups.map((g) => {
              const share = sum((p) => (p.group === g ? Math.abs(value(p)) : 0)) / (gross || 1);
              return (
                <tr key={g}>
                  <td>{g || x("Sans classe|No class")}</td>
                  <td>
                    <span className="part">
                      <i style={{ width: `${share * 100}%` }} />
                      <b>{n(share * 100, 1)} %</b>
                    </span>
                  </td>
                  <td className="num">
                    <Signed value={sum((p) => (p.group === g ? gain(p) : 0))} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="dim">
        {x(
          "Prix saisis à la main, dans une seule devise. Les cours automatiques, la VaR et l'attribution viendront avec les sources multi-actifs.|Prices are typed by hand, in one currency. Automatic prices, VaR and attribution come with multi-asset sources.",
        )}
      </p>
    </div>
  );
}
export const module: PanelModule = { code: "PORTEF", aliases: ["PORTFOLIO", "PORT"], Panel };
