import {
  at,
  growth,
  line,
  pace,
  RATIOS,
  ratios,
  recent,
  valuation,
  type Ratio,
  type Step,
} from "../companies/book";
import { useCompany, usePrice } from "../companies/chosen";
import { CompanyFrame, StepPick } from "../companies/Frame";
import { billion, labels, scaled } from "../companies/labels";
import { PriceEntry, usePriceLabel } from "../companies/PriceEntry";
import { useDesk, type Desk } from "../macro/Frame";
import type { Company } from "../macro/source";
import type { PanelModule, PanelProps } from "../modules";
import { facts, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put } from "../screens/Screen";

const SEC_NOTE =
  "Comptes déposés à la SEC par la société, ramenés aux mêmes postes ; une correction remplace le premier chiffre. Le quatrième trimestre n'est jamais publié seul : il se déduit de l'année.|Accounts filed with the SEC by the company, brought to the same items; a restatement replaces the first figure. The fourth quarter is never published alone: it is deduced from the year.";

/* ---------- Comptes ---------- */

const FUND = { own: "", tab: 0, step: "years" as Step, item: "revenue" };
const TABS = ["Résumé|Summary", "Résultat|Income", "Bilan|Balance sheet", "Trésorerie|Cash flow"];
type FundDesk = Desk<typeof FUND>;
type Items = readonly (readonly [string, Text])[];
const INCOME: Items = [
  ["revenue", "Chiffre d'affaires|Revenue"],
  ["cost", "Coût des ventes|Cost of sales"],
  ["gross", "Marge brute|Gross profit"],
  ["research", "Recherche|Research"],
  ["overhead", "Ventes et administration|Selling and administration"],
  ["operating", "Résultat opérationnel|Operating income"],
  ["interest", "Intérêts payés|Interest expense"],
  ["pretax", "Résultat avant impôt|Pre-tax income"],
  ["tax", "Impôt|Tax"],
  ["net", "Résultat net|Net income"],
];
const PER_SHARE: Items = [
  ["eps", "Bénéfice par action|Earnings per share"],
  ["dividend", "Dividende par action|Dividend per share"],
];
const BALANCE: Items = [
  ["cash", "Trésorerie|Cash"],
  ["securities", "Placements à court terme|Short-term investments"],
  ["receivables", "Créances|Receivables"],
  ["inventory", "Stocks|Inventory"],
  ["currentAssets", "Actifs courants|Current assets"],
  ["property", "Immobilisations|Property and equipment"],
  ["goodwill", "Écarts d'acquisition|Goodwill"],
  ["intangibles", "Autres incorporels|Other intangibles"],
  ["assets", "Total des actifs|Total assets"],
  ["payables", "Fournisseurs|Payables"],
  ["currentLiabilities", "Dettes courantes|Current liabilities"],
  ["shortDebt", "Emprunts à court terme|Short-term debt"],
  ["longDebt", "Emprunts à long terme|Long-term debt"],
  ["deposits", "Dépôts des clients|Customer deposits"],
  ["liabilities", "Total des dettes|Total liabilities"],
  ["equity", "Capitaux propres|Equity"],
];
const CASH: Items = [
  ["operations", "Flux d'exploitation|Operating cash flow"],
  ["capex", "Investissements|Capital expenditure"],
  ["free", "Trésorerie libre|Free cash flow"],
  ["depreciation", "Amortissements|Depreciation"],
  ["sharePay", "Rémunération en actions|Share-based pay"],
  ["acquisitions", "Acquisitions"],
  ["dividends", "Dividendes versés|Dividends paid"],
  ["buybacks", "Rachats d'actions|Buybacks"],
  ["issued", "Actions émises|Shares issued"],
  ["borrowed", "Emprunts nouveaux|New borrowings"],
  ["repaid", "Emprunts remboursés|Repaid borrowings"],
];
const ALL = [...INCOME, ...PER_SHARE, ...BALANCE, ...CASH];
const nameOf = (key: string): Text => ALL.find(([k]) => k === key)?.[1] ?? key;

function Fund(props: PanelProps) {
  const desk = useDesk(props, FUND, {
    tab: [0, 1, 2, 3],
    step: ["years", "quarters"],
    item: ALL.map(([k]) => k),
  });
  const { params, change, tr } = desk;
  return (
    <CompanyFrame
      desk={desk}
      tabs={TABS}
      controls={<StepPick value={params.step} tr={tr} onChange={(step) => change({ step })} />}
      note={SEC_NOTE}
    >
      {(c) =>
        params.tab === 0 ? (
          <Summary c={c} desk={desk} />
        ) : (
          <Statement
            c={c}
            desk={desk}
            title={TABS[params.tab]!}
            items={[INCOME, BALANCE, CASH][params.tab - 1]!}
            perShare={params.tab === 1}
          />
        )
      }
    </CompanyFrame>
  );
}

