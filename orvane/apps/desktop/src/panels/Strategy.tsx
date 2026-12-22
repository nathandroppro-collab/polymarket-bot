import { option, outcome, profit, type Leg, type Setting } from "../calc/finance";
import { NumberField, NumberInput, Result, Signed, useNumber } from "../calc/Fields";
import { useDocument } from "../calc/useDocument";
import { Pick } from "../market/MarketPanel";
import type { PanelModule } from "../modules";
import { Plot } from "../screens/charts";
import { plot } from "../screens/model";
import { useTr } from "../screens/useTr";
import { numbers } from "./Risk";

interface Doc extends Setting {
  legs: Leg[];
}
const SETTING: Setting = { spot: 100, days: 30, rate: 0.03, yield: 0, multiplier: 100 };
const LEG: Leg = { kind: "call", quantity: 1, strike: 100, premium: 0, volatility: 0.3 };
const KINDS = ["call", "put", "stock"] as const;
/** Quantité et écart du strike au prix du sous-jacent. */
const MODELS: Record<string, [Leg["kind"], number, number][]> = {
  "Call acheté|Long call": [["call", 1, 0]],
  "Put acheté|Long put": [["put", 1, 0]],
  "Écart haussier|Bull spread": [
    ["call", 1, 0],
    ["call", -1, 0.05],
  ],
  "Écart baissier|Bear spread": [
    ["put", 1, 0],
    ["put", -1, -0.05],
  ],
  Straddle: [
    ["call", 1, 0],
    ["put", 1, 0],
  ],
  Strangle: [
    ["call", 1, 0.05],
    ["put", 1, -0.05],
  ],
  "Condor de fer|Iron condor": [
    ["put", 1, -0.1],
    ["put", -1, -0.05],
    ["call", -1, 0.05],
    ["call", 1, 0.1],
  ],
  "Papillon|Butterfly": [
    ["call", 1, -0.05],
    ["call", -2, 0],
    ["call", 1, 0.05],
  ],
};
function build(name: string, m: Setting, volatility: number): Leg[] {
  return MODELS[name]!.map(([kind, quantity, away]) => {
    const strike = Number((m.spot * (1 + away)).toPrecision(4));
    const { price } = option({
      call: kind === "call",
      ...m,
      strike,
      time: m.days / 365,
      volatility,
    });
    return { kind, quantity, strike, volatility, premium: Number(price.toPrecision(5)) };
  });
}
const parseSetting = numbers(SETTING);
const parseLeg = numbers(LEG);
function parse(raw: unknown): Doc {
  const r = (raw ?? {}) as { legs?: unknown };
  const setting = parseSetting(raw);
  if (!Array.isArray(r.legs))
    return { ...setting, legs: build("Écart haussier|Bull spread", setting, 0.3) };
  const legs = r.legs.map((l: unknown) => ({
    ...parseLeg(l),
    kind: KINDS.find((k) => k === (l as Leg | null)?.kind) ?? "call",
  }));
  return { ...setting, legs };
}
const PAYOFF = plot(
  "Gain selon le prix du sous-jacent|Profit by underlying price",
  "À l'échéance|At expiry;Aujourd'hui|Today",
  { digits: 0, x: "0" },
);

