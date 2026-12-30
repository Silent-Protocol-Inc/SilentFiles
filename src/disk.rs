//! One tree over everything: the served folder, and next to it `.servers` with a folder for every connected server.
//! Work inside the served folder goes straight to `Storage`. Work with a server goes through here, file by file.
//!
//! Files of a server are fetched whole into the data folder before they are read, and kept there for a while.

use std::{
    collections::{HashMap, VecDeque},
    fs::{self, File},
    hash::{DefaultHasher, Hash, Hasher},
    io::{self, ErrorKind},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime},
};

use crate::{
    activity::Progress,
    auth::random_hex,
    problem::{explain, problem, refuse},
    remote::Servers,
    storage::{
        Entry, Inside, Listing, OpenFile, Pack, Space, Storage, Upload, Wanted, Weights, clean, join, name_of,
        numbered, parent_of,
        rights::{Checkup, Details, Refused, Repair, for_file},
    },
};

/// Holds the connected servers. A real folder with this name in the served folder can't be reached.
const SERVERS: &str = ".servers";
/// How long a fetched file is kept, and how much all of them may take.
const KEPT: Duration = Duration::from_secs(60 * 60);
const KEPT_BYTES: u64 = 4_000_000_000;
/// Deeper than this, a folder is taken to lead back into itself.
const DEEPEST: usize = 100;
const SEARCH_TIME: Duration = Duration::from_secs(12);
const MAX_FOUND: usize = 200;

pub struct Disk {
    storage: Arc<Storage>,
    pub servers: Arc<Servers>,
    /// For fetched files and for work that needs a folder of its own.
    room: PathBuf,
    fetching: Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>,
}

#[derive(Clone)]
enum Place {
    Here(Arc<Storage>, String),
    There(String, String),
}

impl Place {
    fn path(&self) -> &str {
        let (Self::Here(_, path) | Self::There(_, path)) = self;
        path
    }

    fn with(&self, path: String) -> Self {
        match self {
            Self::Here(storage, _) => Self::Here(storage.clone(), path),
            Self::There(server, _) => Self::There(server.clone(), path),
        }
    }

    fn inside(&self, name: &str) -> Self {
        self.with(join(self.path(), name))
    }

    /// The whole path, as the page knows it.
    fn full(&self) -> String {
        match self {
            Self::Here(_, path) => path.clone(),
            Self::There(server, path) => join(&join(SERVERS, server), path),
        }
    }
}

/// A folder that goes away with everything in it.
pub struct Room {
    storage: Arc<Storage>,
    path: PathBuf,
}

impl Drop for Room {
    fn drop(&mut self) {
        if let Err(e) = fs::remove_dir_all(&self.path) {
            tracing::warn!("cannot remove {}: {e}", self.path.display());
        }
    }
}

/// A file that arrives from the browser.
pub enum Incoming {
    Here(Upload),
    There { room: Room, servers: Arc<Servers>, server: String, path: String },
}

const ARRIVING: &str = "arriving";

impl Incoming {
    pub fn take_file(&mut self) -> io::Result<File> {
        match self {
            Self::Here(upload) => Ok(upload.take_file()),
            Self::There { room, .. } => File::create(room.path.join(ARRIVING)),
        }
    }

    /// See `Upload::finish`.
    pub fn finish(self, replaces: Option<&str>) -> io::Result<String> {
        let (room, servers, server, path) = match self {
            Self::Here(upload) => return upload.finish(replaces),
            Self::There { room, servers, server, path } => (room, servers, server, path),
        };
        let part = part_beside(&path);
        let result = servers.with(&server, |link| {
            let old = match link.stat(&path) {
                Err(e) if e.kind() == ErrorKind::NotFound => None,
                old => Some(old?),
            };
            match (&old, replaces) {
                (Some(old), Some(expected)) if version(old) == expected => {}
                (None, None) => {}
                (None, Some(_)) => return Err(ErrorKind::NotFound.into()),
                _ => return Err(ErrorKind::AlreadyExists.into()),
            }
            link.write(&part, &mut File::open(room.path.join(ARRIVING))?, &mut |_| Ok(()))?;
            if old.is_some() {
                link.replace(&part, &path)?
            } else {
                link.rename(&part, &path)?
            }
            Ok(version(&link.stat(&path)?))
        });
        match &result {
            // FTP tells times by the minute, so the text before this save can have the same version.
            Ok(version) => {
                let _ = fs::remove_file(kept_file(room.path.parent().unwrap_or(&room.path), &server, &path, version));
            }
            Err(_) => {
                let _ = servers.with(&server, |link| link.remove_file(&part)); // Often it was never made.
            }
        }
        result
    }
}

