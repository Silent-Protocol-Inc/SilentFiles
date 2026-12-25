//! The color, flag and tags that the owner gives to files and folders. They are kept next to the other data and not in
//! the files, so labelling never changes a file.

use std::{
    collections::BTreeMap,
    fs,
    io::{self, ErrorKind},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
};

use serde::{Deserialize, Serialize};

use crate::{problem::problem, visitor::write_whole};

const COLORS: [&str; 7] = ["red", "orange", "yellow", "green", "blue", "purple", "gray"];
const MOST_TAGS: usize = 20;
const LONGEST_TAG: usize = 40;

#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Label {
    #[serde(skip_serializing_if = "String::is_empty")]
    color: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    flag: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    tags: Vec<String>,
}

/// What is left out stays as it is.
#[derive(Default, Deserialize)]
#[serde(default)]
pub struct Change {
    paths: Vec<String>,
    /// An empty text takes the color away.
    color: Option<String>,
    flag: Option<bool>,
    add: Vec<String>,
    remove: Vec<String>,
}

pub struct Labels {
    place: PathBuf,
    all: Mutex<BTreeMap<String, Label>>,
}

impl Labels {
    pub fn open(data: &Path) -> io::Result<Self> {
        let place = data.join("labels.json");
        let all = match fs::read(&place) {
            Ok(text) => serde_json::from_slice(&text)?,
            Err(e) if e.kind() == ErrorKind::NotFound => BTreeMap::new(),
            Err(e) => return Err(e),
        };
        Ok(Self { place, all: Mutex::new(all) })
    }

    fn lock(&self) -> MutexGuard<'_, BTreeMap<String, Label>> {
        self.all.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn all(&self) -> BTreeMap<String, Label> {
        self.lock().clone()
    }

    /// Keeps the change only when it is safely on the disk.
    fn update(&self, change: impl FnOnce(&mut BTreeMap<String, Label>)) -> io::Result<()> {
        let mut all = self.lock();
        let mut next = all.clone();
        change(&mut next);
        if *all != next {
            write_whole(&self.place, &serde_json::to_vec(&next)?)?;
            *all = next;
        }
        Ok(())
    }

    pub fn change(&self, change: &Change) -> io::Result<()> {
        let wrong = |reason| Err(problem(ErrorKind::InvalidInput, reason));
        if change.color.as_deref().is_some_and(|color| !color.is_empty() && !COLORS.contains(&color)) {
            return wrong("There is no such color.");
        }
        let add: Vec<&str> = change.add.iter().map(|tag| tag.trim()).filter(|tag| !tag.is_empty()).collect();
        if add.iter().any(|tag| tag.chars().count() > LONGEST_TAG || tag.contains(char::is_control)) {
            return wrong("A tag can have up to 40 characters.");
        }
        let mut full = false;
        self.update(|all| {
            for path in &change.paths {
                let label = all.entry(path.clone()).or_default();
                if let Some(color) = &change.color {
                    label.color.clone_from(color);
                }
                label.flag = change.flag.unwrap_or(label.flag);
                label.tags.retain(|tag| !change.remove.contains(tag));
                for tag in &add {
                    if !label.tags.iter().any(|known| known.eq_ignore_ascii_case(tag)) {
                        label.tags.push((*tag).into());
                    }
                }
                full |= label.tags.len() > MOST_TAGS;
                label.tags.truncate(MOST_TAGS);
            }
            all.retain(|_, label| *label != Label::default());
        })?;
        if full { wrong("An item can have up to 20 tags.") } else { Ok(()) }
    }

    /// Labels go where their item goes. Without `to` the item is gone.
    pub fn follow(&self, from: &str, to: Option<&str>) -> io::Result<()> {
        self.update(|all| {
            let inside = format!("{from}/");
            let moving: Vec<_> =
                all.keys().filter(|path| *path == from || path.starts_with(&inside)).cloned().collect();
            for path in moving {
                let label = all.remove(&path);
                if let (Some(to), Some(label)) = (to, label) {
                    all.insert(format!("{to}{}", &path[from.len()..]), label);
                }
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_follow_their_items_and_survive_a_restart() {
        let tmp = tempfile::tempdir().unwrap();
        let labels = Labels::open(tmp.path()).unwrap();
        let on = |path: &str| Change { paths: vec![path.into()], ..Change::default() };
        labels
            .change(&Change { color: Some("red".into()), add: vec![" tax ".into(), "Tax".into()], ..on("a/x") })
            .unwrap();
        labels.change(&Change { flag: Some(true), ..on("ab") }).unwrap();
        assert!(labels.change(&Change { color: Some("url(x)".into()), ..on("a/x") }).is_err());
        labels.follow("a", Some("b/c")).unwrap();

        let again = Labels::open(tmp.path()).unwrap().all();
        assert_eq!(again.keys().collect::<Vec<_>>(), ["ab", "b/c/x"]);
        assert_eq!(again["b/c/x"].tags, ["tax"]);

        labels.change(&Change { color: Some(String::new()), remove: vec!["tax".into()], ..on("b/c/x") }).unwrap();
        labels.follow("ab", None).unwrap();
        assert!(labels.all().is_empty());
    }
}
