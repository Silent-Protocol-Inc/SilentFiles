//! Opens and makes archives. Everything is written through `Sink`, whose folder handle cannot be left, so a hostile
//! archive can fail but not reach other files. Links in archives are left out.

use std::{
    cell::Cell,
    fs::File,
    io::{self, BufReader, BufWriter, Cursor, ErrorKind, Read, Seek, SeekFrom, Write},
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering::Relaxed},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use cap_std::fs::Dir;
use serde::Deserialize;

use crate::{
    activity::Progress,
    problem::{problem, refuse},
};

const MAX_ENTRIES: u64 = 1_000_000;
/// Real files rarely shrink this much; archives made to fill a disk do.
const MAX_RATIO: u64 = 250;
const ALWAYS_FINE: u64 = 1_000_000_000;

pub const PASSWORD_NEEDED: &str = "This archive needs a password.";
pub const PASSWORD_WRONG: &str = "That password doesn't open this archive.";

/// Where unpacked files go.
pub struct Sink {
    folder: Dir,
    entries: u64,
    meter: Arc<Meter>,
    /// Folders with the permissions they get at the end.
    closing: Vec<(PathBuf, u32)>,
}

struct Meter {
    progress: Arc<Progress>,
    written: AtomicU64,
    limit: u64,
}

struct Counted {
    file: File,
    meter: Arc<Meter>,
}

impl Write for Counted {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let length = self.file.write(bytes)?;
        if self.meter.written.fetch_add(length as u64, Relaxed) > self.meter.limit {
            return Err(refuse(format!(
                "This archive grows to more than {MAX_RATIO} times its size, as archives made to fill a disk do. Nothing was unpacked."
            )));
        }
        self.meter.progress.add(length as u64)?;
        Ok(length)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.file.flush()
    }
}

/// What the archive says about a file, as far as it does.
#[derive(Default)]
struct Facts {
    modified: Option<SystemTime>,
    mode: Option<u32>,
}

impl Sink {
    pub fn new(folder: Dir, archive_size: u64, progress: Arc<Progress>) -> Self {
        let limit = (archive_size.saturating_mul(MAX_RATIO)).max(ALWAYS_FINE);
        Self {
            folder,
            entries: 0,
            closing: Vec::new(),
            meter: Arc::new(Meter { progress, written: AtomicU64::new(0), limit }),
        }
    }

    /// The place for an entry, with the folders above it made. `None` for the archive's own top folder.
    fn place(&mut self, name: &str) -> io::Result<Option<PathBuf>> {
        self.entries += 1;
        if self.entries > MAX_ENTRIES {
            return Err(refuse("This archive holds more than a million files. Nothing was unpacked."));
        }
        let parts: Vec<&str> = name.split(['/', '\\']).filter(|part| !matches!(*part, "" | ".")).collect();
        if parts.contains(&"..") {
            return Err(refuse(format!("“{name}” in this archive points outside its folder. Nothing was unpacked.")));
        }
        let path: PathBuf = parts.iter().collect();
        if let Some(parent) = path.parent().filter(|parent| !parent.as_os_str().is_empty()) {
            self.folder.create_dir_all(parent)?;
        }
        Ok(Some(path).filter(|path| !path.as_os_str().is_empty()))
    }

    fn add_folder(&mut self, name: &str, mode: Option<u32>) -> io::Result<()> {
        let Some(path) = self.place(name)? else { return Ok(()) };
        self.folder.create_dir_all(&path)?;
        self.closing.extend(mode.map(|mode| (path, mode)));
        Ok(())
    }

    /// Gives the folders their permissions. Before everything is unpacked, those could keep the rest out.
    pub fn finish(self) -> io::Result<()> {
        #[cfg(unix)]
        for (path, mode) in self.closing.iter().rev() {
            use cap_std::fs::PermissionsExt;
            let mode = cap_std::fs::Permissions::from_mode(mode & 0o777 | 0o700);
            self.folder.set_permissions(path, mode)?;
        }
        Ok(())
    }