/// Where a fetched file is kept.
fn kept_file(room: &Path, server: &str, path: &str, version: &str) -> PathBuf {
    let mut hasher = DefaultHasher::new();
    (server, path, version).hash(&mut hasher);
    room.join(format!("{:016x}.kept", hasher.finish()))
}

fn part_beside(path: &str) -> String {
    join(parent_of(path), &format!(".silentfiles-{}.part", random_hex(8)))
}

fn is_part(name: &str) -> bool {
    name.starts_with(".silentfiles-") && name.ends_with(".part")
}

fn version(entry: &Entry) -> String {
    format!("\"{:x}-{:x}\"", entry.size, entry.modified)
}

fn folder(name: &str) -> Entry {
    Entry { name: name.into(), dir: true, size: 0, modified: 0, link: false, version: String::new() }
}

impl Disk {
    pub fn new(storage: Storage, servers: Servers, data: &Path) -> io::Result<Self> {
        let room = data.join("remote");
        // Nothing in it outlives the program.
        match fs::remove_dir_all(&room) {
            Err(e) if e.kind() != ErrorKind::NotFound => return Err(e),
            _ => fs::create_dir_all(&room)?,
        }
        Ok(Self { storage: Arc::new(storage), servers: Arc::new(servers), room, fetching: Mutex::default() })
    }

    /// `None` for the folder that holds the servers.
    fn find(&self, path: &str) -> io::Result<Option<Place>> {
        let path = clean(path)?;
        let Some(rest) = path.strip_prefix(SERVERS).filter(|rest| rest.is_empty() || rest.starts_with('/')) else {
            return Ok(Some(Place::Here(self.storage.clone(), path)));
        };
        if rest.is_empty() {
            return Ok(None);
        }
        let (server, path) = rest[1..].split_once('/').unwrap_or((&rest[1..], ""));
        if path.contains(char::is_control) {
            return Err(refuse("A name on a server can't hold line breaks."));
        }
        Ok(Some(Place::There(server.into(), path.into())))
    }

    /// For changes: the item itself, not a whole server and not the folder with the servers.
    fn item(&self, path: &str) -> io::Result<Place> {
        let whole = "A connected server is changed on the page Servers, not like a folder.";
        match self.find(path)? {
            None => Err(refuse(whole)),
            Some(Place::There(_, path)) if path.is_empty() => Err(refuse(whole)),
            Some(place) => Ok(place),
        }
    }

    pub fn space(&self) -> io::Result<Space> {
        self.storage.space()
    }

    pub fn list(&self, path: &str) -> io::Result<Listing> {
        match self.find(path)? {
            None => {
                let entries = self.servers.list().iter().map(|server| folder(&server.name)).collect();
                Ok(Listing { entry: folder(SERVERS), entries: Some(entries) })
            }
            Some(Place::Here(storage, path)) => {
                let mut listing = storage.list(&path)?;
                if let Some(entries) = listing.entries.as_mut().filter(|_| path.is_empty()) {
                    entries.retain(|entry| entry.name != SERVERS);
                    if !self.servers.list().is_empty() {
                        entries.push(folder(SERVERS));
                    }
                }
                Ok(listing)
            }
            Some(Place::There(server, path)) => self.servers.with(&server, |link| {
                let mut entry = link.stat(&path)?;
                if path.is_empty() {
                    entry.name.clone_from(&server);
                }
                if !entry.dir {
                    return Ok(Listing { entry, entries: None });
                }
                let mut entries = link.list(&path)?;
                entries.retain(|entry| !is_part(&entry.name));
                Ok(Listing { entry, entries: Some(entries) })
            }),
        }
    }

    /// One item on this disk.
    pub fn entry(&self, path: &str) -> io::Result<Entry> {
        match self.find(path)? {
            Some(Place::Here(storage, path)) => storage.stat(&path),
            _ => Err(ErrorKind::NotFound.into()),
        }
    }

