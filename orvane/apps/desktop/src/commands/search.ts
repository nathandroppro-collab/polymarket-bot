export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

function isSubsequence(needle: string, hay: string): boolean {
  let i = 0;
  for (const c of hay) if (c === needle[i]) i += 1;
  return i === needle.length;
}

/** Score d'un nom pour une requête ; 0 = aucun rapport. */
export function score(query: string, codes: readonly string[], title: string): number {
  const q = fold(query);
  if (!q) return 1;
  const keys = codes.map(fold);
  const label = fold(title);
  if (keys.includes(q)) return 100;
  if (keys.some((k) => k.startsWith(q))) return 80;
  if (label.split(/[\s']+/).some((w) => w.startsWith(q))) return 60;
  if (label.includes(q)) return 40;
  if (q.length > 1 && keys.some((k) => isSubsequence(q, k))) return 20;
  return 0;
}
