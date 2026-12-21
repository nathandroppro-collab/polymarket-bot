import { DENSITIES, THEMES, type Density, type Theme } from "@orvane/ui";
import { ACTIONS, type ActionId } from "./shortcuts";

export const LANGUAGES = ["fr", "en"] as const;
export type Language = (typeof LANGUAGES)[number];
export const FORMATS = ["fr-FR", "en-GB", "en-US", "de-CH"] as const;
export type Format = (typeof FORMATS)[number];
export const HISTORY_LIMIT = 50;

export interface Settings {
  language: Language;
  theme: Theme;
  density: Density;
  /** Nom IANA, ou « local » pour suivre le système. */
  timeZone: string;
  format: Format;
  /** Raccourcis modifiés ; les autres gardent leur valeur d'origine. */
  shortcuts: Partial<Record<ActionId, string>>;
  history: string[];
}

export const DEFAULT_SETTINGS: Settings = {
  language: "fr",
  theme: "dark",
  density: "normal",
  timeZone: "local",
  format: "fr-FR",
  shortcuts: {},
  history: [],
};

export function isTimeZone(zone: string): boolean {
  if (zone === "local") return true;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function oneOf<T extends string>(values: readonly T[], value: unknown, fallback: T): T {
  return values.find((v) => v === value) ?? fallback;
}

/** Relit des réglages stockés : une valeur invalide reprend sa valeur d'origine. */
export function parseSettings(raw: unknown): Settings {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const stored = (typeof r["shortcuts"] === "object" ? (r["shortcuts"] ?? {}) : {}) as Record<
    string,
    unknown
  >;
  const shortcuts: Settings["shortcuts"] = {};
  for (const { id } of ACTIONS) {
    const combo = stored[id];
    if (typeof combo === "string") shortcuts[id] = combo;
  }
  const zone = r["timeZone"];
  return {
    language: oneOf(LANGUAGES, r["language"], DEFAULT_SETTINGS.language),
    theme: oneOf(THEMES, r["theme"], DEFAULT_SETTINGS.theme),
    density: oneOf(DENSITIES, r["density"], DEFAULT_SETTINGS.density),
    timeZone: typeof zone === "string" && isTimeZone(zone) ? zone : DEFAULT_SETTINGS.timeZone,
    format: oneOf(FORMATS, r["format"], DEFAULT_SETTINGS.format),
    shortcuts,
    history: Array.isArray(r["history"])
      ? r["history"].filter((h): h is string => typeof h === "string").slice(0, HISTORY_LIMIT)
      : [],
  };
}
