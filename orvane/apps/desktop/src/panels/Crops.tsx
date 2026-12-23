import { useMemo } from "react";
import { areaName, findArea } from "../macro/areas";
import { Frame, useDesk } from "../macro/Frame";
import { useSource, type Crop } from "../macro/source";
import type { PanelModule, PanelProps } from "../modules";
import { facts, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put } from "../screens/Screen";

const NAMES: Record<string, Text> = {
  wheat: "Blé|Wheat",
  corn: "Maïs|Corn",
  rice: "Riz|Rice",
  soybeans: "Soja|Soybeans",
  palm: "Huile de palme|Palm oil",
  cotton: "Coton|Cotton",
  sugar: "Sucre|Sugar",
  coffee: "Café|Coffee",
  barley: "Orge|Barley",
};
const NORMAL = { crop: "wheat" };
/** Noms de l'USDA que le nom courant du pays ne donne pas. */
const CODES: Partial<Record<string, string>> = { Turkey: "TR", Burma: "MM", "Cote d'Ivoire": "CI" };
const growth = (now: number | undefined, before: number | undefined) =>
  now !== undefined && before ? (now / before - 1) * 100 : null;
/** Stocks rapportés à la consommation d'une année : la marge avant la pénurie. */
const cover = (c: Crop, i: number) => (c.used.at(i) ? (c.stocks.at(i) ?? 0) / c.used.at(i)! : null);
/** « 2026/27 » : une campagne court sur deux années civiles. */
const season = (year: number) => `${year}/${String((year + 1) % 100).padStart(2, "0")}`;

function Panel(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { crop: Object.keys(NAMES) });
  const { params, change, tr, language } = desk;
  const source = useSource({ kind: "crops" });
  const crops = useMemo(() => source.contents.crops ?? [], [source]);
  const chosen = crops.find((c) => c.key === params.crop) ?? crops[0];
  const name = tr(NAMES[chosen?.key ?? ""] ?? "–");
  const made = chosen?.made.at(-1);
  const country = (text: string) => {
    if (text === "European Union") return tr("Union européenne|European Union");
    const code = CODES[text] ?? findArea(text);
    return code ? areaName(code, language) : text;
  };
  const row = (c: Crop): Cell[] => [
    tr(NAMES[c.key] ?? c.key),
    c.made.at(-1) ?? null,
    growth(c.made.at(-1), c.made.at(-2)),
    c.used.at(-1) ?? null,
    growth(c.used.at(-1), c.used.at(-2)),
    c.exports.at(-1) ?? null,
    c.stocks.at(-1) ?? null,
    growth(c.stocks.at(-1), c.stocks.at(-2)),
    cover(c, -1),
    c.years.map((_, i) => cover(c, i) ?? 0),
  ];
  const years = (chosen?.years ?? []).map(String);
  const covers = chosen ? chosen.years.map((_, i) => (cover(chosen, i) ?? 0) * 100) : [];
  return (
    <Frame
      desk={{ ...desk, params: {}, change: () => undefined }}
      controls={
        <span className="segments" role="group" aria-label={tr("Récolte|Crop")}>
          {Object.entries(NAMES).map(([key, text]) => (
            <button
              key={key}
              aria-pressed={key === chosen?.key}
              onClick={() => change({ crop: key })}
            >
              {tr(text)}
            </button>
          ))}
        </span>
      }
      sources={[source]}
      note="Bilans mondiaux du ministère américain de l'Agriculture, revus chaque mois. La dernière campagne est une estimation de l'USDA. En millions de tonnes ; le coton et le café sont convertis de leurs balles et de leurs sacs.|World balances from the US Department of Agriculture, revised monthly. The last season is a USDA estimate. In million tonnes; cotton and coffee are converted from bales and bags."
    >
      <Line fixed>
        <Put
          block={facts(
            `${name}, ${chosen ? season(chosen.years.at(-1)!) : "–"}, Mt`,
            "Production:n1;Sur un an|Over a year:p1;Consommation|Use:n1;Excédent|Surplus:c1;Stocks de fin|Ending stocks:n1;Sur un an |Over a year :p1;Stocks / consommation|Stocks / use:r1",
          )}
          data={{
            type: "facts",
            values: chosen
              ? [
                  made ?? null,
                  growth(made, chosen.made.at(-2)),
                  chosen.used.at(-1) ?? null,
                  (made ?? 0) - (chosen.used.at(-1) ?? 0),
                  chosen.stocks.at(-1) ?? null,
                  growth(chosen.stocks.at(-1), chosen.stocks.at(-2)),
                  covers.at(-1) ?? null,
                ]
              : [],
          }}
        />
      </Line>
      <Line weight={2}>
        <Put
          block={plot(
            `${name} : production et consommation, Mt|${name}: production and use, Mt`,
            "Production;Consommation|Use",
            { style: "bars", digits: 1, unit: "Mt" },
          )}
          data={{ type: "plot", x: years, values: chosen ? [chosen.made, chosen.used] : [] }}
        />
        <Put
          block={plot(
            `${name} : stocks, en % de la consommation|${name}: stocks, in % of use`,
            "Stocks / consommation|Stocks / use",
            { style: "area", digits: 1, unit: "%" },
          )}
          data={{ type: "plot", x: years, values: [covers] }}
        />
      </Line>
      <Line weight={3}>
        <Put
          width={3}
          block={table(
            "Bilan mondial, Mt|World balance, Mt",
            "Récolte|Crop;Production:n1;Sur un an|Over a year:p1;Consommation|Use:n1;Sur un an |Over a year :p1;Exportations|Exports:n1;Stocks:n1;Sur un an  |Over a year  :p1;Stocks / cons.|Stocks / use:part;Depuis 2000|Since 2000:spark",
          )}
          data={{ type: "table", rows: crops.map(row) }}
          pick={{
            is: (r) => r[0] === name,
            on: (r) => change({ crop: crops.find((c) => tr(NAMES[c.key] ?? c.key) === r[0])!.key }),
          }}
        />
        <Put
          width={2}
          block={table(
            `${name} : producteurs et exportateurs, Mt|${name}: producers and exporters, Mt`,
            "Pays|Country;Production:n1;Sur un an|Over a year:p1;Part|Share:part;Exportations|Exports:n1;Stocks:n1",
          )}
          data={{
            type: "table",
            rows: [...(chosen?.leaders ?? [])]
              .sort((a, b) => b.made - a.made)
              .map((g): Cell[] => [
                country(g.name),
                g.made,
                growth(g.made, g.before),
                made ? g.made / made : null,
                g.exports,
                g.stocks,
              ]),
          }}
        />
      </Line>
    </Frame>
  );
}

export const module: PanelModule = {
  code: "AGRI",
  aliases: ["GRAINS", "USDA"],
  Panel,
  flush: true,
};