    pub fn set_modified(&self, path: &str, time: std::time::SystemTime) -> io::Result<()> {
        match self.find(path)? {
            Some(Place::Here(storage, path)) => storage.set_modified(&path, time),
            _ => Err(ErrorKind::NotFound.into()),
        }
    }

    pub fn read(&self, path: &str) -> io::Result<OpenFile> {
        match self.item(path)? {
            Place::Here(storage, path) => storage.read(&path),
            Place::There(server, path) => self.fetch(&server, &path),
        }
    }

    fn fetch(&self, server: &str, path: &str) -> io::Result<OpenFile> {
        let entry = self.servers.with(server, |link| link.stat(path))?;
        if entry.dir {
            return Err(ErrorKind::NotFound.into());
        }
        let version = version(&entry);
        let kept = kept_file(&self.room, server, path, &version);
        // A browser asks for a video in many pieces at once; one of them fetches it for all.
        let turn = self.fetching.lock().unwrap().entry(kept.clone()).or_default().clone();
        let result = {
            let _turn = turn.lock().unwrap();
            self.fetch_into(server, path, entry.size, &kept)
        };
        drop(turn);
        self.fetching.lock().unwrap().retain(|_, turn| Arc::strong_count(turn) > 1);
        let file = result?;
        Ok(OpenFile { size: file.metadata()?.len(), file, version })
    }

    fn fetch_into(&self, server: &str, path: &str, size: u64, kept: &Path) -> io::Result<File> {
        if let Ok(file) = File::open(kept) {
            return Ok(file);
        }
        self.tidy(size)?;
        let part = kept.with_extension("part");
        let fetched = (|| {
            let mut file = File::create(&part)?;
            self.servers.with(server, |link| link.read(path, &mut file, &mut |_| Ok(())))?;
            drop(file);
            fs::rename(&part, kept)?;
            File::open(kept)
        })();
        if fetched.is_err() {
            let _ = fs::remove_file(&part);
        }
        fetched
    }

    /// Makes room for `coming` bytes by letting old fetched files go. Open ones stay readable until they are closed.
    fn tidy(&self, coming: u64) -> io::Result<()> {
        let mut kept: Vec<(SystemTime, u64, PathBuf)> = Vec::new();
        for item in fs::read_dir(&self.room)?.flatten() {
            if item.path().extension().is_some_and(|end| end == "kept")
                && let Ok(meta) = item.metadata()
            {
                kept.push((meta.modified()?, meta.len(), item.path()));
            }
        }
        kept.sort();
        let mut total = coming + kept.iter().map(|(_, size, _)| size).sum::<u64>();
        for (time, size, path) in kept {
            if (total > KEPT_BYTES || time.elapsed().unwrap_or_default() > KEPT) && fs::remove_file(path).is_ok() {
                total -= size;
            }
        }
        if fs4::available_space(&self.room)? < coming {
            return Err(problem(
                ErrorKind::StorageFull,
                "This computer has too little free space to fetch the file from the server.",
            ));
        }
        Ok(())
    }

    pub fn upload(&self, path: &str) -> io::Result<Incoming> {
        Ok(match self.item(path)? {
            Place::Here(storage, path) => Incoming::Here(storage.upload(&path)?),
            Place::There(server, path) => {
                Incoming::There { room: self.make_room()?, servers: self.servers.clone(), server, path }
            }
        })
    }

    fn make_room(&self) -> io::Result<Room> {
        let path = self.room.join(random_hex(8));
        fs::create_dir(&path)?;
        Ok(Room { storage: Arc::new(Storage::open(&path)?), path })
    }

    pub fn create_folder(&self, path: &str) -> io::Result<()> {
        self.make(&self.item(path)?)
    }

    fn make(&self, place: &Place) -> io::Result<()> {
        match place {
            Place::Here(storage, path) => storage.create_folder(path),
            Place::There(server, path) => self.servers.with(server, |link| {
                if link.stat(path).is_ok() {
                    return Err(ErrorKind::AlreadyExists.into());
                }
                link.create_folder(path)
            }),
        }
    }

