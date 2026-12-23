import { useMemo } from "react";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { today } from "../macro/math";
import { useSource, type Degrees, type Forecast, type Series, type Source } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { formatTime } from "../format";
import { facts, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";

const WEIGHTS: Record<Degrees["weight"], Text> = {
  gas: "Pondéré par le chauffage au gaz|Weighted by gas heating",
  people: "Pondéré par la population|Weighted by population",
  oil: "Pondéré par le chauffage au fioul|Weighted by oil heating",
  electric: "Pondéré par le chauffage électrique|Weighted by electric heating",
};
const NORMAL = { tab: 0, weight: "gas" as Degrees["weight"], place: "newyork" };
const TABS = ["Chauffage et climatisation|Heating and cooling", "Prévisions|Forecasts"];
/** Régions du recensement américain, telles que la NOAA les nomme. */
const AREAS: Record<string, Text> = {
  "NEW ENGLAND": "N.-Angleterre|New England",
  "MIDDLE ATLANTIC": "New York|Mid Atlantic",
  "E N CENTRAL": "Grands Lacs|Great Lakes",
  "W N CENTRAL": "Plaines|Plains",
  "SOUTH ATLANTIC": "Sud-Est|Southeast",
  "E S CENTRAL": "Tennessee",
  "W S CENTRAL": "Texas",
  MOUNTAIN: "Rocheuses|Mountain",
  PACIFIC: "Pacifique|Pacific",
  "UNITED STATES": "États-Unis|United States",
};
const PLACES: Record<string, readonly [Text, Text]> = {
  newyork: ["New York", "Gaz, électricité|Gas, power"],
  chicago: ["Chicago", "Gaz|Gas"],
  houston: ["Houston", "Électricité, pétrole|Power, oil"],
  paris: ["Paris", "Électricité, gaz|Power, gas"],
  berlin: ["Berlin", "Gaz, électricité|Gas, power"],
  tokyo: ["Tokyo", "Gaz liquéfié|Liquefied gas"],
  iowa: ["Iowa", "Maïs, soja|Corn, soybeans"],
  kansas: ["Kansas", "Blé|Wheat"],
  matogrosso: ["Mato Grosso", "Soja, maïs|Soybeans, corn"],
  pampa: ["Pampa argentine|Argentine Pampas", "Soja, blé|Soybeans, wheat"],
  odessa: ["Odessa", "Blé, maïs|Wheat, corn"],
  punjab: ["Pendjab|Punjab", "Blé, riz|Wheat, rice"],
};
type WeatherDesk = Desk<typeof NORMAL>;

function Panel(props: PanelProps) {
  const desk = useDesk(props, NORMAL, {
    tab: [0, 1],
    weight: Object.keys(WEIGHTS),
    place: Object.keys(PLACES),
  });
  const source = useSource({ kind: "weather" });
  const View = desk.params.tab ? Forecasts : Demand;
  return <View desk={desk} source={source} />;
}
type ViewProps = { desk: WeatherDesk; source: Source };

/* ---------- Degrés-jours ---------- */

/** Écart à la normale, en % ; la normale est la valeur moins l'écart. */
const away = ([value, gap]: readonly (number | null)[]) =>
  typeof value === "number" && typeof gap === "number" && value - gap > 0
    ? (gap / (value - gap)) * 100
    : null;
const COLUMNS =
  "Région|Region;Semaine|Week:n0;Écart à la normale|Gap to normal:c0;En %|In %:p0;Écart à l'an dernier|Gap to last year:c0;Saison|Season:n0;Écart, saison|Gap, season:p0";

function Demand({ desk, source }: ViewProps) {
  const { params, change, tr, date } = desk;
  const all = useMemo(
    () => (source.contents.weather?.degrees ?? []).filter((d) => AREAS[d.area]),
    [source],
  );
  // La climatisation n'est pondérée que par la population.
  const of = (heating: boolean) =>
    all.filter((d) => d.isHeating === heating && d.weight === (heating ? params.weight : "people"));
  const nation = (heating: boolean) => of(heating).find((d) => d.area === "UNITED STATES");
  const [heat, cool] = [nation(true), nation(false)];
  const row = (d: Degrees): Cell[] => [
    tr(AREAS[d.area]!),
    d.week[0] ?? null,
    d.week[1] ?? null,
    away(d.week),
    d.week[2] ?? null,
    d.season[0] ?? null,
    away(d.season),
  ];
  const regions = of(true).filter((d) => d.area !== "UNITED STATES");
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <Pick
          label={tr("Pondération|Weighting")}
          value={params.weight}
          options={(Object.keys(WEIGHTS) as Degrees["weight"][]).map(
            (w) => [w, tr(WEIGHTS[w])] as const,
          )}
          onChange={(weight) => change({ weight })}
        />
      }
      sources={[source]}
      note="Un degré-jour de chauffage : un jour dont la moyenne est d'un degré Fahrenheit sous 65 °F (18,3 °C). Plus il y en a, plus on consomme de gaz. La semaine en cours est une prévision de la NOAA.|One heating degree day: a day whose average is one degree Fahrenheit under 65 °F (18.3 °C). The more there are, the more gas is used. The current week is a NOAA forecast."
    >
      <Line fixed>
        <Put
          block={facts(
            `États-Unis, semaine finie le ${date(heat?.ends)}|United States, week ending ${date(heat?.ends)}`,
            "Chauffage|Heating:n0;Écart à la normale|Gap to normal:p0;Écart à l'an dernier|Gap to last year:c0;Depuis juillet|Since July:n0;Écart |Gap :p0;Climatisation|Cooling:n0;Écart  |Gap  :c0",
          )}
          data={{
            type: "facts",
            values: [
              heat?.week[0] ?? null,
              heat ? away(heat.week) : null,
              heat?.week[2] ?? null,
              heat?.season[0] ?? null,
              heat ? away(heat.season) : null,
              cool?.week[0] ?? null,
              cool?.week[1] ?? null,
            ],
          }}
        />
      </Line>
      <Line weight={2}>
        <Put
          block={plot(
            "Chauffage : écart de la semaine à la normale, en %|Heating: weekly gap to normal, in %",
            "Écart|Gap",
            { style: "bars", digits: 0, unit: "%" },
          )}
          data={{
            type: "plot",
            x: regions.map((d) => AREAS[d.area]!),
            values: [regions.map((d) => away(d.week))],
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          block={table("Degrés-jours de chauffage|Heating degree days", COLUMNS)}
          data={{ type: "table", rows: of(true).map(row) }}
        />
        <Put
          block={table(
            "Degrés-jours de climatisation, pondérés par la population|Cooling degree days, weighted by population",
            COLUMNS,
          )}
          data={{ type: "table", rows: of(false).map(row) }}
        />
      </Line>
    </Frame>
  );
}

/* ---------- Prévisions ---------- */

/** Moyenne ou somme de jours connus ; `null` s'il en manque plus de la moitié. */
function over(
  f: Forecast,
  list: readonly (number | null)[],
  from: number,
  days: number,
  add = false,
) {
  const values = f.days.flatMap((d, i) => {
    const v = list[i];
    return d >= from && d < from + days && typeof v === "number" ? [v] : [];
  });
  if (values.length < days / 2) return null;
  const sum = values.reduce((n, v) => n + v, 0);
  return add ? sum : sum / values.length;
}
function Forecasts({ desk, source }: ViewProps) {
  const { params, change, tr, settings } = desk;
  const now = today();
  const places = source.contents.weather?.places ?? [];
  const chosen = places.find((p) => p.place === params.place) ?? places[0];
  const warmth = useMemo(
    (): Series => ({
      key: "warmth",
      days: chosen?.days.filter((_, i) => chosen.warmth[i] !== null) ?? [],
      values: chosen?.warmth.filter((v) => v !== null) ?? [],
    }),
    [chosen],
  );
  const row = (f: Forecast): Cell[] => {
    const [name, goods] = PLACES[f.place] ?? [f.place, ""];
    const [past, week, next] = [
      over(f, f.warmth, now - 30, 30),
      over(f, f.warmth, now, 7),
      over(f, f.warmth, now + 7, 7),
    ];
    const drawn = f.warmth.filter((v) => v !== null);
    return [
      ...[tr(name), tr(goods), past, week],
      past !== null && week !== null ? week - past : null,
      next,
      over(f, f.rain, now - 30, 30, true),
      over(f, f.rain, now, 7, true),
      over(f, f.rain, now + 7, 7, true),
      drawn.length > 1 ? drawn : null,
    ];
  };
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      sources={[source]}
      note="Températures moyennes et pluies de douze lieux qui comptent pour l'énergie et les récoltes : trente jours passés, puis quatorze jours de prévision. Données Open-Meteo.com, licence CC BY 4.0, usage non commercial.|Average temperature and rain in twelve places that matter for energy and crops: thirty past days, then a fourteen-day forecast. Data from Open-Meteo.com, CC BY 4.0, non-commercial use."
      waiting={
        source.receivedMs && !places.length ? (
          <span>
            {tr(
              "Open-Meteo n'a pas encore répondu : sa limite quotidienne est comptée par adresse et repart à minuit UTC.|Open-Meteo has not answered yet: its daily limit is counted per address and resets at midnight UTC.",
            )}
          </span>
        ) : undefined
      }
    >
      <Line weight={3}>
        <Put
          block={table(
            "Lieux ; un clic trace le lieu|Places; click to plot",
            "Lieu|Place;Pour|For;30 jours passés, °C|Past 30 days, °C:n1;7 jours à venir|Next 7 days:n1;Écart|Gap:c1;Jours 8 à 14|Days 8 to 14:n1;Pluie passée, mm|Past rain, mm:n0;Pluie, 7 jours|Rain, 7 days:n0;Pluie, jours 8 à 14|Rain, days 8 to 14:n0;Température|Temperature:spark",
          )}
          data={{ type: "table", rows: places.map(row) }}
          pick={{
            is: (r) =>
              chosen !== undefined && r[0] === tr(PLACES[chosen.place]?.[0] ?? chosen.place),
            on: (r) =>
              change({
                place: places.find((p) => tr(PLACES[p.place]?.[0] ?? p.place) === r[0])!.place,
              }),
          }}
        />
      </Line>
      <Line weight={3}>
        <Section title={`${tr(PLACES[chosen?.place ?? ""]?.[0] ?? "–")}, °C`}>
          <History
            title="Température moyenne|Average temperature"
            curves={[{ name: "Température|Temperature", series: warmth }]}
            from={chosen?.days[0] ?? now - 30}
            to={chosen?.days.at(-1) ?? now + 14}
            digits={1}
            unit="°C"
            mark={{ day: now, name: "Prévision|Forecast" }}
          />
        </Section>
        <Put
          block={plot("Pluie par jour, mm|Rain by day, mm", "Pluie|Rain", {
            style: "bars",
            digits: 1,
            unit: "mm",
          })}
          data={{
            type: "plot",
            x: (chosen?.days ?? []).map((d) =>
              formatTime(d * 86_400_000, { ...settings, timeZone: "UTC" }, "date").slice(0, 5),
            ),
            values: [chosen?.rain ?? []],
          }}
        />
      </Line>
    </Frame>
  );
}

export const module: PanelModule = {
  code: "METEO",
  aliases: ["WETR", "WEATHER"],
  Panel,
  flush: true,
};
