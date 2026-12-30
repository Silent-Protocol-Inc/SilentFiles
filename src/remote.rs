//! Other servers, reached over SFTP, FTP or FTPS. `Servers` keeps their addresses and passwords in the data folder and
//! lends out open connections; everything a connection can do is in `Link`.
//!
//! A server is trusted by the fingerprint of its key. The owner sees it once, before anything secret is sent.

use std::{
    collections::HashMap,
    error::Error,
    fmt::{self, Display},
    io::{self, ErrorKind, Read, Write},
    net::{SocketAddr, TcpStream, ToSocketAddrs},
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use russh::keys::{HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate, decode_secret_key};
use russh_sftp::{client::SftpSession, protocol::StatusCode};
use rustls::{
    ClientConfig, ClientConnection, DigitallySignedStruct, RootCertStore, SignatureScheme, StreamOwned,
    client::{
        WebPkiServerVerifier,
        danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
    },
    crypto::CryptoProvider,
    pki_types::{CertificateDer, ServerName, UnixTime},
};
use serde::{Deserialize, Serialize};
use suppaftp::{FtpError, FtpResult, ImplFtpStream, Mode, TlsConnector, TlsStream, list::ListParser, types::FileType};
use tokio::{io::AsyncReadExt, io::AsyncWriteExt, runtime::Handle, time::timeout};

use crate::{
    problem::{problem, refuse},
    storage::{Entry, join, name_of, parent_of, rights::Rights},
    visitor::write_whole,
};

const PATIENCE: Duration = Duration::from_secs(10);
/// How long a server may stay silent in the middle of a file.
const SILENCE: Duration = Duration::from_secs(30);
/// Unused connections are closed after this.
const IDLE: Duration = Duration::from_secs(60);
/// Connections at work on one server at the same time
const MOST: usize = 6;
const BUFFER: usize = 256 * 1024;

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Sftp,
    Ftp,
    Ftps,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Server {
    pub name: String,
    pub kind: Kind,
    pub host: String,
    pub port: u16,
    pub user: String,
    /// Where to start; empty for the folder the server chooses.
    #[serde(default)]
    pub folder: String,
    /// Also opens the private key, when there is one.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub password: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub key: String,
    /// The fingerprint that the owner accepted.
    #[serde(default)]
    pub trusted: Option<String>,
}

impl Server {
    /// The same without its secrets, for the page.
    fn shown(&self) -> Self {
        Self { password: String::new(), key: String::new(), ..self.clone() }
    }

    fn check(&mut self) -> io::Result<()> {
        for text in [&mut self.name, &mut self.host, &mut self.user, &mut self.folder] {
            *text = text.trim().to_owned();
        }
        let odd = |c: char| c.is_control() || matches!(c, '/' | '\\' | ':');
        if self.name.is_empty() || self.name.len() > 60 || self.name.starts_with('.') || self.name.contains(odd) {
            return Err(refuse(
                "Give the server a short name without “/”, “\\” or “:”. It becomes the name of its folder.",
            ));
        }
        if self.host.is_empty() || self.host.contains(|c: char| c.is_whitespace() || c.is_control() || c == '/') {
            return Err(refuse("Fill in the address of the server, like nas.local or 192.168.1.20."));
        }
        if self.port == 0 {
            return Err(refuse("The port is a number between 1 and 65535."));
        }
        if [&self.user, &self.password, &self.folder].iter().any(|text| text.contains(char::is_control)) {
            return Err(refuse("The user name, password and folder can't hold line breaks."));
        }
        Ok(())
    }

    fn connect(&self, runtime: &Handle) -> io::Result<Box<dyn Link>> {
        Ok(match self.kind {
            Kind::Sftp => Box::new(runtime.block_on(Sftp::connect(self, runtime))?),
            Kind::Ftp | Kind::Ftps => Box::new(Ftp::connect(self)?),
        })
    }
}

/// The key of a server that the owner has not accepted.
#[derive(Debug)]
pub struct Stranger {
    pub fingerprint: String,
    /// It was accepted with another key before.
    pub changed: bool,
}

impl Display for Stranger {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        if self.changed {
            f.write_str(
                "The key of this server is not the one you accepted. Either the server was set up again, or someone is in \
                 between. Accept the new key only if you expected this.",
            )
        } else {
            f.write_str("This server is new here, so SilentFiles can't tell yet whether it is the right one.")
        }
    }
}
impl Error for Stranger {}

