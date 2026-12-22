import { bond, bondYield, type Bond } from "../calc/finance";
import { NumberField, Result, useNumber } from "../calc/Fields";
import { useDocument } from "../calc/useDocument";
import type { PanelModule } from "../modules";
import { Plot } from "../screens/charts";
import { plot } from "../screens/model";
import { useTr } from "../screens/useTr";
import { Pick } from "../market/MarketPanel";
import { numbers } from "./Risk";

const START: Bond = { face: 1000, coupon: 0.04, yield: 0.045, years: 10, frequency: 2 };
const parse = numbers(START);
const CURVE = plot("Prix selon le rendement|Price by yield", "Prix|Price", { digits: 2, x: "0" });

function Panel() {
  const x = useTr();
  const n = useNumber();
  const [b, save] = useDocument("oblig", parse);
  if (!b) return null;
  const set = (key: keyof Bond) => (value: number) => save({ ...b, [key]: value });
  const r = bond(b);
  const yields = Array.from({ length: 41 }, (_, i) => Math.max(0, b.yield - 0.03) + i * 0.0015);
  const shown = r.flows.length > 60 ? r.flows.filter((_, i) => i % 5 === 4) : r.flows;
  return (
    <div className="calc">
      <div className="form">
        <NumberField
          label={x("Nominal|Face value")}
          value={b.face}
          onChange={set("face")}
          min={0.01}
        />
        <NumberField label="Coupon" value={b.coupon} onChange={set("coupon")} percent min={0} />
        <NumberField
          label={x("Durée, années|Term, years")}
          value={b.years}
          onChange={(v) => set("years")(Math.min(100, v))}
          min={0.25}
        />
        <label className="entry">
          <span>{x("Coupons par an|Coupons per year")}</span>
          <Pick
            label={x("Coupons par an|Coupons per year")}
            value={b.frequency}
            options={[1, 2, 4].map((f) => [f, `${f}`] as const)}
            onChange={set("frequency")}
          />
        </label>
        <NumberField
          label={x("Rendement|Yield")}
          value={b.yield}
          onChange={set("yield")}
          percent
          min={-20}
        />
        <NumberField
          label={x("ou prix|or price")}
          value={Number(r.price.toFixed(4))}
          onChange={(price) => {
            const y = bondYield(b, price);
            if (y !== null) save({ ...b, yield: y });
          }}
          min={0.01}
        />
      </div>
      <Result
        items={[
          [x("Prix|Price"), <b key="p">{n(r.price)}</b>],
          [x("Prix, % du nominal|Price, % of face"), n((r.price / b.face) * 100, 3)],
          [x("Duration de Macaulay|Macaulay duration"), n(r.macaulay, 3)],
          [x("Duration modifiée|Modified duration"), n(r.modified, 3)],
          [x("Convexité|Convexity"), n(r.convexity)],
          ["DV01", n(r.dv01, 4)],
        ]}
      />
      <div className="line">
        <section>
          <h3>{x(CURVE.title)}</h3>
          <Plot
            block={CURVE}
            data={{
              x: yields.map((y) => `${n(y * 100)} %`),
              values: [yields.map((y) => bond({ ...b, yield: y }).price)],
            }}
          />
        </section>
        <section>
          <h3>{x("Échéancier|Schedule")}</h3>
          <div className="scroll">
            <table className="data">
              <thead>
                <tr>
                  {["Année|Year", "Versement|Payment", "Valeur actuelle|Present value"].map((h) => (
                    <th key={h} className="num head">
                      {x(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((f) => (
                  <tr key={f.time}>
                    <td className="num">{n(f.time)}</td>
                    <td className="num">{n(f.amount)}</td>
                    <td className="num">{n(f.present)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      <p className="dim">
        {x(
          "Calcul sur tes valeurs, un jour de coupon : sans intérêts courus ni risque de défaut.|Computed from your inputs, on a coupon date: no accrued interest or default risk.",
        )}
      </p>
    </div>
  );
}
export const module: PanelModule = { code: "OBLIG", aliases: ["BOND", "YAS"], Panel };
