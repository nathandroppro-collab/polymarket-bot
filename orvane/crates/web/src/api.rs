//! Les commandes de l'application de bureau, une adresse chacune.

use std::sync::{Arc, Mutex, MutexGuard};

use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::header::{
    CACHE_CONTROL, CONTENT_SECURITY_POLICY, CONTENT_TYPE, COOKIE, LOCATION, REFERRER_POLICY,
    SET_COOKIE, X_CONTENT_TYPE_OPTIONS,
};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{Next, from_fn_with_state, map_response};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use orvane_engine::{
    Account, Action, Alert, Board, Control, Engine, Liquidated, Page as StatisticsPage, Playing,
    Query as OptionsQuery, Recording, StatisticsQuery, Venue, View,
};
use orvane_storage::Store;
use rust_embed::RustEmbed;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub struct App {
    pub store: Mutex<Store>,
    pub engine: Engine,
    pub quarantined: Option<String>,
    pub key: String,
}
type Shared = State<Arc<App>>;
type Reply = Result<Json<Value>, Failure>;

/// Refus : le texte est le même que dans l'application de bureau.
pub struct Failure(String);
impl<E: std::fmt::Display> From<E> for Failure {
    fn from(e: E) -> Self {
        Self(e.to_string())
    }
}
impl IntoResponse for Failure {
    fn into_response(self) -> Response {
        (StatusCode::UNPROCESSABLE_ENTITY, self.0).into_response()
    }
}

fn store(app: &App) -> MutexGuard<'_, Store> {
    // Un verrou empoisonné ne compromet pas SQLite : chaque écriture est atomique.
    app.store.lock().unwrap_or_else(|e| e.into_inner())
}
fn reply(v: impl Serialize) -> Reply {
    Ok(Json(serde_json::to_value(v)?))
}

/// Adresse de contact que l'utilisateur donne à la SEC ; vide : aucune.
pub fn contact(settings: &Value) -> &str {
    settings
        .get("contact")
        .and_then(Value::as_str)
        .unwrap_or_default()
}

/// Réglages d'enregistrement ; absents ou illisibles, ceux d'origine.
pub fn recording(settings: &Value) -> Recording {
    settings
        .get("recording")
        .and_then(|r| serde_json::from_value(r.clone()).ok())
        .unwrap_or_default()
}

#[derive(RustEmbed)]
#[folder = "../../apps/desktop/dist"]
struct Interface;

const COOKIE_NAME: &str = "orvane-cle";
const POLICY: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; \
    font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'";

/// Compare toute la longueur, pour ne rien dire de la position de la première différence.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}
fn cookie(headers: &HeaderMap) -> Option<&str> {
    let all = headers.get_all(COOKIE).into_iter();
    all.filter_map(|h| h.to_str().ok())
        .flat_map(|h| h.split(';'))
        .filter_map(|c| c.trim().split_once('='))
        .find_map(|(name, value)| (name == COOKIE_NAME).then_some(value))
}

#[derive(Deserialize)]
struct Link {
    cle: Option<String>,
}

/// Le lien pose un cookie puis disparaît de l'adresse ; ensuite, seul le cookie compte.
async fn guard(State(app): Shared, link: Query<Link>, request: Request, next: Next) -> Response {
    if request.uri().path() == "/" && link.cle.as_deref().is_some_and(|k| same(k, &app.key)) {
        let cookie = format!(
            "{COOKIE_NAME}={}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000",
            app.key
        );
        return (
            StatusCode::SEE_OTHER,
            [(SET_COOKIE, cookie), (LOCATION, "/".into())],
        )
            .into_response();
    }
    if cookie(request.headers()).is_some_and(|k| same(k, &app.key)) {
        return next.run(request).await;
    }
    let text = "Accès refusé. Ouvre Orvane avec le lien complet affiché à son démarrage.";
    (StatusCode::UNAUTHORIZED, text).into_response()
}

