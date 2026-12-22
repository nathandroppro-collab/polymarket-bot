import type { ReactNode } from "react";
import { formatNumber, formatTime } from "../format";
import { SOURCE_NAME, useStatus } from "../market/status";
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

/** Sources interrogées seulement quand un écran les demande. */
interface Asked {
  source: string;
  gives: Text;
  screens: string;
  rhythm: Text;
  terms: Text;
}
const ASKED: Asked[] = [
  {
    source: "Deribit",
    gives: { fr: "Options sur Bitcoin et Ether", en: "Bitcoin and Ether options" },
    screens: "OPTIONS, VOL, GEX, FLUX, GRECS, SKEW, REALISE, DOULEUR, DISTRIB, OPTSCAN",
    rhythm: {
      fr: "Transactions et prix de référence en direct ; offres toutes les 15 s ; positions ouvertes avec 8 h de retard",
      en: "Live trades and mark prices; quotes every 15 s; open interest 8 h late",
    },
    terms: { fr: "Sans clé ; usage personnel", en: "No key; personal use" },
  },
];

/** Sources prévues par la section 4 de SPEC.md, pas encore connectées. */
const ROWS: Row[] = [
  {
    market: { fr: "Autres bourses crypto", en: "Other crypto exchanges" },
    free: same("Bybit, OKX, Coinbase, Hyperliquid"),
    pro: { fr: "Historique L2/L3", en: "L2/L3 history" },
    limit: {
      fr: "L'historique du carnet doit être enregistré ou acheté",
      en: "Order book history must be recorded or bought",
    },
    phase: 2,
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

function Open() {
  const t = useT();
  const s = t.sources;
  const settings = useApp((state) => state.settings);
  const status = useStatus((state) => state.status);
  if (!status) return <p className="dim">{s.none}</p>;
  const n = (value: number | null, digits = 0) =>
    value === null ? "—" : formatNumber(value, settings, digits);
  const lines: [string, ReactNode][] = [
    [
      s.state,
      <span key="state" className={status.connection === "interrupted" ? "alert" : ""}>
        {t.connection[status.connection]}, {s.since(formatTime(status.sinceMs, settings))}
        {status.reason && ` : ${status.reason}`}
      </span>,
    ],
    [s.rate, n(status.messagesPerSecond, 1)],
    [s.delay, `${n(status.delayP50Ms)} / ${n(status.delayP95Ms)} ms`],
    [s.interruptions, n(status.interruptions)],
    [s.lost, s.lostValue(n(status.lostTrades), n(status.lostBookUpdates))],
    ...status.markets.map((m): [string, ReactNode] => [
      m.symbol,
      m.bookSynced ? s.synced(n(m.bookLevels)) : s.waiting,
    ]),
    [s.gives, s.givesValue],
    [s.cost, s.free0],
  ];
  return (
    <>
      <table className="facts">
        <caption>
          {s.connected} : {SOURCE_NAME}
        </caption>
        <tbody>
          {lines.map(([label, value]) => (
            <tr key={label}>
              <td className="dim">{label}</td>
              <td className="value">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {status.losses.length > 0 && (
        <table className="facts">
          <caption>{s.lastLosses}</caption>
          <tbody>
            {status.losses.slice(0, 20).map((l, i) => (
              <tr key={i}>
                <td>{formatTime(l.atMs, settings, "full")}</td>
                <td>
                  {l.symbol} : {n(l.missing)} ({s[l.stream]})
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="dim">{s.delayNote}</p>
    </>
  );
}

function Panel() {
  const t = useT();
  const language = useApp((s) => s.settings.language);
  const s = t.sources;
  return (
    <>
      <Open />
      <table>
        <caption>{s.asked}</caption>
        <thead>
          <tr>
            <th>{s.source}</th>
            <th>{s.provides}</th>
            <th>{s.rhythm}</th>
            <th>{s.gives}</th>
            <th>{s.terms}</th>
          </tr>
        </thead>
        <tbody>
          {ASKED.map((r) => (
            <tr key={r.source}>
              <th scope="row">{r.source}</th>
              <td>{r.gives[language]}</td>
              <td>{r.rhythm[language]}</td>
              <td>{r.screens}</td>
              <td className="dim">{r.terms[language]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table>
        <caption>{s.planned}</caption>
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
