//! Since when each item is in the trash, where it came from, and after how many days it goes for good. Off until the owner chooses a time.

use std::{
    collections::BTreeMap,
    fs,
    io::{self, ErrorKind},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
};

use serde::{Deserialize, Serialize};

use crate::{
    problem::refuse,
    visitor::{now, write_whole},
};

const DAY: u64 = 24 * 60 * 60;

#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
struct State {
    /// 0 keeps everything until the owner empties the trash.
    days: u64,
    /// By name in the trash, in seconds since 1970.
    since: BTreeMap<String, u64>,
    /// By name in the trash, the path it had before.
    #[serde(default)]
    from: BTreeMap<String, String>,
}

pub struct Keeping {
    place: PathBuf,
    state: Mutex<State>,
}

impl Keeping {
    pub fn open(data: &Path) -> io::Result<Self> {
        let place = data.join("trash.json");
        let state = match fs::read(&place) {
            Ok(text) => serde_json::from_slice(&text)?,
            Err(e) if e.kind() == ErrorKind::NotFound => State::default(),
            Err(e) => return Err(e),
        };
        Ok(Self { place, state: Mutex::new(state) })
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn update(&self, change: impl FnOnce(&mut State)) -> io::Result<()> {
        let mut state = self.lock();
        let mut next = state.clone();
        change(&mut next);
        if *state != next {
            write_whole(&self.place, &serde_json::to_vec(&next)?)?;
            *state = next;
        }
        Ok(())
    }

    pub fn days(&self) -> u64 {
        self.lock().days
    }

    pub fn set_days(&self, days: u64) -> io::Result<()> {
        if days > 365 {
            return Err(refuse("The trash can keep things for up to a year."));
        }
        self.update(|state| state.days = days)
    }

    /// The item at `from` was put there now, perhaps under the name of one that is gone.
    pub fn arrived(&self, name: &str, from: &str) -> io::Result<()> {
        self.update(|state| {
            state.since.insert(name.into(), now());
            state.from.insert(name.into(), from.into());
        })
    }

    /// Where things in the trash came from, as far as it is known.
    pub fn origins(&self) -> BTreeMap<String, String> {
        self.lock().from.clone()
    }

    /// Of the `names` in the trash, those whose time is over. The time of an unknown one begins now, so that switching
    /// this on never empties the trash at once.
    pub fn due(&self, names: &[String]) -> io::Result<Vec<String>> {
        let time = now();
        self.update(|state| {
            state.since.retain(|name, _| names.contains(name));
            state.from.retain(|name, _| names.contains(name));
            for name in names {
                state.since.entry(name.clone()).or_insert(time);
            }
        })?;
        let state = self.lock();
        let over = |since: u64| state.days > 0 && since + state.days * DAY <= time;
        Ok(state.since.iter().filter(|(_, since)| over(**since)).map(|(name, _)| name.clone()).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_items_whose_time_is_over_are_due() {
        let tmp = tempfile::tempdir().unwrap();
        let keeping = Keeping::open(tmp.path()).unwrap();
        let names = ["old".to_owned(), "new".to_owned()];
        assert!(keeping.due(&names).unwrap().is_empty());
        let long_ago = |state: &mut State| {
            state.since.insert("old".into(), now() - 8 * DAY);
        };
        keeping.update(long_ago).unwrap();
        assert!(keeping.due(&names).unwrap().is_empty(), "it is off at first");
        assert!(keeping.set_days(366).is_err());
        keeping.set_days(7).unwrap();
        let again = Keeping::open(tmp.path()).unwrap();
        assert_eq!((again.days(), again.due(&names).unwrap()), (7, vec!["old".to_owned()]));
        // Another item takes the name of one that waited long.
        again.arrived("old", "docs/old").unwrap();
        assert_eq!(again.origins()["old"], "docs/old");
        assert!(again.due(&names).unwrap().is_empty());
        assert!(again.due(&[]).unwrap().is_empty());
        assert!(again.lock().since.is_empty() && again.origins().is_empty());
    }
}
