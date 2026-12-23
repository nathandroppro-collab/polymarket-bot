//! Réseaux, stablecoins, finance décentralisée et humeur du marché crypto.
//!
//! | Source | Demandes | Conditions |
//! |---|---|---|
//! | Coin Metrics | `timeseries/asset-metrics` | CC BY-NC 4.0 : usage non commercial, source à citer |
//! | mempool.space | `fees`, `mempool`, `difficulty-adjustment`, `mining` | service public |
//! | DefiLlama | `chains`, `protocols`, `overview`, `stablecoins`, `pools` | source à citer |
//! | alternative.me | `fng` | source à citer à côté du chiffre |

use std::collections::HashMap;

use serde::{Deserialize, Deserializer, Serialize};

use super::crypto::Curve;
use super::read::{Series, period};
use super::{Call, Error};

const COIN_METRICS: &str = "https://community-api.coinmetrics.io/v4";
const MEMPOOL: &str = "https://mempool.space/api";
const LLAMA: &str = "https://api.llama.fi";
const STABLECOINS: &str = "https://stablecoins.llama.fi";
const YIELDS: &str = "https://yields.llama.fi";
const FEAR: &str = "https://api.alternative.me/fng/?limit=0&format=json";

/// Réseaux dont Coin Metrics publie les échanges avec les plateformes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Chain {
    Btc,
    Eth,
}
impl Chain {
    pub const fn code(self) -> &'static str {
        match self {
            Self::Btc => "btc",
            Self::Eth => "eth",
        }
    }
    /// Le bitcoin se paie depuis 2010 ; l'ether depuis août 2015.
    const fn since(self) -> &'static str {
        match self {
            Self::Btc => "2011-01-01",
            Self::Eth => "2015-08-08",
        }
    }
}

/// Mesures de Coin Metrics, et leur nom dans Orvane.
const MEASURES: [(&str, &str); 11] = [
    ("PriceUSD", "price"),
    // Capitalisation divisée par le prix auquel chaque pièce a bougé pour la dernière fois.
    ("CapMVRVCur", "mvrv"),
    ("AdrActCnt", "addresses"),
    ("TxCnt", "transactions"),
    ("FeeTotNtv", "fees"),
    ("IssTotNtv", "issued"),
    ("FlowInExNtv", "in"),
    ("FlowOutExNtv", "out"),
    // Pièces détenues par les plateformes que Coin Metrics connaît.
    ("SplyExNtv", "held"),
    ("SplyCur", "supply"),
    // TH/s ; l'ether n'est plus miné.
    ("HashRate", "hash"),
];

pub fn network_calls(chain: Chain) -> Vec<Call> {
    let wanted = MEASURES
        .iter()
        .filter(|(_, name)| *name != "hash" || chain == Chain::Btc);
    let metrics: Vec<_> = wanted.map(|(theirs, _)| *theirs).collect();
    vec![
        format!(
            "{COIN_METRICS}/timeseries/asset-metrics?assets={}&metrics={}&frequency=1d\
             &page_size=10000&start_time={}",
            chain.code(),
            metrics.join(","),
            chain.since()
        )
        .into(),
    ]
}
/// Une valeur par jour. La dernière journée peut manquer de certaines mesures.
pub fn network(b: &[Vec<u8>]) -> Result<Vec<Series>, Error> {
    #[derive(Deserialize)]
    struct Page {
        data: Vec<HashMap<String, Option<String>>>,
    }
    let page: Page = serde_json::from_slice(&b[0])?;
    let mut all: Vec<Series> = MEASURES
        .iter()
        .map(|(_, name)| Series {
            key: (*name).to_owned(),
            ..Series::default()
        })
        .collect();
    for row in &page.data {
        let read = |name: &str| row.get(name)?.as_deref();
        let day = read("time")
            .and_then(period)
            .ok_or(Error::Unreadable("jour de Coin Metrics"))?;
        for (series, (theirs, _)) in all.iter_mut().zip(MEASURES) {
            if let Some(v) = read(theirs).and_then(|t| t.parse::<f64>().ok()) {
                series.days.push(day);
                series.values.push(v);
            }
        }
    }
    all.retain(|s| !s.days.is_empty());
    if all.is_empty() {
        return Err(Error::Unreadable("mesures de Coin Metrics"));
    }
    Ok(all)
}

