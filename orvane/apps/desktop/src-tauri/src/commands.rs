use std::sync::MutexGuard;

use orvane_engine::{
    Account, Action, Alert, Answer, Board, Control, Costs, Liquidated, Page as StatisticsPage,
    Playing, Query, Recording, Session, StatisticsQuery, Status, Tested, Venue, View, Watched,
};
use orvane_storage::{State as StoredState, Store, Workspace};
use serde::Serialize;
use serde_json::Value;
use tauri::State;
use tauri::ipc::{Channel, InvokeResponseBody, Response};

use crate::App;

type Reply<T> = Result<T, String>;

fn store(app: &App) -> MutexGuard<'_, Store> {
    // Un verrou empoisonné ne compromet pas SQLite : chaque écriture est atomique.
    app.store.lock().unwrap_or_else(|e| e.into_inner())
}

fn text(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Loaded {
    #[serde(flatten)]
    state: StoredState,
    quarantined: Option<String>,
}

#[tauri::command]
pub fn load_state(app: State<'_, App>) -> Reply<Loaded> {
    Ok(Loaded {
        state: store(&app).state().map_err(text)?,
        quarantined: app.quarantined.clone(),
    })
}

#[tauri::command]
pub fn save_settings(app: State<'_, App>, settings: Value) -> Reply<()> {
    store(&app).save_settings(&settings).map_err(text)?;
    app.engine.configure(recording(&settings));
    app.engine.sign(contact(&settings));
    Ok(())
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

/// Image d'état binaire des vues demandées. L'interface en demande une à la fois.
#[tauri::command]
pub async fn market_frame(app: State<'_, App>, views: Vec<View>) -> Reply<Response> {
    Ok(Response::new(app.engine.frame(&views)))
}

#[tauri::command]
pub async fn market_status(app: State<'_, App>) -> Reply<Status> {
    Ok(app.engine.status())
}

/// Options, demandées à leur source seulement quand un écran est ouvert.
#[tauri::command]
pub async fn options(app: State<'_, App>, query: Query, replayed: bool) -> Reply<Answer> {
    Ok(app.engine.options(query, replayed).await)
}

/// Statistiques officielles ; `known` : heure de la réponse déjà affichée.
#[tauri::command]
pub async fn statistics(
    app: State<'_, App>,
    query: StatisticsQuery,
    known: f64,
) -> Reply<StatisticsPage> {
    Ok(app.engine.statistics(query, known).await)
}

/// Fichier que l'utilisateur a téléchargé lui-même ; renvoie le jour qu'il décrit.
#[tauri::command]
pub async fn give_file(app: State<'_, App>, text: String) -> Reply<i32> {
    app.engine.give(text).await
}

/// Cours d'une plateforme, changés depuis `after`.
#[tauri::command]
pub async fn quotes(app: State<'_, App>, venue: Venue, after: u64) -> Reply<Board> {
    Ok(app.engine.quotes(venue, after).await)
}

/// Liquidations notées après `after` ; 0 : toutes celles des derniers jours.
#[tauri::command]
pub async fn liquidations(app: State<'_, App>, after: u64) -> Reply<Liquidated> {
    Ok(app.engine.liquidations(after).await)
}

/// Alertes et déclenchements depuis `after`, tout de suite ou au prochain.
#[tauri::command]
pub async fn alerts(app: State<'_, App>, after: u64, wait: bool) -> Reply<Watched> {
    Ok(if wait {
        app.engine.next_alerts(after).await
    } else {
        app.engine.alerts(after)
    })
}
#[tauri::command]
pub fn save_alert(app: State<'_, App>, alert: Alert) -> Reply<u32> {
    app.engine.save_alert(alert).map_err(text)
}
#[tauri::command]
pub fn delete_alert(app: State<'_, App>, id: u32) -> Reply<()> {
    app.engine.delete_alert(id).map_err(text)
}
/// Ce que l'alerte aurait fait sur les barres passées.
#[tauri::command]
pub async fn test_alert(app: State<'_, App>, alert: Alert) -> Reply<Tested> {
    app.engine.test_alert(alert).await.map_err(text)
}

/// Compte simulé, en direct ou celui du replay, avec les lignes ajoutées depuis `after`.
#[tauri::command]
pub async fn account(app: State<'_, App>, after: u64, replayed: bool) -> Reply<Account> {
    Ok(app.engine.account(after, replayed))
}
/// Coût d'un ordre immédiat sur chaque marché, pour chaque montant.
#[tauri::command]
pub async fn costs(
    app: State<'_, App>,
    symbols: Vec<String>,
    amounts: Vec<f64>,
) -> Reply<Vec<Costs>> {
    Ok(app.engine.costs(&symbols, &amounts))
}
/// Demande au compte simulé. Aucun ordre ne part vers une bourse.
#[tauri::command]
pub async fn trade(app: State<'_, App>, action: Action, replayed: bool) -> Reply<Vec<u64>> {
    app.engine.trade(action, replayed).map_err(text)
}

/// Où en est le replay, après une demande s'il y en a une.
#[tauri::command]
pub async fn replay(app: State<'_, App>, control: Option<Control>) -> Reply<Playing> {
    Ok(app.engine.replay(control))
}
/// Périodes enregistrées.
#[tauri::command]
pub async fn replay_sessions(app: State<'_, App>) -> Reply<Vec<Session>> {
    Ok(app.engine.sessions())
}
/// Barres d'une minute de la période rejouée.
#[tauri::command]
pub async fn replay_minutes(app: State<'_, App>, symbol: &str, all: bool) -> Reply<Vec<[f64; 6]>> {
    Ok(app.engine.replayed_minutes(symbol, all))
}

#[tauri::command]
pub fn load_document(app: State<'_, App>, key: &str) -> Reply<Option<Value>> {
    store(&app).document(key).map_err(text)
}

#[tauri::command]
pub fn save_document(app: State<'_, App>, key: &str, value: Value) -> Reply<()> {
    store(&app).save_document(key, &value).map_err(text)
}

#[tauri::command]
pub fn save_layout(app: State<'_, App>, id: i64, layout: Value) -> Reply<i64> {
    store(&app).save_layout(id, &layout).map_err(text)
}

#[tauri::command]
pub fn keep_rejected_layout(
    app: State<'_, App>,
    id: i64,
    layout: Value,
    reason: String,
) -> Reply<()> {
    store(&app)
        .keep_rejected_layout(id, &layout, &reason)
        .map_err(text)
}

#[tauri::command]
pub fn create_workspace(
    app: State<'_, App>,
    name: String,
    layout: Option<Value>,
) -> Reply<Workspace> {
    store(&app)
        .create_workspace(&name, layout.as_ref())
        .map_err(text)
}

#[tauri::command]
pub fn rename_workspace(app: State<'_, App>, id: i64, name: String) -> Reply<()> {
    store(&app).rename_workspace(id, &name).map_err(text)
}

#[tauri::command]
pub fn delete_workspace(app: State<'_, App>, id: i64) -> Reply<()> {
    store(&app).delete_workspace(id).map_err(text)
}

#[tauri::command]
pub fn set_active_workspace(app: State<'_, App>, id: i64) -> Reply<()> {
    store(&app).set_active(id).map_err(text)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostics {
    version: String,
    process_id: u32,
    system: String,
    webview: String,
    database_path: String,
    database_bytes: u64,
}

#[tauri::command]
pub fn diagnostics(app: State<'_, App>, handle: tauri::AppHandle) -> Diagnostics {
    let store = store(&app);
    Diagnostics {
        version: handle.package_info().version.to_string(),
        process_id: std::process::id(),
        system: format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        webview: tauri::webview_version().unwrap_or_else(text),
        database_path: store.path().display().to_string(),
        database_bytes: store.size_bytes(),
    }
}

/// Temps écoulé depuis l'entrée dans `main`.
#[tauri::command]
pub fn uptime_ms(app: State<'_, App>) -> f64 {
    app.started.elapsed().as_secs_f64() * 1000.0
}

/// Envoie des blocs d'octets sans signification, pour mesurer le débit réel du
/// canal binaire entre le moteur et l'interface. Ce ne sont pas des données de marché.
#[tauri::command]
pub async fn channel_benchmark(
    channel: Channel<InvokeResponseBody>,
    blocks: u32,
    block_bytes: usize,
) -> Reply<()> {
    const MAX_TOTAL: usize = 256 * 1024 * 1024;
    if block_bytes.saturating_mul(blocks as usize) > MAX_TOTAL {
        return Err("BENCHMARK_TOO_LARGE".into());
    }
    for i in 0..blocks {
        let mut block = vec![0u8; block_bytes.max(4)];
        block[..4].copy_from_slice(&i.to_le_bytes());
        channel.send(InvokeResponseBody::Raw(block)).map_err(text)?;
    }
    Ok(())
}
