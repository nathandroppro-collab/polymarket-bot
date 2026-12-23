import {
  at,
  growth,
  line,
  pace,
  recent,
  share,
  splitName,
  streaks,
  valuation,
} from "../companies/book";
import { useCompany, usePrice } from "../companies/chosen";
import { nextRelease, releaseOf } from "../companies/filings";
import { CompanyFrame } from "../companies/Frame";
import { billion, labels, scaled } from "../companies/labels";
import { PriceEntry, usePriceLabel } from "../companies/PriceEntry";
import { formatTime } from "../format";
import { useDesk } from "../macro/Frame";
import { noon } from "../macro/math";
import type { PanelModule, PanelProps } from "../modules";
import { facts, plot, table, type Cell } from "../screens/model";
import { Line, Put } from "../screens/Screen";

const OWN = { own: "" };
const percent = (a: number | null, b: number | null) => {
  const part = share(a, b);
  return part === null ? null : part * 100;
};

/* ---------- Résultats trimestriels ---------- */

function Results(props: PanelProps) {
  const desk = useDesk(props, OWN);
  const { tr, settings } = desk;
  return (
    <CompanyFrame
      desk={desk}
      note="Résultats de chaque trimestre et heure exacte de leur annonce, d'après le rapport 8-K. L'attente des analystes n'est pas là : elle est payante.|Results of each quarter and the exact time of their release, from the 8-K report. Analysts' expectations are not here: they are paid."
      estimated="Prochaine annonce : un an après celle du même trimestre|Next release: one year after that of the same quarter"
    >
      {(c) => {
        const count = Math.min(24, c.quarters.length);
        const from = c.quarters.length - count;
        const at4 = (key: string, i: number) => at(c, key, "quarters", i);
        const next = nextRelease(c);
        const last = c.quarters.length - 1;
        const told = last < 0 ? null : releaseOf(c, c.quarters[last]!);
        const row = (i: number): Cell[] => {
          const release = releaseOf(c, c.quarters[i]!);
          const [sales, net] = [at4("revenue", i), at4("net", i)];
          return [
            noon(c.quarters[i]!),
            release ? release[1] : null,
            release ? formatTime(release[1], settings, "minute") : null,
            sales === null ? null : sales / 1e6,
            growth(c, "revenue", "quarters", i),
            percent(at4("operating", i), sales),
            net === null ? null : net / 1e6,
            growth(c, "net", "quarters", i),
            at4("eps", i),
            growth(c, "eps", "quarters", i),
            at4("free", i) === null ? null : at4("free", i)! / 1e6,
          ];
        };
        const rows = Array.from({ length: count }, (_, i) => row(from + count - 1 - i));
        // Poids de chaque trimestre dans l'année, sur les cinq dernières.
        const weights = [0, 1, 2, 3].map((k) => {
          const shares = c.years.slice(-5).flatMap((end) => {
            const close = c.quarters.findIndex((q) => Math.abs(q - end) < 10);
            const year = [3, 2, 1, 0].map((b) =>
              close - b < 0 ? null : at4("revenue", close - b),
            );
            const sum = year.reduce<number>((n, v) => n + (v ?? 0), 0);
            return close < 3 || year.some((v) => v === null) || !sum
              ? []
              : [(year[k]! / sum) * 100];
          });
          return shares.length ? shares.reduce((n, v) => n + v, 0) / shares.length : null;
        });
        const x = labels(c, "quarters", count);
        return (
          <>
            <Line fixed>
              <Put
                block={facts(
                  "Dernier trimestre|Last quarter",
                  "Annoncé le|Released on:date;Chiffre d'affaires, Md|Revenue, bn:n2;Sur un an|Over a year:p1;Bénéfice par action|Earnings per share:n2;Sur un an |Over a year :p1;Marge nette|Net margin:r1;Prochaine annonce, vers le|Next release, around:date",
                )}
                data={{
                  type: "facts",
                  values: [
                    told && told[1],
                    billion(at4("revenue", last)),
                    growth(c, "revenue", "quarters", last),
                    at4("eps", last),
                    growth(c, "eps", "quarters", last),
                    percent(at4("net", last), at4("revenue", last)),
                    next,
                  ],
                }}
              />
            </Line>
            <Line weight={3}>
              <Put
                block={plot(
                  `Chiffre d'affaires, milliards de ${c.currency}|Revenue, billions of ${c.currency}`,
                  "Chiffre d'affaires|Revenue",
                  { style: "bars", digits: 2 },
                )}
                data={{
                  type: "plot",
                  x,
                  values: [scaled(line(c, "revenue", "quarters").slice(-count), 1e9)],
                }}
              />
              <Put
                block={plot(
                  `Bénéfice par action, ${c.currency}|Earnings per share, ${c.currency}`,
                  "Bénéfice par action|Earnings per share",
                  { style: "bars", digits: 2 },
                )}
                data={{ type: "plot", x, values: [line(c, "eps", "quarters").slice(-count)] }}
              />
              <Put
                width={0.7}
                block={plot(
                  "Poids de chaque trimestre dans l'exercice, %|Weight of each quarter in the year, %",
                  "Part|Share",
                  { style: "bars", digits: 1, unit: "%" },
                )}
                data={{
                  type: "plot",
                  x: ["1er|1st", "2e|2nd", "3e|3rd", "4e|4th"],
                  values: [weights],
                }}
              />
            </Line>
            <Line weight={4}>
              <Put
                block={{
                  ...table(
                    `Trimestres, millions de ${c.currency}|Quarters, millions of ${c.currency}`,
                    "Clos le|Ended:date;Annoncé le|Released:date;Heure|Time:t;Ventes|Sales:n0;Sur un an|Over a year:p1;Marge opér.|Oper. margin:r1;Résultat net|Net income:n0;Sur un an |Over a year :p1;Par action|Per share:n2;Sur un an  |Over a year  :p1;Trésorerie libre|Free cash flow:n0",
                  ),
                  bare: true,
                }}
                data={{ type: "table", rows }}
              />
            </Line>
            {c.quarters.length === 0 && (
              <p className="needs">
                {tr(
                  "Une société étrangère ne dépose que ses comptes annuels : voir FUND.|A foreign company only files yearly accounts: see FUND.",
                )}
              </p>
            )}
          </>
        );
      }}
    </CompanyFrame>
  );
}