    fn create(&mut self, name: &str) -> io::Result<Counted> {
        let path = self.place(name)?.ok_or_else(|| refuse("This archive has a file without a name."))?;
        Ok(Counted { file: self.folder.create(path)?.into_std(), meter: self.meter.clone() })
    }

    fn add_file(&mut self, name: &str, facts: Facts, content: &mut dyn Read) -> io::Result<()> {
        let mut out = self.create(name)?;
        io::copy(&mut BufReader::with_capacity(128 * 1024, content), &mut out)?;
        if let Some(time) = facts.modified {
            // Only a nicety: some disks refuse old dates.
            let _ = out.file.set_modified(time);
        }
        set_mode(&out.file, facts.mode)
    }
}

/// Whatever the archive says, the owner can read and change what was unpacked.
#[cfg(unix)]
fn set_mode(file: &File, mode: Option<u32>) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    mode.map_or(Ok(()), |mode| file.set_permissions(std::fs::Permissions::from_mode(mode & 0o777 | 0o600)))
}

#[cfg(not(unix))]
fn set_mode(_: &File, _: Option<u32>) -> io::Result<()> {
    Ok(())
}

/// Unpacks any known kind of archive. The content decides which kind it is; `name` only names a single packed file.
pub fn extract(mut file: File, name: &str, password: Option<&str>, sink: &mut Sink) -> io::Result<()> {
    let start = peek(&mut file)?;
    file.seek(SeekFrom::Start(0))?;
    match start.as_slice() {
        [b'P', b'K', 3 | 5, 4 | 6, ..] => extract_zip(file, password, sink),
        [b'7', b'z', 0xBC, 0xAF, 0x27, 0x1C, ..] => extract_7z(file, password, sink),
        [b'R', b'a', b'r', b'!', ..] => extract_rar(file, password, sink),
        [0x1F, 0x8B, ..] => extract_stream(flate2::read::MultiGzDecoder::new(BufReader::new(file)), name, sink),
        [b'B', b'Z', b'h', ..] => extract_stream(bzip2::read::MultiBzDecoder::new(BufReader::new(file)), name, sink),
        [0xFD, b'7', b'z', b'X', b'Z', 0, ..] => {
            extract_stream(lzma_rust2::XzReader::new(BufReader::new(file), true), name, sink)
        }
        [0x28, 0xB5, 0x2F, 0xFD, ..] => extract_stream(zstd::Decoder::new(file)?, name, sink),
        [0x04, 0x22, 0x4D, 0x18, ..] => {
            extract_stream(lz4_flex::frame::FrameDecoder::new(BufReader::new(file)), name, sink)
        }
        _ if is_tar(&start) => extract_tar(file, sink),
        _ => Err(refuse(
            "SilentFiles can't open this kind of archive. It opens ZIP, 7Z, RAR, TAR, GZ, BZ2, XZ, ZST and LZ4 files.",
        )),
    }
    .map_err(|e| match e.kind() {
        ErrorKind::InvalidData | ErrorKind::UnexpectedEof if e.get_ref().is_none() => damaged("it ends too early"),
        ErrorKind::InvalidData | ErrorKind::UnexpectedEof => damaged(e),
        _ => e,
    })
}

fn damaged(why: impl std::fmt::Display) -> io::Error {
    problem(ErrorKind::InvalidData, format!("This archive is damaged: {why}."))
}

fn peek(reader: &mut impl Read) -> io::Result<Vec<u8>> {
    let mut start = Vec::new();
    reader.take(512).read_to_end(&mut start)?;
    Ok(start)
}

fn is_tar(start: &[u8]) -> bool {
    start.get(257..262) == Some(b"ustar")
}

/// Compressed data holds either a TAR archive or one file.
fn extract_stream(mut reader: impl Read, name: &str, sink: &mut Sink) -> io::Result<()> {
    let start = peek(&mut reader)?;
    let tar = is_tar(&start);
    let mut content = Cursor::new(start).chain(reader);
    if tar {
        return extract_tar(content, sink);
    }
    let name = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    sink.add_file(name, Facts::default(), &mut content)
}

