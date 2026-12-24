//! Statistiques et agendas officiels : données publiques, sans clé.
//!
//! | Organisme | Documentation |
//! |---|---|
//! | Réserve fédérale (H.4.1, H.6, H.10, H.15) | <https://www.federalreserve.gov/datadownload/> |
//! | Réserve fédérale (agenda, discours) | <https://www.federalreserve.gov/feeds/feeds.htm> |
//! | Fed de New York | <https://markets.newyorkfed.org/static/docs/markets-api.html> |
//! | Trésor américain | <https://home.treasury.gov/resource-center/data-chart-center/interest-rates> |
//! | Fiscal Data | <https://fiscaldata.treasury.gov/api-documentation/> |
//! | Banque des règlements internationaux | <https://stats.bis.org/api-doc/v2/> |
//! | Banque mondiale | <https://datahelpdesk.worldbank.org/knowledgebase/articles/889392> |
//! | CFTC | <https://publicreporting.cftc.gov/> |
//! | BLS | <https://www.bls.gov/developers/api_signature.htm> |
//! | Polymarket | <https://docs.polymarket.com/> |
//! | Binance (clôtures quotidiennes, règles des paires) | <https://developers.binance.com/docs/binance-spot-api-docs/rest-api> |
//! | CoinGecko (capitalisations) | <https://docs.coingecko.com/docs/keyless-public-api> |
//! | OKX (contrats) | <https://www.okx.com/docs-v5/en/> |
//! | Hyperliquid (contrats) | <https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint> |
//! | Kraken Futures | <https://docs.kraken.com/api/docs/futures-api/trading/get-tickers> |
//! | Deribit (futures) | <https://docs.deribit.com/> |
//! | Kraken (comptant) | <https://docs.kraken.com/api/docs/rest-api/get-ticker-information> |
//! | Coinbase Exchange | <https://docs.cdp.coinbase.com/exchange/reference> |
//! | Coin Metrics (réseaux) | <https://docs.coinmetrics.io/api/v4/> |
//! | mempool.space (bitcoin) | <https://mempool.space/docs/api/rest> |
//! | DefiLlama (réseaux, protocoles, stablecoins, placements) | <https://api-docs.defillama.com/> |
//! | alternative.me (peur et avidité) | <https://alternative.me/crypto/fear-and-greed-index/> |
//!
//! Voir aussi les modules `goods` et `street`.
//!
//! Rien n'est demandé tant qu'aucun écran ne le montre. Chaque réponse est gardée sur le
//! disque avec son heure : elle s'affiche tout de suite, puis se renouvelle à son rythme.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use orvane_core::now_ns;
use serde::{Deserialize, Serialize};
use serde_json::value::{RawValue, to_raw_value};
use serde_json::{Value, json};
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use tokio::time::sleep;

use crate::binance::REST as BINANCE;
use crate::explain;
use crate::quotes::Venue;

mod chain;
mod coins;
mod crypto;
mod filings;
mod frames;
mod goods;
mod outlook;
mod read;
mod street;
mod venues;
pub use chain::Chain;
pub use read::civil;
use read::{CONTRACT, Content, REPORTED, REPORTS, Turn, day};
pub use venues::Place;

const FED: &str = "https://www.federalreserve.gov";
const NEW_YORK: &str = "https://markets.newyorkfed.org/api";
const TREASURY: &str =
    "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml";
const FISCAL: &str = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service";
const BIS: &str = "https://stats.bis.org/api/v2/data/dataflow/BIS";
const WORLD_BANK: &str = "https://api.worldbank.org/v2/country/all/indicator";
const CFTC: &str = "https://publicreporting.cftc.gov/resource";
const BLS: &str = "https://api.bls.gov/publicAPI/v1/timeseries/data/";
const POLYMARKET: &str = "https://gamma-api.polymarket.com/events";
/// Premier jour de cotation sur Binance : 17 août 2017.
const BINANCE_OPENED: i32 = 17_395;

const TEN_SECONDS: Duration = Duration::from_secs(10);
const HALF_MINUTE: Duration = Duration::from_secs(30);
const MINUTE: Duration = Duration::from_secs(60);
const HOUR: Duration = Duration::from_secs(3600);
const DAY: Duration = Duration::from_secs(86_400);
const TIMEOUT: Duration = Duration::from_secs(60);
const RETRY: Duration = Duration::from_secs(2);
const AFTER_ERROR: Duration = MINUTE;
/// Le BLS compte 25 demandes par jour et par adresse : insister n'y change rien.
const AFTER_QUOTA: Duration = Duration::from_secs(2 * 3600);
/// Requêtes ouvertes en même temps, toutes sources confondues.
const AT_ONCE: usize = 6;
/// À augmenter quand la forme des réponses change : les anciennes sont alors ignorées.
const FORMAT: u32 = 2;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("réseau")]
    Http(#[source] reqwest::Error),
    #[error("la source répond {0}")]
    Status(u16),
    #[error("format inattendu : {0}")]
    Unreadable(&'static str),
    #[error("message illisible : {0}")]
    Json(#[from] serde_json::Error),
    #[error("nombre de demandes du jour atteint pour cette adresse")]
    Quota,
    #[error("la source demande d'attendre {0} s")]
    Later(u64),
    #[error("refus : {0}")]
    Refused(String),
}
impl From<reqwest::Error> for Error {
    fn from(e: reqwest::Error) -> Self {
        Self::Http(e.without_url())
    }
}

/// Sujets de Polymarket ouverts à la lecture.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Topic {
    Rates,
    Economy,
    Finance,
    Crypto,
    Geopolitics,
    Politics,
}
impl Topic {
    const fn tag(self) -> &'static str {
        match self {
            Self::Rates => "global-rates",
            Self::Economy => "economy",
            Self::Finance => "finance",
            Self::Crypto => "crypto",
            Self::Geopolitics => "geopolitics",
            Self::Politics => "politics",
        }
    }
}

