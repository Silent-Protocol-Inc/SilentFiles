//! WebDAV, so that Finder, Windows Explorer and phone apps open the files as a drive. It signs in with a key.
//! RFC 4918, class 1 and 2. Kept simple on purpose: no list of a whole tree at once, and no properties of other programs.

use std::{
    fmt::Write,
    sync::{Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant, UNIX_EPOCH},
};

use axum::http::Uri;
use base64::{Engine, prelude::BASE64_STANDARD};
use roxmltree::{Document, Node};
use time::{OffsetDateTime, format_description::well_known::Rfc2822};

use super::*;
use crate::storage::{Entry, join, name_of, parent_of};

const HOME: &str = "/dav";
const DAV: &str = "DAV:";
const METHODS: &str = "OPTIONS, GET, HEAD, PUT, DELETE, MKCOL, COPY, MOVE, PROPFIND, PROPPATCH, LOCK, UNLOCK";
/// What a program may send as XML.
const LONGEST_BODY: usize = 64 * 1024;
const LONGEST_LOCK: Duration = Duration::from_secs(60 * 60);
const MOST_LOCKS: usize = 1000;

type Answer = Result<Response, Stop>;

/// Ends a request early.
enum Stop {
    Status(StatusCode),
    Problem(io::Error),
}

impl From<StatusCode> for Stop {
    fn from(status: StatusCode) -> Self {
        Self::Status(status)
    }
}

impl From<io::Error> for Stop {
    fn from(problem: io::Error) -> Self {
        Self::Problem(problem)
    }
}

/// Every address below `/dav`.
pub async fn answer(State(app): State<App>, request: Request) -> Response {
    let Some(key) = password(request.headers()).and_then(|key| app.keys.find(&key)) else {
        let ask = [(header::WWW_AUTHENTICATE, "Basic realm=\"SilentFiles\", charset=\"UTF-8\"")];
        return (StatusCode::UNAUTHORIZED, ask, "Use a key from the settings of SilentFiles as the password.")
            .into_response();
    };
    let reads = matches!(request.method().as_str(), "OPTIONS" | "GET" | "HEAD" | "PROPFIND");
    if !reads && !key.write {
        return (StatusCode::FORBIDDEN, "This key only reads.").into_response();
    }
    match as_key(&key, serve(app, request)).await {
        Ok(response) => response,
        Err(Stop::Status(status)) => status.into_response(),
        Err(Stop::Problem(problem)) => Error(problem).into_response(),
    }
}

/// The user name is free, because some programs insist on one.
fn password(headers: &HeaderMap) -> Option<String> {
    let (kind, rest) = headers.get(header::AUTHORIZATION)?.to_str().ok()?.split_once(' ')?;
    if !kind.eq_ignore_ascii_case("basic") {
        return None;
    }
    let pair = String::from_utf8(BASE64_STANDARD.decode(rest.trim()).ok()?).ok()?;
    pair.split_once(':').map(|(_, key)| key.to_owned())
}

async fn serve(app: App, request: Request) -> Answer {
    let (parts, body) = request.into_parts();
    let path = place(parts.uri.path())?;
    let ask = Ask { conditions: Conditions::read(&parts.headers)?, headers: parts.headers, path };
    match parts.method.as_str() {
        "OPTIONS" => {
            Ok((StatusCode::NO_CONTENT, [("DAV", "1, 2"), ("MS-Author-Via", "DAV"), ("Allow", METHODS)])
                .into_response())
        }
        "GET" | "HEAD" => get_file(app, ask).await,
        "PROPFIND" => list_properties(app, ask, xml(body).await?).await,
        "PROPPATCH" => change_properties(app, ask, xml(body).await?).await,
        "PUT" => put(app, ask, body).await,
        "MKCOL" => make_folder(app, ask, xml(body).await?).await,
        "DELETE" => remove(app, ask).await,
        "COPY" => carry(app, ask, false).await,
        "MOVE" => carry(app, ask, true).await,
        "LOCK" => lock(app, ask, xml(body).await?).await,
        "UNLOCK" => unlock(&app, &ask),
        _ => Ok((StatusCode::METHOD_NOT_ALLOWED, [(header::ALLOW, METHODS)]).into_response()),
    }
}

struct Ask {
    headers: HeaderMap,
    path: String,
    conditions: Conditions,
}

impl Ask {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).and_then(|value| value.to_str().ok()).map(str::trim)
    }
}