fn stranger(fingerprint: String, trusted: Option<&String>) -> io::Error {
    io::Error::new(ErrorKind::PermissionDenied, Stranger { fingerprint, changed: trusted.is_some() })
}

pub type Tick<'a> = &'a mut dyn FnMut(u64) -> io::Result<()>;

/// An open connection. Paths are relative to the folder of the server; an empty path is that folder. Every call blocks.
pub trait Link: Send {
    fn list(&mut self, path: &str) -> io::Result<Vec<Entry>>;

    fn stat(&mut self, path: &str) -> io::Result<Entry> {
        if path.is_empty() {
            return Ok(Entry {
                name: String::new(),
                dir: true,
                size: 0,
                modified: 0,
                link: false,
                version: String::new(),
            });
        }
        let found = self.list(parent_of(path))?.into_iter().find(|entry| entry.name == name_of(path));
        found.ok_or_else(|| ErrorKind::NotFound.into())
    }

    fn read(&mut self, path: &str, to: &mut dyn Write, tick: Tick) -> io::Result<()>;
    /// Makes the file, or writes over it.
    fn write(&mut self, path: &str, from: &mut dyn Read, tick: Tick) -> io::Result<()>;
    fn create_folder(&mut self, path: &str) -> io::Result<()>;
    fn rename(&mut self, from: &str, to: &str) -> io::Result<()>;
    /// Moves a file over an existing one.
    fn replace(&mut self, from: &str, to: &str) -> io::Result<()> {
        self.replace_in_steps(from, to)
    }
    /// Many servers refuse to rename over a file. The old one steps aside first, so it can come back.
    fn replace_in_steps(&mut self, from: &str, to: &str) -> io::Result<()> {
        let aside = format!("{from}.old");
        self.rename(to, &aside)?;
        if let Err(e) = self.rename(from, to) {
            self.rename(&aside, to)?;
            return Err(e);
        }
        self.remove_file(&aside)
    }
    fn remove_file(&mut self, path: &str) -> io::Result<()>;
    /// Who may open an item, when the server says so.
    fn rights(&mut self, _path: &str) -> io::Result<Rights> {
        Ok(Rights { mine: true, ..Rights::default() })
    }
    fn set_mode(&mut self, path: &str, mode: u32) -> io::Result<()>;
    fn remove_folder(&mut self, path: &str) -> io::Result<()>;
    /// Whether the server still answers.
    fn is_alive(&mut self) -> bool;
}

/// A server decides these names, so one that would lead somewhere else is left out.
fn is_plain(name: &str) -> bool {
    !name.is_empty() && !matches!(name, "." | "..") && !name.contains(['/', '\\', '\0', '\r', '\n'])
}

fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH).map_or(0, |since| since.as_millis() as u64)
}

/// Since when a connection waits for more work.
type Idle = (Instant, Box<dyn Link>);

pub struct Servers {
    path: PathBuf,
    list: Mutex<Vec<Server>>,
    idle: Mutex<HashMap<String, Vec<Idle>>>,
    /// How many connections to each server are at work.
    busy: Mutex<HashMap<String, usize>>,
    freed: Condvar,
    runtime: Handle,
}

/// A place among the connections at work. Others may have it once this goes.
struct Seat<'a>(&'a Servers, String);

impl Drop for Seat<'_> {
    fn drop(&mut self) {
        if let Some(count) = self.0.busy.lock().unwrap().get_mut(&self.1) {
            *count -= 1;
        }
        self.0.freed.notify_all();
    }
}

impl Servers {
    pub fn open(data: &Path, runtime: Handle) -> io::Result<Self> {
        let path = data.join("servers.json");
        let list = match std::fs::read(&path) {
            Ok(text) => serde_json::from_slice(&text).map_err(|e| {
                problem(ErrorKind::InvalidData, format!("{} is damaged ({e}). Repair or remove it.", path.display()))
            })?,
            Err(e) if e.kind() == ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(e),
        };
        Ok(Self {
            path,
            list: Mutex::new(list),
            idle: Mutex::default(),
            busy: Mutex::default(),
            freed: Condvar::new(),
            runtime,
        })
    }

    pub fn list(&self) -> Vec<Server> {
        self.list.lock().unwrap().iter().map(Server::shown).collect()
    }

    fn find(&self, name: &str) -> io::Result<Server> {
        let found = self.list.lock().unwrap().iter().find(|server| server.name == name).cloned();
        found.ok_or_else(|| problem(ErrorKind::NotFound, format!("There is no server called “{name}” here.")))
    }

