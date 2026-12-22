import { DAY_MS, combine, rank } from "./math";
import type { Series } from "./source";

export const scale = (s: Series | undefined, by: number): Series | undefined =>
  s && { key: s.key, days: s.days, values: s.values.map((v) => v * by) };

/** Bilan de la Fed moins ce qui n'est pas dans l'économie : compte du Trésor et dépôts du jour. */
export function netLiquidity(
  assets: Series | undefined,
  treasury: Series | undefined,
  overnight: Series | undefined,
): Series {
  const held = combine("held", [assets, treasury], (a, t) => a - t);
  const out: Series = { key: "net", days: [], values: [] };
  held.days.forEach((day, i) => {
    const parked = overnight?.values[rank(overnight.days, day)];
    if (parked === undefined) return;
    out.days.push(day);
    out.values.push(held.values[i]! - parked);
  });
  return out;
}

/** Total des grandes banques, aux seuls mois où toutes ont publié. */
export function total(all: ReadonlyMap<string, Series>, codes: readonly string[]): Series {
  return combine(
    "total",
    codes.map((c) => all.get(c)),
    (...values) => values.reduce((n, v) => n + v, 0),
  );
}

/** Dernier relevé hebdomadaire de chaque mois terminé, daté de la fin du mois. */
export function monthEnds(s: Series | undefined): Series {
  const out: Series = { key: s?.key ?? "", days: [], values: [] };
  const newest = s?.days.at(-1) ?? 0;
  s?.days.forEach((day, i) => {
    const d = new Date(day * DAY_MS);
    const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0) / DAY_MS;
    // Un autre relevé tombera avant la fin de ce mois : il n'est pas fini.
    if (end - newest > 6) return;
    if (out.days.at(-1) === end) out.values[out.values.length - 1] = s.values[i]!;
    else {
      out.days.push(end);
      out.values.push(s.values[i]!);
    }
  });
  return out;
}
