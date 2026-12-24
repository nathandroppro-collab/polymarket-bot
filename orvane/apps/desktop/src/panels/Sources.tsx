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
  source: Text;
  gives: Text;
  screens: string;
  rhythm: Text;
  terms: Text;
}
const FREE: Text = { fr: "Domaine public, source à citer", en: "Public domain, cite the source" };
const ASKED: Asked[] = [
  {
    source: same("Deribit"),
    gives: { fr: "Options sur Bitcoin et Ether", en: "Bitcoin and Ether options" },
    screens: "OPTIONS, VOL, GEX, FLUX, GRECS, SKEW, REALISE, DOULEUR, DISTRIB, OPTSCAN",
    rhythm: {
      fr: "Transactions et prix de référence en direct ; offres toutes les 15 s ; positions ouvertes avec 8 h de retard",
      en: "Live trades and mark prices; quotes every 15 s; open interest 8 h late",
    },
    terms: { fr: "Sans clé ; usage personnel", en: "No key; personal use" },
  },
  {
    source: { fr: "Binance, toutes les paires", en: "Binance, every pair" },
    gives: {
      fr: "Cours de toutes les paires au comptant, deux ans de clôtures, secteurs ; achats et ventes par heure",
      en: "Prices of every spot pair, two years of closes, sectors; buys and sells by hour",
    },
    screens:
      "LISTE, MONDE, INDICES, ACTIFS, CARTE, INFO, COMPARE, AMPLEUR, ROTATION, SCAN, SAISON, CORREL, CRYPTO, ARBITRAGE, AGREGE",
    rhythm: {
      fr: "Cours chaque seconde ; clôtures chaque jour, à minuit UTC",
      en: "Prices every second; closes every day, at midnight UTC",
    },
    terms: { fr: "Sans clé ; usage personnel", en: "No key; personal use" },
  },
  {
    source: same("OKX"),
    gives: {
      fr: "Environ 550 contrats perpétuels, cryptos, actions, or et pétrole compris : carnet de 400 niveaux, transactions, barres ; positions ouvertes, financement, achats et ventes, liquidations",
      en: "About 550 perpetual contracts, coins, shares, gold and oil included: 400-level book, trades, bars; open interest, funding, buys and sells, liquidations",
    },
    screens:
      "GRAPH, FLOW, HEAT, DOM, TAPE, CVD, PROFIL, SIGFLUX, LISTE, MONDE, ACTIFS, SCAN, INFO, COMPARE, METAUX, ENERGIE, MATIERES, CRYPTO, BASE, LIQUID, ARBITRAGE, AGREGE",
    rhythm: {
      fr: "Marché en direct ; cours toutes les 2 s ; statistiques chaque heure. Transactions passées : 250 000 par contrat au plus",
      en: "Live market; prices every 2 s; statistics hourly. Past trades: at most 250,000 per contract",
    },
    terms: {
      fr: "Sans clé ; usage personnel et non commercial, sans redistribution",
      en: "No key; personal, non-commercial use, no redistribution",
    },
  },
  {
    source: same("Hyperliquid"),
    gives: {
      fr: "Environ 320 contrats perpétuels, dont S&P 500, Nasdaq 100, Nikkei, or, pétrole, gaz, euro, livre et yen ; financement prévu chez Binance et Bybit",
      en: "About 320 perpetual contracts, S&P 500, Nasdaq 100, Nikkei, gold, oil, gas, euro, pound and yen included; predicted funding at Binance and Bybit",
    },
    screens:
      "GRAPH, FLOW, HEAT, DOM, TAPE, CVD, PROFIL, SIGFLUX, LISTE, MONDE, INDICES, ACTIFS, SCAN, INFO, COMPARE, METAUX, ENERGIE, MATIERES, CRYPTO, BASE",
    rhythm: {
      fr: "Marché en direct : 20 niveaux, puis des groupes de prix ; cours toutes les 5 s. Aucune transaction passée",
      en: "Live market: 20 levels, then grouped prices; prices every 5 s. No past trades",
    },
    terms: { fr: "Sans clé ; usage personnel", en: "No key; personal use" },
  },
  {
    source: same("Kraken, Kraken Futures"),
    gives: {
      fr: "Contrats perpétuels et datés, financement ; dix cryptos au comptant et leur carnet",
      en: "Perpetual and dated contracts, funding; ten spot coins and their books",
    },
    screens: "CRYPTO, BASE, ARBITRAGE, AGREGE",
    rhythm: { fr: "Toutes les 30 s", en: "Every 30 s" },
    terms: { fr: "Sans clé ; usage personnel", en: "No key; personal use" },
  },
  {
    source: same("Coinbase"),
    gives: {
      fr: "Dix cryptos au comptant et leur carnet ; clôtures du bitcoin par heure",
      en: "Ten spot coins and their books; hourly bitcoin closes",
    },
    screens: "ARBITRAGE, AGREGE",
    rhythm: { fr: "Toutes les 30 s ; clôtures chaque heure", en: "Every 30 s; closes hourly" },
    terms: { fr: "Sans clé ; usage personnel", en: "No key; personal use" },
  },
  {
    source: same("CoinGecko"),
    gives: {
      fr: "Capitalisation et offre en circulation des cryptomonnaies",
      en: "Market cap and circulating supply of coins",
    },
    screens: "CARTE, INFO, ACTIFS, SCAN, ROTATION",
    rhythm: { fr: "Toutes les heures", en: "Every hour" },
    terms: { fr: "Sans clé ; « Powered by CoinGecko »", en: "No key; “Powered by CoinGecko”" },
  },
  {
    source: same("Coin Metrics"),
    gives: {
      fr: "Réseaux Bitcoin depuis 2011 et Ethereum depuis 2015 : activité, frais, cours réalisé, avoirs et flux des plateformes",
      en: "Bitcoin network since 2011 and Ethereum since 2015: activity, fees, realised price, exchange holdings and flows",
    },
    screens: "ONCHAIN, SENTIMENT",
    rhythm: {
      fr: "Chaque matin pour la veille ; chiffres provisoires quelques jours",
      en: "Each morning for the day before; provisional for a few days",
    },
    terms: {
      fr: "CC BY-NC 4.0 : usage non commercial, source à citer",
      en: "CC BY-NC 4.0: non-commercial use, cite the source",
    },
  },
  {
    source: same("mempool.space"),
    gives: {
      fr: "Transactions bitcoin en attente, frais, difficulté, puissance de calcul et groupes de mineurs",
      en: "Waiting bitcoin transactions, fees, difficulty, hash rate and mining pools",
    },
    screens: "ONCHAIN",
    rhythm: { fr: "Chaque minute ; mineurs chaque heure", en: "Every minute; miners hourly" },
    terms: { fr: "Service public, sans clé", en: "Public service, no key" },
  },
  {
    source: same("DefiLlama"),
    gives: {
      fr: "Stablecoins, dépôts par réseau et par protocole, frais, bourses décentralisées et placements",
      en: "Stablecoins, deposits by chain and protocol, fees, decentralised exchanges and yields",
    },
    screens: "STABLES, DEFI, SENTIMENT",
    rhythm: { fr: "Toutes les heures ou les 3 h", en: "Every hour or every 3 h" },
    terms: { fr: "Sans clé ; source à citer", en: "No key; cite the source" },
  },
  {
    source: same("alternative.me"),
    gives: {
      fr: "Indice « peur et avidité » du marché crypto depuis février 2018",
      en: "Crypto fear and greed index since February 2018",
    },
    screens: "SENTIMENT",
    rhythm: { fr: "Une valeur par jour", en: "One value a day" },
    terms: {
      fr: "Sans clé ; source à citer à côté du chiffre",
      en: "No key; cite the source next to the figure",
    },
  },
  {
    source: { fr: "Réserve fédérale", en: "Federal Reserve" },
    gives: {
      fr: "Rendements du Trésor depuis 1962, cours des devises, bilan, masse monétaire, agenda, discours, communiqués et projections de ses membres",
      en: "Treasury yields since 1962, exchange rates, balance sheet, money supply, calendar, speeches, press releases and its members' projections",
    },
    screens:
      "TAUX, REELS, BANQUES, PROBAS, RECESSION, FX, CROISES, FORCEFX, PORTAGE, PARITES, SAISON, LIQUIDITE, CAL, DISCOURS, MACRO, SOUVERAINS, CONSENSUS, ACTU",
    rhythm: {
      fr: "Rendements chaque jour ouvré ; devises le lundi, pour la semaine écoulée ; bilan le jeudi ; monnaie chaque mois ; discours à leur parution",
      en: "Yields each business day; exchange rates on Mondays for the past week; balance sheet on Thursdays; money monthly; speeches as released",
    },
    terms: FREE,
  },
  {
    source: { fr: "Trésor américain", en: "US Treasury" },
    gives: { fr: "Courbes nominale et réelle", en: "Nominal and real yield curves" },
    screens: "TAUX, REELS",
    rhythm: { fr: "Chaque soir de séance", en: "Every trading evening" },
    terms: { fr: "Publication officielle, sans clé", en: "Official publication, no key" },
  },
  {
    source: { fr: "Trésor américain, Fiscal Data", en: "US Treasury, Fiscal Data" },
    gives: {
      fr: "Adjudications, dette fédérale et son taux moyen",
      en: "Auctions, federal debt and its average rate",
    },
    screens: "ADJUDICATIONS, CAL, MACRO",
    rhythm: {
      fr: "Dette chaque jour ouvré ; résultats d'adjudication avec plusieurs semaines de retard à la source",
      en: "Debt each business day; auction results several weeks late at the source",
    },
    terms: { fr: "Publication officielle, sans clé", en: "Official publication, no key" },
  },
  {
    source: { fr: "Fed de New York", en: "New York Fed" },
    gives: {
      fr: "SOFR, EFFR et autres taux au jour le jour, fourchette cible, prises en pension",
      en: "SOFR, EFFR and other overnight rates, target range, reverse repos",
    },
    screens: "MONETAIRE, BANQUES, LIQUIDITE, MACRO",
    rhythm: { fr: "Le matin suivant", en: "The next morning" },
    terms: {
      fr: "Source à citer ; sans garantie de la Fed de New York",
      en: "Cite the source; no warranty from the New York Fed",
    },
  },
  {
    source: same("Bureau of Labor Statistics"),
    gives: {
      fr: "Emploi, chômage, salaires et prix américains, poste par poste, sur dix ans",
      en: "US jobs, unemployment, earnings and prices, item by item, over ten years",
    },
    screens: "EMPLOI, INFLATION, RECESSION, CAL, MACRO",
    rhythm: {
      fr: "Chaque mois ; relu toutes les 12 h, car la source limite les demandes à 25 par jour",
      en: "Monthly; read every 12 h, as the source allows 25 requests a day",
    },
    terms: FREE,
  },
  {
    source: same("CFTC"),
    gives: {
      fr: "Positions des grands intervenants sur 42 contrats à terme",
      en: "Positions of large traders in 42 futures contracts",
    },
    screens: "COT, METAUX, ENERGIE, MATIERES, SENTIMENT",
    rhythm: {
      fr: "Deux rapports par semaine depuis décembre 2026, publiés quelques jours après",
      en: "Two reports a week since December 2026, published a few days later",
    },
    terms: FREE,
  },
  {
    source: {
      fr: "Banque des règlements internationaux",
      en: "Bank for International Settlements",
    },
    gives: {
      fr: "Taux directeurs, inflation, changes effectifs, logement, crédit, dette et bilans des banques centrales par pays",
      en: "Policy rates, inflation, effective exchange rates, housing, credit, debt and central bank assets by country",
    },
    screens:
      "BANQUES, INFLATION, PAYS, PROBAS, ENDETTEMENT, IMMOBILIER, LIQUIDITE, PORTAGE, PARITES, RECESSION, CAL, MACRO, GLOBE",
    rhythm: {
      fr: "Taux et changes chaque semaine ; prix et bilans chaque mois ; logement et crédit chaque trimestre",
      en: "Rates and exchange weekly; prices and assets monthly; housing and credit quarterly",
    },
    terms: { fr: "Usage libre, source à citer", en: "Free use, cite the source" },
  },
  {
    source: { fr: "Banque mondiale", en: "World Bank" },
    gives: {
      fr: "PIB, chômage, population, commerce et parités de chaque pays depuis 1990 ; croissance prévue",
      en: "GDP, unemployment, population, trade and parities of each country since 1990; growth forecasts",
    },
    screens: "PAYS, COMMERCE, EMPLOI, PARITES, ADJUDICATIONS, MACRO, GLOBE, CONSENSUS",
    rhythm: {
      fr: "Une valeur par an ; prévisions deux fois par an",
      en: "One value a year; forecasts twice a year",
    },
    terms: same("CC BY 4.0"),
  },
  {
    source: { fr: "Banque centrale européenne", en: "European Central Bank" },
    gives: {
      fr: "Projections de ses services, enquête auprès des prévisionnistes, taux à dix ans de onze pays, communiqués",
      en: "Staff projections, survey of forecasters, ten-year yields of eleven countries, press releases",
    },
    screens: "CONSENSUS, SOUVERAINS, ACTU",
    rhythm: {
      fr: "Projections et enquête chaque trimestre ; taux chaque mois",
      en: "Projections and survey quarterly; yields monthly",
    },
    terms: { fr: "Usage libre, source à citer", en: "Free use, cite the source" },
  },
  {
    source: {
      fr: "Bundesbank, Japon, Banque d'Angleterre, Banque du Canada",
      en: "Bundesbank, Japan, Bank of England, Bank of Canada",
    },
    gives: {
      fr: "Rendements quotidiens de leurs dettes d'État ; communiqués des deux dernières",
      en: "Daily yields of their government debt; press releases of the last two",
    },
    screens: "SOUVERAINS, ACTU",
    rhythm: { fr: "Chaque jour ouvré", en: "Each business day" },
    terms: {
      fr: "Source à citer ; les taux canadiens, pour consultation personnelle",
      en: "Cite the source; Canadian yields for personal reference only",
    },
  },
  {
    source: same("Cboe"),
    gives: {
      fr: "Clôtures de neuf indices de volatilité, dont le VIX, et du S&P 500 depuis 1990",
      en: "Closes of nine volatility indices, the VIX included, and of the S&P 500 since 1990",
    },
    screens: "VIX",
    rhythm: { fr: "Chaque soir de séance", en: "Every trading evening" },
    terms: {
      fr: "Usage personnel et non commercial",
      en: "Personal, non-commercial use",
    },
  },
  {
    source: same("FINRA"),
    gives: {
      fr: "Positions vendeuses de chaque titre américain, et volume vendu à découvert hors bourse",
      en: "Short positions in every US stock, and off-exchange short volume",
    },
    screens: "DECOUVERT",
    rhythm: {
      fr: "Deux relevés par mois, que tu télécharges et ajoutes toi-même",
      en: "Two reports a month, which you download and add yourself",
    },
    terms: {
      fr: "Usage personnel ; interdit aux programmes de les prendre",
      en: "Personal use; programs may not collect them",
    },
  },
  {
    source: same("EIA"),
    gives: {
      fr: "Stocks, production et demande de pétrole aux États-Unis ; gaz en stock depuis 2010",
      en: "US oil inventories, production and demand; gas in storage since 2010",
    },
    screens: "STOCKS",
    rhythm: {
      fr: "Pétrole le mercredi, gaz le jeudi ; relu chaque heure",
      en: "Oil on Wednesdays, gas on Thursdays; read hourly",
    },
    terms: FREE,
  },
  {
    source: same("Energy-Charts.info"),
    gives: {
      fr: "Prix de gros de l'électricité dans treize zones européennes, production par filière",
      en: "Wholesale power prices in thirteen European zones, generation by source",
    },
    screens: "ELECTRICITE",
    rhythm: {
      fr: "Prix du lendemain vers 13 h ; production chaque heure ; deux demandes par minute au plus",
      en: "Next day's prices around 13:00; generation hourly; two requests a minute at most",
    },
    terms: {
      fr: "CC BY 4.0 pour la plupart des zones, usage privé pour les autres",
      en: "CC BY 4.0 for most zones, private use for the others",
    },
  },
  {
    source: same("USDA"),
    gives: {
      fr: "Bilan mondial de neuf récoltes depuis 2000, et leurs producteurs",
      en: "World balance of nine crops since 2000, and their producers",
    },
    screens: "AGRI",
    rhythm: { fr: "Une révision par mois", en: "One revision a month" },
    terms: FREE,
  },
  {
    source: same("NOAA, Open-Meteo"),
    gives: {
      fr: "Degrés-jours de chauffage et de climatisation aux États-Unis ; températures et pluies de douze lieux",
      en: "US heating and cooling degree days; temperature and rain in twelve places",
    },
    screens: "METEO",
    rhythm: {
      fr: "Degrés-jours chaque semaine ; prévisions toutes les 3 h",
      en: "Degree days weekly; forecasts every 3 h",
    },
    terms: {
      fr: "NOAA : domaine public. Open-Meteo : CC BY 4.0, non commercial",
      en: "NOAA: public domain. Open-Meteo: CC BY 4.0, non-commercial",
    },
  },
  {
    source: same("SEC, EDGAR"),
    gives: {
      fr: "Comptes, dépôts et événements de 5 944 sociétés cotées aux États-Unis, sur vingt ans ; toutes comparées d'un coup sur six ans",
      en: "Accounts, filings and events of 5,944 companies listed in the United States, over twenty years; all compared at once over six",
    },
    screens:
      "FUND, RATIOS, PAIRS, RESULTATS, DIVIDENDES, RACHATS, DETTE, DEFAUT, DOCS, EVENTS, SECTORIEL, ACTSCAN, CALRES, VALO, CMPC, SANTE",
    rhythm: {
      fr: "Une société : toutes les 6 h ; toutes ensemble : une fois par jour",
      en: "One company: every 6 h; all together: once a day",
    },
    terms: {
      fr: "Domaine public ; adresse de contact demandée, à saisir dans REGLAGES",
      en: "Public domain; contact address requested, to type in REGLAGES",
    },
  },
  {
    source: same("Polymarket"),
    gives: {
      fr: "Paris sur les taux, l'économie, la finance et la politique : l'avis de ses utilisateurs, pas une prévision officielle",
      en: "Bets on rates, the economy, finance and politics: its users' opinion, not an official forecast",
    },
    screens: "PREVISIONS, PROBAS, BANQUES, CAL",
    rhythm: { fr: "Chaque minute", en: "Every minute" },
    terms: { fr: "Sans clé ; usage personnel", en: "No key; personal use" },
  },
];