    pub fn rename(&self, from: &str, to: &str) -> io::Result<()> {
        match (self.item(from)?, self.item(to)?) {
            (Place::Here(storage, from), Place::Here(_, to)) => storage.rename(&from, &to),
            (Place::There(server, from), Place::There(other, to)) if server == other => {
                if format!("{to}/").starts_with(&format!("{from}/")) {
                    return Err(refuse("A folder can't be moved into itself."));
                }
                self.rename_to_free(&server, &from, &to)
            }
            _ => Err(ErrorKind::CrossesDevices.into()),
        }
    }

    fn rename_to_free(&self, server: &str, from: &str, to: &str) -> io::Result<()> {
        self.servers.with(server, |link| match link.stat(to) {
            Ok(_) => Err(ErrorKind::AlreadyExists.into()),
            Err(e) if e.kind() == ErrorKind::NotFound => link.rename(from, to),
            Err(e) => Err(e),
        })
    }

    /// See `Storage::copy`.
    pub fn copy(&self, from: &str, to: &str, progress: &Progress) -> io::Result<String> {
        let (from, to) = (self.item(from)?, self.item(to)?);
        if let (Place::Here(storage, from), Place::Here(_, to)) = (&from, &to) {
            return storage.copy(from, to, progress);
        }
        self.check_copy(&from, &to)?;
        self.bring(&from, &to, true, progress)
    }

    /// See `Storage::carry`.
    pub fn carry(&self, from: &str, to: &str, progress: &Progress) -> io::Result<String> {
        let (from, to) = (self.item(from)?, self.item(to)?);
        if let (Place::Here(storage, from), Place::Here(_, to)) = (&from, &to) {
            return storage.carry(from, to, progress);
        }
        self.check_copy(&from, &to)?;
        self.check_whole(&from, 0)?;
        let place = self.bring(&from, &to, false, progress)?;
        self.erase(&from).map_err(|e| {
            let reason = explain(&e);
            problem(e.kind(), format!("Everything is at “{place}” now, but the original couldn't be removed. {reason}"))
        })?;
        Ok(place)
    }

    /// See `Storage::check_whole`.
    fn check_whole(&self, from: &Place, depth: usize) -> io::Result<()> {
        let (server, path) = match from {
            Place::Here(storage, path) => return storage.check_whole(path),
            Place::There(server, path) => (server, path),
        };
        if depth > DEEPEST {
            return Err(refuse(format!("“{}” lies too deep. A folder here may lead back into itself.", from.full())));
        }
        if depth == 0 && !self.stat(from)?.dir {
            return Ok(());
        }
        for entry in self.servers.with(server, |link| link.list(path))? {
            let inner = from.inside(&entry.name);
            if entry.link && entry.dir {
                return Err(refuse(format!(
                    "“{}” is a link, which can't be moved to another place. Copy the folder, then delete the original.",
                    inner.full()
                )));
            }
            if entry.dir {
                self.check_whole(&inner, depth + 1)?;
            }
        }
        Ok(())
    }

    fn check_copy(&self, from: &Place, to: &Place) -> io::Result<()> {
        if from.path().is_empty() || to.path().is_empty() {
            return Err(refuse("The top folder can't be copied or moved. Choose the items in it."));
        }
        if to.full().starts_with(&format!("{}/", from.full())) {
            return Err(refuse("A folder can't be copied into itself."));
        }
        Ok(())
    }

    /// Copies under a hidden name first, so nobody meets half a folder. A taken name gets a number, if it may.
    fn bring(&self, from: &Place, to: &Place, may_number: bool, progress: &Progress) -> io::Result<String> {
        let entry = self.stat(from)?;
        let (bytes, files) = self.measure(from, &entry, 0)?;
        progress.expect(bytes);
        progress.expect_files(files);
        let part = to.with(part_beside(to.path()));
        let done = self.transfer(from, &entry, &part, 0, progress).and_then(|()| self.settle(&part, to, may_number));
        if done.is_err() {
            let _ = self.erase(&part); // Often it was never made.
        }
        done
    }