function Summary({ c, desk }: { c: Company; desk: FundDesk }) {
  const { params, tr } = desk;
  const { step } = params;
  const { listed } = useCompany(params.own);
  const { price } = usePrice(listed);
  const count = step === "years" ? 10 : 16;
  const x = labels(c, step, count);
  const last = (key: string, by = 1e9) => scaled(line(c, key, step).slice(-count), by);
  const value = price && c.currency === "USD" ? valuation(c, price.value) : null;
  const part = (key: string): (number | null)[] =>
    line(c, key, step)
      .slice(-count)
      .map((v, i) => {
        const sales = at(c, "revenue", step, c[step].length - Math.min(count, c[step].length) + i);
        return v === null || !sales ? null : (v / sales) * 100;
      });
  const year = (key: string): Cell[] => [
    tr(nameOf(key)),
    // Un montant par action ne se lit pas en milliards.
    key === "eps" ? null : billion(recent(c, key)),
    growth(c, key, "years", c.years.length - 1),
    pace(c, key, 3),
    pace(c, key, 5),
    pace(c, key, 10),
    line(c, key, "years").filter((v) => v !== null),
  ];
  return (
    <>
      <Line fixed>
        <Put
          block={facts(
            `Douze derniers mois, milliards|Last twelve months, billions`,
            "Chiffre d'affaires|Revenue:n2;Résultat net|Net income:n2;Trésorerie libre|Free cash flow:n2;Dette nette|Net debt:n2;Bénéfice par action|Earnings per share:n2;Actions, milliards|Shares, billions:n3;Valeur en bourse, $|Market value, $:amount;Cours / bénéfice|Price / earnings:n1",
          )}
          data={{
            type: "facts",
            values: [
              billion(recent(c, "revenue")),
              billion(recent(c, "net")),
              billion(recent(c, "free")),
              billion(recent(c, "netDebt")),
              recent(c, "eps"),
              billion(c.shares?.[1] ?? null),
              value?.value ?? null,
              value?.earnings ?? null,
            ],
          }}
        />
      </Line>
      <Line weight={3}>
        <Put
          block={plot(
            "Chiffre d'affaires et résultat net, milliards|Revenue and net income, billions",
            "Chiffre d'affaires|Revenue;Résultat net|Net income",
            { style: "bars", digits: 2 },
          )}
          data={{ type: "plot", x, values: [last("revenue"), last("net")] }}
        />
        <Put
          block={plot(
            "Marges, en % des ventes|Margins, in % of sales",
            "Brute|Gross;Opérationnelle|Operating;Nette|Net",
            { digits: 1, unit: "%", bridge: true },
          )}
          data={{ type: "plot", x, values: [part("gross"), part("operating"), part("net")] }}
        />
      </Line>
      <Line weight={3}>
        <Put
          width={3}
          block={table(
            "Croissance par an, en %|Yearly growth, in %",
            "Poste|Item;12 mois, Md|12 months, bn:n2;Dernier exercice|Last year:p1;3 ans|3 years:p1;5 ans|5 years:p1;10 ans|10 years:p1;Tout|All:spark",
          )}
          data={{
            type: "table",
            rows: [
              ...["revenue", "gross", "operating", "net", "eps"],
              ...["operations", "free", "assets", "equity"],
            ].map(year),
          }}
        />
        <Put
          width={2}
          block={plot(
            "Trésorerie libre et rendue aux actionnaires, milliards|Free cash flow and returned to shareholders, billions",
            "Trésorerie libre|Free cash flow;Dividendes et rachats|Dividends and buybacks",
            { style: "bars", digits: 2 },
          )}
          data={{ type: "plot", x, values: [last("free"), last("returned")] }}
        />
      </Line>
    </>
  );
}

