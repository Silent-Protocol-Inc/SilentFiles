//! The owner's account: password, two-step codes, passkeys and signed-in devices, kept in one file.

use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant},
};

use argon2::{Argon2, PasswordHasher, PasswordVerifier, password_hash::phc::PasswordHash};
use ring::{digest, hmac};
use serde::{Deserialize, Serialize};
use subtle::ConstantTimeEq;
use webauthn_rs::prelude::*;

use crate::{
    problem::{problem, refuse},
    setup::label,
    visitor::{Visitor, current, now, write_whole},
};

pub const SESSION: Duration = Duration::from_secs(7 * 24 * 60 * 60);
pub const SHORTEST_PASSWORD: usize = 12;
pub const FILE: &str = "account.json";
/// Says that the account was removed on purpose, so that the next start makes a password.
pub const RESET: &str = "account.reset";
const WINDOW: Duration = Duration::from_secs(60);
const MAX_FAILURES: usize = 10;
/// From all addresses together, against guessing from many at once.
const MAX_FAILURES_TOGETHER: usize = 100;
/// Wrong codes in a day. Whoever types codes already has the password, and a minute's limit alone leaves time to guess.
const MAX_WRONG_CODES: usize = 50;
const DAY: Duration = Duration::from_secs(24 * 60 * 60);
/// How long the second half of a sign-in or a setup may take.
const TICKET: Duration = Duration::from_secs(5 * 60);
const STEP: u64 = 30;
const RECOVERY_CODES: usize = 10;

pub struct Auth {
    path: PathBuf,
    state: Mutex<State>,
}

struct State {
    account: Account,
    failures: Vec<(Instant, String)>,
    wrong_codes: Vec<Instant>,
    /// Sign-ins and setups that wait for their second half.
    tickets: HashMap<String, (Instant, Ticket)>,
}

enum Ticket {
    Code,
    SignIn(Box<PasskeyAuthentication>, String),
    AddPasskey(Box<PasskeyRegistration>, String),
    TwoStep(Vec<u8>),
}

#[derive(Default, Serialize, Deserialize)]
struct Account {
    /// What the owner is called, and what this SilentFiles is called. Only labels.
    #[serde(default)]
    owner: String,
    #[serde(default)]
    instance: String,
    email: String,
    password: String,
    /// Set once the owner chose a password in the settings. From then on it wins over SILENTFILES_PASSWORD.
    own_password: bool,
    two_step: Option<TwoStep>,
    passkeys: Vec<OwnedPasskey>,
    sessions: Vec<Session>,
}

#[derive(Serialize, Deserialize)]
struct TwoStep {
    secret: String,
    /// The last step a code was used for, so that no code works twice.
    last: u64,
    /// Hashes of the unused recovery codes.
    recovery: Vec<String>,
}

#[derive(Serialize, Deserialize)]
struct OwnedPasskey {
    id: String,
    name: String,
    /// The site name it was made for. Browsers offer it only there.
    site: String,
    added: u64,
    used: Option<u64>,
    key: Passkey,
}

#[derive(Clone, Serialize, Deserialize)]
struct Session {
    id: String,
    /// The token itself is only in the browser.
    hash: String,
    since: u64,
    seen: u64,
    how: String,
    visitor: Visitor,
}

#[derive(Debug, PartialEq)]
pub enum Refused {
    Wrong,
    TooManyTries,
    TooManyCodes,
}

#[derive(Debug, PartialEq)]
pub enum SignedIn {
    /// The session token.
    Done(String),
    /// The password was right; a code has to follow, together with this ticket.
    CodeNeeded(String),
}

/// What the settings page shows.
#[derive(Serialize)]
pub struct Overview {
    owner: String,
    instance: String,
    email: String,
    own_password: bool,
    two_step: bool,
    recovery_codes: usize,
    passkeys: Vec<PasskeyInfo>,
    sessions: Vec<SessionInfo>,
}

#[derive(Serialize)]
struct PasskeyInfo {
    id: String,
    name: String,
    site: String,
    added: u64,
    used: Option<u64>,
}

