import { useMemo } from "react";
import { useDocument } from "../calc/useDocument";
import { parseWatch, type Watch } from "./lists";

export const useWatch = () => useDocument<Watch>("listes", parseWatch);
/** Toutes les paires suivies, dans une liste ou une autre. */
export function useWatched(): ReadonlySet<string> {
  const [watch] = useWatch();
  return useMemo(() => new Set(watch?.lists.flatMap((l) => l.symbols)), [watch]);
}