    /// Adds a server, or changes the one called `before`, after signing in to it. Fails with `Stranger` when the owner
    /// has to accept its key first.
    pub fn save(&self, before: Option<&str>, mut server: Server) -> io::Result<()> {
        server.check()?;
        if before != Some(server.name.as_str()) && self.find(&server.name).is_ok() {
            return Err(problem(ErrorKind::AlreadyExists, "Another server here already has this name."));
        }
        if let Some(before) = before
            && server.password.is_empty()
            && server.key.is_empty()
        {
            let old = self.find(before)?;
            // Otherwise a stored password could be sent to any address.
            if (old.kind, &old.host, old.port, &old.user) != (server.kind, &server.host, server.port, &server.user) {
                return Err(refuse("The address or the user changed, so type the password again."));
            }
            (server.password, server.key) = (old.password, old.key);
        }
        server.connect(&self.runtime)?.list("")?;
        let mut list = self.list.lock().unwrap();
        let mut next = list.clone();
        match before.and_then(|before| next.iter().position(|old| old.name == before)) {
            Some(at) => next[at] = server,
            None => next.push(server),
        }
        self.keep(&mut list, next)
    }

    pub fn remove(&self, name: &str) -> io::Result<()> {
        let mut list = self.list.lock().unwrap();
        let next = list.iter().filter(|server| server.name != name).cloned().collect();
        self.keep(&mut list, next)
    }

    fn keep(&self, list: &mut Vec<Server>, next: Vec<Server>) -> io::Result<()> {
        write_whole(&self.path, &serde_json::to_vec(&next)?)?;
        *list = next;
        self.idle.lock().unwrap().clear();
        Ok(())
    }

    /// SSH servers turn people away when about ten sign in at once. After a while it goes on all the same, so that long
    /// downloads can't keep everybody else waiting.
    fn seat(&self, name: &str) -> Seat<'_> {
        let full = |busy: &mut HashMap<String, usize>| busy.get(name).is_some_and(|count| *count >= MOST);
        let busy = self.busy.lock().unwrap();
        let (mut busy, _) = self.freed.wait_timeout_while(busy, Duration::from_secs(10), full).unwrap();
        *busy.entry(name.into()).or_default() += 1;
        Seat(self, name.into())
    }

    /// Runs `work` on a connection of its own. After a failure the connection is closed, as nobody knows its state.
    pub fn with<T>(&self, name: &str, work: impl FnOnce(&mut dyn Link) -> io::Result<T>) -> io::Result<T> {
        let server = self.find(name)?;
        let _seat = self.seat(name);
        let mut link = loop {
            let waiting = {
                let mut idle = self.idle.lock().unwrap();
                for links in idle.values_mut() {
                    links.retain(|(since, _)| since.elapsed() < IDLE);
                }
                idle.get_mut(name).and_then(Vec::pop)
            };
            let Some((since, mut link)) = waiting else { break server.connect(&self.runtime)? };
            if since.elapsed() < Duration::from_secs(5) || link.is_alive() {
                break link;
            }
        };
        let result = work(&mut *link)?;
        // The server may have been changed or removed meanwhile.
        if self.find(name).is_ok_and(|now| now.host == server.host && now.user == server.user) {
            self.idle.lock().unwrap().entry(name.into()).or_default().push((Instant::now(), link));
        }
        Ok(result)
    }
}

fn unreachable(server: &Server, reason: impl Display) -> io::Error {
    problem(ErrorKind::NotConnected, format!("No connection to {} on port {}: {reason}", server.host, server.port))
}

// SFTP

struct Sftp {
    runtime: Handle,
    session: SftpSession,
    /// The connection ends when this goes.
    _connection: russh::client::Handle<Doorman>,
    folder: String,
}

/// Checks the key of the server before anything secret is sent.
struct Doorman {
    trusted: Option<String>,
    seen: Arc<Mutex<Option<String>>>,
}

impl russh::client::Handler for Doorman {
    type Error = russh::Error;

    async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let fingerprint = match key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.fingerprint(HashAlg::Sha256),
            PublicKeyOrCertificate::Certificate(certificate) => certificate.public_key().fingerprint(HashAlg::Sha256),
        };
        let fingerprint = fingerprint.to_string();
        let known = self.trusted.as_ref() == Some(&fingerprint);
        *self.seen.lock().unwrap() = Some(fingerprint);
        Ok(known)
    }
}

