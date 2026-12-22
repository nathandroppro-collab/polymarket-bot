//! Réglages et espaces de travail, stockés dans SQLite.
//!
//! Chaque écriture est une transaction synchronisée sur le disque : un arrêt
//! brutal du processus laisse toujours le dernier état validé.

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const SCHEMA_VERSION: i64 = 1;
const MAX_NAME_CHARS: usize = 40;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("base SQLite : {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("JSON : {0}")]
    Json(#[from] serde_json::Error),
    #[error("fichier : {0}")]
    Io(#[from] std::io::Error),
    #[error("NAME_EMPTY")]
    NameEmpty,
    #[error("NAME_TOO_LONG")]
    NameTooLong,
    #[error("NAME_TAKEN")]
    NameTaken,
    #[error("WORKSPACE_NOT_FOUND")]
    NotFound,
    #[error("LAST_WORKSPACE")]
    LastWorkspace,
    #[error("base créée par une version plus récente d'Orvane (schéma {0})")]
    NewerSchema(i64),
}

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: i64,
    pub name: String,
    /// Disposition des panneaux ; `None` tant que rien n'a été enregistré.
    pub layout: Option<Value>,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub settings: Value,
    pub workspaces: Vec<Workspace>,
    pub active_id: i64,
}

pub struct Store {
    conn: Connection,
    path: PathBuf,
}

impl std::fmt::Debug for Store {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Store").field("path", &self.path).finish()
    }
}

/// Résultat de l'ouverture : la base, et le fichier mis de côté si l'ancienne
/// base était illisible.
#[derive(Debug)]
pub struct Opened {
    pub store: Store,
    pub quarantined: Option<PathBuf>,
}

impl Store {
    /// Ouvre la base. Une base corrompue est renommée, jamais supprimée, et
    /// une base neuve prend sa place.
    pub fn open_or_recover(path: &Path) -> Result<Opened> {
        match Self::open(path) {
            Ok(store) => Ok(Opened {
                store,
                quarantined: None,
            }),
            Err(Error::Sqlite(e)) if is_corruption(&e) => {
                let quarantined = quarantine(path)?;
                Ok(Opened {
                    store: Self::open(path)?,
                    quarantined: Some(quarantined),
                })
            }
            Err(e) => Err(e),
        }
    }

