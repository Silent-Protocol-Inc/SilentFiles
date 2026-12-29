//! Links that open one file or folder for people without an account. The address is the secret, and every link ends.

use std::{
    fs,
    io::{self, ErrorKind},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

use crate::{
    auth::{hash, random_hex},
    problem::refuse,
    visitor::write_whole,
};

const LONGEST_HOURS: u64 = 366 * 24;
const MOST: usize = 500;
const SHORTEST_PASSWORD: usize = 8;

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Share {
    pub id: String,
    pub path: String,
    /// Seconds since 1970, like all times here.
    pub made: u64,
    pub until: u64,
    /// How often its page was opened, and when last.
    pub opened: u64,
    pub last: u64,
    /// The hash of its password, when it has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lock: Option<String>,
    /// Set for a link that only takes files and shows nothing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inbox: Option<Inbox>,
}

/// How much a link takes in all, and how much came already.
#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
pub struct Inbox {
    pub most_files: u64,
    pub most_bytes: u64,
    #[serde(default)]
    pub files: u64,
    #[serde(default)]
    pub bytes: u64,
}

pub struct Shares {
    place: PathBuf,
    all: Mutex<Vec<Share>>,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()
}

impl Shares {
    pub fn open(data: &Path) -> io::Result<Self> {
        let place = data.join("shares.json");
        let all = match fs::read(&place) {
            Ok(text) => serde_json::from_slice(&text)?,
            Err(e) if e.kind() == ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(e),
        };
        Ok(Self { place, all: Mutex::new(all) })
    }

    fn lock(&self) -> MutexGuard<'_, Vec<Share>> {
        self.all.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Links that ended are forgotten at the next change.
    fn update(&self, change: impl FnOnce(&mut Vec<Share>)) -> io::Result<()> {
        let mut all = self.lock();
        let mut next = all.clone();
        next.retain(|share| share.until > now());
        change(&mut next);
        if *all != next {
            write_whole(&self.place, &serde_json::to_vec(&next)?)?;
            *all = next;
        }
        Ok(())
    }

    /// The links that still work, the newest first.
    pub fn all(&self) -> Vec<Share> {
        self.lock().iter().rev().filter(|share| share.until > now()).cloned().collect()
    }

    pub fn find(&self, id: &str) -> Option<Share> {
        self.lock().iter().find(|share| share.id == id && share.until > now()).cloned()
    }

    pub fn add(&self, path: &str, hours: u64, password: Option<&str>, inbox: Option<(u64, u64)>) -> io::Result<Share> {
        if !(1..=LONGEST_HOURS).contains(&hours) {
            return Err(refuse("A link can last from one hour to one year."));
        }
        if self.all().len() >= MOST {
            return Err(refuse("There are 500 links already. End some of them first."));
        }
        if password.is_some_and(|password| password.chars().count() < SHORTEST_PASSWORD) {
            return Err(refuse("The password of a link needs at least 8 characters."));
        }
        if inbox.is_some_and(|(files, bytes)| !(1..=10_000).contains(&files) || !(1..=1 << 40).contains(&bytes)) {
            return Err(refuse("A link takes at most 10,000 files and 1 TB."));
        }
        let inbox = inbox.map(|(most_files, most_bytes)| Inbox { most_files, most_bytes, files: 0, bytes: 0 });
        let lock = password.map(hash).transpose()?;
        let made = now();
        let until = made + hours * 3600;
        let share = Share { id: random_hex(24), path: path.into(), made, until, opened: 0, last: 0, lock, inbox };
        self.update(|all| all.push(share.clone()))?;
        Ok(share)
    }

    pub fn end(&self, id: &str) -> io::Result<()> {
        self.update(|all| all.retain(|share| share.id != id))
    }

    pub fn count(&self, id: &str) -> io::Result<()> {
        self.update(|all| {
            if let Some(share) = all.iter_mut().find(|share| share.id == id) {
                share.opened += 1;
                share.last = now();
            }
        })
    }

    /// Counts a file that came through a link.
    pub fn received(&self, id: &str, size: u64) -> io::Result<()> {
        self.update(|all| {
            if let Some(inbox) = all.iter_mut().find(|share| share.id == id).and_then(|share| share.inbox.as_mut()) {
                inbox.files += 1;
                inbox.bytes += size;
            }
        })
    }

    /// A link goes with its item. Without `to` the item is gone, and its links end.
    pub fn follow(&self, from: &str, to: Option<&str>) -> io::Result<()> {
        let inside = format!("{from}/");
        let touched = |share: &Share| share.path == from || share.path.starts_with(&inside);
        self.update(|all| match to {
            None => all.retain(|share| !touched(share)),
            Some(to) => {
                for share in all.iter_mut().filter(|share| touched(share)) {
                    share.path = format!("{to}{}", &share.path[from.len()..]);
                }
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_follow_their_items_end_and_survive_a_restart() {
        let tmp = tempfile::tempdir().unwrap();
        let shares = Shares::open(tmp.path()).unwrap();
        assert!(shares.add("a", 0, None, None).is_err());
        assert!(shares.add("a", LONGEST_HOURS + 1, None, None).is_err());
        let (one, two) = (shares.add("a/x", 1, None, None).unwrap(), shares.add("ab", 24, None, None).unwrap());
        assert_ne!(one.id, two.id);
        shares.follow("a", Some("b")).unwrap();
        shares.count(&one.id).unwrap();

        let again = Shares::open(tmp.path()).unwrap();
        let found = again.find(&one.id).unwrap();
        assert_eq!((found.path.as_str(), found.opened), ("b/x", 1));
        again.follow("b", None).unwrap();
        assert!(again.find(&one.id).is_none());
        again.lock()[0].until = now();
        assert!(again.find(&two.id).is_none(), "the link works after its end");
        assert!(again.all().is_empty());
    }
}
