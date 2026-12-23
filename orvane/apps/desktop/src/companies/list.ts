import { useSyncExternalStore } from "react";
import { fold } from "../commands/search";

/** Une société cotée aux États-Unis. */
export interface Listed {
  ticker: string;
  name: string;
  /** Numéro à la SEC. */
  cik: number;
  /** Activité, selon la nomenclature SIC. */
  sic: string;
  /** Autres symboles : une seconde catégorie d'actions. */
  others: string[];
}
/** « AAPL|Apple Inc.|320193|3571|AUTRE » par ligne, de la plus grande à la plus petite. */
export const parseList = (text: string): Listed[] =>
  text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [ticker = "", name = "", cik = "", sic = "", others = ""] = line.split("|");
      return { ticker, name, cik: Number(cik), sic, others: others.split(",").filter(Boolean) };
    });

/** « BRK.B », « BRK/B » et « BRK-B » désignent la même action. */
const plain = (ticker: string) => fold(ticker).toUpperCase().replace(/[./ ]/g, "-");
/** Société désignée par un de ses symboles, ou par son nom exact. */
export function findCompany(list: readonly Listed[], text: string): Listed | null {
  const wanted = plain(text.trim());
  if (!wanted) return null;
  return (
    list.find((c) => c.ticker === wanted || c.others.includes(wanted)) ??
    list.find((c) => plain(c.name) === wanted) ??
    null
  );
}
/** Symbole exact, début du symbole, début du nom, début d'un mot, puis le reste. */
export function searchCompanies(list: readonly Listed[], text: string, most: number): Listed[] {
  const wanted = plain(text.trim());
  if (!wanted) return list.slice(0, most);
  const rank = (c: Listed) => {
    const name = plain(c.name);
    if (c.ticker === wanted || c.others.includes(wanted)) return 5;
    if (name.startsWith(wanted)) return 4;
    if (c.ticker.startsWith(wanted)) return 3;
    if (name.includes(`-${wanted}`)) return 2;
    return name.includes(wanted) ? 1 : 0;
  };
  // La liste va de la plus grande à la plus petite : à rang égal, cet ordre reste.
  return list
    .map((c) => ({ c, rank: rank(c) }))
    .filter((x) => x.rank > 0)
    .sort((a, b) => b.rank - a.rank)
    .slice(0, most)
    .map((x) => x.c);
}
/** Sociétés d'activité proche, de taille comparable. */
export function peersOf(list: readonly Listed[], company: Listed, most: number): Listed[] {
  if (!company.sic) return [];
  // Un rang deux fois plus loin dans la liste éloigne autant qu'une activité seulement voisine.
  const size = (i: number) => Math.log2(i + 2);
  const own = size(list.indexOf(company));
  return list
    .map((c, i) => ({ c, far: Math.abs(size(i) - own) + (c.sic === company.sic ? 0 : 1) }))
    .filter(({ c }) => c !== company && c.sic.slice(0, 3) === company.sic.slice(0, 3))
    .sort((a, b) => a.far - b.far)
    .slice(0, most)
    .map((x) => x.c);
}

let list: readonly Listed[] = [];
let reading: Promise<readonly Listed[]> | undefined;
const readers = new Set<() => void>();
/** La liste est lue à la première demande, et une seule fois. */
export const loadCompanies = (): Promise<readonly Listed[]> =>
  (reading ??= import("./list.txt?raw").then((m) => {
    list = parseList(m.default);
    for (const tell of readers) tell();
    return list;
  }));
function subscribe(reader: () => void): () => void {
  readers.add(reader);
  void loadCompanies();
  return () => readers.delete(reader);
}
/** Vide tant que la liste n'est pas lue. */
export const useCompanies = (): readonly Listed[] => useSyncExternalStore(subscribe, () => list);