/// The clean path inside the served folder. The trash and other servers are not part of the drive.
fn place(path: &str) -> Result<String, Stop> {
    let inner = path.strip_prefix(HOME).filter(|rest| rest.is_empty() || rest.starts_with('/'));
    let text = decode(inner.ok_or(StatusCode::BAD_GATEWAY)?).ok_or(StatusCode::BAD_REQUEST)?;
    if text.contains('\0') {
        return Err(StatusCode::BAD_REQUEST.into());
    }
    let path = clean(&text)?;
    if is_apart(path.split('/').next().unwrap_or_default()) {
        return Err(StatusCode::NOT_FOUND.into());
    }
    Ok(path)
}

fn is_apart(name: &str) -> bool {
    matches!(name, ".trash" | ".servers")
}

fn decode(text: &str) -> Option<String> {
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.bytes();
    while let Some(byte) = rest.next() {
        bytes.push(if byte == b'%' {
            let digit = |byte: Option<u8>| char::from(byte?).to_digit(16);
            (digit(rest.next())? * 16 + digit(rest.next())?) as u8
        } else {
            byte
        });
    }
    String::from_utf8(bytes).ok()
}

/// The address of an item, as other programs expect it: folders end with a slash.
fn address(path: &str, dir: bool) -> String {
    let mut text = String::from(HOME);
    for part in path.split('/').filter(|part| !part.is_empty()) {
        text.push('/');
        for byte in part.bytes() {
            if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
                text.push(byte.into());
            } else {
                let _ = write!(text, "%{byte:02X}");
            }
        }
    }
    if dir {
        text.push('/');
    }
    text
}

async fn xml(body: Body) -> Result<String, Stop> {
    let bytes = axum::body::to_bytes(body, LONGEST_BODY).await.map_err(|_| StatusCode::PAYLOAD_TOO_LARGE)?;
    String::from_utf8(bytes.to_vec()).map_err(|_| StatusCode::BAD_REQUEST.into())
}

/// Document types are refused by the parser, so no text can blow itself up or fetch anything.
fn parse(text: &str) -> Result<Document<'_>, Stop> {
    let document = Document::parse(text).map_err(|_| StatusCode::BAD_REQUEST)?;
    // A prefix for nothing is an error, which the parser lets pass.
    let empty = |node: Node| node.namespaces().any(|space| space.name().is_some() && space.uri().is_empty());
    if document.descendants().any(empty) { Err(StatusCode::BAD_REQUEST.into()) } else { Ok(document) }
}

fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for one in text.chars() {
        match one {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            // XML can't hold these at all, but file names can.
            one if one.is_control() => out.push('\u{fffd}'),
            one => out.push(one),
        }
    }
    out
}

fn multistatus(inner: &str) -> Response {
    let text =
        format!("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<D:multistatus xmlns:D=\"DAV:\">{inner}</D:multistatus>");
    (StatusCode::MULTI_STATUS, [(header::CONTENT_TYPE, "application/xml; charset=utf-8")], text).into_response()
}

async fn look(app: &App, path: &str) -> io::Result<Option<Entry>> {
    let (app, path) = (app.clone(), path.to_owned());
    blocking(move || match app.storage.entry(&path) {
        Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => Ok(None),
        found => found.map(Some),
    })
    .await
}

// Reading

async fn get_file(app: App, ask: Ask) -> Answer {
    let entry = look(&app, &ask.path).await?.ok_or(StatusCode::NOT_FOUND)?;
    if entry.dir {
        return Ok("This is the address of a drive. Connect to it with the file manager of your computer or phone.\n"
            .into_response());
    }
    let path = ask.path.clone();
    let open = blocking(move || app.storage.read(&path)).await?;
    // Always as a download, so a stored page never runs as this site.
    let mut response = send(open.file, open.size, open.version, None, name_of(&ask.path), &ask.headers).await?;
    if let Ok(date) = http_date(entry.modified).parse() {
        response.headers_mut().insert(header::LAST_MODIFIED, date);
    }
    Ok(response)
}

fn http_date(milliseconds: u64) -> String {
    let time = OffsetDateTime::from(UNIX_EPOCH + Duration::from_millis(milliseconds));
    time.format(&Rfc2822).unwrap_or_default().replace("+0000", "GMT")
}