#[derive(Serialize)]
struct SessionInfo {
    id: String,
    since: u64,
    seen: u64,
    how: String,
    this: bool,
    #[serde(flatten)]
    visitor: Visitor,
}

impl Auth {
    /// Opens the account. `chosen` is the password from the environment. Without one, the first start makes a password
    /// and returns it, to be shown once.
    pub fn open(folder: &Path, chosen: Option<&str>) -> io::Result<(Self, Option<String>)> {
        let path = folder.join(FILE);
        let mut account = read(&path)?.unwrap_or_default();
        let mut made = None;
        if let Some(chosen) = chosen.filter(|_| !account.own_password) {
            if !matches(chosen, &account.password) {
                account.password = hash(chosen)?;
                account.sessions.clear();
            }
        } else if account.password.is_empty() {
            let password = random_hex(8);
            account.password = hash(&password)?;
            made = Some(password);
        }
        let auth = Self::with(path, account);
        auth.save(&auth.state.lock().unwrap().account)?;
        for done in [RESET, "setup.json"] {
            match fs::remove_file(folder.join(done)) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
        Ok((auth, made))
    }

    /// Before the owner has set SilentFiles up. Nobody can sign in, and nothing is written.
    pub fn waiting(folder: &Path) -> Self {
        Self::with(folder.join(FILE), Account::default())
    }

    fn with(path: PathBuf, account: Account) -> Self {
        let state = State { account, failures: Vec::new(), wrong_codes: Vec::new(), tickets: HashMap::new() };
        Self { path, state: Mutex::new(state) }
    }

    /// Whether there is an owner. Another process with the same data folder may just have made one.
    pub fn is_set_up(&self) -> bool {
        let mut state = self.state.lock().unwrap();
        if state.account.password.is_empty() {
            match read(&self.path) {
                Ok(Some(account)) => state.account = account,
                Ok(None) => return false,
                // Whatever is there is not nothing, so no second owner is made.
                Err(e) => tracing::error!("cannot read {}: {e}", self.path.display()),
            }
        }
        true
    }

    /// Makes the one account, with its first session. Both are saved in one step or not at all.
    pub fn register(&self, owner: &str, instance: &str, password: &str) -> io::Result<String> {
        let (token, session) = new_session("Setup");
        let account = Account {
            owner: owner.into(),
            instance: instance.into(),
            password: password.into(),
            own_password: true,
            sessions: vec![session],
            ..Account::default()
        };
        let mut state = self.state.lock().unwrap();
        self.save(&account)?;
        state.account = account;
        Ok(token)
    }

    pub fn set_names(&self, owner: &str, instance: &str) -> io::Result<()> {
        let (owner, instance) = (label(owner, "username")?, label(instance, "name")?);
        let mut state = self.state.lock().unwrap();
        (state.account.owner, state.account.instance) = (owner, instance);
        self.save(&state.account)
    }

    /// Counts a try with the code of the setup like one with a password.
    pub fn count_try(&self) -> Result<(), Refused> {
        self.allow_try().map(|_| ())
    }

    pub fn forgive_try(&self) {
        self.state.lock().unwrap().succeed();
    }

    /// Forgets the account and the keys, so the next start makes a new password. Files are not touched.
    pub fn reset(folder: &Path) -> io::Result<()> {
        write_whole(&folder.join(RESET), b"")?;
        for gone in [FILE, crate::keys::FILE] {
            match fs::remove_file(folder.join(gone)) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
                _ => {}
            }
        }
        Ok(())
    }

    fn save(&self, account: &Account) -> io::Result<()> {
        if account.password.is_empty() {
            return Err(refuse("SilentFiles is not set up yet."));
        }
        write_whole(&self.path, &serde_json::to_vec_pretty(account)?)
    }

    /// Whether the sign-in page has to ask for an email, and whether it can offer a passkey for this site.
    pub fn asks_for(&self, site: &str) -> (bool, bool) {
        let state = self.state.lock().unwrap();
        (!state.account.email.is_empty(), state.account.passkeys.iter().any(|key| key.site == site))
    }

