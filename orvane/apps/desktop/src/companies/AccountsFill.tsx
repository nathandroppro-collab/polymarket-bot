import { useState } from "react";
import { tr } from "../screens/model";
import { formatTime } from "../format";
import { noon } from "../macro/math";
import type { Company } from "../macro/source";
import { useApp, useT } from "../state";
import { useCompany, usePrice } from "./chosen";
import { CompanyPick } from "./Pick";
import { usePriceLabel } from "./PriceEntry";

/** Ce qu'un calcul reprend des comptes ; `null` : absent, à saisir. */
export type Filled = Record<string, number | null>;

/** Remplit un calcul avec les comptes d'une société. Les champs restent modifiables. */
export function AccountsFill(props: {
  fill: (c: Company, price: number | null) => Filled;
  /** Nom de chaque champ, pour dire lesquels restent à saisir. */
  names: Record<string, string>;
  onFill: (values: Record<string, number>, ticker: string) => void;
}) {
  const t = useT();
  const settings = useApp((s) => s.settings);
  const { language } = settings;
  const { ticker, listed, company, source, share } = useCompany("");
  const { price } = usePrice(listed);
  const live = usePriceLabel(listed);
  const [missing, setMissing] = useState<string[]>([]);
  const last = company && (company.quarters.at(-1) ?? company.years.at(-1));
  const run = () => {
    if (!company || !listed) return;
    const values = props.fill(company, price?.value ?? null);
    // Une valeur inconnue revient à zéro : celle d'une autre société tromperait.
    const known = Object.entries(values).map(([k, v]) => [k, v ?? 0] as const);
    setMissing(Object.keys(values).filter((k) => values[k] === null));
    props.onFill(Object.fromEntries(known), listed.ticker);
  };
  return (
    <div className="fill">
      <CompanyPick
        label={tr("Société|Company", language)}
        value={ticker}
        onChange={(c) => share(c.ticker)}
      />
      <button className="toggle" disabled={!company} onClick={run}>
        {tr("Reprendre ses comptes|Use its accounts", language)}
      </button>
      {company && listed && last !== undefined ? (
        <>
          <span className="dim">
            {listed.name}, {tr("millions de|millions of", language)} {company.currency}
          </span>
          <span className="quality" data-quality="delayed">
            {t.quality.delayed} · SEC, EDGAR ·{" "}
            {formatTime(noon(last), { ...settings, timeZone: "UTC" }, "date")}
          </span>
          {live}
        </>
      ) : (
        <span className="dim">
          {source?.error
            ? tr("Source non connectée : SEC, EDGAR|Source not connected: SEC, EDGAR", language)
            : tr("Lecture des comptes…|Reading the accounts…", language)}
        </span>
      )}
      {missing.length > 0 && (
        <strong role="status">
          {tr("À saisir toi-même :|To type yourself:", language)}{" "}
          {missing.map((k) => tr(props.names[k] ?? k, language)).join(", ")}
        </strong>
      )}
    </div>
  );
}