pub fn fear_calls() -> Vec<Call> {
    vec![FEAR.to_owned().into()]
}
/// Indice « peur et avidité » d'alternative.me, de 0 à 100, chaque jour depuis février 2018.
pub fn fear(b: &[Vec<u8>]) -> Result<Vec<Series>, Error> {
    #[derive(Deserialize)]
    struct Page {
        data: Vec<Row>,
    }
    #[derive(Deserialize)]
    struct Row {
        value: String,
        timestamp: String,
    }
    let page: Page = serde_json::from_slice(&b[0])?;
    let mut out = Series {
        key: "fear".into(),
        ..Series::default()
    };
    // Du plus récent au plus ancien.
    for r in page.data.iter().rev() {
        let (Ok(value), Ok(at)) = (r.value.parse(), r.timestamp.parse::<i64>()) else {
            return Err(Error::Unreadable("indice d'alternative.me"));
        };
        let day = i32::try_from(at.div_euclid(86_400)).unwrap_or(0);
        if out.days.last() != Some(&day) {
            out.days.push(day);
            out.values.push(value);
        }
    }
    Ok(vec![out])
}

/// Bloc que les mineurs composeraient maintenant avec les transactions en attente.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all(deserialize = "camelCase"))]
pub struct NextBlock {
    #[serde(rename(deserialize = "nTx"))]
    transactions: f64,
    /// Somme des frais, en satoshis.
    #[serde(rename(deserialize = "totalFees"))]
    fees: f64,
    /// Satoshis par octet virtuel.
    #[serde(rename(deserialize = "medianFee"))]
    median: f64,
    #[serde(rename(deserialize = "feeRange"))]
    range: Vec<f64>,
}
/// Ajustement de la difficulté, tous les 2016 blocs.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Adjustment {
    #[serde(rename(serialize = "progress"))]
    progress_percent: f64,
    /// Variation attendue, en %.
    #[serde(rename(serialize = "change"))]
    difficulty_change: f64,
    #[serde(rename(serialize = "previous"))]
    previous_retarget: f64,
    #[serde(rename(serialize = "blocks"))]
    remaining_blocks: f64,
    /// Date prévue, en ms.
    #[serde(rename(serialize = "ms"))]
    estimated_retarget_date: f64,
    /// Durée moyenne d'un bloc depuis le dernier ajustement, en ms.
    #[serde(rename(serialize = "average"))]
    time_avg: f64,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Mempool {
    /// Frais conseillés, en satoshis par octet virtuel : bloc suivant, demi-heure, heure.
    advised: [f64; 3],
    /// Transactions en attente et place qu'elles prennent, en octets virtuels.
    waiting: f64,
    size: f64,
    next: Vec<NextBlock>,
    adjustment: Adjustment,
}
pub fn mempool_calls() -> Vec<Call> {
    [
        "v1/fees/recommended",
        "mempool",
        "v1/fees/mempool-blocks",
        "v1/difficulty-adjustment",
    ]
    .map(|path| format!("{MEMPOOL}/{path}").into())
    .into()
}
pub fn mempool(b: &[Vec<u8>]) -> Result<Mempool, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Advised {
        fastest_fee: f64,
        half_hour_fee: f64,
        hour_fee: f64,
    }
    #[derive(Deserialize)]
    struct Waiting {
        count: f64,
        vsize: f64,
    }
    let a: Advised = serde_json::from_slice(&b[0])?;
    let w: Waiting = serde_json::from_slice(&b[1])?;
    Ok(Mempool {
        advised: [a.fastest_fee, a.half_hour_fee, a.hour_fee],
        waiting: w.count,
        size: w.vsize,
        next: serde_json::from_slice(&b[2])?,
        adjustment: serde_json::from_slice(&b[3])?,
    })
}

/// Blocs trouvés par un groupe de mineurs.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Pool {
    name: String,
    #[serde(rename(deserialize = "blockCount"))]
    blocks: f64,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Mining {
    /// `hash` : EH/s chaque jour ; `difficulty` : milliers de milliards à chaque ajustement.
    curves: Vec<Curve>,
    /// Depuis une semaine, du plus gros au plus petit.
    pools: Vec<Pool>,
}
pub fn mining_calls() -> Vec<Call> {
    ["v1/mining/hashrate/3y", "v1/mining/pools/1w"]
        .map(|path| format!("{MEMPOOL}/{path}").into())
        .into()
}
pub fn mining(b: &[Vec<u8>]) -> Result<Mining, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Hash {
        timestamp: f64,
        avg_hashrate: f64,
    }
    #[derive(Deserialize)]
    struct Difficulty {
        time: f64,
        difficulty: f64,
    }
    #[derive(Deserialize)]
    struct Past {
        hashrates: Vec<Hash>,
        difficulty: Vec<Difficulty>,
    }
    #[derive(Deserialize)]
    struct Pools {
        pools: Vec<Pool>,
    }
    let past: Past = serde_json::from_slice(&b[0])?;
    let hash = past.hashrates.iter();
    let steps = past.difficulty.iter();
    let mut pools = serde_json::from_slice::<Pools>(&b[1])?.pools;
    pools.sort_by(|a, b| b.blocks.total_cmp(&a.blocks));
    Ok(Mining {
        curves: vec![
            Curve::new(
                "hash",
                hash.map(|h| (h.timestamp * 1000.0, h.avg_hashrate / 1e18)),
            ),
            Curve::new(
                "difficulty",
                steps.map(|d| (d.time * 1000.0, d.difficulty / 1e12)),
            ),
        ],
        pools,
    })
}