async fn protect(mut response: Response) -> Response {
    let h = response.headers_mut();
    h.insert(CONTENT_SECURITY_POLICY, HeaderValue::from_static(POLICY));
    h.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    h.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

async fn page() -> Result<Response, Failure> {
    let html = Interface::get("index.html").ok_or("interface absente")?;
    // La marque dit à l'interface que le moteur est derrière cette adresse.
    let html = std::str::from_utf8(&html.data)?.replacen(
        "<head>",
        "<head><meta name=\"orvane-web\" />",
        1,
    );
    Ok(([(CONTENT_TYPE, "text/html; charset=utf-8")], html).into_response())
}
async fn file(Path(path): Path<String>) -> Response {
    match Interface::get(&path) {
        Some(f) => {
            let kind = f.metadata.mimetype().to_owned();
            ([(CONTENT_TYPE, kind)], Body::from(f.data.into_owned())).into_response()
        }
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

#[derive(Deserialize)]
struct Named {
    #[serde(default)]
    id: i64,
    #[serde(default)]
    name: String,
    #[serde(default)]
    key: String,
    #[serde(default)]
    reason: String,
    layout: Option<Value>,
    #[serde(default)]
    value: Value,
}

/// Commandes courtes sur la base ; mêmes noms que celles de Tauri.
async fn command(State(app): Shared, Path(name): Path<String>, Json(a): Json<Named>) -> Reply {
    let mut db = store(&app);
    let layout = a.layout.as_ref();
    match name.as_str() {
        "load_state" => {
            let mut state = serde_json::to_value(db.state()?)?;
            state["quarantined"] = json!(app.quarantined);
            reply(state)
        }
        "save_settings" => {
            db.save_settings(&a.value)?;
            app.engine.configure(recording(&a.value));
            app.engine.sign(contact(&a.value));
            reply(())
        }
        "load_document" => reply(db.document(&a.key)?),
        "save_document" => reply(db.save_document(&a.key, &a.value)?),
        "save_layout" => reply(db.save_layout(a.id, layout.ok_or("disposition attendue")?)?),
        "keep_rejected_layout" => {
            let layout = layout.ok_or("disposition attendue")?;
            reply(db.keep_rejected_layout(a.id, layout, &a.reason)?)
        }
        "create_workspace" => reply(db.create_workspace(&a.name, layout)?),
        "rename_workspace" => reply(db.rename_workspace(a.id, &a.name)?),
        "delete_workspace" => reply(db.delete_workspace(a.id)?),
        "set_active_workspace" => reply(db.set_active(a.id)?),
        "market_status" => reply(app.engine.status()),
        "diagnostics" => reply(json!({
            "version": env!("CARGO_PKG_VERSION"),
            "processId": std::process::id(),
            "system": format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
            "databasePath": db.path().display().to_string(),
            "databaseBytes": db.size_bytes(),
        })),
        _ => Err(format!("commande inconnue : {name}").into()),
    }
}

/// Image d'état binaire des vues demandées. L'interface en demande une à la fois.
async fn frame(State(app): Shared, Json(views): Json<Vec<View>>) -> Result<Vec<u8>, Failure> {
    // Le calcul ne bloque pas les autres réponses.
    Ok(tokio::task::spawn_blocking(move || app.engine.frame(&views)).await?)
}

#[derive(Deserialize)]
struct Optioned {
    query: OptionsQuery,
    #[serde(default)]
    replayed: bool,
}
/// Options, demandées à leur source seulement quand un écran est ouvert.
async fn options(State(app): Shared, Json(o): Json<Optioned>) -> Reply {
    reply(app.engine.options(o.query, o.replayed).await)
}

#[derive(Deserialize)]
struct Statistics {
    query: StatisticsQuery,
    known: f64,
}
/// Statistiques officielles : la réponse est déjà écrite, elle part telle quelle.
async fn statistics(State(app): Shared, Json(s): Json<Statistics>) -> Json<StatisticsPage> {
    Json(app.engine.statistics(s.query, s.known).await)
}

#[derive(Deserialize)]
struct Given {
    text: String,
}
/// Un relevé de la FINRA pèse trois mégaoctets.
const LARGEST_FILE: usize = 16 << 20;
/// Fichier que l'utilisateur a téléchargé lui-même ; renvoie le jour qu'il décrit.
async fn give_file(State(app): Shared, Json(g): Json<Given>) -> Reply {
    reply(app.engine.give(g.text).await?)
}

#[derive(Deserialize)]
struct After {
    venue: Venue,
    after: u64,
}
/// Cours d'une plateforme, changés depuis la dernière demande.
async fn quotes(State(app): Shared, Json(a): Json<After>) -> Json<Board> {
    Json(app.engine.quotes(a.venue, a.after).await)
}

#[derive(Deserialize)]
struct Since {
    after: u64,
}
/// Liquidations notées depuis la dernière demande.
async fn liquidations(State(app): Shared, Json(a): Json<Since>) -> Json<Liquidated> {
    Json(app.engine.liquidations(a.after).await)
}

#[derive(Deserialize)]
struct Heard {
    after: u64,
    #[serde(default)]
    wait: bool,
}
/// Alertes et déclenchements depuis la dernière demande, tout de suite ou au prochain.
async fn alerts(State(app): Shared, Json(a): Json<Heard>) -> Reply {
    reply(if a.wait {
        app.engine.next_alerts(a.after).await
    } else {
        app.engine.alerts(a.after)
    })
}
#[derive(Deserialize)]
struct Alerted {
    alert: Alert,
}
async fn save_alert(State(app): Shared, Json(a): Json<Alerted>) -> Reply {
    reply(app.engine.save_alert(a.alert)?)
}
#[derive(Deserialize)]
struct Numbered {
    id: u32,
}
async fn delete_alert(State(app): Shared, Json(n): Json<Numbered>) -> Reply {
    reply(app.engine.delete_alert(n.id)?)
}
async fn test_alert(State(app): Shared, Json(a): Json<Alerted>) -> Reply {
    reply(app.engine.test_alert(a.alert).await?)
}

#[derive(Deserialize)]
struct Owned {
    after: u64,
    /// Compte du replay, au lieu de celui qui suit le direct.
    #[serde(default)]
    replayed: bool,
}
/// Compte simulé, avec les lignes ajoutées depuis la dernière demande.
async fn account(State(app): Shared, Json(a): Json<Owned>) -> Json<Account> {
    Json(app.engine.account(a.after, a.replayed))
}
#[derive(Deserialize)]
struct Asked {
    action: Action,
    #[serde(default)]
    replayed: bool,
}
#[derive(Deserialize)]
struct Compared {
    symbols: Vec<String>,
    amounts: Vec<f64>,
}
/// Coût d'un ordre immédiat sur chaque marché.
async fn costs(State(app): Shared, Json(c): Json<Compared>) -> Reply {
    reply(app.engine.costs(&c.symbols, &c.amounts))
}
/// Demande au compte simulé. Aucun ordre ne part vers une bourse.
async fn trade(State(app): Shared, Json(a): Json<Asked>) -> Reply {
    reply(app.engine.trade(a.action, a.replayed)?)
}

#[derive(Deserialize)]
struct Steered {
    control: Option<Control>,
}
/// Où en est le replay, après une demande s'il y en a une.
async fn replay(State(app): Shared, Json(s): Json<Steered>) -> Json<Playing> {
    Json(app.engine.replay(s.control))
}
/// Périodes enregistrées. Les dossiers sont lus à chaque demande.
async fn sessions(State(app): Shared) -> Reply {
    reply(tokio::task::spawn_blocking(move || app.engine.sessions()).await?)
}
#[derive(Deserialize)]
struct Watched {
    symbol: String,
    #[serde(default)]
    all: bool,
}
async fn replayed_minutes(State(app): Shared, Json(w): Json<Watched>) -> Reply {
    reply(app.engine.replayed_minutes(&w.symbol, w.all))
}

pub fn router(app: Arc<App>) -> Router {
    Router::new()
        .route("/", get(page))
        .route("/{*path}", get(file))
        .route("/api/market_frame", post(frame))
        .route("/api/options", post(options))
        .route("/api/statistics", post(statistics))
        .route(
            "/api/give_file",
            post(give_file).layer(DefaultBodyLimit::max(LARGEST_FILE)),
        )
        .route("/api/quotes", post(quotes))
        .route("/api/liquidations", post(liquidations))
        .route("/api/alerts", post(alerts))
        .route("/api/save_alert", post(save_alert))
        .route("/api/delete_alert", post(delete_alert))
        .route("/api/test_alert", post(test_alert))
        .route("/api/account", post(account))
        .route("/api/trade", post(trade))
        .route("/api/costs", post(costs))
        .route("/api/replay", post(replay))
        .route("/api/replay_sessions", post(sessions))
        .route("/api/replay_minutes", post(replayed_minutes))
        .route("/api/{name}", post(command))
        .layer(from_fn_with_state(app.clone(), guard))
        .layer(map_response(protect))
        .with_state(app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_right_key_opens() {
        assert!(same("abc", "abc"));
        assert!(!same("abc", "abd") && !same("abc", "ab") && !same("", "a"));
        let mut h = HeaderMap::new();
        assert_eq!(cookie(&h), None);
        h.insert(COOKIE, HeaderValue::from_static("a=1; orvane-cle=xyz; b=2"));
        assert_eq!(cookie(&h), Some("xyz"));
    }
}
