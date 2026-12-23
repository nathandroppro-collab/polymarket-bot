/**
 * Volatilité, ventes à découvert, taux, énergie, récoltes, météo et annonces fabriqués pour tester
 * l'interface. L'écran porte en permanence le bandeau « DONNÉES DE TEST ».
 */
import { daily, end, make, noise, seed, wave } from "../macro/made";
import { DAY_MS, today, yearOf } from "../macro/math";
import type {
  Contents,
  Crop,
  Degrees,
  News,
  Projected,
  Query,
  Round,
  Series,
  Shorted,
} from "../macro/source";

const HOUR_MS = 3_600_000;
const round = (v: number, digits = 2) => Number(v.toFixed(digits));

function volatility(): Series[] {
  const days = daily(30);
  // Des secousses rares, qui retombent en quelques semaines.
  const shock = (d: number) => {
    let sum = 0;
    for (let k = 0; k < 12; k++) {
      const since = d - (end - 10_600 + k * 900 + Math.floor(noise(k) * 500));
      if (since >= 0) sum += (12 + 45 * noise(k + 0.5)) * Math.exp(-since / 45);
    }
    return sum;
  };
  const vix = (d: number) => Math.max(9.2, 14 + wave("vix", d, 0, 4) + shock(d) + 1.6 * noise(d));
  let price = 340;
  const index = make("SPX", days, (d) => {
    price *= Math.exp(0.0006 + (noise(d + 0.3) - 0.5) * 0.0016 * vix(d) - 0.0004 * shock(d) * 0.4);
    return price;
  });
  const scaled = (key: string, f: (v: number, d: number) => number) =>
    make(key, days, (d) => round(f(vix(d), d)));
  return [
    scaled("VIX", (v) => v),
    scaled("VIX9D", (v) => v * 1.12 - 2.4),
    scaled("VIX3M", (v) => 7 + v * 0.68),
    scaled("VIX6M", (v) => 9.4 + v * 0.57),
    scaled("VVIX", (v, d) => 70 + v * 1.4 + 6 * noise(d + 0.7)),
    scaled("SKEW", (_, d) => wave("skew", d, 135, 16)),
    scaled("VXN", (v) => 3 + v * 1.12),
    scaled("OVX", (v, d) => 22 + v * 0.8 + wave("ovx", d, 0, 7)),
    scaled("GVZ", (v, d) => 9 + v * 0.42 + wave("gvz", d, 0, 3)),
    index,
  ];
}

const NAMES =
  "AAPL Apple;MSFT Microsoft;NVDA Nvidia;AMZN Amazon;TSLA Tesla;META Meta;AMD AMD;INTC Intel;GME GameStop;CVNA Carvana;BYND Beyond Meat;SMCI Super Micro;PLTR Palantir;COIN Coinbase;MSTR Strategy;KSS Kohl's;LCID Lucid;RIVN Rivian;UPST Upstart;AI C3.ai;F Ford;T AT&T;PFE Pfizer;XOM Exxon;JPM JPMorgan;BAC Bank of America;DIS Disney;NKE Nike;SBUX Starbucks;BA Boeing;GE GE Aerospace;CAT Caterpillar;MRNA Moderna;SNAP Snap;ROKU Roku;DKNG DraftKings;HOOD Robinhood;SOFI SoFi;PLUG Plug Power;CHWY Chewy"
    .split(";")
    .map((t) => [t.slice(0, t.indexOf(" ")), t.slice(t.indexOf(" ") + 1)] as const);
function shorts(): Contents["shorts"] {
  const days = Array.from({ length: 24 }, (_, i) => end - 23 - (23 - i) * 15);
  const rows = NAMES.map(([symbol, name], i): Shorted => {
    const [size, volume] = [2e6 + 9e7 * noise(i) ** 2, 1e6 + 6e7 * noise(i + 0.4) ** 2];
    const at = (k: number) => size * (1 + 0.5 * Math.sin(k / 5 + i) + 0.12 * noise(i * 31 + k));
    return {
      ...{ symbol, name: `${name} de test`, market: i % 3 ? "NYSE" : "NNM" },
      // Deux titres n'étaient pas encore cotés il y a un an.
      positions: days.map((_, k) => (i % 17 === 9 && k < 8 ? null : Math.round(at(k)))),
      ...(i % 19 === 5 && { splits: [15] }),
      ...{ volume: Math.round(volume), dayShare: round(0.3 + 0.4 * noise(i + 0.7), 4) },
      monthShare: round(0.35 + 0.25 * noise(i + 0.9), 4),
    };
  });
  return { days, session: end, rows };
}