const PROPERTIES: [&str; 10] = [
    "resourcetype",
    "displayname",
    "getlastmodified",
    "getcontentlength",
    "getcontenttype",
    "getetag",
    "supportedlock",
    "lockdiscovery",
    "quota-available-bytes",
    "quota-used-bytes",
];

enum Wanted {
    All,
    Names,
    /// Namespace and name.
    These(Vec<(String, String)>),
}

async fn list_properties(app: App, ask: Ask, body: String) -> Answer {
    let deep = match ask.header("depth") {
        Some("0") => false,
        Some("1") => true,
        _ => {
            let text = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<D:error xmlns:D=\"DAV:\"><D:propfind-finite-depth/></D:error>";
            return Ok((StatusCode::FORBIDDEN, [(header::CONTENT_TYPE, "application/xml; charset=utf-8")], text)
                .into_response());
        }
    };
    let wanted = if body.trim().is_empty() {
        Wanted::All
    } else {
        let document = parse(&body)?;
        let root = document.root_element();
        if !root.has_tag_name((DAV, "propfind")) {
            return Err(StatusCode::BAD_REQUEST.into());
        }
        let child = |name| root.children().find(|node| node.has_tag_name((DAV, name)));
        if let Some(prop) = child("prop") {
            Wanted::These(prop.children().filter(Node::is_element).map(name_in).collect())
        } else if child("propname").is_some() {
            Wanted::Names
        } else if child("allprop").is_some() {
            Wanted::All
        } else {
            return Err(StatusCode::BAD_REQUEST.into());
        }
    };
    let path = ask.path.clone();
    let shelf = app.clone();
    let (own, inside, space) = blocking(move || {
        let own = shelf.storage.entry(&path)?;
        let inside = if deep && own.dir { shelf.storage.list(&path)?.entries.unwrap_or_default() } else { Vec::new() };
        Ok((own, inside, shelf.storage.space().ok()))
    })
    .await?;
    let mut text = String::new();
    describe(&mut text, &app, &ask.path, &own, &wanted, space.as_ref());
    for entry in inside.iter().filter(|entry| !(ask.path.is_empty() && is_apart(&entry.name))) {
        describe(&mut text, &app, &join(&ask.path, &entry.name), entry, &wanted, space.as_ref());
    }
    Ok(multistatus(&text))
}

/// An empty element with a name that the parser accepted.
fn tag(space: &str, name: &str) -> String {
    if space.is_empty() { format!("<{name}/>") } else { format!("<X:{name} xmlns:X=\"{}\"/>", escape(space)) }
}

fn name_in(node: Node) -> (String, String) {
    (node.tag_name().namespace().unwrap_or_default().into(), node.tag_name().name().into())
}

fn describe(out: &mut String, app: &App, path: &str, entry: &Entry, wanted: &Wanted, space: Option<&Space>) {
    let mut found = String::new();
    let mut missing = String::new();
    let mut add = |name: &str| match property(app, path, entry, name, space) {
        Some(value) => {
            let _ = write!(found, "<D:{name}>{value}</D:{name}>");
            true
        }
        None => false,
    };
    match wanted {
        Wanted::All => {
            for name in PROPERTIES {
                add(name);
            }
        }
        Wanted::Names => {
            for name in PROPERTIES.iter().filter(|name| property(app, path, entry, name, space).is_some()) {
                let _ = write!(found, "<D:{name}/>");
            }
        }
        Wanted::These(names) => {
            for (space_name, name) in names {
                if space_name != DAV || !add(name) {
                    missing.push_str(&tag(space_name, name));
                }
            }
        }
    }
    let _ = write!(out, "<D:response><D:href>{}</D:href>", address(path, entry.dir));
    if !found.is_empty() || missing.is_empty() {
        let _ = write!(out, "<D:propstat><D:prop>{found}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>");
    }
    if !missing.is_empty() {
        let _ = write!(
            out,
            "<D:propstat><D:prop>{missing}</D:prop><D:status>HTTP/1.1 404 Not Found</D:status></D:propstat>"
        );
    }
    out.push_str("</D:response>");
}

