import { type ReactNode } from "react";
import { Frame, type Desk } from "../macro/Frame";
import type { Company, Source } from "../macro/source";
import type { Text } from "../screens/model";
import { Line } from "../screens/Screen";
import { useCompany } from "./chosen";
import { industryOf } from "./industries";
import type { Listed } from "./list";
import { CompanyPick } from "./Pick";

/** Symboles des actions ordinaires : ni préférentielles, ni autres titres de la société. */
const sharesOf = ({ ticker, others }: Listed) => [
  ticker,
  ...others.filter((o) => o.slice(0, 2) === ticker.slice(0, 2) && !/-P|-?(WS?|WT|UN?|R)$/.test(o)),
];

/** Réglages communs : `own`, la société propre au panneau ; vide, il suit les autres. */
export interface Own {
  own: string;
  tab?: number;
}

/** Écran d'une société : son choix, son identité, puis ce que l'écran en fait. */
export function CompanyFrame<T extends Own>(props: {
  desk: Desk<T>;
  tabs?: readonly Text[];
  controls?: ReactNode;
  note: Text;
  estimated?: Text;
  live?: ReactNode;
  others?: readonly Source[];
  children: (c: Company, listed: Listed) => ReactNode;
}) {
  const { desk } = props;
  const { tr, params, date, language } = desk;
  const change = desk.change as (c: Partial<Own>) => void;
  const { ticker, listed, source, company, ready, share } = useCompany(params.own);
  const last = company && (company.quarters.at(-1) ?? company.years.at(-1));
  const old = company?.years.at(-1);
  return (
    <Frame
      desk={{ ...desk, change }}
      {...(props.tabs && { tabs: props.tabs })}
      controls={
        <>
          <CompanyPick
            label={tr("Société|Company")}
            value={ticker}
            onChange={(c) => (params.own ? change({ own: c.ticker }) : share(c.ticker))}
          />
          <button
            className="toggle"
            aria-pressed={params.own !== ""}
            title={tr(
              "Garder cette société dans ce panneau, quoi que montrent les autres|Keep this company in this panel, whatever the others show",
            )}
            onClick={() => change({ own: params.own ? "" : ticker })}
          >
            {tr("Épingler|Pin")}
          </button>
          {props.controls}
        </>
      }
      sources={source ? [source, ...(props.others ?? [])] : []}
      needed={source ? [source] : []}
      note={props.note}
      {...(props.estimated && { estimated: props.estimated })}
      live={props.live}
      waiting={
        !listed ? (
          ready ? (
            <>
              <strong>{tr("Société inconnue|Unknown company")}</strong>
              <span>
                {tr(
                  `« ${ticker} » n'est pas dans la liste des sociétés déclarées à la SEC.|“${ticker}” is not in the list of companies registered with the SEC.`,
                )}
              </span>
            </>
          ) : (
            <span>{tr("Lecture…|Reading…")}</span>
          )
        ) : undefined
      }
    >
      {company && listed && (
        <>
          <Line fixed>
            <section className="identity">
              <h3>
                {listed.name} <b>{sharesOf(listed).join(", ")}</b>
              </h3>
              <span>
                {[
                  company.exchanges[0],
                  language === "fr"
                    ? (industryOf(listed.sic)?.name.split("|")[0] ?? company.activity)
                    : company.activity,
                  tr(
                    `comptes en ${company.currency || "–"}|accounts in ${company.currency || "–"}`,
                  ),
                  last !== undefined && tr(`au ${date(last)}|at ${date(last)}`),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                {old === undefined && (
                  <em>
                    {tr(" · aucun compte lisible par une machine|no machine-readable accounts")}
                  </em>
                )}
              </span>
            </section>
          </Line>
          {props.children(company, listed)}
        </>
      )}
    </Frame>
  );
}

/** Exercices ou trimestres. */
export function StepPick(props: {
  value: "years" | "quarters";
  onChange: (step: "years" | "quarters") => void;
  tr: (t: Text) => string;
}) {
  const names = { years: "Annuel|Yearly", quarters: "Trimestriel|Quarterly" } as const;
  return (
    <span className="segments" role="group" aria-label={props.tr("Période|Period")}>
      {(["years", "quarters"] as const).map((step) => (
        <button key={step} aria-pressed={step === props.value} onClick={() => props.onChange(step)}>
          {props.tr(names[step])}
        </button>
      ))}
    </span>
  );
}
