import { useMemo } from "react";
import { growth, pace, RATIOS, recent, valuation } from "../companies/book";
import { useCompany, usePrices } from "../companies/chosen";
import { CompanyFrame } from "../companies/Frame";
import { billion, labelOf } from "../companies/labels";
import { findCompany, peersOf, useCompanies, type Listed } from "../companies/list";
import { CompanyPick } from "../companies/Pick";
import { useDesk } from "../macro/Frame";
import { useSources, type Company } from "../macro/source";
import { Pick } from "../market/MarketPanel";
import type { PanelModule, PanelProps } from "../modules";
import { facts, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put } from "../screens/Screen";

/** `peers` : symboles choisis à la main ; vide, la même activité et la taille la plus proche. */
const NORMAL = { own: "", peers: "", ratio: "growth", versus: "" };
const COUNT = 5;
const MOST = 9;

type Measure = (c: Company, i: number) => number | null;
/** Mesures à comparer ; `low` : la plus basse est la meilleure. */
const MEASURES: Record<string, { name: Text; unit: "%" | "×"; of: Measure; low?: true }> = {
  growth: {
    name: "Croissance des ventes|Sales growth",
    unit: "%",
    of: (c, i) => growth(c, "revenue", "years", i),
  },
  grossMargin: { name: "Marge brute|Gross margin", unit: "%", of: RATIOS.grossMargin },
  operatingMargin: {
    name: "Marge opérationnelle|Operating margin",
    unit: "%",
    of: RATIOS.operatingMargin,
  },
  netMargin: { name: "Marge nette|Net margin", unit: "%", of: RATIOS.netMargin },
  freeMargin: {
    name: "Trésorerie libre / ventes|Free cash flow / sales",
    unit: "%",
    of: RATIOS.freeMargin,
  },
  research: { name: "Recherche / ventes|Research / sales", unit: "%", of: RATIOS.research },
  roic: {
    name: "Rendement du capital investi|Return on invested capital",
    unit: "%",
    of: RATIOS.roic,
  },
  roe: { name: "Rendement des capitaux propres|Return on equity", unit: "%", of: RATIOS.roe },
  burden: {
    name: "Dette nette / EBITDA|Net debt / EBITDA",
    unit: "×",
    of: RATIOS.burden,
    low: true,
  },
};
/** Mesures dont le rang de la société est donné en tête d'écran. */
const RANKED = ["growth", "grossMargin", "operatingMargin", "netMargin", "roic", "burden"];

/** Place parmi les valeurs connues, la première étant la meilleure ; `null` : valeur inconnue. */
export function rankOf(values: readonly (number | null)[], low: boolean): [number, number] | null {
  const own = values[0] ?? null;
  const known = values.filter((v) => v !== null);
  if (own === null || known.length < 2) return null;
  return [1 + known.filter((v) => (low ? v < own : v > own)).length, known.length];
}

