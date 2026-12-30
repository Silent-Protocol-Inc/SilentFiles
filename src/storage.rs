//! The only module that touches the served folder. Every path is resolved inside the root by cap-std, so `..`,
//! absolute paths and symlinks cannot reach anything outside it.
//!
//! Paths are relative to the root and use `/`; an empty path is the root. Every call blocks.

use std::{
    collections::{BTreeMap, HashSet, VecDeque},
    fs::File,
    io::{self, ErrorKind, Read},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant, UNIX_EPOCH},
};

use cap_std::{
    ambient_authority,
    fs::{Dir, DirEntry, Metadata, OpenOptions},
};
use serde::{Deserialize, Serialize};

use crate::{
    activity::Progress,
    archive,
    auth::random_hex,
    problem::{explain, problem, refuse},
};

pub mod rights;

const TRASH: &str = ".trash";
const MAX_RESULTS: usize = 200;
const MAX_VISITED: usize = 100_000;
/// An unfinished upload that nothing was written to for this long was left by a crash.
const ABANDONED: Duration = Duration::from_secs(25 * 60 * 60);
/// How long an upload in pieces waits to be continued. Shorter than `ABANDONED`, so the owner never meets a waiting one.
pub const KEPT_UPLOAD: Duration = Duration::from_secs(24 * 60 * 60);

// Limits for a search inside files
const MAX_TEXT: u64 = 4_000_000;
const SEARCH_TIME: Duration = Duration::from_secs(8);
const LONGEST_LINE: usize = 160;

/// How long the folders of a list are counted before an answer goes out, and how long a single one may take.
const WEIGH_TURN: Duration = Duration::from_millis(600);
const WEIGH_ONE: Duration = Duration::from_secs(8);

pub struct Storage {
    root: Dir,
    /// The same folder by name, only to ask how full its disk is.
    place: PathBuf,
    /// Where SilentFiles keeps its own secrets, when that is inside the served folder. It can't be reached.
    private: Option<PathBuf>,
    /// Held while checking that a name is free and then taking it, so two requests cannot both win.
    changes: Mutex<()>,
}

#[derive(Serialize)]
pub struct Entry {
    /// The file name; in search results, the whole path.
    pub name: String,
    pub dir: bool,
    pub size: u64,
    /// Milliseconds since 1970.
    pub modified: u64,
    /// Set for links on other servers.
    #[serde(skip)]
    pub link: bool,
    /// Changes with the content, like the one of an open file. Only known for items on this disk.
    #[serde(skip)]
    pub version: String,
}

impl Entry {
    fn new(name: String, meta: &Metadata) -> Self {
        Self {
            name,
            dir: meta.is_dir(),
            size: meta.len(),
            modified: (since_epoch(meta) / 1_000_000) as u64,
            link: false,
            version: version(meta),
        }
    }
}

#[derive(Serialize)]
pub struct Listing {
    #[serde(flatten)]
    pub entry: Entry,
    /// What a folder holds; absent for a file.
    pub entries: Option<Vec<Entry>>,
}

/// In bytes.
#[derive(Serialize)]
pub struct Space {
    pub free: u64,
    pub total: u64,
}

pub struct OpenFile {
    pub file: File,
    pub size: u64,
    pub version: String,
}

impl Storage {
    pub fn open(root: &Path) -> io::Result<Self> {
        Ok(Self {
            root: Dir::open_ambient_dir(root, ambient_authority())?,
            place: root.into(),
            private: None,
            changes: Mutex::new(()),
        })
    }

    /// Hides `data` when it lies inside the served folder, as it does for someone who serves the whole home folder.
    pub fn hide(mut self, data: &Path) -> io::Result<Self> {
        let (root, data) = (self.place.canonicalize()?, data.canonicalize()?);
        self.private = data.strip_prefix(root).ok().map(Path::to_owned);
        if self.private.as_ref().is_some_and(|private| private.as_os_str().is_empty()) {
            return Err(refuse("SILENTFILES_DATA can't be the served folder itself. Choose another folder."));
        }
        Ok(self)
    }

    /// Checks a path from the page, also where links in it lead.
    fn clean(&self, path: &str) -> io::Result<String> {
        let path = clean(path)?;
        if let Some(private) = &self.private {
            let real = Path::new(&path).ancestors().find_map(|part| self.root.canonicalize(part).ok());
            if real.is_some_and(|real| lies_in(&real, private)) || lies_in(Path::new(&path), private) {
                return Err(ErrorKind::NotFound.into());
            }
        }
        Ok(path)
    }

    /// Like `clean`, for items that leave their place.
    fn clean_to_move(&self, path: &str) -> io::Result<String> {
        let path = self.clean(path)?;
        if self.private.as_ref().is_some_and(|private| !path.is_empty() && lies_in(private, Path::new(&path))) {
            return Err(refuse(format!("“{path}” holds the data of SilentFiles itself, so it has to stay here.")));
        }
        Ok(path)
    }

    pub fn space(&self) -> io::Result<Space> {
        Ok(Space { free: fs4::available_space(&self.place)?, total: fs4::total_space(&self.place)? })
    }