function Statement(props: {
  c: Company;
  desk: FundDesk;
  title: Text;
  items: Items;
  perShare: boolean;
}) {
  const { c, desk } = props;
  const { params, change, tr } = desk;
  const { step } = params;
  const shown = step === "years" ? 8 : 9;
  const heads = labels(c, step, shown).map((h) => tr(h));
  const known = props.items.filter(([key]) =>
    line(c, key, step)
      .slice(-shown)
      .some((v) => v !== null),
  );
  const own = props.perShare
    ? PER_SHARE.filter(([key]) => line(c, key, step).some((v) => v !== null))
    : [];
  const chosen = [...known, ...own].some(([k]) => k === params.item)
    ? params.item
    : (known[0]?.[0] ?? "revenue");
  const row = ([key, name]: readonly [string, Text], by: number): Cell[] => {
    const all = line(c, key, step);
    return [
      tr(name),
      ...scaled(all.slice(-shown), by),
      growth(c, key, step, all.length - 1),
      all.filter((v) => v !== null),
    ];
  };
  const pick = (list: Items) => ({
    is: (r: Cell[]) => r[0] === tr(nameOf(chosen)),
    on: (r: Cell[]) => change({ item: list.find(([, name]) => tr(name) === r[0])![0] }),
  });
  const all = line(c, chosen, step);
  const isPerShare = own.some(([k]) => k === chosen);
  const most = step === "years" ? 20 : 40;
  const columns = (digits: number) =>
    [
      "Poste|Item",
      ...heads.map((h) => `${h}:n${digits}`),
      "Sur un an|Over a year:p1",
      "Tout|All:spark",
    ].join(";");
  return (
    <>
      <Line weight={4}>
        <Put
          block={table(
            `${props.title.split("|")[0]}, millions de ${c.currency}|${props.title.split("|").at(-1)}, millions of ${c.currency}`,
            columns(0),
          )}
          data={{ type: "table", rows: known.map((i) => row(i, 1e6)) }}
          pick={pick(known)}
        />
      </Line>
      {own.length > 0 && (
        <Line fixed>
          <Put
            block={table(`Par action, ${c.currency}|Per share, ${c.currency}`, columns(2))}
            data={{ type: "table", rows: own.map((i) => row(i, 1)) }}
            pick={pick(own)}
          />
        </Line>
      )}
      <Line weight={2}>
        <Put
          block={plot(
            `${tr(nameOf(chosen))}, ${isPerShare ? c.currency : tr("milliards|billions")}`,
            tr(nameOf(chosen)),
            { style: "bars", digits: isPerShare ? 2 : 2 },
          )}
          data={{
            type: "plot",
            x: labels(c, step, most),
            values: [scaled(all.slice(-most), isPerShare ? 1 : 1e9)],
          }}
        />
        <Put
          block={plot(
            `${tr(nameOf(chosen))} : ${tr("variation sur un an, en %|change over a year, in %")}`,
            tr("Variation|Change"),
            { style: "bars", digits: 1, unit: "%" },
          )}
          data={{
            type: "plot",
            x: labels(c, step, most),
            values: [all.map((_, i) => growth(c, chosen, step, i)).slice(-most)],
          }}
        />
      </Line>
    </>
  );
}

/* ---------- Ratios ---------- */

const RATIO = { own: "", ratio: "roic" as Ratio };
const RATIO_NAMES: Record<Ratio, readonly [Text, "%" | "×" | "j"]> = {
  grossMargin: ["Marge brute|Gross margin", "%"],
  operatingMargin: ["Marge opérationnelle|Operating margin", "%"],
  netMargin: ["Marge nette|Net margin", "%"],
  freeMargin: ["Trésorerie libre / ventes|Free cash flow / sales", "%"],
  conversion: ["Trésorerie libre / résultat net|Free cash flow / net income", "%"],
  research: ["Recherche / ventes|Research / sales", "%"],
  sharePay: ["Rémunération en actions / ventes|Share-based pay / sales", "%"],
  roe: ["Rendement des capitaux propres|Return on equity", "%"],
  roa: ["Rendement des actifs|Return on assets", "%"],
  roic: ["Rendement du capital investi|Return on invested capital", "%"],
  turnover: ["Ventes / actifs|Sales / assets", "×"],
  leverage: ["Actifs / capitaux propres|Assets / equity", "×"],
  current: ["Actifs courants / dettes courantes|Current ratio", "×"],
  burden: ["Dette nette / EBITDA|Net debt / EBITDA", "×"],
  cover: ["Résultat opérationnel / intérêts|Operating income / interest", "×"],
};
const RATIO_KEYS = Object.keys(RATIO_NAMES) as Ratio[];

