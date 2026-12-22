import { size, type Risk } from "../calc/finance";
import { NumberField, Result, Signed, useNumber } from "../calc/Fields";
import { useDocument } from "../calc/useDocument";
import type { PanelModule } from "../modules";
import { useTr } from "../screens/useTr";

const START: Risk = {
  capital: 10_000,
  risk: 0.01,
  entry: 100,
  stop: 98,
  target: 106,
  pointValue: 1,
  step: 1,
  fees: 0,
};
/** Garde les nombres valides d'un document enregistré. */
export function numbers<T extends object>(start: T): (raw: unknown) => T {
  return (raw) => {
    const out = { ...start } as Record<string, unknown>;
    for (const [key, value] of Object.entries(raw ?? {}))
      if (typeof out[key] === "number" && Number.isFinite(value)) out[key] = value;
    return out as T;
  };
}
const parse = numbers(START);

function Panel() {
  const x = useTr();
  const n = useNumber();
  const [r, save] = useDocument("risque", parse);
  if (!r) return null;
  const set = (key: keyof Risk) => (value: number) => save({ ...r, [key]: value });
  const s = size(r);
  return (
    <div className="calc">
      <div className="form">
        <NumberField
          label={x("Capital|Capital")}
          value={r.capital}
          onChange={set("capital")}
          min={0}
        />
        <NumberField
          label={x("Risque par trade|Risk per trade")}
          value={r.risk}
          onChange={set("risk")}
          percent
          min={0}
        />
        <NumberField label={x("Entrée|Entry")} value={r.entry} onChange={set("entry")} min={0} />
        <NumberField label="Stop" value={r.stop} onChange={set("stop")} min={0} />
        <NumberField
          label={x("Objectif|Target")}
          value={r.target}
          onChange={set("target")}
          min={0}
        />
        <NumberField
          label={x("Valeur d'un point|Value of one point")}
          value={r.pointValue}
          onChange={set("pointValue")}
          min={0}
        />
        <NumberField
          label={x("Quantité minimale|Smallest quantity")}
          value={r.step}
          onChange={set("step")}
          min={0}
        />
        <NumberField
          label={x("Frais aller-retour par unité|Round-trip fees per unit")}
          value={r.fees}
          onChange={set("fees")}
          min={0}
        />
      </div>
      {s ? (
        <Result
          items={[
            [x("Sens|Side"), s.long ? x("Achat|Long") : x("Vente|Short")],
            [
              x("Quantité|Quantity"),
              <b key="q">
                {n(s.quantity, r.step < 1 ? Math.ceil(-Math.log10(r.step) - 1e-9) : 0)}
              </b>,
            ],
            [x("Perte au stop|Loss at stop"), <Signed key="l" value={-s.loss} />],
            [x("Gain à l'objectif|Gain at target"), <Signed key="g" value={s.gain} />],
            [x("Rapport gain / risque|Reward / risk"), n(s.ratio)],
            [x("Exposition|Exposure"), n(s.exposure)],
            [x("Levier|Leverage"), `${n(s.leverage)}×`],
          ]}
        />
      ) : (
        <p className="alert">
          {x("Le stop doit être différent de l'entrée.|The stop must differ from the entry.")}
        </p>
      )}
      <p className="dim">
        {x(
          "Quantité arrondie vers le bas : la perte au stop ne dépasse pas le risque choisi, hors glissement.|Quantity rounded down: the loss at the stop never exceeds the chosen risk, slippage aside.",
        )}
      </p>
    </div>
  );
}
export const module: PanelModule = { code: "RISQUE", aliases: ["TAILLE", "SIZE"], Panel };
