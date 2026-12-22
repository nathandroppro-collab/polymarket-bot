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
  /** Le contenu va jusqu'aux bords du panneau. */
  flush?: true;
  /** La mise en page existe, la source n'est pas encore branchée. */
  waiting?: true;
}

/** Rubriques du menu, dans l'ordre d'affichage. Un module absent d'ici manquerait au menu. */
export const GROUPS = {
  market: ["GRAPH", "LISTE", "MONDE", "CARTE", "INFO", "FX", "CRYPTO", "METAUX", "ENERGIE", "COT"],
  flow: ["FLOW", "HEAT", "DOM", "TAPE", "PROFIL", "CVD", "REPLAY"],
  options: ["OPTIONS", "VOL", "GEX", "FLUX", "STRAT"],
  macro: ["ACTU", "CAL", "MACRO", "BANQUES", "TAUX", "OBLIG"],
  company: [
    "FUND",
    "VALO",
    "PAIRS",
    "RESULTATS",
    "ANALYSTES",
    "ACTIONNAIRES",
    "DOCS",
    "EVENTS",
    "CHAINE",
    "ESG",
  ],
  quant: ["SCAN", "CORR", "LAB"],
  desk: ["TICKET", "PORTEF", "RISQUE", "JOURNAL", "ALERTES"],
  system: ["SOURCES", "ESPACES", "REGLAGES", "DIAG", "AIDE"],
} satisfies Record<string, readonly ModuleCode[]>;
export type GroupId = keyof typeof GROUPS;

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
