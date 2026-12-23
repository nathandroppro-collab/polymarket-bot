import { useEffect, useState } from "react";

const HOUR = 3_600_000;
/** Fin de l'heure en cours, en jours : le bord droit d'une courbe horaire, qui ne bouge qu'une fois par heure. */
export const useHour = () => Math.ceil(useNow(60_000) / HOUR) / 24;

/** Heure courante, relue toutes les `every` millisecondes. */
export function useNow(every: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}
