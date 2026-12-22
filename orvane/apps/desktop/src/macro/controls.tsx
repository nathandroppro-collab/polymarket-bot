import { Pick } from "../market/MarketPanel";
import { SERIES } from "../screens/charts";
import { tr as translate, type Text } from "../screens/model";
import { useApp } from "../state";
import { areaName } from "./areas";
import { shift } from "./math";

/** Quatre courbes au plus : au-delà, les couleurs ne se distinguent plus. */
export const MOST = 4;
/** Une couleur par courbe affichée, dans l'ordre du choix. */
const swatch = (list: readonly string[], code: string | undefined) =>
  code === undefined || !list.includes(code) ? undefined : SERIES[list.indexOf(code)];
/** Ajoute ou retire une courbe ; la plus ancienne laisse sa place à la cinquième. */
const toggle = (list: readonly string[], code: string) =>
  list.includes(code) ? list.filter((c) => c !== code) : [...list, code].slice(-MOST);

/** Périodes proposées, en mois ; 0 : tout l'historique. */
export const RANGES = [1, 3, 6, 12, 24, 60, 120, 240, 0] as const;
const RANGE_NAMES: Record<number, Text> = {
  1: "1M",
  3: "3M",
  6: "6M",
  12: "1A|1Y",
  24: "2A|2Y",
  60: "5A|5Y",
  120: "10A|10Y",
  240: "20A|20Y",
  0: "Max",
};
export function RangePick(props: {
  value: number;
  onChange: (months: number) => void;
  options?: readonly number[];
}) {
  const language = useApp((s) => s.settings.language);
  return (
    <span className="segments range" role="group" aria-label={translate("Période|Range", language)}>
      {(props.options ?? RANGES).map((m) => (
        <button key={m} aria-pressed={m === props.value} onClick={() => props.onChange(m)}>
          {translate(RANGE_NAMES[m]!, language)}
        </button>
      ))}
    </span>
  );
}
/** Premier jour d'une période qui finit à `end`. */
export const start = (months: number, end: number, first: number) =>
  months ? Math.max(first, shift(end, -months)) : first;

/** Jusqu'à quatre courbes, chacune choisie dans une liste. */
export function Picks(props: {
  value: readonly string[];
  options: readonly (readonly [string, string])[];
  onChange: (value: string[]) => void;
}) {
  const { value, options } = props;
  const language = useApp((s) => s.settings.language);
  return (
    <>
      {value.map((chosen, i) => (
        <span key={i} className="swatch" style={{ borderColor: SERIES[i] }}>
          <Pick
            label={`${translate("Courbe|Curve", language)} ${i + 1}`}
            value={chosen}
            options={options.filter(([o]) => o === chosen || !value.includes(o))}
            onChange={(o) => props.onChange(value.map((v, k) => (k === i ? o : v)))}
          />
        </span>
      ))}
    </>
  );
}
/** Jusqu'à quatre zones côte à côte. */
export function AreaPicks(props: {
  value: readonly string[];
  options: readonly string[];
  language: "fr" | "en";
  onChange: (codes: string[]) => void;
}) {
  const { value, options, language, onChange } = props;
  const names = options.map((c) => [c, areaName(c, language)] as const);
  return <Picks value={value} options={names} onChange={onChange} />;
}
/** Boutons à enfoncer : quatre courbes au plus. */
export function Toggles(props: {
  options: readonly string[];
  value: readonly string[];
  label: (option: string) => string;
  onChange: (value: string[]) => void;
}) {
  return (
    <span className="toggles">
      {props.options.map((o) => (
        <button
          key={o}
          className="toggle"
          aria-pressed={props.value.includes(o)}
          style={{ borderBottomColor: swatch(props.value, o) }}
          onClick={() => props.onChange(toggle(props.value, o))}
        >
          {props.label(o)}
        </button>
      ))}
    </span>
  );
}