/// Most that may stand between two files of a TAR archive. Long names are there, and they are read into memory whole.
const MAX_TAR_NAME: u64 = 1024 * 1024;

struct Guarded<'a, R> {
    reader: R,
    left: &'a Cell<u64>,
}

impl<R: Read> Read for Guarded<'_, R> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if self.left.get() == 0 {
            return Err(refuse(
                "This archive has a name that is longer than any real one. It may be made to fill the memory.",
            ));
        }
        let length = self.reader.read(buffer)?;
        self.left.set(self.left.get().saturating_sub(length as u64));
        Ok(length)
    }
}

fn extract_tar(reader: impl Read, sink: &mut Sink) -> io::Result<()> {
    let left = Cell::new(MAX_TAR_NAME);
    let mut archive = tar::Archive::new(Guarded { reader, left: &left });
    for entry in archive.entries()? {
        let mut entry = entry?;
        left.set(u64::MAX);
        sink.meter.progress.add(0)?;
        let name = String::from_utf8_lossy(&entry.path_bytes()).into_owned();
        let header = entry.header();
        let facts = Facts {
            modified: header.mtime().ok().and_then(|seconds| UNIX_EPOCH.checked_add(Duration::from_secs(seconds))),
            mode: header.mode().ok(),
        };
        let kind = header.entry_type();
        if kind.is_dir() {
            sink.add_folder(&name, facts.mode)?;
        } else if kind.is_file() || kind.is_contiguous() || kind.is_gnu_sparse() {
            sink.add_file(&name, facts, &mut entry)?;
        } else {
            sink.place("")?; // Links are left out, but they count.
        }
        left.set(MAX_TAR_NAME);
    }
    Ok(())
}

fn extract_zip(file: File, password: Option<&str>, sink: &mut Sink) -> io::Result<()> {
    let mut archive = zip::ZipArchive::new(BufReader::new(file)).map_err(zip_problem)?;
    if let Some(total) = archive.decompressed_size() {
        sink.meter.progress.expect(total.min(u64::MAX.into()) as u64);
    }
    for index in 0..archive.len() {
        let options = zip::read::ZipReadOptions::new().password(password.map(str::as_bytes));
        let mut entry = archive.by_index_with_options(index, options).map_err(zip_problem)?;
        let name = entry.name().map_err(zip_problem)?.into_owned();
        let modified = entry.last_modified().and_then(|date| time::PrimitiveDateTime::try_from(date).ok());
        let facts = Facts { modified: modified.map(|date| date.assume_utc().into()), mode: entry.unix_mode() };
        if entry.is_dir() {
            sink.add_folder(&name, facts.mode)?;
        } else if !entry.is_symlink() {
            sink.add_file(&name, facts, &mut entry)?;
        }
    }
    Ok(())
}

fn zip_problem(error: zip::result::ZipError) -> io::Error {
    use zip::result::ZipError as Zip;
    match error {
        Zip::Io(e) => e,
        Zip::InvalidPassword => refuse(PASSWORD_WRONG),
        Zip::UnsupportedArchive(Zip::PASSWORD_REQUIRED) => refuse(PASSWORD_NEEDED),
        Zip::InvalidArchive(why) => damaged(why),
        other => refuse(format!("This ZIP file uses something SilentFiles can't read: {other}.")),
    }
}

const UNIX_BIT: u32 = 0x8000;

fn seven_attributes(entry: &mut sevenz_rust2::ArchiveEntry, kind: u32, mode: u32) {
    entry.has_windows_attributes = true;
    entry.windows_attributes = (kind | mode) << 16 | UNIX_BIT | if entry.is_directory { 0x10 } else { 0x20 };
}

