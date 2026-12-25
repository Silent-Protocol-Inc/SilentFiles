//! What an item is, how much is in it, and who may open it. Links are never followed from a folder, so nothing outside
//! of it changes.

use std::{fs, io, path::Path};

use cap_std::fs::Metadata;
use serde::{Deserialize, Serialize};

use super::{Entry, Storage, join, name_of, or_root};
use crate::{activity::Progress, problem::problem};

const EXAMPLES: usize = 5;

/// Who may open an item, as far as its disk or server tells.
#[derive(Serialize, Default)]
pub struct Rights {
    /// Read, write and open (4, 2 and 1) for the owner, the group and everyone else.
    pub mode: Option<u32>,
    pub owner: Option<String>,
    pub group: Option<String>,
    /// Whether SilentFiles can change them.
    pub mine: bool,
}

#[derive(Serialize)]
pub struct Details {
    #[serde(flatten)]
    pub entry: Entry,
    #[serde(flatten)]
    pub rights: Rights,
    /// Only when it was asked for. Never for other servers: that would mean asking for every folder.
    pub inside: Option<Inside>,
}

/// What a folder holds, with everything in its folders.
#[derive(Serialize, Default)]
pub struct Inside {
    pub files: u64,
    pub folders: u64,
    /// The largest items directly in it, the largest first.
    pub largest: Vec<Entry>,
    /// Folders that could not be opened. What they hold is not counted.
    pub closed: u64,
}

/// What is wrong in the served folder.
#[derive(Serialize, Default)]
pub struct Checkup {
    pub items: u64,
    /// Items of somebody else than the owner of the served folder.
    pub foreign: u64,
    /// Items that their own owner can't open.
    pub locked: u64,
    /// Items that every user of this computer can change.
    pub open: u64,
    /// Folders that could not be looked into.
    pub closed: u64,
    pub examples: Vec<String>,
    /// The owner of the served folder.
    pub owner: Option<String>,
    /// Only the administrator of a computer may give files to another user.
    pub can_give: bool,
    /// What an administrator can run instead.
    pub command: Option<String>,
}

/// Which of them to repair.
#[derive(Deserialize, Clone, Copy)]
pub struct Repair {
    foreign: bool,
    locked: bool,
    open: bool,
}

struct Fault {
    foreign: bool,
    locked: bool,
    open: bool,
}

impl Storage {
    pub fn details(&self, path: &str, count: bool) -> io::Result<Details> {
        let path = self.clean(path)?;
        let meta = self.root.metadata(or_root(&path))?;
        let mut entry = Entry::new(name_of(&path).into(), &meta);
        let mut inside = None;
        if entry.dir && count {
            let mut found = Inside::default();
            entry.size = 0;
            for name in self.names(&path)? {
                let inner = join(&path, &name);
                let Ok(meta) = self.root.symlink_metadata(&inner) else { continue };
                let mut item = Entry::new(name, &meta);
                item.size = 0;
                found.closed += self.walk(&inner, &mut |_, meta| {
                    if meta.is_dir() {
                        found.folders += 1;
                    } else if meta.is_file() {
                        found.files += 1;
                        item.size += meta.len();
                    }
                    Ok(())
                })?;
                entry.size += item.size;
                found.largest.push(item);
            }
            found.largest.sort_by(|a, b| b.size.cmp(&a.size).then_with(|| a.name.cmp(&b.name)));
            found.largest.truncate(EXAMPLES);
            found.largest.retain(|item| item.size > 0);
            inside = Some(found);
        }
        Ok(Details { entry, rights: rights_of(&meta), inside })
    }

    /// Shows an item and everything in it to `visit`, a folder before what it holds. Returns how many folders stayed
    /// closed. A link is not followed and not shown.
    fn walk(&self, top: &str, visit: &mut dyn FnMut(&str, &Metadata) -> io::Result<()>) -> io::Result<u64> {
        let mut closed = 0;
        let mut waiting = vec![top.to_owned()];
        while let Some(path) = waiting.pop() {
            // What is gone by now needs nothing.
            let Ok(meta) = self.root.symlink_metadata(or_root(&path)) else { continue };
            if meta.is_symlink() {
                continue;
            }
            visit(&path, &meta)?;
            if meta.is_dir() {
                match self.names(&path) {
                    Ok(names) => waiting.extend(names.iter().map(|name| join(&path, name))),
                    Err(_) => closed += 1,
                }
            }
        }
        Ok(closed)
    }