    pub fn open(path: &Path) -> Result<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut conn = Connection::open(path)?;
        conn.busy_timeout(std::time::Duration::from_secs(2))?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "FULL")?;

        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version > SCHEMA_VERSION {
            return Err(Error::NewerSchema(version));
        }
        let check: String = conn.query_row("PRAGMA quick_check(1)", [], |r| r.get(0))?;
        if check != "ok" {
            return Err(rusqlite::Error::SqliteFailure(
                rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_CORRUPT),
                Some(check),
            )
            .into());
        }
        if version == 0 {
            let tx = conn.transaction()?;
            tx.execute_batch(
                "CREATE TABLE workspace (
                     id INTEGER PRIMARY KEY AUTOINCREMENT,
                     name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                     layout TEXT,
                     updated_at_ms INTEGER NOT NULL
                 );
                 CREATE TABLE rejected_layout (
                     id INTEGER PRIMARY KEY AUTOINCREMENT,
                     workspace_id INTEGER NOT NULL,
                     layout TEXT NOT NULL,
                     reason TEXT NOT NULL,
                     created_at_ms INTEGER NOT NULL
                 );
                 CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
            )?;
            tx.execute(
                "INSERT INTO workspace (name, updated_at_ms) VALUES ('Principal', ?1)",
                [now_ms()],
            )?;
            let id = tx.last_insert_rowid();
            put(&tx, "active_workspace", &Value::from(id))?;
            put(&tx, "settings", &Value::Object(Default::default()))?;
            tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
            tx.commit()?;
        }
        Ok(Self {
            conn,
            path: path.to_path_buf(),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Taille de la base et de son journal d'écriture, en octets.
    pub fn size_bytes(&self) -> u64 {
        [self.path.clone(), suffixed(&self.path, "-wal")]
            .iter()
            .filter_map(|p| std::fs::metadata(p).ok())
            .map(|m| m.len())
            .sum()
    }

    pub fn state(&self) -> Result<State> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, name, layout, updated_at_ms FROM workspace ORDER BY id")?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?,
                r.get::<_, i64>(3)?,
            ))
        })?;
        let mut workspaces = Vec::new();
        for row in rows {
            let (id, name, layout, updated_at_ms) = row?;
            let layout = layout.map(|l| serde_json::from_str(&l)).transpose()?;
            workspaces.push(Workspace {
                id,
                name,
                layout,
                updated_at_ms,
            });
        }
        let stored = get(&self.conn, "active_workspace")?.and_then(|v| v.as_i64());
        let active_id = stored
            .filter(|id| workspaces.iter().any(|w| w.id == *id))
            .or_else(|| workspaces.first().map(|w| w.id))
            .ok_or(Error::NotFound)?;
        Ok(State {
            settings: get(&self.conn, "settings")?
                .unwrap_or_else(|| Value::Object(Default::default())),
            workspaces,
            active_id,
        })
    }

    pub fn save_settings(&self, settings: &Value) -> Result<()> {
        put(&self.conn, "settings", settings)
    }

    /// Document de l'utilisateur : journal, portefeuille, calculs.
    pub fn document(&self, key: &str) -> Result<Option<Value>> {
        get(&self.conn, &document_key(key))
    }

    pub fn save_document(&self, key: &str, value: &Value) -> Result<()> {
        put(&self.conn, &document_key(key), value)
    }

    pub fn save_layout(&self, id: i64, layout: &Value) -> Result<i64> {
        let now = now_ms();
        let n = self.conn.execute(
            "UPDATE workspace SET layout = ?2, updated_at_ms = ?3 WHERE id = ?1",
            params![id, serde_json::to_string(layout)?, now],
        )?;
        found(n)?;
        Ok(now)
    }

    /// Conserve une disposition que l'interface n'a pas su relire.
    pub fn keep_rejected_layout(&self, id: i64, layout: &Value, reason: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO rejected_layout (workspace_id, layout, reason, created_at_ms)
             VALUES (?1, ?2, ?3, ?4)",
            params![id, serde_json::to_string(layout)?, reason, now_ms()],
        )?;
        Ok(())
    }

    pub fn create_workspace(&self, name: &str, layout: Option<&Value>) -> Result<Workspace> {
        let name = valid_name(name)?;
        let now = now_ms();
        let text = layout.map(serde_json::to_string).transpose()?;
        self.conn
            .execute(
                "INSERT INTO workspace (name, layout, updated_at_ms) VALUES (?1, ?2, ?3)",
                params![name, text, now],
            )
            .map_err(name_conflict)?;
        Ok(Workspace {
            id: self.conn.last_insert_rowid(),
            name,
            layout: layout.cloned(),
            updated_at_ms: now,
        })
    }

    pub fn rename_workspace(&self, id: i64, name: &str) -> Result<()> {
        let name = valid_name(name)?;
        let n = self
            .conn
            .execute(
                "UPDATE workspace SET name = ?2 WHERE id = ?1",
                params![id, name],
            )
            .map_err(name_conflict)?;
        found(n)
    }

    pub fn delete_workspace(&mut self, id: i64) -> Result<()> {
        let tx = self.conn.transaction()?;
        let count: i64 = tx.query_row("SELECT count(*) FROM workspace", [], |r| r.get(0))?;
        if count <= 1 {
            return Err(Error::LastWorkspace);
        }
        found(tx.execute("DELETE FROM workspace WHERE id = ?1", [id])?)?;
        tx.commit()?;
        Ok(())
    }

    pub fn set_active(&self, id: i64) -> Result<()> {
        let exists: Option<i64> = self
            .conn
            .query_row("SELECT id FROM workspace WHERE id = ?1", [id], |r| r.get(0))
            .optional()?;
        exists.ok_or(Error::NotFound)?;
        put(&self.conn, "active_workspace", &Value::from(id))
    }
}

fn found(rows: usize) -> Result<()> {
    if rows == 0 {
        Err(Error::NotFound)
    } else {
        Ok(())
    }
}

fn valid_name(name: &str) -> Result<String> {
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    match name.chars().count() {
        0 => Err(Error::NameEmpty),
        n if n > MAX_NAME_CHARS => Err(Error::NameTooLong),
        _ => Ok(name),
    }
}

fn name_conflict(e: rusqlite::Error) -> Error {
    match e.sqlite_error_code() {
        Some(rusqlite::ErrorCode::ConstraintViolation) => Error::NameTaken,
        _ => Error::Sqlite(e),
    }
}

fn is_corruption(e: &rusqlite::Error) -> bool {
    matches!(
        e.sqlite_error_code(),
        Some(rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase)
    )
}

fn suffixed(path: &Path, suffix: &str) -> PathBuf {
    let mut s = path.as_os_str().to_owned();
    s.push(suffix);
    PathBuf::from(s)
}

fn quarantine(path: &Path) -> Result<PathBuf> {
    let tag = format!(".illisible-{}", now_ms());
    let target = suffixed(path, &tag);
    std::fs::rename(path, &target)?;
    for side in ["-wal", "-shm"] {
        let from = suffixed(path, side);
        if from.exists() {
            std::fs::rename(&from, suffixed(&target, side))?;
        }
    }
    Ok(target)
}

/// Le préfixe empêche un document d'écraser les réglages.
fn document_key(key: &str) -> String {
    format!("document.{key}")
}

fn put(conn: &Connection, key: &str, value: &Value) -> Result<()> {
    conn.execute(
        "INSERT INTO kv (key, value) VALUES (?1, ?2)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![key, serde_json::to_string(value)?],
    )?;
    Ok(())
}