    pub fn list(&self, path: &str) -> io::Result<Listing> {
        let path = self.clean(path)?;
        let meta = match self.root.metadata(or_root(&path)) {
            // The trash is made with the first deletion. Until then it is empty.
            Err(e) if path == TRASH && e.kind() == ErrorKind::NotFound => {
                let entry = Entry::new(TRASH.into(), &self.root.metadata(or_root(""))?);
                return Ok(Listing { entry, entries: Some(Vec::new()) });
            }
            meta => meta?,
        };
        let entry = Entry::new(name_of(&path).into(), &meta);
        if !entry.dir {
            return Ok(Listing { entry, entries: None });
        }
        let mut entries = Vec::new();
        for name in self.names(&path)? {
            // Follows symlinks inside the root; broken or escaping ones fail here and are left out.
            if let Ok(meta) = self.root.metadata(join(&path, &name)) {
                entries.push(Entry::new(name, &meta));
            }
        }
        Ok(Listing { entry, entries: Some(entries) })
    }

    pub fn stat(&self, path: &str) -> io::Result<Entry> {
        let path = self.clean(path)?;
        Ok(Entry::new(name_of(&path).into(), &self.root.metadata(or_root(&path))?))
    }

    pub fn set_modified(&self, path: &str, time: std::time::SystemTime) -> io::Result<()> {
        let path = self.clean(path)?;
        let meta = self.root.metadata(or_root(&path))?;
        if !meta.is_file() && !meta.is_dir() {
            return Err(ErrorKind::InvalidInput.into());
        }
        // Windows wants more rights for this than reading. The date is not worth a failed copy there.
        let done = self.root.open(or_root(&path)).and_then(|file| file.into_std().set_modified(time));
        if cfg!(windows) { Ok(()) } else { done }
    }

    pub fn is_link(&self, path: &str) -> bool {
        self.root.symlink_metadata(path).is_ok_and(|meta| meta.is_symlink())
    }

    pub fn read(&self, path: &str) -> io::Result<OpenFile> {
        let path = self.clean(path)?;
        // Checked before opening: opening a named pipe would block forever.
        if !self.root.metadata(or_root(&path))?.is_file() {
            return Err(ErrorKind::NotFound.into());
        }
        let file = self.root.open(path)?;
        let meta = file.metadata()?;
        Ok(OpenFile { file: file.into_std(), size: meta.len(), version: version(&meta) })
    }

    /// Starts writing a file next to its destination. Nothing changes there until `Upload::finish`.
    pub fn upload(self: &Arc<Self>, path: &str) -> io::Result<Upload> {
        let path = self.clean(path)?;
        if path.is_empty() || path == TRASH {
            return Err(ErrorKind::InvalidInput.into());
        }
        // Another save could swap the file while its path is resolved, which would look like a missing file.
        let _changes = self.changes.lock().unwrap();
        // Saving through a symlink replaces the file it points to, not the link.
        let target = self.root.canonicalize(&path).unwrap_or_else(|_| path.into());
        let temp = target.with_file_name(format!(".silentfiles-{}.part", random_hex(8)));
        let file = self.root.open_with(&temp, OpenOptions::new().write(true).create_new(true))?.into_std();
        Ok(Upload { storage: self.clone(), temp, target, file: Some(file) })
    }

    pub fn create_folder(&self, path: &str) -> io::Result<()> {
        self.root.create_dir(self.clean(path)?)
    }

    pub fn rename(&self, from: &str, to: &str) -> io::Result<()> {
        let (from, to) = (self.clean_to_move(from)?, self.clean(to)?);
        if from.is_empty() || to.is_empty() || from == TRASH || to == TRASH {
            return Err(refuse("The top folder and the trash can't be moved or renamed."));
        }
        if format!("{to}/").starts_with(&format!("{from}/")) {
            return Err(refuse("A folder can't be moved into itself."));
        }
        let _changes = self.changes.lock().unwrap();
        if self.root.metadata(or_root(parent_of(&to))).is_err() {
            return Err(problem(ErrorKind::NotFound, format!("The folder “{}” is no longer here.", parent_of(&to))));
        }
        self.rename_to_free(&from, &to)
    }

    /// Copies a file or a folder with everything in it. Returns where the copy is: a taken name gets a number.
    pub fn copy(&self, from: &str, to: &str, progress: &Progress) -> io::Result<String> {
        let (from, to) = (self.clean(from)?, self.clean(to)?);
        if from.is_empty() || to.is_empty() || from == TRASH || to == TRASH {
            return Err(refuse("The top folder and the trash can't be copied."));
        }
        if to.starts_with(&format!("{from}/")) {
            return Err(refuse("A folder can't be copied into itself."));
        }
        let staged = self.copy_beside(&from, &to, progress)?;
        self.settle(&staged.path, &to)
    }