function Panel() {
  const x = useTr();
  const n = useNumber();
  const [d, save] = useDocument("strategie", parse);
  if (!d) return null;
  const { legs } = d;
  const set = (key: keyof Setting) => (value: number) => save({ ...d, [key]: value });
  const change = (i: number, part: Partial<Leg>) =>
    save({ ...d, legs: legs.map((l, k) => (k === i ? { ...l, ...part } : l)) });
  const names = { call: "Call", put: "Put", stock: x("Sous-jacent|Underlying") };
  const greeks = legs.map((l) =>
    l.kind === "stock"
      ? { delta: 1, gamma: 0, theta: 0, vega: 0 }
      : option({
          call: l.kind === "call",
          ...d,
          strike: l.strike,
          time: d.days / 365,
          volatility: l.volatility,
        }),
  );
  const total = (key: "delta" | "gamma" | "theta" | "vega") =>
    legs.reduce((sum, l, i) => sum + l.quantity * d.multiplier * greeks[i]![key], 0);
  const r = outcome(legs, d);
  const cost = legs.reduce((sum, l) => sum + l.quantity * l.premium * d.multiplier, 0);
  const strikes = legs.filter((l) => l.kind !== "stock").map((l) => l.strike);
  const low = Math.min(d.spot * 0.85, ...strikes.map((s) => s * 0.93));
  const high = Math.max(d.spot * 1.15, ...strikes.map((s) => s * 1.07));
  const prices = Array.from({ length: 121 }, (_, i) => low + ((high - low) * i) / 120);
  const moves = [-0.1, -0.05, 0, 0.05, 0.1];
  const limit = (v: number) =>
    Number.isFinite(v) ? <Signed value={v} digits={0} /> : x("Illimité|Unlimited");
  return (
    <div className="calc">
      <div className="form">
        <NumberField
          label={x("Prix du sous-jacent|Underlying price")}
          value={d.spot}
          onChange={set("spot")}
          min={0.0001}
        />
        <NumberField
          label={x("Jours restants|Days left")}
          value={d.days}
          onChange={set("days")}
          min={0}
        />
        <NumberField
          label={x("Taux sans risque|Risk-free rate")}
          value={d.rate}
          onChange={set("rate")}
          percent
        />
        <NumberField
          label={x("Dividende|Dividend")}
          value={d.yield}
          onChange={set("yield")}
          percent
        />
        <NumberField
          label={x("Multiplicateur|Multiplier")}
          value={d.multiplier}
          onChange={set("multiplier")}
          min={0.0001}
        />
        <label className="entry">
          <span>{x("Partir d'un modèle|Start from a model")}</span>
          <Pick
            label={x("Partir d'un modèle|Start from a model")}
            value=""
            options={[
              ["", x("Choisir…|Choose…")] as const,
              ...Object.keys(MODELS).map((m) => [m, x(m)] as const),
            ]}
            onChange={(name) =>
              name && save({ ...d, legs: build(name, d, legs[0]?.volatility ?? 0.3) })
            }
          />
        </label>
      </div>
      <div className="scroll fixed">
        <table className="data">
          <thead>
            <tr>
              {[
                "Type",
                "Quantité, négative si vendue|Quantity, negative if short",
                "Strike",
                "Prix par unité|Price per unit",
                "Volatilité, %|Volatility, %",
                "Valeur théorique|Theoretical value",
                "Delta",
                "",
              ].map((h) => (
                <th key={h} className="head">
                  {x(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {legs.map((l, i) => (
              <tr key={i}>
                <td>
                  <Pick
                    label="Type"
                    value={l.kind}
                    options={KINDS.map((k) => [k, names[k]] as const)}
                    onChange={(kind) => change(i, { kind })}
                  />
                </td>
                <td>
                  <NumberInput
                    label={x("Quantité|Quantity")}
                    value={l.quantity}
                    onChange={(quantity) => change(i, { quantity })}
                  />
                </td>
                <td>
                  {l.kind !== "stock" && (
                    <NumberInput
                      label="Strike"
                      value={l.strike}
                      onChange={(strike) => change(i, { strike })}
                      min={0.0001}
                    />
                  )}
                </td>
                <td>
                  <NumberInput
                    label={x("Prix|Price")}
                    value={l.premium}
                    onChange={(premium) => change(i, { premium })}
                    min={0}
                  />
                </td>
                <td>
                  {l.kind !== "stock" && (
                    <NumberInput
                      label={x("Volatilité|Volatility")}
                      value={l.volatility}
                      percent
                      onChange={(volatility) => change(i, { volatility })}
                      min={0}
                    />
                  )}
                </td>
                <td>{l.kind !== "stock" && n((greeks[i] as { price?: number }).price, 4)}</td>
                <td>{n(greeks[i]!.delta, 3)}</td>
                <td>
                  <button onClick={() => save({ ...d, legs: legs.filter((_, k) => k !== i) })}>
                    {x("Retirer|Remove")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button onClick={() => save({ ...d, legs: [...legs, { ...LEG, strike: d.spot }] })}>
          {x("Ajouter une jambe|Add a leg")}
        </button>
      </div>
      <Result
        items={[
          [cost >= 0 ? x("Coût|Cost") : x("Crédit reçu|Credit received"), n(Math.abs(cost))],
          [x("Gain maximal|Max profit"), limit(r.best)],
          [x("Perte maximale|Max loss"), limit(r.worst)],
          [x("Seuils|Break-evens"), r.breakevens.map((b) => n(b)).join(" · ") || "–"],
          [
            x("Probabilité de gain|Profit probability"),
            r.chance === null ? "–" : `${n(r.chance * 100, 1)} %`,
          ],
          ["Delta", <Signed key="d" value={total("delta")} />],
          ["Gamma", <Signed key="g" value={total("gamma")} digits={3} />],
          [x("Theta par jour|Theta per day"), <Signed key="t" value={total("theta")} />],
          [x("Vega par point|Vega per point"), <Signed key="v" value={total("vega")} />],
        ]}
      />
      <div className="line">
        <section style={{ flexGrow: 2 }}>
          <h3>{x(PAYOFF.title)}</h3>
          <Plot
            block={PAYOFF}
            data={{
              x: prices.map((p) => n(p, p < 10 ? 3 : p < 1000 ? 1 : 0)),
              values: [
                prices.map((p) => profit(legs, p, 0, d)),
                prices.map((p) => profit(legs, p, d.days, d)),
              ],
            }}
          />
        </section>
        <section>
          <h3>
            {x(
              "Scénarios : prix et volatilité, aujourd'hui|Scenarios: price and volatility, today",
            )}
          </h3>
          <div className="scroll">
            <table className="matrix">
              <thead>
                <tr>
                  <th />
                  {moves.map((m) => (
                    <th key={m} className="num">
                      {n(m * 100, 0)} %
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[-0.1, -0.05, 0, 0.05, 0.1].map((v) => (
                  <tr key={v}>
                    <th scope="row">
                      σ {v > 0 && "+"}
                      {n(v * 100, 0)} pts
                    </th>
                    {moves.map((m) => (
                      <td key={m} className="num">
                        <Signed
                          digits={0}
                          value={profit(
                            legs.map((l) => ({
                              ...l,
                              volatility: Math.max(0.01, l.volatility + v),
                            })),
                            d.spot * (1 + m),
                            d.days,
                            d,
                          )}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      <p className="dim">
        {x(
          "Black-Scholes-Merton, exercice européen, sur tes valeurs. La probabilité est neutre au risque, avec la volatilité moyenne des jambes : ce n'est pas une prévision. Frais non compris.|Black-Scholes-Merton, European exercise, from your inputs. The probability is risk-neutral, using the average leg volatility: it is not a forecast. Fees excluded.",
        )}
      </p>
    </div>
  );
}
export const module: PanelModule = {
  code: "STRAT",
  aliases: ["STRATEGIE", "PAYOFF", "OVME"],
  Panel,
};