fn get(conn: &Connection, key: &str) -> Result<Option<Value>> {
    let text: Option<String> = conn
        .query_row("SELECT value FROM kv WHERE key = ?1", [key], |r| r.get(0))
        .optional()?;
    Ok(text.map(|t| serde_json::from_str(&t)).transpose()?)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sous/dossier/orvane.db");
        (dir, path)
    }

    #[test]
    fn a_new_database_has_one_active_workspace() {
        let (_d, path) = temp();
        let s = Store::open(&path).unwrap().state().unwrap();
        assert_eq!(s.workspaces.len(), 1);
        assert_eq!(s.workspaces[0].name, "Principal");
        assert_eq!(s.active_id, s.workspaces[0].id);
        assert_eq!(s.settings, json!({}));
    }

    #[test]
    fn everything_survives_a_reopen() {
        let (_d, path) = temp();
        let layout = json!({"grid": {"w": [1, 2.5, "é"]}});
        let store = Store::open(&path).unwrap();
        let w = store
            .create_workspace("  Or   matin ", Some(&layout))
            .unwrap();
        store.set_active(w.id).unwrap();
        store.save_settings(&json!({"theme": "light"})).unwrap();
        drop(store);

        let s = Store::open(&path).unwrap().state().unwrap();
        assert_eq!(s.active_id, w.id);
        assert_eq!(s.workspaces[1].name, "Or matin");
        assert_eq!(s.workspaces[1].layout, Some(layout));
        assert_eq!(s.settings, json!({"theme": "light"}));
    }

    #[test]
    fn documents_survive_and_never_touch_the_settings() {
        let (_dir, path) = temp();
        let s = Store::open(&path).unwrap();
        s.save_settings(&json!({"theme": "dark"})).unwrap();
        assert_eq!(s.document("settings").unwrap(), None);
        s.save_document("settings", &json!([1])).unwrap();
        s.save_document("settings", &json!([1, 2])).unwrap();
        drop(s);
        let s = Store::open(&path).unwrap();
        assert_eq!(s.document("settings").unwrap(), Some(json!([1, 2])));
        assert_eq!(s.state().unwrap().settings, json!({"theme": "dark"}));
    }

    #[test]
    fn committed_data_is_readable_without_a_clean_close() {
        let (_d, path) = temp();
        let store = Store::open(&path).unwrap();
        let id = store.state().unwrap().active_id;
        store.save_layout(id, &json!({"v": 7})).unwrap();
        std::mem::forget(store); // le processus meurt sans fermer la base

        let s = Store::open(&path).unwrap().state().unwrap();
        assert_eq!(s.workspaces[0].layout, Some(json!({"v": 7})));
    }

    #[test]
    fn names_are_validated() {
        let (_d, path) = temp();
        let s = Store::open(&path).unwrap();
        let err = |n: &str| s.create_workspace(n, None).unwrap_err();
        assert!(matches!(err("   "), Error::NameEmpty));
        assert!(matches!(err(&"x".repeat(41)), Error::NameTooLong));
        assert!(matches!(err("PRINCIPAL"), Error::NameTaken));
        let w = s.create_workspace(&"é".repeat(40), None).unwrap();
        assert!(matches!(
            s.rename_workspace(w.id, "principal").unwrap_err(),
            Error::NameTaken
        ));
    }

    #[test]
    fn the_last_workspace_cannot_be_deleted() {
        let (_d, path) = temp();
        let mut s = Store::open(&path).unwrap();
        let first = s.state().unwrap().active_id;
        assert!(matches!(
            s.delete_workspace(first).unwrap_err(),
            Error::LastWorkspace
        ));
        let second = s.create_workspace("Deux", None).unwrap().id;
        s.delete_workspace(first).unwrap();
        assert_eq!(s.state().unwrap().active_id, second);
    }

    #[test]
    fn unknown_ids_are_errors() {
        let (_d, path) = temp();
        let s = Store::open(&path).unwrap();
        assert!(matches!(
            s.save_layout(99, &json!({})).unwrap_err(),
            Error::NotFound
        ));
        assert!(matches!(s.set_active(99).unwrap_err(), Error::NotFound));
    }

    #[test]
    fn an_unreadable_database_is_set_aside_not_deleted() {
        let (_d, path) = temp();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let junk = "pas une base SQLite ".repeat(100);
        std::fs::write(&path, &junk).unwrap();

        let opened = Store::open_or_recover(&path).unwrap();
        let kept = opened.quarantined.unwrap();
        assert_eq!(std::fs::read_to_string(kept).unwrap(), junk);
        assert_eq!(opened.store.state().unwrap().workspaces.len(), 1);
    }

    #[test]
    fn a_newer_schema_is_refused_and_left_intact() {
        let (_d, path) = temp();
        drop(Store::open(&path).unwrap());
        let c = Connection::open(&path).unwrap();
        c.pragma_update(None, "user_version", 99).unwrap();
        drop(c);
        assert!(matches!(
            Store::open_or_recover(&path).unwrap_err(),
            Error::NewerSchema(99)
        ));
        assert!(path.exists());
    }
}