/// A connection over SSH that did not come about. `ConnectionReset` when the server hung up.
fn no_ssh(server: &Server, e: russh::Error) -> io::Error {
    use russh::Error as Ssh;
    let hung_up = match &e {
        Ssh::IO(e) => {
            matches!(
                e.kind(),
                // Windows says "aborted" where others say "reset".
                ErrorKind::ConnectionReset
                    | ErrorKind::ConnectionAborted
                    | ErrorKind::BrokenPipe
                    | ErrorKind::UnexpectedEof
            )
        }
        Ssh::Disconnect | Ssh::HUP | Ssh::SendError | Ssh::RecvError => true,
        _ => false,
    };
    if hung_up { problem(ErrorKind::ConnectionReset, format!("{e}")) } else { unreachable(server, e) }
}

impl Sftp {
    /// OpenSSH hangs up on some at random while ten others are signing in, and password guessers do that all day. So being
    /// hung up on is tried again, and nothing else is.
    async fn connect(server: &Server, runtime: &Handle) -> io::Result<Self> {
        for pause in [250, 1000] {
            match Self::connect_once(server, runtime).await {
                Err(e) if e.kind() == ErrorKind::ConnectionReset => {
                    tokio::time::sleep(Duration::from_millis(pause)).await;
                }
                done => return done,
            }
        }
        Self::connect_once(server, runtime).await.map_err(|e| match e.kind() {
            ErrorKind::ConnectionReset => unreachable(server, format!("the server hung up three times ({e}).")),
            _ => e,
        })
    }

    async fn connect_once(server: &Server, runtime: &Handle) -> io::Result<Self> {
        let mut config = russh::client::Config::default();
        config.keepalive_interval = Some(Duration::from_secs(20));
        config.nodelay = true;
        let seen = Arc::new(Mutex::new(None));
        let doorman = Doorman { trusted: server.trusted.clone(), seen: seen.clone() };
        let opening = russh::client::connect(Arc::new(config), (server.host.as_str(), server.port), doorman);
        let slow = |_| unreachable(server, "it did not answer in time.");
        let mut connection =
            timeout(PATIENCE, opening).await.map_err(slow)?.map_err(|e| match (&e, seen.lock().unwrap().take()) {
                (russh::Error::UnknownKey, Some(fingerprint)) => stranger(fingerprint, server.trusted.as_ref()),
                _ => no_ssh(server, e),
            })?;
        timeout(PATIENCE * 2, Self::sign_in(&mut connection, server)).await.map_err(slow)??;
        let opening = async {
            let channel = connection.channel_open_session().await?;
            channel.request_subsystem(true, "sftp").await?;
            Ok::<_, russh::Error>(channel)
        };
        let channel = timeout(PATIENCE, opening).await.map_err(slow)?.map_err(|e| no_ssh(server, e))?;
        let session = SftpSession::new(channel.into_stream()).await.map_err(|e| {
            unreachable(server, format!("signed in, but the server offers no file transfer over SSH ({e})."))
        })?;
        session.set_timeout(SILENCE.as_secs());
        Ok(Self { runtime: runtime.clone(), session, _connection: connection, folder: server.folder.clone() })
    }

    async fn sign_in(connection: &mut russh::client::Handle<Doorman>, server: &Server) -> io::Result<()> {
        use russh::client::KeyboardInteractiveAuthResponse as Answer;
        let failed = |e: russh::Error| no_ssh(server, e);
        if !server.key.is_empty() {
            let phrase = Some(server.password.as_str()).filter(|phrase| !phrase.is_empty());
            let key = decode_secret_key(&server.key, phrase).map_err(|e| {
                refuse(format!(
                    "The private key can't be opened ({e}). Check that it is complete and that its password is right."
                ))
            })?;
            let hash = connection.best_supported_rsa_hash().await.map_err(failed)?.flatten();
            let key = PrivateKeyWithHashAlg::new(Arc::new(key), hash);
            if connection.authenticate_publickey(&server.user, key).await.map_err(failed)?.success() {
                return Ok(());
            }
            return Err(problem(ErrorKind::PermissionDenied, "The server doesn't take this key for this user."));
        }
        if connection.authenticate_password(&server.user, &server.password).await.map_err(failed)?.success() {
            return Ok(());
        }
        // Some servers only ask for the password as a question.
        let mut answer =
            connection.authenticate_keyboard_interactive_start(&server.user, None).await.map_err(failed)?;
        for _ in 0..3 {
            let Answer::InfoRequest { prompts, .. } = &answer else { break };
            let replies = prompts.iter().map(|_| server.password.clone()).collect();
            answer = connection.authenticate_keyboard_interactive_respond(replies).await.map_err(failed)?;
        }
        if matches!(answer, Answer::Success) {
            return Ok(());
        }
        Err(problem(ErrorKind::PermissionDenied, "The server says that the user name or password is wrong."))
    }