    fn copy_beside(&self, from: &str, to: &str, progress: &Progress) -> io::Result<Staged<'_>> {
        let (bytes, files) = self.measure(from)?;
        progress.expect(bytes);
        progress.expect_files(files);
        let staged = self.stage(to)?;
        self.copy_into(from, &staged.path, progress)?;
        Ok(staged)
    }

    /// Moves to another disk, which `rename` can't do: copies everything, and only then removes the original.
    pub fn carry(&self, from: &str, to: &str, progress: &Progress) -> io::Result<String> {
        let (from, to) = (self.clean_to_move(from)?, self.clean(to)?);
        let staged = self.copy_beside(&from, &to, progress)?;
        {
            let _changes = self.changes.lock().unwrap();
            self.rename_to_free(&staged.path, &to)?;
        }
        let removed = if self.root.symlink_metadata(&from)?.is_dir() {
            self.root.remove_dir_all(&from)
        } else {
            self.root.remove_file(&from)
        };
        removed.map_err(|e| {
            let reason = explain(&e);
            problem(e.kind(), format!("Everything is at “{to}” now, but the original couldn't be removed. {reason}"))
        })?;
        Ok(to)
    }

    fn copy_into(&self, from: &str, to: &str, progress: &Progress) -> io::Result<()> {
        let kind = self.root.symlink_metadata(from)?.file_type();
        if kind.is_dir() {
            self.root.create_dir(to)?;
            let (names, all) = self.read_names(from)?;
            if !all {
                return Err(unreadable_name(from));
            }
            for name in names {
                self.copy_into(&join(from, &name), &join(to, &name), progress)?;
            }
            return Ok(());
        }
        // Links stay links, so a copied folder still points to the same places.
        #[cfg(unix)]
        if kind.is_symlink() {
            return self.root.symlink_contents(self.root.read_link_contents(from)?, to);
        }
        progress.begin_file(from);
        let mut source = self.open_normal(from)?;
        let mut target = self.root.create(to)?.into_std();
        progress.copy(&mut source, &mut target)?;
        let meta = source.metadata()?;
        target.set_permissions(meta.permissions())?;
        if let Ok(modified) = meta.modified() {
            // Only a nicety: some disks refuse old dates.
            let _ = target.set_modified(modified);
        }
        target.sync_all()?;
        progress.end_file();
        Ok(())
    }

    fn size_of(&self, path: &str) -> io::Result<u64> {
        Ok(self.measure(path)?.0)
    }

    /// The bytes and the number of files.
    fn measure(&self, path: &str) -> io::Result<(u64, u64)> {
        let meta = self.root.symlink_metadata(or_root(path))?;
        if !meta.is_dir() {
            return Ok((meta.len(), u64::from(meta.is_file())));
        }
        self.names(or_root(path))?.iter().try_fold((0, 0), |(bytes, files), name| {
            let (more, others) = self.measure(&join(path, name))?;
            Ok((bytes + more, files + others))
        })
    }

    /// Counts what is in each folder at `path`, from the name behind `after` on. Stops after a while and says where, so that
    /// a page can show the first ones soon.
    pub fn weigh(&self, path: &str, after: &str) -> io::Result<Weights> {
        let (path, started) = (self.clean(path)?, Instant::now());
        let mut names = self.names(or_root(&path))?;
        names.sort();
        let mut weights = Weights::default();
        for name in names.into_iter().filter(|name| name.as_str() > after) {
            let folder = join(&path, &name);
            if folder == TRASH || !self.root.symlink_metadata(&folder).is_ok_and(|meta| meta.is_dir()) {
                continue;
            }
            if started.elapsed() > WEIGH_TURN {
                weights.next = weights.folders.last_key_value().map(|(name, _)| name.clone());
                break;
            }
            weights.folders.insert(name, self.weigh_one(folder));
        }
        Ok(weights)
    }

    /// The bytes of all files below, and whether that is everything: a folder can be too large or closed to this program.
    fn weigh_one(&self, folder: String) -> (u64, bool) {
        let (mut bytes, mut all, started) = (0, true, Instant::now());
        let mut folders = vec![folder];
        while let Some(folder) = folders.pop() {
            if started.elapsed() > WEIGH_ONE {
                return (bytes, false);
            }
            let Ok(names) = self.names(&folder) else {
                all = false;
                continue;
            };
            for name in names {
                let path = join(&folder, &name);
                match self.root.symlink_metadata(&path) {
                    Ok(meta) if meta.is_dir() => folders.push(path),
                    Ok(meta) => bytes += meta.len(),
                    Err(_) => all = false,
                }
            }
        }
        (bytes, all)
    }

    /// Opening a named pipe would block forever, so only normal files are opened.
    fn open_normal(&self, path: &str) -> io::Result<File> {
        if !self.root.metadata(path)?.is_file() {
            return Err(refuse(format!("“{}” is not a normal file.", name_of(path))));
        }
        Ok(self.root.open(path)?.into_std())
    }

    /// Unpacks an archive next to itself. An archive with one item at its top becomes that item, any other archive a
    /// folder with the archive's name. Returns where it went.
    pub fn extract(&self, path: &str, password: Option<&str>, progress: &Arc<Progress>) -> io::Result<String> {
        let path = self.clean(path)?;
        let file = self.open_normal(&path)?;
        let name = name_of(&path);
        let staged = self.stage(&path)?;
        self.root.create_dir(&staged.path)?;
        let folder = self.root.open_dir(&staged.path)?;
        let mut sink = archive::Sink::new(folder, file.metadata()?.len(), progress.clone());
        archive::extract(file, name, password, &mut sink)?;
        sink.finish()?;
        let items = self.names(&staged.path)?;
        match items.as_slice() {
            [] => Err(refuse("This archive is empty.")),
            [only] => self.settle(&join(&staged.path, only), &join(parent_of(&path), only)),
            _ => {
                let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
                let stem = stem.strip_suffix(".tar").unwrap_or(stem);
                let stem = if stem.is_empty() { "Extracted" } else { stem };
                self.settle(&staged.path, &join(parent_of(&path), stem))
            }
        }
    }

    /// Packs items into a new archive. Returns where it went.
    pub fn compress(&self, pack: &Pack, to: &str, progress: &Arc<Progress>) -> io::Result<String> {
        let to = self.clean(to)?;
        if to.is_empty() {
            return Err(refuse("The archive needs a name."));
        }
        let staged = self.stage(&to)?;
        self.pack(pack, self.root.create(&staged.path)?.into_std(), progress)?;
        self.settle(&staged.path, &to)
    }

    /// Writes items as an archive into any open file.
    pub fn pack(&self, pack: &Pack, file: File, progress: &Arc<Progress>) -> io::Result<()> {
        let paths = pack.paths.iter().map(|path| self.clean(path)).collect::<io::Result<Vec<_>>>()?;
        if paths.is_empty() {
            return Err(refuse("There is nothing to pack."));
        }
        if pack.subfolders {
            progress.expect(paths.iter().map(|path| self.size_of(path)).sum::<io::Result<u64>>()?);
        }
        let mut packer = archive::Packer::new(file, pack.format, progress.clone())?;
        for path in &paths {
            let name = if path.is_empty() { "Files" } else { name_of(path) };
            self.pack_item(path, name, true, pack, &mut packer)?;
        }
        packer.finish()
    }

    /// `top` items are always packed; the folders in them only with `subfolders`.
    fn pack_item(
        &self,
        path: &str,
        name: &str,
        top: bool,
        pack: &Pack,
        packer: &mut archive::Packer,
    ) -> io::Result<()> {
        let meta = self.root.symlink_metadata(or_root(path))?;
        if meta.is_dir() {
            if path == TRASH || !(top || pack.subfolders) {
                return Ok(());
            }
            packer.add_folder(name, rights::mode_of(&meta))?;
            for inner in self.names(or_root(path))? {
                let path = join(path, &inner);
                let shown = |folder: &String| !inner.starts_with('.') && self.leads_into(folder, &path);
                if !pack.guest.as_ref().is_none_or(shown) {
                    continue;
                }
                self.pack_item(&path, &join(name, &inner), false, pack, packer)?;
            }
            return Ok(());
        }
        // A linked folder could lead in circles, and a broken link has nothing to pack.
        if !self.root.metadata(path).is_ok_and(|meta| meta.is_file()) || self.clean(path).is_err() {
            return Ok(());
        }
        let (root, path) = (self.root.try_clone()?, path.to_owned());
        packer.add_file(name, move || Ok(root.open(&path)?.into_std()))
    }

    /// A hidden name next to the destination for work in progress. What is left there at the end is removed.
    fn stage(&self, near: &str) -> io::Result<Staged<'_>> {
        let path = join(parent_of(near), &format!(".silentfiles-{}.part", random_hex(8)));
        Ok(Staged { storage: self, path })
    }

    /// Moves finished work to the wanted name, or the first free numbered one.
    fn settle(&self, from: &str, wanted: &str) -> io::Result<String> {
        let _changes = self.changes.lock().unwrap();
        let mut target = wanted.to_owned();
        for number in 2.. {
            match self.rename_to_free(from, &target) {
                Err(e) if e.kind() == ErrorKind::AlreadyExists => target = numbered(wanted, number),
                done => return done.map(|()| target),
            }
        }
        unreachable!("some name is always free")
    }

    /// Moves an item to the trash and returns where it went, so the move can be undone.
    pub fn trash(&self, path: &str) -> io::Result<String> {
        let path = self.clean_to_move(path)?;
        if path.is_empty() || path == TRASH {
            return Err(ErrorKind::InvalidInput.into());
        }
        let _changes = self.changes.lock().unwrap();
        match self.root.create_dir(TRASH) {
            Err(e) if e.kind() != ErrorKind::AlreadyExists => return Err(e),
            _ => {}
        }
        let name = name_of(&path);
        let mut target = join(TRASH, name);
        for copy in 2.. {
            match self.rename_to_free(&path, &target) {
                Err(e) if e.kind() == ErrorKind::AlreadyExists => target = join(TRASH, &format!("{copy} {name}")),
                done => return done.map(|()| target),
            }
        }
        unreachable!("some name is always free")
    }

    /// Deletes for good. The item leaves its place in one step, so a failure half-way never leaves half a folder there.
    pub fn delete(&self, path: &str) -> io::Result<()> {
        let path = self.clean(path)?;
        if path.strip_prefix(".trash/").is_some_and(|name| !name.contains('/')) {
            return self.delete_trashed(&path);
        }
        let trashed = self.trash(&path)?;
        self.delete_trashed(&trashed)
    }

    /// Only takes items directly inside the trash: a deeper path could pass through a symlink.
    fn delete_trashed(&self, path: &str) -> io::Result<()> {
        let path = self.clean(path)?;
        let direct = path.strip_prefix(".trash/").is_some_and(|name| !name.contains('/'));
        if !direct || !self.root.symlink_metadata(TRASH)?.is_dir() {
            return Err(ErrorKind::InvalidInput.into());
        }
        if self.root.symlink_metadata(&path)?.is_dir() {
            self.root.remove_dir_all(path)
        } else {
            self.root.remove_file(path)
        }
    }

    /// Finds names that contain `query` below `path`, nearest first. Does not enter symlinks or the trash.
    /// Also says whether a limit ended the search early.
    pub fn search(&self, path: &str, query: &str, wanted: &Wanted) -> io::Result<(Vec<Entry>, bool)> {
        let (query, fits) = (query.to_lowercase(), wanted.test());
        let (mut found, mut visited) = (Vec::new(), 0);
        let mut folders = VecDeque::from([self.clean(path)?]);
        while let Some(folder) = folders.pop_front() {
            // One unreadable folder should not hide the other results.
            let Ok(names) = self.names(&folder) else { continue };
            for name in names {
                visited += 1;
                if found.len() == MAX_RESULTS || visited > MAX_VISITED {
                    return Ok((found, true));
                }
                let path = join(&folder, &name);
                let Ok(meta) = self.root.symlink_metadata(&path) else { continue };
                if meta.is_dir() && path != TRASH {
                    folders.push_back(path.clone());
                }
                if name.to_lowercase().contains(&query) {
                    let entry = Entry::new(path, &meta);
                    if fits(&entry) {
                        found.push(entry);
                    }
                }
            }
        }
        Ok((found, false))
    }

    /// Finds text files with `query` in them below `path`, with the first line that has it. Leaves out links, the trash,
    /// what Git keeps for itself, and files over 4 MB.
    pub fn search_inside(&self, path: &str, query: &str, wanted: &Wanted) -> io::Result<Inside> {
        let (query, fits, started) = (query.to_lowercase(), wanted.test(), Instant::now());
        let mut found = Vec::new();
        if query.is_empty() {
            return Ok(Inside { found, all: true });
        }
        let mut folders = VecDeque::from([self.clean(path)?]);
        while let Some(folder) = folders.pop_front() {
            let Ok(names) = self.names(&folder) else { continue };
            for name in names {
                if found.len() == MAX_RESULTS || started.elapsed() > SEARCH_TIME {
                    return Ok(Inside { found, all: false });
                }
                let path = join(&folder, &name);
                let Ok(meta) = self.root.symlink_metadata(&path) else { continue };
                if meta.is_dir() {
                    if path != TRASH && name != ".git" {
                        folders.push_back(path);
                    }
                    continue;
                }
                let entry = Entry::new(path.clone(), &meta);
                if meta.is_file()
                    && meta.len() <= MAX_TEXT
                    && fits(&entry)
                    && let Some((line, text)) = self.root.open(&path).ok().and_then(|file| line_with(file, &query))
                {
                    found.push(Hit { entry, line, text });
                }
            }
        }
        Ok(Inside { found, all: true })
    }

    // Visitors with a share link

    pub fn can_share(&self, path: &str) -> io::Result<()> {
        let path = self.clean_to_move(path)?;
        if path.is_empty() {
            return Err(refuse("Share a folder in here, not everything."));
        }
        if path == TRASH || path.starts_with(&format!("{TRASH}/")) {
            return Err(refuse("This is in the trash. Restore it first."));
        }
        if self.is_link(&path) {
            return Err(refuse("This is a link to another place. Share that place itself."));
        }
        self.root.metadata(path).map(|_| ())
    }

    /// The path of an item for a visitor who may see only `shared` and what is inside it. Hidden names and links that
    /// lead out of it do not exist for them.
    pub fn for_guest(&self, shared: &str, inside: &str) -> io::Result<String> {
        let inside = clean(inside)?;
        let path = if inside.is_empty() { shared.to_owned() } else { join(shared, &inside) };
        if inside.split('/').any(|name| name.starts_with('.')) || !self.leads_into(shared, &path) {
            return Err(ErrorKind::NotFound.into());
        }
        Ok(path)
    }

    pub fn list_for_guest(&self, shared: &str, inside: &str) -> io::Result<Listing> {
        let mut listing = self.list(&self.for_guest(shared, inside)?)?;
        if let Some(entries) = &mut listing.entries {
            entries.retain(|entry| self.for_guest(shared, &join(inside, &entry.name)).is_ok());
        }
        Ok(listing)
    }

    /// Whether `path` is really inside `folder`, wherever links in it point.
    fn leads_into(&self, folder: &str, path: &str) -> bool {
        let real = |path: &str| self.root.canonicalize(path).ok();
        real(folder).is_some_and(|folder| real(path).is_some_and(|path| path.starts_with(folder)))
    }

    /// Fails when a folder holds something that another server can't take, so that a move never loses it.
    pub fn check_whole(&self, path: &str) -> io::Result<()> {
        self.clean_to_move(path)?;
        if !self.root.symlink_metadata(path)?.is_dir() {
            return Ok(());
        }
        let (names, all) = self.read_names(path)?;
        if !all {
            return Err(unreadable_name(path));
        }
        for name in names {
            let inner = join(path, &name);
            if self.is_link(&inner) {
                return Err(refuse(format!(
                    "“{inner}” is a link, which another server can't take. Copy the folder, then delete the original."
                )));
            }
            self.check_whole(&inner)?;
        }
        Ok(())
    }

    fn is_private(&self, path: &str) -> bool {
        self.private.as_ref().is_some_and(|private| lies_in(Path::new(path), private))
    }

    fn names(&self, path: &str) -> io::Result<Vec<String>> {
        Ok(self.read_names(path)?.0)
    }

    /// The names in a folder, and whether those are all of them.
    fn read_names(&self, path: &str) -> io::Result<(Vec<String>, bool)> {
        let (mut names, mut all) = (Vec::new(), true);
        for entry in self.root.read_dir(or_root(path))? {
            let entry = entry?;
            match entry.file_name().into_string() {
                // Abandoned uploads are listed, so the owner can delete them.
                Ok(name) if name.starts_with(".silentfiles-") && name.ends_with(".part") && !abandoned(&entry) => {}
                Ok(name) if self.is_private(&join(path, &name)) => {}
                Ok(name) => names.push(name),
                Err(_) => {
                    all = false;
                    tracing::warn!("skipped a name that is not UTF-8 in {path:?}");
                }
            }
        }
        Ok((names, all))
    }

    /// The caller holds `changes`.
    fn rename_to_free(&self, from: impl AsRef<Path>, to: impl AsRef<Path>) -> io::Result<()> {
        match self.root.symlink_metadata(&to) {
            Ok(_) => Err(ErrorKind::AlreadyExists.into()),
            Err(e) if e.kind() == ErrorKind::NotFound => self.root.rename(from, &self.root, to),
            Err(e) => Err(e),
        }
    }

    /// Makes a finished rename survive a power cut. Windows has no such call.
    fn sync_folder_of(&self, path: &Path) -> io::Result<()> {
        if cfg!(windows) {
            return Ok(());
        }
        let folder = path.parent().and_then(Path::to_str).unwrap_or_default();
        self.root.open(or_root(folder))?.sync_all()
    }
}

