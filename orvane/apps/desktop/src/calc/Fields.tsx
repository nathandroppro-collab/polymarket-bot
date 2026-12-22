import { useState, type ReactNode } from "react";
import { formatNumber } from "../format";
import { useApp } from "../state";

/** Accepte la virgule et les espaces : « 98 000,5 ». */
export function parseNumber(text: string): number | null {
  const clean = text.replace(/[\s\u00a0\u202f']/g, "").replace(",", ".");
  if (!/^[-−]?(\d+\.?\d*|\.\d+)$/.test(clean)) return null;
  return Number(clean.replace("−", "-"));
}
export function NumberInput(props: {
  label: string;
  value: number;
  onChange(value: number): void;
  /** Affichage en %, valeur en proportion. */
  percent?: boolean;
  min?: number;
}) {
  const factor = props.percent ? 100 : 1;
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? `${Number((props.value * factor).toPrecision(12))}`.replace(".", ",");
  const parsed = parseNumber(shown);
  const valid = parsed !== null && (props.min === undefined || parsed >= props.min);
  return (
    <input
      className="number"
      inputMode="decimal"
      aria-label={props.label}
      aria-invalid={!valid}
      value={shown}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = parseNumber(e.target.value);
        if (n !== null && (props.min === undefined || n >= props.min)) props.onChange(n / factor);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}
export function NumberField(props: Parameters<typeof NumberInput>[0]) {
  return (
    <label className="entry">
      <span>
        {props.label}
        {props.percent && ", %"}
      </span>
      <NumberInput {...props} />
    </label>
  );
}
export function Result({ items }: { items: (readonly [string, ReactNode])[] }) {
  return (
    <dl className="figures">
      {items.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
/** Écrit un nombre ; `null` : inconnu, donc un tiret. */
export function useNumber(): (value: number | null | undefined, digits?: number) => string {
  const settings = useApp((s) => s.settings);
  return (value, digits = 2) =>
    value === null || value === undefined || Number.isNaN(value)
      ? "–"
      : formatNumber(value, settings, digits);
}
export function Signed({ value, digits = 2 }: { value: number | null; digits?: number }) {
  const n = useNumber();
  if (value === null) return "–";
  const shown = Number(value.toFixed(digits)) || 0;
  return (
    <span className={shown > 0 ? "up" : shown < 0 ? "down" : ""}>
      {shown > 0 && "+"}
      {n(shown, digits)}
    </span>
  );
}
