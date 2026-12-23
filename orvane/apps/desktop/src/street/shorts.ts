import type { Shorted, Shorts } from "../macro/source";

/** La source coupe les noms à trente lettres : le genre du titre, souvent entamé, s'en va. */
export const tidy = (name: string) =>
  name
    .replace(/ common (?:stock|shares?)\b.*$/i, "")
    .replace(name.length > 27 ? / (?:c|co|com|comm|commo|common(?: s\w*)?)$/i : /$^/, "")
    .replace(/[,\s]+$/, "");

/** Une position vendeuse et ce qu'on en déduit. */
export interface Position extends Shorted {
  now: number;
  /** Variation depuis le relevé précédent et depuis le plus ancien, en % ; `null` : inconnue. */
  move: number | null;
  year: number | null;
  /** Séances de volume moyen qu'il faudrait pour tout racheter. */
  cover: number | null;
  /** Positions comptées dans les mêmes actions que la dernière. */
  same: number[];
}
const change = (now: number, before: number | null | undefined) =>
  before ? (now / before - 1) * 100 : null;
export function positions({ rows }: Shorts): Position[] {
  return rows.flatMap((r) => {
    const now = r.positions.at(-1);
    if (now === null || now === undefined) return [];
    // Une division d'actions change l'unité : on ne compare rien au travers.
    const from = r.splits?.at(-1) ?? 0;
    const last = r.positions.length - 1;
    return [
      {
        ...r,
        name: tidy(r.name),
        now,
        move: from < last || !last ? change(now, r.positions[last - 1]) : null,
        year: from ? null : change(now, r.positions[0]),
        cover: r.volume ? now / r.volume : null,
        same: r.positions.slice(from).filter((p) => p !== null),
      },
    ];
  });
}
export const RANKINGS = ["cover", "size", "rise", "fall", "share"] as const;
export type Ranking = (typeof RANKINGS)[number];
const KEYS: Record<Ranking, (p: Position) => number | null> = {
  cover: (p) => p.cover,
  size: (p) => p.now,
  rise: (p) => p.move,
  fall: (p) => (p.move === null ? null : -p.move),
  share: (p) => p.monthShare,
};
/**
 * Premiers titres d'un classement, parmi ceux qui s'échangent assez, bons de souscription exclus,
 * ou parmi ceux que le texte désigne.
 */
export function ranked(
  all: readonly Position[],
  by: Ranking,
  least: number,
  text: string,
  count = 200,
): Position[] {
  const wanted = text.trim().toUpperCase();
  const key = KEYS[by];
  return all
    .filter((p) =>
      wanted
        ? p.symbol.startsWith(wanted) || p.name.toUpperCase().includes(wanted)
        : p.volume >= least && !/\bwarrants?\b/i.test(p.name),
    )
    .filter((p) => key(p) !== null)
    .sort((a, b) => key(b)! - key(a)!)
    .slice(0, count);
}