function sovereigns(): Series[] {
  const days = daily(10, end - 1);
  const curve = (code: string, level: number, terms: readonly number[]) =>
    terms.map((years) =>
      make(`${code}|${years}Y`, days, (d) =>
        round(wave(code, d, level, 1.1) + 0.55 * Math.log1p(years) - 0.8, 3),
      ),
    );
  const ends = days.filter((d, i) => {
    const month = (x: number) => new Date(x * DAY_MS).getUTCMonth();
    return i + 1 < days.length && month(d) !== month(days[i + 1]!);
  });
  const euro = { FR: 3.4, IT: 3.6, ES: 3.2, NL: 2.9, BE: 3.3, AT: 3.1, PT: 3.1, GR: 3.4, IE: 2.9 };
  return [
    ...curve("DE", 2.3, [1, 2, 5, 7, 10, 20, 30]),
    ...curve("JP", 1.6, [1, 2, 3, 5, 7, 10, 20, 30]),
    ...curve("GB", 3.9, [5, 10, 20]),
    ...curve("CA", 2.9, [2, 3, 5, 7, 10, 30]),
    ...Object.entries({ ...euro, FI: 3.1, DE: 2.6 }).map(([code, level]) =>
      make(`M|${code}`, ends, (d) => round(wave(code, d, level, 1.1), 3)),
    ),
  ];
}

function prospects(): Series[] {
  const now = yearOf(today());
  const ends = Array.from({ length: 6 }, (_, i) => Date.UTC(now - 3 + i, 11, 31) / DAY_MS);
  // Des régions, puis des pays.
  const codes =
    "XW 5R Z4 8S US XM CN JP GB IN CA BR AU KR MX CH SE NO NZ FR DE IT ES NL PL TR ZA NG EG SA AE ID TH VN MY PH AR CL CO PE";
  return [
    ...codes.split(" ").map((code) => {
      const usual = 0.8 + 5 * noise(seed(code));
      return make(code, ends, (d) => round(usual + wave(code, d * 3, 0, 1.2), 1));
    }),
    { key: "updated", days: [Date.UTC(now, 5, 11) / DAY_MS], values: [1] },
  ];
}