    fn settle(&self, part: &Place, wanted: &Place, may_number: bool) -> io::Result<String> {
        let mut target = wanted.clone();
        for number in 2.. {
            let moved = match (part, &target) {
                (Place::There(server, from), Place::There(_, to)) => self.rename_to_free(server, from, to),
                (Place::Here(storage, from), Place::Here(_, to)) => storage.rename(from, to),
                _ => unreachable!("a part lies beside its target"),
            };
            match moved {
                Err(e) if e.kind() == ErrorKind::AlreadyExists && may_number => {
                    target = wanted.with(numbered(wanted.path(), number));
                }
                done => return done.map(|()| target.full()),
            }
        }
        unreachable!("some name is always free")
    }

    fn stat(&self, place: &Place) -> io::Result<Entry> {
        match place {
            Place::Here(storage, path) => storage.stat(path),
            Place::There(server, path) => self.servers.with(server, |link| link.stat(path)),
        }
    }

    /// What a folder holds, without links to folders: those could lead in circles.
    fn inside(&self, place: &Place, depth: usize) -> io::Result<Vec<Entry>> {
        if depth > DEEPEST {
            return Err(refuse(format!("“{}” lies too deep. A folder here may lead back into itself.", place.full())));
        }
        let mut entries = match place {
            Place::Here(storage, path) => storage.list(path)?.entries.unwrap_or_default(),
            Place::There(server, path) => self.servers.with(server, |link| link.list(path))?,
        };
        entries.retain(|entry| {
            let link = match place {
                Place::Here(storage, path) => entry.dir && storage.is_link(&join(path, &entry.name)),
                Place::There(..) => entry.link,
            };
            !(entry.dir && link) && !is_part(&entry.name)
        });
        Ok(entries)
    }

    fn measure(&self, place: &Place, entry: &Entry, depth: usize) -> io::Result<(u64, u64)> {
        if !entry.dir {
            return Ok((entry.size, 1));
        }
        self.inside(place, depth)?.iter().try_fold((0, 0), |(bytes, files), inner| {
            let (more, others) = self.measure(&place.inside(&inner.name), inner, depth + 1)?;
            Ok((bytes + more, files + others))
        })
    }

    fn transfer(&self, from: &Place, entry: &Entry, to: &Place, depth: usize, progress: &Progress) -> io::Result<()> {
        if entry.dir {
            self.make(to)?;
            for inner in self.inside(from, depth)? {
                self.transfer(&from.inside(&inner.name), &inner, &to.inside(&inner.name), depth + 1, progress)?;
            }
            return Ok(());
        }
        progress.begin_file(&from.full());
        let tick = &mut |bytes| progress.add(bytes);
        match (from, to) {
            (Place::Here(storage, from), Place::There(server, to)) => {
                let mut file = storage.read(from)?.file;
                self.servers.with(server, |link| link.write(to, &mut file, tick))?;
            }
            (Place::There(server, from), Place::Here(storage, to)) => {
                let mut upload = storage.upload(to)?;
                let mut file = upload.take_file();
                self.servers.with(server, |link| link.read(from, &mut file, tick))?;
                file.sync_all()?;
                drop(file); // Windows cannot rename an open file.
                upload.finish(None)?;
            }
            (Place::There(server, from), Place::There(other, to)) => {
                let room = self.make_room()?;
                let place = room.path.join(ARRIVING);
                let mut file = File::create(&place)?;
                self.servers.with(server, |link| link.read(from, &mut file, tick))?;
                drop(file);
                self.servers.with(other, |link| link.write(to, &mut File::open(&place)?, &mut |_| progress.add(0)))?;
            }
            (Place::Here(storage, from), Place::Here(target, to)) => {
                let mut upload = target.upload(to)?;
                let mut file = upload.take_file();
                progress.copy(&mut storage.read(from)?.file, &mut file)?;
                drop(file);
                upload.finish(None)?;
            }
        }
        progress.end_file();
        Ok(())
    }

    /// Removes an item for good.
    fn erase(&self, place: &Place) -> io::Result<()> {
        match place {
            Place::Here(storage, path) => storage.delete(path),
            Place::There(server, path) => self.servers.with(server, |link| {
                // Asks the folder around it, because only that tells a link from what it leads to.
                let around = link.list(parent_of(path))?;
                let entry = around.into_iter().find(|entry| entry.name == name_of(path));
                erase_there(link, path, &entry.ok_or(ErrorKind::NotFound)?, 0)
            }),
        }
    }

    pub fn delete(&self, path: &str) -> io::Result<()> {
        self.erase(&self.item(path)?)
    }