    /// Sets the permissions of an item. With `inside`, everything in a folder gets them too, except that a file which
    /// was no program doesn't become one.
    pub fn set_rights(&self, path: &str, mode: u32, inside: bool, progress: &Progress) -> io::Result<()> {
        let mut path = self.clean(path)?;
        if self.is_link(or_root(&path)) {
            let real = self.root.canonicalize(&path)?;
            path = self.clean(&real.to_string_lossy())?;
        }
        if !inside {
            return set_mode(self, &path, &self.root.metadata(or_root(&path))?, mode);
        }
        let mut refused = Refused::default();
        // Folders are closed at the end, or the way into them would be gone.
        let mut folders = Vec::new();
        let closed = self.walk(&path, &mut |path, meta| {
            progress.add(0)?;
            progress.end_file();
            if meta.is_dir() {
                if mode_of(meta) & 0o700 != 0o700 {
                    let _ = set_mode(self, path, meta, mode_of(meta) | 0o700);
                }
                folders.push(path.to_owned());
            } else {
                refused.note(path, set_mode(self, path, meta, for_file(mode, mode_of(meta))));
            }
            Ok(())
        })?;
        for path in folders.iter().rev() {
            let done = self.root.symlink_metadata(or_root(path)).and_then(|meta| set_mode(self, path, &meta, mode));
            refused.note(path, done);
        }
        refused.result(closed)
    }

    /// Looks for everything that `repair` could put right. Changes nothing.
    pub fn check_up(&self) -> io::Result<Checkup> {
        let home = self.root.metadata(or_root(""))?;
        let mut found = Checkup { owner: rights_of(&home).owner, can_give: is_admin(), ..Checkup::default() };
        found.closed = self.walk("", &mut |path, meta| {
            let Fault { foreign, locked, open } = fault(meta, &home);
            found.items += 1;
            found.foreign += u64::from(foreign);
            found.locked += u64::from(locked);
            found.open += u64::from(open);
            if (foreign || locked || open) && found.examples.len() < EXAMPLES {
                found.examples.push(path.to_owned());
            }
            Ok(())
        })?;
        if found.foreign > 0 && !found.can_give {
            found.command = give_command(&home, &self.place);
        }
        Ok(found)
    }

    /// Gives everything back to the owner of the served folder, opens what its owner can't open, and takes the right
    /// to change things from everyone else. It never lets anybody else see more than before.
    pub fn repair(&self, what: Repair, progress: &Progress) -> io::Result<()> {
        let home = self.root.metadata(or_root(""))?;
        let mut refused = Refused::default();
        let closed = self.walk("", &mut |path, meta| {
            progress.add(0)?;
            progress.end_file();
            let fault = fault(meta, &home);
            if what.foreign && fault.foreign {
                refused.note(path, give(self, path, meta, &home));
            }
            let before = mode_of(meta);
            let mut mode = before;
            if what.locked && fault.locked {
                mode |= if meta.is_dir() { 0o700 } else { 0o600 };
            }
            if what.open && fault.open {
                mode &= !0o002;
            }
            if mode != before {
                refused.note(path, set_mode(self, path, meta, mode));
            }
            Ok(())
        })?;
        refused.result(closed)
    }
}

/// The permissions a file gets when its folder gets `mode`: only what was a program stays one.
pub fn for_file(mode: u32, before: u32) -> u32 {
    if before & 0o111 == 0 { mode & 0o666 } else { mode }
}

/// Counts what could not be changed, and goes on with the rest.
#[derive(Default)]
pub struct Refused {
    count: u64,
    first: Option<(String, io::Error)>,
}

impl Refused {
    pub fn note(&mut self, path: &str, done: io::Result<()>) {
        if let Err(e) = done {
            self.count += 1;
            self.first.get_or_insert_with(|| (path.to_owned(), e));
        }
    }

    pub fn result(self, closed: u64) -> io::Result<()> {
        let Some((path, e)) = self.first else {
            return if closed == 0 {
                Ok(())
            } else {
                let folders = if closed == 1 { "1 folder" } else { &format!("{closed} folders") };
                Err(problem(
                    io::ErrorKind::PermissionDenied,
                    format!("{folders} could not be opened. The rest is done."),
                ))
            };
        };
        let what = if self.count == 1 { "1 item".into() } else { format!("{} items", self.count) };
        let why = crate::problem::explain(&e);
        Err(problem(e.kind(), format!("{what} could not be changed, the rest is done. “{path}”: {why}")))
    }
}

#[cfg(unix)]
mod unix {
    use std::os::unix::fs::{MetadataExt as _, fchown};

    use cap_std::fs::{MetadataExt, Permissions, PermissionsExt};
    use rustix::fs::{AtFlags, Mode, RawMode, chmodat};

    use super::*;

    pub fn mode_of(meta: &Metadata) -> u32 {
        MetadataExt::mode(meta) & 0o777
    }

    /// The user SilentFiles runs as. Only Linux tells it without asking the C library.
    fn me() -> Option<u32> {
        fs::metadata("/proc/self").ok().map(|meta| meta.uid())
    }

    pub fn is_admin() -> bool {
        me() == Some(0)
    }