/** Réunions de projection de la Fed : mars, juin, septembre et décembre. */
function rounds(): Round[] {
  const year = yearOf(today());
  const all: Round[] = [];
  for (let y = year - 3; y <= year; y++)
    for (const month of [2, 5, 8, 11]) {
      const day = Date.UTC(y, month, 17) / DAY_MS;
      if (day > today()) break;
      const horizons = [
        ...Array.from({ length: month > 6 ? 4 : 3 }, (_, i) => `${y + i}`),
        "longer",
      ];
      const line = (key: Projected["key"], level: number, wide: number): Projected => {
        const median = horizons.map((h, i) =>
          key === "core" && h === "longer"
            ? null
            : round(level + (h === "longer" ? -0.4 : wave(key + h, day * 4, 0, wide) - 0.2 * i), 1),
        );
        const around = (by: number) =>
          median.map((v): [number, number] | null =>
            v === null ? null : [round(v - by, 1), round(v + by * 1.2, 1)],
          );
        return { key, median, central: around(0.2), range: around(0.6) };
      };
      const lines = [
        ...[line("growth", 2.1, 0.4), line("jobless", 4.2, 0.3), line("inflation", 2.6, 0.5)],
        ...[line("core", 2.7, 0.4), line("rate", 3.6, 0.8)],
      ];
      const steps = new Map<number, number[]>();
      lines[4]!.median.forEach((v, k) => {
        for (let member = 0; member < 19; member++) {
          const spread = (member - 9) / (k ? 5 : 20);
          const rate = Math.round((v! + spread - 0.125) * 4) / 4 + 0.125;
          const counts = steps.get(rate) ?? horizons.map(() => 0);
          counts[k]! += 1;
          steps.set(rate, counts);
        }
      });
      all.push({ day, horizons, lines, dots: [...steps].sort((a, b) => b[0] - a[0]) });
    }
  return all;
}
function projections(): Series[] {
  const year = yearOf(today());
  // Poste, niveau, amplitude.
  const items =
    "HIC 2.3 .8;HEF 2.4 .5;HEG 1.5 4;HIF 2.6 .8;HSE 3.1 .5;YER 1.2 .5;PCR 1.1 .4;GCR 1.3 .3;ITR 1.7 1;XTR 2.6 1;MTR 2.8 1;URX 6.3 .3;LNN .5 .2;CEX 3.3 .6;ULA 2.5 .6;STN 2.6 .7;LTN 3.5 .6;EERB 126 4;GAS 42 18;ELEC 88 30;ETS 78 9;SED -3.4 .4;MAL 88.6 1.5"
      .split(";")
      .map((t) => t.split(" "));
  const out: Series[] = [];
  for (let y = year - 3; y <= year; y++)
    for (const [k, letter] of ["W", "G", "S", "A"].entries()) {
      const day = Date.UTC(y, 2 + 3 * k, 10) / DAY_MS;
      if (day > today()) break;
      const ends = Array.from(
        { length: letter === "A" ? 5 : 4 },
        (_, i) => Date.UTC(y - 1 + i, 11, 31) / DAY_MS,
      );
      for (const [key = "", level, wide] of items)
        out.push(
          make(`P|${letter}${y % 100}|${key}`, ends, (d) =>
            round(Number(level) + wave(key, d * 3 + day, 0, Number(wide)), 1),
          ),
        );
    }
  const quarters = Array.from({ length: 24 }, (_, i) => Date.UTC(year - 5, 3 * i + 1, 0) / DAY_MS);
  const past = quarters.filter((d) => d <= today());
  for (const [topic, level] of [
    ["HICP", 2.1],
    ["CORE", 2.2],
    ["RGDP", 1.2],
    ["UNEM", 6.4],
  ] as const)
    for (const horizon of [year - 1, year, year + 1, year + 2, "LT"])
      out.push(
        make(
          `S|${topic}|${horizon}`,
          past.filter(
            (d) =>
              horizon === "LT" ||
              (yearOf(d) >= Number(horizon) - 2 && yearOf(d) <= Number(horizon)),
          ),
          (d) => level + wave(`${topic}${horizon}`, d * 3, 0, 0.4),
        ),
      );
  return out;
}

function headlines(): News[] {
  const said: [News["kind"], string][] = [
    ["fed", "Communiqué de test de la Réserve fédérale"],
    ["ecb", "Communiqué de test de la Banque centrale européenne"],
    ["boe", "Communiqué de test de la Banque d'Angleterre"],
    ["boc", "Communiqué de test de la Banque du Canada"],
    ["okx", "Annonce de test : nouvelle cotation"],
    ["deribit", "Annonce de test : entretien prévu"],
  ];
  return Array.from({ length: 60 }, (_, i) => {
    const [kind, title] = said[Math.floor(noise(i) * said.length)]!;
    return {
      ...{ kind, title: `${title}, n° ${60 - i}`, detail: i % 3 ? "" : "Texte de test." },
      date: new Date(Date.now() - i * 7.3 * HOUR_MS).toISOString(),
      link: `https://exemple.test/${i}`,
    };
  });
}