    /// Slow on purpose, so call it where blocking is allowed.
    pub fn sign_in(&self, email: &str, password: &str) -> Result<SignedIn, Refused> {
        let (hash, known) = {
            let state = self.allow_try()?;
            (state.account.password.clone(), state.account.email.clone())
        };
        // Both are always checked, so the time taken does not tell which one was wrong.
        let right = matches(password, &hash);
        let mut state = self.state.lock().unwrap();
        // The password may have been changed while this one was checked.
        let right = right && state.account.password == hash;
        if !(right && known.trim().eq_ignore_ascii_case(email.trim())) {
            return Err(Refused::Wrong);
        }
        state.succeed();
        if state.account.two_step.is_some() {
            return Ok(SignedIn::CodeNeeded(state.ticket(Ticket::Code)));
        }
        Ok(SignedIn::Done(self.start_session(&mut state, "Password")))
    }

    /// The second half of a sign-in: a code from the app, or a recovery code.
    pub fn sign_in_with_code(&self, ticket: &str, code: &str) -> Result<String, Refused> {
        let mut state = self.allow_try()?;
        let waiting =
            state.tickets.get(ticket).is_some_and(|(at, it)| at.elapsed() < TICKET && matches!(it, Ticket::Code));
        state.wrong_codes.retain(|at| at.elapsed() < DAY);
        if state.wrong_codes.len() >= MAX_WRONG_CODES {
            return Err(Refused::TooManyCodes);
        }
        let how = match state.account.two_step.as_mut().filter(|_| waiting) {
            Some(two_step) => two_step.accept(code),
            None => None,
        };
        let Some(how) = how else {
            if waiting {
                state.wrong_codes.push(Instant::now());
            }
            return Err(Refused::Wrong);
        };
        state.succeed();
        state.tickets.remove(ticket);
        Ok(self.start_session(&mut state, how))
    }

