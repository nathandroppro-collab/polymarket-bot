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
  market: [
    "GRAPH",
    "LISTE",
    "MONDE",
    "INDICES",
    "ACTIFS",
    "CARTE",
    "INFO",
    "COMPARE",
    "AMPLEUR",
    "ROTATION",
    "SAISON",
    "SENTIMENT",
    "PREVISIONS",
    "HORLOGE",
  ],
  crypto: [
    "CRYPTO",
    "LIQUID",
    "BASE",
    "ARBITRAGE",
    "ONCHAIN",
    "STABLES",
    "DEFI",
    "FLUXBTC",
    "DEBLOCAGES",
  ],
  flow: ["FLOW", "HEAT", "DOM", "TAPE", "PROFIL", "CVD", "AGREGE", "ICEBERG", "BLOCS", "REPLAY"],
  options: [
    "OPTION",
    "STRAT",
    "OPTIONS",
    "VOL",
    "SKEW",
    "REALISE",
    "DISTRIB",
    "GEX",
    "GRECS",
    "DOULEUR",
    "FLUX",
    "VIX",
    "OPTSCAN",
    "ECHEANCES",
  ],
  macro: [
    "CAL",
    "MACRO",
    "PAYS",
    "CONSENSUS",
    "SURPRISES",
    "INFLATION",
    "EMPLOI",
    "LIQUIDITE",
    "RECESSION",
    "COMMERCE",
    "IMMOBILIER",
    "BANQUES",
    "PROBAS",
    "DISCOURS",
    "TAYLOR",
  ],
  rates: [
    "TAUX",
    "SOUVERAINS",
    "REELS",
    "MONETAIRE",
    "SWAPS",
    "ADJUDICATIONS",
    "OBLIG",
    "OBLIGSCAN",
    "EMISSIONS",
    "CREDIT",
    "CDS",
    "NOTATIONS",
  ],
  currency: ["FX", "CROISES", "FORCEFX", "PORTAGE", "VOLFX", "PARITES", "TERME"],
  commodity: [
    "MATIERES",
    "METAUX",
    "ENERGIE",
    "COURBES",
    "STOCKS",
    "AGRI",
    "METEO",
    "ELECTRICITE",
    "COT",
    "UNITES",
  ],
  company: [
    "FUND",
    "RATIOS",
    "SEGMENTS",
    "VALO",
    "CMPC",
    "SANTE",
    "PAIRS",
    "SECTORIEL",
    "RESULTATS",
    "ESTIMATIONS",
    "CALRES",
    "TRANSCRITS",
    "ANALYSTES",
    "ACTIONNAIRES",
    "DIRIGEANTS",
    "INITIES",
    "DIVIDENDES",
    "RACHATS",
    "DECOUVERT",
    "DETTE",
    "DEFAUT",
    "FUSIONS",
    "IPO",
    "DOCS",
    "EVENTS",
    "CHAINE",
    "ESG",
  ],
  funds: ["ETF", "FONDS", "FLUXFONDS", "GERANTS", "MEMBRES"],
  news: ["DEPECHES", "ACTU", "TENDANCES"],
  quant: [
    "SCAN",
    "SIGNAUX",
    "CORR",
    "REGRESSION",
    "FACTEURS",
    "OPTIMISER",
    "REGIMES",
    "ETUDE",
    "PROJECTION",
    "LAB",
  ],
  risk: [
    "RISQUE",
    "RISQUEPF",
    "STRESS",
    "VAR",
    "COUVERTURE",
    "KELLY",
    "PIVOTS",
    "SEUIL",
    "MOYENNE",
    "INTERETS",
  ],
  desk: ["TICKET", "ALGOS", "EXECUTION", "PORTEF", "ATTRIBUTION", "JOURNAL", "ALERTES", "NOTES"],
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