    pub fn rights_of(meta: &Metadata) -> Rights {
        let (uid, gid) = (MetadataExt::uid(meta), MetadataExt::gid(meta));
        Rights {
            mode: Some(mode_of(meta)),
            owner: Some(name_in("/etc/passwd", uid)),
            group: Some(name_in("/etc/group", gid)),
            mine: me().is_none_or(|me| me == 0 || me == uid),
        }
    }

    /// Both lists have the name first and the number third.
    fn name_in(list: &str, id: u32) -> String {
        let id = id.to_string();
        let list = fs::read_to_string(list).unwrap_or_default();
        let name = list.lines().find_map(|line| {
            let mut parts = line.split(':');
            let name = parts.next()?;
            (parts.nth(1) == Some(&id)).then(|| name.to_owned())
        });
        name.unwrap_or(id)
    }

    pub fn fault(meta: &Metadata, home: &Metadata) -> Fault {
        let needed = if meta.is_dir() { 0o700 } else { 0o400 };
        let mode = MetadataExt::mode(meta);
        Fault {
            foreign: MetadataExt::uid(meta) != MetadataExt::uid(home),
            locked: mode & needed != needed,
            // In a shared folder like /tmp, everyone can add but only change what is theirs.
            open: mode & 0o002 != 0 && mode & 0o1000 == 0,
        }
    }

    pub fn set_mode(storage: &Storage, path: &str, meta: &Metadata, mode: u32) -> io::Result<()> {
        // The special bits, such as the one that hands a folder's group on, stay as they are.
        let special = MetadataExt::mode(meta) & 0o7000;
        let mode = special | mode & 0o777;
        match storage.root.set_permissions(or_root(path), Permissions::from_mode(mode)) {
            Err(e) if e.kind() == io::ErrorKind::Unsupported => set_locked(storage, path, mode).map_err(|_| e),
            done => done,
        }
    }

    /// On macOS, `set_permissions` has to open the item first, which fails for one that is locked. So the folder around
    /// it is opened. A link that took the item's place is not followed.
    fn set_locked(storage: &Storage, path: &str, mode: u32) -> io::Result<()> {
        let path = Path::new(path);
        let name = path.file_name().ok_or(io::ErrorKind::InvalidInput)?;
        let around = path.parent().and_then(Path::to_str).unwrap_or_default();
        let around = storage.root.open_dir(or_root(around))?;
        Ok(chmodat(around, name, Mode::from_bits_truncate(mode as RawMode), AtFlags::SYMLINK_NOFOLLOW)?)
    }

    pub fn give(storage: &Storage, path: &str, meta: &Metadata, home: &Metadata) -> io::Result<()> {
        let item = if meta.is_dir() {
            storage.root.open_dir(or_root(path))?.into_std_file()
        } else {
            storage.open_normal(path)?
        };
        fchown(item, Some(MetadataExt::uid(home)), Some(MetadataExt::gid(home)))
    }

    pub fn give_command(home: &Metadata, place: &Path) -> Option<String> {
        let place = place.canonicalize().ok()?.to_string_lossy().replace('\'', r"'\''");
        Some(format!("sudo chown -Rh {}:{} '{place}'", MetadataExt::uid(home), MetadataExt::gid(home)))
    }
}
#[cfg(unix)]
pub use unix::mode_of;
#[cfg(unix)]
use unix::*;

/// Windows has no such permissions, so nothing is wrong there and nothing can be set.
#[cfg(not(unix))]
mod elsewhere {
    use super::*;

    pub fn mode_of(_: &Metadata) -> u32 {
        0o700
    }
    pub fn is_admin() -> bool {
        false
    }
    pub fn rights_of(_: &Metadata) -> Rights {
        Rights::default()
    }
    pub fn fault(_: &Metadata, _: &Metadata) -> Fault {
        Fault { foreign: false, locked: false, open: false }
    }
    pub fn set_mode(_: &Storage, _: &str, _: &Metadata, _: u32) -> io::Result<()> {
        Err(problem(io::ErrorKind::Unsupported, "On Windows, change permissions in the properties of the file."))
    }
    pub fn give(storage: &Storage, path: &str, meta: &Metadata, _: &Metadata) -> io::Result<()> {
        set_mode(storage, path, meta, 0)
    }
    pub fn give_command(_: &Metadata, _: &Path) -> Option<String> {
        None
    }
}
#[cfg(not(unix))]
pub use elsewhere::mode_of;
#[cfg(not(unix))]
use elsewhere::*;