function Peers(props: PanelProps) {
  const desk = useDesk(props, NORMAL, { ratio: Object.keys(MEASURES) });
  const { params, change, tr } = desk;
  const list = useCompanies();
  const { listed } = useCompany(params.own);
  const peers = useMemo((): Listed[] => {
    if (!listed) return [];
    const chosen = params.peers.split(",").flatMap((t) => findCompany(list, t) ?? []);
    return params.peers ? chosen.filter((c) => c !== listed) : peersOf(list, listed, COUNT);
  }, [list, listed, params.peers]);
  const queries = useMemo(
    () => peers.map((p) => ({ kind: "company", cik: p.cik }) as const),
    [peers],
  );
  const sources = useSources(queries);
  const everyone = useMemo(() => (listed ? [listed, ...peers] : []), [listed, peers]);
  const prices = usePrices(everyone);
  const measure = MEASURES[params.ratio]!;
  const versus = peers.find((p) => p.ticker === params.versus) ?? peers[0];
  const keep = (next: readonly Listed[]) => change({ peers: next.map((p) => p.ticker).join(",") });

  return (
    <CompanyFrame
      desk={desk}
      controls={
        <>
          <Pick
            label={tr("Mesure comparée|Compared measure")}
            value={params.ratio}
            options={Object.entries(MEASURES).map(([k, m]) => [k, tr(m.name)] as const)}
            onChange={(ratio) => change({ ratio })}
          />
          {peers.length < MOST && (
            <CompanyPick
              label={tr("Ajouter une société à la comparaison|Add a company to the comparison")}
              text={tr("Ajouter|Add")}
              value=""
              onChange={(c) => {
                if (c !== listed && !peers.includes(c)) keep([...peers, c]);
              }}
            />
          )}
          {versus && (
            <button
              className="toggle"
              title={tr("Retirer cette société|Remove this company")}
              onClick={() => keep(peers.filter((p) => p !== versus))}
            >
              {tr(`Retirer ${versus.ticker}|Remove ${versus.ticker}`)}
            </button>
          )}
          {params.peers !== "" && (
            <button className="toggle" onClick={() => change({ peers: "", versus: "" })}>
              {tr("Choix d'Orvane|Orvane's choice")}
            </button>
          )}
        </>
      }
      others={sources}
      note="Comparables : même activité dans la nomenclature de la SEC, taille la plus proche. Un clic sur une société la trace face à la tienne. Les exercices ne se terminent pas tous le même mois.|Peers: same activity in the SEC's nomenclature, closest size. Click a company to plot it against yours. Fiscal years do not all end in the same month."
      estimated="Rapports calculés par Orvane sur les comptes publiés|Ratios computed by Orvane on published accounts"
    >
      {(own) => {
        const books = [own, ...sources.map((s) => s.contents.company)];
        const last = (of: Measure) =>
          books.map((c) => (c?.years.length ? of(c, c.years.length - 1) : null));
        const rank = (key: string): string | null => {
          const place = rankOf(last(MEASURES[key]!.of), MEASURES[key]!.low === true);
          if (!place) return null;
          const [n, count] = place;
          return tr(`${n}${n === 1 ? "re" : "e"} sur ${count}|${n} of ${count}`);
        };
        const row = (who: Listed, i: number): Cell[] => {
          const c = books[i];
          const price = prices[i];
          const value = c && price && c.currency === "USD" ? valuation(c, price.value) : null;
          const now = (of: Measure) => (c?.years.length ? of(c, c.years.length - 1) : null);
          return [
            who.ticker,
            who.name,
            ...(c
              ? [
                  billion(recent(c, "revenue")),
                  c.currency,
                  now(MEASURES["growth"]!.of),
                  pace(c, "revenue", 5),
                  ...[RATIOS.grossMargin, RATIOS.operatingMargin, RATIOS.netMargin].map(now),
                  ...[RATIOS.roic, RATIOS.burden].map(now),
                ]
              : Array.from({ length: 9 }, () => null)),
            value?.value ?? null,
            value?.earnings ?? null,
            value?.ebitda ?? null,
            value?.freeYield ?? null,
          ];
        };
        const other = books[versus ? 1 + peers.indexOf(versus) : 0];
        const lines = [own, ...(versus && other ? [other] : [])];
        // Deux exercices se comparent par leur année, pas par leur rang.
        const years = [
          ...new Set(lines.flatMap((c) => c.years.slice(-15).map((d) => labelOf(d, "years")))),
        ].sort();
        const history = lines.map((c) => {
          const byYear = new Map(c.years.map((d, i) => [labelOf(d, "years"), measure.of(c, i)]));
          return years.map((y) => byYear.get(y) ?? null);
        });
        return (
          <>
            <Line fixed>
              <Put
                block={facts(
                  `Rang de ${listed!.ticker} parmi ${everyone.length} sociétés|Rank of ${listed!.ticker} among ${everyone.length} companies`,
                  RANKED.map((k) => `${MEASURES[k]!.name}:t`).join(";"),
                )}
                data={{ type: "facts", values: RANKED.map(rank) }}
              />
            </Line>
            <Line weight={3}>
              <Put
                block={{
                  ...table(
                    "Sociétés comparées|Compared companies",
                    "Symbole|Symbol;Société|Company:cut@14;Ventes 12 mois, Md|Sales 12 months, bn:n2;Monnaie|Currency;Croissance|Growth:p1;5 ans|5 years:p1;Brute|Gross:r1;Opér.|Oper.:r1;Nette|Net:r1;Capital investi|Invested capital:r1;Dette nette / EBITDA|Net debt / EBITDA:n1;En bourse, $|Market value, $:amount;PER|P/E:n1;Valeur / EBITDA|EV / EBITDA:n1;Trésorerie libre|Free cash flow yield:r1",
                  ),
                  bare: true,
                }}
                data={{ type: "table", rows: everyone.map(row) }}
                pick={{
                  is: (r) => r[0] === versus?.ticker,
                  on: (r) => {
                    if (r[0] !== listed!.ticker) change({ versus: String(r[0]) });
                  },
                }}
              />
            </Line>
            <Line weight={3}>
              <Put
                block={plot(
                  `${tr(measure.name)}, ${tr("dernier exercice|last fiscal year")}, ${measure.unit}`,
                  tr(measure.name),
                  { style: "bars", digits: 1, unit: measure.unit },
                )}
                data={{
                  type: "plot",
                  x: everyone.map((c) => c.ticker),
                  values: [last(measure.of)],
                }}
              />
              <Put
                block={plot(
                  `${tr(measure.name)}, ${tr("d'un exercice à l'autre|year after year")}, ${measure.unit}`,
                  lines.length > 1 ? `${listed!.ticker};${versus!.ticker}` : listed!.ticker,
                  { digits: 1, unit: measure.unit, bridge: true },
                )}
                data={{ type: "plot", x: years, values: history }}
              />
            </Line>
          </>
        );
      }}
    </CompanyFrame>
  );
}

export const module: PanelModule = {
  ...{ code: "PAIRS", aliases: ["COMPS", "COMPARABLES"], Panel: Peers },
  ...{ flush: true, company: true },
};
