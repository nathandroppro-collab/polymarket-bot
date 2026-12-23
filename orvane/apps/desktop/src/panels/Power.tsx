import { useMemo } from "react";
import { formatTime } from "../format";
import { areaName } from "../macro/areas";
import { MOST } from "../macro/controls";
import { Frame, useDesk, type Desk } from "../macro/Frame";
import { History } from "../macro/History";
import { DAY_MS } from "../macro/math";
import { useSource, useSources, type Series, type Zone } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { SERIES } from "../screens/charts";
import { facts, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put, Section } from "../screens/Screen";
import { useNow } from "../useNow";

const ZONES: readonly (readonly [string, Text])[] = [
  ["FR", "France"],
  ["DE-LU", "Allemagne, Luxembourg|Germany, Luxembourg"],
  ["BE", "Belgique|Belgium"],
  ["NL", "Pays-Bas|Netherlands"],
  ["ES", "Espagne|Spain"],
  ["IT-North", "Italie du Nord|Northern Italy"],
  ["CH", "Suisse|Switzerland"],
  ["AT", "Autriche|Austria"],
  ["PL", "Pologne|Poland"],
  ["CZ", "Tchéquie|Czechia"],
  ["DK1", "Danemark, ouest|Denmark, west"],
  ["NO2", "Norvège, sud|Norway, south"],
  ["SE4", "Suède, sud|Sweden, south"],
];
const GRIDS = "fr de be nl es it ch at pl cz dk no se".split(" ");
const NORMAL = { tab: 0, zones: ["FR", "DE-LU", "ES", "IT-North"] as string[], country: "fr" };
const TABS = ["Prix|Prices", "Production|Generation"];
type PowerDesk = Desk<typeof NORMAL>;
const PRICES = ZONES.map(([zone]) => ({ kind: "electricity", zone }) as const);
const CREDIT =
  "Données Energy-Charts.info (Fraunhofer ISE), sous licence CC BY 4.0 pour la plupart des zones ; usage privé pour les autres.|Data from Energy-Charts.info (Fraunhofer ISE), CC BY 4.0 for most zones; private use for the others.";

function Panel(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { tab: [0, 1], country: GRIDS });
  return desk.params.tab ? <Sources desk={desk} /> : <Prices desk={desk} />;
}

/* ---------- Prix de gros ---------- */

const hourly = (zone: Zone | undefined): Series | undefined =>
  zone && { key: "price", days: zone.hours.map((ms) => ms / DAY_MS), values: zone.prices };