/* ---------- Dividendes ---------- */

function Dividends(props: PanelProps) {
  const desk = useDesk(props, OWN);
  const { listed } = useCompany(desk.params.own);
  const { price } = usePrice(listed);
  const live = usePriceLabel(listed);
  return (
    <CompanyFrame
      desk={desk}
      controls={<PriceEntry listed={listed} />}
      live={live}
      note="Dividendes déclarés par action, ajustés des divisions d'actions. Un exercice de la société n'est pas toujours l'année civile. Les dates de détachement ne sont pas dans les comptes.|Dividends declared per share, adjusted for splits. A company's fiscal year is not always the calendar year. Ex-dividend dates are not in the accounts."
    >
      {(c) => {
        const count = Math.min(20, c.years.length);
        const per = line(c, "dividend", "years");
        const { kept, raised } = streaks(per);
        const value = price && c.currency === "USD" ? valuation(c, price.value) : null;
        const last = c.years.length - 1;
        const paid = (i: number, of: string) =>
          percent(at(c, "dividends", "years", i), at(c, of, "years", i));
        const rows = Array.from({ length: count }, (_, k) => last - k).map((i): Cell[] => [
          labels(c, "years", count)[i - (c.years.length - count)]!,
          per[i] ?? null,
          growth(c, "dividend", "years", i),
          at(c, "eps", "years", i),
          paid(i, "net"),
          paid(i, "free"),
          at(c, "dividends", "years", i) === null ? null : at(c, "dividends", "years", i)! / 1e6,
        ]);
        const quarters = line(c, "dividend", "quarters");
        return (
          <>
            <Line fixed>
              <Put
                block={facts(
                  "Dividende|Dividend",
                  "Douze mois, par action|Twelve months, per share:n2;Rendement|Yield:r2;Part du bénéfice|Share of earnings:r0;Part de la trésorerie libre|Share of free cash flow:r0;Hausse par an, 5 ans|Rise a year, 5y:p1;Exercices sans baisse|Years without a cut:n0;Exercices de hausse|Years of increase:n0",
                )}
                data={{
                  type: "facts",
                  values: [
                    recent(c, "dividend"),
                    value?.dividendYield ?? null,
                    paid(last, "net"),
                    paid(last, "free"),
                    pace(c, "dividend", 5),
                    kept,
                    raised,
                  ],
                }}
              />
            </Line>
            <Line weight={3}>
              <Put
                block={plot(
                  `Dividende et bénéfice par action, ${c.currency}|Dividend and earnings per share, ${c.currency}`,
                  "Dividende|Dividend;Bénéfice|Earnings",
                  { style: "bars", digits: 2 },
                )}
                data={{
                  type: "plot",
                  x: labels(c, "years", count),
                  values: [per.slice(-count), line(c, "eps", "years").slice(-count)],
                }}
              />
              <Put
                block={plot(
                  `Par trimestre, ${c.currency}|By quarter, ${c.currency}`,
                  "Dividende|Dividend",
                  { style: "bars", digits: 3 },
                )}
                data={{ type: "plot", x: labels(c, "quarters", 32), values: [quarters.slice(-32)] }}
              />
            </Line>
            <Line weight={3}>
              <Put
                block={{
                  ...table(
                    "Par exercice|By fiscal year",
                    "Exercice|Year;Par action|Per share:n3;Hausse|Rise:p1;Bénéfice par action|Earnings per share:n2;Part du bénéfice|Share of earnings:r0;Part de la trésorerie libre|Share of free cash flow:r0;Versé, millions|Paid, millions:n0",
                  ),
                  bare: true,
                }}
                data={{ type: "table", rows }}
              />
            </Line>
          </>
        );
      }}
    </CompanyFrame>
  );
}

