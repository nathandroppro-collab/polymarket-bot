import { facts, matrix, news, plot, row, surface, tab, table, tree, type Screen } from "./model";

const MOVES =
  "Dernier|Last:n2@500;Var.|Chg:c2@5;Var. %|Chg %:p2;Semaine|Week:p2@3;Année|YTD:p1@14;30 jours|30 days:spark";
const COUNTRIES =
  "États-Unis|United States;Zone euro|Euro area;Royaume-Uni|United Kingdom;Japon|Japan;Chine|China;Canada;Suisse|Switzerland;Australie|Australia";
const MATURITIES = "1M;3M;6M;1A|1Y;2A|2Y;3A|3Y;5A|5Y;7A|7Y;10A|10Y;20A|20Y;30A|30Y";
const CURRENCIES = "USD;EUR;GBP;JPY;CHF;AUD;CAD;NZD";
const STRIKES =
  "−10 %|−10%;−7,5 %|−7.5%;−5 %|−5%;−2,5 %|−2.5%;0 %|0%;+2,5 %|+2.5%;+5 %|+5%;+7,5 %|+7.5%;+10 %|+10%";
const EXPIRIES = "1 j|1d;7 j|7d;14 j|14d;30 j|30d;60 j|60d;90 j|90d;180 j|180d;365 j|365d";
const YEARS = "2019;2020;2021;2022;2023;2024;2025";
const MONTHS = "Jan;Fév|Feb;Mar;Avr|Apr;Mai|May;Juin|Jun;Juil|Jul;Août|Aug;Sep;Oct;Nov;Déc|Dec";
const EDGAR = "SEC EDGAR (public)";
const EQUITY = "Fournisseur de cours d'actions|Equity price provider";