function Ratios(props: PanelProps) {
  const desk = useDesk(props, RATIO, { ratio: RATIO_KEYS });
  const { params, change, tr } = desk;
  const { listed } = useCompany(params.own);
  const { price } = usePrice(listed);
  const live = usePriceLabel(listed);
  return (
    <CompanyFrame
      desk={desk}
      controls={<PriceEntry listed={listed} />}
      live={live}
      note="Chaque rapport se lit sur dix exercices ; un clic le trace sur vingt ans. Les rendements prennent la moyenne du bilan d'ouverture et de clôture. Un rapport sans sens, comme un bénéfice négatif, reste vide.|Each ratio reads over ten years; click to plot it over twenty. Returns use the average of opening and closing balance sheets. A meaningless ratio, such as a negative profit, stays empty."
      estimated="Rapports calculés par Orvane sur les comptes publiés|Ratios computed by Orvane on published accounts"
    >
      {(c) => {
        const value = price && c.currency === "USD" ? valuation(c, price.value) : null;
        const [name, unit] = RATIO_NAMES[params.ratio];
        const known = RATIO_KEYS.filter((k) => ratios(c, k).some((v) => v !== null));
        const row = (key: Ratio): Cell[] => {
          const all = ratios(c, key);
          const seen = all.filter((v) => v !== null);
          const ten = all.slice(-10).filter((v) => v !== null);
          return [
            `${tr(RATIO_NAMES[key][0])}, ${RATIO_NAMES[key][1]}`,
            ...all.slice(-10),
            ten.length ? ten.reduce((n, v) => n + v, 0) / ten.length : null,
            seen.length > 1 ? seen : null,
          ];
        };
        const parts = [ratios(c, "netMargin"), ratios(c, "turnover"), ratios(c, "leverage")];
        return (
          <>
            <Line fixed>
              <Put
                block={facts(
                  price
                    ? `Au cours de ${desk.number(price.value)} $, sur douze mois|At a price of $${desk.number(price.value)}, over twelve months`
                    : "Avec un cours, sur douze mois|With a price, over twelve months",
                  "Valeur en bourse|Market value:amount;Cours / bénéfice|Price / earnings:n1;Cours / ventes|Price / sales:n1;Cours / fonds propres|Price / book:n1;Valeur / EBITDA|EV / EBITDA:n1;Trésorerie libre|Free cash flow yield:r1;Dividende|Dividend yield:r2;Rendu aux actionnaires|Total payout yield:r1",
                )}
                data={{
                  type: "facts",
                  values: value
                    ? [
                        ...[value.value, value.earnings, value.sales, value.book, value.ebitda],
                        ...[value.freeYield, value.dividendYield, value.returnedYield],
                      ]
                    : [],
                }}
              />
            </Line>
            <Line weight={4}>
              <Put
                block={{
                  ...table(
                    "Dix derniers exercices|Last ten years",
                    [
                      "Rapport|Ratio",
                      ...labels(c, "years", 10).map((h) => `${h}:n1`),
                      "Moyenne|Average:n1",
                      "Tout|All:spark",
                    ].join(";"),
                  ),
                  bare: true,
                }}
                data={{ type: "table", rows: known.map(row) }}
                pick={{
                  is: (r) => r[0] === `${tr(name)}, ${unit}`,
                  on: (r) =>
                    change({
                      ratio: known.find(
                        (k) => `${tr(RATIO_NAMES[k][0])}, ${RATIO_NAMES[k][1]}` === r[0],
                      )!,
                    }),
                }}
              />
            </Line>
            <Line weight={2}>
              <Put
                width={3}
                block={plot(`${tr(name)}, ${unit}`, tr(name), {
                  digits: 1,
                  unit,
                  bridge: true,
                })}
                data={{
                  type: "plot",
                  x: labels(c, "years", 20),
                  values: [c.years.map((_, i) => RATIOS[params.ratio](c, i)).slice(-20)],
                }}
              />
              <Put
                width={2}
                block={plot(
                  "D'où vient le rendement des capitaux propres, base 100|Where return on equity comes from, base 100",
                  "Marge nette|Net margin;Ventes / actifs|Sales / assets;Actifs / capitaux propres|Assets / equity",
                  { digits: 0, bridge: true },
                )}
                data={{
                  type: "plot",
                  x: labels(c, "years", 10),
                  values: parts.map((all) => {
                    const ten = all.slice(-10);
                    const first = ten.find((v) => v !== null && v > 0);
                    return ten.map((v) => (v === null || !first ? null : (v / first) * 100));
                  }),
                }}
              />
            </Line>
          </>
        );
      }}
    </CompanyFrame>
  );
}

export const modules: PanelModule[] = [
  {
    ...{ code: "FUND", aliases: ["FA", "FONDAMENTAUX"], Panel: Fund },
    ...{ flush: true, company: true },
  },
  { ...{ code: "RATIOS", aliases: ["MULTIPLES"], Panel: Ratios }, flush: true, company: true },
];