/// Demande de l'interface : un ensemble de séries ou une liste.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Query {
    /// Rendements du Trésor américain depuis 1962 (Fed, H.15).
    Yields,
    /// La même courbe à sa source, une année ; `real` : rendements réels.
    Curve {
        year: i32,
        real: bool,
    },
    /// Dollars par unité de chaque devise, et indices du dollar (Fed, H.10).
    Currencies,
    /// Masse monétaire américaine (Fed, H.6), en milliards de dollars.
    Money,
    /// Bilan de la Fed (H.4.1), en millions de dollars.
    Balance,
    /// Taux au jour le jour et prises en pension (Fed de New York).
    Overnight,
    /// Taux directeurs (BRI) : seulement les jours de changement.
    Policy,
    /// Inflation annuelle par pays (BRI).
    Prices,
    /// Taux de change effectifs (BRI) : « R|US » réel mensuel, « N|US » nominal quotidien.
    Effective,
    /// Prix des logements (BRI) : « R|628|US » indice réel, « N|771|US » variation annuelle.
    Housing,
    /// Crédit en % du PIB (BRI) : « P|US » privé, « H », « N », « G » ; « service|US »
    /// charge de la dette, « gap|US » écart de crédit.
    Credit,
    /// Bilans des banques centrales (BRI), en milliards de dollars.
    Assets,
    /// Un indicateur de la Banque mondiale, par pays et par année.
    World {
        indicator: String,
    },
    /// Positions déclarées à la CFTC.
    Positions,
    /// Dette publique américaine et taux moyen payé (Fiscal Data).
    Debt,
    Auctions,
    Agenda,
    News,
    /// Emploi, salaires et prix américains (BLS).
    Labor,
    Questions {
        topic: Topic,
    },
    /// Clôtures quotidiennes d'une paire de Binance depuis son premier jour.
    Closes {
        symbol: String,
    },
    /// Toutes les paires de Binance en cotation, et leurs règles.
    Pairs,
    /// Clôtures quotidiennes : mille jours de chaque paire de Binance contre USDT, jusqu'à
    /// 600 de chaque contrat d'OKX, 400 des contrats d'Hyperliquid les plus échangés.
    Tracks {
        venue: Venue,
    },
    /// Capitalisation des 750 plus grosses cryptomonnaies.
    Coins,
    /// Règles de tous les contrats perpétuels d'une bourse : OKX ou Hyperliquid.
    Contracts {
        venue: Place,
    },
    /// Cours de référence, indice, position ouverte et financement de tous les contrats.
    Derivatives {
        venue: Place,
    },
    /// Financement prévu chez Binance et Bybit, relayé par Hyperliquid.
    Predicted,
    /// Positions ouvertes et montants échangés chez OKX : un mois par heure, six par jour.
    Interest {
        coin: String,
    },
    /// Comptes acheteurs pour un compte vendeur chez OKX, par heure.
    Ratio {
        coin: String,
    },
    /// Financement payé depuis trois mois sur quatre plateformes, en taux annuel.
    Fundings {
        coin: String,
    },
    /// Achats et ventes agressifs de chaque heure, chez Binance et OKX.
    Flows {
        coin: String,
    },
    /// Clôtures quotidiennes de l'indice et de chaque future daté d'OKX.
    Basis {
        coin: String,
    },
    /// Meilleurs prix au comptant de dix cryptomonnaies sur quatre plateformes.
    Spots,
    /// Profondeur des carnets au comptant de quatre plateformes.
    Depths {
        coin: String,
    },
    /// Bitcoin chez Coinbase et chez Binance, heure par heure.
    Premium,
    /// Activité d'un réseau, prix auquel ses pièces ont bougé, avoirs des plateformes.
    Network {
        chain: Chain,
    },
    /// Indice « peur et avidité ».
    Fear,
    /// Transactions bitcoin en attente, frais et ajustement de la difficulté.
    Mempool,
    /// Puissance de calcul du bitcoin et groupes de mineurs.
    Mining,
    /// Dépôts de la finance décentralisée par réseau.
    Chains,
    /// Dépôts et frais de chaque protocole.
    Protocols,
    /// Montants échangés sur les bourses décentralisées.
    Exchanges,
    Stables,
    /// Rendements des placements en cryptomonnaies de plus de dix millions de dollars.
    Placements,
    /// Indices de volatilité du Cboe, et S&P 500, en clôtures quotidiennes depuis 1990.
    Volatility,
    /// Positions vendeuses de chaque titre américain, deux fois par mois (FINRA).
    Shorts,
    /// Rendements des États par échéance : Japon, Allemagne, Canada, Royaume-Uni ; et, une fois par
    /// mois, dix ans de onze pays de la zone euro.
    Sovereigns,
    /// Croissance de chaque pays, prévue par la Banque mondiale.
    Prospects,
    /// Projections des membres du comité de la Fed, réunion par réunion.
    Rounds,
    /// Projections de la BCE, et enquête auprès des prévisionnistes.
    Projections,
    /// Annonces des banques centrales et des plateformes.
    Headlines,
    /// Stocks, production et consommation de pétrole aux États-Unis (EIA).
    Oil,
    /// Gaz en stock aux États-Unis, par région (EIA).
    Gas,
    /// Prix de l'électricité du lendemain dans une zone d'Europe.
    Electricity {
        zone: String,
    },
    /// Production d'électricité d'un pays, par source.
    Generation {
        country: String,
    },
    /// Bilan mondial de neuf récoltes (USDA).
    Crops,
    /// Degrés-jours américains (NOAA), et prévisions pour douze lieux.
    Weather,
    /// Comptes et publications d'une société, d'après son numéro à la SEC.
    Company {
        cik: u32,
    },
    /// Ventes, marges et bilans de toutes les sociétés cotées, sur six exercices.
    Companies,
    /// Annonces de résultats des deux cents plus grandes sociétés, depuis trois ans.
    Releases,
}

struct Call {
    url: String,
    body: Option<Value>,
    /// Ce que la réponse décrit, quand elle ne le dit pas.
    key: String,
    /// Jeton d'action : un fractionnement peut couper son histoire en deux.
    share: bool,
    /// Nom sous lequel garder pour toujours une page qui ne changera plus ; vide : aucune.
    keep: String,
}
impl From<String> for Call {
    fn from(url: String) -> Self {
        Self {
            url,
            body: None,
            key: String::new(),
            share: false,
            keep: String::new(),
        }
    }
}
type Read = fn(&[Vec<u8>]) -> Result<Content, Error>;
struct Plan {
    /// Nom du fichier gardé ; vide : la réponse change trop vite pour être gardée.
    name: String,
    rhythm: Rhythm,
    calls: Vec<Call>,
    /// Une plateforme qui refuse laisse une réponse vide, sans priver des autres.
    partial: bool,
    /// Si la source demande d'attendre, elle est redemandée plus tard au lieu d'échouer.
    patient: bool,
    follow: Option<Follow>,
    /// Début du nom des pages que l'utilisateur ajoute lui-même : la source interdit qu'un
    /// programme les demande. Vide : rien de tel.
    given: &'static str,
    read: Read,
}
/// Durée pendant laquelle une réponse est tenue pour fraîche.
#[derive(Clone, Copy)]
enum Rhythm {
    Every(Duration),
    /// Jusqu'à la clôture suivante, à minuit UTC.
    Close,
}
type Deduce = fn(&[Vec<u8>], i32) -> Result<Vec<Call>, Error>;
type Shorten = fn(&Call, &[u8], i32) -> Result<Vec<u8>, Error>;
/// Longue série de demandes, déduite des premières réponses et envoyée une à une pour
/// respecter les limites de la source. Un refus isolé laisse une réponse vide.
#[derive(Clone, Copy)]
struct Follow {
    source: Paced,
    calls: Deduce,
    /// Ne garde d'une réponse que l'utile, dès son arrivée ; reçoit le jour courant.
    shorten: Shorten,
}
/// Sources lues par longues séries : une seule série à la fois pour chacune.
#[derive(Clone, Copy)]
enum Paced {
    /// Un appel pèse 2 ; à ce rythme, 600 par minute sur les 6000 permis.
    Binance,
    /// Sans clé, environ cinq demandes par minute.
    CoinGecko,
    /// Vingt demandes par seconde ; les panneaux ouverts en gardent une part.
    Okx,
    /// Un appel pèse 27 sur les 1200 permis par minute : la moitié reste aux autres demandes.
    Hyperliquid,
    /// Une dizaine d'appels à OKX, qui n'attendent pas la fin d'une longue série.
    OkxShort,
    /// Aucune limite publiée pour ses adresses libres : une dizaine d'appels, espacés.
    Llama,
    /// Une page par réunion, lue une seule fois.
    Fed,
    /// Dix demandes par seconde au plus : voir [`SEC_PAUSE`].
    Sec,
    /// Refuse les demandes trop groupées, d'un 429 ou d'un 503.
    Energy,
}
impl Paced {
    const fn pause(self) -> Duration {
        match self {
            Self::Binance => Duration::from_millis(200),
            Self::CoinGecko => Duration::from_secs(15),
            Self::Okx => Duration::from_millis(70),
            Self::OkxShort => Duration::from_millis(100),
            Self::Llama | Self::Fed => Duration::from_millis(200),
            Self::Sec => SEC_PAUSE,
            Self::Energy => Duration::from_millis(700),
            Self::Hyperliquid => Duration::from_millis(2700),
        }
    }
}
/// Un refus pour excès de demandes : la source compte par minute.
const NEXT_MINUTE: Duration = Duration::from_secs(62);
const TRIES: usize = 3;

