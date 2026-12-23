import { useMemo } from "react";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { at, DAY_MS, last, outline, yearOf } from "../macro/math";
import { useSource, type Series, type Source } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { facts, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";
import { gap, season, step } from "../street/weeks";

const NORMAL = { tab: 0, area: "U.S.", region: "total" };
const TABS = ["Pétrole|Oil", "Gaz naturel|Natural gas"];
const AREAS: readonly (readonly [string, Text])[] = [
  ["U.S.", "États-Unis|United States"],
  ["PADD 1", "Côte est|East Coast"],
  ["PADD 2", "Midwest"],
  ["PADD 3", "Golfe du Mexique|Gulf Coast"],
  ["PADD 4", "Rocheuses|Rocky Mountains"],
  ["PADD 5", "Côte ouest|West Coast"],
];
const REGIONS: readonly (readonly [string, Text])[] = [
  ["total", "États-Unis, 48 États|United States, lower 48"],
  ["east", "Est|East"],
  ["midwest", "Midwest"],
  ["mountain", "Montagnes|Mountain"],
  ["pacific", "Pacifique|Pacific"],
  ["south", "Centre sud|South Central"],
  ["salt", "dont cavernes de sel|of which salt"],
  ["nonsalt", "dont autres|of which nonsalt"],
];
type StocksDesk = Desk<typeof NORMAL>;

function Panel(props: PanelProps) {
  const desk = useDesk(props, NORMAL, {
    tab: [0, 1],
    area: AREAS.map(([a]) => a),
    region: REGIONS.map(([r]) => r),
  });
  return desk.params.tab ? <Gas desk={desk} /> : <Oil desk={desk} />;
}

/** Deux ans de relevés, devant les cinq années pleines d'avant. */
function Seasonal(props: { title: Text; name: Text; series: Series | undefined; digits?: number }) {
  const { series, title, name, digits = 0 } = props;
  const usual = useMemo(() => season(series), [series]);
  const end = last(series)?.day ?? 1;
  const from = Date.UTC(yearOf(end) - 1, 0, 1) / DAY_MS;
  const to = Date.UTC(yearOf(end), 11, 31) / DAY_MS;
  const years = usual ? `${usual.years[0]}-${usual.years[1]}` : "";
  return (
    <Section title={title}>
      <History
        title={title}
        curves={[
          { name, series },
          ...(usual ? [{ name: `Moyenne ${years}|${years} average`, series: usual.mean }] : []),
        ]}
        envelope={
          usual && {
            name: `Plus bas et plus haut ${years}|${years} low and high`,
            low: usual.low,
            high: usual.high,
          }
        }
        from={from}
        to={to}
        digits={digits}
      />
    </Section>
  );
}

/* ---------- Pétrole ---------- */

const LEVELS: readonly (readonly [string, Text, string?])[] = [
  ["WCESTUS1", "Brut commercial|Commercial crude"],
  ["W_EPC0_SAX_YCUOK_MBBL", "dont Cushing|of which Cushing"],
  ["WCSSTUS1", "Réserve stratégique|Strategic reserve"],
  ["WGTSTUS1", "Essence|Gasoline", "WGFUPUS2"],
  ["WDISTUS1", "Gazole et fioul|Distillates", "WDIUPUS2"],
  ["WKJSTUS1", "Kérosène|Jet fuel", "WKJUPUS2"],
  ["WPRSTUS1", "Propane"],
  ["WRESTUS1", "Fioul lourd|Residual fuel"],
  ["W_EPOOXE_SAE_NUS_MBBL", "Éthanol|Ethanol"],
  ["WTTSTUS1", "Total, réserve comprise|Total, reserve included"],
];
const FLOWS: readonly (readonly [string, Text])[] = [
  ["WCRFPUS2", "Production de brut|Crude production"],
  ["WCRIMUS2", "Importations de brut|Crude imports"],
  ["WCREXUS2", "Exportations de brut|Crude exports"],
  ["WCRRIUS2", "Brut raffiné|Crude refined"],
  ["WRPUPUS2", "Demande, tous produits|Demand, all products"],
  ["WGFUPUS2", "Demande d'essence|Gasoline demand"],
  ["WDIUPUS2", "Demande de gazole|Distillate demand"],
  ["WKJUPUS2", "Demande de kérosène|Jet fuel demand"],
];
const one = (source: Source, key: string) => source.series.get(key)?.values.at(-1) ?? null;
const million = (v: number | null) => (v === null ? null : v / 1000);

function Oil({ desk }: { desk: StocksDesk }) {
  const { params, change, tr } = desk;
  const source = useSource({ kind: "oil" });
  const area = source.series.get(`H|${params.area}`);
  const crude = useMemo(
    () => area && { ...area, values: area.values.map((v) => v / 1000) },
    [area],
  );
  const national = source.series.get("H|U.S.");
  const refined = one(source, "A|WCRRIUS2");
  const stock = one(source, "W|WCESTUS1");
  const cover = (code: string, demand: string | undefined) => {
    const [level, use] = [one(source, `W|${code}`), demand ? one(source, `A|${demand}`) : null];
    return level !== null && use ? level / use : null;
  };
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <Pick
          label={tr("Région|Region")}
          value={params.area}
          options={AREAS.map(([a, name]) => [a, tr(name)] as const)}
          onChange={(area) => change({ area })}
        />
      }
      sources={[source]}
      estimated="Jours de consommation, calculés sur quatre semaines|Days of use, computed over four weeks"
      note="Rapport hebdomadaire de l'EIA, publié le mercredi à 10 h 30 à New York pour la semaine finie le vendredi d'avant. Aucune attente du marché : cette donnée est payante.|EIA weekly report, released on Wednesday at 10:30 in New York for the week ended the Friday before. No market expectation: that data is paid."
    >
      <Line fixed>
        <Put
          block={facts(
            "Millions de barils|Million barrels",
            "Brut commercial|Commercial crude:n1;Semaine|Week:c1;Écart à cinq ans|Gap to 5 years:p1;Cushing:n1;Semaine |Week :c1;Réserve stratégique|Strategic reserve:n1;Raffineries utilisées|Refinery use:r1;Jours de raffinage en stock|Days of refining in stock:n1",
          )}
          data={{
            type: "facts",
            values: [
              million(stock),
              million(one(source, "C|WCESTUS1")),
              gap(national),
              million(one(source, "W|W_EPC0_SAX_YCUOK_MBBL")),
              million(one(source, "C|W_EPC0_SAX_YCUOK_MBBL")),
              million(one(source, "W|WCSSTUS1")),
              one(source, "W|WPULEUS3"),
              stock !== null && refined ? stock / refined : null,
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Seasonal
          title="Brut commercial, millions de barils|Commercial crude, million barrels"
          name={AREAS.find(([a]) => a === params.area)![1]}
          series={crude}
          digits={1}
        />
      </Line>
      <Line weight={3}>
        <Put
          width={3}
          block={table(
            "Stocks, millions de barils et jours de consommation|Inventories, million barrels and days of use",
            "Produit|Product;Niveau|Level:n1;Semaine|Week:c1;4 semaines|4 weeks:n1;Jours|Days:n1",
          )}
          data={{
            type: "table",
            rows: LEVELS.map(([code, name, demand]): Cell[] => [
              tr(name),
              million(one(source, `W|${code}`)),
              million(one(source, `C|${code}`)),
              million(one(source, `A|${code}`)),
              cover(code, demand),
            ]),
          }}
        />
        <Put
          width={3}
          block={table(
            "Flux, milliers de barils par jour|Flows, thousand barrels a day",
            "Flux|Flow;Semaine|Week:n0;Variation|Change:c0;4 semaines|4 weeks:n0",
          )}
          data={{
            type: "table",
            rows: FLOWS.map(([code, name]): Cell[] => [
              tr(name),
              one(source, `W|${code}`),
              one(source, `C|${code}`),
              one(source, `A|${code}`),
            ]),
          }}
        />
        <Put
          width={3}
          block={table(
            "Brut par région, millions de barils|Crude by region, million barrels",
            "Région|Region;Niveau|Level:n1;Semaine|Week:c1;À cinq ans|To 5 years:p1;Un an|One year:spark",
          )}
          data={{
            type: "table",
            rows: AREAS.map(([a, name]): Cell[] => {
              const s = source.series.get(`H|${a}`);
              return [
                tr(name),
                million(last(s)?.value ?? null),
                million(step(s)),
                gap(s),
                outline(s, 12),
              ];
            }),
          }}
          pick={{
            is: (r) => r[0] === tr(AREAS.find(([a]) => a === params.area)![1]),
            on: (r) => change({ area: AREAS.find(([, name]) => tr(name) === r[0])![0] }),
          }}
        />
      </Line>
    </Frame>
  );
}

/* ---------- Gaz naturel ---------- */

function Gas({ desk }: { desk: StocksDesk }) {
  const { params, change, tr } = desk;
  const source = useSource({ kind: "gas" });
  const chosen = source.series.get(params.region);
  const end = last(chosen);
  const before = end && at(chosen, end.day - 364);
  const name = REGIONS.find(([r]) => r === params.region)![1];
  const weekly = useMemo(
    (): Series => ({
      key: "week",
      days: chosen?.days.slice(1) ?? [],
      values: chosen?.values.slice(1).map((v, i) => v - chosen.values[i]!) ?? [],
    }),
    [chosen],
  );
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <Pick
          label={tr("Région|Region")}
          value={params.region}
          options={REGIONS.map(([r, text]) => [r, tr(text)] as const)}
          onChange={(region) => change({ region })}
        />
      }
      sources={[source]}
      note="Gaz en stock sous terre, relevé chaque vendredi par l'EIA et publié le jeudi à 10 h 30 à New York. En milliards de pieds cubes ; un milliard vaut environ 28 millions de mètres cubes.|Gas in underground storage, surveyed each Friday by the EIA and released on Thursday at 10:30 in New York. In billion cubic feet; one billion is about 28 million cubic metres."
    >
      <Line fixed>
        <Put
          block={facts(
            `${name.split("|")[0]}, milliards de pieds cubes|${name.split("|").at(-1)}, billion cubic feet`,
            "En stock|In storage:n0;Semaine|Week:c0;Écart à cinq ans|Gap to 5 years:p1;Un an avant|A year before:n0;Sur un an|Over a year:p1",
          )}
          data={{
            type: "facts",
            values: [
              end?.value ?? null,
              step(chosen),
              gap(chosen),
              before,
              end && before ? (end.value / before - 1) * 100 : null,
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Seasonal
          title="Gaz en stock, milliards de pieds cubes|Gas in storage, billion cubic feet"
          name={name}
          series={chosen}
        />
      </Line>
      <Line weight={2}>
        <Section title="Variation de la semaine, milliards de pieds cubes|Weekly change, billion cubic feet">
          <History
            title="Variation de la semaine|Weekly change"
            curves={[{ name: "Variation|Change", series: weekly }]}
            from={(end?.day ?? 1) - 730}
            to={end?.day ?? 1}
            digits={0}
            zero
            fill
          />
        </Section>
        <Put
          block={table(
            "Par région|By region",
            "Région|Region;En stock|In storage:n0;Semaine|Week:c0;À cinq ans|To 5 years:p1;Un an|One year:spark",
          )}
          data={{
            type: "table",
            rows: REGIONS.map(([r, text]): Cell[] => {
              const s = source.series.get(r);
              return [tr(text), last(s)?.value ?? null, step(s), gap(s), outline(s, 12)];
            }),
          }}
          pick={{
            is: (r) => r[0] === tr(name),
            on: (r) => change({ region: REGIONS.find(([, text]) => tr(text) === r[0])![0] }),
          }}
        />
      </Line>
    </Frame>
  );
}

export const module: PanelModule = {
  code: "STOCKS",
  aliases: ["INVENTORIES", "EIA"],
  Panel,
  flush: true,
};