// DefiLlama

/// Réseaux dont l'histoire des dépôts est lue, du plus gros au plus petit.
const PAST_CHAINS: usize = 9;
/// Stablecoins dont l'histoire est lue.
const PAST_STABLES: usize = 4;
/// Montant sous lequel un protocole, un stablecoin ou un réseau n'est pas gardé.
const LEAST: f64 = 1e6;
/// Dépôts à partir desquels un placement est gardé.
const LEAST_POOL: f64 = 1e7;
const MOST_PROTOCOLS: usize = 300;
const MOST_RANKED: usize = 80;
/// Ce ne sont pas des protocoles de finance décentralisée : dépôts des plateformes
/// centralisées, ponts entre réseaux, réseaux eux-mêmes.
const LEFT_OUT: [&str; 4] = ["CEX", "Bridge", "Canonical Bridge", "Chain"];

/// Une date en secondes, écrite en nombre ou entre guillemets selon l'adresse.
fn seconds<'de, D: Deserializer<'de>>(d: D) -> Result<f64, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Either {
        Number(f64),
        Text(String),
    }
    match Either::deserialize(d)? {
        Either::Number(n) => Ok(n),
        Either::Text(t) => t.parse().map_err(serde::de::Error::custom),
    }
}

/// Dépôts d'un réseau, en dollars.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Deposits {
    name: String,
    #[serde(rename(serialize = "code"), alias = "tokenSymbol")]
    symbol: Option<String>,
    tvl: f64,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Chains {
    list: Vec<Deposits>,
    /// `total`, puis les plus gros réseaux sous leur nom.
    curves: Vec<Curve>,
}
pub fn chains_first() -> Vec<Call> {
    vec![format!("{LLAMA}/v2/chains").into()]
}
fn sorted_chains(body: &[u8]) -> Result<Vec<Deposits>, Error> {
    let mut all: Vec<Deposits> = serde_json::from_slice(body)?;
    all.retain(|c| c.tvl >= LEAST);
    all.sort_by(|a, b| b.tvl.total_cmp(&a.tvl));
    Ok(all)
}
pub fn chains_calls(b: &[Vec<u8>], _: i32) -> Result<Vec<Call>, Error> {
    let past = |path: String, key: &str| Call {
        key: key.to_owned(),
        ..format!("{LLAMA}/v2/historicalChainTvl{path}").into()
    };
    // Le nom va dans l'adresse.
    let safe = |c: char| c.is_ascii_alphanumeric() || " -.".contains(c);
    let list = sorted_chains(&b[0])?;
    let named = list.iter().filter(|c| c.name.chars().all(safe));
    let mut calls = vec![past(String::new(), "total")];
    calls.extend(
        named
            .take(PAST_CHAINS)
            .map(|c| past(format!("/{}", c.name.replace(' ', "%20")), &c.name)),
    );
    Ok(calls)
}
pub fn chains_keep(call: &Call, body: &[u8], _: i32) -> Result<Vec<u8>, Error> {
    #[derive(Deserialize)]
    struct Day {
        date: f64,
        tvl: f64,
    }
    let days: Vec<Day> = serde_json::from_slice(body)?;
    let points = days.iter().map(|d| (d.date * 1000.0, d.tvl));
    Ok(serde_json::to_vec(&Curve::new(&call.key, points))?)
}
pub fn chains(b: &[Vec<u8>]) -> Result<Chains, Error> {
    Ok(Chains {
        list: sorted_chains(&b[0])?,
        curves: kept(&b[1..])?,
    })
}
/// Courbes préparées dès leur arrivée ; une réponse vide est un refus isolé.
fn kept(b: &[Vec<u8>]) -> Result<Vec<Curve>, Error> {
    b.iter()
        .filter(|b| !b.is_empty())
        .map(|b| Ok(serde_json::from_slice(b)?))
        .collect()
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Protocol {
    name: String,
    category: String,
    /// Réseau où se trouvent la plupart des dépôts, et nombre de réseaux.
    chain: String,
    chains: usize,
    tvl: f64,
    /// Variations d'un jour et d'une semaine, en %.
    day: Option<f64>,
    week: Option<f64>,
    cap: Option<f64>,
    /// Frais payés par les utilisateurs en 24 heures et 30 jours, en dollars.
    fees: Option<f64>,
    fees_month: Option<f64>,
    /// Part de ces frais gardée par le protocole en 30 jours.
    kept_month: Option<f64>,
}
/// Ce qu'un protocole a encaissé ou échangé, en dollars.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Ranked {
    name: String,
    category: String,
    chain: String,
    chains: usize,
    day: Option<f64>,
    week: Option<f64>,
    month: f64,
    /// Les trente jours d'avant.
    before: Option<f64>,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Ranking {
    /// Tous les protocoles : 24 heures, 7 jours, 30 jours.
    total: [Option<f64>; 3],
    curve: Curve,
    list: Vec<Ranked>,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Protocols {
    list: Vec<Protocol>,
    fees: Ranking,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Overview {
    total24h: Option<f64>,
    total7d: Option<f64>,
    total30d: Option<f64>,
    #[serde(default)]
    total_data_chart: Vec<(f64, f64)>,
    protocols: Vec<Flow>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Flow {
    defillama_id: String,
    name: String,
    display_name: Option<String>,
    category: Option<String>,
    #[serde(default)]
    chains: Vec<String>,
    total24h: Option<f64>,
    total7d: Option<f64>,
    total30d: Option<f64>,
    total60dto30d: Option<f64>,
}
fn overview(what: &str, chart: bool) -> Call {
    let join = if what.contains('?') { '&' } else { '?' };
    format!(
        "{LLAMA}/overview/{what}{join}excludeTotalDataChart={}&excludeTotalDataChartBreakdown=true",
        !chart
    )
    .into()
}
fn ranking(o: &Overview) -> Ranking {
    let mut list: Vec<Ranked> = o
        .protocols
        .iter()
        .filter_map(|p| {
            Some(Ranked {
                name: p.display_name.as_ref().unwrap_or(&p.name).clone(),
                category: p.category.clone().unwrap_or_default(),
                chain: p.chains.first().cloned().unwrap_or_default(),
                chains: p.chains.len(),
                day: p.total24h,
                week: p.total7d,
                month: p.total30d.filter(|m| *m > 0.0)?,
                before: p.total60dto30d,
            })
        })
        .collect();
    list.sort_by(|a, b| b.month.total_cmp(&a.month));
    list.truncate(MOST_RANKED);
    Ranking {
        total: [o.total24h, o.total7d, o.total30d],
        curve: Curve::new(
            "total",
            o.total_data_chart.iter().map(|(s, v)| (s * 1000.0, *v)),
        ),
        list,
    }
}
pub fn protocols_calls() -> Vec<Call> {
    vec![
        format!("{LLAMA}/protocols").into(),
        overview("fees?dataType=dailyFees", true),
        overview("fees?dataType=dailyRevenue", false),
    ]
}
pub fn protocols(b: &[Vec<u8>]) -> Result<Protocols, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Row {
        id: String,
        name: String,
        category: Option<String>,
        chain: Option<String>,
        #[serde(default)]
        chains: Vec<String>,
        #[serde(default)]
        chain_tvls: HashMap<String, f64>,
        tvl: Option<f64>,
        #[serde(rename = "change_1d")]
        day: Option<f64>,
        #[serde(rename = "change_7d")]
        week: Option<f64>,
        mcap: Option<f64>,
    }
    let rows: Vec<Row> = serde_json::from_slice(&b[0])?;
    let fees: Overview = serde_json::from_slice(&b[1])?;
    let kept: Overview = serde_json::from_slice(&b[2])?;
    let by_id = |o: &Overview| -> HashMap<String, (Option<f64>, Option<f64>)> {
        let line = |p: &Flow| (p.defillama_id.clone(), (p.total24h, p.total30d));
        o.protocols.iter().map(line).collect()
    };
    let (paid, held) = (by_id(&fees), by_id(&kept));
    let mut list: Vec<Protocol> = rows
        .into_iter()
        .filter_map(|r| {
            let tvl = r.tvl.filter(|t| *t >= LEAST)?;
            let category = r.category.unwrap_or_default();
            if LEFT_OUT.contains(&category.as_str()) {
                return None;
            }
            let of = |c: &String| r.chain_tvls.get(c).copied().unwrap_or(0.0);
            let main = r.chains.iter().max_by(|a, b| of(a).total_cmp(&of(b)));
            let (day_fees, month_fees) = paid.get(&r.id).copied().unwrap_or_default();
            Some(Protocol {
                chain: main.cloned().or(r.chain).unwrap_or_default(),
                chains: r.chains.len(),
                name: r.name,
                category,
                tvl,
                day: r.day,
                week: r.week,
                cap: r.mcap.filter(|m| *m > 0.0),
                fees: day_fees,
                fees_month: month_fees,
                kept_month: held.get(&r.id).and_then(|k| k.1),
            })
        })
        .collect();
    list.sort_by(|a, b| b.tvl.total_cmp(&a.tvl));
    list.truncate(MOST_PROTOCOLS);
    Ok(Protocols {
        list,
        fees: ranking(&fees),
    })
}
pub fn exchanges_calls() -> Vec<Call> {
    vec![overview("dexs", true)]
}
/// Montants échangés sur les bourses décentralisées.
pub fn exchanges(b: &[Vec<u8>]) -> Result<Ranking, Error> {
    Ok(ranking(&serde_json::from_slice(&b[0])?))
}

/// Un stablecoin. Montants en dollars.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Stable {
    code: String,
    name: String,
    /// Monnaie suivie : « USD », « EUR »…
    peg: String,
    /// « fiat », « crypto » ou « algorithmic ».
    backing: &'static str,
    price: Option<f64>,
    now: f64,
    day: Option<f64>,
    week: Option<f64>,
    month: Option<f64>,
    /// Montant sur chaque réseau, du plus gros au plus petit.
    chains: Vec<(String, f64)>,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Stables {
    list: Vec<Stable>,
    /// Montant de tous les stablecoins sur chaque réseau.
    chains: Vec<(String, f64)>,
    /// `total`, puis les plus gros sous leur code.
    curves: Vec<Curve>,
}
type Amounts = HashMap<String, Option<f64>>;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Asset {
    id: String,
    name: String,
    symbol: String,
    #[serde(default)]
    peg_type: String,
    #[serde(default)]
    peg_mechanism: String,
    price: Option<f64>,
    #[serde(default)]
    circulating: Amounts,
    #[serde(default)]
    circulating_prev_day: Amounts,
    #[serde(default)]
    circulating_prev_week: Amounts,
    #[serde(default)]
    circulating_prev_month: Amounts,
    #[serde(default)]
    chain_circulating: HashMap<String, OnChain>,
}
#[derive(Deserialize)]
struct OnChain {
    #[serde(default)]
    current: Amounts,
}
impl Asset {
    fn units(a: &Amounts) -> Option<f64> {
        a.values().next().copied().flatten()
    }
    /// Un dollar compte pour un dollar, même s'il s'échange à 0,99 ; un euro, pour son cours.
    fn rate(&self) -> f64 {
        if self.peg_type == "peggedUSD" {
            1.0
        } else {
            self.price.unwrap_or(0.0)
        }
    }
    fn now(&self) -> f64 {
        Self::units(&self.circulating).unwrap_or(0.0) * self.rate()
    }
}
pub fn stables_first() -> Vec<Call> {
    vec![
        format!("{STABLECOINS}/stablecoins?includePrices=true").into(),
        format!("{STABLECOINS}/stablecoincharts/all").into(),
    ]
}
fn assets(body: &[u8]) -> Result<Vec<Asset>, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Page {
        pegged_assets: Vec<Asset>,
    }
    let mut all = serde_json::from_slice::<Page>(body)?.pegged_assets;
    all.sort_by(|a, b| b.now().total_cmp(&a.now()));
    Ok(all)
}
pub fn stables_calls(b: &[Vec<u8>], _: i32) -> Result<Vec<Call>, Error> {
    let list = assets(&b[0])?;
    let numbered = list
        .iter()
        .filter(|a| a.id.chars().all(|c| c.is_ascii_digit()));
    Ok(numbered
        .take(PAST_STABLES)
        .map(|a| Call {
            key: a.symbol.clone(),
            ..format!("{STABLECOINS}/stablecoincharts/all?stablecoin={}", a.id).into()
        })
        .collect())
}
fn stable_curve(key: &str, body: &[u8]) -> Result<Curve, Error> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Day {
        #[serde(deserialize_with = "seconds")]
        date: f64,
        #[serde(default, rename = "totalCirculatingUSD")]
        total: Amounts,
    }
    let days: Vec<Day> = serde_json::from_slice(body)?;
    let sum = |a: &Amounts| a.values().flatten().sum::<f64>();
    let points = days.iter().map(|d| (d.date * 1000.0, sum(&d.total)));
    Ok(Curve::new(key, points))
}
pub fn stables_keep(call: &Call, body: &[u8], _: i32) -> Result<Vec<u8>, Error> {
    Ok(serde_json::to_vec(&stable_curve(&call.key, body)?)?)
}
fn largest(amounts: HashMap<String, f64>) -> Vec<(String, f64)> {
    let mut all: Vec<_> = amounts.into_iter().filter(|(_, v)| *v >= LEAST).collect();
    all.sort_by(|a, b| b.1.total_cmp(&a.1));
    all
}
pub fn stables(b: &[Vec<u8>]) -> Result<Stables, Error> {
    let mut by_chain: HashMap<String, f64> = HashMap::new();
    let mut list = Vec::new();
    for a in assets(&b[0])? {
        let (rate, now) = (a.rate(), a.now());
        let usd = |amounts: &Amounts| Asset::units(amounts).map(|v| v * rate);
        let mut own = HashMap::new();
        for (chain, on) in &a.chain_circulating {
            let Some(v) = usd(&on.current) else { continue };
            own.insert(chain.clone(), v);
            *by_chain.entry(chain.clone()).or_default() += v;
        }
        if now < LEAST {
            continue;
        }
        list.push(Stable {
            peg: a.peg_type.trim_start_matches("pegged").to_owned(),
            backing: match a.peg_mechanism.as_str() {
                "fiat-backed" => "fiat",
                "algorithmic" => "algorithmic",
                // Écrit parfois « crytpo-backed ».
                _ => "crypto",
            },
            price: a.price,
            now,
            day: usd(&a.circulating_prev_day),
            week: usd(&a.circulating_prev_week),
            month: usd(&a.circulating_prev_month),
            chains: largest(own),
            code: a.symbol,
            name: a.name,
        });
    }
    let mut curves = vec![stable_curve("total", &b[1])?];
    curves.extend(kept(&b[2..])?);
    Ok(Stables {
        list,
        chains: largest(by_chain),
        curves,
    })
}

/// Un placement : prêt, échange ou mise en gage d'une cryptomonnaie. Rendements en % par an.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all(deserialize = "camelCase"))]
pub struct Placement {
    project: String,
    chain: String,
    symbol: String,
    #[serde(rename(deserialize = "tvlUsd"))]
    tvl: f64,
    /// Payé par l'activité, puis en jetons du protocole.
    #[serde(rename(deserialize = "apyBase"))]
    base: Option<f64>,
    #[serde(rename(deserialize = "apyReward"))]
    reward: Option<f64>,
    #[serde(rename(deserialize = "apy"))]
    total: Option<f64>,
    #[serde(rename(deserialize = "apyMean30d"))]
    mean: Option<f64>,
    #[serde(rename(deserialize = "stablecoin"))]
    stable: bool,
    /// « single » : un seul jeton déposé ; « multi » : plusieurs, donc une perte possible si
    /// leurs cours s'écartent.
    exposure: Option<String>,
    #[serde(skip_serializing, default)]
    outlier: bool,
}
pub fn placements_calls() -> Vec<Call> {
    vec![format!("{YIELDS}/pools").into()]
}
pub fn placements(b: &[Vec<u8>]) -> Result<Vec<Placement>, Error> {
    #[derive(Deserialize)]
    struct Page {
        data: Vec<Placement>,
    }
    let mut all = serde_json::from_slice::<Page>(&b[0])?.data;
    all.retain(|y| y.tvl >= LEAST_POOL && !y.outlier);
    all.sort_by(|a, b| b.tvl.total_cmp(&a.tvl));
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, to_value};

    // Extraits des réponses reçues le 23 décembre 2026.

    #[test]
    fn a_day_keeps_only_what_is_published() {
        let page = br#"{"data":[
            {"asset":"btc","time":"2026-12-21T00:00:00.000000000Z","PriceUSD":"44962.18","CapMVRVCur":"0.905148292390103318","FlowInExNtv":"25915.55","FlowInExNtv-status":"flash"},
            {"asset":"btc","time":"2026-12-22T00:00:00.000000000Z","PriceUSD":"48090.28","CapMVRVCur":null,"FlowInExNtv":"34844.57","FlowInExNtv-status":"flash"}]}"#;
        let all = network(&[page.to_vec()]).unwrap();
        let of = |key: &str| all.iter().find(|s| s.key == key).unwrap();
        assert_eq!(all.len(), 3, "une mesure absente n'a pas de série");
        assert_eq!(of("price").values, [44_962.18, 48_090.28]);
        assert_eq!(of("price").days, [20_808, 20_809]);
        assert_eq!(of("mvrv").days, [20_808]);
        assert!(network(&[br#"{"data":[]}"#.to_vec()]).is_err());
        assert!(!network_calls(Chain::Eth)[0].url.contains("HashRate"));
        assert!(network_calls(Chain::Btc)[0].url.contains("HashRate"));
    }

    #[test]
    fn fear_goes_from_the_oldest_day_to_the_newest() {
        let page = br#"{"name":"Fear and Greed Index","data":[
            {"value":"10","value_classification":"Extreme Fear","timestamp":"1797984000","time_until_update":"77664"},
            {"value":"12","value_classification":"Extreme Fear","timestamp":"1797897600"},
            {"value":"30","value_classification":"Fear","timestamp":"1517443200"}],"metadata":{"error":null}}"#;
        let s = &fear(&[page.to_vec()]).unwrap()[0];
        assert_eq!(s.days, [17_563, 20_809, 20_810]);
        assert_eq!(s.values, [30.0, 12.0, 10.0]);
    }

    #[test]
    fn waiting_transactions_and_the_next_adjustment() {
        let parts = [
            r#"{"fastestFee":2,"halfHourFee":1,"hourFee":1,"economyFee":1,"minimumFee":1}"#,
            r#"{"count":90671,"vsize":39577404,"total_fee":6333697,"fee_histogram":[[3.816,65410]]}"#,
            r#"[{"blockSize":2136277,"blockVSize":997984.75,"nTx":3347,"totalFees":1310884,"medianFee":1.0015,"feeRange":[0.202,1.211,102.39]}]"#,
            r#"{"progressPercent":73.66,"difficultyChange":-4.43,"estimatedRetargetDate":1798326328378,"remainingBlocks":531,"remainingTime":333594378,"previousRetarget":-7.17,"previousTime":1797059800,"nextRetargetHeight":981792,"timeAvg":628238,"adjustedTimeAvg":628238,"timeOffset":0,"expectedBlocks":1554.89}"#,
        ];
        let m = mempool(&parts.map(|p| p.as_bytes().to_vec())).unwrap();
        assert_eq!(
            to_value(&m).unwrap(),
            json!({"advised": [2.0, 1.0, 1.0], "waiting": 90671.0, "size": 39577404.0,
                "next": [{"transactions": 3347.0, "fees": 1310884.0, "median": 1.0015, "range": [0.202, 1.211, 102.39]}],
                "adjustment": {"progress": 73.66, "change": -4.43, "previous": -7.17, "blocks": 531.0,
                    "ms": 1798326328378.0f64, "average": 628238.0}})
        );
    }

    #[test]
    fn mining_is_told_in_readable_units() {
        let past = br#"{"hashrates":[{"timestamp":1797984000,"avgHashrate":890544283228956500000}],"difficulty":[{"time":1797059800,"height":979776,"difficulty":134676186573113.9,"adjustment":0.928}],"currentHashrate":869803999003491000000,"currentDifficulty":134676186573113.9}"#;
        let pools = br#"{"pools":[{"poolId":1,"name":"B","blockCount":9},{"poolId":112,"name":"A","blockCount":223}],"blockCount":232}"#;
        let m = mining(&[past.to_vec(), pools.to_vec()]).unwrap();
        assert!((m.curves[0].values[0] - 890.544).abs() < 0.001, "EH/s");
        assert!((m.curves[1].values[0] - 134.676).abs() < 0.001);
        assert_eq!(m.pools[0].name, "A");
    }

    #[test]
    fn chains_then_the_past_of_the_largest() {
        let list = br#"[{"gecko_id":null,"tvl":2e9,"tokenSymbol":"HYPE","name":"Hyperliquid L1","chainId":999},
            {"gecko_id":"ethereum","tvl":32e9,"tokenSymbol":"ETH","name":"Ethereum","chainId":1},
            {"gecko_id":null,"tvl":999.0,"tokenSymbol":null,"name":"Maya","chainId":2}]"#;
        let calls = chains_calls(&[list.to_vec()], 0).unwrap();
        let urls: Vec<_> = calls
            .iter()
            .map(|c| c.url.rsplit('/').next().unwrap())
            .collect();
        assert_eq!(urls, ["historicalChainTvl", "Ethereum", "Hyperliquid%20L1"]);
        let past =
            chains_keep(&calls[1], br#"[{"date":1797984000,"tvl":32608489123}]"#, 0).unwrap();
        // Un réseau qui n'a pas répondu laisse une place vide.
        let all = chains(&[list.to_vec(), Vec::new(), past]).unwrap();
        assert_eq!((all.list.len(), all.curves.len()), (2, 1));
        assert_eq!(
            (all.curves[0].key.as_str(), all.curves[0].ms[0]),
            ("Ethereum", 1_797_984_000_000.0)
        );
        assert_eq!(
            to_value(&all.list[0]).unwrap(),
            json!({"name": "Ethereum", "code": "ETH", "tvl": 32e9})
        );
    }

    #[test]
    fn a_protocol_meets_its_fees() {
        let list = br#"[
            {"id":"1599","name":"Aave V3","category":"Lending","chain":"Multi-Chain","chains":["Base","Ethereum"],"chainTvls":{"Ethereum":10.68e9,"Ethereum-borrowed":7.4e9,"Base":0.4e9},"tvl":12.5e9,"change_1h":0.1,"change_1d":2.5,"change_7d":7.8,"mcap":null},
            {"id":"2269","name":"Binance CEX","category":"CEX","chain":"Multi-Chain","chains":[],"chainTvls":{},"tvl":97e9,"change_1d":1.0,"change_7d":2.0,"mcap":null},
            {"id":"3","name":"Petit","category":"Dexs","chain":"Base","chains":["Base"],"chainTvls":{"Base":5},"tvl":5,"change_1d":null,"change_7d":null,"mcap":0}]"#;
        let fees = |month: f64| {
            format!(
                r#"{{"total24h":5.9e7,"total7d":4.2e8,"total30d":1.9e9,"totalDataChart":[[1797897600,5.6e7]],"protocols":[
            {{"defillamaId":"1599","name":"Aave V3","displayName":"Aave V3","category":"Lending","chains":["Ethereum"],"total24h":845992,"total7d":9585955,"total30d":{month},"total60dto30d":7e7}},
            {{"defillamaId":"9","name":"Muet","chains":[],"total24h":null,"total7d":null,"total30d":0,"total60dto30d":null}}]}}"#
            )
        };
        let all = protocols(&[list.to_vec(), fees(8e7).into(), fees(1.2e7).into()]).unwrap();
        assert_eq!(
            all.list.len(),
            1,
            "ni plateforme centralisée, ni dépôts minuscules"
        );
        let aave = &all.list[0];
        assert_eq!((aave.chain.as_str(), aave.chains), ("Ethereum", 2));
        assert_eq!(
            (aave.fees, aave.fees_month, aave.kept_month),
            (Some(845_992.0), Some(8e7), Some(1.2e7))
        );
        assert_eq!((all.fees.list.len(), all.fees.curve.values[0]), (1, 5.6e7));
    }

    #[test]
    fn a_dollar_counts_for_one_and_a_euro_for_its_price() {
        let page = br#"{"peggedAssets":[
            {"id":"254","name":"EUR CoinVertible","symbol":"EURCV","pegType":"peggedEUR","pegMechanism":"fiat-backed","price":1.25,"circulating":{"peggedEUR":1e9},"circulatingPrevDay":{"peggedEUR":1e9},"circulatingPrevWeek":{},"circulatingPrevMonth":{"peggedEUR":null},"chainCirculating":{"Ethereum":{"current":{"peggedEUR":1e9}}}},
            {"id":"1","name":"Tether","symbol":"USDT","pegType":"peggedUSD","pegMechanism":"fiat-backed","price":0.99888,"circulating":{"peggedUSD":170e9},"circulatingPrevDay":{"peggedUSD":169e9},"circulatingPrevWeek":{"peggedUSD":172e9},"circulatingPrevMonth":{"peggedUSD":174e9},"chainCirculating":{"Tron":{"current":{"peggedUSD":80e9}},"Ethereum":{"current":{"peggedUSD":90e9}},"Vide":{"current":{}}}}],"chains":[]}"#;
        let total = br#"[{"date":"1797984000","totalCirculating":{"peggedUSD":278e9},"totalCirculatingUSD":{"peggedUSD":278e9,"peggedEUR":1e9}}]"#;
        let calls = stables_calls(&[page.to_vec(), total.to_vec()], 0).unwrap();
        assert_eq!((calls[0].key.as_str(), calls.len()), ("USDT", 2));
        let past = stables_keep(&calls[0], total, 0).unwrap();
        let all = stables(&[page.to_vec(), total.to_vec(), past, Vec::new()]).unwrap();
        let (usdt, euro) = (&all.list[0], &all.list[1]);
        assert_eq!(
            (usdt.now, usdt.week, usdt.backing),
            (170e9, Some(172e9), "fiat")
        );
        assert_eq!(
            (euro.now, euro.week, euro.month, euro.peg.as_str()),
            (1.25e9, None, None, "EUR")
        );
        assert_eq!(
            all.chains,
            [("Ethereum".into(), 91.25e9), ("Tron".into(), 80e9)]
        );
        let keys: Vec<_> = all.curves.iter().map(|c| c.key.as_str()).collect();
        assert_eq!(
            (keys, all.curves[0].values[0]),
            (vec!["total", "USDT"], 279e9)
        );
    }

    #[test]
    fn small_or_odd_placements_are_left_out() {
        let row = |tvl: f64, outlier: bool| {
            format!(
                r#"{{"chain":"Ethereum","project":"lido","symbol":"STETH","tvlUsd":{tvl},"apyBase":2.33,"apyReward":null,"apy":2.33,"apyMean30d":2.79,"stablecoin":false,"ilRisk":"no","exposure":"single","outlier":{outlier}}}"#
            )
        };
        let page = format!(
            r#"{{"status":"success","data":[{},{},{}]}}"#,
            row(5e6, false),
            row(2e7, false),
            row(9e9, true)
        );
        let all = placements(&[page.into()]).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(
            to_value(&all[0]).unwrap(),
            json!({"project": "lido", "chain": "Ethereum", "symbol": "STETH", "tvl": 2e7, "base": 2.33,
                "reward": null, "total": 2.33, "mean": 2.79, "stable": false, "exposure": "single"})
        );
    }
}
