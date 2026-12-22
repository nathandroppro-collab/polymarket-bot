import { dcf, type Dcf } from "../calc/finance";
import { NumberField, Result, useNumber } from "../calc/Fields";
import { useDocument } from "../calc/useDocument";
import type { PanelModule } from "../modules";
import { Matrix, Plot } from "../screens/charts";
import { matrix, plot } from "../screens/model";
import { useTr } from "../screens/useTr";
import { numbers } from "./Risk";

const START: Dcf = {
  flow: 1000,
  growth: 0.08,
  years: 10,
  terminal: 0.025,
  discount: 0.09,
  netDebt: 500,
  shares: 100,
};
const parse = numbers(START);
const FLOWS = plot(
  "Flux actualisés|Discounted cash flows",
  "Flux|Cash flow;Valeur actuelle|Present value",
  { style: "bars", digits: 0, x: "0" },
);

function Panel() {
  const x = useTr();
  const n = useNumber();
  const [d, save] = useDocument("valo", parse);
  if (!d) return null;
  const set = (key: keyof Dcf) => (value: number) => save({ ...d, [key]: value });
  const r = dcf(d);
  const rates = [-0.02, -0.01, 0, 0.01, 0.02].map((s) => d.discount + s);
  const ends = [-0.01, -0.005, 0, 0.005, 0.01].map((s) => d.terminal + s);
  const percent = (v: number) => `${n(v * 100, 1)} %`;
  const grid = matrix(
    "Valeur par action : taux d'actualisation et croissance finale|Value per share: discount rate and terminal growth",
    rates.map(percent).join(";"),
    ends.map(percent).join(";"),
    { scale: "plain" },
  );
  return (
    <div className="calc">
      <div className="form">
        <NumberField
          label={x("Flux disponible, dernière année|Free cash flow, last year")}
          value={d.flow}
          onChange={set("flow")}
        />
        <NumberField
          label={x("Croissance|Growth")}
          value={d.growth}
          onChange={set("growth")}
          percent
          min={-99}
        />
        <NumberField
          label={x("Années|Years")}
          value={d.years}
          onChange={(v) => set("years")(Math.min(50, v))}
          min={1}
        />
        <NumberField
          label={x("Croissance finale|Terminal growth")}
          value={d.terminal}
          onChange={set("terminal")}
          percent
          min={-99}
        />
        <NumberField
          label={x("Taux d'actualisation|Discount rate")}
          value={d.discount}
          onChange={set("discount")}
          percent
          min={0}
        />
        <NumberField
          label={x("Dette nette|Net debt")}
          value={d.netDebt}
          onChange={set("netDebt")}
        />
        <NumberField
          label={x("Actions|Shares")}
          value={d.shares}
          onChange={set("shares")}
          min={0}
        />
      </div>
      {r ? (
        <>
          <Result
            items={[
              [x("Valeur par action|Value per share"), <b key="v">{n(r.perShare)}</b>],
              [x("Valeur d'entreprise|Enterprise value"), n(r.enterprise, 0)],
              [x("Capitaux propres|Equity value"), n(r.equity, 0)],
              [
                x("Part de la valeur finale|Terminal value share"),
                percent(r.terminal / r.enterprise),
              ],
            ]}
          />
          <div className="line">
            <section>
              <h3>{x(FLOWS.title)}</h3>
              <Plot
                block={FLOWS}
                data={{
                  x: r.flows.map((f) => `${f.time}`),
                  values: [r.flows.map((f) => f.amount), r.flows.map((f) => f.present)],
                }}
              />
            </section>
            <section>
              <h3>{x(grid.title)}</h3>
              <Matrix
                block={grid}
                data={rates.map((discount) =>
                  ends.map((terminal) => dcf({ ...d, discount, terminal })?.perShare ?? null),
                )}
              />
            </section>
          </div>
        </>
      ) : (
        <p className="alert">
          {x(
            "Le taux d'actualisation doit dépasser la croissance finale, et le nombre d'actions être positif.|The discount rate must exceed terminal growth, and the share count must be positive.",
          )}
        </p>
      )}
      <p className="dim">
        {x(
          "Tout vient de tes hypothèses. Une petite variation du taux change beaucoup le résultat : lis le tableau entier.|Everything comes from your assumptions. A small change in the rate moves the result a lot: read the whole table.",
        )}
      </p>
    </div>
  );
}
export const module: PanelModule = { code: "VALO", aliases: ["DCF"], Panel };