fn today() -> i32 {
    i32::try_from(now_ns() / 86_400_000_000_000).unwrap_or(i32::MAX)
}
fn iso(day: i32) -> String {
    let (y, m, d) = civil(day);
    format!("{y:04}-{m:02}-{d:02}")
}
/// Fichier préparé par la Fed ; `last` : nombre d'observations, vide pour toutes.
fn package(release: &str, series: &str, last: &str) -> Call {
    format!(
        "{FED}/datadownload/Output.aspx?rel={release}&series={series}&lastobs={last}&from=&to=\
         &filetype=csv&label=include&layout=seriescolumn&type=package"
    )
    .into()
}
fn bis(path: &str, since: &str) -> Call {
    format!("{BIS}/{path}?c%5BTIME_PERIOD%5D=ge:{since}&format=csv").into()
}

/// Codes des séries H.15 : bons et obligations à échéance constante, cotés en rendement.
const YIELDS: [(&str, &str, Turn); 11] = [
    ("RIFLGFCM01_N.B", "1M", Turn::Keep),
    ("RIFLGFCM03_N.B", "3M", Turn::Keep),
    ("RIFLGFCM06_N.B", "6M", Turn::Keep),
    ("RIFLGFCY01_N.B", "1Y", Turn::Keep),
    ("RIFLGFCY02_N.B", "2Y", Turn::Keep),
    ("RIFLGFCY03_N.B", "3Y", Turn::Keep),
    ("RIFLGFCY05_N.B", "5Y", Turn::Keep),
    ("RIFLGFCY07_N.B", "7Y", Turn::Keep),
    ("RIFLGFCY10_N.B", "10Y", Turn::Keep),
    ("RIFLGFCY20_N.B", "20Y", Turn::Keep),
    ("RIFLGFCY30_N.B", "30Y", Turn::Keep),
];
/// Quatre devises sont déjà cotées en dollars par unité ; les autres sont retournées.
const CURRENCIES: [(&str, &str, Turn); 25] = [
    ("RXI$US_N.B.AL", "AUD", Turn::Keep),
    ("RXI$US_N.B.EU", "EUR", Turn::Keep),
    ("RXI$US_N.B.NZ", "NZD", Turn::Keep),
    ("RXI$US_N.B.UK", "GBP", Turn::Keep),
    ("RXI_N.B.BZ", "BRL", Turn::Invert),
    ("RXI_N.B.CA", "CAD", Turn::Invert),
    ("RXI_N.B.CH", "CNY", Turn::Invert),
    ("RXI_N.B.DN", "DKK", Turn::Invert),
    ("RXI_N.B.HK", "HKD", Turn::Invert),
    ("RXI_N.B.IN", "INR", Turn::Invert),
    ("RXI_N.B.JA", "JPY", Turn::Invert),
    ("RXI_N.B.MA", "MYR", Turn::Invert),
    ("RXI_N.B.MX", "MXN", Turn::Invert),
    ("RXI_N.B.NO", "NOK", Turn::Invert),
    ("RXI_N.B.SF", "ZAR", Turn::Invert),
    ("RXI_N.B.SI", "SGD", Turn::Invert),
    ("RXI_N.B.KO", "KRW", Turn::Invert),
    ("RXI_N.B.SL", "LKR", Turn::Invert),
    ("RXI_N.B.SD", "SEK", Turn::Invert),
    ("RXI_N.B.SZ", "CHF", Turn::Invert),
    ("RXI_N.B.TA", "TWD", Turn::Invert),
    ("RXI_N.B.TH", "THB", Turn::Invert),
    ("RXI_N.B.VES", "VES", Turn::Invert),
    ("JRXWTFB_N.B", "broad", Turn::Keep),
    ("JRXWTFN_N.B", "major", Turn::Keep),
];
const MONEY: [(&str, &str, Turn); 4] = [
    ("M1.M", "M1", Turn::Keep),
    ("M2.M", "M2", Turn::Keep),
    ("RESMO14A_N.M", "base", Turn::Keep),
    ("RESMOC14A_N.M", "cash", Turn::Keep),
];
const BALANCE: [(&str, &str, Turn); 8] = [
    ("RESPPMA_N.WW", "assets", Turn::Keep),
    ("RESPPALGUO_N.WW", "treasuries", Turn::Keep),
    ("RESPPALGASMO_N.WW", "mortgages", Turn::Keep),
    ("RESPPALD_N.WW", "loans", Turn::Keep),
    ("RESPPALGTR_N.WW", "repo", Turn::Keep),
    ("RESPPLLDD_N.WW", "reserves", Turn::Keep),
    ("RESPPLLDT_N.WW", "treasury", Turn::Keep),
    ("RESPPLLR_N.WW", "reverse", Turn::Keep),
];
/// Contrats suivis : indices, volatilité, devises, taux, cryptomonnaies, matières premières.
const CONTRACTS: [&str; 42] = [
    "13874A", "209742", "124603", "239742", "1170E1", "099741", "096742", "097741", "092741",
    "090741", "232741", "112741", "095741", "102741", "098662", "042601", "044601", "043602",
    "020601", "020604", "045601", "134741", "133741", "146021", "088691", "084691", "085692",
    "076651", "075651", "067651", "023651", "111659", "022651", "002602", "001602", "005602",
    "073732", "083731", "080732", "033661", "057642", "054642",
];
/// Emploi, salaires, postes vacants, puis prix à la consommation et à la production.
const LABOR: [&str; 24] = [
    "CES0000000001",
    "CES0500000001",
    "LNS14000000",
    "LNS13327709",
    "LNS11300000",
    "LNS12300000",
    "CES0500000003",
    "CES0500000002",
    "JTS000000000000000JOL",
    "JTS000000000000000QUL",
    "CUSR0000SA0",
    "CUSR0000SA0L1E",
    "CUUR0000SA0",
    "CUUR0000SA0L1E",
    "CUUR0000SAF1",
    "CUUR0000SA0E",
    "CUUR0000SAH1",
    "CUUR0000SETA01",
    "CUUR0000SETA02",
    "CUUR0000SAM",
    "CUUR0000SAS4",
    "CUUR0000SAA",
    "CUUR0000SAR",
    "WPUFD4",
];