    fn at(&self, path: &str) -> String {
        match (self.folder.trim_end_matches('/'), path) {
            ("", "") if self.folder.is_empty() => ".".into(),
            ("", "") => "/".into(),
            ("", path) if self.folder.is_empty() => path.into(),
            (folder, "") => folder.into(),
            (folder, path) => format!("{folder}/{path}"),
        }
    }
}

fn from_sftp(e: russh_sftp::client::error::Error) -> io::Error {
    use russh_sftp::client::error::Error as Sftp;
    match e {
        Sftp::Status(status) => match status.status_code {
            StatusCode::NoSuchFile => ErrorKind::NotFound.into(),
            StatusCode::PermissionDenied => {
                problem(ErrorKind::PermissionDenied, "The server doesn't allow this user to do that.")
            }
            _ => problem(ErrorKind::Other, format!("The server could not do that. It said: {}", status.error_message)),
        },
        Sftp::Timeout => problem(ErrorKind::TimedOut, "The server stopped answering."),
        other => problem(ErrorKind::Other, format!("The connection to the server failed: {other}")),
    }
}

fn from_metadata(name: String, meta: &russh_sftp::client::fs::Metadata) -> Entry {
    let modified = meta.mtime.map_or(0, |seconds| u64::from(seconds) * 1000);
    Entry { name, dir: meta.is_dir(), size: meta.size.unwrap_or(0), modified, link: false, version: String::new() }
}

impl Link for Sftp {
    fn list(&mut self, path: &str) -> io::Result<Vec<Entry>> {
        let folder = self.at(path);
        self.runtime.block_on(async {
            let mut entries = Vec::new();
            for item in self.session.read_dir(folder.clone()).await.map_err(from_sftp)? {
                let name = item.file_name().to_string();
                if !is_plain(&name) {
                    continue;
                }
                let meta = item.metadata();
                if !meta.is_symlink() {
                    entries.push(from_metadata(name, &meta));
                } else if let Ok(meta) = self.session.metadata(join(&folder, &name)).await {
                    // Links that lead nowhere are left out, as they are on this computer.
                    entries.push(Entry { link: true, ..from_metadata(name, &meta) });
                }
            }
            Ok(entries)
        })
    }

    fn rights(&mut self, path: &str) -> io::Result<Rights> {
        let meta = self.runtime.block_on(self.session.metadata(self.at(path))).map_err(from_sftp)?;
        let name = |name: Option<String>, id: Option<u32>| name.or_else(|| id.map(|id| id.to_string()));
        Ok(Rights {
            mode: meta.permissions.map(|mode| mode & 0o777),
            owner: name(meta.user.clone(), meta.uid),
            group: name(meta.group.clone(), meta.gid),
            mine: true,
        })
    }

    fn set_mode(&mut self, path: &str, mode: u32) -> io::Result<()> {
        let mut meta = russh_sftp::client::fs::Metadata::empty();
        meta.permissions = Some(mode);
        self.runtime.block_on(self.session.set_metadata(self.at(path), meta)).map_err(from_sftp)
    }

    fn stat(&mut self, path: &str) -> io::Result<Entry> {
        let meta = self.runtime.block_on(self.session.metadata(self.at(path))).map_err(from_sftp)?;
        Ok(from_metadata(name_of(path).into(), &meta))
    }

    fn read(&mut self, path: &str, to: &mut dyn Write, tick: Tick) -> io::Result<()> {
        let mut file = self.runtime.block_on(self.session.open(self.at(path))).map_err(from_sftp)?;
        let mut buffer = vec![0; BUFFER];
        loop {
            let length = self.runtime.block_on(file.read(&mut buffer))?;
            if length == 0 {
                return Ok(());
            }
            to.write_all(&buffer[..length])?;
            tick(length as u64)?;
        }
    }

    fn write(&mut self, path: &str, from: &mut dyn Read, tick: Tick) -> io::Result<()> {
        let mut file = self.runtime.block_on(self.session.create(self.at(path))).map_err(from_sftp)?;
        let mut buffer = vec![0; BUFFER];
        loop {
            let length = from.read(&mut buffer)?;
            if length == 0 {
                break;
            }
            self.runtime.block_on(file.write_all(&buffer[..length]))?;
            tick(length as u64)?;
        }
        // Closing is where a server reports a full disk.
        self.runtime.block_on(async {
            file.flush().await?;
            file.shutdown().await
        })
    }