    /// Counts the try before it is checked, so that many at once cannot slip through. `succeed` takes it back.
    fn allow_try(&self) -> Result<MutexGuard<'_, State>, Refused> {
        let mut state = self.state.lock().unwrap();
        state.failures.retain(|(at, _)| at.elapsed() < WINDOW);
        let address = current().address;
        let own = state.failures.iter().filter(|(_, from)| *from == address).count();
        if own >= MAX_FAILURES || state.failures.len() >= MAX_FAILURES_TOGETHER {
            return Err(Refused::TooManyTries);
        }
        state.failures.push((Instant::now(), address));
        Ok(state)
    }

    fn start_session(&self, state: &mut State, how: &str) -> String {
        let (token, session) = new_session(how);
        state.account.sessions.retain(|known| known.since + SESSION.as_secs() > session.since);
        state.account.sessions.push(session);
        self.save_or_log(&state.account);
        token
    }

    fn save_or_log(&self, account: &Account) {
        if let Err(e) = self.save(account) {
            tracing::error!("cannot write {}: {e}", self.path.display());
        }
    }

    pub fn is_signed_in(&self, token: &str) -> bool {
        if token.is_empty() {
            return false;
        }
        let (hash, time) = (sha256(token), now());
        let mut state = self.state.lock().unwrap();
        let found = state
            .account
            .sessions
            .iter_mut()
            .find(|session| bool::from(session.hash.as_bytes().ct_eq(hash.as_bytes())));
        match found {
            Some(session) if session.since + SESSION.as_secs() > time => {
                session.seen = time;
                true
            }
            _ => false,
        }
    }

    pub fn sign_out(&self, token: &str) {
        self.end_sessions(|session| session.hash == sha256(token));
    }

    /// Signs out one device, or all except the one that asks.
    pub fn sign_out_device(&self, id: Option<&str>, token: &str) {
        let own = sha256(token);
        self.end_sessions(|session| id.map_or(session.hash != own, |id| session.id == id));
    }

    fn end_sessions(&self, which: impl Fn(&Session) -> bool) {
        let mut state = self.state.lock().unwrap();
        state.account.sessions.retain(|session| !which(session));
        self.save_or_log(&state.account);
    }

    pub fn overview(&self, token: &str) -> Overview {
        let own = sha256(token);
        let state = self.state.lock().unwrap();
        let account = &state.account;
        let passkeys = account.passkeys.iter().map(|key| PasskeyInfo {
            id: key.id.clone(),
            name: key.name.clone(),
            site: key.site.clone(),
            added: key.added,
            used: key.used,
        });
        let sessions = account.sessions.iter().rev().filter(|session| session.since + SESSION.as_secs() > now());
        let sessions = sessions.map(|session| SessionInfo {
            id: session.id.clone(),
            since: session.since,
            seen: session.seen,
            how: session.how.clone(),
            this: session.hash == own,
            visitor: session.visitor.clone(),
        });
        Overview {
            owner: account.owner.clone(),
            instance: account.instance.clone(),
            email: account.email.clone(),
            own_password: account.own_password,
            two_step: account.two_step.is_some(),
            recovery_codes: account.two_step.as_ref().map_or(0, |two_step| two_step.recovery.len()),
            passkeys: passkeys.collect(),
            sessions: sessions.collect(),
        }
    }

    /// Changes to the account need the password again: a borrowed device must not be enough to take it over.
    fn unlock(&self, password: &str) -> io::Result<MutexGuard<'_, State>> {
        let too_many = || problem(io::ErrorKind::QuotaExceeded, "Too many tries. Wait a minute, then try again.");
        let hash = self.allow_try().map_err(|_| too_many())?.account.password.clone();
        let right = matches(password, &hash);
        let mut state = self.state.lock().unwrap();
        if !right || state.account.password != hash {
            return Err(refuse("That password isn't right. Try again."));
        }
        state.succeed();
        Ok(state)
    }

    /// Whether this is the owner's password, for changes that are kept elsewhere.
    pub fn check(&self, password: &str) -> io::Result<()> {
        self.unlock(password).map(|_| ())
    }

    pub fn set_email(&self, password: &str, email: &str) -> io::Result<()> {
        let email = email.trim();
        let looks_right = email.split_once('@').is_some_and(|(name, site)| !name.is_empty() && site.contains('.'));
        if !email.is_empty() && (!looks_right || email.contains(char::is_whitespace) || email.len() > 254) {
            return Err(refuse("That doesn't look like an email address."));
        }
        let mut state = self.unlock(password)?;
        state.account.email = email.into();
        self.save(&state.account)
    }

    /// Also signs out every other device.
    pub fn set_password(&self, token: &str, old: &str, new: &str) -> io::Result<()> {
        if new.chars().count() < SHORTEST_PASSWORD {
            return Err(refuse(format!("The new password needs at least {SHORTEST_PASSWORD} characters.")));
        }
        let new = hash(new)?;
        let mut state = self.unlock(old)?;
        state.account.password = new;
        state.account.own_password = true;
        let own = sha256(token);
        state.account.sessions.retain(|session| session.hash == own);
        self.save(&state.account)
    }

    /// Starts the setup of codes. Returns a ticket and the secret for the app.
    pub fn start_two_step(&self, password: &str) -> io::Result<(String, String)> {
        let mut state = self.unlock(password)?;
        let secret = random_bytes(20);
        let text = base32(&secret);
        Ok((state.ticket(Ticket::TwoStep(secret)), text))
    }

    /// Turns codes on once the app has shown a right one. Returns the recovery codes, to be shown once.
    pub fn finish_two_step(&self, ticket: &str, code: &str) -> io::Result<Vec<String>> {
        let mut state = self.state.lock().unwrap();
        let secret = match state.tickets.get(ticket) {
            Some((at, Ticket::TwoStep(secret))) if at.elapsed() < TICKET => secret.clone(),
            _ => return Err(refuse("This setup took too long. Start again.")),
        };
        let step = right_step(&secret, code, 0).ok_or_else(|| {
            refuse("That code isn't right. Check that the clock of your phone is right, then try the next code.")
        })?;
        state.tickets.remove(ticket);
        let codes: Vec<String> = (0..RECOVERY_CODES).map(|_| format!("{}-{}", random_hex(4), random_hex(4))).collect();
        let recovery = codes.iter().map(|code| sha256(code)).collect();
        state.account.two_step = Some(TwoStep { secret: base32(&secret), last: step, recovery });
        self.save(&state.account)?;
        Ok(codes)
    }

    pub fn stop_two_step(&self, password: &str) -> io::Result<()> {
        let mut state = self.unlock(password)?;
        state.account.two_step = None;
        self.save(&state.account)
    }

    pub fn start_passkey(&self, password: &str, site: &Site) -> io::Result<(String, CreationChallengeResponse)> {
        let webauthn = site.webauthn()?;
        let mut state = self.unlock(password)?;
        let known = state.account.passkeys.iter().map(|key| key.key.cred_id().clone()).collect();
        let known_as = [&state.account.email, &state.account.owner];
        let name = known_as.into_iter().find(|name| !name.is_empty()).map_or("owner", String::as_str);
        // One account, so always the same number: a second passkey in the same manager then replaces the first.
        let (options, waiting) = webauthn
            .start_passkey_registration(Uuid::from_u128(1), name, name, Some(known))
            .map_err(passkey_problem)?;
        Ok((state.ticket(Ticket::AddPasskey(Box::new(waiting), site.name.clone())), options))
    }

    pub fn finish_passkey(
        &self,
        site: &Site,
        ticket: &str,
        name: &str,
        answer: &RegisterPublicKeyCredential,
    ) -> io::Result<()> {
        let mut state = self.state.lock().unwrap();
        let Some((at, Ticket::AddPasskey(waiting, made_for))) = state.tickets.remove(ticket) else {
            return Err(refuse("This setup took too long. Start again."));
        };
        if at.elapsed() > TICKET || made_for != site.name {
            return Err(refuse("This setup took too long. Start again."));
        }
        let key = site.webauthn()?.finish_passkey_registration(answer, &waiting).map_err(passkey_problem)?;
        let name: String = name.trim().chars().take(60).collect();
        let name = if name.is_empty() { "Passkey".into() } else { name };
        state.account.passkeys.push(OwnedPasskey {
            id: random_hex(8),
            name,
            site: made_for,
            added: now(),
            used: None,
            key,
        });
        self.save(&state.account)
    }

    pub fn remove_passkey(&self, id: &str) -> io::Result<()> {
        let mut state = self.state.lock().unwrap();
        state.account.passkeys.retain(|key| key.id != id);
        self.save(&state.account)
    }

    pub fn start_passkey_sign_in(&self, site: &Site) -> io::Result<(String, RequestChallengeResponse)> {
        let webauthn = site.webauthn()?;
        let mut state = self.state.lock().unwrap();
        let keys = state.account.passkeys.iter().filter(|key| key.site == site.name);
        let keys: Vec<Passkey> = keys.map(|key| key.key.clone()).collect();
        if keys.is_empty() {
            return Err(refuse("There is no passkey for this address yet. Sign in with your password."));
        }
        let (options, waiting) = webauthn.start_passkey_authentication(&keys).map_err(passkey_problem)?;
        Ok((state.ticket(Ticket::SignIn(Box::new(waiting), site.name.clone())), options))
    }

    /// A passkey is the device and a finger, face or PIN together, so no code is asked for.
    pub fn sign_in_with_passkey(
        &self,
        site: &Site,
        ticket: &str,
        answer: &PublicKeyCredential,
    ) -> Result<String, Refused> {
        let mut state = self.allow_try()?;
        let result = match state.tickets.remove(ticket) {
            Some((at, Ticket::SignIn(waiting, made_for))) if at.elapsed() < TICKET && made_for == site.name => {
                site.webauthn().ok().and_then(|webauthn| webauthn.finish_passkey_authentication(answer, &waiting).ok())
            }
            _ => None,
        };
        let Some(result) = result else { return Err(Refused::Wrong) };
        state.succeed();
        for key in &mut state.account.passkeys {
            if key.key.cred_id() == result.cred_id() {
                key.key.update_credential(&result);
                key.used = Some(now());
            }
        }
        Ok(self.start_session(&mut state, "Passkey"))
    }
}

