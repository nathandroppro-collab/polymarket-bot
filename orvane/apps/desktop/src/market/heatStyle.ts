import { heatColor, parseColor, STEPS, type Color } from "@orvane/renderer";
import type { MarketParams } from "./instruments";

/**
 * Couleurs de la heatmap, du vide aux plus gros ordres : toujours sur fond sombre, quel que
 * soit le thème. « thermal » passe du bleu nuit au bleu clair, puis au jaune, à l'orange et
 * au rouge : les murs se voient de loin.
 */
const RAMPS: Record<MarketParams["heatColors"], readonly string[]> = {
  thermal: ["#05070d", "#0a1a3c", "#0f3a86", "#1d7fd1", "#a6def5", "#ffe25a", "#ff8a1f", "#ff2b14"],
  violet: ["#0b0910", "#21183a", "#3b2a66", "#5d4494", "#8565bd", "#ac8ada", "#d0b6f0", "#f4eaff"],
  copper: ["#0b0806", "#2a1a10", "#4f2f1a", "#7d4a27", "#ae6c3b", "#d8935b", "#f0c092", "#fff0dc"],
  gray: ["#080808", "#1c1c1c", "#343434", "#545454", "#7c7c7c", "#a8a8a8", "#d4d4d4", "#ffffff"],
};
const parsed = new Map<string, readonly Color[]>();
export function heatRamp(name: MarketParams["heatColors"]): readonly Color[] {
  let colors = parsed.get(name);
  if (!colors) parsed.set(name, (colors = RAMPS[name].map((c) => parseColor(c))));
  return colors;
}
const css = ([r, g, b]: Color) => `rgb(${[r, g, b].map((v) => Math.round(v * 255)).join(" ")})`;
/** Dégradé CSS de la légende. */
export const heatGradient = (name: MarketParams["heatColors"]) =>
  `linear-gradient(to right, ${Array.from({ length: STEPS + 1 }, (_, i) =>
    css(heatColor(i / STEPS, heatRamp(name))),
  ).join(", ")})`;

/** Ce que règle un modèle ; le reste (instrument, groupe, absorption…) ne change pas. */
type Look = Pick<
  MarketParams,
  | "heatColors"
  | "scale"
  | "contrast"
  | "floor"
  | "ceiling"
  | "resting"
  | "smooth"
  | "detail"
  | "bubbles"
  | "bubbleStyle"
  | "dust"
  | "spacing"
  | "amounts"
  | "quotes"
  | "last"
  | "vwap"
  | "candles"
  | "book"
  | "depth"
  | "traded"
  | "strip"
>;
const STANDARD: Look = {
  heatColors: "thermal",
  scale: "log",
  contrast: 1.3,
  floor: 65,
  ceiling: 99.6,
  resting: 0,
  smooth: 1,
  detail: 4,
  bubbles: 1,
  bubbleStyle: "net",
  dust: 0,
  spacing: 15,
  amounts: false,
  quotes: true,
  last: true,
  vwap: false,
  candles: false,
  book: true,
  depth: false,
  traded: true,
  strip: "volume",
};
/** Modèles de réglage. */
export const LOOKS = {
  standard: STANDARD,
  /** Seulement les plus gros ordres au repos. */
  walls: { ...STANDARD, floor: 85, contrast: 0.9, bubbles: 0, depth: true },
  /** Les échanges d'abord, le carnet en fond. */
  trades: {
    ...STANDARD,
    contrast: 1.8,
    floor: 80,
    bubbles: 1.5,
    bubbleStyle: "pie",
    spacing: 25,
    amounts: true,
    strip: "cvd",
  },
  full: { ...STANDARD, vwap: true, candles: true, depth: true, amounts: true, strip: "delta" },
  sober: { ...STANDARD, heatColors: "gray", contrast: 1.8, bubbleStyle: "ring", traded: false },
} as const satisfies Record<string, Look>;
export type LookName = keyof typeof LOOKS;
export const lookOf = (p: MarketParams): LookName | null =>
  (Object.keys(LOOKS) as LookName[]).find((name) =>
    Object.entries(LOOKS[name]).every(([key, value]) => p[key as keyof Look] === value),
  ) ?? null;