fn property(app: &App, path: &str, entry: &Entry, name: &str, space: Option<&Space>) -> Option<String> {
    Some(match name {
        "resourcetype" if entry.dir => "<D:collection/>".into(),
        "resourcetype" => String::new(),
        "displayname" => escape(if path.is_empty() { "SilentFiles" } else { name_of(path) }),
        "getlastmodified" => http_date(entry.modified),
        "getcontentlength" if !entry.dir => entry.size.to_string(),
        "getcontenttype" if !entry.dir => viewable(path).unwrap_or("application/octet-stream").into(),
        "getetag" if !entry.dir => escape(&entry.version),
        "supportedlock" => ["exclusive", "shared"]
            .map(|scope| {
                format!("<D:lockentry><D:lockscope><D:{scope}/></D:lockscope><D:locktype><D:write/></D:locktype></D:lockentry>")
            })
            .concat(),
        "lockdiscovery" => app.locks.on(path).iter().map(Lock::describe).collect(),
        "quota-available-bytes" if entry.dir => space?.free.to_string(),
        "quota-used-bytes" if entry.dir => (space?.total - space?.free).to_string(),
        _ => return None,
    })
}

/// Only the time of change can be set. Windows and macOS send it after a copy, so that the file keeps its date.
async fn change_properties(app: App, ask: Ask, body: String) -> Answer {
    let entry = look(&app, &ask.path).await?.ok_or(StatusCode::NOT_FOUND)?;
    app.locks.allow(&ask, &ask.path, false, &entry.version)?;
    let mut props = Vec::new();
    {
        let document = parse(&body)?;
        if !document.root_element().has_tag_name((DAV, "propertyupdate")) {
            return Err(StatusCode::BAD_REQUEST.into());
        }
        for change in document.root_element().children().filter(Node::is_element) {
            let sets = change.has_tag_name((DAV, "set"));
            for prop in change.children().filter(|node| node.has_tag_name((DAV, "prop"))) {
                for node in prop.children().filter(Node::is_element) {
                    props.push((name_in(node), node.text().unwrap_or_default().trim().to_owned(), sets));
                }
            }
        }
    }
    let known = |space: &str, name: &str| match (space, name) {
        ("urn:schemas-microsoft-com:", name) => name.starts_with("Win32"),
        (DAV, "getlastmodified") => true,
        _ => false,
    };
    // All or nothing, as the standard asks.
    let fine = props.iter().all(|((space, name), _, sets)| *sets && known(space, name));
    if fine {
        let dates =
            props.iter().filter(|((_, name), ..)| matches!(name.as_str(), "Win32LastModifiedTime" | "getlastmodified"));
        for (_, date, _) in dates {
            let time =
                OffsetDateTime::parse(&date.replace("GMT", "+0000"), &Rfc2822).map_err(|_| StatusCode::CONFLICT)?;
            let (app, path) = (app.clone(), ask.path.clone());
            blocking(move || app.storage.set_modified(&path, time.into())).await?;
        }
    }
    let mut text = format!("<D:response><D:href>{}</D:href>", address(&ask.path, entry.dir));
    for ((space, name), _, sets) in &props {
        let status = match (fine, *sets && known(space, name)) {
            (true, _) => "200 OK",
            (false, true) => "424 Failed Dependency",
            (false, false) => "403 Forbidden",
        };
        let tag = tag(space, name);
        let _ = write!(text, "<D:propstat><D:prop>{tag}</D:prop><D:status>HTTP/1.1 {status}</D:status></D:propstat>");
    }
    Ok(multistatus(&(text + "</D:response>")))
}

// Changing

/// Files that macOS writes next to every other one. They are not worth a line in the history or a place in the trash.
fn is_litter(path: &str) -> bool {
    let name = name_of(path);
    name.starts_with("._") || name == ".DS_Store"
}

async fn put(app: App, ask: Ask, body: Body) -> Answer {
    let old = look(&app, &ask.path).await?;
    if ask.path.is_empty() || old.as_ref().is_some_and(|old| old.dir) {
        return Err(StatusCode::METHOD_NOT_ALLOWED.into());
    }
    if ask.headers.contains_key(header::CONTENT_RANGE) {
        return Err(StatusCode::BAD_REQUEST.into()); // A part of a file must never replace the whole.
    }
    let version = old.as_ref().map(|old| old.version.clone());
    app.locks.allow(&ask, &ask.path, old.is_none(), version.as_deref().unwrap_or_default())?;
    let refused = match (ask.header("if-match"), ask.header("if-none-match")) {
        (Some("*"), _) => version.is_none(),
        (Some(wanted), _) => version.as_deref() != Some(wanted),
        (_, Some("*")) => version.is_some(),
        _ => false,
    };
    if refused {
        return Err(StatusCode::PRECONDITION_FAILED.into());
    }
    if old.is_none() && !look(&app, parent_of(&ask.path)).await?.is_some_and(|parent| parent.dir) {
        return Err(StatusCode::CONFLICT.into());
    }
    let status = if old.is_some() { StatusCode::NO_CONTENT } else { StatusCode::CREATED };
    let version = if is_litter(&ask.path) {
        receive(app, ask.path, version, body, &Progress::default()).await?
    } else {
        let change = app.activity.begin(if version.is_some() { "save" } else { "upload" }, &ask.path, None);
        let result = receive(app, ask.path, version, body, &change.progress).await;
        change.end(&result, None);
        result?
    };
    Ok((status, [(header::ETAG, version)]).into_response())
}

