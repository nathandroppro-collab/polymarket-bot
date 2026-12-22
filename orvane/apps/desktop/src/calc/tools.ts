/** Calculs des outils : rien n'est lu ailleurs que dans les valeurs saisies. */
import { cumulative, density, option, type OptionInput } from "./finance";

/** Inverse de la fonction de répartition normale, par dichotomie. */
export function quantile(p: number): number {
  let [low, high] = [-38, 38];
  for (let i = 0; i < 80; i++) {
    const middle = (low + high) / 2;
    if (cumulative(middle) < p) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** Volatilité qui redonne ce prix ; `null` si aucun niveau entre 0,01 % et 1000 % ne convient. */
export function impliedVolatility(o: OptionInput, price: number): number | null {
  const at = (volatility: number) => option({ ...o, volatility }).price;
  let [low, high] = [1e-4, 10];
  if (o.time <= 0 || price <= at(low) || price >= at(high)) return null;
  for (let i = 0; i < 80; i++) {
    const middle = (low + high) / 2;
    if (at(middle) < price) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

export const forward = (spot: number, carry: number, years: number) =>
  spot * Math.exp(carry * years);

/** Taylor (1993) : taux neutre + inflation + écarts d'inflation et de production pondérés. */
export const taylor = (t: {
  neutral: number;
  inflation: number;
  target: number;
  gap: number;
  weightInflation: number;
  weightGap: number;
}) => t.neutral + t.inflation + t.weightInflation * (t.inflation - t.target) + t.weightGap * t.gap;

export function capitalCost(c: {
  equity: number;
  debt: number;
  riskFree: number;
  beta: number;
  premium: number;
  debtRate: number;
  tax: number;
}) {
  const equityCost = c.riskFree + c.beta * c.premium;
  const debtCost = c.debtRate * (1 - c.tax);
  const share = c.equity + c.debt > 0 ? c.equity / (c.equity + c.debt) : 1;
  return { equityCost, debtCost, share, total: share * equityCost + (1 - share) * debtCost };
}

/** Z d'Altman (1968), sociétés industrielles cotées. */
export function altman(a: {
  assets: number;
  workingCapital: number;
  retained: number;
  ebit: number;
  marketCap: number;
  liabilities: number;
  sales: number;
}) {
  const parts = [
    (1.2 * a.workingCapital) / a.assets,
    (1.4 * a.retained) / a.assets,
    (3.3 * a.ebit) / a.assets,
    (0.6 * a.marketCap) / a.liabilities,
    a.sales / a.assets,
  ];
  return { parts, z: parts.reduce((x, y) => x + y, 0) };
}

/** Supports et résistances, de la troisième résistance au troisième support. */
export function pivots(high: number, low: number, close: number) {
  const range = high - low;
  const p = (high + low + close) / 3;
  const w = (high + low + 2 * close) / 4;
  const ladder = (up: number[], middle: number, down: number[]) => [
    ...up.toReversed(),
    middle,
    ...down,
  ];
  const steps = (from: number, sizes: number[], sign: 1 | -1) =>
    sizes.map((s) => from + sign * s * range);
  const camarilla = [1.1 / 12, 1.1 / 6, 1.1 / 4];
  const fibonacci = [0.382, 0.618, 1];
  return {
    classic: ladder([2 * p - low, p + range, high + 2 * (p - low)], p, [
      2 * p - high,
      p - range,
      low - 2 * (high - p),
    ]),
    fibonacci: ladder(steps(p, fibonacci, 1), p, steps(p, fibonacci, -1)),
    camarilla: ladder(steps(close, camarilla, 1), p, steps(close, camarilla, -1)),
    woodie: ladder([2 * w - low, w + range, high + 2 * (w - low)], w, [
      2 * w - high,
      w - range,
      low - 2 * (high - w),
    ]),
  };
}

/** Mise à fraction fixe : `odds` gagné par unité risquée, avec la probabilité `win`. */
export function kelly(win: number, odds: number, fraction: number, drawdown: number) {
  const best = win - (1 - win) / odds;
  const [up, down] = [Math.log(1 + fraction * odds), Math.log(1 - fraction)];
  const growth = win * up + (1 - win) * down;
  const variance = win * (1 - win) * (up - down) ** 2;
  // Mouvement brownien de même moyenne et même variance que le logarithme du capital.
  const ruin =
    fraction <= 0
      ? 0
      : growth <= 0
        ? 1
        : (1 - drawdown) ** ((2 * growth) / Math.max(variance, 1e-300));
  return { best, expectancy: win * odds - (1 - win), growth, ruin };
}

/** Prix de sortie qui annule le résultat, frais compris. */
export const breakEven = (long: boolean, entry: number, entryFee: number, exitFee: number) =>
  long ? (entry * (1 + entryFee)) / (1 - exitFee) : (entry * (1 - entryFee)) / (1 + exitFee);

/** Perte possible et perte moyenne au-delà, rendements normaux. */
export function valueAtRisk(
  value: number,
  volatility: number,
  drift: number,
  years: number,
  confidence: number,
) {
  const z = quantile(confidence);
  const spread = volatility * Math.sqrt(years);
  return {
    loss: value * (z * spread - drift * years),
    beyond: value * ((spread * density(z)) / (1 - confidence) - drift * years),
  };
}

/** Prix log-normal dans `years` années : centile, probabilités de finir au-delà et de toucher. */
export function projection(spot: number, drift: number, volatility: number, years: number) {
  const nu = drift - volatility ** 2 / 2;
  const spread = volatility * Math.sqrt(years);
  return {
    percentile: (p: number) => spot * Math.exp(nu * years + quantile(p) * spread),
    above: (level: number) => 1 - cumulative((Math.log(level / spot) - nu * years) / spread),
    /** Formule de réflexion : probabilité de toucher ce niveau avant l'échéance. */
    touch(level: number) {
      const side = level >= spot ? 1 : -1;
      const b = side * Math.log(level / spot);
      const v = side * nu;
      if (b === 0) return 1;
      const back = cumulative((-b - v * years) / spread);
      return Math.min(
        1,
        cumulative((-b + v * years) / spread) +
          (back === 0 ? 0 : Math.exp((2 * v * b) / volatility ** 2) * back),
      );
    },
  };
}

/** Valeur à la fin de chaque année, versements en fin de mois. */
export function savings(start: number, monthly: number, rate: number, years: number): number[] {
  const step = (1 + rate) ** (1 / 12);
  const out = [start];
  let value = start;
  for (let m = 1; m <= years * 12; m++) {
    value = value * step + monthly;
    if (m % 12 === 0) out.push(value);
  }
  return out;
}

const DAY = 86_400_000;
const weekday = (year: number, month: number, day: number) =>
  new Date(Date.UTC(year, month, day)).getUTCDay();
/** Énième jour de la semaine du mois ; 5 = vendredi. Heure : minuit UTC. */
export const nth = (year: number, month: number, day: number, n: number) =>
  Date.UTC(year, month, 1 + ((day - weekday(year, month, 1) + 7) % 7) + 7 * (n - 1));
export function lastOf(year: number, month: number, day: number): number {
  const end = new Date(Date.UTC(year, month + 1, 0));
  return end.getTime() - ((end.getUTCDay() - day + 7) % 7) * DAY;
}
/** Échéances d'après les règles des bourses, sans les jours fériés. */
export function expiries(from: number, months: number) {
  const start = new Date(from);
  const out: { ms: number; kind: "options" | "index" | "imm" | "vix" | "deribit" }[] = [];
  for (let i = 0; i <= months; i++) {
    const [y, m] = [start.getUTCFullYear(), start.getUTCMonth() + i];
    const quarter = (((m % 12) + 12) % 12) % 3 === 2;
    out.push({ ms: nth(y, m, 5, 3), kind: "options" }, { ms: lastOf(y, m, 5), kind: "deribit" });
    // Trente jours avant le troisième vendredi du mois suivant.
    out.push({ ms: nth(y, m + 1, 5, 3) - 30 * DAY, kind: "vix" });
    if (quarter)
      out.push({ ms: nth(y, m, 5, 3), kind: "index" }, { ms: nth(y, m, 3, 3), kind: "imm" });
  }
  const today = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  return out.filter((e) => e.ms >= today).sort((a, b) => a.ms - b.ms);
}

export interface Venue {
  name: string;
  zone: string;
  /** Code du pays, et longitude et latitude de la ville. */
  country: string;
  at: readonly [number, number];
  /** Minutes locales d'ouverture et de fermeture, pauses comprises entre les deux. */
  hours: readonly (readonly [number, number])[];
  /** Jours locaux d'ouverture ; 0 : dimanche. */
  days: readonly number[];
}
const time = (text: string) =>
  text.split(" ").map((span) => {
    const [a = 0, b = 0] = span.split("-").map((h) => {
      const [hour = 0, minute = 0] = h.split(":").map(Number);
      return hour * 60 + minute;
    });
    return [a, b] as const;
  });
const WEEK = [1, 2, 3, 4, 5];
const venue = (
  name: string,
  country: string,
  at: readonly [number, number],
  zone: string,
  hours: string,
  days = WEEK,
): Venue => ({ name, country, at, zone, hours: time(hours), days });
export const VENUES: readonly Venue[] = [
  venue("Sydney", "AU", [151.2, -33.9], "Australia/Sydney", "10:00-16:00"),
  venue("Tokyo", "JP", [139.8, 35.7], "Asia/Tokyo", "9:00-11:30 12:30-15:30"),
  venue("Séoul|Seoul", "KR", [127, 37.5], "Asia/Seoul", "9:00-15:30"),
  venue("Taipei", "TW", [121.5, 25], "Asia/Taipei", "9:00-13:30"),
  venue("Shanghai", "CN", [121.5, 31.2], "Asia/Shanghai", "9:30-11:30 13:00-15:00"),
  venue("Hong Kong", "HK", [114.2, 22.3], "Asia/Hong_Kong", "9:30-12:00 13:00-16:00"),
  venue("Singapour|Singapore", "SG", [103.8, 1.3], "Asia/Singapore", "9:00-12:00 13:00-17:00"),
  venue("Mumbai", "IN", [72.9, 19], "Asia/Kolkata", "9:15-15:30"),
  venue("Riyad|Riyadh", "SA", [46.7, 24.7], "Asia/Riyadh", "10:00-15:00", [0, 1, 2, 3, 4]),
  venue("Johannesburg", "ZA", [28, -26.2], "Africa/Johannesburg", "9:00-17:00"),
  venue("Francfort|Frankfurt", "DE", [8.7, 50.1], "Europe/Berlin", "9:00-17:30"),
  venue("Paris", "FR", [2.4, 48.9], "Europe/Paris", "9:00-17:30"),
  venue("Madrid", "ES", [-3.7, 40.4], "Europe/Madrid", "9:00-17:30"),
  venue("Milan", "IT", [9.2, 45.5], "Europe/Rome", "9:00-17:30"),
  venue("Zurich", "CH", [8.5, 47.4], "Europe/Zurich", "9:00-17:20"),
  venue("Stockholm", "SE", [18.1, 59.3], "Europe/Stockholm", "9:00-17:30"),
  venue("Londres|London", "GB", [-0.1, 51.5], "Europe/London", "8:00-16:30"),
  venue("New York", "US", [-74, 40.7], "America/New_York", "9:30-16:00"),
  venue("Toronto", "CA", [-79.4, 43.7], "America/Toronto", "9:30-16:00"),
];
const clocks = new Map<string, Intl.DateTimeFormat>();
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Jour et minute à l'heure de la place. */
export function local(ms: number, zone: string): { day: number; minute: number } {
  let f = clocks.get(zone);
  if (!f)
    clocks.set(
      zone,
      (f = new Intl.DateTimeFormat("en-GB", {
        timeZone: zone,
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })),
    );
  const part = Object.fromEntries(f.formatToParts(ms).map((p) => [p.type, p.value]));
  return {
    day: DAYS.indexOf(part["weekday"]!),
    minute: Number(part["hour"]) * 60 + Number(part["minute"]),
  };
}
export function isOpen(v: Venue, ms: number): boolean {
  const { day, minute } = local(ms, v.zone);
  return v.days.includes(day) && v.hours.some(([a, b]) => minute >= a && minute < b);
}
/** Prochain changement d'état, à la minute près. */
export function nextChange(v: Venue, ms: number): number {
  const now = isOpen(v, ms);
  const minute = 60_000;
  let at = Math.floor(ms / minute) * minute;
  // Un quart d'heure est plus court que toute séance et toute pause.
  while (isOpen(v, at + 15 * minute) === now) at += 15 * minute;
  do at += minute;
  while (isOpen(v, at) === now);
  return at;
}

/** Combien d'unités de base vaut chaque unité. */
export const UNITS: Record<string, readonly (readonly [string, number])[]> = {
  "Métaux précieux|Precious metals": [
    ["Once troy|Troy ounce", 31.1034768],
    ["Gramme|Gram", 1],
    ["Kilogramme|Kilogram", 1000],
    ["Livre|Pound", 453.59237],
    ["Tonne|Metric ton", 1e6],
  ],
  "Pétrole|Oil": [
    ["Baril|Barrel", 158.987294928],
    ["Gallon US|US gallon", 3.785411784],
    ["Litre", 1],
    ["Mètre cube|Cubic metre", 1000],
  ],
  "Énergie|Energy": [
    ["MMBtu", 1.05505585262],
    ["Therm", 0.105505585262],
    ["MWh", 3.6],
    ["Gigajoule", 1],
  ],
  "Blé et soja|Wheat and soybeans": [
    ["Boisseau|Bushel", 27.2155422],
    ["Tonne|Metric ton", 1000],
    ["Kilogramme|Kilogram", 1],
  ],
  "Maïs|Corn": [
    ["Boisseau|Bushel", 25.40117272],
    ["Tonne|Metric ton", 1000],
    ["Kilogramme|Kilogram", 1],
  ],
};
