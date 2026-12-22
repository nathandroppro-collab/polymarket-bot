import {
  facts,
  matrix,
  news,
  plot,
  row,
  scatter,
  tab,
  table,
  tree,
  type Screen,
  type Tab,
} from "./model";

const MOVES =
  "Dernier|Last:n2@500;Var. %|Chg %:p2;Semaine|Week:p2@3;Mois|Month:p2@5;Année|YTD:p1@14;30 jours|30 days:spark";
const COUNTRIES =
  "États-Unis|United States;Zone euro|Euro area;Allemagne|Germany;France;Italie|Italy;Royaume-Uni|United Kingdom;Japon|Japan;Chine|China;Canada;Suisse|Switzerland;Australie|Australia;Inde|India;Brésil|Brazil";
const SHORT = "États-Unis|United States;Zone euro|Euro area;Royaume-Uni|United Kingdom;Japon|Japan";
const G10 = "USD;EUR;GBP;JPY;CHF;AUD;CAD;NZD;SEK;NOK";
const MONTHS = "Jan;Fév|Feb;Mar;Avr|Apr;Mai|May;Juin|Jun;Juil|Jul;Août|Aug;Sep;Oct;Nov;Déc|Dec";
const YEARS = "2019;2020;2021;2022;2023;2024;2025";
const TENORS = "1S|1W;1M;2M;3M;6M;9M;1A|1Y;2A|2Y;3A|3Y;5A|5Y";
const MATURITIES = "3M;6M;1A|1Y;2A|2Y;3A|3Y;5A|5Y;7A|7Y;10A|10Y;20A|20Y;30A|30Y";
const STRIKES = "−20 %;−15 %;−10 %;−5 %;0 %;+5 %;+10 %;+15 %;+20 %";
const SECTORS =
  "Technologie|Technology;Santé|Health care;Finance|Financials;Consommation|Consumer;Industrie|Industrials;Énergie|Energy;Communication|Communication;Services publics|Utilities;Immobilier|Real estate;Matériaux|Materials";
const COINS = "BTC;ETH;SOL;BNB;XRP;ADA;AVAX;LINK;DOGE;TON";
const VENUES = "Binance;Coinbase;Kraken;Bybit;OKX;Bitstamp";
const RATINGS = "AAA;AA;A;BBB;BB;B;CCC";
const FACTORS =
  "Marché|Market;Taille|Size;Valeur|Value;Qualité|Quality;Momentum;Faible volatilité|Low volatility";

const EQUITY = "Fournisseur de cours d'actions et d'indices|Equity and index price provider";
const FUTURES =
  "Fournisseur de futures : Databento ou courtier|Futures provider: Databento or broker";
const CHAINS =
  "Chaînes d'options : Deribit (public), puis OPRA sous licence|Option chains: Deribit (public), then licensed OPRA";
const EDGAR = "SEC EDGAR (public)";
const STATS =
  "FRED, Eurostat, OCDE, Banque mondiale (publics)|FRED, Eurostat, OECD, World Bank (public)";
const BONDS =
  "Prix obligataires sous licence ; TRACE retardé en option|Licensed bond prices; delayed TRACE optional";

const screen = (
  code: string,
  aliases: string,
  phase: number,
  needs: string,
  ...tabs: Tab[]
): Screen => ({
  code,
  aliases: aliases.split(" ").filter(Boolean),
  needs,
  phase,
  tabs,
});
const noted = (s: Screen, note: string): Screen => ({ ...s, note });