#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::fs::{PermissionsExt, symlink};

    use super::*;

    #[test]
    fn repairing_opens_what_is_locked_and_never_leaves_the_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let (home, outside) = (tmp.path().join("home"), tmp.path().join("outside.txt"));
        let set = |path: &Path, mode| fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
        let mode = |path: &str| fs::metadata(home.join(path)).unwrap().permissions().mode() & 0o7777;
        fs::create_dir_all(home.join("locked/deep")).unwrap();
        for (name, bits) in [("locked/deep/a.txt", 0o666), ("run.sh", 0o777), ("key", 0o600), ("shut.txt", 0o040)] {
            fs::write(home.join(name), "x").unwrap();
            set(&home.join(name), bits);
        }
        fs::write(&outside, "x").unwrap();
        set(&outside, 0o666);
        symlink(&outside, home.join("way-out")).unwrap();
        set(&home.join("locked"), 0o055);
        set(&home, 0o755);

        let storage = Storage::open(&home).unwrap();
        // The administrator, as in some test machines, can look into every folder.
        let all = if is_admin() { (7, 2, 2, 0) } else { (5, 2, 1, 1) };
        let found = storage.check_up().unwrap();
        assert_eq!((found.items, found.locked, found.open, found.closed), all);
        assert_eq!((found.foreign, mode("locked")), (0, 0o055));

        let progress = Progress::default();
        storage.repair(Repair { foreign: true, locked: true, open: true }, &progress).unwrap();
        assert_eq!([mode("locked"), mode("shut.txt"), mode("key")], [0o755, 0o640, 0o600]);
        // The folder was opened on the way, so what is in it was reached as well.
        assert_eq!([mode("run.sh"), mode("locked/deep/a.txt")], [0o775, 0o664]);
        assert_eq!(fs::metadata(&outside).unwrap().permissions().mode() & 0o777, 0o666);
        let found = storage.check_up().unwrap();
        assert_eq!((found.locked, found.open, found.closed), (0, 0, 0));

        // A whole folder: programs stay programs, and a folder nobody may enter can still be filled first.
        fs::write(home.join("locked/tool"), "x").unwrap();
        set(&home.join("locked/tool"), 0o744);
        set(&home.join("locked/deep"), 0o2755);
        storage.set_rights("locked", 0o750, true, &progress).unwrap();
        let after = [mode("locked"), mode("locked/deep"), mode("locked/deep/a.txt"), mode("locked/tool")];
        assert_eq!(after, [0o750, 0o2750, 0o640, 0o750]);
        storage.set_rights("locked", 0, true, &progress).unwrap();
        assert_eq!(mode("locked"), 0);
        storage.set_rights("locked", 0o700, true, &progress).unwrap();
        assert_eq!(mode("locked/deep/a.txt"), 0o600);
    }

    #[test]
    fn every_kind_of_archive_keeps_the_permissions() {
        use crate::{archive::Format::*, storage::Pack};
        for format in [Zip, ZipStore, SevenZip, Rar, Tar, TarGz, TarBz2, TarXz, TarZst, TarLz4] {
            let tmp = tempfile::tempdir().unwrap();
            let folder = tmp.path().join("kit");
            fs::create_dir(&folder).unwrap();
            for (name, bits) in [("run.sh", 0o750), ("notes.txt", 0o640), ("", 0o710)] {
                let path = folder.join(name);
                if !name.is_empty() {
                    fs::write(&path, "x").unwrap();
                }
                fs::set_permissions(&path, fs::Permissions::from_mode(bits)).unwrap();
            }
            let storage = Storage::open(tmp.path()).unwrap();
            let progress = std::sync::Arc::default();
            let pack = Pack { paths: vec!["kit".into()], format, subfolders: true, guest: None };
            let made = storage.compress(&pack, &format!("kit{}", format.ending()), &progress).unwrap();
            fs::remove_dir_all(&folder).unwrap();
            assert_eq!(storage.extract(&made, None, &progress).unwrap(), "kit");
            let mode = |name: &str| fs::metadata(folder.join(name)).unwrap().permissions().mode() & 0o777;
            assert_eq!([mode("run.sh"), mode("notes.txt"), mode("")], [0o750, 0o640, 0o710], "{format:?}");
        }
    }

    #[test]
    fn details_count_a_folder_without_following_links() {
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir_all(tmp.path().join("a/b")).unwrap();
        fs::write(tmp.path().join("a/b/large"), [0; 300]).unwrap();
        fs::write(tmp.path().join("a/small"), [0; 20]).unwrap();
        symlink("..", tmp.path().join("a/circle")).unwrap();
        let details = Storage::open(tmp.path()).unwrap().details("a", true).unwrap();
        let inside = details.inside.unwrap();
        assert_eq!((details.entry.size, inside.files, inside.folders), (320, 2, 1));
        assert_eq!(
            inside.largest.iter().map(|item| (&*item.name, item.size)).collect::<Vec<_>>(),
            [("b", 300), ("small", 20)]
        );
        assert!(details.rights.owner.is_some() && details.rights.mine);
    }
}