fn extract_7z(file: File, password: Option<&str>, sink: &mut Sink) -> io::Result<()> {
    let key = password.map_or_else(sevenz_rust2::Password::empty, Into::into);
    let explain = |error| seven_problem(error, password.is_some());
    let mut archive = sevenz_rust2::ArchiveReader::new(BufReader::new(file), key).map_err(explain)?;
    sink.meter.progress.expect(archive.archive().files.iter().map(|entry| entry.size()).sum());
    // The library only passes its own errors through, so ours waits here.
    let mut own = None;
    let result = archive.for_each_entries(|entry, content| {
        let modified = entry.has_last_modified_date.then(|| entry.last_modified_date.into());
        // Unix programs put the permissions into the upper half and say so with one bit of the lower.
        let attributes = entry.windows_attributes;
        let mode = (entry.has_windows_attributes && attributes & UNIX_BIT != 0).then_some(attributes >> 16);
        let done = if entry.is_directory() {
            sink.add_folder(entry.name(), mode)
        } else {
            sink.add_file(entry.name(), Facts { modified, mode }, content)
        };
        Ok(done.map_err(|e| own = Some(e)).is_ok())
    });
    match own {
        Some(e) => Err(e),
        None => result.map(|_| ()).map_err(explain),
    }
}

fn seven_problem(error: sevenz_rust2::Error, had_password: bool) -> io::Error {
    use sevenz_rust2::Error as Seven;
    match error {
        Seven::PasswordRequired => refuse(PASSWORD_NEEDED),
        Seven::MaybeBadPassword(_) => refuse(if had_password { PASSWORD_WRONG } else { PASSWORD_NEEDED }),
        Seven::Io(e, _) => e,
        other => damaged(other),
    }
}

fn extract_rar(file: File, password: Option<&str>, sink: &mut Sink) -> io::Result<()> {
    let password = password.map(str::as_bytes);
    let options = || rars::ArchiveReadOptions::with_optional_password(password);
    let archive = rars::ArchiveReader::read_reader_with_options(file, options()).map_err(rar_problem)?;
    archive
        .extract_to_with_options(options(), |entry| {
            let name = String::from_utf8_lossy(&entry.name).into_owned();
            let unix = matches!(entry.attr_source, rars::AttrSource::Unix);
            let mode = unix.then_some(entry.file_attr as u32);
            if entry.is_directory {
                sink.add_folder(&name, mode)?;
                return Ok(Box::new(io::sink()));
            }
            let out = sink.create(&name)?;
            set_mode(&out.file, mode)?;
            Ok(Box::new(BufWriter::with_capacity(128 * 1024, out)))
        })
        .map_err(rar_problem)
}

fn rar_problem(error: rars::Error) -> io::Error {
    use rars::ErrorKind as Rar;
    match error.kind() {
        Rar::PasswordRequired => refuse(PASSWORD_NEEDED),
        Rar::BadPassword => refuse(PASSWORD_WRONG),
        Rar::Io => own_problem(&error).unwrap_or_else(|| damaged(error)),
        Rar::UnsupportedFeature | Rar::UnsupportedFormat => {
            refuse(format!("This RAR file uses something SilentFiles can't read: {error}."))
        }
        _ => damaged(error),
    }
}

/// Finds our own error, such as a full disk, inside a library error.
fn own_problem(error: &(dyn std::error::Error + 'static)) -> Option<io::Error> {
    let mut cause = Some(error);
    while let Some(error) = cause {
        if let Some(e) = error.downcast_ref::<io::Error>() {
            return Some(match e.raw_os_error() {
                Some(code) => io::Error::from_raw_os_error(code),
                None => problem(e.kind(), crate::problem::explain(e)),
            });
        }
        cause = error.source();
    }
    None
}

/// The kinds of archive that can be made.
#[derive(Clone, Copy, PartialEq, Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Format {
    Zip,
    /// Without compression, for photos and videos that don't shrink anyway.
    ZipStore,
    SevenZip,
    Rar,
    Tar,
    TarGz,
    TarBz2,
    TarXz,
    TarZst,
    TarLz4,
}

