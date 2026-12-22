import type { Settings } from "./settings";

type Style = Pick<Settings, "timeZone" | "format">;

/** Créer un formateur coûte cent fois plus que s'en servir : chacun n'est créé qu'une fois. */
function cached<T>(create: (key: string) => T): (key: string) => T {
  const made = new Map<string, T>();
  return (key) => {
    let f = made.get(key);
    if (!f) made.set(key, (f = create(key)));
    return f;
  };
}

const DATE = { year: "numeric", month: "2-digit", day: "2-digit" } as const;
const MINUTE = { hour: "2-digit", minute: "2-digit" } as const;
const SECOND = { ...MINUTE, second: "2-digit" } as const;
const PRECISION = {
  second: SECOND,
  full: { ...DATE, ...SECOND },
  milli: { ...SECOND, fractionalSecondDigits: 3 },
  minute: MINUTE,
  day: { month: "2-digit", day: "2-digit" },
  date: { day: "2-digit", month: "2-digit", year: "2-digit" },
} satisfies Record<string, Intl.DateTimeFormatOptions>;
export type Precision = keyof typeof PRECISION;

const timeFormat = cached((key) => {
  const [format, zone, precision] = key.split("|") as [string, string, Precision];
  return new Intl.DateTimeFormat(format, {
    ...PRECISION[precision],
    ...(zone !== "local" && { timeZone: zone }),
  });
});
const numberFormat = cached((key) => {
  const [format, digits] = key.split("|") as [string, string];
  return new Intl.NumberFormat(format, {
    minimumFractionDigits: Number(digits),
    maximumFractionDigits: Number(digits),
  });
});
const zoneFormat = cached(
  (zone) =>
    new Intl.DateTimeFormat("en-US", {
      timeZoneName: "shortOffset",
      ...(zone !== "local" && { timeZone: zone }),
    }),
);

export function formatTime(ms: number, s: Style, precision: Precision = "second"): string {
  return timeFormat(`${s.format}|${s.timeZone}|${precision}`).format(ms);
}

export function zoneLabel(ms: number, s: Style): string {
  const parts = zoneFormat(s.timeZone).formatToParts(ms);
  return (parts.find((p) => p.type === "timeZoneName")?.value ?? "").replace("GMT", "UTC");
}

/** Écart avec UTC à cet instant, en millisecondes. */
export function zoneOffset(ms: number, s: Style): number {
  const [, sign, hours, minutes] = /([+-])(\d+)(?::(\d+))?/.exec(zoneLabel(ms, s)) ?? [];
  if (!sign) return 0;
  return (sign === "-" ? -1 : 1) * (Number(hours) * 60 + Number(minutes ?? 0)) * 60_000;
}

export function formatNumber(value: number, s: Style, digits = 0): string {
  // Un nombre qui s'arrondit à zéro s'écrit sans signe : « 0,00 », jamais « -0,00 ».
  const shown = Math.abs(value) < 0.5 * 10 ** -digits ? 0 : value;
  return numberFormat(`${s.format}|${digits}`).format(shown);
}

/** Une quantité trop petite pour la précision affichée n'est pas zéro : « <0,001 ». */
export function formatQuantity(value: number, s: Style, digits = 0): string {
  const least = 10 ** -digits;
  // Marge : 0,001 calculé en virgule flottante peut tomber juste au-dessous.
  if (value === 0 || Math.abs(value) >= least * (1 - 1e-9)) return formatNumber(value, s, digits);
  return value > 0 ? `<${formatNumber(least, s, digits)}` : `>${formatNumber(-least, s, digits)}`;
}
