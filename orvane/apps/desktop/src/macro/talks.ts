import type { News, Speech } from "./source";

export interface Talk extends News {
  kind: Speech;
  person: string;
  ms: number;
}
const FILE = /\/([a-z]+)(\d{4})(\d{2})(\d{2})[a-z]?\.htm$/;
/**
 * Intervenant, titre et date d'un texte de la Fed. L'adresse donne le nom et le jour : elle
 * corrige les entrées que le flux date de 1899, et les titres sans nom.
 */
export function talk({ kind, ...n }: News): Talk | null {
  if (kind !== "speech" && kind !== "testimony" && kind !== "release") return null;
  const [, slug = "", year, month, day] = FILE.exec(n.link) ?? [];
  let ms = Date.parse(n.date);
  if (!(ms > Date.UTC(1990, 0, 1)) && year)
    ms = Date.UTC(Number(year), Number(month) - 1, Number(day), 12);
  if (!(ms > Date.UTC(1990, 0, 1))) return null;
  const detail = n.detail.replace(/^(?:Speech|Testimony|Discussion)\s+/, "");
  const own = { ...n, kind, detail, ms };
  if (kind === "release") return { ...own, person: "" };
  const cut = n.title.indexOf(", ");
  const head = cut < 0 ? "" : n.title.slice(0, cut);
  if (head && (!slug || head.toLowerCase().replace(/[^a-z]/g, "") === slug))
    return { ...own, person: head, title: n.title.slice(cut + 2) };
  return { ...own, person: slug ? slug[0]!.toUpperCase() + slug.slice(1) : head };
}