/// What goes into an archive.
#[derive(Deserialize)]
pub struct Pack {
    pub paths: Vec<String>,
    pub format: archive::Format,
    pub subfolders: bool,
    /// For a visitor with a link to this folder: leaves out hidden names and links that lead out of it.
    #[serde(skip)]
    pub guest: Option<String>,
}

/// Which files a search is for, next to their name. Without a value, any will do.
#[derive(Default, Deserialize)]
pub struct Wanted {
    /// Endings and whole names in small letters, with commas between them. After a `!`, all but those. `/` is a folder.
    #[serde(default)]
    types: String,
    /// The smallest and the largest size in bytes. Folders have none.
    above: Option<u64>,
    below: Option<u64>,
    /// The earliest and the latest change, in milliseconds since 1970.
    since: Option<u64>,
    until: Option<u64>,
}

impl Wanted {
    pub fn test(&self) -> impl Fn(&Entry) -> bool {
        let but = self.types.starts_with('!');
        let types: HashSet<&str> =
            self.types.trim_start_matches('!').split(',').filter(|one| !one.is_empty()).collect();
        let any_size = self.above.is_none() && self.below.is_none();
        let size = self.above.unwrap_or(0)..=self.below.unwrap_or(u64::MAX);
        let time = self.since.unwrap_or(0)..=self.until.unwrap_or(u64::MAX);
        move |entry| {
            let is_type = || {
                if entry.dir {
                    return types.contains("/");
                }
                let name = name_of(&entry.name).to_lowercase();
                let ending = name.rsplit('.').next().unwrap_or_default();
                (types.contains(ending) || types.contains(name.as_str())) != but
            };
            (types.is_empty() || is_type())
                && (any_size || !entry.dir && size.contains(&entry.size))
                && time.contains(&entry.modified)
        }
    }
}

