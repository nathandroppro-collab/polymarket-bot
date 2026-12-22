/** Champs d'une période : ouverture, haut, bas, clôture, VWAP, POC, VAH, VAL, estimé. */
const PERIOD = 9;
export interface Level {
  /** Rang du nom : 0 ouverture, 1 haut, 2 bas, 3 clôture, 4 VWAP, 5 POC, 6 VAH, 7 VAL. */
  name: number;
  week: boolean;
  price: number;
  /** POC et value area tirés de barres, et non de transactions. */
  estimated: boolean;
}
export interface Marks {
  levels: Level[];
  /** POC de jours passés que le prix n'a plus touché. */
  naked: { day: number; price: number; estimated: boolean }[];
  /** POC du jour à la fin de chaque barre : début de la barre, prix. */
  developing: (readonly [number, number])[];
}
export const NO_MARKS: Marks = { levels: [], naked: [], developing: [] };

/** Lit la réponse à une demande « marks », écrite par `crates/engine/src/marks.rs`. */
export function readMarks(b: Float64Array): Marks {
  if (b.length < 2 * PERIOD + 2) return NO_MARKS;
  const levels: Level[] = [];
  for (const week of [false, true])
    for (let name = 0; name < PERIOD - 1; name++) {
      const at = week ? PERIOD : 0;
      const price = b[at + name]!;
      if (!Number.isNaN(price))
        levels.push({ name, week, price, estimated: name > 4 && b[at + PERIOD - 1] === 1 });
    }
  let at = 2 * PERIOD;
  const naked = Array.from({ length: b[at++]! }, (_, i) => {
    const [day, price, estimated] = b.subarray(at + i * 3, at + i * 3 + 3);
    return { day: day!, price: price!, estimated: estimated === 1 };
  });
  at += naked.length * 3;
  const developing = Array.from(
    { length: b[at++]! },
    (_, i) => [b[at + i * 2]!, b[at + i * 2 + 1]!] as const,
  );
  return { levels, naked, developing };
}

const HEADER = 13;
const ROW = 5;
/** Volume par prix d'une période, tel que l'envoie la demande « profile ». */
export interface Profile {
  group: number;
  from: number;
  to: number;
  complete: boolean;
  poc: number;
  areaLow: number;
  areaHigh: number;
  /** Haut et bas de la première heure. */
  openHigh: number;
  openLow: number;
  vwap: number;
  spread: number;
  period: number;
  base: number;
  count: number;
  /** Achats, ventes, transactions, TPO, nœud. */
  at: (row: number, field: 0 | 1 | 2 | 3 | 4) => number;
  estimated: boolean;
}
export function readProfile(b: Float64Array, estimated: boolean): Profile | null {
  if (b.length <= HEADER) return null;
  const rows = b.slice(HEADER);
  return {
    group: b[0]!,
    from: b[1]!,
    to: b[2]!,
    complete: b[3] === 1,
    poc: b[4]!,
    areaLow: b[5]!,
    areaHigh: b[6]!,
    openHigh: b[7]!,
    openLow: b[8]!,
    vwap: b[9]!,
    spread: b[10]!,
    period: b[11]!,
    base: b[12]!,
    count: rows.length / ROW,
    at: (row, field) => rows[row * ROW + field]!,
    estimated,
  };
}