impl Query {
    fn plan(&self) -> Option<Plan> {
        let now = today();
        let (year, month, date) = civil(now);
        let since = |years: i32| iso(day(year - years, month, date.min(28)));
        // Le code va dans une adresse.
        let known = |coin: &'_ str| crypto::is_coin(coin).then(|| coin.to_owned());
        let plan = |name: &str, every: Duration, calls: Vec<Call>, read: Read| {
            Some(Plan {
                name: name.to_owned(),
                rhythm: Rhythm::Every(every),
                calls,
                partial: false,
                patient: false,
                given: "",
                follow: None,
                read,
            })
        };
        // Plusieurs plateformes à la fois, et rien à garder sur le disque.
        let several = |every: Duration, calls: Vec<Call>, read: Read| {
            Some(Plan {
                partial: true,
                ..plan("", every, calls, read)?
            })
        };
        // Une liste, puis l'histoire de ses premiers éléments.
        let llama = |name: &str, first: Vec<Call>, (calls, shorten): (Deduce, Shorten), read| {
            Some(Plan {
                follow: Some(Follow {
                    source: Paced::Llama,
                    calls,
                    shorten,
                }),
                ..plan(name, HOUR, first, read)?
            })
        };
        match self {
            Self::Yields => plan(
                "rendements",
                3 * HOUR,
                vec![package("H15", "bf17364827e38702b42a58cf8eaa3f78", "")],
                |b| Ok(Content::Series(read::package(&b[0], &YIELDS)?)),
            ),
            Self::Curve { year: wanted, real } => {
                // La courbe nominale commence en 1990, la réelle en 2003.
                if *wanted < if *real { 2003 } else { 1990 } || *wanted > year {
                    return None;
                }
                let data = if *real {
                    "daily_treasury_real_yield_curve"
                } else {
                    "daily_treasury_yield_curve"
                };
                plan(
                    &format!("courbe-{}{wanted}", if *real { "reelle-" } else { "" }),
                    if *wanted == year { 30 * MINUTE } else { 30 * DAY },
                    vec![format!("{TREASURY}?data={data}&field_tdr_date_value={wanted}").into()],
                    |b| Ok(Content::Series(read::curve(&b[0])?)),
                )
            }
            Self::Currencies => plan(
                "devises",
                6 * HOUR,
                vec![
                    package("H10", "60f32914ab61dfab590e0e470153e3ae", "2600"),
                    package("H10", "122e3bcb627e8e53f1bf72a1a09cfb81", "2600"),
                ],
                |b| {
                    let mut all = read::package(&b[0], &CURRENCIES)?;
                    all.extend(read::package(&b[1], &CURRENCIES)?);
                    Ok(Content::Series(all))
                },
            ),
            Self::Money => plan(
                "monnaie",
                6 * HOUR,
                vec![package("H6", "798e2796917702a5f8423426ba7e6b42", "")],
                |b| Ok(Content::Series(read::package(&b[0], &MONEY)?)),
            ),
            Self::Balance => plan(
                "bilan",
                6 * HOUR,
                vec![package("H41", "ccfdc0c8cb86be87af324da79a6f8826", "")],
                |b| Ok(Content::Series(read::package(&b[0], &BALANCE)?)),
            ),
            Self::Overnight => plan(
                "jour",
                30 * MINUTE,
                vec![
                    format!(
                        "{NEW_YORK}/rates/all/search.json?startDate={}&endDate={}",
                        since(10),
                        iso(now)
                    )
                    .into(),
                    format!(
                        "{NEW_YORK}/rp/reverserepo/propositions/search.json?startDate=2013-09-01"
                    )
                    .into(),
                ],
                |b| Ok(Content::Series(read::overnight(&b[0], &b[1])?)),
            ),
            Self::Policy => plan(
                "directeurs",
                3 * HOUR,
                vec![
                    bis("WS_CBPOL/1.0/M.*", "1946-01"),
                    bis("WS_CBPOL/1.0/D.*", &since(2)),
                ],
                |b| Ok(Content::Series(read::policy(&b[0], &b[1])?)),
            ),
            Self::Prices => plan(
                "prix",
                6 * HOUR,
                vec![bis("WS_LONG_CPI/1.0/M.*.771", "1990-01")],
                |b| Ok(Content::Series(read::sdmx(&b[0], &["REF_AREA"])?)),
            ),
            Self::Effective => plan(
                "effectifs",
                6 * HOUR,
                vec![
                    bis("WS_EER/1.0/M.R.B.*", "1994-01"),
                    bis("WS_EER/1.0/D.N.B.*", &since(2)),
                ],
                |b| {
                    let key = ["EER_TYPE", "REF_AREA"];
                    let mut all = read::sdmx(&b[0], &key)?;
                    all.extend(read::sdmx(&b[1], &key)?);
                    Ok(Content::Series(all))
                },
            ),
            Self::Housing => plan(
                "logement",
                DAY,
                vec![
                    bis("WS_SPP/1.0/Q.*.R.628", "1990-Q1"),
                    bis("WS_SPP/1.0/Q.*.*.771", "1990-Q1"),
                ],
                |b| {
                    let key = ["VALUE", "UNIT_MEASURE", "REF_AREA"];
                    let mut all = read::sdmx(&b[0], &key)?;
                    all.extend(read::sdmx(&b[1], &key)?);
                    Ok(Content::Series(all))
                },
            ),
            Self::Credit => plan(
                "credit",
                DAY,
                vec![
                    bis("WS_TC/2.0/Q.*.*.A.M.770.A", "1990-Q1"),
                    bis("WS_DSR/1.0/Q.*.P", "1999-Q1"),
                    bis("WS_CREDIT_GAP/1.0/Q.*.P.A.C", "1990-Q1"),
                ],
                |b| {
                    let mut all = read::sdmx(&b[0], &["TC_BORROWERS", "BORROWERS_CTY"])?;
                    for (body, name) in [(&b[1], "service"), (&b[2], "gap")] {
                        all.extend(read::sdmx(body, &["BORROWERS_CTY"])?.into_iter().map(
                            |mut s| {
                                s.key = format!("{name}|{}", s.key);
                                s
                            },
                        ));
                    }
                    Ok(Content::Series(all))
                },
            ),
            Self::Assets => plan(
                "bilans",
                DAY,
                vec![bis("WS_CBTA/1.0/M.*.*.USD.*.N", "2003-01")],
                |b| Ok(Content::Series(read::sdmx(&b[0], &["REF_AREA"])?)),
            ),
            Self::World { indicator } => {
                // Le nom va dans une adresse et dans un nom de fichier.
                let safe = |c: char| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '.';
                if indicator.is_empty() || indicator.len() > 32 || !indicator.chars().all(safe) {
                    return None;
                }
                plan(
                    &format!("monde-{indicator}"),
                    7 * DAY,
                    vec![
                        format!(
                            "{WORLD_BANK}/{indicator}?format=json&per_page=20000&date=1990:{year}"
                        )
                        .into(),
                    ],
                    |b| Ok(Content::Series(read::world(&b[0])?)),
                )
            }
            Self::Positions => {
                let codes = CONTRACTS.map(|c| format!("'{c}'")).join(",");
                let filter = format!(
                    "{REPORTED}%3E='{}T00:00:00.000'%20AND%20{CONTRACT}%20in({codes})",
                    since(5)
                );
                let call = |(set, fields): (&str, &[(&str, &str)])| -> Call {
                    let fields: Vec<_> = fields.iter().map(|f| f.0).collect();
                    format!(
                        "{CFTC}/{set}.json?$select={CONTRACT},{REPORTED},{}&$where={filter}\
                         &$order={REPORTED}&$limit=50000",
                        fields.join(",")
                    )
                    .into()
                };
                // Futures et options réunis, pour les trois rapports.
                let sets = ["jun7-fc8e", "yw9f-hn96", "kh3c-gbw2"];
                plan(
                    "positions",
                    3 * HOUR,
                    sets.into_iter().zip(REPORTS).map(call).collect(),
                    |b| Ok(Content::Series(read::positions(b)?)),
                )
            }
            Self::Debt => plan(
                "dette",
                6 * HOUR,
                vec![
                    format!(
                        "{FISCAL}/v2/accounting/od/debt_to_penny?fields=record_date,\
                         tot_pub_debt_out_amt,debt_held_public_amt&filter=record_date:gte:2000-01-01\
                         &sort=record_date&page%5Bsize%5D=10000"
                    )
                    .into(),
                    format!(
                        "{FISCAL}/v2/accounting/od/avg_interest_rates?fields=record_date,\
                         security_desc,avg_interest_rate_amt&filter=security_desc:in:(\
                         Total%20Interest-bearing%20Debt,Treasury%20Bills,Treasury%20Notes,\
                         Treasury%20Bonds)&sort=record_date&page%5Bsize%5D=10000"
                    )
                    .into(),
                ],
                |b| Ok(Content::Series(read::debt(&b[0], &b[1])?)),
            ),
            Self::Auctions => {
                const FIELDS: &str = "cusip,security_type,security_term,auction_date,issue_date,\
                    maturity_date,offering_amt,high_yield,high_investment_rate,high_discnt_margin,\
                    bid_to_cover_ratio,comp_accepted,indirect_bidder_accepted,\
                    direct_bidder_accepted,primary_dealer_accepted,inflation_index_security,\
                    floating_rate,reopening";
                let set = |filter: &str, size: u32| -> Call {
                    format!(
                        "{FISCAL}/v1/accounting/od/auctions_query?fields={FIELDS}&filter={filter}\
                         &sort=-auction_date&page%5Bsize%5D={size}"
                    )
                    .into()
                };
                plan(
                    "adjudications",
                    HOUR,
                    vec![
                        set("security_type:in:(Note,Bond)", 1600),
                        set("security_type:eq:Bill", 200),
                        format!(
                            "{FISCAL}/v1/accounting/od/upcoming_auctions?sort=-auction_date\
                             &page%5Bsize%5D=40"
                        )
                        .into(),
                    ],
                    |b| Ok(Content::Auctions(read::auctions(b)?)),
                )
            }
            Self::Agenda => plan(
                "agenda",
                3 * HOUR,
                vec![
                    format!("{FED}/monetarypolicy/fomccalendars.htm").into(),
                    format!("{FED}/json/calendar.json").into(),
                ],
                |b| Ok(Content::Agenda(read::agenda(&b[0], &b[1], today() - 60)?)),
            ),
            Self::News => plan(
                "discours",
                15 * MINUTE,
                ["speeches", "testimony", "press_monetary"]
                    .map(|f| format!("{FED}/feeds/{f}.xml").into())
                    .into(),
                |b| {
                    Ok(Content::News(read::news(
                        b,
                        &["speech", "testimony", "release"],
                    )?))
                },
            ),
            Self::Labor => plan(
                "emploi",
                12 * HOUR,
                vec![Call {
                    // La version sans clé accepte dix années par demande.
                    body: Some(json!({
                        "seriesid": LABOR,
                        "startyear": (year - 9).to_string(),
                        "endyear": year.to_string(),
                    })),
                    ..BLS.to_owned().into()
                }],
                |b| Ok(Content::Series(read::labor(&b[0])?)),
            ),
            Self::Questions { topic } => plan(
                "",
                MINUTE,
                vec![
                    format!(
                        "{POLYMARKET}?limit=100&closed=false&tag_slug={}&order=volume24hr\
                         &ascending=false",
                        topic.tag()
                    )
                    .into(),
                ],
                |b| Ok(Content::Questions(read::questions(&b[0])?)),
            ),
            Self::Volatility => plan("volatilite", 3 * HOUR, street::volatility_calls(), |b| {
                Ok(Content::Series(street::volatility(b)?))
            }),
            Self::Shorts => Some(Plan {
                given: street::GIVEN,
                ..plan("", DAY, Vec::new(), |b| {
                    Ok(Content::Shorts(street::shorts(b)?))
                })?
            }),
            Self::Sovereigns => Some(Plan {
                partial: true,
                ..plan("souverains", 3 * HOUR, street::sovereign_calls(&since(10)), |b| {
                    Ok(Content::Series(street::sovereigns(b, today() - 3660)?))
                })?
            }),
            Self::Prospects => plan("croissance", DAY, street::prospect_calls(), |b| {
                Ok(Content::Series(street::prospects(&b[0])?))
            }),
            Self::Rounds => Some(Plan {
                follow: Some(Follow {
                    source: Paced::Fed,
                    calls: outlook::round_calls,
                    shorten: outlook::shorten_round,
                }),
                ..plan(
                    "projections-fed",
                    6 * HOUR,
                    vec![format!("{FED}/monetarypolicy/fomccalendars.htm").into()],
                    |b| Ok(Content::Rounds(outlook::rounds(b)?)),
                )?
            }),
            Self::Projections => Some(Plan {
                partial: true,
                ..plan("projections-bce", 6 * HOUR, outlook::projection_calls(), |b| {
                    Ok(Content::Series(outlook::projections(b)?))
                })?
            }),
            Self::Headlines => several(5 * MINUTE, street::headline_calls(), |b| {
                Ok(Content::News(street::headlines(b)?))
            }),
            Self::Oil => plan("petrole", HOUR, goods::oil_calls(), |b| {
                Ok(Content::Series(goods::oil(&b[0], &b[1])?))
            }),
            Self::Gas => plan("gaz", HOUR, goods::gas_calls(), |b| {
                Ok(Content::Series(goods::gas(&b[0])?))
            }),
            Self::Electricity { zone } if goods::is_zone(zone) => Some(Plan {
                // Deux demandes par minute et par adresse : les zones arrivent l'une après l'autre.
                patient: true,
                ..plan(
                    &format!("electricite-{zone}"),
                    HOUR,
                    vec![goods::price_call(zone, iso, now)],
                    |b| Ok(Content::Zone(goods::prices(&b[0])?)),
                )?
            }),
            Self::Electricity { .. } => None,
            Self::Generation { country } if goods::is_grid(country) => Some(Plan {
                patient: true,
                ..plan(
                    "",
                    15 * MINUTE,
                    vec![goods::power_call(country, iso, now)],
                    |b| Ok(Content::Generation(goods::generation(&b[0])?)),
                )?
            }),
            Self::Generation { .. } => None,
            Self::Crops => plan("recoltes", 3 * DAY, goods::crop_calls(), |b| {
                Ok(Content::Crops(goods::crops(b)?))
            }),
            Self::Weather => Some(Plan {
                partial: true,
                ..plan("meteo", 3 * HOUR, goods::weather_calls(), |b| {
                    Ok(Content::Weather(goods::weather(b, today())?))
                })?
            }),
            Self::Company { cik } if *cik > 0 => {
                Some(Plan {
                    // Une société sans comptes au format XBRL a quand même une fiche.
                    partial: true,
                    ..plan(
                        &format!("sec-{cik}"),
                        6 * HOUR,
                        filings::company_calls(*cik),
                        |b| Ok(Content::Company(Box::new(filings::company(b)?))),
                    )?
                })
            }
            Self::Company { .. } => None,
            Self::Companies => Some(Plan {
                follow: Some(Follow {
                    source: Paced::Sec,
                    calls: frames::calls,
                    shorten: frames::shorten,
                }),
                ..plan("sec-societes", DAY, Vec::new(), |b| {
                    Ok(Content::Companies(frames::companies(b)?))
                })?
            }),
            Self::Releases => Some(Plan {
                follow: Some(Follow {
                    source: Paced::Sec,
                    calls: frames::release_calls,
                    shorten: frames::shorten_releases,
                }),
                ..plan("sec-annonces", 12 * HOUR, Vec::new(), |b| {
                    Ok(Content::Releases(frames::releases(b)?))
                })?
            }),
            Self::Closes { symbol } => {
                let safe = |c: char| c.is_ascii_uppercase() || c.is_ascii_digit();
                if symbol.is_empty() || symbol.len() > 20 || !symbol.chars().all(safe) {
                    return None;
                }
                // Mille jours par page : Binance n'en donne pas plus.
                let ms = |day: i32| i64::from(day) * 86_400_000;
                let page = |day: i32| -> Call {
                    format!(
                        "{BINANCE}/klines?symbol={symbol}&interval=1d&limit=1000\
                         &startTime={}&endTime={}",
                        ms(day),
                        ms(day + 1000) - 1
                    )
                    .into()
                };
                plan(
                    &format!("clotures-{symbol}"),
                    HOUR,
                    (BINANCE_OPENED..=now).step_by(1000).map(page).collect(),
                    |b| Ok(Content::Series(read::closes(b, today())?)),
                )
            }
            Self::Pairs => plan("paires", 6 * HOUR, vec![coins::pairs_call()], |b| {
                Ok(Content::Pairs(coins::pairs(&b[0])?))
            }),
            Self::Tracks { venue } => {
                let (name, calls, follow, read): (_, _, _, Read) = match venue {
                    Venue::Binance => (
                        "historique-paires",
                        vec![coins::pairs_call()],
                        Follow {
                            source: Paced::Binance,
                            calls: coins::track_calls,
                            shorten: coins::shorten,
                        },
                        |b| Ok(Content::Tracks(coins::tracks(b)?)),
                    ),
                    Venue::Okx => (
                        "historique-okx",
                        venues::contracts_calls(Place::Okx),
                        Follow {
                            source: Paced::Okx,
                            calls: venues::okx_track_calls,
                            shorten: venues::okx_days,
                        },
                        |b| Ok(Content::Tracks(venues::tracks(&b[1..])?)),
                    ),
                    Venue::Hyperliquid => (
                        "historique-hyperliquid",
                        venues::contracts_calls(Place::Hyperliquid),
                        Follow {
                            source: Paced::Hyperliquid,
                            calls: venues::hyperliquid_track_calls,
                            shorten: venues::hyperliquid_days,
                        },
                        |b| Ok(Content::Tracks(venues::tracks(&b[2..])?)),
                    ),
                };
                Some(Plan {
                    name: name.into(),
                    rhythm: Rhythm::Close,
                    calls,
                    partial: false,
                    patient: false,
                    given: "",
                    follow: Some(follow),
                    read,
                })
            }
            Self::Contracts { venue } => {
                let (name, read): (_, Read) = match venue {
                    Place::Okx => ("contrats-okx", |b| {
                        Ok(Content::Contracts(venues::okx_contracts(b)?))
                    }),
                    Place::Hyperliquid => ("contrats-hyperliquid", |b| {
                        Ok(Content::Contracts(venues::hyperliquid_contracts(b)?))
                    }),
                    Place::Kraken | Place::Deribit => return None,
                };
                plan(name, 6 * HOUR, venues::contracts_calls(*venue), read)
            }
            Self::Derivatives { venue } => {
                let read: Read = match venue {
                    Place::Okx => |b| Ok(Content::Derivatives(venues::okx_state(b)?)),
                    Place::Hyperliquid => {
                        |b| Ok(Content::Derivatives(venues::hyperliquid_state(b)?))
                    }
                    Place::Kraken => |b| Ok(Content::Derivatives(venues::kraken_state(b)?)),
                    Place::Deribit => |b| Ok(Content::Derivatives(venues::deribit_state(b)?)),
                };
                plan("", HALF_MINUTE, venues::state_calls(*venue), read)
            }
            Self::Predicted => plan("", 5 * MINUTE, venues::predicted_calls(), |b| {
                Ok(Content::Predicted(venues::predicted(b)?))
            }),
            Self::Interest { coin } => {
                let calls = crypto::interest_calls(&known(coin)?);
                plan("", 5 * MINUTE, calls, |b| {
                    Ok(Content::Curves(crypto::interest(b)?))
                })
            }
            Self::Ratio { coin } => {
                let calls = crypto::ratio_calls(&known(coin)?);
                plan("", 5 * MINUTE, calls, |b| {
                    Ok(Content::Curves(crypto::ratio(b)?))
                })
            }
            Self::Fundings { coin } => {
                let calls = crypto::funding_calls(&known(coin)?, now_ns() / 1_000_000);
                several(15 * MINUTE, calls, |b| {
                    Ok(Content::Curves(crypto::funding(b)?))
                })
            }
            Self::Flows { coin } => {
                let calls = crypto::flow_calls(&known(coin)?, now_ns() / 1_000_000);
                several(2 * MINUTE, calls, |b| {
                    Ok(Content::Curves(crypto::flows(b)?))
                })
            }
            Self::Basis { coin } => Some(Plan {
                name: String::new(),
                rhythm: Rhythm::Every(HOUR),
                calls: crypto::basis_first(&known(coin)?),
                partial: false,
                patient: false,
                given: "",
                follow: Some(Follow {
                    source: Paced::OkxShort,
                    calls: crypto::basis_calls,
                    shorten: crypto::basis_keep,
                }),
                read: |b| Ok(Content::Curves(crypto::basis(b)?)),
            }),
            Self::Spots => several(TEN_SECONDS, crypto::spot_calls(), |b| {
                Ok(Content::Spots(crypto::spots(b)?))
            }),
            Self::Depths { coin } => {
                let calls = crypto::depth_calls(&known(coin)?);
                several(HALF_MINUTE, calls, |b| {
                    Ok(Content::Depths(crypto::depth(b)?))
                })
            }
            Self::Premium => plan("", 5 * MINUTE, crypto::premium_calls(), |b| {
                Ok(Content::Curves(crypto::premium(b)?))
            }),
            Self::Network { chain } => plan(
                &format!("reseau-{}", chain.code()),
                3 * HOUR,
                chain::network_calls(*chain),
                |b| Ok(Content::Series(chain::network(b)?)),
            ),
            Self::Fear => plan("peur", HOUR, chain::fear_calls(), |b| {
                Ok(Content::Series(chain::fear(b)?))
            }),
            Self::Mempool => plan("", MINUTE, chain::mempool_calls(), |b| {
                Ok(Content::Mempool(chain::mempool(b)?))
            }),
            Self::Mining => plan("mineurs", HOUR, chain::mining_calls(), |b| {
                Ok(Content::Mining(chain::mining(b)?))
            }),
            Self::Chains => llama(
                "depots-reseaux",
                chain::chains_first(),
                (chain::chains_calls, chain::chains_keep),
                |b| Ok(Content::Chains(chain::chains(b)?)),
            ),
            Self::Protocols => plan("protocoles", 3 * HOUR, chain::protocols_calls(), |b| {
                Ok(Content::Protocols(chain::protocols(b)?))
            }),
            Self::Exchanges => plan("bourses", 3 * HOUR, chain::exchanges_calls(), |b| {
                Ok(Content::Exchanges(chain::exchanges(b)?))
            }),
            Self::Stables => llama(
                "stablecoins",
                chain::stables_first(),
                (chain::stables_calls, chain::stables_keep),
                |b| Ok(Content::Stables(chain::stables(b)?)),
            ),
            Self::Placements => plan("placements", 3 * HOUR, chain::placements_calls(), |b| {
                Ok(Content::Placements(chain::placements(b)?))
            }),
            Self::Coins => Some(Plan {
                name: "capitalisations".into(),
                rhythm: Rhythm::Every(HOUR),
                calls: Vec::new(),
                partial: false,
                patient: false,
                given: "",
                follow: Some(Follow {
                    source: Paced::CoinGecko,
                    calls: coins::coins_calls,
                    shorten: |_, b, _| Ok(b.to_vec()),
                }),
                read: |b| Ok(Content::Coins(coins::coins(b)?)),
            }),
        }
    }
}