/// What the folders inside a folder hold.
#[derive(Default, Serialize)]
pub struct Weights {
    /// By name: the bytes, and whether everything was counted.
    pub folders: BTreeMap<String, (u64, bool)>,
    /// Where to go on, when there are more.
    pub next: Option<String>,
}

/// Files that contain a text.
#[derive(Serialize)]
pub struct Inside {
    pub found: Vec<Hit>,
    /// False when a limit ended the search early.
    pub all: bool,
}

#[derive(Serialize)]
pub struct Hit {
    #[serde(flatten)]
    entry: Entry,
    /// The first line with the text, counted from 1.
    line: usize,
    text: String,
}

struct Staged<'a> {
    storage: &'a Storage,
    path: String,
}

impl Drop for Staged<'_> {
    fn drop(&mut self) {
        // Usually nothing is left, because the work was moved to its place.
        let root = &self.storage.root;
        let _ = match root.symlink_metadata(&self.path) {
            Ok(meta) if meta.is_dir() => root.remove_dir_all(&self.path),
            Ok(_) => root.remove_file(&self.path),
            Err(_) => Ok(()),
        };
    }
}

/// A file being written. Dropping it unfinished, as when the browser disconnects, removes what was written.
pub struct Upload {
    storage: Arc<Storage>,
    temp: PathBuf,
    target: PathBuf,
    file: Option<File>,
}