impl Format {
    pub fn ending(self) -> &'static str {
        match self {
            Self::Zip | Self::ZipStore => ".zip",
            Self::SevenZip => ".7z",
            Self::Rar => ".rar",
            Self::Tar => ".tar",
            Self::TarGz => ".tar.gz",
            Self::TarBz2 => ".tar.bz2",
            Self::TarXz => ".tar.xz",
            Self::TarZst => ".tar.zst",
            Self::TarLz4 => ".tar.lz4",
        }
    }
}

type Out = BufWriter<File>;

/// Makes an archive of any kind.
pub struct Packer {
    writer: Writer,
    progress: Arc<Progress>,
}

enum Writer {
    Zip(Box<zip::ZipWriter<Out>>, zip::CompressionMethod),
    SevenZip(Box<sevenz_rust2::ArchiveWriter<Out>>),
    /// Reads the files only at the end.
    Rar(Box<rars::Builder>, Out),
    Tar(Box<tar::Builder<Stream>>),
}

enum Stream {
    Plain(Out),
    Gz(flate2::write::GzEncoder<Out>),
    Bz2(bzip2::write::BzEncoder<Out>),
    Xz(Box<lzma_rust2::XzWriter<Out>>),
    Zst(zstd::Encoder<'static, Out>),
    Lz4(Box<lz4_flex::frame::FrameEncoder<Out>>),
}

impl Stream {
    fn writer(&mut self) -> &mut dyn Write {
        match self {
            Self::Plain(out) => out,
            Self::Gz(out) => out,
            Self::Bz2(out) => out,
            Self::Xz(out) => out,
            Self::Zst(out) => out,
            Self::Lz4(out) => out,
        }
    }

    fn finish(self) -> io::Result<Out> {
        match self {
            Self::Plain(out) => Ok(out),
            Self::Gz(out) => out.finish(),
            Self::Bz2(out) => out.finish(),
            Self::Xz(out) => out.finish(),
            Self::Zst(out) => out.finish(),
            Self::Lz4(out) => out.finish().map_err(io::Error::other),
        }
    }
}

impl Write for Stream {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.writer().write(bytes)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.writer().flush()
    }
}

/// A file on its way into an archive. It never gives more than it had at the start, because the size is already written.
struct Metered {
    file: io::Take<File>,
    progress: Arc<Progress>,
}

impl Read for Metered {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let length = self.file.read(buffer)?;
        self.progress.add(length as u64)?;
        Ok(length)
    }
}

impl Seek for Metered {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        self.file.seek(to)
    }
}

impl Packer {
    pub fn new(file: File, format: Format, progress: Arc<Progress>) -> io::Result<Self> {
        let out = BufWriter::with_capacity(128 * 1024, file);
        let tar = |stream| Writer::Tar(Box::new(tar::Builder::new(stream)));
        let writer = match format {
            Format::Zip => Writer::Zip(Box::new(zip::ZipWriter::new(out)), zip::CompressionMethod::Deflated),
            Format::ZipStore => Writer::Zip(Box::new(zip::ZipWriter::new(out)), zip::CompressionMethod::Stored),
            Format::SevenZip => {
                let mut writer = sevenz_rust2::ArchiveWriter::new(out).map_err(|e| seven_problem(e, false))?;
                let options = sevenz_rust2::encoder_options::Lzma2Options::from_level(4);
                writer.set_content_methods(vec![options.into()]);
                Writer::SevenZip(Box::new(writer))
            }
            Format::Rar => Writer::Rar(Box::new(rars::Builder::new(rars::ArchiveVersion::Rar50)), out),
            Format::Tar => tar(Stream::Plain(out)),
            Format::TarGz => tar(Stream::Gz(flate2::write::GzEncoder::new(out, flate2::Compression::default()))),
            Format::TarBz2 => tar(Stream::Bz2(bzip2::write::BzEncoder::new(out, bzip2::Compression::default()))),
            Format::TarXz => {
                let options = lzma_rust2::XzOptions::with_preset(4);
                tar(Stream::Xz(Box::new(lzma_rust2::XzWriter::new(out, options)?)))
            }
            Format::TarZst => tar(Stream::Zst(zstd::Encoder::new(out, 3)?)),
            Format::TarLz4 => tar(Stream::Lz4(Box::new(lz4_flex::frame::FrameEncoder::new(out)))),
        };
        Ok(Self { writer, progress })
    }