    fn create_folder(&mut self, path: &str) -> io::Result<()> {
        self.runtime.block_on(self.session.create_dir(self.at(path))).map_err(from_sftp)
    }

    fn rename(&mut self, from: &str, to: &str) -> io::Result<()> {
        self.runtime.block_on(self.session.rename(self.at(from), self.at(to))).map_err(from_sftp)
    }

    fn replace(&mut self, from: &str, to: &str) -> io::Result<()> {
        // In one step where the server can do that, so the file is never missing.
        if self.runtime.block_on(self.session.posix_rename(self.at(from), self.at(to))).map_err(from_sftp)? {
            return Ok(());
        }
        self.replace_in_steps(from, to)
    }

    fn remove_file(&mut self, path: &str) -> io::Result<()> {
        self.runtime.block_on(self.session.remove_file(self.at(path))).map_err(from_sftp)
    }

    fn remove_folder(&mut self, path: &str) -> io::Result<()> {
        self.runtime.block_on(self.session.remove_dir(self.at(path))).map_err(from_sftp)
    }

    fn is_alive(&mut self) -> bool {
        let asking = self.session.canonicalize(".");
        self.runtime
            .block_on(async { timeout(Duration::from_secs(3), asking).await })
            .is_ok_and(|answer| answer.is_ok())
    }
}

// FTP and FTPS

struct Ftp {
    stream: FtpStream,
    /// Whether the server knows `MLSD`, the list made for programs.
    lists_well: bool,
}

/// Accepts certificates of known authorities, and the one that the owner accepted.
#[derive(Debug)]
struct Pinned {
    authorities: Arc<WebPkiServerVerifier>,
    trusted: Option<String>,
    seen: Arc<Mutex<Option<String>>>,
}

impl ServerCertVerifier for Pinned {
    fn verify_server_cert(
        &self,
        certificate: &CertificateDer<'_>,
        between: &[CertificateDer<'_>],
        name: &ServerName<'_>,
        ocsp: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        let digest = ring::digest::digest(&ring::digest::SHA256, certificate);
        let pairs: Vec<String> = digest.as_ref().iter().map(|byte| format!("{byte:02X}")).collect();
        let fingerprint = format!("SHA256:{}", pairs.join(":"));
        if self.trusted.as_ref() == Some(&fingerprint) {
            return Ok(ServerCertVerified::assertion());
        }
        self.authorities.verify_server_cert(certificate, between, name, ocsp, now).inspect_err(|_| {
            *self.seen.lock().unwrap() = Some(fingerprint);
        })
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        certificate: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.authorities.verify_tls12_signature(message, certificate, signature)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        certificate: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        self.authorities.verify_tls13_signature(message, certificate, signature)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.authorities.supported_verify_schemes()
    }
}

fn dial(address: SocketAddr) -> io::Result<TcpStream> {
    let stream = TcpStream::connect_timeout(&address, PATIENCE)?;
    stream.set_read_timeout(Some(SILENCE))?;
    stream.set_write_timeout(Some(SILENCE))?;
    stream.set_nodelay(true)?;
    Ok(stream)
}

impl Ftp {
    fn connect(server: &Server) -> io::Result<Self> {
        let addresses = (server.host.as_str(), server.port).to_socket_addrs().map_err(|e| unreachable(server, e))?;
        let mut last = io::Error::other("the address leads nowhere.");
        let socket = addresses.map(dial).find_map(|answer| answer.map_err(|e| last = e).ok());
        let socket = socket.ok_or_else(|| unreachable(server, last))?;
        let six = socket.peer_addr()?.is_ipv6();

        let seen = Arc::new(Mutex::new(None));
        let failed = |e: FtpError| match seen.lock().unwrap().take() {
            Some(fingerprint) => stranger(fingerprint, server.trusted.as_ref()),
            None => unreachable(server, e),
        };
        let mut stream = if server.kind == Kind::Ftps {
            let tls = tls(server.trusted.clone(), seen.clone())?;
            if server.port == 990 {
                FtpStream::connect_secure_implicit_with_stream(socket, tls, &server.host).map_err(failed)?
            } else {
                let stream = FtpStream::connect_with_stream(socket).map_err(failed)?;
                stream.into_secure(tls, &server.host).map_err(failed)?
            }
        } else {
            FtpStream::connect_with_stream(socket).map_err(failed)?
        };
        stream = stream.passive_stream_builder(|address| dial(address).map_err(FtpError::ConnectionError));
        // Files come from the server itself, whatever address it names.
        stream.set_passive_nat_workaround(true);
        if six {
            stream.set_mode(Mode::ExtendedPassive);
        }
        stream.login(&server.user, &server.password).map_err(|e| match e {
            FtpError::UnexpectedResponse(_) => {
                problem(ErrorKind::PermissionDenied, "The server says that the user name or password is wrong.")
            }
            e => failed(e),
        })?;
        let _ = stream.opts("UTF8", Some("ON")); // Many servers do this anyway and refuse to be asked.
        stream.transfer_type(FileType::Binary).map_err(from_ftp)?;
        if !server.folder.is_empty() {
            stream.cwd(&server.folder).map_err(from_ftp)?;
        }
        Ok(Self { stream, lists_well: true })
    }
}

type FtpStream = ImplFtpStream<TlsSocket>;

/// TLS for the FTP library. Its own feature for rustls also brings a second crypto library, in C, that is hard to build for
/// other systems.
#[derive(Debug)]
struct Tls(Arc<ClientConfig>);

#[derive(Debug)]
struct TlsSocket(StreamOwned<ClientConnection, TcpStream>);

impl TlsConnector for Tls {
    type Stream = TlsSocket;