export const MORE_SCREENS: readonly Screen[] = [
  // Marchés
  screen(
    "INDICES",
    "WEI BOURSES",
    7,
    EQUITY,
    tab(
      "Monde|World",
      row(
        3,
        table(
          "Amériques|Americas",
          `Indice|Index;${MOVES}`,
          "S&P 500;Nasdaq 100;Dow Jones;Russell 2000;TSX;Bovespa;IPC Mexique|Mexico IPC",
        ),
        table(
          "Europe",
          `Indice|Index;${MOVES}`,
          "Euro Stoxx 50;DAX;CAC 40;FTSE 100;FTSE MIB;IBEX 35;SMI",
        ),
      ),
      row(
        3,
        table(
          "Asie-Pacifique|Asia-Pacific",
          `Indice|Index;${MOVES}`,
          "Nikkei 225;Topix;Hang Seng;CSI 300;Kospi;Nifty 50;ASX 200",
        ),
        plot(
          "Année en cours, base 100|Year to date, base 100",
          "S&P 500;Euro Stoxx 50;Nikkei 225;Hang Seng",
          { around: 100 },
        ),
      ),
    ),
  ),
  screen(
    "ACTIFS",
    "MOST MOVERS HAUSSES BAISSES",
    4,
    "Statistiques 24 h de Binance (public), puis actions|Binance 24h statistics (public), then equities",
    tab(
      "Classements|Rankings",
      row(
        1,
        table(
          "Hausses|Gainers",
          "Symbole|Symbol;Var. %|Chg %:p2@9;Dernier|Last:n2@90;Volume:n0@90000;Séance|Session:spark",
          14,
        ),
        table(
          "Baisses|Losers",
          "Symbole|Symbol;Var. %|Chg %:p2@9;Dernier|Last:n2@90;Volume:n0@90000;Séance|Session:spark",
          14,
        ),
      ),
      row(
        1,
        table(
          "Volume inhabituel|Unusual volume",
          "Symbole|Symbol;Volume relatif|Relative volume:n1@4;Var. %|Chg %:p2;Volume:n0@90000",
          14,
        ),
        table(
          "Plus hauts et plus bas sur un an|One-year highs and lows",
          "Symbole|Symbol;Niveau|Level:t@Plus haut,Plus bas;Dernier|Last:n2@90;Heure|Time:time",
          14,
        ),
      ),
    ),
  ),
  screen(
    "COMPARE",
    "COMP PERFORMANCE",
    4,
    "Historique multi-actifs|Multi-asset history",
    tab(
      "Rendement|Return",
      row(
        3,
        plot(
          "Rendement cumulé, base 100|Cumulative return, base 100",
          "BTC;S&P 500;Or|Gold;Obligations US|US bonds",
          { around: 100 },
        ),
      ),
      row(
        2,
        table(
          "Bilan|Summary",
          "Actif|Asset;1 mois|1 month:p1@4;3 mois|3 months:p1@8;1 an|1 year:p1@20;3 ans par an|3-year annualised:p1@12;Volatilité|Volatility:r1@20;Sharpe:n2@1;Perte max.|Max drawdown:c1@20",
          "BTC;S&P 500;Or|Gold;Obligations US|US bonds",
        ),
        scatter(
          "Rendement et risque|Return and risk",
          "Volatilité, %|Volatility, %",
          "Rendement annuel, %|Annual return, %",
          "BTC;ETH;S&P 500;Nasdaq;Or|Gold;Obligations US|US bonds;Pétrole|Oil;Dollar",
          30,
        ),
      ),
    ),
  ),
  screen(
    "AMPLEUR",
    "BREADTH",
    7,
    EQUITY,
    tab(
      "Ampleur|Breadth",
      row(
        1,
        facts(
          "Séance|Session",
          "En hausse|Advancing:n0@1800;En baisse|Declining:n0@1300;Volume en hausse|Up volume:part;Plus hauts 52 s|52w highs:n0@120;Plus bas 52 s|52w lows:n0@40;Au-dessus de la moyenne 50 j|Above 50-day average:part;Au-dessus de la moyenne 200 j|Above 200-day average:part;TRIN:n2@1",
        ),
      ),
      row(
        3,
        plot("Ligne avances-déclins|Advance-decline line", "NYSE;Nasdaq", { around: 100 }),
        plot(
          "Nouveaux plus hauts et plus bas|New highs and lows",
          "Plus hauts|Highs;Plus bas|Lows",
          { style: "bars", around: 120, digits: 0, opposite: true },
        ),
      ),
      row(
        3,
        matrix(
          "Part des titres au-dessus de la moyenne 50 jours, %|Share of stocks above the 50-day average, %",
          SECTORS,
          MONTHS,
          { scale: "plain", around: 55, digits: 0 },
        ),
      ),
    ),
  ),
  screen(
    "ROTATION",
    "RRG SECTEURS",
    5,
    EQUITY,
    tab(
      "Secteurs|Sectors",
      row(
        3,
        [
          scatter(
            "Force relative et élan|Relative strength and momentum",
            "Force relative|Relative strength",
            "Élan|Momentum",
            SECTORS,
            2,
          ),
          3,
        ],
        [
          table(
            "Classement|Ranking",
            "Secteur|Sector;Force|Strength:n1@100;Élan|Momentum:c1@2;Quadrant:t@En tête,Ralentit,En retard,S'améliore;12 semaines|12 weeks:spark",
            SECTORS,
          ),
          3,
        ],
      ),
      row(
        2,
        plot("Cycliques contre défensives|Cyclicals versus defensives", "Rapport|Ratio", {
          style: "area",
          around: 1,
          digits: 2,
        }),
      ),
    ),
  ),
  screen(
    "SAISON",
    "SEAG SEASONALITY",
    5,
    "Historique long de chaque instrument|Long history for each instrument",
    tab(
      "Mois|Months",
      row(
        2,
        plot("Rendement moyen par mois|Average return by month", "Rendement|Return", {
          style: "bars",
          x: MONTHS,
          around: 2,
          unit: "%",
        }),
      ),
      row(
        3,
        matrix("Rendement mensuel, %|Monthly return, %", YEARS, MONTHS, { around: 5, digits: 1 }),
      ),
      row(
        1,
        table(
          "Régularité|Consistency",
          `Mesure|Measure;${MONTHS.split(";")
            .map((m) => `${m}:part`)
            .join(";")}`,
          "Mois en hausse|Positive months",
        ),
      ),
    ),
    tab(
      "Semaine et heure|Week and hour",
      row(
        1,
        matrix(
          "Rendement moyen, points de base|Average return, basis points",
          "Lundi|Monday;Mardi|Tuesday;Mercredi|Wednesday;Jeudi|Thursday;Vendredi|Friday;Samedi|Saturday;Dimanche|Sunday",
          "0 h;2 h;4 h;6 h;8 h;10 h;12 h;14 h;16 h;18 h;20 h;22 h",
          { around: 6, digits: 1 },
        ),
      ),
    ),
  ),
  screen(
    "SENTIMENT",
    "HUMEUR FEAR",
    7,
    "Cboe, AAII et indices de volatilité (publics, différés)|Cboe, AAII and volatility indices (public, delayed)",
    tab(
      "Humeur|Mood",
      row(
        1,
        facts(
          "Jauges|Gauges",
          "Indice composite|Composite index:n0@50;Put / call:n2@1;VIX:n1@17;Haussiers AAII|AAII bulls:part;Baissiers AAII|AAII bears:part;Prime de risque crédit|Credit risk premium:n0@320;Demande de refuge|Safe-haven demand:c1@2",
        ),
      ),
      row(
        3,
        plot("Indice composite|Composite index", "Indice|Index", {
          style: "area",
          around: 50,
          digits: 0,
        }),
        plot("Rapport put / call|Put / call ratio", "Actions|Equity;Indices|Index", {
          around: 1,
          digits: 2,
        }),
      ),
    ),
  ),
  screen(
    "PREVISIONS",
    "PREDICT POLYMARKET",
    7,
    "API publique de Polymarket, lecture seule|Polymarket public API, read only",
    tab(
      "Marchés prédictifs|Prediction markets",
      row(
        3,
        table(
          "Questions",
          "Question:t@Question de test A,Question de test B;Probabilité|Probability:part;Var. 24 h|24h chg:c1@4;Volume:n0@900000;Liquidité|Liquidity:n0@90000;Échéance|Expiry:date;30 jours|30 days:spark",
          16,
        ),
      ),
      row(
        2,
        plot("Probabilité dans le temps|Probability over time", "Oui|Yes", {
          style: "area",
          around: 50,
          unit: "%",
        }),
      ),
    ),
  ),

  // Crypto
  screen(
    "LIQUID",
    "LIQUIDATIONS",
    4,
    "Flux publics de liquidation : Binance, Bybit, OKX|Public liquidation streams: Binance, Bybit, OKX",
    tab(
      "Liquidations",
      row(
        1,
        facts(
          "24 heures|24 hours",
          "Longs liquidés, M$|Longs liquidated, $M:n1@120;Shorts liquidés, M$|Shorts liquidated, $M:n1@90;Plus grosse, M$|Largest, $M:n1@8;Comptes|Accounts:n0@60000",
        ),
      ),
      row(
        3,
        plot("Par heure, M$|By hour, $M", "Shorts;Longs", {
          style: "bars",
          opposite: true,
          around: 9,
        }),
      ),
      row(
        3,
        table(
          "Dernières|Latest",
          "Heure|Time:time;Place|Venue:t@Binance,Bybit,OKX;Symbole|Symbol:t@BTC,ETH,SOL;Côté|Side:t@Long,Short;Prix|Price:n1@98000;Montant|Amount:n0@90000",
          16,
        ),
        table(
          "Par actif|By asset",
          "Actif|Asset;Longs, M$|Longs, $M:n1@20;Shorts, M$|Shorts, $M:n1@16;Part|Share:part",
          COINS,
        ),
      ),
    ),
  ),
  screen(
    "BASE",
    "BASIS",
    4,
    "Futures datés et perpétuels des plateformes (publics)|Dated futures and perpetuals from venues (public)",
    tab(
      "Base|Basis",
      row(
        2,
        plot("Base annualisée par échéance|Annualised basis by expiry", "BTC;ETH", {
          x: "Perp;1S|1W;1M;3M;6M;9M",
          around: 8,
          digits: 1,
          unit: "%",
        }),
        plot("Base à trois mois|Three-month basis", "BTC;ETH", { around: 8, unit: "%" }),
      ),
      row(
        2,
        matrix("Financement annualisé, %|Annualised funding, %", COINS, VENUES, {
          around: 14,
          digits: 1,
        }),
      ),
    ),
  ),
  screen(
    "ARBITRAGE",
    "ECARTS",
    4,
    "Carnets de plusieurs plateformes (publics)|Order books from several venues (public)",
    tab(
      "Écarts|Spreads",
      row(
        2,
        matrix("Écart de prix, points de base|Price gap, basis points", VENUES, VENUES, {
          around: 4,
          digits: 1,
        }),
        table(
          "Meilleurs écarts|Best spreads",
          "Actif|Asset:t@BTC,ETH,SOL;Acheter sur|Buy on:t@Kraken,OKX;Vendre sur|Sell on:t@Binance,Coinbase;Brut, pb|Gross, bp:n1@8;Après frais|After fees:c1@3;Quantité|Size:n2@2",
          10,
        ),
      ),
      row(
        2,
        plot("Prime Coinbase, points de base|Coinbase premium, basis points", "Prime|Premium", {
          style: "bars",
          around: 4,
        }),
      ),
    ),
  ),
  screen(
    "ONCHAIN",
    "RESEAU GLASSNODE",
    4,
    "Nœuds et explorateurs publics ; Glassnode en option|Public nodes and explorers; Glassnode optional",
    tab(
      "Bitcoin",
      row(
        1,
        facts(
          "Réseau|Network",
          "Adresses actives|Active addresses:n0@800000;Transactions:n0@400000;Frais, sat/vB|Fees, sat/vB:n0@12;Puissance, EH/s|Hash rate, EH/s:n0@700;MVRV:n2@2;Offre immobile un an|Supply unmoved for a year:part;Prochain ajustement|Next adjustment:c1@3",
        ),
      ),
      row(
        3,
        plot("Flux nets vers les plateformes, BTC|Net exchange flows, BTC", "Flux|Flow", {
          style: "bars",
          around: 6000,
          digits: 0,
        }),
        plot(
          "Prix réalisé et prix de marché|Realised and market price",
          "Marché|Market;Réalisé|Realised",
          { around: 90000, digits: 0 },
        ),
      ),
      row(
        2,
        table(
          "Grands transferts|Large transfers",
          "Heure|Time:time;Montant, BTC|Amount, BTC:n0@900;De|From:t@Inconnu,Plateforme;Vers|To:t@Plateforme,Inconnu",
          10,
        ),
      ),
    ),
  ),
  screen(
    "STABLES",
    "STABLECOINS",
    4,
    "DefiLlama (public)",
    tab(
      "Offre|Supply",
      row(
        3,
        plot("Capitalisation, Md$|Market cap, $bn", "USDT;USDC;DAI;Autres|Other", {
          style: "stack",
          x: YEARS,
          around: 60,
          digits: 0,
        }),
        table(
          "Émetteurs|Issuers",
          "Jeton|Token;Capitalisation, Md$|Market cap, $bn:n1@60;7 jours|7 days:p2@1;30 jours|30 days:p2@3;Écart au dollar, pb|Peg gap, bp:c1@3;Réseau principal|Main chain:t@Ethereum,Tron",
          "USDT;USDC;DAI;USDe;FDUSD;PYUSD",
        ),
      ),
    ),
  ),
  screen(
    "DEFI",
    "TVL PROTOCOLES",
    4,
    "DefiLlama (public)",
    tab(
      "Protocoles|Protocols",
      row(
        3,
        table(
          "Classement|Ranking",
          "Protocole|Protocol:t@Protocole A,Protocole B;Réseau|Chain:t@Ethereum,Solana,Base;Dépôts, Md$|TVL, $bn:n1@9;7 jours|7 days:p1@5;Frais 24 h, M$|24h fees, $M:n1@2;Rendement|Yield:r1@5",
          14,
        ),
        tree("Dépôts par réseau|TVL by chain", "Ethereum;Solana;Tron;BNB;Base;Arbitrum"),
      ),
      row(
        2,
        plot("Dépôts totaux, Md$|Total TVL, $bn", "Total", {
          style: "area",
          around: 100,
          digits: 0,
        }),
      ),
    ),
  ),
  screen(
    "FLUXBTC",
    "ETFBTC",
    7,
    "Émetteurs des fonds (public, quotidien)|Fund issuers (public, daily)",
    tab(
      "Fonds Bitcoin et Ether|Bitcoin and Ether funds",
      row(
        3,
        plot("Flux nets quotidiens, M$|Daily net flows, $M", "Flux|Flow", {
          style: "bars",
          around: 220,
          digits: 0,
        }),
      ),
      row(
        3,
        table(
          "Fonds|Funds",
          "Fonds|Fund:t@Fonds A,Fonds B;Actif|Asset:t@BTC,ETH;Encours, Md$|AUM, $bn:n1@20;Jour, M$|Day, $M:c0@90;Semaine, M$|Week, $M:c0@300;Frais|Fee:r2@0.3;Prime|Premium:p2@0.2",
          12,
        ),
      ),
    ),
  ),
  screen(
    "DEBLOCAGES",
    "UNLOCKS JETONS",
    7,
    "Calendriers publiés par les projets|Schedules published by projects",
    tab(
      "Calendrier|Calendar",
      row(
        1,
        table(
          "Jetons débloqués|Token unlocks",
          "Date:date;Jeton|Token:t@Jeton A,Jeton B;Montant, M$|Amount, $M:n1@60;Part de l'offre|Share of supply:r2@2;Bénéficiaires|Recipients:t@Équipe,Investisseurs,Communauté",
          20,
        ),
      ),
    ),
  ),

  // Order flow
  screen(
    "AGREGE",
    "MULTI CONSOLIDE",
    4,
    "Transactions de plusieurs plateformes (publiques)|Trades from several venues (public)",
    tab(
      "Toutes plateformes|All venues",
      row(
        3,
        plot(
          "Delta cumulé par plateforme|Cumulative delta by venue",
          "Binance;Coinbase;Bybit;OKX",
          { around: 900 },
        ),
      ),
      row(
        2,
        table(
          "Part de chaque plateforme|Share of each venue",
          "Place|Venue;Volume 24 h|24h volume:n0@30000;Part|Share:part;Delta:c0@900;Écart, pb|Spread, bp:n2@1;Profondeur 1 %, M$|1% depth, $M:n1@40",
          VENUES,
        ),
      ),
    ),
  ),
  noted(
    screen(
      "ICEBERG",
      "CACHES ABSORB",
      3,
      "Relecture des ordres du carnet local|Local order book replay",
      tab(
        "Ordres cachés|Hidden orders",
        row(
          3,
          table(
            "Rechargements détectés|Detected refills",
            "Heure|Time:time;Côté|Side:t@Achat,Vente;Prix|Price:n1@98000;Affiché|Displayed:n2@2;Exécuté|Executed:n2@14;Rechargements|Refills:n0@6;Confiance|Confidence:part",
            16,
          ),
        ),
        row(
          2,
          plot(
            "Volume absorbé par heure|Volume absorbed by hour",
            "Acheteurs passifs|Passive buyers;Vendeurs passifs|Passive sellers",
            { style: "bars", opposite: true, around: 40 },
          ),
        ),
      ),
    ),
    "Une détection est une hypothèse : elle sera toujours marquée ESTIMÉ.|A detection is a hypothesis: it will always be marked ESTIMATED.",
  ),
  screen(
    "BLOCS",
    "BLOCKS DARKPOOL",
    6,
    "FINRA et transactions consolidées sous licence|FINRA and licensed consolidated trades",
    tab(
      "Blocs|Blocks",
      row(
        3,
        table(
          "Transactions de bloc|Block trades",
          "Heure|Time:time;Symbole|Symbol:t@TEST A,TEST B;Prix|Price:n2@200;Quantité|Size:n0@200000;Montant, M$|Amount, $M:n1@30;Place|Venue:t@Hors marché,Bourse;Position dans l'écart|Position in spread:part",
          16,
        ),
      ),
      row(
        2,
        plot("Part hors marché|Off-exchange share", "Part|Share", {
          style: "area",
          around: 44,
          unit: "%",
        }),
      ),
    ),
  ),

  // Options
  screen(
    "GRECS",
    "VANNA CHARM DEX",
    6,
    CHAINS,
    tab(
      "Expositions|Exposures",
      row(
        1,
        plot("Delta par strike, M$|Delta by strike, $M", "Calls;Puts", {
          style: "bars",
          x: STRIKES,
          opposite: true,
          around: 90,
          digits: 0,
        }),
        plot("Vanna par strike, M$|Vanna by strike, $M", "Vanna", {
          style: "bars",
          x: STRIKES,
          around: 30,
        }),
      ),
      row(
        1,
        plot("Charm par strike, M$ par jour|Charm by strike, $M per day", "Charm", {
          style: "bars",
          x: STRIKES,
          around: 20,
        }),
        matrix(
          "Gamma par échéance et strike, M$|Gamma by expiry and strike, $M",
          "0 j|0d;1 j|1d;7 j|7d;30 j|30d;90 j|90d",
          STRIKES,
          { around: 40, digits: 0 },
        ),
      ),
    ),
  ),
  screen(
    "SKEW",
    "ASYMETRIE RISKREVERSAL",
    6,
    CHAINS,
    tab(
      "Asymétrie|Skew",
      row(
        1,
        plot("Sourire par échéance|Smile by expiry", "7 j|7d;30 j|30d;90 j|90d", {
          x: STRIKES,
          around: 52,
          unit: "%",
        }),
        plot("Risk reversal 25 delta|25-delta risk reversal", "30 j|30d;90 j|90d", {
          around: 4,
          digits: 1,
          unit: "%",
        }),
      ),
      row(
        1,
        table(
          "Niveaux|Levels",
          "Échéance|Expiry;ATM:r1@50;RR 25Δ:c1@3;Butterfly 25Δ:n1@2;Percentile un an|One-year percentile:part;30 jours|30 days:spark",
          "7 j|7d;14 j|14d;30 j|30d;60 j|60d;90 j|90d;180 j|180d",
        ),
      ),
    ),
  ),
  screen(
    "REALISE",
    "HVT CONE",
    6,
    "Historique des prix et chaînes d'options|Price history and option chains",
    tab(
      "Implicite et réalisée|Implied and realised",
      row(
        1,
        plot("Volatilité à 30 jours|30-day volatility", "Implicite|Implied;Réalisée|Realised", {
          around: 50,
          unit: "%",
        }),
        plot(
          "Cône de volatilité|Volatility cone",
          "Maximum;Médiane|Median;Minimum;Actuelle|Current",
          { x: "7 j;14 j;30 j;60 j;90 j;180 j", around: 55, unit: "%" },
        ),
      ),
      row(
        1,
        plot(
          "Prime de variance|Variance premium",
          "Implicite moins réalisée|Implied minus realised",
          { style: "bars", around: 6, unit: "%" },
        ),
      ),
    ),
  ),
  screen(
    "DOULEUR",
    "MAXPAIN OI",
    6,
    CHAINS,
    tab(
      "Positions ouvertes|Open interest",
      row(
        3,
        plot("Contrats par strike|Contracts by strike", "Calls;Puts", {
          style: "bars",
          x: STRIKES,
          opposite: true,
          around: 9000,
          digits: 0,
        }),
      ),
      row(
        2,
        table(
          "Par échéance|By expiry",
          "Échéance|Expiry:date;Calls:n0@40000;Puts:n0@30000;Put / call:n2@0.8;Douleur maximale|Max pain:n0@98000;Notionnel, Md$|Notional, $bn:n1@3",
          9,
        ),
        plot("Valeur payée selon le prix final|Payout by settlement price", "Calls;Puts", {
          x: STRIKES,
          around: 60,
        }),
      ),
    ),
  ),
  screen(
    "DISTRIB",
    "PROBABILITES DENSITE",
    6,
    CHAINS,
    tab(
      "Prix attendu|Expected price",
      row(
        3,
        plot("Densité déduite des options|Density implied by options", "30 j|30d;90 j|90d", {
          x: STRIKES,
          around: 12,
          digits: 1,
          unit: "%",
        }),
      ),
      row(
        2,
        table(
          "Probabilités|Probabilities",
          "Échéance|Expiry;Sous −10 %|Below −10%:part;Entre ±5 %|Within ±5%:part;Au-dessus de +10 %|Above +10%:part;Mouvement attendu|Expected move:r1@8",
          "7 j|7d;30 j|30d;60 j|60d;90 j|90d;180 j|180d",
        ),
      ),
    ),
  ),
  screen(
    "VIX",
    "VOLINDEX MOVE",
    7,
    "Cboe (public, différé)|Cboe (public, delayed)",
    tab(
      "Indices de volatilité|Volatility indices",
      row(
        1,
        table(
          "Niveaux|Levels",
          `Indice|Index;${MOVES}`,
          "VIX;VIX 9 j|9-day VIX;VVIX;VXN;SKEW;MOVE;OVX;GVZ",
        ),
        plot(
          "Structure à terme|Term structure",
          "Aujourd'hui|Today;Il y a une semaine|One week ago",
          { x: "Spot;M1;M2;M3;M4;M5;M6;M7", around: 18 },
        ),
      ),
      row(
        1,
        plot(
          "VIX et volatilité réalisée|VIX and realised volatility",
          "VIX;Réalisée 20 j|20-day realised",
          { around: 17 },
        ),
      ),
    ),
  ),
  screen(
    "OPTSCAN",
    "OSCH",
    6,
    CHAINS,
    tab(
      "Filtre|Screen",
      row(
        1,
        table(
          "Contrats|Contracts",
          "Contrat|Contract:t@Contrat A,Contrat B;Échéance|Expiry:date;Volume:n0@9000;Position ouverte|Open interest:n0@14000;Volume / OI:n1@1;IV:r1@50;Rang IV|IV rank:part;Delta:c2@0.5;Écart|Spread:r1@3;Rendement annualisé|Annualised yield:r1@14",
          24,
        ),
      ),
    ),
  ),

  // Macro
  screen(
    "PROBAS",
    "WIRP FEDWATCH",
    7,
    "Futures de taux CME et Eurex sous licence|Licensed CME and Eurex rate futures",
    tab(
      "Réunions|Meetings",
      row(
        3,
        matrix(
          "Probabilité du taux après chaque réunion, %|Probability of the rate after each meeting, %",
          "Réunion 1|Meeting 1;Réunion 2|Meeting 2;Réunion 3|Meeting 3;Réunion 4|Meeting 4;Réunion 5|Meeting 5;Réunion 6|Meeting 6",
          "−100 pb|−100 bp;−75 pb|−75 bp;−50 pb|−50 bp;−25 pb|−25 bp;0;+25 pb|+25 bp",
          { scale: "plain", around: 16, digits: 0 },
        ),
      ),
      row(
        2,
        plot("Taux attendu fin d'année|Expected year-end rate", "Fed;BCE|ECB", {
          around: 3.4,
          digits: 2,
          unit: "%",
        }),
      ),
    ),
  ),
  screen(
    "CONSENSUS",
    "ECFC",
    7,
    "FMI, OCDE, Fed et BCE (publics)|IMF, OECD, Fed and ECB (public)",
    tab(
      "Prévisions|Forecasts",
      row(
        1,
        table(
          "Croissance et inflation|Growth and inflation",
          "Pays|Country;PIB an 0|GDP year 0:p1@2;PIB an 1|GDP year 1:p1@2;PIB an 2|GDP year 2:p1@2;Inflation an 0|Inflation year 0:r1@3;Inflation an 1|Inflation year 1:r1@3;Chômage an 1|Unemployment year 1:r1@5;Révision|Revision:c1@0.4",
          COUNTRIES,
        ),
      ),
      row(
        1,
        plot(
          "Projections des membres de la Fed|Fed members' projections",
          "Médiane|Median;Haut|High;Bas|Low",
          { x: "2025;2026;2027;Long terme|Longer run", around: 3.4, digits: 2, unit: "%" },
        ),
      ),
    ),
  ),
  screen(
    "SURPRISES",
    "ECSU",
    7,
    "Annonces officielles et consensus sous licence|Official releases and licensed consensus",
    tab(
      "Surprises",
      row(1, plot("Indice de surprise|Surprise index", SHORT, { around: 20, digits: 0 })),
      row(
        1,
        matrix(
          "Surprise par thème, écarts types|Surprise by theme, standard deviations",
          COUNTRIES,
          "Emploi|Jobs;Inflation;Croissance|Growth;Enquêtes|Surveys;Consommation|Consumption;Logement|Housing",
          { around: 1.2, digits: 1 },
        ),
      ),
    ),
  ),
  screen(
    "INFLATION",
    "CPI PRIX",
    7,
    "BLS, Eurostat et BCE (publics)|BLS, Eurostat and ECB (public)",
    tab(
      "Composantes|Components",
      row(
        1,
        plot(
          "Contribution à l'inflation, points|Contribution to inflation, points",
          "Énergie|Energy;Alimentation|Food;Biens|Goods;Services",
          { style: "stack", x: YEARS, around: 1 },
        ),
        plot(
          "Totale et sous-jacente|Headline and core",
          "Totale|Headline;Sous-jacente|Core;Services",
          { around: 3, unit: "%" },
        ),
      ),
      row(
        1,
        table(
          "Détail|Detail",
          "Poste|Item;Poids|Weight:part;Mois|Month:p1@0.4;An|Year:p1@3;Contribution:c2@0.4;5 ans|5 years:spark",
          "Logement|Shelter;Alimentation|Food;Énergie|Energy;Véhicules|Vehicles;Santé|Medical care;Transport|Transportation;Habillement|Apparel;Loisirs|Recreation",
        ),
      ),
    ),
  ),
  screen(
    "EMPLOI",
    "JOBS NFP",
    7,
    "BLS, Eurostat (publics)|BLS, Eurostat (public)",
    tab(
      "États-Unis|United States",
      row(
        1,
        facts(
          "Dernier rapport|Latest report",
          "Emplois créés|Payrolls:c0@160000;Chômage|Unemployment:r1@4;Participation:r1@62;Salaire horaire, an|Hourly earnings, YoY:p1@4;Demandes d'allocations|Jobless claims:n0@220000;Postes vacants|Job openings:n0@7600000",
        ),
      ),
      row(
        3,
        plot("Emplois créés par mois|Monthly payrolls", "Emplois|Jobs", {
          style: "bars",
          around: 180000,
          digits: 0,
        }),
        plot("Chômage|Unemployment", SHORT, { around: 5, unit: "%" }),
      ),
    ),
  ),
  screen(
    "LIQUIDITE",
    "M2 BILANS FEDBS",
    7,
    "Fed, BCE et Trésor américain (publics)|Fed, ECB and US Treasury (public)",
    tab(
      "Bilans|Balance sheets",
      row(
        1,
        facts(
          "États-Unis, Md$|United States, $bn",
          "Bilan de la Fed|Fed balance sheet:n0@6700;Réserves|Reserves:n0@3200;Compte du Trésor|Treasury account:n0@700;Reverse repo:n0@200;Liquidité nette|Net liquidity:n0@5800;M2:n0@21500",
        ),
      ),
      row(
        3,
        plot("Liquidité nette américaine, Md$|US net liquidity, $bn", "Liquidité|Liquidity", {
          style: "area",
          around: 5800,
          digits: 0,
        }),
        plot("Bilans, base 100|Balance sheets, base 100", "Fed;BCE|ECB;BoJ;PBoC", { around: 100 }),
      ),
    ),
  ),
  screen(
    "RECESSION",
    "CYCLE",
    7,
    STATS,
    tab(
      "Cycle",
      row(
        1,
        table(
          "Signaux|Signals",
          "Signal;Niveau|Level:n2@1;Seuil|Threshold:n2@1;État|State:t@Normal,Alerte;Délai moyen, mois|Average lead, months:n0@12;Fausses alertes|False alarms:n0@2;10 ans|10 years:spark",
          "Pente 10A-3M|10Y-3M slope;Règle de Sahm|Sahm rule;Indicateur avancé|Leading index;Permis de construire|Building permits;Conditions financières|Financial conditions;PMI manufacturier|Manufacturing PMI;Crédit|Credit",
        ),
      ),
      row(
        1,
        plot("Probabilité à douze mois|Twelve-month probability", "Probabilité|Probability", {
          style: "area",
          around: 28,
          unit: "%",
        }),
      ),
    ),
  ),
  screen(
    "COMMERCE",
    "ECTR ECHANGES",
    7,
    "Comtrade et Eurostat (publics)|Comtrade and Eurostat (public)",
    tab(
      "Partenaires|Partners",
      row(
        1,
        table(
          "Échanges, Md$|Trade, $bn",
          "Partenaire|Partner;Exportations|Exports:n1@90;Importations|Imports:n1@110;Solde|Balance:c1@40;Part|Share:part;10 ans|10 years:spark",
          COUNTRIES,
        ),
        tree(
          "Exportations par produit|Exports by product",
          "Machines|Machinery;Énergie|Energy;Chimie|Chemicals;Véhicules|Vehicles;Agriculture;Textile",
        ),
      ),
      row(
        1,
        plot("Solde commercial, Md$|Trade balance, $bn", "Solde|Balance", {
          style: "bars",
          around: 60,
          digits: 0,
        }),
      ),
    ),
  ),
  screen(
    "IMMOBILIER",
    "HOUSING LOGEMENT",
    7,
    STATS,
    tab(
      "Logement|Housing",
      row(
        1,
        plot("Prix des logements, base 100|House prices, base 100", SHORT, { around: 100 }),
        plot("Taux hypothécaire à 30 ans|30-year mortgage rate", "États-Unis|United States", {
          style: "area",
          around: 6.5,
          digits: 2,
          unit: "%",
        }),
      ),
      row(
        1,
        table(
          "Activité|Activity",
          "Série|Series;Dernier|Latest:n0@1400000;Mois|Month:p1@2;An|Year:p1@5;5 ans|5 years:spark",
          "Mises en chantier|Housing starts;Permis|Permits;Ventes de logements neufs|New home sales;Ventes de logements anciens|Existing home sales;Stocks|Inventory",
        ),
      ),
    ),
  ),
  screen(
    "PAYS",
    "COUN COUNTRY",
    7,
    STATS,
    tab(
      "Fiche|Profile",
      row(
        1,
        facts(
          "Économie|Economy",
          "PIB, Md$|GDP, $bn:n0@3000;Population, M:n0@68;Croissance|Growth:p1@2;Inflation:r1@2;Chômage|Unemployment:r1@7;Dette / PIB|Debt / GDP:r0@110;Déficit / PIB|Deficit / GDP:c1@5;Compte courant / PIB|Current account / GDP:c1@2",
        ),
      ),
      row(
        2,
        plot("Croissance et inflation|Growth and inflation", "Croissance|Growth;Inflation", {
          x: YEARS,
          style: "bars",
          around: 2,
          unit: "%",
        }),
        tree(
          "PIB par secteur|GDP by sector",
          "Services;Industrie|Industry;Construction;Agriculture",
        ),
      ),
      row(
        2,
        table(
          "Notations|Ratings",
          "Agence|Agency;Note|Rating:t@AA,A+;Perspective|Outlook:t@Stable,Négative;Date:date",
          "S&P;Moody's;Fitch;DBRS",
        ),
      ),
    ),
  ),
  screen(
    "DISCOURS",
    "SPEECHES",
    7,
    "Flux officiels des banques centrales|Official central bank feeds",
    tab(
      "Banquiers centraux|Central bankers",
      row(
        3,
        [news("Discours et comptes rendus|Speeches and minutes"), 3],
        [
          table(
            "Membres|Members",
            "Membre|Member:t@Membre A,Membre B;Banque|Bank:t@Fed,BCE;Vote:t@Oui,Non;Ton|Tone:c1@1;Dernier discours|Last speech:date",
            14,
          ),
          2,
        ],
      ),
      row(2, plot("Ton moyen|Average tone", "Fed;BCE|ECB", { around: 1, digits: 2 })),
    ),
  ),

  // Taux et crédit
  screen(
    "SOUVERAINS",
    "WB BONDS",
    7,
    "Trésor américain, BCE, Banque de France (publics)|US Treasury, ECB, Bank of France (public)",
    tab(
      "Rendements|Yields",
      row(
        1,
        matrix(
          "Rendement par pays et échéance, %|Yield by country and maturity, %",
          COUNTRIES,
          MATURITIES,
          { scale: "plain", around: 3.4 },
        ),
      ),
      row(
        1,
        plot(
          "Écart à dix ans contre l'Allemagne, pb|Ten-year spread to Germany, bp",
          "France;Italie|Italy;Espagne|Spain;États-Unis|United States",
          { around: 90, digits: 0 },
        ),
      ),
    ),
  ),
  screen(
    "MONETAIRE",
    "BTMM SOFR",
    7,
    "Fed de New York et BCE (publics)|New York Fed and ECB (public)",
    tab(
      "Court terme|Short term",
      row(
        1,
        table(
          "Taux de référence|Reference rates",
          "Taux|Rate;Dernier|Latest:r3@4;Var., pb|Chg, bp:c1@1;Volume, Md|Volume, bn:n0@2000;Percentile 1:r3@4;Percentile 99:r3@4;30 jours|30 days:spark",
          "SOFR;EFFR;OBFR;€STR;SONIA;SARON;TONA",
        ),
        plot("Taux au jour le jour|Overnight rates", "SOFR;€STR;SONIA;SARON", {
          around: 3.6,
          digits: 2,
          unit: "%",
        }),
      ),
      row(
        1,
        plot("Courbe OIS|OIS curve", "USD;EUR;GBP", {
          x: TENORS,
          around: 3.5,
          digits: 2,
          unit: "%",
        }),
      ),
    ),
  ),
  screen(
    "SWAPS",
    "IRS SWPM",
    9,
    "Courbes de swaps sous licence|Licensed swap curves",
    tab(
      "Taux fixes|Fixed rates",
      row(
        1,
        matrix("Taux de swap, %|Swap rate, %", "USD;EUR;GBP;JPY;CHF;CAD;AUD", MATURITIES, {
          scale: "plain",
          around: 3.4,
        }),
      ),
      row(
        1,
        plot("Écart de swap, pb|Swap spread, bp", "USD;EUR", {
          x: MATURITIES,
          around: 25,
          digits: 0,
        }),
        plot("Taux à terme|Forward rates", "1A dans 1A|1Y1Y;5A dans 5A|5Y5Y", {
          around: 3.6,
          digits: 2,
          unit: "%",
        }),
      ),
    ),
  ),
  screen(
    "REELS",
    "BREAKEVEN TIPS",
    7,
    "FRED (public)",
    tab(
      "Taux réels|Real rates",
      row(
        1,
        plot("Inflation attendue|Breakeven inflation", "5A|5Y;10A|10Y;5A dans 5A|5Y5Y", {
          around: 2.3,
          digits: 2,
          unit: "%",
        }),
        plot("Rendement réel|Real yield", "5A|5Y;10A|10Y;30A|30Y", {
          around: 1.8,
          digits: 2,
          unit: "%",
        }),
      ),
      row(
        1,
        table(
          "Décomposition du taux nominal|Nominal yield breakdown",
          "Échéance|Maturity;Nominal:r2@4;Réel|Real:r2@2;Inflation:r2@2.3;Var. mois, pb|Month chg, bp:c0@14",
          "5A|5Y;7A|7Y;10A|10Y;20A|20Y;30A|30Y",
        ),
      ),
    ),
  ),
  screen(
    "ADJUDICATIONS",
    "AUCTIONS",
    7,
    "TreasuryDirect et agences de dette (publics)|TreasuryDirect and debt agencies (public)",
    tab(
      "Adjudications|Auctions",
      row(
        1,
        table(
          "Résultats|Results",
          "Date:date;Pays|Country:t@US,DE,FR,IT;Titre|Security:t@2 ans,5 ans,10 ans,30 ans;Montant, Md|Amount, bn:n1@38;Rendement|Yield:r3@4;Couverture|Bid-to-cover:n2@2.5;Écart, pb|Tail, bp:c1@1;Acheteurs étrangers|Indirect bidders:part",
          18,
        ),
      ),
      row(1, plot("Couverture|Bid-to-cover", "2A|2Y;10A|10Y;30A|30Y", { around: 2.5, digits: 2 })),
    ),
  ),
  screen(
    "CREDIT",
    "SPREADS OAS",
    7,
    "Indices de crédit ICE via FRED (public)|ICE credit indices via FRED (public)",
    tab(
      "Écarts|Spreads",
      row(
        1,
        table(
          "Écart par note, pb|Spread by rating, bp",
          "Note|Rating;Écart|Spread:n0@200;Jour|Day:c0@3;Mois|Month:c0@12;Percentile 10 ans|10-year percentile:part;Rendement|Yield:r2@6;Un an|One year:spark",
          RATINGS,
        ),
        plot(
          "Investissement et haut rendement, pb|Investment grade and high yield, bp",
          "Investissement|Investment grade;Haut rendement|High yield",
          { around: 220, digits: 0 },
        ),
      ),
      row(
        1,
        plot("Écart par secteur, pb|Spread by sector, bp", "Écart|Spread", {
          style: "bars",
          x: SECTORS,
          around: 160,
          digits: 0,
        }),
      ),
    ),
  ),
  screen(
    "CDS",
    "WCDS",
    9,
    "Contributeurs de CDS sous licence|Licensed CDS contributors",
    tab(
      "Primes|Premiums",
      row(
        1,
        table(
          "Souverains à cinq ans, pb|Five-year sovereigns, bp",
          "Pays|Country;Prime|Premium:n0@60;Jour|Day:c1@2;Mois|Month:c1@8;Défaut implicite 5 ans|Implied 5-year default:r1@5;Un an|One year:spark",
          COUNTRIES,
        ),
        plot("Courbe par échéance, pb|Curve by maturity, bp", "France;Italie|Italy", {
          x: "6M;1A|1Y;2A|2Y;3A|3Y;5A|5Y;7A|7Y;10A|10Y",
          around: 70,
          digits: 0,
        }),
      ),
      row(
        1,
        plot("Indices, pb|Indices, bp", "Europe;Amérique du Nord|North America;Crossover", {
          around: 120,
          digits: 0,
        }),
      ),
    ),
  ),
  screen(
    "NOTATIONS",
    "CRPR RATINGS",
    7,
    "Publications des agences, conditions à vérifier|Agency publications, terms to be checked",
    tab(
      "Notes|Ratings",
      row(
        1,
        table(
          "Changements|Changes",
          "Date:date;Émetteur|Issuer:t@Émetteur A,Émetteur B;Agence|Agency:t@S&P,Moody's,Fitch;Ancienne|From:t@BBB,A;Nouvelle|To:t@BBB+,A-;Perspective|Outlook:t@Stable,Positive,Négative",
          18,
        ),
        matrix(
          "Migration sur un an, %|One-year migration, %",
          RATINGS,
          `${RATINGS};Défaut|Default`,
          { scale: "plain", around: 12, digits: 1 },
        ),
      ),
    ),
  ),
  screen(
    "OBLIGSCAN",
    "SRCH",
    9,
    BONDS,
    tab(
      "Recherche|Search",
      row(
        1,
        table(
          "Titres|Securities",
          "Titre|Security:t@Titre A,Titre B;Émetteur|Issuer:t@Émetteur A,Émetteur B;Note|Rating:t@A,BBB,BB;Devise|Currency:t@EUR,USD;Coupon:r2@4;Échéance|Maturity:date;Prix|Price:n2@98;Rendement|Yield:r2@5;Écart, pb|Spread, bp:n0@160;Duration:n1@6;Montant, M|Amount, M:n0@750",
          24,
        ),
      ),
    ),
  ),
  screen(
    "EMISSIONS",
    "NIM PRIMAIRE",
    9,
    BONDS,
    tab(
      "Marché primaire|Primary market",
      row(
        3,
        table(
          "Nouvelles émissions|New issues",
          "Date:date;Émetteur|Issuer:t@Émetteur A,Émetteur B;Note|Rating:t@A,BBB,BB;Montant, M|Amount, M:n0@800;Échéance|Maturity:t@5 ans,7 ans,10 ans;Prix initial, pb|Initial talk, bp:n0@150;Prix final, pb|Final, bp:n0@120;Demande|Book cover:n1@3",
          16,
        ),
      ),
      row(
        2,
        plot(
          "Volume par mois, Md|Monthly volume, bn",
          "Investissement|Investment grade;Haut rendement|High yield",
          { style: "stack", x: MONTHS, around: 90, digits: 0 },
        ),
      ),
    ),
  ),
  screen(
    "DETTE",
    "DDIS ECHEANCIER",
    7,
    EDGAR,
    tab(
      "Dette de l'entreprise|Company debt",
      row(
        1,
        facts(
          "Structure",
          "Dette brute, Md|Gross debt, bn:n1@40;Trésorerie, Md|Cash, bn:n1@14;Dette nette / EBITDA|Net debt / EBITDA:n1@2;Couverture des intérêts|Interest cover:n1@9;Coupon moyen|Average coupon:r2@4;Maturité moyenne, ans|Average maturity, years:n1@7",
        ),
      ),
      row(
        3,
        plot(
          "Remboursements par année, Md|Repayments by year, bn",
          "Obligations|Bonds;Prêts|Loans",
          { style: "stack", x: "2026;2027;2028;2029;2030;2031;2032;2033+", around: 4 },
        ),
        table(
          "Titres|Securities",
          "Coupon:r2@4;Échéance|Maturity:date;Montant, M|Amount, M:n0@900;Rang|Rank:t@Senior,Subordonné",
          10,
        ),
      ),
    ),
  ),

  // Devises
  screen(
    "CROISES",
    "FXC CROSS",
    4,
    "BCE (quotidien, public) ; courtier forex en direct|ECB (daily, public); live forex broker",
    tab(
      "Taux croisés|Cross rates",
      row(1, matrix("Taux|Rate", G10, G10, { scale: "plain", around: 1, digits: 4 })),
      row(1, matrix("Variation du jour, %|Day change, %", G10, G10, { around: 0.6 })),
    ),
  ),
  screen(
    "FORCEFX",
    "WCRS CLASSEMENT",
    4,
    "BCE (public), puis courtier forex|ECB (public), then forex broker",
    tab(
      "Classement|Ranking",
      row(
        1,
        plot("Force de chaque devise, %|Strength of each currency, %", "Force|Strength", {
          style: "bars",
          x: G10,
          around: 1.2,
          digits: 2,
        }),
        table(
          "Contre dollar|Versus dollar",
          "Devise|Currency;Jour|Day:p2@0.5;Semaine|Week:p2@1;Mois|Month:p2@2;Année|YTD:p2@6;Rendement avec portage|Return with carry:p2@7;90 jours|90 days:spark",
          G10,
        ),
      ),
      row(1, plot("Force dans le temps|Strength over time", "USD;EUR;JPY;GBP", { around: 100 })),
    ),
  ),
  screen(
    "PORTAGE",
    "FRD CARRY FORWARDS",
    7,
    "Taux courts officiels et cours forex|Official short rates and forex prices",
    tab(
      "Portage|Carry",
      row(
        1,
        matrix("Portage annualisé, %|Annualised carry, %", G10, G10, { around: 3 }),
        table(
          "Points de terme|Forward points",
          `Paire|Pair;${TENORS.split(";")
            .slice(1, 7)
            .map((x) => `${x}:c1@40`)
            .join(";")}`,
          "EURUSD;GBPUSD;USDJPY;USDCHF;AUDUSD;USDCAD;EURGBP;EURJPY",
        ),
      ),
      row(
        1,
        plot("Panier de portage, base 100|Carry basket, base 100", "Panier|Basket", {
          style: "area",
          around: 100,
        }),
      ),
    ),
  ),
  screen(
    "VOLFX",
    "OVDVFX",
    9,
    "Volatilités de change sous licence|Licensed currency volatilities",
    tab(
      "Volatilité|Volatility",
      row(
        1,
        matrix(
          "Volatilité implicite, %|Implied volatility, %",
          "EURUSD;GBPUSD;USDJPY;USDCHF;AUDUSD;USDCAD;EURGBP;EURJPY",
          TENORS,
          { scale: "plain", around: 8, digits: 1 },
        ),
      ),
      row(
        1,
        plot("Risk reversal à un mois|One-month risk reversal", "EURUSD;USDJPY;GBPUSD", {
          around: 0.8,
          digits: 2,
          unit: "%",
        }),
      ),
    ),
  ),
  screen(
    "PARITES",
    "REER PPA",
    7,
    "BRI et OCDE (publics)|BIS and OECD (public)",
    tab(
      "Juste valeur|Fair value",
      row(
        1,
        table(
          "Écart à la juste valeur|Gap to fair value",
          "Devise|Currency;Parité de pouvoir d'achat|Purchasing power parity:p1@12;Taux effectif réel|Real effective rate:p1@7;Écart de taux réel|Real rate gap:p1@2;10 ans|10 years:spark",
          G10,
        ),
        plot("Taux de change effectif réel|Real effective exchange rate", "USD;EUR;JPY;CHF", {
          around: 100,
        }),
      ),
    ),
  ),

  // Matières premières
  screen(
    "MATIERES",
    "GLCO CMDS",
    4,
    FUTURES,
    tab(
      "Prix|Prices",
      row(
        1,
        table(
          "Énergie|Energy",
          `Contrat|Contract;${MOVES}`,
          "WTI;Brent;Gaz naturel US|US natural gas;Gaz TTF|TTF gas;Essence|Gasoline;Fioul|Heating oil",
        ),
        table(
          "Métaux|Metals",
          `Contrat|Contract;${MOVES}`,
          "Or|Gold;Argent|Silver;Cuivre|Copper;Platine|Platinum;Palladium;Aluminium",
        ),
      ),
      row(
        1,
        table(
          "Agriculture",
          `Contrat|Contract;${MOVES}`,
          "Blé|Wheat;Maïs|Corn;Soja|Soybeans;Café|Coffee;Cacao|Cocoa;Sucre|Sugar",
        ),
        plot("Indices, base 100|Indices, base 100", "Énergie|Energy;Métaux|Metals;Agriculture", {
          around: 100,
        }),
      ),
    ),
  ),
  screen(
    "COURBES",
    "CCRV CTM CONTANGO",
    4,
    FUTURES,
    tab(
      "Courbe à terme|Futures curve",
      row(
        3,
        plot(
          "Prix par échéance|Price by expiry",
          "Aujourd'hui|Today;Il y a un mois|One month ago;Il y a un an|One year ago",
          { x: "M1;M2;M3;M4;M5;M6;M9;M12;M18;M24", around: 74, digits: 2 },
        ),
      ),
      row(
        2,
        table(
          "Contrats|Contracts",
          "Échéance|Expiry;Dernier|Last:n2@74;Var. %|Chg %:p2;Volume:n0@90000;Position ouverte|Open interest:n0@200000;Écart au suivant|Spread to next:c2@0.5",
          "M1;M2;M3;M4;M5;M6",
        ),
        plot("Écart M1-M2|M1-M2 spread", "Écart|Spread", { style: "bars", around: 0.6, digits: 2 }),
      ),
    ),
  ),
  screen(
    "STOCKS",
    "INVENTORIES EIA",
    7,
    "EIA, USDA, LME (publics)|EIA, USDA, LME (public)",
    tab(
      "Stocks|Inventories",
      row(
        1,
        table(
          "Rapport hebdomadaire|Weekly report",
          "Produit|Product;Niveau, M|Level, M:n1@400;Semaine|Week:c1@4;Attendu|Expected:c1@2;Surprise:c1@2;Écart à la moyenne 5 ans|Gap to 5-year average:p1@4;Un an|One year:spark",
          "Brut|Crude;Cushing;Essence|Gasoline;Distillats|Distillates;Gaz naturel|Natural gas;Réserve stratégique|Strategic reserve",
        ),
      ),
      row(
        1,
        plot(
          "Brut : saison et moyenne 5 ans|Crude: season and 5-year average",
          "Cette année|This year;Moyenne|Average;Maximum;Minimum",
          { x: MONTHS, around: 430, digits: 0 },
        ),
      ),
    ),
  ),
  screen(
    "AGRI",
    "GRAINS USDA",
    7,
    "USDA (public) et futures|USDA (public) and futures",
    tab(
      "Récoltes|Crops",
      row(
        1,
        table(
          "Bilan mondial, Mt|World balance, Mt",
          "Culture|Crop;Production:n0@800;Consommation|Use:n0@790;Stocks:n0@260;Stocks / usage|Stocks / use:part;Révision|Revision:c1@4",
          "Blé|Wheat;Maïs|Corn;Soja|Soybeans;Riz|Rice;Coton|Cotton;Sucre|Sugar",
        ),
        plot(
          "État des cultures, % bon ou excellent|Crop condition, % good or excellent",
          "Maïs|Corn;Soja|Soybeans",
          { around: 64, digits: 0, unit: "%" },
        ),
      ),
      row(
        1,
        plot("Stocks mondiaux, Mt|World stocks, Mt", "Blé|Wheat;Maïs|Corn;Soja|Soybeans", {
          style: "bars",
          x: YEARS,
          around: 260,
          digits: 0,
        }),
      ),
    ),
  ),
  screen(
    "METEO",
    "WETR WEATHER",
    7,
    "NOAA (public)",
    tab(
      "Énergie et cultures|Energy and crops",
      row(
        1,
        plot("Degrés-jours de chauffe|Heating degree days", "Prévu|Forecast;Normale|Normal", {
          x: "J+1|D+1;2;3;4;5;6;7;8;9;10;11;12;13;14",
          style: "bars",
          around: 22,
          digits: 0,
        }),
        table(
          "Régions|Regions",
          "Région|Region;Température|Temperature:n0@9;Écart|Anomaly:c1@3;Pluie, mm|Rain, mm:n0@20;Sécheresse|Drought:part",
          "Midwest;Texas;Europe du Nord|Northern Europe;Brésil|Brazil;Mer Noire|Black Sea;Australie|Australia",
        ),
      ),
      row(
        1,
        table(
          "Alertes|Alerts",
          "Date:date;Type:t@Ouragan,Gel,Sécheresse;Zone|Area:t@Golfe du Mexique,Brésil;Gravité|Severity:part",
          8,
        ),
      ),
    ),
  ),
  screen(
    "ELECTRICITE",
    "POWER CARBONE",
    7,
    "ENTSO-E (public, compte gratuit)|ENTSO-E (public, free account)",
    tab(
      "Europe",
      row(
        1,
        table(
          "Prix du lendemain, €/MWh|Day-ahead price, €/MWh",
          "Zone;Prix|Price:n1@80;Jour|Day:c1@12;Pointe|Peak:n1@110;Renouvelable|Renewable:part;30 jours|30 days:spark",
          "France;Allemagne|Germany;Espagne|Spain;Italie|Italy;Belgique|Belgium;Nordiques|Nordics",
        ),
        plot(
          "Production par source, GW|Generation by source, GW",
          "Nucléaire|Nuclear;Renouvelable|Renewable;Gaz|Gas;Charbon|Coal",
          { style: "stack", x: "0 h;3 h;6 h;9 h;12 h;15 h;18 h;21 h", around: 16, digits: 0 },
        ),
      ),
      row(
        1,
        plot("Carbone européen, €/t|European carbon, €/t", "EUA", { style: "area", around: 72 }),
      ),
    ),
  ),

  // Entreprises
  screen(
    "RATIOS",
    "MULTIPLES",
    7,
    EDGAR,
    tab(
      "Dix ans|Ten years",
      row(
        1,
        matrix(
          "Ratios",
          "PER|P/E;VE / EBITDA|EV / EBITDA;Cours / ventes|Price / sales;Marge brute, %|Gross margin, %;Marge nette, %|Net margin, %;ROE, %;ROIC, %;Dette nette / EBITDA|Net debt / EBITDA",
          YEARS,
          { scale: "plain", around: 18, digits: 1 },
        ),
      ),
      row(
        1,
        plot("PER et sa moyenne|P/E and its average", "PER|P/E;Moyenne|Average", { around: 22 }),
        plot(
          "Décomposition du ROE|ROE breakdown",
          "Marge|Margin;Rotation|Turnover;Levier|Leverage",
          { x: YEARS, style: "bars", around: 4 },
        ),
      ),
    ),
  ),
  screen(
    "SEGMENTS",
    "ACTIVITES",
    7,
    EDGAR,
    tab(
      "Activités|Segments",
      row(
        1,
        plot(
          "Ventes par activité, Md|Revenue by segment, bn",
          "Activité A|Segment A;Activité B|Segment B;Activité C|Segment C;Activité D|Segment D",
          { style: "stack", x: YEARS, around: 40, digits: 0 },
        ),
        tree(
          "Ventes par région|Revenue by region",
          "Amérique|Americas;Europe;Asie|Asia;Autres|Other",
        ),
      ),
      row(
        1,
        table(
          "Détail|Detail",
          "Activité|Segment;Ventes, Md|Revenue, bn:n1@40;Croissance|Growth:p1@9;Marge|Margin:r1@28;Part|Share:part",
          "Activité A|Segment A;Activité B|Segment B;Activité C|Segment C;Activité D|Segment D",
        ),
      ),
    ),
  ),
  screen(
    "ESTIMATIONS",
    "EEO CONSENSUSBPA",
    7,
    "Consensus d'analystes sous licence|Licensed analyst consensus",
    tab(
      "Consensus",
      row(
        1,
        table(
          "Prévisions|Estimates",
          "Période|Period;BPA|EPS:n2@6;Haut|High:n2@7;Bas|Low:n2@5;Analystes|Analysts:n0@30;Révision 30 j|30-day revision:p1@2;Ventes, Md|Revenue, bn:n1@95",
          "Trimestre en cours|Current quarter;Trimestre suivant|Next quarter;Année en cours|Current year;Année suivante|Next year",
        ),
        plot(
          "Révisions du BPA|EPS revisions",
          "Année en cours|Current year;Année suivante|Next year",
          { around: 6, digits: 2 },
        ),
      ),
      row(
        1,
        plot(
          "BPA publié et attendu|Reported and expected EPS",
          "Publié|Reported;Attendu|Expected",
          {
            style: "bars",
            x: "T1|Q1;T2|Q2;T3|Q3;T4|Q4;T1 |Q1 ;T2 |Q2 ;T3 |Q3 ;T4 |Q4 ",
            around: 1.5,
            digits: 2,
          },
        ),
      ),
    ),
  ),
  screen(
    "CALRES",
    "EARNINGSCAL",
    7,
    "Sociétés et SEC EDGAR (publics)|Companies and SEC EDGAR (public)",
    tab(
      "Agenda|Schedule",
      row(
        1,
        table(
          "Publications à venir|Upcoming reports",
          "Date:date;Moment|Time:t@Avant ouverture,Après clôture;Société|Company:t@Société A,Société B;Capitalisation, Md|Market cap, bn:n0@200;BPA attendu|Expected EPS:n2@2;Mouvement attendu|Expected move:r1@6;Mouvement moyen passé|Average past move:r1@5;Surprises positives|Beats:part",
          24,
        ),
      ),
    ),
  ),
  screen(
    "TRANSCRITS",
    "TRANSCRIPTS",
    7,
    "Fournisseur de transcriptions sous licence|Licensed transcript provider",
    tab(
      "Conférences|Calls",
      row(
        1,
        [
          table(
            "Conférences|Calls",
            "Date:date;Société|Company:t@Société A,Société B;Période|Period:t@T1,T2,T3,T4;Durée, min|Length, min:n0@60;Ton|Tone:c2@0.4",
            18,
          ),
          2,
        ],
        [
          plot(
            "Mots suivis par trimestre|Tracked words by quarter",
            "Demande|Demand;Prix|Pricing;Stocks|Inventory",
            { style: "bars", x: "T1|Q1;T2|Q2;T3|Q3;T4|Q4", around: 12, digits: 0 },
          ),
          2,
        ],
      ),
    ),
  ),
  screen(
    "DIRIGEANTS",
    "MGMT CONSEIL",
    7,
    EDGAR,
    tab(
      "Direction|Management",
      row(
        1,
        table(
          "Équipe|Team",
          "Nom|Name:t@Personne A,Personne B;Fonction|Role:t@Direction générale,Finances,Conseil;Depuis|Since:date;Actions détenues|Shares held:n0@90000;Rémunération, M|Compensation, M:n1@12",
          14,
        ),
      ),
      row(
        1,
        plot(
          "Rémunération et rendement de l'action|Pay and share return",
          "Rémunération|Pay;Rendement|Return",
          { x: YEARS, style: "bars", around: 14 },
        ),
      ),
    ),
  ),
  screen(
    "INITIES",
    "INSIDERS FORM4",
    7,
    EDGAR,
    tab(
      "Transactions d'initiés|Insider trades",
      row(
        3,
        table(
          "Déclarations|Filings",
          "Date:date;Société|Company:t@Société A,Société B;Fonction|Role:t@Direction,Conseil;Sens|Side:t@Achat,Vente;Actions|Shares:n0@20000;Prix|Price:n2@180;Montant, k$|Value, $k:n0@3000;Plan préétabli|Pre-arranged plan:t@Oui,Non",
          18,
        ),
      ),
      row(
        2,
        plot(
          "Achats et ventes par mois, M$|Monthly buys and sells, $M",
          "Achats|Buys;Ventes|Sells",
          { style: "bars", x: MONTHS, opposite: true, around: 14 },
        ),
      ),
    ),
  ),
  screen(
    "DIVIDENDES",
    "DVD COUPONS",
    7,
    EDGAR,
    tab(
      "Dividendes|Dividends",
      row(
        1,
        facts(
          "Situation|Status",
          "Rendement|Yield:r2@2;Dividende annuel|Annual dividend:n2@3;Taux de distribution|Payout ratio:part;Croissance 5 ans|5-year growth:p1@7;Années de hausse|Years of growth:n0@14;Prochain détachement|Next ex-date:date",
        ),
      ),
      row(
        3,
        plot("Dividende par action|Dividend per share", "Dividende|Dividend", {
          style: "bars",
          x: YEARS,
          around: 3,
          digits: 2,
        }),
        table(
          "Historique|History",
          "Détachement|Ex-date:date;Paiement|Payment:date;Montant|Amount:n2@0.8;Type:t@Ordinaire,Exceptionnel",
          12,
        ),
      ),
    ),
  ),
  screen(
    "RACHATS",
    "BUYBACKS",
    7,
    EDGAR,
    tab(
      "Rachats d'actions|Buybacks",
      row(
        1,
        plot("Rachats par trimestre, Md|Buybacks by quarter, bn", "Rachats|Buybacks", {
          style: "bars",
          x: YEARS,
          around: 14,
        }),
        plot("Nombre d'actions, M|Share count, M", "Actions|Shares", {
          style: "area",
          around: 2400,
          digits: 0,
        }),
      ),
      row(
        1,
        table(
          "Programmes|Programmes",
          "Annonce|Announced:date;Société|Company:t@Société A,Société B;Montant, Md|Amount, bn:n1@20;Part du capital|Share of capital:r1@4;Exécuté|Completed:part",
          12,
        ),
      ),
    ),
  ),
  screen(
    "DECOUVERT",
    "SHORT SI",
    7,
    "FINRA (public, deux fois par mois)|FINRA (public, twice a month)",
    tab(
      "Ventes à découvert|Short interest",
      row(
        1,
        table(
          "Classement|Ranking",
          "Société|Company:t@Société A,Société B;Part du flottant|Share of float:r1@12;Jours pour racheter|Days to cover:n1@4;Variation|Change:p1@8;Coût d'emprunt|Borrow cost:r1@6;Un an|One year:spark",
          18,
        ),
        plot("Part du flottant|Share of float", "Part|Share", {
          style: "area",
          around: 9,
          unit: "%",
        }),
      ),
    ),
  ),
  screen(
    "DEFAUT",
    "DRSK",
    7,
    "SEC EDGAR et cours d'actions|SEC EDGAR and equity prices",
    tab(
      "Risque de défaut|Default risk",
      row(
        1,
        facts(
          "Modèle|Model",
          "Défaut à un an|One-year default:r2@0.4;Distance au défaut|Distance to default:n1@6;Altman Z:n1@4;Prime de CDS théorique, pb|Model CDS, bp:n0@60;Note équivalente|Equivalent rating:t@BBB,A",
        ),
      ),
      row(
        3,
        plot("Probabilité de défaut|Default probability", "1 an|1 year;5 ans|5 years", {
          around: 1,
          digits: 2,
          unit: "%",
        }),
        table(
          "Facteurs|Drivers",
          "Facteur|Driver;Valeur|Value:n2@2;Effet|Effect:c2@0.3",
          "Dette / actifs|Debt / assets;Volatilité|Volatility;Couverture des intérêts|Interest cover;Liquidité|Liquidity",
        ),
      ),
    ),
  ),
  screen(
    "FUSIONS",
    "MA OPA",
    7,
    EDGAR,
    tab(
      "Opérations|Deals",
      row(
        3,
        table(
          "En cours|Pending",
          "Annonce|Announced:date;Cible|Target:t@Cible A,Cible B;Acquéreur|Acquirer:t@Acquéreur A,Acquéreur B;Valeur, Md|Value, bn:n1@12;Paiement|Payment:t@Espèces,Actions,Mixte;Prime|Premium:r1@30;Écart|Spread:r1@4;Rendement annualisé|Annualised return:r1@9;État|State:t@Annoncée,Approuvée",
          16,
        ),
      ),
      row(
        2,
        plot("Volume annoncé, Md|Announced volume, bn", "Volume", {
          style: "bars",
          x: YEARS,
          around: 3000,
          digits: 0,
        }),
      ),
    ),
  ),
  screen(
    "IPO",
    "ECDR INTRODUCTIONS",
    7,
    EDGAR,
    tab(
      "Introductions|Listings",
      row(
        1,
        table(
          "Calendrier|Calendar",
          "Date:date;Société|Company:t@Société A,Société B;Place|Venue:t@Nasdaq,NYSE,Euronext;Fourchette basse|Low:n2@16;Fourchette haute|High:n2@19;Montant, M|Amount, M:n0@300;État|State:t@Prévue,Fixée,Cotée",
          14,
        ),
        table(
          "Performance",
          "Société|Company:t@Société A,Société B;Prix d'introduction|Offer price:n2@20;Premier jour|First day:p1@18;Depuis|Since:p1@30;Fin de blocage|Lock-up end:date",
          14,
        ),
      ),
    ),
  ),
  screen(
    "SECTORIEL",
    "BI INDUSTRIE",
    7,
    "SEC EDGAR et statistiques publiques|SEC EDGAR and public statistics",
    tab(
      "Secteur|Industry",
      row(
        1,
        table(
          "Sociétés|Companies",
          "Société|Company:t@Société A,Société B,Société C;Capitalisation, Md|Market cap, bn:n0@300;Part de marché|Market share:part;Croissance|Growth:p1@9;Marge|Margin:r1@22;PER|P/E:n1@22;Année|YTD:p1@14",
          12,
        ),
        scatter(
          "Croissance et marge|Growth and margin",
          "Croissance, %|Growth, %",
          "Marge, %|Margin, %",
          "A;B;C;D;E;F;G;H;I;J",
          20,
        ),
      ),
      row(
        1,
        plot("Marge du secteur|Industry margin", "Brute|Gross;Opérationnelle|Operating;Nette|Net", {
          around: 24,
          unit: "%",
        }),
      ),
    ),
  ),
  screen(
    "MEMBRES",
    "INDEXMEMBERS POIDS",
    7,
    "Émetteurs d'indices et de fonds, conditions à vérifier|Index and fund issuers, terms to be checked",
    tab(
      "Composition|Members",
      row(
        1,
        table(
          "Membres|Members",
          "Société|Company:t@Société A,Société B,Société C;Poids|Weight:r2@3;Var. %|Chg %:p2;Contribution, points:c1@8;Secteur|Sector:t@Technologie,Santé,Finance;PER|P/E:n1@22",
          22,
        ),
        tree("Poids par secteur|Weight by sector", SECTORS),
      ),
      row(
        1,
        table(
          "Entrées et sorties|Additions and removals",
          "Date:date;Société|Company:t@Société A,Société B;Mouvement|Move:t@Entrée,Sortie;Demande estimée, M|Estimated demand, M:n0@900",
          8,
        ),
      ),
    ),
  ),

  // Fonds
  screen(
    "ETF",
    "FONDSINDICIEL",
    7,
    "Émetteurs de fonds (public, quotidien)|Fund issuers (public, daily)",
    tab(
      "Fiche|Profile",
      row(
        1,
        facts(
          "Fonds|Fund",
          "Encours, Md|AUM, bn:n1@90;Frais|Fee:r2@0.2;Prime ou décote|Premium or discount:p2@0.1;Écart de suivi|Tracking error:r2@0.2;Rendement|Yield:r2@1.4;Lignes|Holdings:n0@500;Volume moyen, M|Average volume, M:n0@70",
        ),
      ),
      row(
        3,
        table(
          "Principales lignes|Top holdings",
          "Titre|Security:t@Titre A,Titre B,Titre C;Poids|Weight:r2@4;Année|YTD:p1@14",
          14,
        ),
        tree("Secteurs|Sectors", SECTORS),
      ),
      row(
        2,
        plot("Flux hebdomadaires, M|Weekly flows, M", "Flux|Flow", {
          style: "bars",
          around: 400,
          digits: 0,
        }),
      ),
    ),
  ),
  screen(
    "FONDS",
    "FSRC FUNDS",
    7,
    "Bases réglementaires publiques|Public regulatory databases",
    tab(
      "Recherche|Search",
      row(
        1,
        table(
          "Fonds|Funds",
          "Fonds|Fund:t@Fonds A,Fonds B,Fonds C;Classe|Class:t@Actions,Obligations,Mixte;Encours, M|AUM, M:n0@900;Frais|Fee:r2@1;1 an|1 year:p1@9;3 ans|3 years:p1@7;5 ans|5 years:p1@7;Sharpe:n2@0.8;Perte max.|Max drawdown:c1@18;Rang|Rank:part",
          24,
        ),
      ),
    ),
  ),
  screen(
    "FLUXFONDS",
    "FL FLOWS",
    7,
    "Émetteurs de fonds et ICI (publics)|Fund issuers and ICI (public)",
    tab(
      "Flux|Flows",
      row(
        1,
        plot(
          "Flux par classe d'actifs, Md|Flows by asset class, bn",
          "Actions|Equities;Obligations|Bonds;Monétaire|Money market;Or|Gold",
          { x: MONTHS, style: "bars", around: 20 },
        ),
      ),
      row(
        1,
        table(
          "Par secteur|By sector",
          "Secteur|Sector;Semaine, M|Week, M:c0@400;Mois, M|Month, M:c0@1200;Année, M|YTD, M:c0@7000;Part des encours|Share of AUM:p1@2",
          SECTORS,
        ),
        table(
          "Plus forts flux|Largest flows",
          "Fonds|Fund:t@Fonds A,Fonds B;Semaine, M|Week, M:c0@900;Encours, Md|AUM, bn:n1@60",
          12,
        ),
      ),
    ),
  ),
  screen(
    "GERANTS",
    "13FS WHALES",
    7,
    EDGAR,
    tab(
      "Positions déclarées|Reported holdings",
      row(
        1,
        table(
          "Gérants|Managers",
          "Gérant|Manager:t@Gérant A,Gérant B;Encours, Md|Assets, bn:n1@30;Lignes|Positions:n0@60;Rotation|Turnover:part;Première ligne|Top position:part",
          14,
        ),
        table(
          "Changements du trimestre|Quarter's changes",
          "Titre|Security:t@Titre A,Titre B;Mouvement|Move:t@Nouveau,Renforcé,Allégé,Vendu;Actions|Shares:c0@900000;Poids|Weight:r1@5",
          14,
        ),
      ),
      row(
        1,
        plot("Positions communes|Common holdings", "Gérants|Managers", {
          style: "bars",
          x: "A;B;C;D;E;F;G;H",
          around: 30,
          digits: 0,
        }),
      ),
    ),
  ),

  // Recherche quant
  screen(
    "FACTEURS",
    "FAMAFRENCH STYLES",
    5,
    "Bibliothèque de Kenneth French (public)|Kenneth French data library (public)",
    tab(
      "Facteurs|Factors",
      row(
        1,
        plot(
          "Rendement cumulé, base 100|Cumulative return, base 100",
          "Valeur|Value;Momentum;Qualité|Quality;Taille|Size",
          { around: 100 },
        ),
        table(
          "Exposition du portefeuille|Portfolio exposure",
          "Facteur|Factor;Bêta|Beta:c2@0.5;Statistique t|t-stat:c1@2;Contribution:p1@3;Part du risque|Share of risk:part",
          FACTORS,
        ),
      ),
      row(1, matrix("Corrélation des facteurs|Factor correlation", FACTORS, FACTORS)),
    ),
  ),
  screen(
    "REGRESSION",
    "HRA BETAS",
    5,
    "Historique multi-actifs|Multi-asset history",
    tab(
      "Régression|Regression",
      row(
        3,
        [
          scatter(
            "Rendements quotidiens, %|Daily returns, %",
            "Référence|Benchmark",
            "Actif|Asset",
            60,
            2,
          ),
          3,
        ],
        [
          table(
            "Résultat|Result",
            "Mesure|Measure;Valeur|Value:n3@1;Erreur type|Standard error:n3@0.1;t:n1@5",
            "Constante|Alpha;Bêta|Beta;R²;Erreur résiduelle|Residual error;Durbin-Watson",
          ),
          2,
        ],
      ),
      row(
        2,
        plot("Bêta glissant, 60 jours|Rolling beta, 60 days", "Bêta|Beta", {
          style: "area",
          around: 1.1,
          digits: 2,
        }),
      ),
    ),
  ),
  screen(
    "OPTIMISER",
    "FRONTIERE MARKOWITZ",
    5,
    "Historique multi-actifs|Multi-asset history",
    tab(
      "Allocation",
      row(
        3,
        scatter(
          "Frontière efficiente|Efficient frontier",
          "Volatilité, %|Volatility, %",
          "Rendement, %|Return, %",
          24,
          14,
        ),
        table(
          "Poids|Weights",
          "Actif|Asset;Actuel|Current:part;Variance minimale|Minimum variance:part;Sharpe maximal|Maximum Sharpe:part;Parité de risque|Risk parity:part",
          "Actions|Equities;Obligations|Bonds;Or|Gold;Bitcoin;Matières premières|Commodities;Liquidités|Cash",
        ),
      ),
      row(
        2,
        plot(
          "Poids dans le temps, %|Weights over time, %",
          "Actions|Equities;Obligations|Bonds;Or|Gold;Bitcoin",
          { style: "stack", x: YEARS, around: 24, digits: 0 },
        ),
      ),
    ),
  ),
  screen(
    "REGIMES",
    "HMM ETATS",
    5,
    "Historique et moteur Python|History and Python engine",
    tab(
      "États du marché|Market states",
      row(
        1,
        plot(
          "Probabilité de chaque état|Probability of each state",
          "Calme|Calm;Tendance|Trend;Stress",
          { style: "stack", x: MONTHS, around: 33, digits: 0, unit: "%" },
        ),
      ),
      row(
        1,
        table(
          "Statistiques par état|Statistics by state",
          "État|State;Durée moyenne, j|Average length, d:n0@30;Rendement annuel|Annual return:p1@12;Volatilité|Volatility:r1@20;Part du temps|Share of time:part",
          "Calme|Calm;Tendance|Trend;Stress",
        ),
        matrix(
          "Transition, %",
          "Calme|Calm;Tendance|Trend;Stress",
          "Calme|Calm;Tendance|Trend;Stress ",
          { scale: "plain", around: 33, digits: 0 },
        ),
      ),
    ),
  ),
  screen(
    "ETUDE",
    "EVENTSTUDY EVTS",
    5,
    "Historique et calendrier|History and calendar",
    tab(
      "Autour d'un événement|Around an event",
      row(
        3,
        plot(
          "Rendement cumulé moyen, %|Average cumulative return, %",
          "Moyenne|Average;Haut 90 %|90% high;Bas 90 %|90% low",
          { x: "−10;−8;−6;−4;−2;0;2;4;6;8;10", around: 1.5, digits: 2 },
        ),
      ),
      row(
        2,
        table(
          "Événements|Events",
          "Date:date;Événement|Event:t@Annonce,Décision;Avant|Before:p2@1;Jour même|Same day:p2@1.5;Après 5 j|After 5 d:p2@2;Volume relatif|Relative volume:n1@2",
          14,
        ),
      ),
    ),
  ),
  screen(
    "SIGNAUX",
    "ALPHAS TECHNIQUE",
    5,
    "Historique et moteur de calcul|History and calculation engine",
    tab(
      "Tableau technique|Technical dashboard",
      row(
        1,
        matrix(
          "Signal par période, de −1 à 1|Signal by period, from −1 to 1",
          "Moyennes mobiles|Moving averages;RSI;MACD;Bandes de Bollinger|Bollinger bands;Stochastique|Stochastic;ADX;Ichimoku;Volume",
          "1m;5m;15m;1h;4h;1j|1d;1s|1w",
          { around: 0.7, digits: 1 },
        ),
      ),
      row(
        1,
        table(
          "Figures détectées|Detected patterns",
          "Date:date;Figure|Pattern:t@Triangle,Double creux,Drapeau;Période|Interval:t@1h,4h,1j;Réussite passée|Past success:part;Objectif|Target:p1@4",
          12,
        ),
      ),
    ),
  ),
  screen(
    "STRESS",
    "SCENARIOS SHOCK",
    5,
    "Positions et historique multi-actifs|Positions and multi-asset history",
    tab(
      "Scénarios|Scenarios",
      row(
        1,
        table(
          "Chocs historiques|Historical shocks",
          "Scénario|Scenario;Portefeuille|Portfolio:p1@14;Actions|Equities:p1@22;Taux, pb|Rates, bp:c0@80;Dollar:p1@4;Pétrole|Oil:p1@25;Bitcoin:p1@35",
          "2008;Mars 2020|March 2020;2022;Crise de 2011|2011 crisis;Août 2015|August 2015;Taper 2013",
        ),
        matrix(
          "Perte selon deux chocs, %|Loss under two shocks, %",
          "Actions −20 %|Equities −20%;−10 %|−10%;0 %|0%;+10 %|+10%;+20 %|+20%",
          "Taux −100 pb|Rates −100 bp;−50 pb|−50 bp;0;+50 pb|+50 bp;+100 pb|+100 bp",
          { around: 8, digits: 1 },
        ),
      ),
      row(
        1,
        plot("Contribution à la perte|Contribution to loss", "Perte|Loss", {
          style: "bars",
          x: "Actions|Equities;Obligations|Bonds;Or|Gold;Bitcoin;Devises|Currencies",
          around: 4,
          unit: "%",
        }),
      ),
    ),
  ),

  // Trading
  screen(
    "EXECUTION",
    "TCA SLIPPAGE",
    9,
    "Exécutions du compte simulé, puis réel|Fills from the simulated, then live account",
    tab(
      "Qualité d'exécution|Execution quality",
      row(
        1,
        facts(
          "Bilan|Summary",
          "Glissement moyen, pb|Average slippage, bp:c1@1.4;Contre VWAP, pb|Versus VWAP, bp:c1@2;Contre arrivée, pb|Versus arrival, bp:c1@2;Frais|Fees:n2@120;Ordres exécutés|Filled orders:part;Délai moyen, ms|Average delay, ms:n0@70",
        ),
      ),
      row(
        3,
        plot("Glissement par heure, pb|Slippage by hour, bp", "Glissement|Slippage", {
          style: "bars",
          x: "0 h;3 h;6 h;9 h;12 h;15 h;18 h;21 h",
          around: 1.4,
        }),
        table(
          "Ordres|Orders",
          "Heure|Time:time;Symbole|Symbol:t@BTCUSDT,ETHUSDT;Quantité|Size:n3@1;Arrivée|Arrival:n2@98000;Exécution|Fill:n2@98000;Glissement, pb|Slippage, bp:c1@2",
          14,
        ),
      ),
    ),
  ),
  screen(
    "ALGOS",
    "TWAP VWAPX",
    9,
    "Compte simulé et moteur d'exécution|Simulated account and execution engine",
    tab(
      "Ordres découpés|Sliced orders",
      row(
        1,
        table(
          "Algorithmes actifs|Active algorithms",
          "Type:t@TWAP,VWAP,Iceberg;Symbole|Symbol:t@BTCUSDT,ETHUSDT;Côté|Side:t@Achat,Vente;Quantité|Size:n3@4;Exécuté|Done:part;Prix moyen|Average price:n2@98000;Contre VWAP, pb|Versus VWAP, bp:c1@2;Fin|End:time",
          8,
        ),
      ),
      row(
        1,
        plot(
          "Exécution prévue et réelle, %|Planned and actual execution, %",
          "Prévue|Planned;Réelle|Actual",
          { around: 50, digits: 0 },
        ),
      ),
    ),
  ),
  screen(
    "ATTRIBUTION",
    "PERF BRINSON",
    9,
    "Positions et indices de référence|Positions and benchmarks",
    tab(
      "Performance",
      row(
        1,
        table(
          "Écart à la référence|Gap to benchmark",
          "Secteur|Sector;Poids|Weight:part;Référence|Benchmark:part;Allocation:c2@0.3;Sélection|Selection:c2@0.4;Total:c2@0.6",
          SECTORS,
        ),
      ),
      row(
        1,
        plot(
          "Portefeuille et référence, base 100|Portfolio and benchmark, base 100",
          "Portefeuille|Portfolio;Référence|Benchmark",
          { around: 100 },
        ),
      ),
    ),
  ),
  screen(
    "RISQUEPF",
    "MARS VARPF",
    9,
    "Positions et historique multi-actifs|Positions and multi-asset history",
    tab(
      "Risque du portefeuille|Portfolio risk",
      row(
        1,
        facts(
          "Mesures|Measures",
          "VaR 95 %, 1 j|VaR 95%, 1d:c0@900;VaR 99 %, 1 j|VaR 99%, 1d:c0@1400;Perte moyenne au-delà|Expected shortfall:c0@1700;Volatilité|Volatility:r1@14;Bêta|Beta:n2@0.8;Concentration:part",
        ),
      ),
      row(
        3,
        plot("P&L et limite de VaR|P&L and VaR limit", "P&L;VaR", { around: 600, digits: 0 }),
        table(
          "Contribution au risque|Risk contribution",
          "Position:t@BTC,ETH,Or,S&P 500;Poids|Weight:part;Part du risque|Share of risk:part;VaR:c0@300",
          8,
        ),
      ),
    ),
  ),

  // Actualités
  screen(
    "DEPECHES",
    "TOP UNE",
    7,
    "Flux officiels et fil sous licence|Official feeds and licensed wire",
    tab(
      "À la une|Headlines",
      row(1, news("Marchés|Markets"), news("Économie|Economy")),
      row(1, news("Entreprises|Companies"), news("Matières premières|Commodities")),
    ),
  ),
  screen(
    "TENDANCES",
    "BUZZ RESEAUX",
    7,
    "Sources publiques autorisées par leurs conditions|Public sources whose terms allow it",
    tab(
      "Attention du public|Public attention",
      row(
        1,
        table(
          "Sujets|Topics",
          "Sujet|Topic:t@Sujet A,Sujet B;Mentions:n0@900;Variation|Change:p0@60;Ton|Tone:c2@0.4;24 heures|24 hours:spark",
          16,
        ),
        plot("Mentions et ton|Mentions and tone", "Mentions", {
          style: "area",
          around: 900,
          digits: 0,
        }),
      ),
    ),
  ),
];