    pub fn add_folder(&mut self, name: &str, mode: u32) -> io::Result<()> {
        match &mut self.writer {
            Writer::Zip(zip, _) => zip
                .add_directory(name, zip::write::SimpleFileOptions::default().unix_permissions(mode))
                .map_err(zip_problem),
            Writer::SevenZip(writer) => {
                let mut entry = sevenz_rust2::ArchiveEntry::new_directory(name);
                seven_attributes(&mut entry, 0o040_000, mode);
                writer.push_archive_entry::<io::Empty>(entry, None).map(|_| ()).map_err(|e| seven_problem(e, false))
            }
            Writer::Rar(builder, _) => {
                builder.add_directory(name.into(), None, Some(0o040_000 | mode)).map_err(rar_problem)
            }
            Writer::Tar(tar) => {
                let mut header = tar::Header::new_gnu();
                header.set_entry_type(tar::EntryType::Directory);
                header.set_mode(mode);
                header.set_size(0);
                tar.append_data(&mut header, format!("{name}/"), io::empty())
            }
        }
    }

    /// `open` may be called again later, once for every pass over the file.
    pub fn add_file(
        &mut self,
        name: &str,
        open: impl Fn() -> io::Result<File> + Send + Sync + 'static,
    ) -> io::Result<()> {
        let file = open()?;
        let meta = file.metadata()?;
        let size = meta.len();
        let modified = meta.modified().ok();
        #[cfg(unix)]
        let mode = std::os::unix::fs::PermissionsExt::mode(&meta.permissions()) & 0o777;
        #[cfg(not(unix))]
        let mode = 0o644;
        let mut content = Metered { file: file.take(size), progress: self.progress.clone() };
        match &mut self.writer {
            Writer::Zip(zip, method) => {
                let mut options = zip::write::SimpleFileOptions::default()
                    .compression_method(*method)
                    .large_file(size > u32::MAX.into())
                    .unix_permissions(mode);
                let date = modified.map(time::OffsetDateTime::from);
                let date = date.map(|date| time::PrimitiveDateTime::new(date.date(), date.time()));
                if let Some(date) = date.and_then(|date| zip::DateTime::try_from(date).ok()) {
                    options = options.last_modified_time(date);
                }
                zip.start_file(name, options).map_err(zip_problem)?;
                io::copy(&mut BufReader::with_capacity(128 * 1024, content), zip)?;
            }
            Writer::SevenZip(writer) => {
                let mut entry = sevenz_rust2::ArchiveEntry::new_file(name);
                seven_attributes(&mut entry, 0o100_000, mode);
                if let Some(date) = modified.and_then(|date| date.try_into().ok()) {
                    entry.has_last_modified_date = true;
                    entry.last_modified_date = date;
                }
                let content = BufReader::with_capacity(128 * 1024, content);
                writer.push_archive_entry(entry, Some(content)).map_err(|e| seven_problem(e, false))?;
            }
            Writer::Rar(builder, _) => {
                let progress = self.progress.clone();
                let source = rars::EntrySource::from_opener(size, move || {
                    Ok(Box::new(Metered { file: open()?.take(size), progress: progress.clone() }))
                });
                let modified = modified.and_then(|date| rars::Timestamp::try_from(date).ok());
                builder.add_source(name.into(), source, modified, Some(0o100_000 | mode)).map_err(rar_problem)?;
            }
            Writer::Tar(tar) => {
                let mut header = tar::Header::new_gnu();
                header.set_size(size);
                header.set_mode(mode);
                let seconds = modified.and_then(|date| date.duration_since(UNIX_EPOCH).ok());
                header.set_mtime(seconds.unwrap_or_default().as_secs());
                tar.append_data(&mut header, name, &mut content)?;
                if content.file.limit() > 0 {
                    return Err(problem(
                        ErrorKind::UnexpectedEof,
                        format!("“{name}” became shorter while it was packed."),
                    ));
                }
            }
        }
        Ok(())
    }

