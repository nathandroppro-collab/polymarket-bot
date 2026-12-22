import { updatePanel } from "../dock";
import { formatNumber, formatTime } from "../format";
import { useApp, useT } from "../state";
import { AREAS, BIGS, INTERVALS, type Interval, type MarketParams } from "./instruments";
import { Pick } from "./MarketPanel";
import { useStatus } from "./status";

type Props = { id: string; params: MarketParams };
type Flag = {
  [K in keyof MarketParams]: MarketParams[K] extends boolean ? K : never;
}[keyof MarketParams];

export function Toggle(props: {
  on: boolean;
  label: string;
  hint?: string;
  onChange(on: boolean): void;
}) {
  return (
    <button
      className="toggle"
      aria-pressed={props.on}
      title={props.hint}
      onClick={() => props.onChange(!props.on)}
    >
      {props.label}
    </button>
  );
}
export function Flagged({
  id,
  params,
  name,
  label,
  hint,
}: Props & { name: Flag; label: string; hint?: string }) {
  return (
    <Toggle
      on={params[name]}
      label={label}
      {...(hint && { hint })}
      onChange={(on) => updatePanel(id, { [name]: on })}
    />
  );
}
export function Intervals({ id, params }: Props) {
  const t = useT();
  return (
    <Segments
      label={t.market.interval}
      value={params.interval}
      options={INTERVALS.map((i) => [i, i] as const)}
      onChange={(interval: Interval) => updatePanel(id, { interval })}
    />
  );
}
export function Segments<T extends string | number>(props: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange(value: T): void;
}) {
  return (
    <span className="segments" role="group" aria-label={props.label}>
      {props.options.map(([value, label]) => (
        <button
          key={value}
          aria-pressed={value === props.value}
          onClick={() => props.onChange(value)}
        >
          {label}
        </button>
      ))}
    </span>
  );
}
/** Départ du VWAP ou du CVD. */
export function Anchor({ id, params, cvd = false }: Props & { cvd?: boolean }) {
  const t = useT().flow;
  const settings = useApp((s) => s.settings);
  const { anchor } = params;
  const options = t.anchors.map((name, i) => [i, name] as const).slice(cvd ? 1 : 0);
  if (anchor > 3) options.push([anchor, t.anchorAt(formatTime(anchor, settings, "full"))]);
  return (
    <Pick
      label={cvd ? t.anchorCvd : t.anchor}
      value={anchor}
      options={options}
      onChange={(value) => updatePanel(id, { anchor: value })}
    />
  );
}
export function Big({ id, params }: Props) {
  const t = useT().flow;
  const settings = useApp((s) => s.settings);
  return (
    <Pick
      label={t.big}
      value={params.big}
      options={BIGS.map((b) => [b, t.bigFrom(formatNumber(b, settings))] as const)}
      onChange={(big) => updatePanel(id, { big })}
    />
  );
}
export function Area({ id, params }: Props) {
  const t = useT().flow;
  return (
    <Pick
      label={t.area}
      value={params.area}
      options={AREAS.map((a) => [a, t.areaOf(a)] as const)}
      onChange={(area) => updatePanel(id, { area })}
    />
  );
}
/** Écrit un nombre de ticks en prix, ou en ticks tant que l'instrument est inconnu. */
export function usePriceStep(symbol: string): (ticks: number) => string {
  const settings = useApp((s) => s.settings);
  const step = useStatus((s) => s.status?.markets.find((m) => m.symbol === symbol)?.priceStep);
  return (ticks) => {
    if (!step) return `${ticks} ticks`;
    const value = ticks * step;
    const digits = value < 1 ? Math.ceil(-Math.log10(value) - 1e-9) : 0;
    return formatNumber(value, settings, digits);
  };
}