function Prices({ desk }: { desk: PowerDesk }) {
  const { params, change, tr } = desk;
  const sources = useSources(PRICES);
  const now = useNow(60_000);
  const today = Math.floor(now / DAY_MS);
  const zones = useMemo(
    () => new Map(ZONES.map(([code], i) => [code, sources[i]!.contents.zone])),
    [sources],
  );
  const curves = useMemo(
    () =>
      params.zones
        .filter((z) => zones.has(z))
        .map((zone) => ({ zone, series: hourly(zones.get(zone)) })),
    [zones, params.zones],
  );
  const chosen = curves.map((c) => c.zone);
  const hours = curves.flatMap((c) => c.series?.days ?? []);
  const missing = sources.filter((s) => !s.receivedMs && !s.error).length;
  // Les zones arrivent l'une après l'autre : la première suffit pour montrer l'écran.
  const here = sources.filter((s) => s.receivedMs);
  const row = ([code, name]: (typeof ZONES)[number]): Cell[] => {
    const z = zones.get(code);
    const at = z ? z.days.indexOf(today) : -1;
    const on = (list: number[] | undefined, i: number) => (i < 0 ? null : (list?.[i] ?? null));
    const [day, before, next] = [on(z?.means, at), on(z?.means, at - 1), on(z?.means, at + 1)];
    const past = z?.means.slice(Math.max(0, at - 29), at + 1) ?? [];
    return [
      tr(name),
      day,
      day === null || before === null ? null : day - before,
      next === null || at < 0 ? null : next,
      on(z?.lows, at),
      on(z?.highs, at),
      past.length ? past.reduce((n, v) => n + v, 0) / past.length : null,
      past.length > 1 ? past : null,
    ];
  };
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      sources={sources}
      needed={here.length ? here : sources}
      note={`Prix fixés la veille pour chaque heure, en euros par mégawattheure ; ceux du lendemain paraissent vers 13 h.${missing ? ` La source accepte deux demandes par minute : encore ${missing} zones attendues.` : ""} ${CREDIT.split("|")[0]}|Prices set the day before for each hour, in euros per megawatt-hour; the next day's appear around 13:00.${missing ? ` The source accepts two requests a minute: ${missing} zones still to come.` : ""} ${CREDIT.split("|")[1]}`}
    >
      <Line weight={3}>
        <Put
          block={table(
            "Prix de gros, €/MWh ; un clic trace la zone|Wholesale price, €/MWh; click to plot a zone",
            "Zone;Aujourd'hui|Today:n1;Sur un jour|Over a day:c1;Demain|Tomorrow:n1;Plus bas du jour|Day low:n1;Plus haut du jour|Day high:n1;Moyenne, 30 j|30-day average:n1;30 jours|30 days:spark",
          )}
          data={{ type: "table", rows: ZONES.map(row) }}
          pick={{
            is: (r) => chosen.some((z) => nameOf(z, tr) === r[0]),
            color: (r) => SERIES[chosen.findIndex((z) => nameOf(z, tr) === r[0])],
            on: (r) => {
              const code = ZONES.find(([, name]) => tr(name) === r[0])![0];
              const next = chosen.includes(code)
                ? chosen.filter((z) => z !== code)
                : [...chosen, code].slice(-MOST);
              if (next.length) change({ zones: next });
            },
          }}
        />
      </Line>
      <Line weight={3}>
        <Section title="Heure par heure, €/MWh|Hour by hour, €/MWh">
          <History
            title="Prix heure par heure|Hourly prices"
            curves={curves.map(({ zone, series }) => ({
              name: nameOf(zone, tr),
              series,
              step: true,
            }))}
            from={hours.length ? Math.min(...hours) : today - 1}
            to={(hours.length ? Math.max(...hours) : today) + 1 / 24}
            digits={1}
            hours
            zero
            mark={{ day: now / DAY_MS, name: "Maintenant|Now" }}
          />
        </Section>
      </Line>
    </Frame>
  );
}
const nameOf = (zone: string, tr: (t: Text) => string) =>
  tr(ZONES.find(([z]) => z === zone)?.[1] ?? zone);

/* ---------- Production ---------- */

const NAMES: Record<string, Text> = {
  nuclear: "Nucléaire|Nuclear",
  wind: "Éolien|Wind",
  solar: "Solaire|Solar",
  hydro: "Hydraulique|Hydro",
  bio: "Biomasse et déchets|Biomass and waste",
  gas: "Gaz|Gas",
  coal: "Charbon|Coal",
  oil: "Fioul|Oil",
};
/** Quatre familles : au-delà, les couleurs ne se distinguent plus. */
const FAMILIES: readonly (readonly [Text, readonly string[]])[] = [
  ["Nucléaire|Nuclear", ["nuclear"]],
  ["Renouvelable|Renewable", ["wind", "solar", "hydro", "bio"]],
  ["Gaz|Gas", ["gas"]],
  ["Charbon et fioul|Coal and oil", ["coal", "oil"]],
];
const RENEWABLE = FAMILIES[1]![1];

