import type { Text } from "../screens/model";

/** Secteurs : cryptomonnaies, puis jetons d'actions et de fonds. */
export const SECTORS = {
  l1: "Chaînes principales|Layer 1",
  l2: "Secondes couches|Layer 2",
  defi: "Finance décentralisée|DeFi",
  infra: "Infrastructure",
  ai: "Intelligence artificielle|AI",
  meme: "Memes",
  gaming: "Jeux et NFT|Gaming and NFT",
  rwa: "Actifs réels|Real-world assets",
  privacy: "Confidentialité|Privacy",
  payment: "Paiements|Payments",
  fan: "Jetons de supporters|Fan tokens",
  exchange: "Plateformes et portefeuilles|Exchanges and wallets",
  coin: "Autres cryptos|Other coins",
  wrapped: "Jetons adossés|Wrapped tokens",
  stable: "Dollars et monnaies|Dollars and currencies",
  gold: "Or|Gold",
  metal: "Métaux|Metals",
  energy: "Énergie|Energy",
  goods: "Autres matières|Other commodities",
  world: "Indices boursiers|Stock indices",
  forex: "Devises|Currencies",
  chips: "Semi-conducteurs|Semiconductors",
  tech: "Technologie|Technology",
  finance: "Finance|Financials",
  listed: "Crypto en Bourse|Listed crypto",
  consumer: "Consommation|Consumer",
  health: "Santé|Health care",
  industry: "Énergie et industrie|Energy and industry",
  asia: "Asie|Asia",
  index: "Fonds indiciels|Index funds",
  theme: "Fonds sectoriels|Sector funds",
  leverage: "Fonds à levier|Leveraged funds",
  share: "Autres titres|Other shares",
} satisfies Record<string, Text>;
export type SectorId = keyof typeof SECTORS;

/** Classement d'Orvane : un code absent d'ici va dans « Autres cryptos ». */
const COINS: Partial<Record<SectorId, string>> = {
  l1: "BTC ETH BNB SOL ADA TRX HYPE AVAX DOT NEAR SUI APT GRAM HBAR ICP ALGO ETC ATOM VET TIA SEI MON KAIA S A XTZ IOTA NEO EGLD KAVA QTUM CFX CKB ONT ZIL ONE MINA KSM ASTR FLOW LUNA LUNC THETA TFUEL VTHO GAS ONG STRAX SAGA FOGO XPL SOMI INIT BERA IOST OSMO DCR RVN STEEM HIVE ARK QKC CHR",
  l2: "ARB OP STRK ZK POL MANTA METIS SCR LINEA STX MEGA LSK CELO MOVE SOPH HEMI KAT SKL CTSI LUMIA DYM ALT ERA BB LAYER",
  defi: "UNI AAVE MORPHO SKY ENA JUP RAY ORCA MET CRV CVX COMP LDO PENDLE ETHFI EIGEN SYRUP KMNO JTO JST SUN CAKE ASTER AERO AVNT DYDX GMX SNX SUSHI 1INCH COW ZRX BNT KNC DODO LQTY YFI YB XVS LISTA BEL CETUS BANANA THE RPL SSV REZ USUAL RESOLV SPK EUL DOLO FF FRAX WLFI HOME HUMA BARD BABY SOLV BANK HAEDAL KERNEL TREE TURTLE STO MITO RUNE INJ PUMP PREDICT GENIUS CHIP JOE SPELL QI AEVO FIDA RSR MMT F ENSO FORM AUCTION",
  infra:
    "LINK PYTH GRT FIL AR QNT ZRO W AXL API3 BAND TRB UMA DIA RED AT ENS ID SIGN LPT ANKR GLM RLC HOT IOTX POWR JASMY SC WAL BTTC 2Z SXT ZKC PROVE BREV LA ZKP ESP HYPER PARTI WCT MASK BICO CYBER C NEWT T PHA CELR SYN RIF BAT CVC FLUX RAD GTC GNO G",
  ai: "TAO RENDER FET WLD VIRTUAL SENT KITE 0G IO ALLO AIXBT CGPT COOKIE ARKM NMR KAITO SAHARA OPEN HOLO OPG VANA AI SHELL SAPIEN MIRA AIGENSYN AWE IQ BIO",
  meme: "DOGE SHIB PEPE BONK WIF FLOKI PENGU TRUMP 币安人生 牛来 MARSCOIN BOME NEIRO TURBO MEME ORDI 1000SATS PEOPLE DOGS 1000CAT 1000CHEEMS 1MBABYDOGE BANANAS31 BROCCOLI714 MUBARAK TST TUT GIGGLE ACT",
  gaming:
    "AXS SAND MANA GALA IMX ENJ APE ILV YGG MAGIC SUPER RONIN BEAMX PIXEL PORTAL ACE XAI NOT CATI HMSTR BIGTIME ALICE TLM SLP GMT WAXP GUN NXPC ANIME BLUR ME TNSR RARE PROM WIN",
  rwa: "ONDO CFG PLUME POLYX MANTRA EDEN",
  privacy: "ZEC DASH ZEN NIGHT ZAMA ROSE XVG DUSK NIL ARPA",
  payment: "XRP XLM LTC BCH XNO ACH COTI AMP PUNDIX REQ XEC DGB MTL",
  fan: "CHZ JUV PSG OG ATM ASR ACM BAR CITY LAZIO PORTO SANTOS ALPINE",
  exchange: "FTT TWT SFP NEXO WOO C98",
  gold: "PAXG XAUT",
  wrapped: "WBTC WBETH BNSOL",
  stable: "USDC FDUSD TUSD USD1 USDE USDS RLUSD XUSD BFUSD RWUSD USDP DAI U EUR EURI AEUR KGST",
};
export const SECTOR_LISTS: readonly string[] = Object.values(COINS);
const LISTED = new Map(
  Object.entries(COINS).flatMap(([sector, codes]) =>
    codes.split(" ").map((c) => [c, sector as SectorId] as const),
  ),
);
export const coinSector = (base: string): SectorId => LISTED.get(base) ?? "coin";