/// Réponse envoyée à l'interface. `data` est écrit une fois pour toutes à la lecture.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    /// 0 : rien n'a encore été reçu.
    pub received_ms: f64,
    pub error: Option<String>,
    /// Une lecture plus récente est en route.
    pub pending: bool,
    /// Absente si rien n'a été reçu, ou si l'interface a déjà cette réponse.
    pub data: Option<Arc<RawValue>>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    format: u32,
    received_ms: f64,
    data: Box<RawValue>,
}

#[derive(Default)]
struct Kept {
    read_disk: bool,
    received_ms: f64,
    data: Option<Arc<RawValue>>,
    error: Option<String>,
    /// Pas de nouvelle demande avant cette heure, après un échec.
    not_before_ms: f64,
    refreshing: bool,
}
impl Kept {
    fn due(&self, rhythm: Rhythm) -> bool {
        let now = now_ms();
        let old = match rhythm {
            Rhythm::Every(time) => now - self.received_ms > time.as_secs_f64() * 1000.0,
            // Une minute après minuit, la clôture de la veille est publiée.
            Rhythm::Close => {
                let day = |ms: f64| ((ms - 60_000.0) / 86_400_000.0).floor();
                day(now) > day(self.received_ms)
            }
        };
        (old || self.data.is_none()) && now >= self.not_before_ms
    }
    fn settle(&mut self, result: Result<Arc<RawValue>, Error>) {
        self.refreshing = false;
        match result {
            Ok(data) => {
                self.data = Some(data);
                self.received_ms = now_ms();
                self.error = None;
                self.not_before_ms = 0.0;
            }
            Err(e) => {
                let pause = if matches!(e, Error::Quota) {
                    AFTER_QUOTA
                } else {
                    AFTER_ERROR
                };
                self.not_before_ms = now_ms() + pause.as_secs_f64() * 1000.0;
                self.error = Some(explain(&e));
            }
        }
    }
    fn page(&self) -> Page {
        Page {
            received_ms: self.received_ms,
            error: self.error.clone(),
            pending: self.refreshing,
            data: self.data.clone(),
        }
    }
}
fn now_ms() -> f64 {
    (now_ns() / 1_000_000) as f64
}

