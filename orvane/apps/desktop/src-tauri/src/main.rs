#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

use std::sync::Mutex;
use std::time::Instant;

use orvane_storage::Store;
use tauri::Manager;

pub struct App {
    pub store: Mutex<Store>,
    pub quarantined: Option<String>,
    pub started: Instant,
}

fn main() {
    let started = Instant::now();
    let result = tauri::Builder::default()
        // Deux instances écriraient dans la même base : la seconde rend la main
        // à la première. Ce module doit être enregistré avant les autres.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(move |app| {
            let dir = match std::env::var_os("ORVANE_DATA_DIR") {
                Some(dir) => dir.into(),
                None => app.path().app_data_dir()?,
            };
            let opened = Store::open_or_recover(&dir.join("orvane.db"))?;
            app.manage(App {
                store: Mutex::new(opened.store),
                quarantined: opened.quarantined.map(|p| p.display().to_string()),
                started,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::load_state,
            commands::save_settings,
            commands::save_layout,
            commands::keep_rejected_layout,
            commands::create_workspace,
            commands::rename_workspace,
            commands::delete_workspace,
            commands::set_active_workspace,
            commands::diagnostics,
            commands::uptime_ms,
            commands::channel_benchmark,
        ])
        .run(tauri::generate_context!());

    if let Err(e) = result {
        eprintln!("Orvane n'a pas pu démarrer : {e}");
        std::process::exit(1);
    }
}