function Sources({ desk }: { desk: PowerDesk }) {
  const { params, change, tr, language, settings } = desk;
  const source = useSource({ kind: "generation", country: params.country });
  const { generation } = source.contents;
  const sources = useMemo(() => generation?.sources ?? [], [generation]);
  const hours = generation?.hours ?? [];
  // La dernière heure n'est retenue que si presque toutes les filières l'ont déclarée.
  const end = hours.findLastIndex(
    (_, i) => sources.filter(([, v]) => typeof v[i] === "number").length >= sources.length * 0.7,
  );
  const at = (list: readonly (number | null)[] | undefined, i = end) => list?.[i] ?? null;
  const sum = (names: readonly string[], i: number) => {
    const known = sources.flatMap(([k, v]) => (names.includes(k) ? [v[i]] : []));
    return known.some((v) => typeof v === "number")
      ? known.reduce<number>((n, v) => n + (v ?? 0), 0)
      : null;
  };
  const all = sources.map(([k]) => k);
  const total = sum(all, end);
  const load = at(generation?.load);
  const share = (names: readonly string[]) => {
    const part = sum(names, end);
    return part !== null && total ? (part / total) * 100 : null;
  };
  const from = Math.max(0, end - 47);
  const shown = hours.slice(from, end + 1);
  const day = (v: readonly (number | null)[]) =>
    v.slice(Math.max(0, end - 23), end + 1).filter((x) => x !== null);
  return (
    <Frame
      desk={desk}
      tabs={TABS}
      controls={
        <Pick
          label={tr("Pays|Country")}
          value={params.country}
          options={GRIDS.map((c) => [c, areaName(c.toUpperCase(), language)] as const)}
          onChange={(country) => change({ country })}
        />
      }
      sources={[source]}
      note={`Production déclarée par les réseaux, heure par heure, en gigawatts. La production moins la consommation donne à peu près ce que le pays exporte. ${CREDIT.split("|")[0]}|Generation reported by grid operators, hour by hour, in gigawatts. Generation minus consumption is roughly what the country exports. ${CREDIT.split("|")[1]}`}
    >
      <Line fixed>
        <Put
          block={facts(
            `${end >= 0 ? formatTime(hours[end]!, settings, "minute") : "–"}, GW`,
            "Consommation|Consumption:n1;Production|Generation:n1;Solde|Balance:c1;Renouvelable|Renewable:r0;Nucléaire|Nuclear:r0;Gaz, charbon, fioul|Gas, coal, oil:r0",
          )}
          data={{
            type: "facts",
            values: [
              load,
              total,
              load === null || total === null ? null : total - load,
              share(RENEWABLE),
              share(["nuclear"]),
              share(["gas", "coal", "oil"]),
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          block={plot(
            "Production des 48 dernières heures, GW|Generation over the last 48 hours, GW",
            FAMILIES.map(([name]) => tr(name)).join(";"),
            { style: "stack", digits: 1, unit: "GW" },
          )}
          data={{
            type: "plot",
            x: shown.map((ms) => formatTime(ms, settings, "minute").slice(-5)),
            values: FAMILIES.map(([, names]) => shown.map((_, i) => sum(names, from + i))),
          }}
        />
      </Line>
      <Line weight={2}>
        <Put
          block={table(
            "Par filière, GW|By source, GW",
            "Filière|Source;Dernière heure|Last hour:n2;Part|Share:part;Moyenne, 24 h|24h average:n2;Plus bas|Low:n2;Plus haut|High:n2;Deux jours|Two days:spark",
          )}
          data={{
            type: "table",
            rows: sources.map(([key, v]): Cell[] => {
              const [now, last] = [at(v), day(v)];
              const drawn = v.slice(from, end + 1).map((x) => x ?? 0);
              return [
                tr(NAMES[key] ?? key),
                now,
                now !== null && total ? now / total : null,
                last.length ? last.reduce((n, x) => n + x, 0) / last.length : null,
                last.length ? Math.min(...last) : null,
                last.length ? Math.max(...last) : null,
                drawn.length > 1 ? drawn : null,
              ];
            }),
          }}
        />
      </Line>
    </Frame>
  );
}

export const module: PanelModule = {
  code: "ELECTRICITE",
  aliases: ["POWER"],
  Panel,
  flush: true,
};
