//! Keys for the owner's own scripts and drives. A key works with files only, never with the account or the settings.

use std::{
    fs,
    io::{self, ErrorKind},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
};

use axum::http::Method;
use serde::{Deserialize, Serialize};

use crate::{
    auth::{random_hex, sha256},
    problem::refuse,
    setup::label,
    visitor::{now, write_whole},
};

pub const FILE: &str = "keys.json";
const MOST: usize = 50;
const LONGEST_DAYS: u64 = 366;
const DAY: u64 = 24 * 60 * 60;

#[derive(Clone, Serialize, Deserialize)]
pub struct Key {
    pub id: String,
    pub name: String,
    /// The key itself is shown once and kept nowhere. It is 32 random bytes, so a plain hash is enough.
    hash: String,
    /// Without it, the key only reads.
    pub write: bool,
    /// Seconds since 1970. A key without an end works until it is ended.
    pub made: u64,
    pub until: Option<u64>,
    pub used: Option<u64>,
}

pub struct Keys {
    place: PathBuf,
    all: Mutex<Vec<Key>>,
}

impl Keys {
    pub fn open(data: &Path) -> io::Result<Self> {
        let place = data.join(FILE);
        let all = match fs::read(&place) {
            Ok(text) => serde_json::from_slice(&text)?,
            Err(e) if e.kind() == ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(e),
        };
        Ok(Self { place, all: Mutex::new(all) })
    }

    fn lock(&self) -> MutexGuard<'_, Vec<Key>> {
        self.all.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn save(&self, all: &[Key]) -> io::Result<()> {
        write_whole(&self.place, &serde_json::to_vec_pretty(all)?)
    }

    /// Returns the key, to be shown once.
    pub fn add(&self, name: &str, write: bool, days: Option<u64>) -> io::Result<String> {
        let name = label(name, "name")?;
        if name.is_empty() {
            return Err(refuse("Give the key a name, so that you know it again."));
        }
        if days.is_some_and(|days| days == 0 || days > LONGEST_DAYS) {
            return Err(refuse("A key works for at least a day and at most a year, or until you end it."));
        }
        let mut all = self.lock();
        if all.len() >= MOST {
            return Err(refuse(format!("There are {MOST} keys already. End one that you don't need.")));
        }
        let key = format!("sf_{}", random_hex(32));
        let made = now();
        let until = days.map(|days| made + days * DAY);
        let new = Key { id: random_hex(8), name, hash: sha256(&key), write, made, until, used: None };
        let mut next = all.clone();
        next.push(new);
        self.save(&next)?;
        *all = next;
        Ok(key)
    }

    pub fn end(&self, id: &str) -> io::Result<()> {
        let mut all = self.lock();
        let mut next = all.clone();
        next.retain(|key| key.id != id);
        self.save(&next)?;
        *all = next;
        Ok(())
    }

    pub fn list(&self) -> Vec<Key> {
        self.lock().clone()
    }

    /// The key that belongs to this text, when it still works.
    pub fn find(&self, text: &str) -> Option<Key> {
        let (hash, time) = (sha256(text), now());
        let mut all = self.lock();
        // Only hashes are compared, so the time it takes tells nothing about a key.
        let key = all.iter_mut().find(|key| key.hash == hash && key.until.is_none_or(|until| until > time))?;
        let known = key.used.is_some_and(|used| time < used + 60);
        key.used = Some(time);
        let key = key.clone();
        if !known && let Err(e) = self.save(&all) {
            tracing::warn!("cannot write {}: {e}", self.place.display());
        }
        Some(key)
    }
}

impl Key {
    /// What a key may ask for. Everything that is not named here stays with the owner.
    pub fn may(&self, method: &Method, path: &str, query: &str) -> bool {
        let Some(what) = path.strip_prefix("/api/") else { return false };
        match (method.as_str(), what) {
            (
                "GET" | "HEAD",
                "list" | "search" | "search/inside" | "weights" | "space" | "file" | "still" | "details" | "trash"
                | "versions" | "versions/text" | "download",
            )
            | ("POST", "download") => true,
            // How one piece of long work goes, not the whole list.
            ("GET", "activity") => query.starts_with("id="),
            ("PUT", "file" | "folder")
            | ("POST", "upload" | "move" | "copy" | "extract" | "compress" | "trash" | "trash/restore")
            | ("PATCH" | "DELETE", "upload") => self.write,
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_works_until_it_ends_and_is_never_kept() {
        let data = tempfile::tempdir().unwrap();
        let keys = Keys::open(data.path()).unwrap();
        assert!(keys.add(" ", false, None).is_err() && keys.add("backup", false, Some(0)).is_err());
        let key = keys.add("backup", true, Some(1)).unwrap();
        let kept = fs::read_to_string(data.path().join(FILE)).unwrap();
        assert!(!kept.contains(&key) && kept.contains("backup"));

        let again = Keys::open(data.path()).unwrap();
        let found = again.find(&key).unwrap();
        assert!(found.write && found.used.is_some());
        assert!(again.find("").is_none() && again.find(&key[..key.len() - 1]).is_none());
        again.lock()[0].until = Some(now());
        assert!(again.find(&key).is_none(), "its time is over");
        again.lock()[0].until = None;
        again.end(&found.id).unwrap();
        assert!(again.find(&key).is_none() && Keys::open(data.path()).unwrap().list().is_empty());
    }

    #[test]
    fn a_key_reaches_files_only() {
        let data = tempfile::tempdir().unwrap();
        let keys = Keys::open(data.path()).unwrap();
        let reads = keys.find(&keys.add("reads", false, None).unwrap()).unwrap();
        let writes = keys.find(&keys.add("writes", true, None).unwrap()).unwrap();
        assert!(reads.may(&Method::GET, "/api/file", "path=a") && !reads.may(&Method::PUT, "/api/file", "path=a"));
        assert!(writes.may(&Method::PUT, "/api/file", "path=a") && writes.may(&Method::POST, "/api/trash", "path=a"));
        assert!(writes.may(&Method::GET, "/api/activity", "id=1") && !writes.may(&Method::GET, "/api/activity", ""));
        for (method, path) in [
            (Method::GET, "/api/account"),
            (Method::GET, "/api/keys"),
            (Method::POST, "/api/keys"),
            (Method::POST, "/api/shares"),
            (Method::GET, "/api/servers"),
            (Method::POST, "/api/rights"),
            (Method::POST, "/api/update"),
            (Method::DELETE, "/api/item"),
            (Method::DELETE, "/api/versions"),
            (Method::POST, "/api/git"),
            (Method::POST, "/api/live"),
        ] {
            assert!(!writes.may(&method, path, ""), "{method} {path}");
        }
    }
}