/* ---------- Rachats d'actions ---------- */

function Buybacks(props: PanelProps) {
  const desk = useDesk(props, OWN);
  const { date, tr } = desk;
  const { listed } = useCompany(desk.params.own);
  const { price } = usePrice(listed);
  const live = usePriceLabel(listed);
  return (
    <CompanyFrame
      desk={desk}
      controls={<PriceEntry listed={listed} />}
      live={live}
      note="Racheter ses actions en réduit le nombre ; payer ses salariés en actions l'augmente. Le nombre d'actions, ajusté des divisions, dit ce qu'il en reste.|Buying back shares reduces their number; paying staff in shares increases it. The share count, adjusted for splits, tells what remains."
    >
      {(c) => {
        const count = Math.min(15, c.years.length);
        const last = c.years.length - 1;
        const value = price && c.currency === "USD" ? valuation(c, price.value) : null;
        const of = (key: string) => scaled(line(c, key, "years").slice(-count), 1e9);
        const shares = line(c, "average", "years");
        const change = (years: number) => {
          const [now, before] = [shares.at(-1) ?? null, shares.at(-1 - years) ?? null];
          return now === null || !before ? null : (now / before - 1) * 100;
        };
        const total = (key: string) =>
          line(c, key, "years")
            .slice(-5)
            .reduce<number>((n, v) => n + (v ?? 0), 0);
        const x = labels(c, "years", count);
        const rows = Array.from({ length: count }, (_, k) => last - k).map((i): Cell[] => {
          const m = (key: string) => {
            const v = at(c, key, "years", i);
            return v === null ? null : v / 1e6;
          };
          const before = i ? shares[i - 1]! : null;
          return [
            x[i - (c.years.length - count)]!,
            m("buybacks"),
            m("issued"),
            m("sharePay"),
            m("dividends"),
            percent(at(c, "returned", "years", i), at(c, "free", "years", i)),
            shares[i] === null || shares[i] === undefined ? null : shares[i] / 1e6,
            shares[i] && before ? (shares[i] / before - 1) * 100 : null,
          ];
        });
        return (
          <>
            <Line fixed>
              <Put
                block={facts(
                  "Actions|Shares",
                  "Rachats, 12 mois, Md|Buybacks, 12 months, bn:n2;Rachats, 5 ans, Md|Buybacks, 5 years, bn:n1;Payé en actions, 5 ans, Md|Paid in shares, 5 years, bn:n1;Nombre d'actions, 5 ans|Share count, 5 years:p1;Sur 10 ans|Over 10 years:p1;Rendu aux actionnaires|Total payout yield:r1;Divisions d'actions|Stock splits:t",
                )}
                data={{
                  type: "facts",
                  values: [
                    billion(recent(c, "buybacks")),
                    total("buybacks") / 1e9,
                    total("sharePay") / 1e9,
                    change(5),
                    change(10),
                    value?.returnedYield ?? null,
                    c.splits.map(([day, n]) => `${tr(splitName(n))} (${date(day)})`).join(", ") ||
                      null,
                  ],
                }}
              />
            </Line>
            <Line weight={3}>
              <Put
                block={plot(
                  `Rachats et rémunération en actions, milliards de ${c.currency}|Buybacks and share-based pay, billions of ${c.currency}`,
                  "Rachats|Buybacks;Rémunération en actions|Share-based pay;Émissions|Issuance",
                  { style: "bars", digits: 2 },
                )}
                data={{ type: "plot", x, values: [of("buybacks"), of("sharePay"), of("issued")] }}
              />
              <Put
                block={plot(
                  "Nombre moyen d'actions, millions|Average share count, millions",
                  "Actions|Shares",
                  { digits: 0, bridge: true },
                )}
                data={{ type: "plot", x, values: [scaled(shares.slice(-count), 1e6)] }}
              />
            </Line>
            <Line weight={3}>
              <Put
                block={{
                  ...table(
                    `Par exercice, millions de ${c.currency}|By fiscal year, millions of ${c.currency}`,
                    "Exercice|Year;Rachats|Buybacks:n0;Émissions|Issuance:n0;Payé en actions|Paid in shares:n0;Dividendes|Dividends:n0;Rendu / trésorerie libre|Returned / free cash flow:r0;Actions, millions|Shares, millions:n0;Sur un an|Over a year:p1",
                  ),
                  bare: true,
                }}
                data={{ type: "table", rows }}
              />
            </Line>
          </>
        );
      }}
    </CompanyFrame>
  );
}
export const modules: PanelModule[] = [
  { ...{ code: "RESULTATS", aliases: ["EARNINGS"], Panel: Results }, flush: true, company: true },
  {
    ...{ code: "DIVIDENDES", aliases: ["DVD", "COUPONS"], Panel: Dividends },
    ...{ flush: true, company: true },
  },
  { ...{ code: "RACHATS", aliases: ["BUYBACKS"], Panel: Buybacks }, flush: true, company: true },
];
