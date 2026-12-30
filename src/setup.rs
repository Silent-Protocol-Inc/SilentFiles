//! The first start: a one-time code from the terminal opens the page on which the owner makes the account.

use std::{
    fs::{self, File, OpenOptions},
    io::{self, ErrorKind},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use subtle::ConstantTimeEq;

use crate::{
    auth::{self, Auth, Refused, SHORTEST_PASSWORD},
    problem::{problem, refuse},
    visitor::{now, write_whole},
};

/// How long a code is good for, and how long the page may rest between two steps.
pub const WHILE: Duration = Duration::from_secs(15 * 60);
const LONGEST_NAME: usize = 40;
/// Only there while a setup is open.
const FILE: &str = "setup.json";
/// Files that show that a data folder was in use.
const USED: &[&str] = &[
    "activity.jsonl",
    "access.jsonl",
    "github.json",
    "labels.json",
    "servers.json",
    "shares.json",
    "stills",
    "trash.json",
    "versions",
];

#[derive(Serialize, Deserialize)]
struct Kept {
    /// A new code gets a new number, which ends what was begun with the one before.
    number: String,
    /// The hash of the code. Empty once it was used.
    code: String,
    until: u64,
}

/// What the browser that typed the code may go on with.
struct Grant {
    token: String,
    number: String,
    since: Instant,
    owner: Option<Owner>,
}

struct Owner {
    name: String,
    password: String,
}

pub struct Setup {
    data: PathBuf,
    folder: PathBuf,
    /// The address other than this computer's own names at which setup may happen.
    origin: Option<String>,
    grant: Mutex<Option<Grant>>,
}

#[derive(Serialize)]
pub struct Place {
    folder: String,
    writable: bool,
    free: u64,
    total: u64,
}

/// Whether this start opens the setup. A folder that was in use and lost its account is never taken for a new one.
pub fn begins(data: &Path, wanted: bool, password_chosen: bool) -> io::Result<bool> {
    let has = |name: &str| data.join(name).try_exists();
    if password_chosen || has(auth::FILE)? || has(auth::RESET)? {
        return Ok(false);
    }
    if has(FILE)? {
        return Ok(wanted);
    }
    for name in USED {
        if has(name)? {
            return Err(refuse(
                "the account is missing although SilentFiles was used with this folder before. \
                 Run `silentfiles --reset-sign-in FOLDER` with the same folder, then start again",
            ));
        }
    }
    for entry in fs::read_dir(data)? {
        let name = entry?.file_name();
        // Leftovers of a start that broke off, and what a new disk holds.
        if name != "lost+found" && !name.to_string_lossy().starts_with("setup.") {
            return Ok(false);
        }
    }
    Ok(wanted)
}

/// Makes a new code and ends every setup that was begun with an older one.
pub fn issue(data: &Path) -> io::Result<String> {
    let _lock = lock(data)?;
    let code = auth::base32(&auth::random_bytes(16));
    let kept = Kept { number: auth::random_hex(8), code: auth::sha256(&code), until: now() + WHILE.as_secs() };
    write_whole(&data.join(FILE), &serde_json::to_vec(&kept)?)?;
    let letters: Vec<char> = code.chars().collect();
    Ok(letters.chunks(4).map(|part| part.iter().collect::<String>()).collect::<Vec<_>>().join("-"))
}

/// A new code for a server that runs already.
pub fn issue_again(data: &Path) -> io::Result<String> {
    if data.join(auth::FILE).try_exists()? {
        return Err(refuse("this folder is set up already. Sign in with your password"));
    }
    if !data.join(FILE).try_exists()? {
        return Err(refuse("no setup is open for this folder. Start SilentFiles with it first"));
    }
    issue(data)
}

/// Keeps other processes with the same data folder out until the file is dropped.
fn lock(data: &Path) -> io::Result<File> {
    let file = OpenOptions::new().write(true).create(true).truncate(false).open(data.join("setup.lock"))?;
    #[cfg(unix)]
    rustix::fs::flock(&file, rustix::fs::FlockOperation::LockExclusive)?;
    #[cfg(not(unix))]
    file.lock()?;
    Ok(file)
}

fn over() -> io::Error {
    problem(
        ErrorKind::PermissionDenied,
        "This setup took too long or was started again. Request a new code from the server terminal.",
    )
}

/// A label for people. It is never used to find or to check anything.
pub fn label(text: &str, what: &str) -> io::Result<String> {
    let text = text.trim();
    if text.chars().count() > LONGEST_NAME {
        return Err(refuse(format!("The {what} can have at most {LONGEST_NAME} characters.")));
    }
    if text.contains(char::is_control) {
        return Err(refuse(format!("The {what} can't hold line breaks.")));
    }
    Ok(text.into())
}

impl Setup {
    pub fn new(data: &Path, folder: &Path, origin: Option<String>) -> Self {
        Self { data: data.into(), folder: folder.into(), origin, grant: Mutex::new(None) }
    }

    /// Plain HTTP is fine on this computer, which a tunnel also ends at. Everywhere else the owner has to name the address.
    pub fn may_happen_at(&self, name: &str, origin: &str) -> bool {
        matches!(name, "localhost" | "127.0.0.1" | "[::1]") || self.origin.as_deref() == Some(origin)
    }

    fn kept(&self) -> io::Result<Kept> {
        match fs::read(self.data.join(FILE)) {
            Ok(text) => Ok(serde_json::from_slice(&text)?),
            Err(e) if e.kind() == ErrorKind::NotFound => Err(over()),
            Err(e) => Err(e),
        }
    }

    /// Trades the code for a token that only the setup knows. A code works once.
    pub fn enter(&self, auth: &Auth, code: &str) -> io::Result<Result<String, Refused>> {
        if let Err(refused) = auth.count_try() {
            return Ok(Err(refused));
        }
        let code: String = code.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_uppercase();
        let _lock = lock(&self.data)?;
        if auth.is_set_up() {
            return Err(done());
        }
        let mut kept = self.kept()?;
        let right = bool::from(auth::sha256(&code).as_bytes().ct_eq(kept.code.as_bytes()));
        if !right || kept.until < now() {
            return Ok(Err(Refused::Wrong));
        }
        kept.code.clear();
        write_whole(&self.data.join(FILE), &serde_json::to_vec(&kept)?)?;
        auth.forgive_try();
        let token = auth::random_hex(32);
        let grant = Grant { token: auth::sha256(&token), number: kept.number, since: Instant::now(), owner: None };
        *self.grant.lock().unwrap_or_else(PoisonError::into_inner) = Some(grant);
        Ok(Ok(token))
    }

    /// The setup that this token belongs to, unless its time is over or a newer code was made.
    fn granted(&self, token: &str) -> io::Result<MutexGuard<'_, Option<Grant>>> {
        let number = self.kept()?.number;
        let mut grant = self.grant.lock().unwrap_or_else(PoisonError::into_inner);
        let hash = auth::sha256(token);
        match grant.as_mut() {
            Some(known)
                if known.since.elapsed() < WHILE
                    && known.number == number
                    && bool::from(known.token.as_bytes().ct_eq(hash.as_bytes())) =>
            {
                known.since = Instant::now();
                Ok(grant)
            }
            _ => Err(over()),
        }
    }

    /// The name of the owner so far, if this browser may go on.
    pub fn progress(&self, token: &str) -> Option<Option<String>> {
        let grant = self.granted(token).ok()?;
        Some(grant.as_ref()?.owner.as_ref().map(|owner| owner.name.clone()))
    }

    /// Checks and keeps the owner in memory. Nothing is saved yet, and of the password only the hash stays.
    pub fn stage(&self, token: &str, name: &str, password: &str) -> io::Result<()> {
        drop(self.granted(token)?);
        let name = label(name, "username")?;
        if name.is_empty() {
            return Err(refuse("Enter a username."));
        }
        if password.chars().count() < SHORTEST_PASSWORD {
            return Err(refuse(format!("The password needs at least {SHORTEST_PASSWORD} characters.")));
        }
        let password = auth::hash(password)?; // Slow, so nobody waits for it.
        if let Some(grant) = self.granted(token)?.as_mut() {
            grant.owner = Some(Owner { name, password });
        }
        Ok(())
    }

    pub fn place(&self, token: &str) -> io::Result<Place> {
        drop(self.granted(token)?);
        fs::read_dir(&self.folder)?;
        Ok(Place {
            folder: self.folder.canonicalize()?.to_string_lossy().into_owned(),
            writable: writable(&self.folder),
            free: fs4::available_space(&self.folder)?,
            total: fs4::total_space(&self.folder)?,
        })
    }

    /// Makes the one account and signs its owner in. Of two browsers or processes, the first wins.
    pub fn finish(&self, auth: &Auth, token: &str, instance: &str) -> io::Result<String> {
        let instance = label(instance, "name")?;
        let _lock = lock(&self.data)?;
        if auth.is_set_up() {
            return Err(done());
        }
        let mut grant = self.granted(token)?;
        let owner = grant.as_ref().and_then(|grant| grant.owner.as_ref());
        let owner = owner.ok_or_else(|| refuse("Create your owner account first."))?;
        let session = auth.register(&owner.name, &instance, &owner.password)?;
        *grant = None;
        for name in [FILE, "setup.lock"] {
            let _ = fs::remove_file(self.data.join(name)); // The account decides, so leftovers open nothing.
        }
        Ok(session)
    }
}