async fn make_folder(app: App, ask: Ask, body: String) -> Answer {
    if !body.is_empty() {
        return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE.into());
    }
    if ask.path.is_empty() || look(&app, &ask.path).await?.is_some() {
        return Err(StatusCode::METHOD_NOT_ALLOWED.into());
    }
    app.locks.allow(&ask, &ask.path, true, "")?;
    if !look(&app, parent_of(&ask.path)).await?.is_some_and(|parent| parent.dir) {
        return Err(StatusCode::CONFLICT.into());
    }
    let path = ask.path.clone();
    app.record("folder", &path, None, move |app| app.storage.create_folder(&ask.path)).await?;
    Ok(StatusCode::CREATED.into_response())
}

async fn remove(app: App, ask: Ask) -> Answer {
    if ask.path.is_empty() {
        return Err(StatusCode::FORBIDDEN.into());
    }
    let old = look(&app, &ask.path).await?.ok_or(StatusCode::NOT_FOUND)?;
    app.locks.allow(&ask, &ask.path, true, &old.version)?;
    app.locks.allow_inside(&ask, &ask.path)?;
    throw_away(&app, &ask.path, old.dir).await?;
    app.locks.forget(&ask.path);
    Ok(StatusCode::NO_CONTENT.into_response())
}

async fn throw_away(app: &App, path: &str, dir: bool) -> io::Result<()> {
    let own = path.to_owned();
    if !dir && is_litter(path) {
        let app = app.clone();
        return blocking(move || app.storage.delete(&own)).await;
    }
    app.record("trash", path, None, move |app| app.throw_away(&own)).await.map(|_| ())
}

async fn carry(app: App, ask: Ask, moves: bool) -> Answer {
    let target = ask.header("destination").ok_or(StatusCode::BAD_REQUEST)?;
    let uri: Uri = target.parse().map_err(|_| StatusCode::BAD_REQUEST)?;
    // Without the port: a proxy often passes on the name alone.
    let own = ask.header("host").and_then(|host| host.parse::<axum::http::uri::Authority>().ok());
    if uri.host().is_some_and(|other| own.is_some_and(|own| !other.eq_ignore_ascii_case(own.host()))) {
        return Err(StatusCode::BAD_GATEWAY.into());
    }
    let to = place(uri.path())?;
    let from = ask.path.clone();
    if from.is_empty() || to.is_empty() || from == to {
        return Err(StatusCode::FORBIDDEN.into());
    }
    let source = look(&app, &from).await?.ok_or(StatusCode::NOT_FOUND)?;
    // Neither may hold the other: the first would never end, the second would lose the source.
    if to.starts_with(&format!("{from}/")) || from.starts_with(&format!("{to}/")) {
        return Err(StatusCode::FORBIDDEN.into());
    }
    if moves {
        app.locks.allow(&ask, &from, true, &source.version)?;
        app.locks.allow_inside(&ask, &from)?;
    }
    if !look(&app, parent_of(&to)).await?.is_some_and(|parent| parent.dir) {
        return Err(StatusCode::CONFLICT.into());
    }
    let old = look(&app, &to).await?;
    if old.is_some() && ask.header("overwrite").is_some_and(|value| value.eq_ignore_ascii_case("f")) {
        return Err(StatusCode::PRECONDITION_FAILED.into());
    }
    app.locks.allow(&ask, &to, old.is_none(), if moves { &source.version } else { "" })?;
    app.locks.allow_inside(&ask, &to)?;
    if let Some(old) = &old {
        // What is replaced waits in the trash, so nothing is lost when the rest fails.
        throw_away(&app, &to, old.dir).await?;
        app.locks.forget(&to);
    }
    let flat = !moves && source.dir && ask.header("depth") == Some("0");
    let action = if moves { "move" } else { "copy" };
    let change = app.activity.begin(action, &from, Some(&to));
    let worker = app.clone();
    let gone = from.clone();
    blocking(move || {
        let result = if flat {
            worker.storage.create_folder(&to).map(|()| to)
        } else if moves {
            match worker.storage.rename(&from, &to) {
                Err(e) if e.kind() == ErrorKind::CrossesDevices => worker.storage.carry(&from, &to, &change.progress),
                done => done.map(|()| to),
            }
            .and_then(|to| worker.follow(&from, Some(&to)).map(|()| to))
        } else {
            worker.storage.copy(&from, &to, &change.progress)
        };
        change.end(&result, None);
        result
    })
    .await?;
    if moves {
        app.locks.forget(&gone);
    }
    Ok(if old.is_some() { StatusCode::NO_CONTENT } else { StatusCode::CREATED }.into_response())
}