/** Jetons d'actions de Binance, sans leur « B » final : code, puis nom s'il est établi. */
const SHARES: Partial<Record<SectorId, Text>> = {
  chips:
    "NVDA NVIDIA;AMD AMD;AVGO Broadcom;QCOM Qualcomm;INTC Intel;MU Micron;ARM Arm;MRVL Marvell;TSM TSMC;ASML ASML;AMAT Applied Materials;SKHY SK hynix;SNDK SanDisk;WDC Western Digital;STX Seagate;ALAB Astera Labs;CRDO Credo;COHR Coherent;LITE Lumentum;AAOI Applied Optoelectronics;AXTI AXT;GLW Corning;CBRS Cerebras",
  tech: "AAPL Apple;MSFT Microsoft;GOOGL Alphabet;META Meta;ORCL Oracle;CRM Salesforce;ADBE Adobe;PLTR Palantir;APP AppLovin;CRWD CrowdStrike;MDB MongoDB;RDDT Reddit;ZM Zoom;IBM IBM;DELL Dell;HPE HPE;SMCI Super Micro;NOK Nokia;BB BlackBerry;CRWV CoreWeave;NBIS Nebius;SHAZ SharonAI;BSP Bending Spoons",
  finance:
    "JPM JPMorgan;GS Goldman Sachs;BRKB Berkshire Hathaway;HOOD Robinhood;PYPL PayPal;NU Nu Holdings;FRHC Freedom Holding",
  listed:
    "COIN Coinbase;MSTR Strategy;CRCL Circle;BMNR BitMine;IREN IREN;BNC;FWDI Forward Industries;CYPH;USDE;SECZ;DJT Trump Media",
  consumer:
    "AMZN Amazon;TSLA Tesla;COST Costco;WEN Wendy's;NFLX Netflix;TTWO Take-Two;GME GameStop;AMC AMC;GPRO GoPro;MELI MercadoLibre",
  health: "LLY Eli Lilly;MRNA Moderna;HIMS Hims & Hers",
  industry:
    "GEV GE Vernova;BE Bloom Energy;VST Vistra;FLNC Fluence Energy;USAR USA Rare Earth;RKLB Rocket Lab;ASTS AST SpaceMobile;SPCX SpaceX",
  asia: "TENCENT Tencent;BABA Alibaba;PDD PDD;XIAOMI Xiaomi;BYD BYD;POPMART Pop Mart;MINIMAX MiniMax;ZHIPU Z.AI;GIGADEV GigaDevice;ZHONGJI Zhongji Innolight;KUAISHOU Kuaishou;MEITUAN Meituan",
  index:
    "SPY S&P 500;QQQ Nasdaq-100;IWM Russell 2000;EWJ Japon|Japan;EWT Taïwan|Taiwan;EWY Corée du Sud|South Korea;EWZ Brésil|Brazil;EWZS Brésil, petites valeurs|Brazil, small caps;KSTR STAR 50",
  theme:
    "SMH Semi-conducteurs, VanEck|Semiconductors, VanEck;SOXX Semi-conducteurs, iShares|Semiconductors, iShares;IGV Logiciels, iShares|Software, iShares;ARTY IA, iShares|AI, iShares;IBIT Bitcoin, iShares;DRAM;BOT",
  leverage:
    "TQQQ Nasdaq-100 ×3;SQQQ Nasdaq-100 ×−3;SOXL Semi-conducteurs ×3|Semiconductors ×3;SOXS Semi-conducteurs ×−3|Semiconductors ×−3;TMF Trésor 20 ans ×3|20-year Treasury ×3;UVXY VIX ×1,5|VIX ×1.5;KORU Corée du Sud ×3|South Korea ×3;MUU Micron ×2;MVLL Marvell ×2;INTW Intel ×2;NVDL NVIDIA ×2;SNXX;SKUU;SKDD",
};
const TITLES = new Map(
  Object.entries(SHARES).flatMap(([sector, list]) =>
    list.split(";").map((entry) => {
      const [code = "", ...name] = entry.split(" ");
      return [code, [name.join(" ") || code, sector as SectorId]] as const;
    }),
  ),
);
/** Nom et secteur d'un jeton d'action ; un titre inconnu garde son code. */
export const shareOf = (code: string): readonly [Text, SectorId] =>
  TITLES.get(code) ?? [code, "share"];
export const hasShare = (code: string): boolean => TITLES.has(code);
export const isShareSector = (s: SectorId) =>
  Object.keys(SECTORS).indexOf(s) >= Object.keys(SECTORS).indexOf("chips");
