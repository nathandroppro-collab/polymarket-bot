import {
  at,
  CHECKS,
  DISTRESS,
  line,
  piotroski,
  RATIOS,
  recent,
  SAFE,
  score,
  share,
  solidity,
  type Check,
} from "../companies/book";
import { CompanyFrame } from "../companies/Frame";
import { billion, labels, scaled } from "../companies/labels";
import { useDesk } from "../macro/Frame";
import type { Company } from "../macro/source";
import type { PanelModule, PanelProps } from "../modules";
import { facts, plot, table, type Cell, type Text } from "../screens/model";
import { Line, Put } from "../screens/Screen";

const OWN = { own: "" };

/* ---------- Dette ---------- */

const DUE: readonly (readonly [string, Text])[] = [
  ["due1", "1re année|Year 1"],
  ["due2", "2e|Year 2"],
  ["due3", "3e|Year 3"],
  ["due4", "4e|Year 4"],
  ["due5", "5e|Year 5"],
  ["later", "Ensuite|Later"],
];

function Debt(props: PanelProps) {
  const desk = useDesk(props, OWN);
  const { date } = desk;
  return (
    <CompanyFrame
      desk={desk}
      note="Emprunts seulement : ni loyers, ni fournisseurs. L'échéancier vient du dernier rapport annuel. L'EBITDA est le résultat opérationnel plus les amortissements.|Borrowings only: neither leases nor suppliers. The schedule comes from the last annual report. EBITDA is operating income plus depreciation."
      estimated="Dette nette et rapports calculés par Orvane|Net debt and ratios computed by Orvane"
    >
      {(c) => {
        const count = Math.min(15, c.years.length);
        const last = c.years.length - 1;
        const x = labels(c, "years", count);
        const of = (key: string) => scaled(line(c, key, "years").slice(-count), 1e9);
        // Le dernier exercice qui publie un échéancier.
        const dated = c.years.findLastIndex((_, i) => at(c, "due2", "years", i) !== null);
        const due = DUE.map(([key]) => (dated < 0 ? null : billion(at(c, key, "years", dated))));
        const rows = Array.from({ length: count }, (_, k) => last - k).map((i): Cell[] => {
          const m = (key: string) => {
            const v = at(c, key, "years", i);
            return v === null ? null : v / 1e6;
          };
          const cost = share(at(c, "interest", "years", i), at(c, "debt", "years", i));
          return [
            x[i - (c.years.length - count)]!,
            ...["shortDebt", "longDebt", "liquid", "netDebt", "ebitda", "interest"].map(m),
            RATIOS.burden(c, i),
            RATIOS.cover(c, i),
            cost === null ? null : cost * 100,
          ];
        });
        const debt = recent(c, "debt");
        const near = recent(c, "shortDebt");
        return (
          <>
            <Line fixed>
              <Put
                block={facts(
                  `Derniers comptes, milliards de ${c.currency}|Latest accounts, billions of ${c.currency}`,
                  "Dette totale|Total debt:n2;dont à moins d'un an|of which within a year:n2;Trésorerie et placements|Cash and investments:n2;Dette nette|Net debt:n2;Dette nette / EBITDA|Net debt / EBITDA:n1;Intérêts couverts|Interest cover:n1;Trésorerie / dette courte|Cash / short-term debt:n1",
                )}
                data={{
                  type: "facts",
                  values: [
                    billion(debt),
                    billion(near),
                    billion(recent(c, "liquid")),
                    billion(recent(c, "netDebt")),
                    burdenNow(c),
                    coverNow(c),
                    share(recent(c, "liquid"), near),
                  ],
                }}
              />
            </Line>
            <Line weight={3}>
              <Put
                block={plot(
                  `Dette et trésorerie, milliards de ${c.currency}|Debt and cash, billions of ${c.currency}`,
                  "Dette|Debt;Trésorerie et placements|Cash and investments;Dette nette|Net debt",
                  { style: "bars", digits: 2 },
                )}
                data={{ type: "plot", x, values: [of("debt"), of("liquid"), of("netDebt")] }}
              />
              <Put
                block={plot(
                  dated < 0
                    ? "Remboursements : non publiés|Repayments: not published"
                    : `Remboursements prévus au ${date(c.years[dated])}, milliards|Repayments due as of ${date(c.years[dated])}, billions`,
                  "À rembourser|To repay",
                  { style: "bars", digits: 2 },
                )}
                data={
                  dated < 0 ? null : { type: "plot", x: DUE.map(([, name]) => name), values: [due] }
                }
              />
            </Line>
            <Line weight={3}>
              <Put
                block={{
                  ...table(
                    `Par exercice, millions de ${c.currency}|By fiscal year, millions of ${c.currency}`,
                    "Exercice|Year;Court terme|Short-term:n0;Long terme|Long-term:n0;Trésorerie|Cash:n0;Dette nette|Net debt:n0;EBITDA:n0;Intérêts|Interest:n0;Dette nette / EBITDA|Net debt / EBITDA:n1;Intérêts couverts|Interest cover:n1;Coût de la dette|Cost of debt:r1",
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
const burdenNow = (c: Company) => {
  const earned = recent(c, "ebitda");
  return earned === null || earned <= 0 ? null : share(recent(c, "netDebt"), earned);
};
const coverNow = (c: Company) => {
  const interest = recent(c, "interest");
  return interest === null || interest <= 0 ? null : share(recent(c, "operating"), interest);
};

/* ---------- Risque de défaut ---------- */

const QUESTIONS: Record<Check, Text> = {
  profit: "Le résultat net est positif|Net income is positive",
  cash: "L'exploitation rapporte de la trésorerie|Operations generate cash",
  returnUp: "Les actifs rapportent plus qu'un an avant|Assets earn more than a year ago",
  quality: "La trésorerie dépasse le résultat net|Cash exceeds net income",
  debtDown: "La dette longue pèse moins|Long-term debt weighs less",
  currentUp: "Les dettes courantes sont mieux couvertes|Current liabilities are better covered",
  noIssue: "Le nombre d'actions n'a pas augmenté|The share count has not grown",
  marginUp: "La marge brute s'améliore|Gross margin improves",
  turnoverUp: "Les ventes par actif progressent|Sales per asset improve",
};
const PARTS: readonly Text[] = [
  "Fonds de roulement / actifs|Working capital / assets",
  "Résultats accumulés / actifs|Retained earnings / assets",
  "Résultat opérationnel / actifs|Operating income / assets",
  "Capitaux propres / dettes|Equity / liabilities",
];
const zone = (z: number): Text =>
  z >= SAFE ? "Solide|Safe" : z >= DISTRESS ? "Incertaine|Grey" : "Détresse|Distress";

function Risk(props: PanelProps) {
  const desk = useDesk(props, OWN);
  const { tr } = desk;
  return (
    <CompanyFrame
      desk={desk}
      note="Score Z″ d'Altman : au-dessus de 2,6 la société est jugée solide, sous 1,1 en détresse. Neuf questions de Piotroski : 7 ou plus, les comptes s'améliorent. Ces règles ne valent ni pour les banques, ni pour les assurances, et ne prédisent rien à coup sûr.|Altman's Z″ score: above 2.6 the company is deemed safe, below 1.1 in distress. Piotroski's nine questions: 7 or more, accounts are improving. These rules do not fit banks or insurers, and predict nothing for certain."
      estimated="Scores calculés par Orvane sur les comptes publiés|Scores computed by Orvane on published accounts"
    >
      {(c) => {
        const last = c.years.length - 1;
        const count = Math.min(15, c.years.length);
        const all = c.years.map((_, i) => solidity(c, i));
        const now = all[last] ?? null;
        const checks = piotroski(c, last);
        const { passed, known } = score(checks);
        const x = labels(c, "years", count);
        const marks = c.years.map((_, i) => {
          const s = score(piotroski(c, i));
          return s.known < 7 ? null : s.passed;
        });
        return (
          <>
            <Line fixed>
              <Put
                block={facts(
                  `Exercice ${x.at(-1) ?? "–"}|Fiscal year ${x.at(-1) ?? "–"}`,
                  "Score Z″|Z″ score:n2;Zone:t;Questions de Piotroski|Piotroski's questions:t;Intérêts couverts|Interest cover:n1;Dette nette / EBITDA|Net debt / EBITDA:n1;Actifs / dettes courantes|Current ratio:n2",
                )}
                data={{
                  type: "facts",
                  values: [
                    now?.score ?? null,
                    now
                      ? tr(zone(now.score))
                      : tr("Pas de score pour cette activité|No score for this activity"),
                    known ? `${passed} / ${known}` : null,
                    RATIOS.cover(c, last),
                    RATIOS.burden(c, last),
                    RATIOS.current(c, last),
                  ],
                }}
              />
            </Line>
            <Line weight={3}>
              <Put
                block={plot(
                  "Score Z″ d'Altman et ses seuils|Altman's Z″ score and its thresholds",
                  "Score;Solide|Safe;Détresse|Distress",
                  { digits: 1, bridge: true },
                )}
                data={
                  all.some((z) => z !== null)
                    ? {
                        type: "plot",
                        x,
                        values: [
                          all.slice(-count).map((z) => z?.score ?? null),
                          x.map(() => SAFE),
                          x.map(() => DISTRESS),
                        ],
                      }
                    : null
                }
              />
              <Put
                block={plot(
                  "Questions de Piotroski réussies, sur neuf|Piotroski's questions passed, out of nine",
                  "Réussies|Passed",
                  { style: "bars", digits: 0 },
                )}
                data={{ type: "plot", x, values: [marks.slice(-count)] }}
              />
            </Line>
            <Line weight={3}>
              <Put
                block={table(
                  "Neuf questions, d'un exercice à l'autre|Nine questions, year on year",
                  "Question;Avant|Before:t;Dernier exercice|Last year:t",
                )}
                data={{
                  type: "table",
                  rows: CHECKS.map((k): Cell[] => {
                    const say = (v: boolean | null) =>
                      v === null ? "–" : tr(v ? "✓ oui|✓ yes" : "✗ non|✗ no");
                    const before = last > 0 ? piotroski(c, last - 1)[k] : null;
                    return [tr(QUESTIONS[k]), say(before), say(checks[k])];
                  }),
                }}
              />
              <Put
                block={table(
                  "Ce qui fait le score Z″|What makes the Z″ score",
                  "Rapport|Ratio;Avant|Before:n2;Dernier exercice|Last year:n2;Variation|Change:c2",
                )}
                data={{
                  type: "table",
                  rows: PARTS.map((name, i): Cell[] => {
                    const [a, b] = [all[last - 1]?.parts[i] ?? null, now?.parts[i] ?? null];
                    return [tr(name), a, b, a === null || b === null ? null : b - a];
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
    ...{ code: "DETTE", aliases: ["DDIS", "ECHEANCIER"], Panel: Debt },
    ...{ flush: true, company: true },
  },
  { ...{ code: "DEFAUT", aliases: ["DRSK"], Panel: Risk }, flush: true, company: true },
];