type Desk = Arc<tokio::sync::Mutex<Kept>>;
struct Hub {
    root: PathBuf,
    http: reqwest::Client,
    slots: Semaphore,
    /// Une série à la fois, dans l'ordre de [`Paced`].
    lanes: [tokio::sync::Mutex<()>; Paced::Energy as usize + 1],
    desks: Mutex<HashMap<Query, Desk>>,
    /// Adresse de contact que l'utilisateur donne à la SEC ; elle n'est envoyée qu'à elle.
    contact: Mutex<String>,
    /// Départ de la dernière demande à la SEC, qui en accepte dix par seconde.
    asked_sec: tokio::sync::Mutex<Option<tokio::time::Instant>>,
}
/// Écart entre deux demandes à la SEC.
const SEC_PAUSE: Duration = Duration::from_millis(125);
#[derive(Clone)]
pub struct Official(Arc<Hub>);

impl Official {
    /// `root` : dossier des réponses gardées.
    pub fn new(root: PathBuf) -> Self {
        let http = reqwest::Client::builder()
            .user_agent(concat!("orvane/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(10))
            .timeout(TIMEOUT)
            .build()
            .unwrap_or_default();
        Self(Arc::new(Hub {
            root,
            http,
            slots: Semaphore::new(AT_ONCE),
            lanes: Default::default(),
            desks: Mutex::default(),
            contact: Mutex::default(),
            asked_sec: tokio::sync::Mutex::default(),
        }))
    }
    /// La SEC demande aux programmes de dire qui les utilise.
    pub fn sign(&self, contact: &str) {
        // Un en-tête n'accepte que des caractères imprimables simples.
        let clean = contact.trim().chars().filter(|c| (' '..='~').contains(c));
        *self
            .0
            .contact
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = clean.take(120).collect();
    }

    /// Ce qui est connu, tout de suite. La première lecture seule fait attendre. `known` :
    /// heure de la réponse que l'interface a déjà ; elle n'est pas envoyée une seconde fois.
    pub async fn ask(&self, query: Query, known: f64) -> Page {
        let mut page = self.latest(query).await;
        if page.received_ms == known {
            page.data = None;
        }
        page
    }
    async fn latest(&self, query: Query) -> Page {
        let Some(plan) = query.plan() else {
            return Page {
                received_ms: 0.0,
                error: Some("demande inconnue".into()),
                pending: false,
                data: None,
            };
        };
        let desk = {
            let mut desks = self.0.desks.lock().unwrap_or_else(PoisonError::into_inner);
            Arc::clone(desks.entry(query).or_default())
        };
        let mut kept = desk.lock().await;
        if !kept.read_disk {
            kept.read_disk = true;
            if let Some(saved) = self.0.saved(&plan.name) {
                kept.received_ms = saved.received_ms;
                kept.data = Some(saved.data.into());
            }
        }
        if !kept.due(plan.rhythm) || kept.refreshing {
            return kept.page();
        }
        // Une longue série ne fait jamais attendre l'interface, ni une source qui fait patienter.
        if kept.data.is_none() && plan.follow.is_none() && !plan.patient {
            let result = self.0.fetch(&plan).await;
            kept.settle(result);
            return kept.page();
        }
        kept.refreshing = true;
        let page = kept.page();
        drop(kept);
        let hub = Arc::clone(&self.0);
        tokio::spawn(async move {
            let result = hub.fetch(&plan).await;
            desk.lock().await.settle(result);
        });
        page
    }
}

impl Official {
    /// Ajoute un fichier que l'utilisateur a téléchargé lui-même. Renvoie le jour qu'il décrit.
    pub async fn give(&self, text: String) -> Result<i32, String> {
        let hub = Arc::clone(&self.0);
        let kept = move || {
            let (name, day, short) = street::given(text.as_bytes()).map_err(|e| explain(&e))?;
            hub.write(&hub.page(&name), &short)
                .map_err(|e| explain(&e))?;
            // La prochaine demande relira les pages.
            let mut desks = hub.desks.lock().unwrap_or_else(PoisonError::into_inner);
            desks.remove(&Query::Shorts);
            Ok(day)
        };
        tokio::task::spawn_blocking(kept)
            .await
            .map_err(|e| explain(&e))?
    }
}

/// Vrai pour une adresse de la SEC, et d'elle seule.
fn is_sec(url: &str) -> bool {
    let host = url
        .strip_prefix("https://")
        .and_then(|rest| rest.split('/').next());
    host.is_some_and(|h| h == "sec.gov" || h.ends_with(".sec.gov"))
}

impl Hub {
    /// Nom sous lequel se présenter : le contact de l'utilisateur, pour la SEC seulement.
    fn agent(&self, url: &str) -> Option<String> {
        let contact = self.contact.lock().unwrap_or_else(PoisonError::into_inner);
        (is_sec(url) && !contact.is_empty()).then(|| format!("Orvane {contact}"))
    }
    fn file(&self, name: &str) -> PathBuf {
        self.root.join(format!("{name}.json"))
    }
    /// Page qui ne changera plus.
    fn page(&self, name: &str) -> PathBuf {
        self.root.join("pages").join(name)
    }
    /// Pages ajoutées par l'utilisateur dont le nom commence par `prefix`.
    fn given(&self, prefix: &str) -> Vec<Vec<u8>> {
        let folder = std::fs::read_dir(self.root.join("pages"));
        let mut pages: Vec<_> = folder.into_iter().flatten().flatten().collect();
        pages.retain(|p| {
            let name = p.file_name();
            name.to_str()
                .is_some_and(|n| n.starts_with(prefix) && !n.ends_with(".partiel"))
        });
        pages.sort_by_key(std::fs::DirEntry::file_name);
        pages
            .iter()
            .filter_map(|p| std::fs::read(p.path()).ok())
            .collect()
    }
    fn write(&self, path: &Path, text: &[u8]) -> std::io::Result<()> {
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder)?;
        }
        let half = path.with_extension("partiel");
        std::fs::write(&half, text)?;
        std::fs::rename(half, path)
    }
    fn saved(&self, name: &str) -> Option<Saved> {
        if name.is_empty() {
            return None;
        }
        let text = std::fs::read(self.file(name)).ok()?;
        serde_json::from_slice::<Saved>(&text)
            .ok()
            .filter(|s| s.format == FORMAT)
    }
    /// Sans disque, la réponse reste en mémoire : rien d'autre n'est perdu.
    fn save(&self, name: &str, data: &RawValue) -> std::io::Result<()> {
        let text = serde_json::to_vec(&json!({
            "format": FORMAT,
            "receivedMs": now_ms(),
            "data": data,
        }))?;
        self.write(&self.file(name), &text)
    }