    pub fn finish(self) -> io::Result<()> {
        let out = match self.writer {
            Writer::Zip(zip, _) => zip.finish().map_err(zip_problem)?,
            Writer::SevenZip(writer) => writer.finish()?,
            Writer::Rar(builder, mut out) => {
                builder.write_to(&mut out, &rars::WriterResources::default(), None).map_err(rar_problem)?;
                out
            }
            Writer::Tar(tar) => tar.into_inner()?.finish()?,
        };
        out.into_inner().map_err(|e| e.into_error())?.sync_all()
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use cap_std::ambient_authority;
    use tempfile::TempDir;

    use super::*;

    /// Unpacks into `inside`, next to which nothing may appear.
    fn unpack(name: &str, bytes: &[u8], password: Option<&str>) -> (TempDir, io::Result<()>) {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join(name), bytes).unwrap();
        fs::create_dir(tmp.path().join("inside")).unwrap();
        let folder = Dir::open_ambient_dir(tmp.path().join("inside"), ambient_authority()).unwrap();
        let mut sink = Sink::new(folder, bytes.len() as u64, Arc::default());
        let result = extract(File::open(tmp.path().join(name)).unwrap(), name, password, &mut sink);
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 2, "{name} reached outside its folder");
        (tmp, result)
    }

    fn reason(result: io::Result<()>) -> String {
        crate::problem::explain(&result.unwrap_err())
    }

    #[test]
    fn a_name_that_never_ends_does_not_fill_the_memory() {
        let mut header = tar::Header::new_gnu();
        header.set_entry_type(tar::EntryType::GNULongName);
        header.set_size(1 << 36);
        header.set_cksum();
        let mut packed = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        packed.write_all(header.as_bytes()).unwrap();
        for _ in 0..64 {
            packed.write_all(&[b'a'; 1024 * 1024]).unwrap();
        }
        let (_tmp, result) = unpack("evil.tar.gz", &packed.finish().unwrap(), None);
        assert!(reason(result).contains("longer than any real one"));
    }

    fn tar_with(names: &[&str]) -> Vec<u8> {
        let mut tar = tar::Builder::new(Vec::new());
        for name in names {
            let mut header = tar::Header::new_ustar();
            header.as_mut_bytes()[..name.len()].copy_from_slice(name.as_bytes());
            header.set_size(2);
            header.set_mode(0o755);
            header.set_mtime(1_000_000_000);
            header.set_cksum();
            tar.append(&header, &b"hi"[..]).unwrap();
        }
        tar.into_inner().unwrap()
    }

    fn zip_with(name: &str, content: &[u8], password: Option<&str>) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let mut options = zip::write::SimpleFileOptions::default();
        if let Some(password) = password {
            options = options.with_aes_encryption(zip::AesMode::Aes256, password);
        }
        zip.start_file(name, options).unwrap();
        zip.write_all(content).unwrap();
        zip.finish().unwrap().into_inner()
    }

    #[test]
    fn every_compressed_kind_of_tar_opens() {
        let tar = tar_with(&["a/b.sh"]);
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(&tar).unwrap();
        let mut bz2 = bzip2::write::BzEncoder::new(Vec::new(), bzip2::Compression::fast());
        bz2.write_all(&tar).unwrap();
        let mut lz4 = lz4_flex::frame::FrameEncoder::new(Vec::new());
        lz4.write_all(&tar).unwrap();
        let packed = [
            ("a.tar", tar.clone()),
            ("a.tgz", gz.finish().unwrap()),
            ("a.tbz2", bz2.finish().unwrap()),
            ("a.tar.lz4", lz4.finish().unwrap()),
            ("a.tar.zst", zstd::encode_all(&tar[..], 1).unwrap()),
        ];
        for (name, bytes) in packed {
            let (tmp, result) = unpack(name, &bytes, None);
            result.unwrap();
            let file = tmp.path().join("inside/a/b.sh");
            assert_eq!(fs::read_to_string(&file).unwrap(), "hi", "{name}");
            let meta = fs::metadata(&file).unwrap();
            assert_eq!(meta.modified().unwrap(), UNIX_EPOCH + Duration::from_secs(1_000_000_000));
            #[cfg(unix)]
            assert_eq!(std::os::unix::fs::PermissionsExt::mode(&meta.permissions()) & 0o777, 0o755);
        }
    }

    #[test]
    fn nothing_leaves_the_folder() {
        for name in ["../evil", "a/../../evil", "..\\evil"] {
            let said = reason(unpack("a.tar", &tar_with(&[name]), None).1);
            assert!(said.contains("points outside its folder"), "{said}");
            let said = reason(unpack("a.zip", &zip_with(name, b"x", None), None).1);
            assert!(said.contains("points outside its folder"), "{said}");
        }
        let (tmp, result) = unpack("a.tar", &tar_with(&["/etc/evil"]), None);
        result.unwrap();
        assert!(tmp.path().join("inside/etc/evil").exists());
    }

    #[test]
    fn passwords_are_asked_for_and_checked() {
        let zip = zip_with("a.txt", b"hello", Some("open sesame"));
        assert_eq!(reason(unpack("a.zip", &zip, None).1), PASSWORD_NEEDED);
        assert_eq!(reason(unpack("a.zip", &zip, Some("nope")).1), PASSWORD_WRONG);
        let (tmp, result) = unpack("a.zip", &zip, Some("open sesame"));
        result.unwrap();
        assert_eq!(fs::read_to_string(tmp.path().join("inside/a.txt")).unwrap(), "hello");
    }

    #[test]
    fn archives_that_only_fill_the_disk_are_stopped() {
        let meter = Arc::new(Meter { progress: Arc::default(), written: AtomicU64::new(0), limit: 10 });
        let mut out = Counted { file: tempfile::tempfile().unwrap(), meter };
        assert!(io::copy(&mut io::repeat(0).take(100_000), &mut out).is_err());
    }

    #[test]
    fn damaged_and_unknown_files_say_so() {
        let mut zip = zip_with("a.txt", b"hello", None);
        zip.truncate(20);
        assert!(reason(unpack("a.zip", &zip, None).1).starts_with("This archive is damaged"));
        let half = &zstd::encode_all(&tar_with(&["a"])[..], 1).unwrap()[..30];
        assert!(reason(unpack("a.tar.zst", half, None).1).starts_with("This archive is damaged"));
        assert!(reason(unpack("a.zip", b"plain text", None).1).contains("can't open this kind"));
    }

    #[test]
    fn every_kind_that_is_made_can_be_opened_again() {
        use Format::*;
        for format in [Zip, ZipStore, SevenZip, Rar, Tar, TarGz, TarBz2, TarXz, TarZst, TarLz4] {
            let tmp = tempfile::tempdir().unwrap();
            let source = tmp.path().join("source");
            let content: Vec<u8> = (0..300_000u32).flat_map(|n| (n / 7).to_le_bytes()).collect();
            fs::write(&source, &content).unwrap();
            let packed = tmp.path().join("packed");
            let mut packer = Packer::new(File::create(&packed).unwrap(), format, Arc::default()).unwrap();
            packer.add_folder("träd", 0o755).unwrap();
            packer.add_folder("träd/empty", 0o755).unwrap();
            packer.add_file("träd/data.bin", move || File::open(&source)).unwrap();
            packer.finish().unwrap();
            let name = format!("x{}", format.ending());
            let (out, result) = unpack(&name, &fs::read(packed).unwrap(), None);
            result.unwrap_or_else(|e| panic!("{format:?}: {e}"));
            assert!(fs::read(out.path().join("inside/träd/data.bin")).unwrap() == content, "{format:?}");
            assert!(out.path().join("inside/träd/empty").is_dir(), "{format:?}");
        }
    }
}