fn done() -> io::Error {
    problem(ErrorKind::AlreadyExists, "SilentFiles is set up already. Sign in with your password.")
}

fn writable(folder: &Path) -> bool {
    #[cfg(unix)]
    return rustix::fs::access(folder, rustix::fs::Access::WRITE_OK | rustix::fs::Access::EXEC_OK).is_ok();
    #[cfg(not(unix))]
    fs::metadata(folder).is_ok_and(|meta| !meta.permissions().readonly())
}

#[cfg(test)]
mod tests {
    use std::sync::LazyLock;

    use super::*;

    static PASSWORD: LazyLock<String> = LazyLock::new(|| auth::random_hex(8));

    fn folders() -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path().join("data");
        fs::create_dir(&data).unwrap();
        (tmp, data)
    }

    fn server(data: &Path) -> (Auth, Setup) {
        (Auth::waiting(data), Setup::new(data, data.parent().unwrap(), None))
    }

    #[test]
    fn only_an_empty_folder_opens_the_setup() {
        let (_tmp, data) = folders();
        assert!(begins(&data, true, false).unwrap());
        assert!(!begins(&data, false, false).unwrap() && !begins(&data, true, true).unwrap());
        fs::create_dir(data.join("lost+found")).unwrap();
        issue(&data).unwrap();
        fs::write(data.join("activity.jsonl"), "").unwrap(); // Written while the setup is open.
        assert!(begins(&data, true, false).unwrap(), "a restart goes on with the setup");
        assert!(!begins(&data, false, false).unwrap());
        fs::remove_file(data.join(FILE)).unwrap();
        assert!(begins(&data, true, false).unwrap_err().to_string().contains("--reset-sign-in"));
        assert!(!begins(&data, true, true).unwrap());
        // A reset leads to a new password in the terminal, never to an open setup.
        Auth::reset(&data).unwrap();
        assert!(!begins(&data, true, false).unwrap());
        let (_, made) = Auth::open(&data, None).unwrap();
        assert!(made.is_some() && !data.join(auth::RESET).exists());
        assert!(!begins(&data, true, false).unwrap());
        fs::write(data.join(auth::FILE), "{ damaged").unwrap();
        assert!(!begins(&data, true, false).unwrap() && Auth::open(&data, None).is_err());
        // Files of somebody else are no sign of an earlier use, nor of an empty folder.
        let (_tmp, data) = folders();
        fs::write(data.join("notes.txt"), "").unwrap();
        assert!(!begins(&data, true, false).unwrap());
    }

    #[test]
    fn a_code_works_once_and_a_new_one_ends_what_was_begun() {
        let (_tmp, data) = folders();
        assert!(issue_again(&data).is_err());
        let first = issue(&data).unwrap();
        assert_eq!(first.len(), 26 + 6);
        assert!(!fs::read_to_string(data.join(FILE)).unwrap().contains(&first.replace('-', "")));
        let (auth, setup) = server(&data);
        assert_eq!(setup.enter(&auth, "nope").unwrap(), Err(Refused::Wrong));
        assert_eq!(setup.enter(&auth, "").unwrap(), Err(Refused::Wrong));
        let token = setup.enter(&auth, &format!(" {} ", first.to_lowercase())).unwrap().unwrap();
        assert_eq!(setup.enter(&auth, &first).unwrap(), Err(Refused::Wrong));
        assert_eq!(setup.enter(&auth, "").unwrap(), Err(Refused::Wrong), "a used code leaves no empty one");
        assert_eq!(setup.progress(&token), Some(None));
        assert!(setup.progress("made up").is_none());
        let second = issue_again(&data).unwrap();
        assert!(setup.progress(&token).is_none() && setup.stage(&token, "me", &PASSWORD).is_err());
        let mut kept = setup.kept().unwrap();
        kept.until = now() - 1;
        write_whole(&data.join(FILE), &serde_json::to_vec(&kept).unwrap()).unwrap();
        assert_eq!(setup.enter(&auth, &second).unwrap(), Err(Refused::Wrong), "its time is over");
        for _ in 0..10 {
            let _ = setup.enter(&auth, "nope");
        }
        assert_eq!(setup.enter(&auth, "nope").unwrap(), Err(Refused::TooManyTries));
    }

    #[test]
    fn exactly_one_owner_is_made() {
        let (_tmp, data) = folders();
        let code = issue(&data).unwrap();
        let ((auth, setup), (other, late)) = (server(&data), server(&data));
        let token = setup.enter(&auth, &code).unwrap().unwrap();
        assert!(setup.finish(&auth, &token, "").is_err(), "there is no owner yet");
        assert!(setup.stage(&token, " ", &PASSWORD).is_err() && setup.stage(&token, "me", &PASSWORD[..5]).is_err());
        assert!(setup.stage(&token, "a\nb", &PASSWORD).is_err());
        setup.stage(&token, " Sans ", &PASSWORD).unwrap();
        assert_eq!(setup.progress(&token), Some(Some("Sans".into())));
        assert!(setup.place(&token).unwrap().writable);
        assert!(
            !data.join(auth::FILE).exists()
                && auth.sign_in("", &PASSWORD).is_err()
                && auth.sign_in("", &PASSWORD[..0]).is_err()
        );
        let session = setup.finish(&auth, &token, "Home").unwrap();
        assert!(auth.is_signed_in(&session));
        assert_eq!(setup.finish(&auth, &token, "").unwrap_err().kind(), ErrorKind::AlreadyExists);
        // Another process that still waits hears of it, and lets the owner in.
        assert_eq!(late.enter(&other, &code).unwrap_err().kind(), ErrorKind::AlreadyExists);
        assert!(other.sign_in("", &PASSWORD).is_ok());
        assert!(issue_again(&data).is_err() && !data.join(FILE).exists());
        let (again, made) = Auth::open(&data, Some(&auth::random_hex(8))).unwrap();
        assert!(made.is_none() && again.is_signed_in(&session) && again.sign_in("", &PASSWORD).is_ok());
    }

    #[test]
    fn many_at_once_still_make_one_owner() {
        let (_tmp, data) = folders();
        let code = issue(&data).unwrap();
        let (auth, setup) = server(&data);
        let token = setup.enter(&auth, &code).unwrap().unwrap();
        setup.stage(&token, "me", &PASSWORD).unwrap();
        let made = std::thread::scope(|scope| {
            let all: Vec<_> = (0..8).map(|_| scope.spawn(|| setup.finish(&auth, &token, "").is_ok())).collect();
            all.into_iter().map(|one| one.join().unwrap()).filter(|ok| *ok).count()
        });
        assert_eq!(made, 1);
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_save_leaves_no_owner_and_can_be_tried_again() {
        let (_tmp, data) = folders();
        let code = issue(&data).unwrap();
        let (auth, setup) = server(&data);
        let token = setup.enter(&auth, &code).unwrap().unwrap();
        setup.stage(&token, "me", &PASSWORD).unwrap();
        fs::create_dir(data.join("account.new")).unwrap(); // The file can't be written.
        assert!(setup.finish(&auth, &token, "").is_err());
        assert!(!auth.is_set_up() && setup.progress(&token).is_some());
        fs::remove_dir(data.join("account.new")).unwrap();
        setup.finish(&auth, &token, "").unwrap();
    }
}
