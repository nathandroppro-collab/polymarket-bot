import { isReplay } from "../pairs/venue";

let replayMs = 0;
/** Heure du replay, lue avec chaque image du moteur ; 0 s'il n'y en a pas. */
export function setReplayClock(ms: number): void {
  replayMs = ms;
}
/** Maintenant, pour ce marché : l'heure du replay s'il est rejoué. */
export const nowOf = (symbol: string): number =>
  isReplay(symbol) && replayMs ? replayMs : Date.now();
