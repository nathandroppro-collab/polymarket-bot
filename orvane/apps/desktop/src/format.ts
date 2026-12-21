import type { Settings } from "./settings";

type Style = Pick<Settings, "timeZone" | "format">;

export function formatTime(ms: number, s: Style, withDate = false): string {
  return new Intl.DateTimeFormat(s.format, {
    ...(withDate && { year: "numeric", month: "2-digit", day: "2-digit" }),
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    ...(s.timeZone !== "local" && { timeZone: s.timeZone }),
  }).format(ms);
}

export function zoneLabel(ms: number, s: Style): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZoneName: "shortOffset",
    ...(s.timeZone !== "local" && { timeZone: s.timeZone }),
  }).formatToParts(ms);
  return (parts.find((p) => p.type === "timeZoneName")?.value ?? "").replace("GMT", "UTC");
}

export function formatNumber(value: number, s: Style, digits = 0): string {
  return new Intl.NumberFormat(s.format, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}