    fn connect(&self, domain: &str, stream: TcpStream) -> FtpResult<TlsSocket> {
        let secure = |e: &dyn std::fmt::Display| FtpError::SecureError(e.to_string());
        let name = ServerName::try_from(domain.to_string()).map_err(|e| secure(&e))?;
        let connection = ClientConnection::new(self.0.clone(), name).map_err(|e| secure(&e))?;
        Ok(TlsSocket(StreamOwned::new(connection, stream)))
    }
}

impl TlsStream for TlsSocket {
    type InnerStream = StreamOwned<ClientConnection, TcpStream>;

    fn tcp_stream(self) -> FtpResult<TcpStream> {
        self.0.sock.try_clone().map_err(FtpError::ConnectionError)
    }

    fn get_ref(&self) -> &TcpStream {
        &self.0.sock
    }

    fn mut_ref(&mut self) -> &mut Self::InnerStream {
        &mut self.0
    }
}

impl Drop for TlsSocket {
    /// Servers take an upload for complete only when the connection says goodbye. A failure shows in the server's reply.
    fn drop(&mut self) {
        let _ = self.0.flush();
        self.0.conn.send_close_notify();
        let _ = self.0.conn.write_tls(&mut self.0.sock);
    }
}

/// The algorithms for every TLS connection. The other choice needs a C compiler and CMake for every platform.
#[expect(deprecated, reason = "only because it lacks post-quantum algorithms")]
pub fn crypto() -> CryptoProvider {
    rustls::crypto::ring::default_provider()
}

fn tls(trusted: Option<String>, seen: Arc<Mutex<Option<String>>>) -> io::Result<Tls> {
    let provider = Arc::new(crypto());
    let roots = Arc::new(RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.into() });
    let authorities =
        WebPkiServerVerifier::builder_with_provider(roots, provider.clone()).build().map_err(io::Error::other)?;
    let config = ClientConfig::builder_with_provider(provider)
        // Many servers accept a file only over a connection that resumes the session of the first one. In TLS 1.2 that
        // works any number of times. In TLS 1.3 every resumption uses up a ticket, and uploads never bring new ones.
        .with_protocol_versions(&[&rustls::version::TLS12])
        .map_err(io::Error::other)?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(Pinned { authorities, trusted, seen }))
        .with_no_client_auth();
    Ok(Tls(Arc::new(config)))
}

fn from_ftp(e: FtpError) -> io::Error {
    match e {
        // An error of our own, like a stop or a full disk, keeps its words.
        FtpError::ConnectionError(e) => e,
        FtpError::UnexpectedResponse(answer) => {
            let words = String::from_utf8_lossy(&answer.body).trim().to_owned();
            problem(ErrorKind::Other, format!("The server could not do that. It said: {words}"))
        }
        other => problem(ErrorKind::Other, format!("The connection to the server failed: {other}")),
    }
}

/// Starting with `./` keeps a name like `-la` from being read as an option.
fn here(path: &str) -> String {
    format!("./{path}")
}

fn pass(from: &mut dyn Read, to: &mut dyn Write, tick: Tick) -> io::Result<()> {
    let mut buffer = vec![0; BUFFER];
    loop {
        match from.read(&mut buffer) {
            Ok(0) => return Ok(()),
            Ok(length) => {
                to.write_all(&buffer[..length])?;
                tick(length as u64)?;
            }
            Err(e) if e.kind() == ErrorKind::Interrupted && e.get_ref().is_none() => {}
            Err(e) => return Err(e),
        }
    }
}