/// `None` when there is no account. A damaged file is an error, so that it is never replaced.
fn read(path: &Path) -> io::Result<Option<Account>> {
    match fs::read(path) {
        Ok(text) => {
            serde_json::from_slice(&text).map(Some).map_err(|e| refuse(format!("{} is damaged: {e}", path.display())))
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// The token for the browser, and what the server keeps of it.
fn new_session(how: &str) -> (String, Session) {
    let (token, time) = (random_hex(32), now());
    let hash = sha256(&token);
    (token, Session { id: random_hex(8), hash, since: time, seen: time, how: how.into(), visitor: current() })
}

impl State {
    fn succeed(&mut self) {
        let address = current().address;
        if let Some(at) = self.failures.iter().rposition(|(_, from)| *from == address) {
            self.failures.remove(at);
        }
    }

    fn ticket(&mut self, ticket: Ticket) -> String {
        self.tickets.retain(|_, (at, _)| at.elapsed() < TICKET);
        // Anyone may start a passkey sign-in, so the number that waits is limited. The other kinds need the password.
        while self.tickets.len() >= 1000 {
            let by_anyone = self.tickets.iter().filter(|(_, (_, ticket))| matches!(ticket, Ticket::SignIn(..)));
            let Some(oldest) = by_anyone.min_by_key(|(_, (at, _))| *at).map(|(id, _)| id.clone()) else { break };
            self.tickets.remove(&oldest);
        }
        let id = random_hex(16);
        self.tickets.insert(id.clone(), (Instant::now(), ticket));
        id
    }
}

impl TwoStep {
    fn accept(&mut self, code: &str) -> Option<&'static str> {
        let code: String = code.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_lowercase();
        let hashed = sha256(&code);
        if let Some(at) = self.recovery.iter().position(|known| *known == hashed) {
            self.recovery.remove(at);
            return Some("Password and recovery code");
        }
        self.last = right_step(&from_base32(&self.secret), &code, self.last)?;
        Some("Password and code")
    }
}

/// The address the browser shows. Passkeys belong to it.
pub struct Site {
    pub name: String,
    pub origin: String,
}

impl Site {
    fn webauthn(&self) -> io::Result<Webauthn> {
        let secure = self.origin.starts_with("https://") || self.name == "localhost";
        if !secure || self.name.parse::<std::net::IpAddr>().is_ok() || self.name.starts_with('[') {
            return Err(refuse(
                "Passkeys work only on a name with HTTPS, such as https://files.example.com, or on http://localhost.",
            ));
        }
        let origin = Url::parse(&self.origin).map_err(|_| refuse("This address can't have passkeys."))?;
        WebauthnBuilder::new(&self.name, &origin)
            .and_then(|it| it.rp_name("SilentFiles").build())
            .map_err(passkey_problem)
    }
}

fn passkey_problem(error: WebauthnError) -> io::Error {
    refuse(format!("The passkey was not accepted: {error}."))
}

pub fn hash(password: &str) -> io::Result<String> {
    let hashed = Argon2::default().hash_password(password.as_bytes());
    Ok(hashed.map_err(|e| io::Error::other(e.to_string()))?.to_string())
}

pub fn matches(password: &str, hash: &str) -> bool {
    // One at a time: each check takes 19 MB of memory, and many visitors at once must not use it all up.
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock();
    PasswordHash::new(hash).is_ok_and(|hash| Argon2::default().verify_password(password.as_bytes(), &hash).is_ok())
}

pub fn sha256(text: &str) -> String {
    hex(digest::digest(&digest::SHA256, text.as_bytes()).as_ref())
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub fn random_bytes(count: usize) -> Vec<u8> {
    let mut buffer = vec![0; count];
    getrandom::fill(&mut buffer).expect("the system has no source of randomness");
    buffer
}

pub fn random_hex(bytes: usize) -> String {
    hex(&random_bytes(bytes))
}

// Codes from an app (RFC 6238)

/// The step a code belongs to, when it is newer than `after`. One step early or late is fine, clocks differ.
fn right_step(secret: &[u8], code: &str, after: u64) -> Option<u64> {
    let step = now() / STEP;
    (step - 1..=step + 1)
        .filter(|step| *step > after)
        .find(|step| code_at(secret, *step).as_bytes().ct_eq(code.trim().as_bytes()).into())
}

fn code_at(secret: &[u8], step: u64) -> String {
    let key = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, secret);
    let tag = hmac::sign(&key, &step.to_be_bytes());
    let tag = tag.as_ref();
    let at = usize::from(tag[19] & 15);
    let number = u32::from_be_bytes([tag[at] & 127, tag[at + 1], tag[at + 2], tag[at + 3]]);
    format!("{:06}", number % 1_000_000)
}

const BASE32: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

pub fn base32(bytes: &[u8]) -> String {
    let bit = |at: usize| bytes.get(at / 8).map_or(0, |byte| byte >> (7 - at % 8) & 1);
    let letters = (bytes.len() * 8).div_ceil(5);
    (0..letters)
        .map(|n| char::from(BASE32[(0..5).fold(0, |value, i| value << 1 | usize::from(bit(n * 5 + i)))]))
        .collect()
}

fn from_base32(text: &str) -> Vec<u8> {
    let values = text.bytes().filter_map(|c| BASE32.iter().position(|known| *known == c));
    let bits: Vec<u8> = values.flat_map(|value| (0..5).rev().map(move |i| (value >> i & 1) as u8)).collect();
    bits.as_chunks::<8>().0.iter().map(|byte| byte.iter().fold(0, |value, bit| value << 1 | bit)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const PASSWORD: &str = "correct horse";

    fn auth() -> (tempfile::TempDir, Auth) {
        let folder = tempfile::tempdir().unwrap();
        let auth = Auth::open(folder.path(), Some(PASSWORD)).unwrap().0;
        (folder, auth)
    }

    fn token(result: Result<SignedIn, Refused>) -> String {
        match result.unwrap() {
            SignedIn::Done(token) => token,
            SignedIn::CodeNeeded(_) => panic!("no code expected"),
        }
    }

    #[test]
    fn sessions_survive_a_restart_and_end() {
        let (folder, auth) = auth();
        let session = token(auth.sign_in("", PASSWORD));
        assert!(!auth.is_signed_in("") && !auth.is_signed_in("nope"));
        let auth = Auth::open(folder.path(), Some(PASSWORD)).unwrap().0;
        assert!(auth.is_signed_in(&session));
        assert!(!fs::read_to_string(folder.path().join("account.json")).unwrap().contains(&session));
        auth.sign_out(&session);
        assert!(!auth.is_signed_in(&session));
    }

    #[test]
    fn guessing_is_limited() {
        let (_folder, auth) = auth();
        for _ in 0..MAX_FAILURES {
            assert_eq!(auth.sign_in("", "wrong"), Err(Refused::Wrong));
        }
        assert_eq!(auth.sign_in("", PASSWORD), Err(Refused::TooManyTries));
        assert!(auth.set_email("wrong", "").unwrap_err().to_string().contains("Too many"));
    }

    #[test]
    fn a_password_chosen_in_the_settings_wins_and_signs_out_the_others() {
        let (folder, auth) = auth();
        let (here, other) = (token(auth.sign_in("", PASSWORD)), token(auth.sign_in("", PASSWORD)));
        assert!(auth.set_password(&here, "wrong", "a much better one").is_err());
        assert!(auth.set_password(&here, PASSWORD, "short").is_err());
        auth.set_password(&here, PASSWORD, "a much better one").unwrap();
        assert!(auth.is_signed_in(&here) && !auth.is_signed_in(&other));
        let auth = Auth::open(folder.path(), Some(PASSWORD)).unwrap().0;
        assert_eq!(auth.sign_in("", PASSWORD), Err(Refused::Wrong));
        token(auth.sign_in("", "a much better one"));
        Auth::reset(folder.path()).unwrap();
        let (auth, made) = Auth::open(folder.path(), None).unwrap();
        token(auth.sign_in("", &made.unwrap()));
    }

    #[test]
    fn an_email_is_asked_for_once_it_is_set() {
        let (_folder, auth) = auth();
        assert!(auth.set_email(PASSWORD, "not an email").is_err());
        auth.set_email(PASSWORD, "Me@example.com").unwrap();
        assert_eq!(auth.sign_in("", PASSWORD), Err(Refused::Wrong));
        token(auth.sign_in(" me@EXAMPLE.com", PASSWORD));
    }

    #[test]
    fn two_steps_need_a_fresh_code() {
        let (_folder, auth) = auth();
        let (ticket, secret) = auth.start_two_step(PASSWORD).unwrap();
        let secret = from_base32(&secret);
        assert!(auth.finish_two_step(&ticket, "000").is_err());
        let used = code_at(&secret, now() / STEP);
        let recovery = auth.finish_two_step(&ticket, &used).unwrap();
        let Ok(SignedIn::CodeNeeded(ticket)) = auth.sign_in("", PASSWORD) else { panic!("a code was expected") };
        assert!(!auth.is_signed_in(&ticket));
        assert_eq!(auth.sign_in_with_code(&ticket, &used), Err(Refused::Wrong), "a code worked twice");
        let next = code_at(&secret, now() / STEP + 1);
        assert_eq!(auth.sign_in_with_code("made up", &next), Err(Refused::Wrong));
        auth.sign_in_with_code(&ticket, &next).unwrap();
        for expected in [true, false] {
            let Ok(SignedIn::CodeNeeded(ticket)) = auth.sign_in("", PASSWORD) else { panic!("a code was expected") };
            assert_eq!(auth.sign_in_with_code(&ticket, &recovery[0]).is_ok(), expected, "recovery codes work once");
        }
        auth.stop_two_step(PASSWORD).unwrap();
        token(auth.sign_in("", PASSWORD));
    }

    #[test]
    fn guessing_codes_ends_for_the_day() {
        let (_folder, auth) = auth();
        let (ticket, secret) = auth.start_two_step(PASSWORD).unwrap();
        let code = code_at(&from_base32(&secret), now() / STEP);
        auth.finish_two_step(&ticket, &code).unwrap();
        for _ in 0..MAX_WRONG_CODES {
            auth.state.lock().unwrap().failures.clear(); // As if a minute passed.
            let Ok(SignedIn::CodeNeeded(ticket)) = auth.sign_in("", PASSWORD) else { panic!("a code was expected") };
            assert_eq!(auth.sign_in_with_code(&ticket, "nope"), Err(Refused::Wrong));
        }
        auth.state.lock().unwrap().failures.clear();
        assert_eq!(auth.sign_in_with_code(&ticket, &code), Err(Refused::TooManyCodes));
    }

    #[test]
    fn codes_match_the_standard() {
        // RFC 6238, appendix B, last six digits.
        let secret = b"12345678901234567890";
        for (time, code) in [(59, "287082"), (1_111_111_109, "081804"), (20_000_000_000, "353130")] {
            assert_eq!(code_at(secret, time / STEP), code);
        }
        assert_eq!(base32(secret), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        assert_eq!(from_base32(&base32(secret)), secret);
    }

    #[test]
    fn passkeys_need_a_real_name() {
        let (_folder, auth) = auth();
        let site = |name: &str, scheme: &str| Site { name: name.into(), origin: format!("{scheme}://{name}") };
        assert!(auth.start_passkey(PASSWORD, &site("192.0.2.1", "https")).is_err());
        assert!(auth.start_passkey(PASSWORD, &site("files.example.com", "http")).is_err());
        assert!(auth.start_passkey("wrong", &site("localhost", "http")).is_err());
        auth.start_passkey(PASSWORD, &site("localhost", "http")).unwrap();
        assert!(auth.start_passkey_sign_in(&site("localhost", "http")).is_err());
    }
}