// Locks: only for programs that ask for them. The page itself notices changes by the version of a file.

#[derive(Default)]
pub struct Locks(Mutex<Vec<Lock>>);

#[derive(Clone)]
struct Lock {
    token: String,
    path: String,
    /// Also holds everything inside.
    deep: bool,
    shared: bool,
    /// What the program wrote about itself, already safe to repeat.
    owner: String,
    until: Instant,
    length: Duration,
}

impl Lock {
    fn covers(&self, path: &str) -> bool {
        self.path == path || self.deep && (self.path.is_empty() || path.starts_with(&format!("{}/", self.path)))
    }

    fn describe(&self) -> String {
        format!(
            "<D:activelock><D:locktype><D:write/></D:locktype><D:lockscope><D:{}/></D:lockscope><D:depth>{}</D:depth>\
             <D:owner>{}</D:owner><D:timeout>Second-{}</D:timeout><D:locktoken><D:href>{}</D:href></D:locktoken>\
             <D:lockroot><D:href>{}</D:href></D:lockroot></D:activelock>",
            if self.shared { "shared" } else { "exclusive" },
            if self.deep { "infinity" } else { "0" },
            self.owner,
            self.length.as_secs(),
            self.token,
            address(&self.path, false),
        )
    }
}

impl Locks {
    fn lock(&self) -> MutexGuard<'_, Vec<Lock>> {
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let now = Instant::now();
        all.retain(|lock| lock.until > now);
        all
    }

    fn on(&self, path: &str) -> Vec<Lock> {
        self.lock().iter().filter(|lock| lock.covers(path)).cloned().collect()
    }

    /// Everything at or below a path that went away.
    fn forget(&self, path: &str) {
        let inside = format!("{path}/");
        self.lock().retain(|lock| lock.path != path && !lock.path.starts_with(&inside));
    }

    /// Whether the conditions of the request hold, and it names the locks on `path`. When the item is made or goes away,
    /// that changes its folder too. `version` is the one the item has now.
    fn allow(&self, ask: &Ask, path: &str, changes_folder: bool, version: &str) -> Result<(), Stop> {
        let locks = self.lock();
        if !ask.conditions.hold(&ask.path, path, version, &locks) {
            return Err(StatusCode::PRECONDITION_FAILED.into());
        }
        let parent = parent_of(path);
        // Of several shared locks on one item, a program names its own.
        let open = |holds: &dyn Fn(&Lock) -> bool| {
            let mut held = locks.iter().filter(|lock| holds(lock)).peekable();
            held.peek().is_none() || held.any(|lock| ask.conditions.names(&lock.token))
        };
        let folder_is_open = !changes_folder || path.is_empty() || open(&|lock| lock.path == parent);
        if folder_is_open && open(&|lock| lock.covers(path)) { Ok(()) } else { Err(StatusCode::LOCKED.into()) }
    }

    /// Locks on things inside a folder that is about to go.
    fn allow_inside(&self, ask: &Ask, path: &str) -> Result<(), Stop> {
        let inside = format!("{path}/");
        let locks = self.lock();
        let free =
            locks.iter().filter(|lock| lock.path.starts_with(&inside)).all(|lock| ask.conditions.names(&lock.token));
        if free { Ok(()) } else { Err(StatusCode::LOCKED.into()) }
    }
}

