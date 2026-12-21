import type { FunctionComponent } from "react";
import type { Dictionary } from "./i18n";

export type ModuleCode = Exclude<keyof Dictionary["title"], "ESPACE" | "THEME" | "FERMER">;

export interface PanelModule {
  code: ModuleCode;
  aliases: readonly string[];
  Panel: FunctionComponent;
}

/**
 * Catalogue des modules : tout fichier de `panels/` qui exporte `module` est
 * enregistré. Ajouter un panneau ne demande aucune modification du noyau.
 */
const files = import.meta.glob<{ module: PanelModule }>("./panels/*.tsx", { eager: true });

export const MODULES: readonly PanelModule[] = Object.values(files)
  .map((f) => f.module)
  .sort((a, b) => a.code.localeCompare(b.code));
