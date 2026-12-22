import { DENSITIES, PALETTES, THEMES, type Density, type Palette, type Theme } from "@orvane/ui";
import { ACTIONS, type ActionId } from "./shortcuts";

export const LANGUAGES = ["fr", "en"] as const;
export type Language = (typeof LANGUAGES)[number];
export const FORMATS = ["fr-FR", "en-GB", "en-US", "de-CH"] as const;
export type Format = (typeof FORMATS)[number];
export const HISTORY_LIMIT = 50;
export const RECORDING_LIMITS = [5, 10, 25, 50, 100, 250, 500] as const;

export interface Settings {
  language: Language;
  theme: Theme;
  density: Density;
  /** Couleurs d'achat et de vente. */
  palette: Palette;
  /** Lu aussi par le moteur. */
  recording: { enabled: boolean; maxGigabytes: number };
  /** Nom IANA, ou « local » pour suivre le système. */
  timeZone: string;
  format: Format;
  /** Raccourcis modifiés ; les autres gardent leur valeur d'origine. */
  shortcuts: Partial<Record<ActionId, string>>;
  history: string[];
  /** Rubriques du menu repliées. */
  folded: string[];
  motion: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  language: "fr",
  theme: "dark",
  density: "compact",
  palette: "standard",
  recording: { enabled: true, maxGigabytes: 50 },
  timeZone: "local",
  format: "fr-FR",
  shortcuts: {},
  history: [],
  folded: [],
  motion: true,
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
  const recording = (r["recording"] ?? {}) as Record<string, unknown>;
  return {
    folded: Array.isArray(r["folded"])
      ? r["folded"].filter((g): g is string => typeof g === "string")
      : DEFAULT_SETTINGS.folded,
    motion: r["motion"] !== false,
    language: oneOf(LANGUAGES, r["language"], DEFAULT_SETTINGS.language),
    theme: oneOf(THEMES, r["theme"], DEFAULT_SETTINGS.theme),
    density: oneOf(DENSITIES, r["density"], DEFAULT_SETTINGS.density),
    palette: oneOf(PALETTES, r["palette"], DEFAULT_SETTINGS.palette),
    recording: {
      enabled: recording["enabled"] !== false,
      maxGigabytes:
        RECORDING_LIMITS.find((g) => g === recording["maxGigabytes"]) ??
        DEFAULT_SETTINGS.recording.maxGigabytes,
    },
    timeZone: typeof zone === "string" && isTimeZone(zone) ? zone : DEFAULT_SETTINGS.timeZone,
    format: oneOf(FORMATS, r["format"], DEFAULT_SETTINGS.format),
    shortcuts,
    history: Array.isArray(r["history"])
      ? r["history"].filter((h): h is string => typeof h === "string").slice(0, HISTORY_LIMIT)
      : [],
  };
}
