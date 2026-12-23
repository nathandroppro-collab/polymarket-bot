//! Orvane dans un navigateur : le même moteur et la même interface, servis à
//! cette machine seulement.
//!
//! `orvane-web [--port 4180] [--donnees <dossier>] [--sans-navigateur]`
//!
//! Le serveur n'écoute que sur 127.0.0.1. À distance, il faut un tunnel SSH ou
//! un serveur HTTPS devant lui : rien ici ne chiffre la liaison.

mod api;

use std::fs::{File, OpenOptions, TryLockError};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};

use orvane_engine::Engine;
use orvane_storage::Store;

type AnyError = Box<dyn std::error::Error>;

struct Options {
    port: u16,
    data: PathBuf,
    browser: bool,
}

fn options(mut args: impl Iterator<Item = String>) -> Result<Options, AnyError> {
    let mut o = Options {
        port: 4180,
        data: dirs::data_dir().unwrap_or_default().join("orvane-web"),
        browser: true,
    };
    while let Some(a) = args.next() {
        let mut value = || args.next().ok_or(format!("valeur attendue après {a}"));
        match a.as_str() {
            "--port" => o.port = value()?.parse()?,
            "--donnees" => o.data = value()?.into(),
            "--sans-navigateur" => o.browser = false,
            _ => return Err(format!("option inconnue : {a}").into()),
        }
    }
    Ok(o)
}

/// Deux serveurs écriraient dans la même base : le second refuse de démarrer.
/// Le verrou tombe avec le processus, même tué.
fn lock(dir: &Path) -> Result<File, AnyError> {
    let file = File::create(dir.join("verrou"))?;
    match file.try_lock() {
        Ok(()) => Ok(file),
        Err(TryLockError::WouldBlock) => {
            Err("Orvane tourne déjà avec ce dossier de données".into())
        }
        Err(TryLockError::Error(e)) => Err(e.into()),
    }
}

/// Clé du lien, créée au premier démarrage et lisible par l'utilisateur seul.
fn key(dir: &Path) -> Result<String, AnyError> {
    let path = dir.join("cle");
    if let Ok(mut f) = File::open(&path) {
        let mut key = String::new();
        f.read_to_string(&mut key)?;
        if key.len() == 64 {
            return Ok(key);
        }
        std::fs::remove_file(&path)?;
    }
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    let key: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    let mut open = OpenOptions::new();
    open.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut open, 0o600);
    open.open(&path)?.write_all(key.as_bytes())?;
    Ok(key)
}

fn open_browser(link: &str) {
    let (program, args): (&str, &[&str]) = if cfg!(windows) {
        ("rundll32", &["url.dll,FileProtocolHandler"])
    } else if cfg!(target_os = "macos") {
        ("open", &[])
    } else {
        ("xdg-open", &[])
    };
    // Sans navigateur, le lien affiché suffit.
    let _ = Command::new(program).args(args).arg(link).spawn();
}

#[tokio::main]
async fn main() -> Result<(), AnyError> {
    let o = options(std::env::args().skip(1))?;
    std::fs::create_dir_all(&o.data)?;
    let _lock = lock(&o.data)?;
    let key = key(&o.data)?;
    let opened = Store::open_or_recover(&o.data.join("orvane.db"))?;
    let settings = opened.store.state()?.settings;
    let engine = Engine::start(o.data.join("marche"), api::recording(&settings))?;
    engine.sign(api::contact(&settings));
    let app = Arc::new(api::App {
        engine,
        store: Mutex::new(opened.store),
        quarantined: opened.quarantined.map(|p| p.display().to_string()),
        key,
    });
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", o.port)).await?;
    let link = format!(
        "http://127.0.0.1:{}/?cle={}",
        listener.local_addr()?.port(),
        app.key
    );
    println!("Orvane est ouvert. Lien à garder pour toi :\n\n  {link}\n\nCtrl C pour arrêter.");
    if o.browser {
        open_browser(&link);
    }
    axum::serve(listener, api::router(app.clone()))
        .with_graceful_shutdown(stopped())
        .await?;
    // Les derniers événements reçus sont écrits avant de quitter.
    app.engine.stop();
    Ok(())
}

/// Ctrl C, ou l'arrêt demandé par le système.
async fn stopped() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        if let Ok(mut term) = signal(SignalKind::terminate()) {
            tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_key_and_one_server_per_folder() {
        let dir = tempfile::tempdir().unwrap();
        let first = key(dir.path()).unwrap();
        assert_eq!(first.len(), 64);
        assert_eq!(key(dir.path()).unwrap(), first, "le lien reste le même");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.path().join("cle")).unwrap();
            assert_eq!(mode.permissions().mode() & 0o777, 0o600);
        }
        let held = lock(dir.path()).unwrap();
        assert!(lock(dir.path()).is_err());
        drop(held);
        assert!(lock(dir.path()).is_ok());
    }

    #[test]
    fn command_line() {
        let read = |a: &[&str]| options(a.iter().map(|s| (*s).to_owned()));
        let o = read(&["--port", "9", "--donnees", "x", "--sans-navigateur"]).unwrap();
        assert_eq!((o.port, o.data, o.browser), (9, PathBuf::from("x"), false));
        assert!(read(&["--port"]).is_err() && read(&["--quoi"]).is_err());
    }
}
