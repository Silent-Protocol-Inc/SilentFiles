//! Remembers every change: what was asked, how it ended and why it failed. Long work reports its progress here and can
//! be stopped here.

use std::{
    collections::{HashMap, VecDeque},
    fs::{self, File, OpenOptions},
    io::{self, BufRead, BufReader, ErrorKind, Read, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering::Relaxed},
    },
    time::{Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

use crate::{
    problem::{explain, problem},
    visitor::{Visitor, current},
};

const KEPT: usize = 1000;
/// Lines in the file before it is written anew with only what is kept.
const MOST_LINES: usize = 10 * KEPT;

#[derive(Clone, Serialize, Deserialize)]
pub struct Record {
    pub id: u64,
    #[serde(default)]
    pub by: Visitor,
    /// Milliseconds since 1970.
    pub time: u64,
    pub action: String,
    pub item: String,
    pub to: Option<String>,
    pub state: State,
    /// Why it failed.
    pub error: Option<String>,
    /// Milliseconds.
    pub took: u64,
    /// Bytes so far, and of how many when that is known.
    #[serde(default)]
    pub done: u64,
    #[serde(default)]
    pub total: u64,
    /// The file it is at, how many are finished, and of how many.
    #[serde(skip_deserializing, skip_serializing_if = "String::is_empty")]
    pub part: String,
    #[serde(default)]
    pub files: u64,
    #[serde(default)]
    pub all_files: u64,
}

#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Running,
    Done,
    Failed,
}

/// How far long work is. The work calls `add` for every piece, which fails once someone stopped it.
#[derive(Default)]
pub struct Progress {
    id: u64,
    done: AtomicU64,
    total: AtomicU64,
    part: Mutex<String>,
    files: AtomicU64,
    all_files: AtomicU64,
    stopped: AtomicBool,
}

impl Progress {
    /// The number of the change this belongs to.
    pub fn id(&self) -> u64 {
        self.id
    }

    pub fn expect(&self, total: u64) {
        self.total.store(total, Relaxed);
    }

    pub fn expect_files(&self, count: u64) {
        self.all_files.store(count, Relaxed);
    }

    /// The next part of the work is counted from the start again.
    pub fn next_stage(&self) {
        for count in [&self.done, &self.total, &self.files, &self.all_files] {
            count.store(0, Relaxed);
        }
    }

    pub fn begin_file(&self, path: &str) {
        path.clone_into(&mut self.part.lock().unwrap());
    }

    pub fn end_file(&self) {
        self.files.fetch_add(1, Relaxed);
    }

    pub fn add(&self, bytes: u64) -> io::Result<()> {
        self.done.fetch_add(bytes, Relaxed);
        if self.stopped.load(Relaxed) {
            return Err(problem(ErrorKind::Interrupted, "You stopped this before it finished."));
        }
        Ok(())
    }

    fn write_to(&self, record: &mut Record) {
        record.done = self.done.load(Relaxed);
        record.total = self.total.load(Relaxed);
        record.files = self.files.load(Relaxed);
        record.all_files = self.all_files.load(Relaxed);
    }

    /// Copies everything, counting along the way.
    pub fn copy(&self, from: &mut impl Read, to: &mut impl Write) -> io::Result<()> {
        let mut buffer = vec![0; 128 * 1024];
        loop {
            match from.read(&mut buffer) {
                Ok(0) => return Ok(()),
                Ok(length) => {
                    to.write_all(&buffer[..length])?;
                    self.add(length as u64)?;
                }
                Err(e) if e.kind() == ErrorKind::Interrupted && e.get_ref().is_none() => {}
                Err(e) => return Err(e),
            }
        }
    }
}

pub struct Activity(Mutex<Inner>);

struct Inner {
    records: VecDeque<Record>,
    running: HashMap<u64, Arc<Progress>>,
    path: PathBuf,
    file: File,
    lines: usize,
}

impl Activity {
    /// The list lives in `folder` as one JSON line per change; a later line with the same id replaces an earlier one.
    pub fn open(folder: &Path) -> io::Result<Arc<Self>> {
        let path = folder.join("activity.jsonl");
        let mut records: VecDeque<Record> = VecDeque::new();
        if let Ok(file) = File::open(&path) {
            for line in BufReader::new(file).lines() {
                // A line cut off by a crash is skipped.
                let Ok(record) = serde_json::from_str::<Record>(&line?) else { continue };
                match records.iter_mut().rev().find(|known| known.id == record.id) {
                    Some(known) => *known = record,
                    None => records.push_back(record),
                }
            }
        }
        for record in records.iter_mut().filter(|record| record.state == State::Running) {
            record.state = State::Failed;
            record.error = Some("SilentFiles stopped before this finished.".into());
        }
        records.drain(..records.len().saturating_sub(KEPT));
        let file = write_all(&path, &records)?;
        Ok(Arc::new(Self(Mutex::new(Inner { lines: records.len(), records, running: HashMap::new(), path, file }))))
    }

    /// Newest first.
    pub fn list(&self) -> Vec<Record> {
        let inner = self.0.lock().unwrap();
        let live = |record: &Record| {
            let mut record = record.clone();
            if let Some(progress) = inner.running.get(&record.id) {
                progress.write_to(&mut record);
                record.part.clone_from(&progress.part.lock().unwrap());
            }
            record
        };
        inner.records.iter().rev().map(live).collect()
    }

    pub fn stop(&self, id: u64) {
        if let Some(progress) = self.0.lock().unwrap().running.get(&id) {
            progress.stopped.store(true, Relaxed);
        }
    }