    async fn fetch(self: &Arc<Self>, plan: &Plan) -> Result<Arc<RawValue>, Error> {
        // Les demandes d'une source qui fait patienter partent l'une après l'autre.
        let _lane = if plan.patient {
            let lane = self.lanes[Paced::Energy as usize].lock().await;
            sleep(Paced::Energy.pause()).await;
            Some(lane)
        } else {
            None
        };
        let mut calls = JoinSet::new();
        for (i, call) in plan.calls.iter().enumerate() {
            let hub = Arc::clone(self);
            let (url, body) = (call.url.clone(), call.body.clone());
            // Le départ d'une longue série attend son tour ; le reste échoue tout de suite.
            let tries = if plan.follow.is_some() || plan.patient {
                TRIES
            } else {
                1
            };
            calls.spawn(async move {
                let _slot = hub.slots.acquire().await;
                (i, hub.patiently(&url, body.as_ref(), tries).await)
            });
        }
        let mut bodies = vec![Vec::new(); plan.calls.len()];
        let mut last = None;
        while let Some(done) = calls.join_next().await {
            let (i, body) = done.map_err(|e| Error::Refused(e.to_string()))?;
            match body {
                Ok(body) => bodies[i] = body,
                Err(e) if plan.partial => last = Some(e),
                Err(e) => return Err(e),
            }
        }
        if let Some(e) = last
            && bodies.iter().all(Vec::is_empty)
        {
            return Err(e);
        }
        if !plan.given.is_empty() {
            bodies = self.given(plan.given);
        }
        if let Some(follow) = plan.follow {
            let calls = (follow.calls)(&bodies, today())?;
            bodies.extend(self.one_by_one(calls, follow).await?);
        }
        let read = plan.read;
        // Jusqu'à 13 Mo de texte à lire : pas sur le fil qui répond à l'interface.
        let content = tokio::task::spawn_blocking(move || read(&bodies))
            .await
            .map_err(|e| Error::Refused(e.to_string()))??;
        let data: Arc<RawValue> = to_raw_value(&content)?.into();
        if !plan.name.is_empty() {
            let _ = self.save(&plan.name, &data);
        }
        Ok(data)
    }
    async fn one_by_one(
        self: &Arc<Self>,
        calls: Vec<Call>,
        follow: Follow,
    ) -> Result<Vec<Vec<u8>>, Error> {
        let _lane = self.lanes[follow.source as usize].lock().await;
        let mut bodies = vec![Vec::new(); calls.len()];
        let mut running = JoinSet::new();
        let mut is_first = true;
        for (i, call) in calls.into_iter().enumerate() {
            if !call.keep.is_empty()
                && let Ok(kept) = std::fs::read(self.page(&call.keep))
            {
                bodies[i] = kept;
                continue;
            }
            if !std::mem::take(&mut is_first) {
                sleep(follow.source.pause()).await;
            }
            let hub = Arc::clone(self);
            running.spawn(async move {
                let body = match hub.patiently(&call.url, call.body.as_ref(), TRIES).await {
                    // La SEC répond ainsi quand personne n'a publié ce poste pour cette période.
                    Err(Error::Status(404)) if matches!(follow.source, Paced::Sec) => {
                        return (i, Ok(Vec::new()));
                    }
                    body => body.and_then(|b| (follow.shorten)(&call, &b, today())),
                };
                if let (Ok(body), false) = (&body, call.keep.is_empty()) {
                    let _ = hub.write(&hub.page(&call.keep), body);
                }
                (i, body)
            });
        }
        let (mut refused, mut last) = (0, None);
        while let Some(done) = running.join_next().await {
            let (i, body) = done.map_err(|e| Error::Refused(e.to_string()))?;
            match body {
                Ok(body) => bodies[i] = body,
                Err(e) => {
                    refused += 1;
                    last = Some(e);
                }
            }
        }
        match last {
            Some(e) if refused * 10 > bodies.len() => Err(e),
            _ => Ok(bodies),
        }
    }
    /// Après un refus pour excès de demandes, ou une panne, attend la minute suivante, `tries`
    /// fois au plus.
    async fn patiently(
        &self,
        url: &str,
        body: Option<&Value>,
        tries: usize,
    ) -> Result<Vec<u8>, Error> {
        for _ in 1..tries {
            match self.twice(url, body).await {
                Err(Error::Status(429 | 503)) => sleep(NEXT_MINUTE).await,
                Err(Error::Later(s)) => {
                    sleep(Duration::from_secs(s + 1).min(2 * NEXT_MINUTE)).await
                }
                done => return done,
            }
        }
        self.twice(url, body).await
    }
    /// Une seconde tentative si la source ne répond pas ou répond par une panne.
    async fn twice(&self, url: &str, body: Option<&Value>) -> Result<Vec<u8>, Error> {
        match self.once(url, body).await {
            Err(Error::Http(_) | Error::Status(500..)) => {
                sleep(RETRY).await;
                self.once(url, body).await
            }
            done => done,
        }
    }
    async fn once(&self, url: &str, body: Option<&Value>) -> Result<Vec<u8>, Error> {
        let mut request = match body {
            Some(b) => self.http.post(url).json(b),
            None => self.http.get(url),
        };
        if is_sec(url) {
            let mut last = self.asked_sec.lock().await;
            if let Some(last) = *last {
                tokio::time::sleep_until(last + SEC_PAUSE).await;
            }
            *last = Some(tokio::time::Instant::now());
            if let Some(agent) = self.agent(url) {
                request = request.header(reqwest::header::USER_AGENT, agent);
            }
        }
        let response = request.send().await?;
        let status = response.status();
        if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
            let wait = response.headers().get(reqwest::header::RETRY_AFTER);
            if let Some(wait) = wait.and_then(|v| v.to_str().ok()?.parse().ok()) {
                return Err(Error::Later(wait));
            }
        }
        if !status.is_success() {
            return Err(Error::Status(status.as_u16()));
        }
        Ok(response.bytes().await?.to_vec())
    }
}

#[cfg(test)]
mod tests;