/** Niveau de saison d'un stock, chaque semaine, et variation propre à l'année. */
function stock(key: string, weeks: number, level: number, wide: number, peak: number): Series {
  const days = Array.from({ length: weeks }, (_, i) => end - 4 - (weeks - 1 - i) * 7);
  return make(key, days, (d) => {
    const turn = Math.cos(((d - peak) / 365.25) * 2 * Math.PI);
    return Math.round(level * (1 + wide * turn + wave(key, d, 0, wide / 2)));
  });
}
function oil(): Series[] {
  const history = [
    stock("H|U.S.", 314, 430_000, 0.05, 120),
    ...[8000, 108_000, 240_000, 24_000, 46_000].map((v, i) =>
      stock(`H|PADD ${i + 1}`, 314, v, 0.06, 120),
    ),
  ];
  const levels: [string, number][] = [
    ["WCESTUS1", history[0]!.values.at(-1)!],
    ["W_EPC0_SAX_YCUOK_MBBL", 25_400],
    ["WCSSTUS1", 259_000],
    ["WGTSTUS1", 227_000],
    ["WDISTUS1", 115_000],
    ["WKJSTUS1", 44_900],
    ["WPRSTUS1", 91_000],
    ["WRESTUS1", 22_000],
    ["W_EPOOXE_SAE_NUS_MBBL", 24_600],
    ["WTTSTUS1", 1_485_000],
    ["WCRFPUS2", 14_190],
    ["WCRIMUS2", 6450],
    ["WCREXUS2", 3960],
    ["WCRRIUS2", 17_480],
    ["WPULEUS3", 95.4],
    ["WRPUPUS2", 21_800],
    ["WGFUPUS2", 8850],
    ["WDIUPUS2", 3960],
    ["WKJUPUS2", 1780],
  ];
  const one = (key: string, value: number): Series => ({ key, days: [end - 4], values: [value] });
  return [
    ...history,
    ...levels.flatMap(([code, v], i) => [
      one(`W|${code}`, v),
      one(`A|${code}`, round(v * (1 + 0.01 * (noise(i) - 0.5)), 1)),
      one(`C|${code}`, round(v * 0.02 * (noise(i + 0.5) - 0.5), 1)),
    ]),
  ];
}
const gas = () =>
  (
    [
      ["total", 2900],
      ["east", 660],
      ["midwest", 780],
      ["mountain", 190],
      ["pacific", 250],
      ["south", 1020],
      ["salt", 300],
      ["nonsalt", 720],
    ] as const
  ).map(([key, level]) => stock(key, 470, level, 0.28, 300));

const COSTS: Record<string, number> = { FR: 62, "DE-LU": 88, ES: 58, "IT-North": 112, BE: 82 };
function electricity(zone: string): Contents["zone"] {
  const usual = COSTS[zone] ?? 75;
  const at = (ms: number) => {
    const hour = (ms / HOUR_MS) % 24;
    const shape =
      0.9 + 0.25 * Math.sin(((hour - 13) / 12) * 2 * Math.PI) - (hour > 11 && hour < 16 ? 0.3 : 0);
    return round(usual * (shape + 0.3 * noise(Math.floor(ms / DAY_MS) + seed(zone))));
  };
  const days = Array.from({ length: 33 }, (_, i) => today() - 31 + i);
  const day = (d: number) => Array.from({ length: 24 }, (_, h) => at(d * DAY_MS + h * HOUR_MS));
  const hours = Array.from({ length: 72 }, (_, i) => (today() - 1) * DAY_MS + i * HOUR_MS);
  return {
    ...{ days, hours, prices: hours.map(at) },
    means: days.map((d) => day(d).reduce((n, v) => n + v, 0) / 24),
    lows: days.map((d) => Math.min(...day(d))),
    highs: days.map((d) => Math.max(...day(d))),
  };
}
function generation(country: string): Contents["generation"] {
  const now = Math.floor(Date.now() / HOUR_MS);
  const hours = Array.from({ length: 60 }, (_, i) => (now - 61 + i) * HOUR_MS);
  const sun = (ms: number) => Math.max(0, Math.sin(((((ms / HOUR_MS) % 24) - 6) / 12) * Math.PI));
  const some = (key: string, level: number, f: (ms: number) => number = () => 1) =>
    [
      key,
      hours.map((h) =>
        round(level * f(h) * (0.85 + 0.3 * noise(h / HOUR_MS + seed(key + country)))),
      ),
    ] as [string, number[]];
  const sources = [
    ...(country === "fr" ? [some("nuclear", 46)] : []),
    ...[some("wind", 11), some("solar", 14, sun), some("hydro", 8), some("bio", 1.2)],
    ...[some("gas", 4), some("coal", country === "de" ? 14 : 0.6)],
  ];
  const load = hours.map((_, i) => round(sources.reduce((n, [, v]) => n + v[i]!, 0) * 0.94));
  return { hours, sources, load };
}