    /// The names of what is in the trash.
    pub fn trashed(&self) -> io::Result<Vec<String>> {
        let listing = self.storage.list(".trash")?;
        Ok(listing.entries.unwrap_or_default().into_iter().map(|entry| entry.name).collect())
    }

    pub fn trash(&self, path: &str) -> io::Result<String> {
        match self.item(path)? {
            Place::Here(storage, path) => storage.trash(&path),
            Place::There(..) => Err(refuse("Other servers have no trash. Items there can only be deleted for good.")),
        }
    }

    pub fn details(&self, path: &str, count: bool) -> io::Result<Details> {
        match self.item(path)? {
            Place::Here(storage, path) => storage.details(&path, count),
            Place::There(server, path) => self.servers.with(&server, |link| {
                Ok(Details { entry: link.stat(&path)?, rights: link.rights(&path)?, inside: None })
            }),
        }
    }

    /// Sets the permissions of one item, or of a folder with everything in it.
    pub fn set_rights(&self, path: &str, mode: u32, inside: bool, progress: &Progress) -> io::Result<()> {
        match self.item(path)? {
            Place::Here(storage, path) => storage.set_rights(&path, mode, inside, progress),
            place @ Place::There(..) => {
                let entry = self.stat(&place)?;
                let mut refused = Refused::default();
                self.set_rights_there(&place, &entry, mode, inside, 0, progress, &mut refused)?;
                refused.result(0)
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn set_rights_there(
        &self,
        place: &Place,
        entry: &Entry,
        mode: u32,
        inside: bool,
        depth: usize,
        progress: &Progress,
        refused: &mut Refused,
    ) -> io::Result<()> {
        progress.add(0)?;
        if inside && entry.dir {
            for inner in self.inside(place, depth)?.iter().filter(|inner| !inner.link) {
                self.set_rights_there(&place.inside(&inner.name), inner, mode, inside, depth + 1, progress, refused)?;
            }
        }
        let Place::There(server, path) = place else { unreachable!("only for other servers") };
        let done = self.servers.with(server, |link| {
            let mut mode = mode;
            if inside && !entry.dir {
                mode = for_file(mode, link.rights(path)?.mode.unwrap_or(0));
            }
            link.set_mode(path, mode)
        });
        progress.end_file();
        refused.note(&place.full(), done);
        Ok(())
    }

    pub fn weigh(&self, path: &str, after: &str) -> io::Result<Weights> {
        self.storage.weigh(&self.own(path, "Folders on other servers can't be counted.")?, after)
    }

    pub fn check_up(&self) -> io::Result<Checkup> {
        self.storage.check_up()
    }

    pub fn repair(&self, what: Repair, progress: &Progress) -> io::Result<()> {
        self.storage.repair(what, progress)
    }

    /// Also says whether a limit ended the search early.
    pub fn search(&self, path: &str, query: &str, wanted: &Wanted) -> io::Result<(Vec<Entry>, bool)> {
        let Some(place) = self.find(path)? else { return Ok((Vec::new(), false)) };
        let Place::There(server, path) = &place else { return self.storage.search(place.path(), query, wanted) };
        let (query, fits, started) = (query.to_lowercase(), wanted.test(), Instant::now());
        self.servers.with(server, |link| {
            let (mut found, mut more) = (Vec::new(), false);
            let mut folders = VecDeque::from([path.clone()]);
            while let Some(folder) = folders.pop_front() {
                for entry in link.list(&folder)? {
                    let path = join(&folder, &entry.name);
                    if entry.dir && !entry.link {
                        folders.push_back(path.clone());
                    }
                    if entry.name.to_lowercase().contains(&query) && fits(&entry) {
                        found.push(Entry { name: place.with(path).full(), ..entry });
                    }
                }
                if found.len() >= MAX_FOUND || started.elapsed() > SEARCH_TIME {
                    more = !folders.is_empty() || found.len() > MAX_FOUND;
                    break;
                }
            }
            found.truncate(MAX_FOUND);
            Ok((found, more))
        })
    }

    // Archives are read and made here. What belongs to a server is brought over first, and the result taken back.

    pub fn search_inside(&self, path: &str, query: &str, wanted: &Wanted) -> io::Result<Inside> {
        self.storage.search_inside(&self.own(path, "Text on other servers can't be searched.")?, query, wanted)
    }

    /// Fails for what can't have a share link.
    pub fn can_share(&self, path: &str) -> io::Result<()> {
        let path = self.own(path, "Only your own files can have a link. Copy this from the server first.")?;
        self.storage.can_share(&path)
    }

    /// See `Storage::for_guest`.
    pub fn for_guest(&self, shared: &str, inside: &str) -> io::Result<String> {
        self.storage.for_guest(shared, inside)
    }

    pub fn list_for_guest(&self, shared: &str, inside: &str) -> io::Result<Listing> {
        self.storage.list_for_guest(shared, inside)
    }

    fn own(&self, path: &str, otherwise: &str) -> io::Result<String> {
        match self.find(path)? {
            Some(Place::Here(_, path)) => Ok(path),
            _ => Err(refuse(otherwise)),
        }
    }

    pub fn extract(&self, path: &str, password: Option<&str>, progress: &Arc<Progress>) -> io::Result<String> {
        let place = self.item(path)?;
        if let Place::Here(storage, path) = &place {
            return storage.extract(path, password, progress);
        }
        let room = self.make_room()?;
        let name = name_of(place.path());
        let here = Place::Here(room.storage.clone(), name.into());
        self.bring(&place, &here, false, progress)?;
        progress.next_stage();
        let made = room.storage.extract(name, password, progress)?;
        progress.next_stage();
        self.bring(&here.with(made.clone()), &place.with(join(parent_of(place.path()), &made)), true, progress)
    }

    pub fn compress(&self, pack: &Pack, to: &str, progress: &Arc<Progress>) -> io::Result<String> {
        let to = self.item(to)?;
        let room = self.make_room()?;
        let Some(pack) = self.gather(pack, &room, progress)? else {
            if let Place::Here(storage, to) = &to {
                return storage.compress(pack, to, progress);
            }
            self.storage.pack(pack, File::create(room.path.join(ARRIVING))?, progress)?;
            progress.next_stage();
            return self.bring(&Place::Here(room.storage.clone(), ARRIVING.into()), &to, true, progress);
        };
        let made = room.storage.compress(&pack, "archive", progress)?;
        progress.next_stage();
        self.bring(&Place::Here(room.storage.clone(), made), &to, true, progress)
    }

    pub fn pack(&self, pack: &Pack, file: File, progress: &Arc<Progress>) -> io::Result<()> {
        let room = self.make_room()?;
        match self.gather(pack, &room, progress)? {
            Some(pack) => room.storage.pack(&pack, file, progress),
            None => self.storage.pack(pack, file, progress),
        }
    }

    /// Brings everything that is to be packed into the room, when any of it is on a server.
    fn gather(&self, pack: &Pack, room: &Room, progress: &Progress) -> io::Result<Option<Pack>> {
        let places = pack.paths.iter().map(|path| self.find(path)).collect::<io::Result<Vec<_>>>()?;
        if places.iter().all(|place| matches!(place, Some(Place::Here(..)))) {
            return Ok(None);
        }
        let mut paths = Vec::new();
        for place in places {
            let place = place.ok_or_else(|| refuse("Choose items inside one of the servers."))?;
            let name = match &place {
                Place::There(server, path) if path.is_empty() => server.as_str(),
                place => name_of(place.path()),
            };
            let name = join("items", name);
            if paths.is_empty() {
                room.storage.create_folder("items")?;
            }
            paths.push(self.bring(&place, &Place::Here(room.storage.clone(), name), true, progress)?);
        }
        progress.next_stage();
        Ok(Some(Pack { paths, format: pack.format, subfolders: pack.subfolders, guest: None }))
    }
}

fn erase_there(link: &mut dyn crate::remote::Link, path: &str, entry: &Entry, depth: usize) -> io::Result<()> {
    if !entry.dir || entry.link {
        return link.remove_file(path);
    }
    if depth > DEEPEST {
        return Err(refuse(format!("“{path}” lies too deep. A folder here may lead back into itself.")));
    }
    for inner in link.list(path)? {
        erase_there(link, &join(path, &inner.name), &inner, depth + 1)?;
    }
    link.remove_folder(path)
}
