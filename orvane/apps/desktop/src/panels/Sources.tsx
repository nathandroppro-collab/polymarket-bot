import type { PanelModule } from "../modules";
import { useApp, useT } from "../state";

type Text = { fr: string; en: string };
interface Row {
  market: Text;
  free: Text;
  pro: Text;
  limit: Text;
  phase: number;
}
const same = (s: string): Text => ({ fr: s, en: s });

/** Sources prévues par la section 4 de SPEC.md. Aucune n'est connectée. */
const ROWS: Row[] = [
  {
    market: same("Crypto"),
    free: same("Binance, Bybit, OKX, Coinbase, Hyperliquid"),
    pro: { fr: "Historique L2/L3", en: "L2/L3 history" },
    limit: {
      fr: "L'historique du carnet doit être enregistré ou acheté",
      en: "Order book history must be recorded or bought",
    },
    phase: 1,
  },
  {
    market: { fr: "Futures, or, énergie, indices", en: "Futures, gold, energy, indices" },
    free: { fr: "Données différées", en: "Delayed data" },
    pro: same("Databento, Rithmic, dxFeed, CQG"),
    limit: {
      fr: "Le L3 dépend de l'offre et de la licence",
      en: "L3 depends on the plan and licence",
    },
    phase: 4,
  },
  {
    market: same("Forex"),
    free: same("Twelve Data, MetaTrader 5"),
    pro: { fr: "Courtier ou agrégateur", en: "Broker or aggregator" },
    limit: {
      fr: "Ni carnet ni volume mondial centralisé",
      en: "No centralised global book or volume",
    },
    phase: 4,
  },
  {
    market: { fr: "Actions et ETF", en: "Stocks and ETFs" },
    free: { fr: "API à offre gratuite", en: "API with a free plan" },
    pro: same("Databento, Polygon/Massive, Interactive Brokers"),
    limit: {
      fr: "Une seule bourse ne représente pas tout le volume",
      en: "One exchange does not represent all volume",
    },
    phase: 4,
  },
  {
    market: { fr: "Options crypto", en: "Crypto options" },
    free: same("Deribit"),
    pro: { fr: "Historique L2/L3", en: "L2/L3 history" },
    limit: {
      fr: "Liquidité concentrée sur BTC et ETH",
      en: "Liquidity concentrated on BTC and ETH",
    },
    phase: 6,
  },
  {
    market: { fr: "Options US", en: "US options" },
    free: { fr: "Données différées", en: "Delayed data" },
    pro: same("OPRA, Cboe"),
    limit: {
      fr: "Le sens d'une transaction est généralement déduit",
      en: "Trade direction is usually inferred",
    },
    phase: 6,
  },
  {
    market: same("Macro"),
    free: {
      fr: "FRED, BCE, Eurostat, Banque mondiale, BLS, EIA",
      en: "FRED, ECB, Eurostat, World Bank, BLS, EIA",
    },
    pro: { fr: "Fournisseur de consensus", en: "Consensus provider" },
    limit: { fr: "Le consensus est souvent payant", en: "Consensus is often paid" },
    phase: 7,
  },
  {
    market: { fr: "Entreprises", en: "Companies" },
    free: same("SEC EDGAR"),
    pro: { fr: "Fournisseur de fondamentaux", en: "Fundamentals provider" },
    limit: {
      fr: "Couverture hors États-Unis limitée",
      en: "Limited coverage outside the United States",
    },
    phase: 7,
  },
  {
    market: { fr: "Positionnement", en: "Positioning" },
    free: { fr: "Rapports COT de la CFTC", en: "CFTC COT reports" },
    pro: same("—"),
    limit: { fr: "Hebdomadaire, publié avec retard", en: "Weekly, published late" },
    phase: 7,
  },
  {
    market: { fr: "Actualités", en: "News" },
    free: { fr: "Flux RSS officiels, banques centrales", en: "Official RSS feeds, central banks" },
    pro: { fr: "Fil d'actualité sous licence", en: "Licensed news feed" },
    limit: { fr: "Pas de texte intégral sans licence", en: "No full text without a licence" },
    phase: 7,
  },
];

function Panel() {
  const t = useT();
  const language = useApp((s) => s.settings.language);
  const s = t.sources;
  return (
    <>
      <p>
        <strong>{s.none}</strong> {s.none2}
      </p>
      <table>
        <thead>
          <tr>
            <th>{s.market}</th>
            <th>{s.state}</th>
            <th className="num">{s.phase}</th>
            <th>{s.free}</th>
            <th>{s.pro}</th>
            <th>{s.limit}</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.market.en}>
              <th scope="row">{r.market[language]}</th>
              <td className="dim nowrap">{s.off}</td>
              <td className="num">{r.phase}</td>
              <td>{r.free[language]}</td>
              <td>{r.pro[language]}</td>
              <td className="dim">{r.limit[language]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export const module: PanelModule = { code: "SOURCES", aliases: ["DATA"], Panel };
