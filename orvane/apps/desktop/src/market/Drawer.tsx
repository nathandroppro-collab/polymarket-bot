import type { ReactNode } from "react";

/** Réglages d'un panneau, rangés par thème dans un volet à droite. */
export function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h4>{title}</h4>
      {children}
    </section>
  );
}
export function Line({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="setting" title={hint}>
      <span>{label}</span>
      {children}
    </div>
  );
}
export function Slider(props: {
  label: string;
  hint?: string;
  value: number;
  range: readonly [number, number];
  step: number;
  /** Valeur écrite à droite du curseur. */
  text: string;
  onChange(value: number): void;
}) {
  const [min, max] = props.range;
  return (
    <div className="setting slider" title={props.hint}>
      <span>{props.label}</span>
      <span className="value">{props.text}</span>
      <input
        type="range"
        aria-label={props.label}
        aria-valuetext={props.text}
        {...{ min, max }}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </div>
  );
}
