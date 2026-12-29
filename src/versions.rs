//! What a text was before it was saved here. Kept next to the other data and not between the owner's files.

use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{self, ErrorKind, Read},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
    time::UNIX_EPOCH,
};

use serde::{Deserialize, Serialize};

use crate::{auth::random_hex, visitor::write_whole};

/// Of one file. The oldest goes first.
const MOST: usize = 20;
/// Larger files are saved without keeping what they were.
const LARGEST: u64 = 4_000_000;
/// Of all files together, in bytes.
const ALL_BYTES: u64 = 500_000_000;

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Kept {
    pub id: String,
    /// When the file got this text, in milliseconds since 1970.
    pub made: u64,
    pub size: u64,
}

/// By path, the oldest text of a file first.
type Index = BTreeMap<String, Vec<Kept>>;

pub struct Versions {
    folder: PathBuf,
    all: Mutex<Index>,
}

/// A copy that nobody can see yet. Dropping it removes it again.
pub struct Held {
    place: PathBuf,
    kept: Option<Kept>,
}

impl Drop for Held {
    fn drop(&mut self) {
        if self.kept.is_some() {
            let _ = fs::remove_file(&self.place);
        }
    }
}

impl Versions {
    pub fn open(data: &Path) -> io::Result<Self> {
        let folder = data.join("versions");
        fs::create_dir_all(&folder)?;
        let all: Index = match fs::read(folder.join("index.json")) {
            Ok(text) => serde_json::from_slice(&text)?,
            Err(e) if e.kind() == ErrorKind::NotFound => Index::new(),
            Err(e) => return Err(e),
        };
        // Copies that a crash left behind belong to nothing.
        for entry in fs::read_dir(&folder)?.flatten() {
            let name = entry.file_name();
            let known = name == "index.json" || all.values().flatten().any(|kept| name == kept.id.as_str());
            if !known {
                fs::remove_file(entry.path())?;
            }
        }
        Ok(Self { folder, all: Mutex::new(all) })
    }

    fn lock(&self) -> MutexGuard<'_, Index> {
        self.all.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Writes the change down, then removes the copies that nothing points to any more.
    fn update(&self, change: impl FnOnce(&mut Index)) -> io::Result<()> {
        let mut all = self.lock();
        let mut next = all.clone();
        change(&mut next);
        next.retain(|_, kept| !kept.is_empty());
        if *all == next {
            return Ok(());
        }
        write_whole(&self.folder.join("index.json"), &serde_json::to_vec(&next)?)?;
        let old = std::mem::replace(&mut *all, next);
        for kept in old.values().flatten() {
            if !all.values().flatten().any(|other| other.id == kept.id) {
                let _ = fs::remove_file(self.folder.join(&kept.id));
            }
        }
        Ok(())
    }

    /// Copies a file that is about to be replaced. `None` when it is too large.
    pub fn hold(&self, file: File) -> io::Result<Option<Held>> {
        let meta = file.metadata()?;
        if meta.len() > LARGEST {
            return Ok(None);
        }
        let made = meta.modified()?.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
        let id = random_hex(12);
        let mut held = Held { place: self.folder.join(&id), kept: Some(Kept { id, made, size: 0 }) };
        let mut copy = File::create_new(&held.place)?;
        let size = io::copy(&mut file.take(LARGEST), &mut copy)?;
        copy.sync_all()?;
        if let Some(kept) = &mut held.kept {
            kept.size = size;
        }
        Ok(Some(held))
    }

    /// The file at `path` was replaced, so what was held is an earlier version of it now.
    pub fn keep(&self, path: &str, mut held: Held) -> io::Result<()> {
        let Some(kept) = held.kept.clone() else { return Ok(()) };
        self.update(|all| {
            let own = all.entry(path.into()).or_default();
            own.push(kept);
            let extra = own.len().saturating_sub(MOST);
            own.drain(..extra);
            while all.values().flatten().map(|kept| kept.size).sum::<u64>() > ALL_BYTES {
                let oldest = all.values_mut().filter(|own| !own.is_empty()).min_by_key(|own| own[0].made);
                let Some(own) = oldest else { break };
                own.remove(0);
            }
        })?;
        held.kept = None;
        Ok(())
    }

    /// The newest first.
    pub fn of(&self, path: &str) -> Vec<Kept> {
        self.lock().get(path).map(|own| own.iter().rev().cloned().collect()).unwrap_or_default()
    }

    pub fn read(&self, path: &str, id: &str) -> io::Result<File> {
        // Only a number from the index becomes a file name.
        let kept = self.of(path).into_iter().find(|kept| kept.id == id).ok_or(ErrorKind::NotFound)?;
        File::open(self.folder.join(kept.id))
    }

    /// Earlier versions go where their file goes. Without `to` the file is gone, and they are too.
    pub fn follow(&self, from: &str, to: Option<&str>) -> io::Result<()> {
        let inside = format!("{from}/");
        self.update(|all| {
            let moved: Vec<String> =
                all.keys().filter(|path| *path == from || path.starts_with(&inside)).cloned().collect();
            for path in moved {
                let Some(own) = all.remove(&path) else { continue };
                if let Some(to) = to {
                    all.insert(format!("{to}{}", &path[from.len()..]), own);
                }
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_are_kept_limited_and_follow_their_file() {
        let tmp = tempfile::tempdir().unwrap();
        let place = tmp.path().join("a.txt");
        let versions = Versions::open(tmp.path()).unwrap();
        let hold = |text: &str| {
            fs::write(&place, text).unwrap();
            versions.hold(File::open(&place).unwrap()).unwrap().unwrap()
        };
        drop(hold("never saved"));
        for number in 0..MOST + 3 {
            versions.keep("docs/a.txt", hold(&number.to_string())).unwrap();
        }
        let files = || fs::read_dir(tmp.path().join("versions")).unwrap().count();
        assert_eq!((versions.of("docs/a.txt").len(), files()), (MOST, MOST + 1));

        versions.follow("docs", Some("notes")).unwrap();
        assert!(versions.of("docs/a.txt").is_empty());
        fs::write(tmp.path().join("versions/left-by-a-crash"), "x").unwrap();
        let again = Versions::open(tmp.path()).unwrap();
        let newest = &again.of("notes/a.txt")[0];
        let text = io::read_to_string(again.read("notes/a.txt", &newest.id).unwrap()).unwrap();
        assert_eq!(text, (MOST + 2).to_string());
        assert!(again.read("notes/b.txt", &newest.id).is_err(), "it belongs to another file");
        assert!(again.read("notes/a.txt", "../a.txt").is_err());
        again.follow("notes/a.txt", None).unwrap();
        assert_eq!(files(), 1);
    }

    #[test]
    fn large_files_are_not_kept() {
        let tmp = tempfile::tempdir().unwrap();
        let file = File::create(tmp.path().join("large")).unwrap();
        file.set_len(LARGEST + 1).unwrap();
        assert!(Versions::open(tmp.path()).unwrap().hold(file).unwrap().is_none());
    }
}