/** Sources prévues par la section 4 de SPEC.md, pas encore connectées. */
const ROWS: Row[] = [
  {
    market: same("Binance Futures, Bybit"),
    free: { fr: "Leurs API publiques", en: "Their public APIs" },
    pro: { fr: "Historique L2/L3", en: "L2/L3 history" },
    limit: {
      fr: "Refusent les adresses américaines, dont celle des essais : à brancher depuis ton ordinateur",
      en: "Refuse US addresses, the test server's included: to connect from your own computer",
    },
    phase: 4,
  },
  {
    market: { fr: "Futures officiels : CME, ICE, Eurex", en: "Official futures: CME, ICE, Eurex" },
    free: {
      fr: "Aucune en direct ; les contrats perpétuels d'OKX et d'Hyperliquid suivent leurs cours",
      en: "None live; perpetual contracts of OKX and Hyperliquid follow their prices",
    },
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
      fr: "FRED (clé gratuite), Eurostat",
      en: "FRED (free key), Eurostat",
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
    market: { fr: "Agences de presse", en: "News agencies" },
    free: {
      fr: "Aucune ; les annonces officielles sont dans ACTU",
      en: "None; official announcements are in ACTU",
    },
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
      [
        m.bookSynced ? s.synced(n(m.bookLevels)) : s.waiting,
        ...(m.recorded ? [] : [s.unrecorded]),
      ].join(", "),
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
            <tr key={r.source.en}>
              <th scope="row">{r.source[language]}</th>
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