impl Upload {
    /// The file to write to. Can be taken once.
    pub fn take_file(&mut self) -> File {
        self.file.take().expect("taken once")
    }

    /// Puts the file in place and returns its version. With `replaces`, the destination must still have that
    /// version; without it, the destination must not exist. Otherwise fails with `AlreadyExists`.
    pub fn finish(self, replaces: Option<&str>) -> io::Result<String> {
        let root = &self.storage.root;
        let _changes = self.storage.changes.lock().unwrap();
        if let Some(expected) = replaces {
            let current = root.metadata(&self.target)?;
            if version(&current) != expected {
                return Err(ErrorKind::AlreadyExists.into());
            }
            root.set_permissions(&self.temp, current.permissions())?;
            root.rename(&self.temp, root, &self.target)?;
        } else {
            self.storage.rename_to_free(&self.temp, &self.target)?;
        }
        self.storage.sync_folder_of(&self.target)?;
        Ok(version(&root.metadata(&self.target)?))
    }
}

impl Drop for Upload {
    fn drop(&mut self) {
        // Fails when `finish` already moved the file, which is fine.
        let _ = self.storage.root.remove_file(&self.temp);
    }
}

/// Compares names as the disk does: Windows and macOS see no difference between `A` and `a`.
fn lies_in(path: &Path, folder: &Path) -> bool {
    if cfg!(any(windows, target_vendor = "apple")) {
        let lower = |path: &Path| PathBuf::from(path.to_string_lossy().to_lowercase());
        return lower(path).starts_with(lower(folder));
    }
    path.starts_with(folder)
}

