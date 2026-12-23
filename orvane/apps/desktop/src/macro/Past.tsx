import type { Text } from "../screens/model";
import { Section } from "../screens/Screen";
import { start } from "./controls";
import { History, type Curve } from "./History";
import { today } from "./math";

/** Des courbes sous leur titre, sur la période choisie. */
export function Past(props: {
  title: Text;
  curves: readonly Curve[];
  /** Mois affichés ; 0 : tout. */
  range: number;
  digits?: number;
  unit?: string;
  zero?: boolean;
  rebased?: boolean;
  log?: boolean;
  /** Périodes grisées, en jours. */
  bands?: readonly (readonly [number, number])[];
  width?: number;
}) {
  const known = props.curves.filter((c) => c.series?.days.length);
  const first = Math.min(...known.map((c) => c.series!.days[0]!));
  const { title, curves, range, width = 1, ...rest } = props;
  const end = today();
  return (
    <Section title={title} width={width}>
      <History
        title={title}
        curves={curves}
        from={known.length ? start(range, end, Math.floor(first)) : end - 30}
        to={end}
        fill={curves.length === 1}
        {...rest}
      />
    </Section>
  );
}