const CROPS: [string, number, string][] = [
  ["wheat", 800, "European Union,China,India,Russia,United States,Australia,Canada"],
  ["corn", 1220, "United States,China,Brazil,European Union,Argentina,Ukraine"],
  ["rice", 540, "India,China,Bangladesh,Indonesia,Vietnam,Thailand"],
  ["soybeans", 425, "Brazil,United States,Argentina,China,India,Paraguay"],
  ["palm", 80, "Indonesia,Malaysia,Thailand,Colombia,Nigeria"],
  ["cotton", 26, "China,India,Brazil,United States,Pakistan"],
  ["sugar", 186, "Brazil,India,European Union,Thailand,China"],
  ["coffee", 10.4, "Brazil,Vietnam,Colombia,Indonesia,Ethiopia"],
  ["barley", 148, "European Union,Russia,Australia,Canada,Ukraine"],
];
const crops = (): Crop[] =>
  CROPS.map(([key, size, names], c) => {
    const years = Array.from({ length: 27 }, (_, i) => yearOf(today()) - 26 + i);
    const made = years.map((_, i) =>
      round(size * (0.55 + 0.45 * (i / 26)) * (0.96 + 0.08 * noise(i + c)), 1),
    );
    const used = made.map((v, i) => round(v * (0.97 + 0.05 * noise(i * 3 + c)), 1));
    const list = names.split(",");
    return {
      ...{ key, years, made, used },
      stocks: years.map((_, i) => round(size * (0.2 + 0.12 * noise(i / 6 + c)), 1)),
      exports: made.map((v) => round(v * 0.22, 1)),
      leaders: list.map((name, i) => {
        const share = 0.3 / (1 + i * 0.6);
        const own = round(made.at(-1)! * share, 1);
        return {
          ...{ code: name.slice(0, 2).toUpperCase(), name, made: own },
          before: round(own * (0.92 + 0.14 * noise(i + c * 7)), 1),
          ...{
            used: round(own * 0.8, 1),
            exports: round(own * 0.25, 1),
            stocks: round(own * 0.2, 1),
          },
        };
      }),
    };
  });

const REGIONS =
  "NEW ENGLAND;MIDDLE ATLANTIC;E N CENTRAL;W N CENTRAL;SOUTH ATLANTIC;E S CENTRAL;W S CENTRAL;MOUNTAIN;PACIFIC;UNITED STATES".split(
    ";",
  );
const PLACES =
  "newyork chicago houston paris berlin tokyo iowa kansas matogrosso pampa odessa punjab".split(
    " ",
  );
function weather(): Contents["weather"] {
  const degrees = (["people", "gas", "oil", "electric"] as const).flatMap((weight, w) =>
    // La climatisation n'est pondérée que par la population.
    (weight === "people" ? [true, false] : [true]).flatMap((isHeating) =>
      (weight === "people" ? ["ALABAMA", "TEXAS", "NEW YORK", ...REGIONS] : REGIONS).map(
        (area, i): Degrees => {
          const usual = isHeating ? 170 + 60 * noise(i) : 4 + 20 * noise(i);
          const off = (k: number) => Math.round(usual * 0.5 * (noise(i * 7 + w + k) - 0.5));
          return {
            ...{ isHeating, weight, area, ends: today() + 3 },
            week: [Math.round(usual) + off(1), off(1), off(2)],
            season: [Math.round(usual * 7) + off(3) * 6, off(3) * 6, off(4) * 6],
          };
        },
      ),
    ),
  );
  const days = Array.from({ length: 44 }, (_, i) => today() - 30 + i);
  const places = PLACES.map((place, p) => ({
    ...{ place, days },
    warmth: days.map((d) => round(4 + p * 1.9 + wave(place, d * 20, 0, 5) + 2 * noise(d + p), 1)),
    rain: days.map((d) => (noise(d * 3 + p) > 0.6 ? round(14 * noise(d + p * 5) ** 2, 1) : 0)),
  }));
  return { degrees, places };
}

export function answer(q: Query): Partial<Contents> {
  switch (q.kind) {
    case "volatility":
      return { series: volatility() };
    case "shorts":
      return { shorts: shorts() };
    case "sovereigns":
      return { series: sovereigns() };
    case "prospects":
      return { series: prospects() };
    case "rounds":
      return { rounds: rounds() };
    case "projections":
      return { series: projections() };
    case "headlines":
      return { news: headlines() };
    case "oil":
      return { series: oil() };
    case "gas":
      return { series: gas() };
    case "electricity":
      return { zone: electricity(q.zone) };
    case "generation":
      return { generation: generation(q.country) };
    case "crops":
      return { crops: crops() };
    case "weather":
      return { weather: weather() };
    default:
      return {};
  }
}