pub fn clean(path: &str) -> io::Result<String> {
    let parts: Vec<&str> = path.split('/').filter(|part| !part.is_empty()).collect();
    let odd = |part: &&str| matches!(*part, "." | "..") || (cfg!(windows) && part.contains(['\\', ':']));
    if parts.iter().any(odd) {
        return Err(refuse("Names can't be “.” or “..”, and on Windows can't hold “\\” or “:”."));
    }
    Ok(parts.join("/"))
}

/// The first line that contains `query`, which is in lower case. `None` also for files that are not text.
fn line_with(file: cap_std::fs::File, query: &str) -> Option<(usize, String)> {
    let mut bytes = Vec::new();
    file.take(MAX_TEXT).read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8(bytes).ok().filter(|text| !text.contains('\0'))?;
    let (at, line) = text.lines().enumerate().find(|(_, line)| line.to_lowercase().contains(query))?;
    // Of a long line, the part around the text.
    let before = line.to_lowercase().find(query).map_or(0, |found| line.to_lowercase()[..found].chars().count());
    let part: String = line.chars().skip(before.saturating_sub(40)).take(LONGEST_LINE).collect();
    Some((at + 1, part.trim().into()))
}

fn or_root(path: &str) -> &str {
    if path.is_empty() { "." } else { path }
}

pub fn join(folder: &str, name: &str) -> String {
    if folder.is_empty() { name.into() } else { format!("{folder}/{name}") }
}

pub fn parent_of(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(parent, _)| parent)
}

/// `photo.png` becomes `photo (2).png`.
pub fn numbered(path: &str, number: usize) -> String {
    let name = name_of(path);
    let dot = name.rfind('.').filter(|at| *at > 0).unwrap_or(name.len());
    let dot = name[..dot].strip_suffix(".tar").map_or(dot, str::len);
    join(parent_of(path), &format!("{} ({number}){}", &name[..dot], &name[dot..]))
}

