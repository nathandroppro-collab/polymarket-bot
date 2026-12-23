import type { FunctionComponent } from "react";
import type { Dictionary } from "./i18n";

export type ModuleCode = Exclude<keyof Dictionary["title"], "ESPACE" | "THEME" | "FERMER">;

export interface PanelProps {
  id: string;
  /** Réglages propres au panneau, enregistrés avec la disposition. */
  params: unknown;
}
export interface PanelModule {
  code: ModuleCode;
  aliases: readonly string[];
  Panel: FunctionComponent<PanelProps>;
  /** Le panneau montre un instrument et peut être ouvert plusieurs fois. */
  market?: true;
  /** Le panneau montre des options, du moment ou de l'instant rejoué. */
  options?: true;
  /** Le contenu va jusqu'aux bords du panneau. */
  flush?: true;
  /** La mise en page existe, la source n'est pas encore branchée. */
  waiting?: true;
  /** L'écran montre une société cotée : « FUND MSFT » ou « MSFT FUND ». */
  company?: true;
  /** Réglages qui ouvrent l'écran sur un pays : « PAYS Japon », ou un clic sur le globe. */
  country?: (code: string) => object;
}

export { GROUPS, type GroupId } from "./groups";

/**
 * Catalogue des modules : tout fichier de `panels/` qui exporte `module` est
 * enregistré, comme chaque élément d'un export `modules`. Ajouter un panneau ne demande aucune modification du noyau.
 */
const files = import.meta.glob<{ module?: PanelModule; modules?: PanelModule[] }>(
  "./panels/*.tsx",
  { eager: true },
);

export const MODULES: readonly PanelModule[] = Object.values(files)
  .flatMap((f) => f.modules ?? (f.module ? [f.module] : []))
  .sort((a, b) => a.code.localeCompare(b.code));
