import { Pick } from "../market/MarketPanel";
import type { Text } from "./model";
import { MOST_RULES, type Measure, type Rule } from "./rules";

/** Règles d'une recherche : mesure, sens et seuil. */
export function Rules<K extends string>(props: {
  fields: Record<K, Measure>;
  rules: Rule<K>[];
  onChange: (rules: Rule<K>[]) => void;
  tr: (t: Text) => string;
}) {
  const { fields, rules, onChange, tr } = props;
  const ids = Object.keys(fields) as K[];
  const edit = (i: number, change: Partial<Rule<K>>) =>
    onChange(rules.map((r, k) => (k === i ? { ...r, ...change } : r)));
  return (
    <div className="rules">
      {rules.map((r, i) => {
        const field = fields[r.field];
        return (
          <span key={i} className="rule">
            <Pick
              label={`${tr("Mesure|Measure")} ${i + 1}`}
              value={r.field}
              options={ids.map((f) => [f, tr(fields[f].name)] as const)}
              onChange={(f: K) => edit(i, { field: f, value: fields[f].usual })}
            />
            <button
              aria-label={`${tr("Sens de la règle|Rule direction")} ${i + 1}`}
              onClick={() => edit(i, { above: !r.above })}
            >
              {r.above ? ">" : "<"}
            </button>
            <input
              type="number"
              step="any"
              value={r.value}
              aria-label={`${tr("Seuil|Threshold")} ${i + 1}`}
              onChange={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value)) edit(i, { value });
              }}
            />
            <span className="dim">{field.unit}</span>
            <button
              aria-label={`${tr("Retirer la règle|Remove rule")} ${i + 1}`}
              onClick={() => onChange(rules.filter((_, k) => k !== i))}
            >
              ×
            </button>
          </span>
        );
      })}
      {rules.length < MOST_RULES && (
        <button
          className="toggle"
          onClick={() => {
            const free = ids.find((f) => !rules.some((r) => r.field === f))!;
            onChange([...rules, { field: free, above: true, value: fields[free].usual }]);
          }}
        >
          {tr("+ Ajouter une règle|+ Add a rule")}
        </button>
      )}
    </div>
  );
}
