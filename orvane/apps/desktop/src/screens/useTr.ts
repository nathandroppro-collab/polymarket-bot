import { useApp } from "../state";
import { tr } from "./model";

/** Traduit un texte « français|anglais ». */
export function useTr(): (text: string) => string {
  const language = useApp((s) => s.settings.language);
  return (text) => tr(text, language);
}