    pub fn stop_all(&self) {
        for progress in self.0.lock().unwrap().running.values() {
            progress.stopped.store(true, Relaxed);
        }
    }

    /// Forgets everything that has ended.
    pub fn clear(&self) -> io::Result<()> {
        let mut inner = self.0.lock().unwrap();
        inner.records.retain(|record| record.state == State::Running);
        inner.tidy()
    }

    pub fn begin(self: &Arc<Self>, action: &str, item: &str, to: Option<&str>) -> Change {
        let time = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
        let mut inner = self.0.lock().unwrap();
        // The time makes ids that stay unique after the list was cleared.
        let id = inner.records.back().map_or(time, |last| time.max(last.id + 1));
        let progress = Arc::new(Progress { id, ..Progress::default() });
        let record = Record {
            id,
            by: current(),
            time,
            action: action.into(),
            item: item.into(),
            to: to.map(Into::into),
            state: State::Running,
            error: None,
            took: 0,
            done: 0,
            total: 0,
            part: String::new(),
            files: 0,
            all_files: 0,
        };
        inner.records.push_back(record.clone());
        while inner.records.len() > KEPT {
            inner.records.pop_front();
        }
        inner.save(&record);
        inner.running.insert(id, progress.clone());
        drop(inner);
        Change { activity: self.clone(), id, started: Instant::now(), progress, ended: false }
    }
}

impl Inner {
    fn save(&mut self, record: &Record) {
        let line = serde_json::to_string(record).expect("a record is plain data") + "\n";
        if let Err(e) = self.file.write_all(line.as_bytes()) {
            tracing::error!("cannot write the activity list: {e}");
        }
        self.lines += 1;
        if self.lines > MOST_LINES
            && let Err(e) = self.tidy()
        {
            tracing::error!("cannot shorten the activity list: {e}");
        }
    }

    fn tidy(&mut self) -> io::Result<()> {
        self.file = write_all(&self.path, &self.records)?;
        self.lines = self.records.len();
        Ok(())
    }
}

fn write_all(path: &Path, records: &VecDeque<Record>) -> io::Result<File> {
    let temp = path.with_extension("new");
    let lines: String = records.iter().map(|record| serde_json::to_string(record).unwrap_or_default() + "\n").collect();
    fs::write(&temp, lines)?;
    fs::rename(&temp, path)?;
    OpenOptions::new().append(true).open(path)
}

/// A change that has begun. Dropping it without `end`, as when the browser disconnects, counts as a failure.
pub struct Change {
    activity: Arc<Activity>,
    pub id: u64,
    started: Instant,
    pub progress: Arc<Progress>,
    ended: bool,
}

impl Change {
    /// `to` is where the item ended up, when that was not known at the start.
    pub fn end<T>(mut self, result: &io::Result<T>, to: Option<String>) {
        self.close(result.as_ref().err().map(explain), to);
    }

    fn close(&mut self, error: Option<String>, to: Option<String>) {
        self.ended = true;
        let mut inner = self.activity.0.lock().unwrap();
        inner.running.remove(&self.id);
        let Some(record) = inner.records.iter_mut().rev().find(|record| record.id == self.id) else { return };
        record.state = if error.is_some() { State::Failed } else { State::Done };
        record.error = error;
        record.to = to.or(record.to.take());
        record.took = self.started.elapsed().as_millis() as u64;
        self.progress.write_to(record);
        let record = record.clone();
        inner.save(&record);
    }
}

impl Drop for Change {
    fn drop(&mut self) {
        if !self.ended {
            self.close(Some("The connection was lost before everything arrived.".into()), None);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_survives_a_restart_and_a_crash() {
        let folder = tempfile::tempdir().unwrap();
        let activity = Activity::open(folder.path()).unwrap();
        activity.begin("copy", "a", Some("b")).end(&Ok(()), None);
        activity.begin("move", "a", Some("b")).end::<()>(&Err(ErrorKind::StorageFull.into()), None);
        drop(activity.begin("upload", "c", None));
        std::mem::forget(activity.begin("extract", "d.zip", None));
        let records = Activity::open(folder.path()).unwrap().list();
        let seen: Vec<_> = records.iter().map(|r| (r.action.as_str(), r.state, r.error.as_deref())).collect();
        assert_eq!(seen[0], ("extract", State::Failed, Some("SilentFiles stopped before this finished.")));
        assert_eq!(seen[1], ("upload", State::Failed, Some("The connection was lost before everything arrived.")));
        assert_eq!(seen[2], ("move", State::Failed, Some("The disk is full. Free some space, then try again.")));
        assert_eq!(seen[3], ("copy", State::Done, None));
    }

    #[test]
    fn the_file_does_not_grow_forever() {
        let folder = tempfile::tempdir().unwrap();
        let activity = Activity::open(folder.path()).unwrap();
        for _ in 0..MOST_LINES {
            activity.begin("save", "a", None).end(&Ok(()), None);
        }
        let lines = fs::read_to_string(folder.path().join("activity.jsonl")).unwrap().lines().count();
        assert!(lines <= MOST_LINES + 1, "{lines} lines");
        let records = Activity::open(folder.path()).unwrap().list();
        assert!(records.len() == KEPT && records.iter().all(|record| record.state == State::Done));
    }

    #[test]
    fn stopping_ends_the_work() {
        let folder = tempfile::tempdir().unwrap();
        let activity = Activity::open(folder.path()).unwrap();
        let change = activity.begin("copy", "a", None);
        assert!(change.progress.add(1).is_ok());
        activity.stop(change.id);
        assert_eq!(explain(&change.progress.add(1).unwrap_err()), "You stopped this before it finished.");
    }
}