/// Counts what is read from it, and stops when the owner says so.
struct Counted<'a>(&'a mut dyn Read, Tick<'a>);

impl Read for Counted<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let length = self.0.read(buffer)?;
        // Not `Interrupted`: that would only make the caller try again.
        (self.1)(length as u64).map_err(|e| io::Error::other(e.to_string()))?;
        Ok(length)
    }
}

impl Link for Ftp {
    fn set_mode(&mut self, path: &str, mode: u32) -> io::Result<()> {
        self.stream.site(format!("CHMOD {mode:o} {}", here(path))).map(|_| ()).map_err(from_ftp)
    }

    fn list(&mut self, path: &str) -> io::Result<Vec<Entry>> {
        let folder = here(path);
        let lines = if self.lists_well { self.stream.mlsd(Some(&folder)) } else { self.stream.list(Some(&folder)) };
        let lines = match lines {
            Err(FtpError::UnexpectedResponse(answer)) if self.lists_well && !answer.body.starts_with(b"550") => {
                self.lists_well = false;
                return self.list(path);
            }
            lines => lines.map_err(from_ftp)?,
        };
        let parse = |line: &String| {
            if self.lists_well {
                // The folder itself and the one above it are in this list as well.
                let kind = line.to_ascii_lowercase();
                let own = kind.contains("type=cdir") || kind.contains("type=pdir");
                return (!own).then(|| ListParser::parse_mlsd(line).ok()).flatten();
            }
            ListParser::parse_posix(line).or_else(|_| ListParser::parse_dos(line)).ok()
        };
        let files = lines.iter().filter_map(parse).filter(|file| is_plain(file.name()));
        Ok(files
            .map(|file| Entry {
                name: file.name().into(),
                dir: file.is_directory(),
                size: if file.is_directory() { 0 } else { file.size() as u64 },
                modified: millis(file.modified()),
                link: file.is_symlink(),
                version: String::new(),
            })
            .collect())
    }

    fn read(&mut self, path: &str, to: &mut dyn Write, tick: Tick) -> io::Result<()> {
        let work = |from: &mut dyn Read| pass(from, to, tick).map_err(FtpError::ConnectionError);
        self.stream.retr(&here(path), work).map_err(from_ftp)
    }

    fn write(&mut self, path: &str, from: &mut dyn Read, tick: Tick) -> io::Result<()> {
        self.stream.put_file(here(path), &mut Counted(from, tick)).map(drop).map_err(from_ftp)
    }

    fn create_folder(&mut self, path: &str) -> io::Result<()> {
        self.stream.mkdir(here(path)).map_err(from_ftp)
    }

    fn rename(&mut self, from: &str, to: &str) -> io::Result<()> {
        self.stream.rename(here(from), here(to)).map_err(from_ftp)
    }

    fn remove_file(&mut self, path: &str) -> io::Result<()> {
        self.stream.rm(here(path)).map_err(from_ftp)
    }

    fn remove_folder(&mut self, path: &str) -> io::Result<()> {
        self.stream.rmdir(here(path)).map_err(from_ftp)
    }

    fn is_alive(&mut self) -> bool {
        self.stream.noop().is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn a_server_that_hangs_up_is_asked_three_times() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let server = Server {
            name: "Busy".into(),
            kind: Kind::Sftp,
            host: "127.0.0.1".into(),
            port: listener.local_addr().unwrap().port(),
            user: "tester".into(),
            folder: String::new(),
            password: "secret".into(),
            key: String::new(),
            trusted: None,
        };
        let runtime = tokio::runtime::Runtime::new().unwrap();
        let door = std::thread::spawn(move || (0..3).filter(|_| listener.accept().is_ok()).count());
        let e = server.connect(runtime.handle()).err().unwrap();
        assert_eq!(e.kind(), ErrorKind::NotConnected);
        assert!(e.to_string().contains("hung up three times"), "{e}");
        assert_eq!(door.join().unwrap(), 3);
        // Nobody listens there any more, and that is said at once.
        let begun = Instant::now();
        assert_eq!(server.connect(runtime.handle()).err().unwrap().kind(), ErrorKind::NotConnected);
        // Three tries pause for 1.25 seconds, so this was one. Windows itself knocks for two seconds, three times that for three.
        assert!(begun.elapsed() < Duration::from_millis(if cfg!(windows) { 4000 } else { 1000 }));
    }
}