export const SCREENS: readonly Screen[] = [
  // Marchés
  {
    code: "LISTE",
    aliases: ["WATCH", "WATCHLIST"],
    needs:
      "Cours multi-actifs : crypto Binance, puis futures, forex et actions|Multi-asset prices: Binance crypto, then futures, forex and equities",
    phase: 4,
    tabs: [
      tab(
        "Tous|All",
        row(
          1,
          table(
            "Liste de surveillance|Watchlist",
            "Symbole|Symbol;Bid:n2@400;Ask:n2@400;Dernier|Last:n2@400;Var. %|Chg %:p2;Volume:n0@90000;Position jour|Day range:part;VWAP:n2@400;RSI 14:n0@50;Séance|Session:spark",
            "BTCUSDT;ETHUSDT;SOLUSDT;XAUUSD;XAGUSD;EURUSD;GBPUSD;USDJPY;ES;NQ;CL;GC;6E;AAPL;NVDA;MSFT;TSLA",
          ),
        ),
      ),
    ],
  },
  {
    code: "MONDE",
    aliases: ["WORLD"],
    needs:
      "Cours d'indices, devises, taux, matières premières et crypto|Index, currency, rate, commodity and crypto prices",
    phase: 7,
    tabs: [
      tab(
        "Vue d'ensemble|Overview",
        row(
          5,
          table(
            "Indices",
            `Indice|Index;${MOVES}`,
            "S&P 500;Nasdaq 100;Dow Jones;Russell 2000;Euro Stoxx 50;DAX;CAC 40;FTSE 100;Nikkei 225;Hang Seng",
          ),
          table(
            "Devises|Currencies",
            `Paire|Pair;${MOVES}`,
            "DXY;EURUSD;GBPUSD;USDJPY;USDCHF;AUDUSD;USDCAD;NZDUSD;EURGBP;EURJPY",
          ),
        ),
        row(
          4,
          table(
            "Matières premières|Commodities",
            `Contrat|Contract;${MOVES}`,
            "Or|Gold;Argent|Silver;Cuivre|Copper;WTI;Brent;Gaz naturel|Natural gas;Blé|Wheat",
          ),
          table(
            "Taux et volatilité|Rates and volatility",
            `Référence|Reference;${MOVES}`,
            "US 2A|US 2Y;US 10A|US 10Y;US 30A|US 30Y;Bund 10A|Bund 10Y;VIX;MOVE;BTC",
          ),
        ),
      ),
      tab(
        "Comparaison|Comparison",
        row(
          1,
          plot(
            "Performance depuis le 1er janvier, base 100|Year-to-date performance, base 100",
            "Actions|Equities;Obligations|Bonds;Or|Gold;Bitcoin",
            { around: 100 },
          ),
        ),
      ),
    ],
  },
  {
    code: "CARTE",
    aliases: ["MAP", "TREEMAP"],
    needs: EQUITY,
    phase: 7,
    tabs: [
      tab(
        "Secteurs|Sectors",
        row(
          1,
          tree(
            "Taille : capitalisation. Couleur : variation du jour.|Size: market cap. Colour: day change.",
            "Technologie|Technology;Santé|Health care;Finance|Financials;Consommation|Consumer;Industrie|Industrials;Énergie|Energy;Communication|Communication;Services publics|Utilities",
          ),
        ),
      ),
      tab(
        "Tableau|Table",
        row(
          1,
          table(
            "Secteurs|Sectors",
            "Secteur|Sector;Jour|Day:p2;Semaine|Week:p2@3;Mois|Month:p2@5;Année|YTD:p1@14;En hausse|Advancing:part;Volume relatif|Relative volume:n2@1;30 jours|30 days:spark",
            "Technologie|Technology;Santé|Health care;Finance|Financials;Consommation|Consumer;Industrie|Industrials;Énergie|Energy;Communication|Communication;Services publics|Utilities;Immobilier|Real estate;Matériaux|Materials",
          ),
        ),
      ),
    ],
  },
  {
    code: "INFO",
    aliases: ["DES", "FICHE"],
    needs: "Référentiel d'instruments de chaque fournisseur|Each provider's instrument reference",
    phase: 4,
    tabs: [
      tab(
        "Fiche|Profile",
        row(
          2,
          facts(
            "Instrument",
            "Symbole|Symbol:t@TEST-1;Nom|Name:t@Instrument de test;Place|Venue:t@Bourse de test;Devise|Currency:t@USD;Taille du tick|Tick size:n2@1;Valeur du tick|Tick value:n2@10;Multiplicateur|Multiplier:n0@50;Marge initiale|Initial margin:n0@12000",
          ),
          facts(
            "Séance|Session",
            "Dernier|Last:n2@4000;Var. %|Chg %:p2;Haut|High:n2@4000;Bas|Low:n2@4000;Volume:n0@900000;Position ouverte|Open interest:n0@400000;Écart bid-ask|Spread:n2@1;Volatilité 20 j|20-day volatility:r1@18",
          ),
        ),
        row(
          3,
          [
            plot("Cours sur un an|One-year price", "Clôture|Close", {
              style: "area",
              around: 4000,
            }),
            3,
          ],
          [
            table(
              "Contrats|Contracts",
              "Échéance|Expiry;Dernier|Last:n2@4000;Volume:n0@90000;Écart|Spread:c2@8",
              "Mars|March;Juin|June;Septembre|September;Décembre|December",
            ),
            2,
          ],
        ),
      ),
      tab(
        "Horaires|Hours",
        row(
          1,
          table(
            "Séances, heure de la bourse|Sessions, exchange time",
            "Séance|Session;Ouverture|Open:time;Clôture|Close:time;Ordres acceptés|Orders accepted:t@Oui,Non",
            "Pré-ouverture|Pre-open;Séance principale|Regular;Après clôture|Post-close;Nuit|Overnight",
          ),
        ),
      ),
    ],
  },
  {
    code: "CRYPTO",
    aliases: ["FUNDING", "PERP"],
    needs:
      "Contrats perpétuels : Binance, Bybit, OKX, Hyperliquid (publics)|Perpetual contracts: Binance, Bybit, OKX, Hyperliquid (public)",
    phase: 4,
    note: "La carte de liquidations est un modèle : elle sera toujours marquée ESTIMÉ.|The liquidation map is a model: it will always be marked ESTIMATED.",
    tabs: [
      tab(
        "Dérivés|Derivatives",
        row(
          2,
          table(
            "Par bourse|By exchange",
            "Bourse|Exchange;Position ouverte M$|Open interest $M:n0@6000;24 h|24h:p1@4;Funding 8 h|8h funding:p3@0.02;Base|Basis:p2@0.1;Long / short:n2@1;Volume M$|Volume $M:n0@14000",
            "Binance;Bybit;OKX;Hyperliquid;Deribit;Coinbase",
          ),
          plot("Liquidations par heure, M$|Hourly liquidations, $M", "Longs;Shorts", {
            style: "bars",
            opposite: true,
            around: 12,
            digits: 1,
          }),
        ),
        row(
          2,
          plot("Position ouverte, G$|Open interest, $B", "Total", { style: "area", around: 34 }),
          plot("Funding annualisé|Annualised funding", "BTC;ETH", { around: 9, unit: "%" }),
        ),
        row(
          2,
          plot(
            "CVD comptant et perpétuels|Spot and perpetual CVD",
            "Comptant|Spot;Perpétuels|Perpetuals",
            { around: 400 },
          ),
          plot(
            "Niveaux de liquidation probables, M$ ESTIMÉ|Likely liquidation levels, $M ESTIMATED",
            "Longs;Shorts",
            { style: "bars", opposite: true, around: 60, x: STRIKES },
          ),
        ),
      ),
    ],
  },
  {
    code: "FX",
    aliases: ["DEVISES", "FOREX"],
    needs:
      "Cours de change : Twelve Data ou pont MetaTrader 5|Currency prices: Twelve Data or MetaTrader 5 bridge",
    phase: 4,
    tabs: [
      tab(
        "Matrice|Matrix",
        row(
          3,
          [
            matrix(
              "Variation du jour en %, ligne contre colonne|Day change in %, row against column",
              CURRENCIES,
              CURRENCIES,
            ),
            3,
          ],
          [
            plot("Force relative|Relative strength", "Score", {
              style: "bars",
              around: 3,
              x: CURRENCIES,
            }),
            2,
          ],
        ),
        row(
          2,
          table(
            "Paires principales|Major pairs",
            "Paire|Pair;Bid:n5@1;Ask:n5@1;Écart, pips|Spread, pips:n1@1;Jour|Day:p2;Points forward 1M|1M forward points:c1@12;Carry annuel|Annual carry:p2;Vol. implicite 1M|1M implied vol.:r1@8;Séance|Session:spark",
            "EURUSD;GBPUSD;USDJPY;USDCHF;AUDUSD;USDCAD;NZDUSD",
          ),
        ),
      ),
      tab(
        "Volatilité|Volatility",
        row(
          1,
          matrix(
            "Volatilité implicite à la monnaie, %|At-the-money implied volatility, %",
            "EURUSD;GBPUSD;USDJPY;USDCHF;AUDUSD;USDCAD",
            "1S|1W;1M;3M;6M;1A|1Y",
            { scale: "plain", around: 9, digits: 1 },
          ),
        ),
      ),
    ],
  },
  {
    code: "METAUX",
    aliases: ["METALS", "OR"],
    needs:
      "Futures COMEX, taux réels FRED, rapports CFTC|COMEX futures, FRED real rates, CFTC reports",
    phase: 4,
    tabs: [
      tab(
        "Or|Gold",
        row(
          1,
          facts(
            "Métaux|Metals",
            "Or|Gold:n2@2600;Argent|Silver:n2@31;Platine|Platinum:n2@980;Palladium:n2@950;Or / argent|Gold / silver:n1@85;Or / cuivre|Gold / copper:n0@600;Taux réel 10A|10Y real yield:r2@2;DXY:n2@104",
          ),
        ),
        row(
          3,
          plot(
            "Or et taux réel américain, base 100|Gold and US real yield, base 100",
            "Or|Gold;Taux réel 10A|10Y real yield",
            { around: 100 },
          ),
          plot("Ratio or / argent|Gold / silver ratio", "Ratio", { style: "area", around: 85 }),
        ),
        row(
          3,
          plot(
            "Saisonnalité de l'or, variation moyenne|Gold seasonality, average change",
            "Moyenne|Average",
            { style: "bars", x: MONTHS, around: 2, unit: "%" },
          ),
          plot("Positions des gestionnaires, contrats nets|Managed money, net contracts", "Net", {
            style: "bars",
            around: 150000,
            digits: 0,
          }),
        ),
      ),
    ],
  },
  {
    code: "ENERGIE",
    aliases: ["ENERGY", "PETROLE"],
    needs:
      "Futures NYMEX et ICE, stocks de l'EIA (public)|NYMEX and ICE futures, EIA inventories (public)",
    phase: 4,
    tabs: [
      tab(
        "Pétrole et gaz|Oil and gas",
        row(
          3,
          plot(
            "Courbe à terme du WTI|WTI forward curve",
            "Aujourd'hui|Today;Il y a un mois|One month ago",
            { x: MONTHS, around: 72, digits: 2 },
          ),
          plot(
            "Stocks de brut américains, M barils|US crude inventories, M barrels",
            "Cette année|This year;Moyenne 5 ans|5-year average",
            { around: 430, x: MONTHS },
          ),
        ),
        row(
          2,
          table(
            "Contrats|Contracts",
            `Contrat|Contract;${MOVES}`,
            "WTI;Brent;Essence RBOB|RBOB gasoline;Fioul|Heating oil;Gaz Henry Hub|Henry Hub gas;Gaz TTF|TTF gas",
          ),
          table(
            "Écarts|Spreads",
            "Écart|Spread;Dernier|Last:n2@8;Var.|Chg:c2;Moyenne 1 an|1Y average:n2@8;Percentile:part",
            "Brent − WTI;Crack 3-2-1;WTI M1 − M2;WTI M1 − M12;TTF − Henry Hub",
          ),
        ),
      ),
    ],
  },
  {
    code: "COT",
    aliases: ["CFTC"],
    needs: "Rapports COT de la CFTC (public, hebdomadaire)|CFTC COT reports (public, weekly)",
    phase: 7,
    note: "Positions du mardi, publiées le vendredi.|Tuesday positions, published on Friday.",
    tabs: [
      tab(
        "Positions",
        row(
          3,
          table(
            "Gestionnaires et producteurs|Managed money and producers",
            "Marché|Market;Longs:n0@200000;Shorts:n0@120000;Net:c0@90000;Var. semaine|Week chg:c0@12000;Percentile 3 ans|3-year percentile:part;Position ouverte|Open interest:n0@500000;1 an|1 year:spark",
            "Or|Gold;Argent|Silver;WTI;Gaz naturel|Natural gas;EUR;GBP;JPY;S&P 500;Nasdaq 100;US 10A|US 10Y;Bitcoin",
          ),
        ),
        row(
          2,
          plot(
            "Position nette, contrats|Net position, contracts",
            "Gestionnaires|Managed money;Producteurs|Producers;Autres|Other",
            { style: "bars", around: 150000, digits: 0 },
          ),
        ),
      ),
    ],
  },
  // Options
  {
    code: "OPTIONS",
    aliases: ["CHAINEOPT", "OMON"],
    needs:
      "Deribit pour la crypto (public), puis OPRA ou CBOE|Deribit for crypto (public), then OPRA or CBOE",
    phase: 6,
    tabs: [
      tab(
        "Chaîne|Chain",
        row(
          1,
          facts(
            "Sous-jacent|Underlying",
            "Prix|Price:n2@98000;Var. %|Chg %:p2;Volatilité à la monnaie|ATM volatility:r1@52;IV rank:part;Put / call:n2@0.8;Mouvement attendu|Expected move:r1@4;Max pain:n0@98000;Échéance|Expiry:date",
          ),
        ),
        row(
          6,
          table(
            "Calls à gauche, puts à droite|Calls on the left, puts on the right",
            "Theta C:c2@40;Gamma C:n5@0.0001;Delta C:n2@0.5;OI C:n0@900;Vol. C:n0@200;IV C:r1@52;Bid C:n0@2100;Ask C:n0@2100;Strike:n0@98000;Bid P:n0@1900;Ask P:n0@1900;IV P:r1@54;Vol. P:n0@200;OI P:n0@800;Delta P:c2@0.5;Gamma P:n5@0.0001;Theta P:c2@40",
            21,
          ),
        ),
      ),
      tab(
        "Échéances|Expiries",
        row(
          1,
          table(
            "Résumé par échéance|Summary by expiry",
            "Échéance|Expiry;IV à la monnaie|ATM IV:r1@52;Skew 25Δ:c1@4;Mouvement attendu|Expected move:r1@5;OI calls:n0@21000;OI puts:n0@17000;Put / call:n2@0.8;Volume:n0@9000;Max pain:n0@98000",
            EXPIRIES,
          ),
          plot("Position ouverte par échéance|Open interest by expiry", "Calls;Puts", {
            style: "bars",
            opposite: true,
            x: EXPIRIES,
            around: 20000,
            digits: 0,
          }),
        ),
      ),
    ],
  },
  {
    code: "VOL",
    aliases: ["VOLATILITE", "SURFACE"],
    needs: "Chaîne d'options : Deribit, puis OPRA ou CBOE|Option chain: Deribit, then OPRA or CBOE",
    phase: 6,
    tabs: [
      tab(
        "Surface",
        row(
          3,
          [surface("Volatilité implicite, %|Implied volatility, %", EXPIRIES, STRIKES), 3],
          [
            matrix("Volatilité implicite, %|Implied volatility, %", EXPIRIES, STRIKES, {
              scale: "plain",
              around: 52,
              digits: 1,
            }),
            3,
          ],
        ),
        row(
          2,
          plot("Smile par échéance|Smile by expiry", "7 j|7d;30 j|30d;90 j|90d", {
            x: STRIKES,
            around: 52,
            unit: "%",
          }),
          plot("Structure par terme|Term structure", "À la monnaie|ATM;Réalisée|Realised", {
            x: EXPIRIES,
            around: 50,
            unit: "%",
          }),
        ),
      ),
      tab(
        "Historique|History",
        row(
          1,
          plot(
            "Volatilité implicite et réalisée, 30 jours|30-day implied and realised volatility",
            "Implicite|Implied;Réalisée|Realised",
            { around: 50, unit: "%" },
          ),
        ),
        row(
          1,
          plot(
            "Cône de volatilité réalisée|Realised volatility cone",
            "Minimum;Médiane|Median;Maximum;Actuelle|Current",
            { x: EXPIRIES, around: 50, unit: "%" },
          ),
        ),
      ),
    ],
  },
  {
    code: "GEX",
    aliases: ["GAMMA", "EXPOSITION"],
    needs:
      "Position ouverte et volatilité par strike : Deribit, puis OPRA|Open interest and volatility by strike: Deribit, then OPRA",
    phase: 6,
    note: "Convention « calls positifs, puts négatifs » : une hypothèse, réglable, pas une position réelle des teneurs de marché.|“Calls positive, puts negative” is an adjustable assumption, not the real position of market makers.",
    tabs: [
      tab(
        "Gamma",
        row(
          1,
          facts(
            "Niveaux|Levels",
            "GEX net, M$|Net GEX, $M:c0@420;Zero gamma:n0@97400;Call wall:n0@102000;Put wall:n0@92000;DEX, M$|DEX, $M:c0@900;Vanna, M$|Vanna, $M:c0@60;Charm, M$|Charm, $M:c0@30;Régime|Regime:t@Gamma positif",
          ),
        ),
        row(
          5,
          plot("Exposition par strike, M$ pour 1 %|Exposure by strike, $M per 1%", "Calls;Puts", {
            style: "bars",
            opposite: true,
            around: 90,
            digits: 0,
            x: "88 k;90 k;92 k;94 k;95 k;96 k;97 k;98 k;99 k;100 k;102 k;104 k;106 k;108 k;110 k",
          }),
          matrix(
            "Gamma par strike et échéance, M$|Gamma by strike and expiry, $M",
            "110 k;108 k;106 k;104 k;102 k;100 k;98 k;96 k;94 k;92 k;90 k",
            "1 j|1d;7 j|7d;14 j|14d;30 j|30d;60 j|60d;90 j|90d",
            { around: 40, digits: 0 },
          ),
        ),
        row(
          3,
          plot(
            "Profil de couverture selon le prix, M$|Hedging profile by price, $M",
            "Gamma net|Net gamma",
            { style: "area", around: 200, digits: 0, x: STRIKES },
          ),
        ),
      ),
    ],
  },
  {
    code: "FLUX",
    aliases: ["OPTFLOW", "SWEEPS"],
    needs: "Transactions d'options : Deribit, puis OPRA|Option trades: Deribit, then OPRA",
    phase: 6,
    tabs: [
      tab(
        "Transactions|Trades",
        row(
          4,
          table(
            "Flux d'options|Option flow",
            "Heure|Time:time;Sous-jacent|Underlying:t@BTC,ETH;Type:t@Call,Put;Strike:n0@98000;Échéance|Expiry:date;Sens|Side:t@Achat,Vente,Déduit;Genre|Kind:t@Bloc,Sweep,Simple,Jambes;Taille|Size:n0@120;Prime, k$|Premium, $k:n0@450;Vol. / OI:n2@1;IV:r1@52;Delta:n2@0.4",
            26,
          ),
        ),
        row(
          2,
          plot("Prime nette cumulée, M$|Cumulative net premium, $M", "Calls;Puts", { around: 12 }),
          plot("Delta net du flux, M$|Net flow delta, $M", "Delta", { style: "bars", around: 8 }),
        ),
      ),
    ],
  },
  // Macro
  {
    code: "ACTU",
    aliases: ["NEWS"],
    needs:
      "Flux RSS officiels des banques centrales et des bourses ; fil sous licence en option|Official central bank and exchange RSS feeds; licensed wire optional",
    phase: 7,
    tabs: [tab("Fil|Feed", row(1, news("Actualités|News")))],
  },
  {
    code: "CAL",
    aliases: ["ECO", "CALENDRIER"],
    needs:
      "Dates officielles BLS, BCE, Eurostat ; consensus souvent payant|Official BLS, ECB and Eurostat dates; consensus is often paid",
    phase: 7,
    tabs: [
      tab(
        "Semaine|Week",
        row(
          3,
          table(
            "Annonces|Releases",
            "Date:date;Heure|Time:time;Pays|Country:t@US,EU,UK,JP,CN;Annonce|Release:t@Emploi,Inflation,PIB,Indice des directeurs d'achat,Ventes au détail;Importance:part;Précédent|Previous:n1@3;Consensus:n1@3;Publié|Actual:n1@3;Surprise:c1;Réaction EURUSD|EURUSD move:p2@0.4",
            22,
          ),
        ),
        row(
          2,
          plot(
            "Historique de l'annonce choisie|History of the selected release",
            "Publié|Actual;Consensus",
            { around: 3, unit: "%" },
          ),
          plot(
            "Réaction moyenne du prix après l'annonce|Average price move after the release",
            "Surprise positive|Positive surprise;Surprise négative|Negative surprise",
            { x: "0;5 min;15 min;30 min;1 h;2 h;4 h", around: 0.3, digits: 2, unit: "%" },
          ),
        ),
      ),
    ],
  },
  {
    code: "MACRO",
    aliases: ["ECONOMIE"],
    needs:
      "FRED, BCE, Eurostat, Banque mondiale, BLS (publics)|FRED, ECB, Eurostat, World Bank, BLS (public)",
    phase: 7,
    tabs: [
      tab(
        "Tableau de bord|Dashboard",
        row(
          3,
          table(
            "Indicateurs par pays|Indicators by country",
            "Pays|Country;PIB an|GDP YoY:p1@2;Inflation:r1@3;Inflation sous-jacente|Core inflation:r1@3;Chômage|Unemployment:n1@5;Taux directeur|Policy rate:n2@3;Dette / PIB|Debt / GDP:n0@95;PMI:n1@50;Inflation 5 ans|5-year inflation:spark",
            COUNTRIES,
          ),
        ),
        row(
          3,
          plot(
            "Inflation, variation annuelle|Inflation, year on year",
            "États-Unis|United States;Zone euro|Euro area;Royaume-Uni|United Kingdom;Japon|Japan",
            { around: 3, unit: "%" },
          ),
          plot("Croissance du PIB|GDP growth", "États-Unis|United States;Zone euro|Euro area", {
            style: "bars",
            around: 2,
            unit: "%",
            x: YEARS,
          }),
        ),
      ),
      tab(
        "Séries|Series",
        row(
          1,
          plot("Série choisie|Selected series", "Série|Series", { style: "area", around: 100 }),
        ),
        row(
          1,
          table(
            "Catalogue",
            "Série|Series;Source:t@FRED,BCE,Eurostat;Fréquence|Frequency:t@Mensuelle,Trimestrielle;Dernière valeur|Latest:n2@100;Date:date",
            "Emploi non agricole|Nonfarm payrolls;Masse monétaire M2|M2 money supply;Ventes au détail|Retail sales;Production industrielle|Industrial production;Confiance|Confidence",
          ),
        ),
      ),
    ],
  },
  {
    code: "BANQUES",
    aliases: ["CENTRALBANKS", "FED", "BCE"],
    needs:
      "Sites officiels des banques centrales ; futures de taux pour les probabilités|Official central bank sites; rate futures for probabilities",
    phase: 7,
    note: "Probabilités déduites des futures : la méthode sera affichée avec le résultat.|Probabilities derived from futures: the method will be shown with the result.",
    tabs: [
      tab(
        "Taux directeurs|Policy rates",
        row(
          2,
          table(
            "Banques centrales|Central banks",
            "Banque|Bank;Taux|Rate:n2@3;Dernière décision|Last move:c2@0.25;Date:date;Prochaine réunion|Next meeting:date;Baisse|Cut:part;Statu quo|Hold:part;Hausse|Hike:part",
            "Fed;BCE|ECB;Banque d'Angleterre|Bank of England;Banque du Japon|Bank of Japan;BNS|SNB;Banque du Canada|Bank of Canada;RBA",
          ),
        ),
        row(
          2,
          plot(
            "Trajectoire attendue du taux|Expected rate path",
            "Fed;BCE|ECB;Banque d'Angleterre|Bank of England",
            { x: "Réunion 1|Meeting 1;2;3;4;5;6;7;8", around: 3.5, digits: 2, unit: "%" },
          ),
          news("Discours et communiqués|Speeches and statements"),
        ),
      ),
    ],
  },
  {
    code: "TAUX",
    aliases: ["RATES", "COURBE"],
    needs: "Trésor américain, BCE et FRED (publics)|US Treasury, ECB and FRED (public)",
    phase: 7,
    tabs: [
      tab(
        "Courbes|Curves",
        row(
          3,
          plot(
            "Courbe des taux souverains|Sovereign yield curve",
            "États-Unis|United States;Allemagne|Germany;France;Japon|Japan",
            { x: MATURITIES, around: 3.5, digits: 2, unit: "%" },
          ),
          plot(
            "Courbe américaine dans le temps|US curve over time",
            "Aujourd'hui|Today;Il y a un mois|One month ago;Il y a un an|One year ago",
            { x: MATURITIES, around: 4, digits: 2, unit: "%" },
          ),
        ),
        row(
          2,
          table(
            "Rendements|Yields",
            "Pays|Country;2A|2Y:n2@3;5A|5Y:n2@3;10A|10Y:n2@3;30A|30Y:n2@4;Pente 2-10|2s10s:c0@40;Écart Bund|Bund spread:c0@80;Var. jour, pb|Day chg, bp:c1@4;Taux réel 10A|10Y real:n2@1",
            "États-Unis|United States;Allemagne|Germany;France;Italie|Italy;Espagne|Spain;Royaume-Uni|United Kingdom;Japon|Japan",
          ),
          plot("Pente américaine 2-10 ans, points de base|US 2s10s slope, basis points", "2-10", {
            style: "area",
            around: 40,
            digits: 0,
          }),
        ),
      ),
    ],
  },
  // Entreprises
  {
    code: "FUND",
    aliases: ["FA", "FONDAMENTAUX"],
    needs: EDGAR,
    phase: 7,
    tabs: [
      tab(
        "Résumé|Summary",
        row(
          1,
          facts(
            "Ratios",
            "PER|P/E:n1@24;EV / EBITDA:n1@16;Prix / ventes|P/S:n1@6;Rendement FCF|FCF yield:r1@4;ROE:r1@28;Marge nette|Net margin:r1@21;Dette nette / EBITDA|Net debt / EBITDA:n1@1;Croissance 5 ans|5-year growth:p1@11",
          ),
        ),
        row(
          3,
          plot(
            "Chiffre d'affaires et résultat net, G$|Revenue and net income, $B",
            "Chiffre d'affaires|Revenue;Résultat net|Net income",
            { style: "bars", x: YEARS, around: 80 },
          ),
          plot("Marges|Margins", "Brute|Gross;Opérationnelle|Operating;Nette|Net", {
            x: YEARS,
            around: 35,
            unit: "%",
          }),
          plot("Revenus par segment, G$|Revenue by segment, $B", "Segment A;Segment B;Segment C", {
            style: "stack",
            x: YEARS,
            around: 30,
          }),
        ),
      ),
      tab(
        "Résultat|Income",
        row(
          1,
          table(
            "Compte de résultat, M$|Income statement, $M",
            "Poste|Item;2021:n0@60000;2022:n0@66000;2023:n0@71000;2024:n0@78000;2025:n0@86000;Croissance|Growth:p1@9;Tendance|Trend:spark",
            "Chiffre d'affaires|Revenue;Coût des ventes|Cost of sales;Marge brute|Gross profit;Recherche|R&D;Frais généraux|SG&A;Résultat opérationnel|Operating income;Intérêts|Interest;Impôts|Tax;Résultat net|Net income;BPA dilué|Diluted EPS",
          ),
        ),
      ),
      tab(
        "Bilan|Balance sheet",
        row(
          1,
          table(
            "Bilan, M$|Balance sheet, $M",
            "Poste|Item;2021:n0@60000;2022:n0@66000;2023:n0@71000;2024:n0@78000;2025:n0@86000;Tendance|Trend:spark",
            "Trésorerie|Cash;Créances|Receivables;Stocks|Inventory;Immobilisations|Fixed assets;Total actif|Total assets;Fournisseurs|Payables;Dette|Debt;Capitaux propres|Equity",
          ),
        ),
      ),
      tab(
        "Trésorerie|Cash flow",
        row(
          1,
          table(
            "Flux de trésorerie, M$|Cash flow, $M",
            "Poste|Item;2021:c0@20000;2022:c0@20000;2023:c0@20000;2024:c0@20000;2025:c0@20000;Tendance|Trend:spark",
            "Exploitation|Operating;Investissement|Investing;Financement|Financing;Rachats d'actions|Buybacks;Dividendes|Dividends;Flux disponible|Free cash flow",
          ),
        ),
      ),
    ],
  },
  {
    code: "PAIRS",
    aliases: ["COMPS", "COMPARABLES"],
    needs: `${EDGAR} + cours d'actions|${EDGAR} + equity prices`,
    phase: 7,
    tabs: [
      tab(
        "Comparables|Peers",
        row(
          3,
          table(
            "Multiples et croissance|Multiples and growth",
            "Société|Company;Capitalisation G$|Market cap $B:n0@400;PER|P/E:n1@24;EV / EBITDA:n1@15;Prix / ventes|P/S:n1@6;Croissance|Growth:p1@11;Marge nette|Net margin:r1@19;ROE:r1@24;Rang de valeur|Value rank:part;1 an|1 year:spark",
            "Société A|Company A;Société B|Company B;Société C|Company C;Société D|Company D;Société E|Company E;Médiane|Median",
          ),
        ),
        row(
          2,
          plot(
            "Performance relative, base 100|Relative performance, base 100",
            "Société A|Company A;Société B|Company B;Société C|Company C;Secteur|Sector",
            { around: 100 },
          ),
        ),
      ),
    ],
  },
  {
    code: "RESULTATS",
    aliases: ["EARNINGS"],
    needs:
      "Dates et estimations : fournisseur de consensus|Dates and estimates: consensus provider",
    phase: 7,
    tabs: [
      tab(
        "Calendrier|Calendar",
        row(
          3,
          table(
            "Publications|Reports",
            "Date:date;Société|Company:t@Société A,Société B,Société C;Moment|When:t@Avant ouverture,Après clôture;BPA attendu|EPS est.:n2@2;BPA publié|EPS actual:n2@2;Surprise:p1@5;CA attendu M$|Rev. est. $M:n0@9000;Mouvement attendu|Expected move:r1@5;Réaction|Reaction:p1@5",
            16,
          ),
        ),
        row(
          2,
          plot(
            "Surprises des huit derniers trimestres|Last eight quarterly surprises",
            "Surprise",
            { style: "bars", x: "T1;T2;T3;T4;T5;T6;T7;T8", around: 6, unit: "%" },
          ),
          plot(
            "Dérive moyenne après publication|Average drift after report",
            "Surprise positive|Positive surprise;Surprise négative|Negative surprise",
            { x: "J-5|D-5;J-1|D-1;J|D;J+1|D+1;J+5|D+5;J+10|D+10;J+20|D+20", around: 3, unit: "%" },
          ),
        ),
      ),
    ],
  },
  {
    code: "ANALYSTES",
    aliases: ["ANR"],
    needs: "Source sous licence|Licensed source",
    phase: 7,
    tabs: [
      tab(
        "Avis|Ratings",
        row(
          1,
          facts(
            "Consensus",
            "Objectif moyen|Mean target:n2@210;Potentiel|Upside:p1@9;Achat|Buy:n0@24;Conserver|Hold:n0@11;Vendre|Sell:n0@3;Révisions 30 j|30-day revisions:c0@4",
          ),
        ),
        row(
          3,
          table(
            "Dernières recommandations|Latest ratings",
            "Date:date;Courtier|Broker:t@Courtier A,Courtier B,Courtier C;Avis|Rating:t@Achat,Conserver,Vendre;Objectif|Target:n0@210;Ancien objectif|Previous target:n0@200;Changement|Change:t@Relevé,Abaissé,Maintenu",
            14,
          ),
          plot(
            "Objectif moyen et cours|Mean target and price",
            "Cours|Price;Objectif moyen|Mean target",
            { around: 200 },
          ),
        ),
      ),
    ],
  },
  {
    code: "ACTIONNAIRES",
    aliases: ["HOLDERS", "13F"],
    needs: EDGAR,
    phase: 7,
    note: "Une déclaration 13F est publiée jusqu'à 45 jours après la fin du trimestre : sa date réelle est toujours affichée.|A 13F filing appears up to 45 days after quarter end: its real date is always shown.",
    tabs: [
      tab(
        "Institutions",
        row(
          1,
          table(
            "Détenteurs|Holders",
            "Détenteur|Holder:t@Fonds A,Fonds B,Fonds C;Actions, M|Shares, M:n1@90;Part du capital|Stake:r2@4;Variation|Change:p1@6;Valeur M$|Value $M:n0@12000;Situation au|As of:date;Déposé le|Filed:date",
            18,
          ),
        ),
      ),
      tab(
        "Initiés|Insiders",
        row(
          1,
          table(
            "Transactions d'initiés|Insider trades",
            "Date:date;Fonction|Role:t@Directeur général,Directrice financière,Administrateur;Opération|Trade:t@Achat,Vente,Exercice;Actions|Shares:n0@12000;Prix|Price:n2@200;Valeur k$|Value $k:n0@2400;Déposé le|Filed:date",
            16,
          ),
        ),
      ),
    ],
  },
  {
    code: "DOCS",
    aliases: ["FILINGS"],
    needs: EDGAR,
    phase: 7,
    tabs: [
      tab(
        "Dépôts|Filings",
        row(
          1,
          table(
            "Documents réglementaires|Regulatory filings",
            "Déposé le|Filed:date;Formulaire|Form:t@10-K,10-Q,8-K,DEF 14A;Société|Company:t@Société A,Société B;Période|Period:date;Pages:n0@90;Changements depuis le précédent|Changes since previous:part",
            20,
          ),
        ),
      ),
    ],
  },
  {
    code: "EVENTS",
    aliases: ["DIVIDENDES", "OPA"],
    needs: `${EDGAR}, bourses|${EDGAR}, exchanges`,
    phase: 7,
    tabs: [
      tab(
        "Opérations|Events",
        row(
          1,
          table(
            "Dividendes, splits, introductions et fusions|Dividends, splits, listings and mergers",
            "Date:date;Société|Company:t@Société A,Société B,Société C;Opération|Event:t@Dividende,Split,Introduction,Fusion;Montant|Amount:n2@1;Rendement|Yield:r2@2;Détachement|Ex-date:date;Paiement|Payment:date",
            18,
          ),
        ),
      ),
    ],
  },
  {
    code: "CHAINE",
    aliases: ["SUPPLY", "FOURNISSEURS"],
    needs: "Source sous licence, ou dépôts réglementaires|Licensed source, or regulatory filings",
    phase: 7,
    tabs: [
      tab(
        "Relations",
        row(
          1,
          table(
            "Fournisseurs|Suppliers",
            "Société|Company:t@Société A,Société B,Société C;Pays|Country:t@US,TW,DE,KR;Part des achats|Share of purchases:part;Dépendance|Dependence:part;Cours, 1 mois|Price, 1 month:p1@6",
            12,
          ),
          table(
            "Clients|Customers",
            "Société|Company:t@Société D,Société E,Société F;Pays|Country:t@US,FR,JP;Part des ventes|Share of sales:part;Dépendance|Dependence:part;Cours, 1 mois|Price, 1 month:p1@6",
            12,
          ),
        ),
      ),
    ],
  },
  {
    code: "ESG",
    aliases: ["DURABILITE"],
    needs:
      "Rapports publiés par les entreprises, ou source sous licence|Company reports, or licensed source",
    phase: 7,
    tabs: [
      tab(
        "Indicateurs|Indicators",
        row(
          1,
          table(
            "Indicateurs déclarés|Reported indicators",
            "Indicateur|Indicator;Valeur|Value:n1@50;An précédent|Previous year:n1@50;Secteur|Sector:n1@50;Position:part;Méthode|Method:t@GHG Protocol,Déclaratif",
            "Émissions directes|Direct emissions;Émissions indirectes|Indirect emissions;Énergie renouvelable|Renewable energy;Eau|Water;Femmes cadres|Women in management;Administrateurs indépendants|Independent directors;Accidents|Accidents",
          ),
        ),
      ),
    ],
  },
  // Quant
  {
    code: "SCAN",
    aliases: ["SCREENER", "EQS"],
    needs: "Historique multi-actifs|Multi-asset history",
    phase: 7,
    tabs: [
      tab(
        "Résultats|Results",
        row(
          1,
          table(
            "Règles actives|Active rules",
            "Règle|Rule:t@Delta empilé acheteur,RSI < 30,Volume relatif > 2;Période|Interval:t@1m,5m,1h,1d;Condition:t@ET,OU;Instruments:n0@40",
            3,
          ),
        ),
        row(
          4,
          table(
            "Instruments trouvés|Matches",
            "Symbole|Symbol:t@TEST-A,TEST-B,TEST-C,TEST-D;Signal:t@Déséquilibre,Excès,Cassure;Var. %|Chg %:p2;Volume relatif|Relative volume:n1@2;Delta:c0@900;RSI:n0@50;Distance VWAP|VWAP distance:p2@1;IV rank:part;PER|P/E:n1@20;Séance|Session:spark",
            24,
          ),
        ),
      ),
    ],
  },
  {
    code: "CORR",
    aliases: ["CORRELATION", "BETA"],
    needs: "Historique multi-actifs|Multi-asset history",
    phase: 5,
    tabs: [
      tab(
        "Corrélations|Correlations",
        row(
          3,
          matrix(
            "Corrélation des rendements quotidiens, 60 jours|Daily return correlation, 60 days",
            "BTC;ETH;S&P 500;Nasdaq;Or|Gold;DXY;WTI;US 10A|US 10Y",
            "BTC;ETH;S&P 500;Nasdaq;Or|Gold;DXY;WTI;US 10A|US 10Y",
          ),
          plot("Corrélation glissante|Rolling correlation", "BTC × Nasdaq;Or × DXY|Gold × DXY", {
            around: 0.6,
            digits: 2,
          }),
        ),
        row(
          2,
          table(
            "Paires cointégrées|Cointegrated pairs",
            "Paire|Pair:t@A × B,C × D,E × F;Bêta|Beta:n2@1;Demi-vie, jours|Half-life, days:n1@9;Valeur p|p-value:n3@0.03;Écart z|z-score:c2@2;90 jours|90 days:spark",
            8,
          ),
        ),
      ),
    ],
  },
  {
    code: "LAB",
    aliases: ["QUANT", "BACKTEST"],
    needs: "Moteur de backtest et Python|Backtest engine and Python",
    phase: 5,
    note: "Chaque rapport affichera les hypothèses, les coûts, le nombre d'essais et les biais possibles.|Every report will show assumptions, costs, number of trials and possible biases.",
    tabs: [
      tab(
        "Rapport|Report",
        row(
          1,
          facts(
            "Statistiques|Statistics",
            "Rendement annuel|Annual return:p1@14;Volatilité|Volatility:r1@11;Sharpe:n2@1;Sharpe dégonflé|Deflated Sharpe:n2@1;Drawdown maximal|Max drawdown:c1@12;Profit factor:n2@1;Espérance, R|Expectancy, R:c2@0.3;Essais effectués|Trials run:n0@120",
          ),
        ),
        row(
          4,
          [
            plot(
              "Capital après coûts, base 100|Equity after costs, base 100",
              "Stratégie|Strategy;Référence|Benchmark",
              { around: 100 },
            ),
            3,
          ],
          [
            matrix("Rendement mensuel, %|Monthly return, %", "2023;2024;2025;2026", MONTHS, {
              around: 4,
              digits: 1,
            }),
            3,
          ],
        ),
        row(
          3,
          plot("Drawdown|Drawdown", "Drawdown", { style: "area", around: -8, unit: "%" }),
          plot("Répartition des trades, R|Trade distribution, R", "Trades", {
            style: "bars",
            x: "−3;−2;−1;0;1;2;3;4;5",
            around: 60,
            digits: 0,
          }),
        ),
      ),
      tab(
        "Stabilité|Stability",
        row(
          1,
          matrix(
            "Sharpe selon les paramètres|Sharpe by parameters",
            "10;15;20;25;30;40;50;60",
            "1,0;1,5;2,0;2,5;3,0;3,5;4,0",
            { around: 1.4 },
          ),
          plot(
            "Monte-Carlo : capital final|Monte Carlo: final equity",
            "5 %|5%;Médiane|Median;95 %|95%",
            { around: 100 },
          ),
        ),
      ),
      tab(
        "Prop firm",
        row(
          1,
          facts(
            "Règles et simulation|Rules and simulation",
            "Perte quotidienne|Daily loss:r1@5;Perte maximale|Max loss:r1@10;Objectif|Target:r1@8;Jours minimum|Minimum days:n0@5;Réussite simulée|Simulated pass rate:part;Durée médiane, jours|Median duration, days:n0@18",
          ),
        ),
        row(
          4,
          plot(
            "Trajectoires simulées|Simulated paths",
            "Essai 1|Path 1;Essai 2|Path 2;Essai 3|Path 3;Essai 4|Path 4",
            { around: 100 },
          ),
        ),
      ),
    ],
  },
  // Bureau
  {
    code: "REPLAY",
    aliases: ["REJOUER"],
    needs: "Lecteur des enregistrements locaux|Local recording player",
    phase: 3,
    tabs: [
      tab(
        "Séances|Sessions",
        row(
          1,
          table(
            "Enregistrements disponibles|Available recordings",
            "Jour|Day:date;Symbole|Symbol:t@BTCUSDT,ETHUSDT;Début|Start:time;Fin|End:time;Transactions|Trades:n0@900000;Carnet, Mo|Book, MB:n0@240;Trous|Gaps:n0@1",
            12,
          ),
        ),
        row(
          2,
          plot("Séance choisie|Selected session", "Prix|Price", {
            style: "area",
            around: 98000,
            digits: 0,
          }),
        ),
      ),
    ],
  },
  {
    code: "ALERTES",
    aliases: ["ALERTS"],
    needs: "Moteur d'alertes|Alert engine",
    phase: 3,
    tabs: [
      tab(
        "Alertes|Alerts",
        row(
          3,
          table(
            "Conditions",
            "Nom|Name:t@Prix BTC,Delta ETH,Mur de liquidité;Condition:t@Prix > niveau,Delta > seuil,Quantité > seuil;Symbole|Symbol:t@BTCUSDT,ETHUSDT;Période|Interval:t@1m,5m,1h;État|State:t@Active,En pause,Expirée;Canal|Channel:t@Bureau,Son,Telegram;Déclenchée|Triggered:n0@4;Expire|Expires:date",
            9,
          ),
        ),
        row(
          2,
          table(
            "Historique|History",
            "Heure|Time:time;Alerte|Alert:t@Prix BTC,Delta ETH;Valeur|Value:n2@98000;Prix 15 min après|Price 15 min later:p2@0.4",
            12,
          ),
        ),
      ),
    ],
  },
  {
    code: "TICKET",
    aliases: ["ORDRE", "TRADE"],
    needs:
      "Compte simulé ; le mode réel vient en phase 9|Simulated account; live mode comes in phase 9",
    phase: 3,
    note: "Aucun ordre réel : le premier compte sera un compte simulé.|No real orders: the first account will be simulated.",
    tabs: [
      tab(
        "Ordres|Orders",
        row(
          1,
          facts(
            "Compte simulé|Simulated account",
            "Capital|Equity:n2@50000;Marge utilisée|Used margin:part;P&L du jour|Day P&L:c2@320;P&L latent|Open P&L:c2@110;Perte quotidienne restante|Daily loss left:n0@1500;Ordres par minute|Orders per minute:n0@2",
          ),
        ),
        row(
          2,
          table(
            "Positions",
            "Symbole|Symbol:t@BTCUSDT,ETHUSDT;Sens|Side:t@Achat,Vente;Quantité|Quantity:n3@1;Entrée|Entry:n2@98000;Stop:n2@97000;Objectif|Target:n2@100000;P&L:c2@120;R:c2@1",
            3,
          ),
        ),
        row(
          2,
          table(
            "Ordres en attente|Working orders",
            "Heure|Time:time;Symbole|Symbol:t@BTCUSDT,ETHUSDT;Type:t@Limite,Stop,OCO;Sens|Side:t@Achat,Vente;Quantité|Quantity:n3@1;Prix|Price:n2@98000;État|State:t@En attente,Partiel",
            5,
          ),
        ),
      ),
    ],
  },
];