async fn lock(app: App, ask: Ask, body: String) -> Answer {
    let length =
        ask.header("timeout").and_then(|value| value.split(',').next()?.trim().strip_prefix("Second-")?.parse().ok());
    let length = length.map_or(LONGEST_LOCK, Duration::from_secs).clamp(Duration::from_secs(1), LONGEST_LOCK);
    let answer = |status: StatusCode, lock: &Lock| {
        let text = format!(
            "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<D:prop xmlns:D=\"DAV:\"><D:lockdiscovery>{}</D:lockdiscovery></D:prop>",
            lock.describe()
        );
        let headers = [
            (header::CONTENT_TYPE.as_str(), "application/xml; charset=utf-8".into()),
            ("Lock-Token", format!("<{}>", lock.token)),
        ];
        (status, headers, text).into_response()
    };
    // Without a body it makes a lock last longer.
    if body.trim().is_empty() {
        let mut all = app.locks.lock();
        let known = all.iter_mut().find(|lock| lock.covers(&ask.path) && ask.conditions.names(&lock.token));
        let lock = known.ok_or(StatusCode::PRECONDITION_FAILED)?;
        (lock.until, lock.length) = (Instant::now() + length, length);
        return Ok(answer(StatusCode::OK, lock));
    }
    let (shared, owner) = {
        let document = parse(&body)?;
        let root = document.root_element();
        let child = |name| root.children().find(|node| node.has_tag_name((DAV, name)));
        let scope = child("lockscope").ok_or(StatusCode::BAD_REQUEST)?;
        let owner = child("owner").map(|owner| {
            let text: String = owner.descendants().filter(Node::is_text).filter_map(|node| node.text()).collect();
            let text: String = text.trim().chars().take(200).collect();
            let link = owner.children().any(|node| node.has_tag_name((DAV, "href")));
            if link { format!("<D:href>{}</D:href>", escape(&text)) } else { escape(&text) }
        });
        (scope.children().any(|node| node.has_tag_name((DAV, "shared"))), owner.unwrap_or_default())
    };
    let deep = ask.header("depth") != Some("0");
    let old = look(&app, &ask.path).await?;
    if old.is_none() {
        app.locks.allow(&ask, &ask.path, true, "")?;
        if !look(&app, parent_of(&ask.path)).await?.is_some_and(|parent| parent.dir) {
            return Err(StatusCode::CONFLICT.into());
        }
    }
    let lock = {
        let mut all = app.locks.lock();
        let inside = format!("{}/", ask.path);
        let meets =
            |lock: &&Lock| lock.covers(&ask.path) || deep && (ask.path.is_empty() || lock.path.starts_with(&inside));
        if all.iter().filter(meets).any(|lock| !(shared && lock.shared)) {
            return Err(StatusCode::LOCKED.into());
        }
        if all.len() >= MOST_LOCKS {
            return Err(StatusCode::SERVICE_UNAVAILABLE.into());
        }
        let token = format!("urn:uuid:{}", uuid::Uuid::new_v4());
        let lock = Lock { token, path: ask.path.clone(), deep, shared, owner, until: Instant::now() + length, length };
        all.push(lock.clone());
        lock
    };
    if old.is_some() {
        return Ok(answer(StatusCode::OK, &lock));
    }
    // A lock on a free name takes the name with an empty file.
    let made = receive(app.clone(), ask.path.clone(), None, Body::empty(), &Progress::default()).await;
    if made.is_err() {
        app.locks.forget(&ask.path);
    }
    made?;
    Ok(answer(StatusCode::CREATED, &lock))
}

