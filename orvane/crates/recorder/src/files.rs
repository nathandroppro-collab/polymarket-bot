use std::path::{Path, PathBuf};

use orvane_core::Instrument;
use time::{Date, Month, OffsetDateTime};

use crate::Error;

const DAY_NS: i64 = 24 * 3_600_000_000_000;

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

/// Fichiers `.parquet` sous `dir`, avec leur début et leur taille, du plus ancien au plus récent.
pub fn all(dir: &Path) -> Result<Vec<(String, PathBuf, u64)>, Error> {
    let mut found = Vec::new();
    walk(dir, &mut found)?;
    found.sort();
    Ok(found)
}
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
    let prefix = format!("{kind}-");
    Ok(all(dir)?
        .into_iter()
        .map(|(_, path, _)| path)
        .filter(|p| {
            p.file_name()
                .is_some_and(|n| n.to_string_lossy().starts_with(&prefix))
        })
        .collect())
}

/// Entrées d'un dossier ; un dossier absent est vide.
pub fn names(dir: &Path) -> Result<Vec<String>, Error> {
    let entries = match std::fs::read_dir(dir) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        other => other?,
    };
    let name = |e: std::io::Result<std::fs::DirEntry>| Ok(e?.file_name().to_string_lossy().into());
    entries.map(name).collect()
}
/// Type et heure de début inscrits dans un nom de fichier.
fn parts(name: &str) -> Option<(&str, i64)> {
    let (kind, started) = name.strip_suffix(".parquet")?.rsplit_once('-')?;
    Some((kind, started.parse().ok()?))
}

pub fn between(
    dir: &Path,
    kind: &str,
    from_ns: i64,
    to_ns: i64,
) -> Result<Vec<(i64, PathBuf)>, Error> {
    let mut found = Vec::new();
    for date in names(dir)? {
        let Some(day_ns) = midnight(&date) else {
            continue;
        };
        if day_ns + DAY_NS <= from_ns || day_ns >= to_ns {
            continue;
        }
        let dir = dir.join(&date);
        for name in names(&dir)? {
            if let Some((k, started)) = parts(&name)
                && k == kind
                && (from_ns..to_ns).contains(&started)
            {
                found.push((started, dir.join(&name)));
            }
        }
    }
    found.sort();
    Ok(found)
}

/// Débuts de tous les fichiers, sans doublon, du plus ancien au plus récent.
pub fn starts(dir: &Path) -> Result<Vec<i64>, Error> {
    let mut found = Vec::new();
    for date in names(dir)? {
        let files = names(&dir.join(date))?;
        found.extend(files.iter().filter_map(|n| Some(parts(n)?.1)));
    }
    found.sort_unstable();
    found.dedup();
    Ok(found)
}

/// Début du jour UTC d'un dossier « date=2026-12-23 ».
fn midnight(name: &str) -> Option<i64> {
    let mut parts = name.strip_prefix("date=")?.splitn(3, '-');
    let mut next = || parts.next()?.parse::<u16>().ok();
    let (year, month, day) = (next()?, next()?, next()?);
    let month = Month::try_from(u8::try_from(month).ok()?).ok()?;
    let date = Date::from_calendar_date(i32::from(year), month, u8::try_from(day).ok()?).ok()?;
    i64::try_from(date.midnight().assume_utc().unix_timestamp_nanos()).ok()
}

/// Place occupée par les enregistrements, en octets.
pub fn usage(root: &Path) -> Result<u64, Error> {
    Ok(all(root)?.iter().map(|f| f.2).sum())
}

/// Début du plus ancien enregistrement gardé.
pub fn oldest(root: &Path) -> Result<Option<i64>, Error> {
    Ok(all(root)?.first().and_then(|f| f.0.parse().ok()))
}

/// Efface les enregistrements les plus anciens jusqu'à respecter la limite.
pub fn enforce_limit(root: &Path, max_bytes: u64) -> Result<(), Error> {
    let found = all(root)?;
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
