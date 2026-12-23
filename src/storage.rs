//! The only module that touches the served folder. Every path is resolved inside the root by cap-std, so `..`,
//! absolute paths and symlinks cannot reach anything outside it.
//!
//! Paths are relative to the root and use `/`; an empty path is the root. Every call blocks.

use std::{
    collections::VecDeque,
    fs::File,
    io::{self, ErrorKind},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, UNIX_EPOCH},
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

const TRASH: &str = ".trash";
const MAX_RESULTS: usize = 200;
const MAX_VISITED: usize = 100_000;
/// An unfinished upload that nothing was written to for this long was left by a crash.
const ABANDONED: Duration = Duration::from_secs(60 * 60);

pub struct Storage {
    root: Dir,
    /// The same folder by name, only to ask how full its disk is.
    place: PathBuf,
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
}

impl Entry {
    fn new(name: String, meta: &Metadata) -> Self {
        Self {
            name,
            dir: meta.is_dir(),
            size: meta.len(),
            modified: (since_epoch(meta) / 1_000_000) as u64,
            link: false,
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
    free: u64,
    total: u64,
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
            changes: Mutex::new(()),
        })
    }

    pub fn space(&self) -> io::Result<Space> {
        Ok(Space { free: fs4::available_space(&self.place)?, total: fs4::total_space(&self.place)? })
    }

    pub fn list(&self, path: &str) -> io::Result<Listing> {
        let path = clean(path)?;
        let meta = self.root.metadata(or_root(&path))?;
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
        let path = clean(path)?;
        Ok(Entry::new(name_of(&path).into(), &self.root.metadata(or_root(&path))?))
    }

    pub fn is_link(&self, path: &str) -> bool {
        self.root.symlink_metadata(path).is_ok_and(|meta| meta.is_symlink())
    }

    pub fn read(&self, path: &str) -> io::Result<OpenFile> {
        let path = clean(path)?;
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
        let path = clean(path)?;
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
        self.root.create_dir(clean(path)?)
    }

    pub fn rename(&self, from: &str, to: &str) -> io::Result<()> {
        let (from, to) = (clean(from)?, clean(to)?);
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
        let (from, to) = (clean(from)?, clean(to)?);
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
        let (from, to) = (clean(from)?, clean(to)?);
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
            for name in self.names(from)? {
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
        let path = clean(path)?;
        let file = self.open_normal(&path)?;
        let name = name_of(&path);
        let staged = self.stage(&path)?;
        self.root.create_dir(&staged.path)?;
        let folder = self.root.open_dir(&staged.path)?;
        let mut sink = archive::Sink::new(folder, file.metadata()?.len(), progress.clone());
        archive::extract(file, name, password, &mut sink)?;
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
        let to = clean(to)?;
        if to.is_empty() {
            return Err(refuse("The archive needs a name."));
        }
        let staged = self.stage(&to)?;
        self.pack(pack, self.root.create(&staged.path)?.into_std(), progress)?;
        self.settle(&staged.path, &to)
    }

    /// Writes items as an archive into any open file.
    pub fn pack(&self, pack: &Pack, file: File, progress: &Arc<Progress>) -> io::Result<()> {
        let paths = pack.paths.iter().map(|path| clean(path)).collect::<io::Result<Vec<_>>>()?;
        if paths.is_empty() {
            return Err(refuse("There is nothing to pack."));
        }
        if pack.subfolders {
            progress.expect(paths.iter().map(|path| self.size_of(path)).sum::<io::Result<u64>>()?);
        }
        let mut packer = archive::Packer::new(file, pack.format, progress.clone())?;
        for path in &paths {
            let name = if path.is_empty() { "Files" } else { name_of(path) };
            self.pack_item(path, name, true, pack.subfolders, &mut packer)?;
        }
        packer.finish()
    }

    /// `top` items are always packed; the folders in them only with `subfolders`.
    fn pack_item(
        &self,
        path: &str,
        name: &str,
        top: bool,
        subfolders: bool,
        packer: &mut archive::Packer,
    ) -> io::Result<()> {
        let kind = self.root.symlink_metadata(or_root(path))?.file_type();
        if kind.is_dir() {
            if path == TRASH || !(top || subfolders) {
                return Ok(());
            }
            packer.add_folder(name)?;
            for inner in self.names(or_root(path))? {
                self.pack_item(&join(path, &inner), &join(name, &inner), false, subfolders, packer)?;
            }
            return Ok(());
        }
        // A linked folder could lead in circles, and a broken link has nothing to pack.
        if !self.root.metadata(path).is_ok_and(|meta| meta.is_file()) {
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
        let path = clean(path)?;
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
        let path = clean(path)?;
        if path.strip_prefix(".trash/").is_some_and(|name| !name.contains('/')) {
            return self.delete_trashed(&path);
        }
        let trashed = self.trash(&path)?;
        self.delete_trashed(&trashed)
    }

    /// Only takes items directly inside the trash: a deeper path could pass through a symlink.
    fn delete_trashed(&self, path: &str) -> io::Result<()> {
        let path = clean(path)?;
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
    pub fn search(&self, path: &str, query: &str) -> io::Result<Vec<Entry>> {
        let query = query.to_lowercase();
        let (mut found, mut visited) = (Vec::new(), 0);
        let mut folders = VecDeque::from([clean(path)?]);
        while let Some(folder) = folders.pop_front() {
            // One unreadable folder should not hide the other results.
            let Ok(names) = self.names(&folder) else { continue };
            for name in names {
                visited += 1;
                if found.len() == MAX_RESULTS || visited > MAX_VISITED {
                    return Ok(found);
                }
                let path = join(&folder, &name);
                let Ok(meta) = self.root.symlink_metadata(&path) else { continue };
                if meta.is_dir() && path != TRASH {
                    folders.push_back(path.clone());
                }
                if name.to_lowercase().contains(&query) {
                    found.push(Entry::new(path, &meta));
                }
            }
        }
        Ok(found)
    }

    fn names(&self, path: &str) -> io::Result<Vec<String>> {
        let mut names = Vec::new();
        for entry in self.root.read_dir(or_root(path))? {
            let entry = entry?;
            match entry.file_name().into_string() {
                // Abandoned uploads are listed, so the owner can delete them.
                Ok(name) if name.starts_with(".silentfiles-") && name.ends_with(".part") && !abandoned(&entry) => {}
                Ok(name) => names.push(name),
                Err(_) => tracing::warn!("skipped a name that is not UTF-8 in {path:?}"),
            }
        }
        Ok(names)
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

pub fn clean(path: &str) -> io::Result<String> {
    let parts: Vec<&str> = path.split('/').filter(|part| !part.is_empty()).collect();
    let odd = |part: &&str| matches!(*part, "." | "..") || (cfg!(windows) && part.contains(['\\', ':']));
    if parts.iter().any(odd) {
        return Err(refuse("Names can't be “.” or “..”, and on Windows can't hold “\\” or “:”."));
    }
    Ok(parts.join("/"))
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
        assert!(storage.rename("a", TRASH).is_err());
        assert!(storage.upload(TRASH).is_err());
    }
}