fn unlock(app: &App, ask: &Ask) -> Answer {
    let token = ask.header("lock-token").ok_or(StatusCode::BAD_REQUEST)?;
    let token = token.trim_start_matches('<').trim_end_matches('>');
    let mut all = app.locks.lock();
    let at = all.iter().position(|lock| lock.token == token && lock.covers(&ask.path));
    all.remove(at.ok_or(StatusCode::CONFLICT)?);
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// The `If` header: lists of conditions, each for one item. One list that is true is enough.
#[derive(Default)]
struct Conditions(Vec<(Option<String>, Vec<Condition>)>);

struct Condition {
    not: bool,
    /// A lock token or, in brackets, a version.
    text: String,
    is_version: bool,
}

impl Conditions {
    fn read(headers: &HeaderMap) -> Result<Self, Stop> {
        let Some(value) = headers.get("if") else { return Ok(Self::default()) };
        let text = value.to_str().map_err(|_| StatusCode::BAD_REQUEST)?;
        Self::parse(text).ok_or(StatusCode::BAD_REQUEST.into())
    }

    fn parse(text: &str) -> Option<Self> {
        let mut lists = Vec::new();
        let mut item = None;
        let mut rest = text.trim_start();
        while !rest.is_empty() {
            if let Some(inner) = rest.strip_prefix('<') {
                let (address, after) = inner.split_once('>')?;
                let uri: Uri = address.parse().ok()?;
                // An item somewhere else holds nothing that is known here.
                item = Some(place(uri.path()).unwrap_or_else(|_| "\0".into()));
                rest = after.trim_start();
                continue;
            }
            rest = rest.strip_prefix('(')?.trim_start();
            let mut list = Vec::new();
            loop {
                if let Some(after) = rest.strip_prefix(')') {
                    rest = after.trim_start();
                    break;
                }
                let not = rest.get(..3).is_some_and(|word| word.eq_ignore_ascii_case("not"));
                if not {
                    rest = rest[3..].trim_start();
                }
                let is_version = rest.starts_with('[');
                let (text, after) =
                    if is_version { rest[1..].split_once(']')? } else { rest.strip_prefix('<')?.split_once('>')? };
                list.push(Condition { not, text: text.into(), is_version });
                rest = after.trim_start();
            }
            if list.is_empty() {
                return None;
            }
            lists.push((item.clone(), list));
        }
        Some(Self(lists))
    }

    fn names(&self, token: &str) -> bool {
        self.0.iter().flat_map(|(_, list)| list).any(|one| !one.not && !one.is_version && one.text == token)
    }

    /// `own` is the item of the request, `path` the one that is checked now with its `version`.
    fn hold(&self, own: &str, path: &str, version: &str, locks: &[Lock]) -> bool {
        if self.0.is_empty() || own != path {
            return true; // The other end of a move is checked by its locks alone.
        }
        self.0.iter().any(|(item, list)| {
            let item = item.as_deref().unwrap_or(own);
            list.iter().all(|one| {
                let holds = if one.is_version {
                    // The versions of other items are not known here, and a lock on them is what counts.
                    item != own || one.text == version
                } else {
                    locks.iter().any(|lock| lock.token == one.text && (lock.covers(item) || item != own))
                };
                holds != one.not
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_lead_back_to_their_items() {
        for path in ["", "a", "a b/ü&<x>.txt", "100%/#1?.md"] {
            assert!(place(&address(path, true)).is_ok_and(|same| same == path), "{path}");
        }
        for odd in [
            "/dav/../secret",
            "/dav/%2e%2e/secret",
            "/dav/a/%2E%2E/b",
            "/dav/%00",
            "/dav/%",
            "/dave",
            "/dav/.trash/a",
            "/dav/%2Etrash",
            "/dav/.servers",
        ] {
            assert!(place(odd).is_err(), "{odd}");
        }
    }

    #[test]
    fn conditions_are_read_and_judged() {
        let lock = |path: &str, token: &str| Lock {
            token: token.into(),
            path: path.into(),
            deep: true,
            shared: false,
            owner: String::new(),
            until: Instant::now() + LONGEST_LOCK,
            length: LONGEST_LOCK,
        };
        let locks = [lock("a", "urn:1")];
        let holds = |text: &str| Conditions::parse(text).map(|all| all.hold("a/b", "a/b", "\"v1\"", &locks));
        assert_eq!(holds("(<urn:1>)"), Some(true));
        assert_eq!(holds("(<urn:2>)"), Some(false));
        assert_eq!(holds("(<urn:2>) (Not <urn:2>)"), Some(true));
        assert_eq!(holds("(<urn:1> [\"v1\"])"), Some(true));
        assert_eq!(holds("(<urn:1> [\"v2\"])"), Some(false));
        assert_eq!(holds("</dav/a/b> (<urn:1>)"), Some(true));
        for broken in ["(", "()", "<urn:1>(", "(<urn:1>", "nonsense", "(Not)"] {
            assert!(Conditions::parse(broken).is_none(), "{broken}");
        }
        assert!(Conditions::parse("(Not <urn:1>)").is_some_and(|all| !all.names("urn:1")));
    }
}
