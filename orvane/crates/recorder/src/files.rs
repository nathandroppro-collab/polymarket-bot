use std::path::{Path, PathBuf};

use orvane_core::Instrument;
use time::{Date, OffsetDateTime};

use crate::Error;

/// Jour UTC.
pub fn day(ts_ns: i64) -> Result<Date, Error> {
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(ts_ns))
        .map(OffsetDateTime::date)
        .map_err(|_| Error::Date)
}

pub fn instrument_dir(root: &Path, i: &Instrument) -> PathBuf {
    root.join(format!("source={}", i.source.code()))
        .join(format!("symbol={}", i.symbol))
}

pub fn partition(root: &Path, i: &Instrument, ts_ns: i64) -> Result<PathBuf, Error> {
    Ok(instrument_dir(root, i).join(format!("date={}", day(ts_ns)?)))
}

/// Fichiers `.parquet` sous `dir`, avec leur début et leur taille.
fn walk(dir: &Path, out: &mut Vec<(String, PathBuf, u64)>) -> Result<(), Error> {
    let entries = match std::fs::read_dir(dir) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        other => other?,
    };
    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            walk(&path, out)?;
        } else if path.extension().is_some_and(|e| e == "parquet") {
            let stem = path.file_stem().unwrap_or_default().to_string_lossy();
            if let Some((_, started)) = stem.rsplit_once('-') {
                out.push((started.to_owned(), path.clone(), entry.metadata()?.len()));
            }
        }
    }
    Ok(())
}

pub fn list(dir: &Path, kind: &str) -> Result<Vec<PathBuf>, Error> {
    let mut found = Vec::new();
    walk(dir, &mut found)?;
    found.sort();
    let prefix = format!("{kind}-");
    Ok(found
        .into_iter()
        .map(|(_, path, _)| path)
        .filter(|p| {
            p.file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with(&prefix))
        })
        .collect())
}

/// Place occupée par les enregistrements, en octets.
pub fn usage(root: &Path) -> Result<u64, Error> {
    let mut found = Vec::new();
    walk(root, &mut found)?;
    Ok(found.iter().map(|f| f.2).sum())
}

/// Efface les enregistrements les plus anciens jusqu'à respecter la limite.
pub fn enforce_limit(root: &Path, max_bytes: u64) -> Result<(), Error> {
    let mut found = Vec::new();
    walk(root, &mut found)?;
    found.sort();
    let mut total: u64 = found.iter().map(|f| f.2).sum();
    for (_, path, size) in found {
        if total <= max_bytes {
            break;
        }
        std::fs::remove_file(path)?;
        total -= size;
    }
    Ok(())
}