pub fn name_of(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn abandoned(entry: &DirEntry) -> bool {
    let modified = entry.metadata().and_then(|meta| meta.modified()).map(|time| time.into_std());
    modified.is_ok_and(|time| time.elapsed().is_ok_and(|age| age > ABANDONED))
}

fn since_epoch(meta: &Metadata) -> u128 {
    let modified = meta.modified().ok().and_then(|time| time.into_std().duration_since(UNIX_EPOCH).ok());
    modified.map_or(0, |since| since.as_nanos())
}

/// Changes whenever the file does. Every save makes a new file, so on Unix its number tells apart two saves of the
/// same length within one tick of the clock.
fn version(meta: &Metadata) -> String {
    #[cfg(unix)]
    let file = cap_std::fs::MetadataExt::ino(meta);
    #[cfg(not(unix))]
    let file = 0;
    format!("\"{:x}-{:x}-{file:x}\"", since_epoch(meta), meta.len())
}

fn unreadable_name(folder: &str) -> io::Error {
    refuse(format!("“{folder}” holds a name that can't be read, so not everything in it can be copied."))
}

#[cfg(test)]
mod tests {
    use std::{fs, time::SystemTime};

    use super::*;

    #[test]
    fn moving_to_another_disk_keeps_everything_and_removes_the_original() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(tmp.path().join("a/deep")).unwrap();
        std::fs::write(tmp.path().join("a/deep/x"), "x").unwrap();
        std::fs::write(tmp.path().join("taken"), "").unwrap();
        let storage = Storage::open(tmp.path()).unwrap();
        assert!(storage.carry("a", "taken", &Progress::default()).is_err());
        assert!(tmp.path().join("a/deep/x").exists());
        assert_eq!(storage.carry("a", "b", &Progress::default()).unwrap(), "b");
        assert_eq!(std::fs::read(tmp.path().join("b/deep/x")).unwrap(), b"x");
        assert!(!tmp.path().join("a").exists());
    }

    #[cfg(unix)]
    #[test]
    fn the_own_data_folder_is_out_of_reach() {
        use std::os::unix::fs::symlink;
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path().join("state/silentfiles");
        fs::create_dir_all(&data).unwrap();
        fs::write(data.join("account.json"), "secret").unwrap();
        symlink("state/silentfiles", tmp.path().join("folder")).unwrap();
        symlink("state/silentfiles/account.json", tmp.path().join("file")).unwrap();
        assert!(Storage::open(&data).unwrap().hide(&data).is_err());
        let storage = Arc::new(Storage::open(tmp.path()).unwrap().hide(&data).unwrap());
        for path in ["state/silentfiles", "state/silentfiles/account.json", "folder", "folder/account.json", "file"] {
            assert!(storage.list(path).is_err() && storage.read(path).is_err(), "{path}");
            assert!(storage.upload(path).is_err() && storage.delete(path).is_err(), "{path}");
            assert!(storage.upload(&format!("{path}/new")).is_err(), "{path}");
        }
        for path in ["state", "state/silentfiles"] {
            assert!(storage.rename(path, "away").is_err() && storage.trash(path).is_err(), "{path}");
            assert!(storage.carry(path, "away", &Progress::default()).is_err(), "{path}");
        }
        assert!(storage.list("state").unwrap().entries.unwrap().is_empty());
        assert!(storage.search("", "account", &Wanted::default()).unwrap().0.is_empty());
        storage.copy("state", "copied", &Progress::default()).unwrap();
        assert_eq!(fs::read_dir(tmp.path().join("copied")).unwrap().count(), 0);
        assert_eq!(fs::read(data.join("account.json")).unwrap(), b"secret");
        storage.upload("state/other").unwrap().finish(None).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn a_move_never_loses_what_it_cannot_take() {
        use std::os::unix::{ffi::OsStrExt, fs::symlink};
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir_all(tmp.path().join("a/deep")).unwrap();
        fs::write(tmp.path().join("a/deep").join(std::ffi::OsStr::from_bytes(b"old\xff")), "x").unwrap();
        fs::create_dir(tmp.path().join("b")).unwrap();
        symlink("nowhere", tmp.path().join("b/link")).unwrap();
        let storage = Storage::open(tmp.path()).unwrap();
        assert!(storage.carry("a", "c", &Progress::default()).is_err());
        assert_eq!(fs::read_dir(tmp.path().join("a/deep")).unwrap().count(), 1);
        assert!(!tmp.path().join("c").exists());
        assert!(storage.check_whole("a").is_err() && storage.check_whole("b").is_err());
        storage.check_whole("b/link").unwrap();
    }

    #[test]
    fn uploads_left_by_a_crash_show_up_later() {
        let folder = tempfile::tempdir().unwrap();
        let storage = Storage::open(folder.path()).unwrap();
        let left = fs::File::create(folder.path().join(".silentfiles-1.part")).unwrap();
        assert!(storage.names("").unwrap().is_empty());
        left.set_modified(SystemTime::now() - ABANDONED - Duration::from_secs(1)).unwrap();
        assert_eq!(storage.names("").unwrap(), [".silentfiles-1.part"]);
    }

    #[test]
    fn nothing_can_take_the_place_of_the_trash() {
        let folder = tempfile::tempdir().unwrap();
        let storage = Arc::new(Storage::open(folder.path()).unwrap());
        storage.create_folder("a").unwrap();
        assert_eq!(storage.list(TRASH).unwrap().entries.unwrap().len(), 0, "empty before the first deletion");
        assert!(storage.rename("a", TRASH).is_err());
        assert!(storage.upload(TRASH).is_err());
    }
}
