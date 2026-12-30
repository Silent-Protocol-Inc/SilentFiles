//! HTTP only: routes, sign-in checks and error responses. Disk access goes through `Storage`.

use std::{
    collections::BTreeMap,
    hash::{DefaultHasher, Hash, Hasher},
    io::{self, ErrorKind, SeekFrom},
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock},
};

use axum::{
    Json, Router,
    body::Body,
    extract::{ConnectInfo, Query, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::{any, delete, get, post, put},
};
use http_body_util::BodyExt;
use serde::{Deserialize, Serialize};
use tokio::{
    io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt},
    sync::Semaphore,
};
use tokio_util::io::ReaderStream;
use tower_http::{compression::CompressionLayer, set_header::SetResponseHeaderLayer};

use crate::{
    activity::{Activity, Progress, Record},
    auth::Auth,
    disk::Disk,
    git::Git,
    github::GitHub,
    keys::{Key, Keys},
    labels::{Change, Label, Labels},
    problem::{explain, problem, refuse},
    setup::Setup,
    shares::Shares,
    stills::{Still, Stills},
    storage::{
        Inside, Listing, Pack, Space, Wanted, Weights, clean, numbered,
        rights::{Checkup, Details, Repair},
    },
    trash::Keeping,
    updates,
    versions::{Held, Kept, Versions},
    visitor::{AccessLog, Places, Proxy, VISITOR, Visitor, current, device},
};

mod account;
mod dav;
mod git;
mod live;
mod servers;
mod setup;
mod shares;
mod uploads;

const PAGE_POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; \
     font-src 'self'; media-src 'self'; connect-src 'self'; manifest-src 'self'; frame-src 'self'; form-action 'none'; \
     base-uri 'none'; frame-ancestors 'self'";

/// Large pieces make downloads several times faster than the default of 4 kB.
const CHUNK: usize = 256 * 1024;

#[derive(Clone)]
struct App {
    storage: Arc<Disk>,
    auth: Arc<Auth>,
    setup: Arc<Setup>,
    activity: Arc<Activity>,
    access: Arc<AccessLog>,
    places: Arc<Places>,
    proxy: Proxy,
    git: Arc<Git>,
    github: Arc<GitHub>,
    previews: Arc<live::Previews>,
    labels: Arc<Labels>,
    keys: Arc<Keys>,
    locks: Arc<dav::Locks>,
    shares: Arc<Shares>,
    door: Arc<shares::Door>,
    versions: Arc<Versions>,
    stills: Arc<Stills>,
    /// Making a small copy takes memory and a processor, and counting folders a disk. Only a few do so at once.
    darkroom: Arc<Semaphore>,
    scales: Arc<Semaphore>,
    keeping: Arc<Keeping>,
    /// Held while a shared folder is packed.
    packing: Arc<tokio::sync::Mutex<()>>,
    uploads: Arc<uploads::Uploads>,
    /// Where SilentFiles keeps what it remembers, outside the served folder.
    data: Arc<PathBuf>,
}

/// `data` is the folder for everything SilentFiles remembers.
pub fn router(
    storage: Disk,
    git: Git,
    auth: Auth,
    setup: Setup,
    activity: Arc<Activity>,
    data: &Path,
    proxy: Proxy,
) -> io::Result<Router> {
    let app = App {
        storage: Arc::new(storage),
        auth: Arc::new(auth),
        setup: Arc::new(setup),
        activity,
        access: Arc::new(AccessLog::open(data)?),
        places: Arc::new(Places::open(data)),
        proxy,
        git: Arc::new(git),
        github: Arc::new(GitHub::open(data)),
        previews: Arc::default(),
        labels: Arc::new(Labels::open(data)?),
        keys: Arc::new(Keys::open(data)?),
        locks: Arc::default(),
        shares: Arc::new(Shares::open(data)?),
        door: Arc::default(),
        versions: Arc::new(Versions::open(data)?),
        stills: Arc::new(Stills::open(data)?),
        darkroom: Arc::new(Semaphore::new(3)),
        scales: Arc::new(Semaphore::new(2)),
        keeping: Arc::new(Keeping::open(data)?),
        packing: Arc::default(),
        uploads: Arc::default(),
        data: Arc::new(data.into()),
    };
    watch_trash(&app);
    let private = Router::new()
        .route("/api/list", get(list))
        .route("/api/search", get(search))
        .route("/api/search/inside", get(search_inside))
        .route("/api/weights", get(weigh))
        .route("/api/labels", get(list_labels).post(change_labels))
        .route("/api/space", get(space))
        .route("/api/activity", get(list_activity).delete(forget_activity))
        .layer(CompressionLayer::new())
        .route("/api/file", get(read).put(write))
        .route("/api/still", get(still))
        .route("/api/upload", post(uploads::open).patch(uploads::piece).delete(uploads::stop))
        .route("/api/keys", get(account::list_keys).post(account::add_key).delete(account::end_key))
        .route("/api/qr", get(qr))
        .route("/api/shares", get(shares::list).post(shares::add).delete(shares::end))
        .route("/api/folder", put(create_folder))
        .route("/api/move", post(rename))
        .route("/api/copy", post(copy))
        .route("/api/extract", post(extract))
        .route("/api/compress", post(compress))
        .route("/api/download", get(prepared).post(prepare))
        .route("/api/trash", get(list_origins).post(trash))
        .route("/api/trash/restore", post(restore))
        .route("/api/trash/keeping", get(keeping).put(keep_for))
        .route("/api/about", get(about))
        .route("/api/update", get(look_for_update).post(update))
        .route("/api/details", get(details))
        .route("/api/rights", post(set_rights))
        .route("/api/repair", get(check_up).post(repair))
        .route("/api/versions", get(list_versions).delete(forget_versions))
        .route("/api/versions/text", get(version_text))
        .route("/api/item", delete(delete_item))
        .route("/api/git", get(git::overview).post(git::act))
        .route("/api/git/diff", get(git::difference))
        .route("/api/git/create", post(git::create))
        .route("/api/git/clone", post(git::clone))
        .route("/api/github", get(git::account).post(git::connect).delete(git::disconnect))
        .route("/api/github/projects", get(git::projects))
        .route("/api/servers", get(servers::list).post(servers::save).delete(servers::remove))
        .route("/api/live", post(live::open).put(live::draft))
        .route("/api/logout", post(account::sign_out))
        .route("/api/account", get(account::account))
        .route("/api/account/names", post(account::set_names))
        .route("/api/account/email", post(account::set_email))
        .route("/api/account/password", post(account::set_password))
        .route("/api/account/two-step", post(account::start_two_step))
        .route("/api/account/two-step/confirm", post(account::finish_two_step))
        .route("/api/account/two-step/off", post(account::stop_two_step))
        .route("/api/account/passkey", post(account::start_passkey).delete(account::remove_passkey))
        .route("/api/account/passkey/confirm", post(account::finish_passkey))
        .route("/api/account/device", delete(account::sign_out_device))
        .route("/api/access", get(account::list_access))
        .route("/api/places", post(account::install_places))
        .layer(middleware::from_fn_with_state(app.clone(), signed_in_only));
    let public = Router::new()
        .route("/", get(page))
        .route("/setup", get(page))
        .route("/settings", get(page))
        .route("/about", get(page))
        .route("/roadmap", get(page))
        .route("/more", get(page))
        .route("/activity", get(page))
        .route("/shortcuts", get(page))
        .route("/access", get(page))
        .route("/servers", get(page))
        .route("/shares", get(page))
        .route("/s/{id}", get(shares::page))
        .route("/s/{id}/{*path}", get(shares::page))
        .route("/git", get(page))
        .route("/git/{*path}", get(page))
        .route("/browse", get(page))
        .route("/browse/{*path}", get(page))
        .route("/apple-touch-icon.png", get(apple_touch_icon))
        .route("/assets/{version}/{name}", get(asset))
        .fallback(elsewhere)
        .layer(CompressionLayer::new())
        .route("/api/login", get(account::ways_in).post(account::sign_in))
        .route("/api/login/code", post(account::sign_in_code))
        .route("/api/login/passkey", post(account::passkey_options))
        .route("/api/login/passkey/confirm", post(account::sign_in_passkey))
        .route("/api/setup", get(setup::state))
        .route("/api/setup/code", post(setup::enter))
        .route("/api/setup/owner", post(setup::owner))
        .route("/api/setup/storage", get(setup::storage))
        .route("/api/setup/finish", post(setup::finish))
        .route("/live/{id}/{*path}", get(live::read))
        .route("/api/shared/{id}", get(shares::look).post(shares::unlock))
        .route("/api/shared/{id}/send", post(shares::offer).patch(shares::give).delete(shares::take_back))
        .route("/api/shared/{id}/file", get(shares::read))
        .route("/api/shared/{id}/zip", get(shares::pack))
        .route("/dav", any(dav::answer))
        .route("/dav/", any(dav::answer))
        .route("/dav/{*path}", any(dav::answer))
        .route("/health", get(|| async { "ok" }));
    let header = |name, value| SetResponseHeaderLayer::if_not_present(name, HeaderValue::from_static(value));
    let app = private
        .merge(public)
        .layer(middleware::from_fn_with_state(app.clone(), know_visitor))
        .layer(middleware::from_fn(own_page_only))
        // `no-transform`: a proxy such as Cloudflare must not put scripts of its own into the pages.
        .layer(header(header::CACHE_CONTROL, "no-store, no-transform"))
        .layer(header(header::CONTENT_SECURITY_POLICY, PAGE_POLICY))
        .layer(header(header::REFERRER_POLICY, "no-referrer"))
        .layer(header(header::X_CONTENT_TYPE_OPTIONS, "nosniff"))
        .with_state(app);
    Ok(app)
}

/// Looks every hour for things whose time in the trash is over. Ends with the router.
fn watch_trash(app: &App) {
    let (activity, keeping, storage) =
        (Arc::downgrade(&app.activity), Arc::downgrade(&app.keeping), Arc::downgrade(&app.storage));
    let rest = (app.labels.clone(), app.versions.clone(), app.stills.clone());
    tokio::spawn(async move {
        let mut hours = tokio::time::interval(std::time::Duration::from_secs(60 * 60));
        loop {
            hours.tick().await;
            let (Some(activity), Some(keeping), Some(storage)) =
                (activity.upgrade(), keeping.upgrade(), storage.upgrade())
            else {
                return;
            };
            let (labels, versions, stills) = rest.clone();
            let done = blocking(move || {
                stills.trim()?;
                clear_trash(&activity, &keeping, &storage, &labels, &versions, &stills)
            })
            .await;
            if let Err(e) = done {
                tracing::warn!("cannot look through the trash: {e}");
            }
        }
    });
}

fn clear_trash(
    activity: &Arc<Activity>,
    keeping: &Keeping,
    storage: &Disk,
    labels: &Labels,
    versions: &Versions,
    stills: &Stills,
) -> io::Result<()> {
    let names: Vec<String> = storage.trashed()?;
    for name in keeping.due(&names)? {
        let path = format!(".trash/{name}");
        let change = activity.begin("expire", &path, None);
        let result = storage.delete(&path).and_then(|()| {
            labels.follow(&path, None)?;
            stills.forget(&path);
            versions.follow(&path, None)
        });
        change.end(&result, None);
    }
    Ok(())
}

// Who may call

/// Changes need a header that other sites cannot send without permission, which stops cross-site requests. A key is such a
/// header too: no browser adds it by itself.
async fn own_page_only(request: Request, next: Next) -> Response {
    if request.method() != Method::GET
        && request.method() != Method::HEAD
        && key_of(request.headers()).is_none()
        && !is_drive(request.uri().path())
        && !request.headers().contains_key("x-silentfiles")
    {
        return (StatusCode::FORBIDDEN, "Missing X-SilentFiles header").into_response();
    }
    next.run(request).await
}

async fn know_visitor(
    State(app): State<App>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
    next: Next,
) -> Response {
    let address = app.proxy.address(peer, request.headers());
    let visitor =
        Visitor { address: address.to_string(), place: app.places.find(address), device: device(request.headers()) };
    VISITOR.scope(visitor, next.run(request)).await
}

/// The drive takes no session at all, only a key with every request.
fn is_drive(path: &str) -> bool {
    path == "/dav" || path.starts_with("/dav/")
}

/// The key a program sends with its request.
fn key_of(headers: &HeaderMap) -> Option<&str> {
    let (kind, key) = headers.get(header::AUTHORIZATION)?.to_str().ok()?.split_once(' ')?;
    kind.eq_ignore_ascii_case("bearer").then_some(key.trim())
}

/// A request with a key gets what the key may do, even when the browser of the owner sent it.
async fn signed_in_only(State(app): State<App>, request: Request, next: Next) -> Response {
    if let Some(key) = key_of(request.headers()) {
        let Some(key) = app.keys.find(key) else { return StatusCode::UNAUTHORIZED.into_response() };
        if !key.may(request.method(), request.uri().path(), request.uri().query().unwrap_or_default()) {
            return (StatusCode::FORBIDDEN, "This key can't do that.").into_response();
        }
        return as_key(&key, next.run(request)).await;
    }
    if !app.auth.is_signed_in(account::session(request.headers())) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    next.run(request).await
}

/// The history then names the key, not the program that used it.
async fn as_key<T>(key: &Key, work: impl Future<Output = T>) -> T {
    let visitor = Visitor { device: format!("Key {}", key.name), ..current() };
    VISITOR.scope(visitor, work).await
}

#[derive(Deserialize)]
struct Text {
    text: String,
}

/// A QR code as rows of dark and light, drawn by the page itself.
async fn qr(Query(Text { text }): Query<Text>) -> Result<Json<Vec<String>>, Error> {
    Ok(Json(squares(&text)?))
}

fn squares(text: &str) -> io::Result<Vec<String>> {
    let code = qrcode::QrCode::new(text).map_err(|_| refuse("This is too long for a QR code."))?;
    let dark: Vec<char> =
        code.to_colors().into_iter().map(|color| if color == qrcode::Color::Dark { '1' } else { '0' }).collect();
    Ok(dark.chunks(code.width()).map(|row| row.iter().collect()).collect())
}

// Files

#[derive(Deserialize)]
struct At {
    #[serde(default)]
    path: String,
    #[serde(default)]
    q: String,
    #[serde(default)]
    download: bool,
    /// Also counts what a folder holds, which takes a while.
    #[serde(default)]
    count: bool,
}

#[derive(Deserialize)]
struct Move {
    from: String,
    to: String,
}

#[derive(Serialize)]
struct Trashed {
    path: String,
}

async fn list(State(app): State<App>, Query(at): Query<At>) -> Result<Json<Listing>, Error> {
    Ok(Json(blocking(move || app.storage.list(&at.path)).await?))
}

async fn list_labels(State(app): State<App>) -> Json<BTreeMap<String, Label>> {
    Json(app.labels.all())
}

async fn change_labels(State(app): State<App>, Json(change): Json<Change>) -> Result<StatusCode, Error> {
    blocking(move || app.labels.change(&change)).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn space(State(app): State<App>) -> Result<Json<Space>, Error> {
    Ok(Json(blocking(move || app.storage.space()).await?))
}

/// Answers with `X-More` when a limit ended the search early.
async fn search(State(app): State<App>, Query(at): Query<At>, Query(wanted): Query<Wanted>) -> Result<Response, Error> {
    let (found, more) = blocking(move || app.storage.search(&at.path, &at.q, &wanted)).await?;
    let mut response = Json(found).into_response();
    if more {
        response.headers_mut().insert("x-more", HeaderValue::from_static("yes"));
    }
    Ok(response)
}

/// The sizes of the folders in a folder, a part at a time. `q` is the name to go on behind.
async fn weigh(State(app): State<App>, Query(at): Query<At>) -> Result<Json<Weights>, Error> {
    let _turn = app.scales.clone().acquire_owned().await.map_err(io::Error::other)?;
    Ok(Json(blocking(move || app.storage.weigh(&at.path, &at.q)).await?))
}

#[derive(Deserialize)]
struct Print {
    path: String,
    side: u32,
}

async fn still(
    State(app): State<App>,
    Query(Print { path, side }): Query<Print>,
    headers: HeaderMap,
) -> Result<Response, Error> {
    Ok(show_still(app, path, side, &headers).await?)
}

/// A small copy of a picture. The browser asks each time whether it is still right, so nothing is seen after signing out.
async fn show_still(app: App, path: String, side: u32, headers: &HeaderMap) -> io::Result<Response> {
    let _turn = app.darkroom.clone().acquire_owned().await.map_err(io::Error::other)?;
    let known = headers.get(header::IF_NONE_MATCH).cloned();
    let made = blocking(move || {
        let path = clean(&path)?;
        let original = app.storage.read(&path)?;
        let version = original.version.clone();
        if known.is_some_and(|known| known == version.as_str()) {
            return Ok((version, None));
        }
        Ok((version, Some(app.stills.of(&path, original, side)?)))
    })
    .await;
    let (version, still) = match made {
        Err(problem) if problem.kind() == io::ErrorKind::Unsupported => {
            return Ok(StatusCode::UNSUPPORTED_MEDIA_TYPE.into_response());
        }
        made => made?,
    };
    let keep = [(header::ETAG, version), (header::CACHE_CONTROL, "private, no-cache".into())];
    Ok(match still {
        None => (StatusCode::NOT_MODIFIED, keep).into_response(),
        Some(Still { bytes, kind }) => (keep, [(header::CONTENT_TYPE, kind)], bytes).into_response(),
    })
}

async fn search_inside(
    State(app): State<App>,
    Query(at): Query<At>,
    Query(wanted): Query<Wanted>,
) -> Result<Json<Inside>, Error> {
    Ok(Json(blocking(move || app.storage.search_inside(&at.path, &at.q, &wanted)).await?))
}

async fn create_folder(State(app): State<App>, Query(at): Query<At>) -> Result<StatusCode, Error> {
    let path = at.path.clone();
    app.record("folder", &path, None, move |app| app.storage.create_folder(&at.path)).await?;
    Ok(StatusCode::CREATED)
}

/// Moving is one step on the same disk. Another disk takes a while, so that goes on by itself and answers with its id.
async fn rename(State(app): State<App>, Json(Move { from, to }): Json<Move>) -> Result<Response, Error> {
    let change = app.activity.begin("move", &from, Some(&to));
    let started = blocking(move || {
        let result = app.storage.rename(&from, &to).and_then(|()| app.follow(&from, Some(&to)));
        if !result.as_ref().is_err_and(|e| e.kind() == std::io::ErrorKind::CrossesDevices) {
            change.end(&result, None);
            return result.map(|()| None);
        }
        let id = change.id;
        tokio::task::spawn_blocking(move || {
            let result = app.storage.carry(&from, &to, &change.progress);
            let result = result.and_then(|to| app.follow(&from, Some(&to)));
            change.end(&result, None);
        });
        Ok(Some(Started { id }))
    })
    .await?;
    Ok(match started {
        Some(started) => (StatusCode::ACCEPTED, Json(started)).into_response(),
        None => StatusCode::NO_CONTENT.into_response(),
    })
}

async fn trash(State(app): State<App>, Query(at): Query<At>) -> Result<Json<Trashed>, Error> {
    let path = at.path.clone();
    let path = app.record("trash", &path, None, move |app| app.throw_away(&at.path)).await?;
    Ok(Json(Trashed { path }))
}

/// By name in the trash, where each thing came from.
async fn list_origins(State(app): State<App>) -> Json<BTreeMap<String, String>> {
    Json(app.keeping.origins())
}

/// Puts something from the trash back where it came from. Folders that are gone meanwhile are made again, and a taken name
/// gets a number. Without a known place it goes to the top folder.
async fn restore(State(app): State<App>, Query(at): Query<At>) -> Result<Json<Trashed>, Error> {
    let path = at.path.clone();
    let path = app.record("restore", &path, None, move |app| {
        let inner = at.path.strip_prefix(".trash/").unwrap_or_default();
        let (name, rest) = inner.split_once('/').map_or((inner, ""), |(name, _)| (name, &inner[name.len()..]));
        if name.is_empty() {
            return Err(refuse("Only things in the trash can be restored."));
        }
        let wanted = app.keeping.origins().remove(name).unwrap_or_else(|| name.into()) + rest;
        for (end, _) in wanted.match_indices('/') {
            match app.storage.create_folder(&wanted[..end]) {
                Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => return Err(e),
                _ => {}
            }
        }
        let mut target = wanted.clone();
        for number in 2.. {
            match app.storage.rename(&at.path, &target) {
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => target = numbered(&wanted, number),
                done => {
                    done?;
                    break;
                }
            }
        }
        app.follow(&at.path, Some(&target))?;
        Ok(target)
    });
    let path = path.await?;
    Ok(Json(Trashed { path }))
}

async fn delete_item(State(app): State<App>, Query(at): Query<At>) -> Result<StatusCode, Error> {
    let path = at.path.clone();
    app.record("delete", &path, None, move |app| {
        app.storage.delete(&at.path)?;
        app.follow(&at.path, None)
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize, Deserialize)]
struct Days {
    days: u64,
}

async fn keeping(State(app): State<App>) -> Json<Days> {
    Json(Days { days: app.keeping.days() })
}

async fn keep_for(State(app): State<App>, Json(Days { days }): Json<Days>) -> Result<StatusCode, Error> {
    blocking(move || {
        app.keeping.set_days(days)?;
        clear_trash(&app.activity, &app.keeping, &app.storage, &app.labels, &app.versions, &app.stills)
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

// Earlier versions of a text

#[derive(Deserialize)]
struct Version {
    path: String,
    id: String,
}

async fn list_versions(State(app): State<App>, Query(at): Query<At>) -> Json<Vec<Kept>> {
    Json(app.versions.of(&at.path))
}

async fn forget_versions(State(app): State<App>, Query(at): Query<At>) -> Result<StatusCode, Error> {
    blocking(move || app.versions.follow(&at.path, None)).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn version_text(
    State(app): State<App>,
    Query(Version { path, id }): Query<Version>,
    headers: HeaderMap,
) -> Result<Response, Error> {
    let version = format!("\"{id}\"");
    let name = path.rsplit('/').next().unwrap_or_default().to_owned();
    let file = blocking(move || app.versions.read(&path, &id)).await?;
    let size = file.metadata()?.len();
    Ok(send(file, size, version, None, &name, &headers).await?)
}

/// With `If-Match`, replaces that version of the file; without it, only creates a new one.
async fn write(
    State(app): State<App>,
    Query(at): Query<At>,
    headers: HeaderMap,
    body: Body,
) -> Result<Response, Error> {
    let replaces = headers.get(header::IF_MATCH).map(|value| value.to_str().unwrap_or_default().to_owned());
    let empty = headers.get(header::CONTENT_LENGTH).is_some_and(|length| length == "0");
    let action = if replaces.is_some() {
        "save"
    } else if empty {
        "file"
    } else {
        "upload"
    };
    let change = app.activity.begin(action, &at.path, None);
    let result = receive(app, at.path, replaces, body, &change.progress).await;
    change.end(&result, None);
    Ok((StatusCode::CREATED, [(header::ETAG, result?)]).into_response())
}

async fn receive(
    app: App,
    path: String,
    replaces: Option<String>,
    mut body: Body,
    progress: &Progress,
) -> io::Result<String> {
    let (storage, target) = (app.storage.clone(), path.clone());
    let mut upload = blocking(move || storage.upload(&target)).await?;
    let mut file = tokio::fs::File::from_std(upload.take_file()?);
    while let Some(frame) = body.frame().await {
        let lost = |_| io::Error::other("The connection was lost before everything arrived.");
        if let Ok(data) = frame.map_err(lost)?.into_data() {
            file.write_all(&data).await?;
            progress.add(data.len() as u64)?;
        }
    }
    file.sync_all().await?;
    drop(file.into_std().await); // Windows cannot rename an open file.
    blocking(move || {
        let held = replaces.as_deref().and_then(|expected| app.hold(&path, expected));
        let version = upload.finish(replaces.as_deref())?;
        if let Some(held) = held
            && let Err(e) = app.versions.keep(&path, held)
        {
            tracing::warn!("cannot keep the earlier version of {path:?}: {e}");
        }
        Ok(version)
    })
    .await
}

// Long work: the answer only carries a number, the activity list tells how it goes

#[derive(Deserialize)]
struct Extract {
    path: String,
    password: Option<String>,
}

#[derive(Deserialize)]
struct Compress {
    #[serde(flatten)]
    pack: Pack,
    to: String,
}

#[derive(Serialize, Deserialize)]
struct Started {
    id: u64,
}

async fn copy(State(app): State<App>, Json(Move { from, to }): Json<Move>) -> Json<Started> {
    app.start("copy", &from.clone(), Some(&to.clone()), move |app, progress| app.storage.copy(&from, &to, progress))
}

async fn extract(State(app): State<App>, Json(Extract { path, password }): Json<Extract>) -> Json<Started> {
    app.start("extract", &path.clone(), None, move |app, progress| {
        app.storage.extract(&path, password.as_deref().filter(|password| !password.is_empty()), progress)
    })
}

async fn compress(State(app): State<App>, Json(Compress { pack, to }): Json<Compress>) -> Json<Started> {
    app.start("compress", &pack.title(), Some(&to.clone()), move |app, progress| {
        app.storage.compress(&pack, &to, progress)
    })
}

/// Packs items for a download. The archive waits outside the served folder, where only this program can reach it.
async fn prepare(State(app): State<App>, Json(pack): Json<Pack>) -> Json<Started> {
    app.start("download", &pack.title(), None, move |app, progress| {
        let place = forget_old_packs(&app.data)?.join(progress.id().to_string());
        let packed = app.storage.pack(&pack, std::fs::File::create(&place)?, progress);
        if packed.is_err() {
            std::fs::remove_file(&place)?;
        }
        packed?;
        Ok(pack.name() + pack.format.ending())
    })
}

/// Returns the folder for packed downloads.
fn forget_old_packs(data: &Path) -> io::Result<PathBuf> {
    let folder = data.join("downloads");
    std::fs::create_dir_all(&folder)?;
    for old in std::fs::read_dir(&folder)?.flatten() {
        // Another download may clear away the same file at this moment.
        let age = old.metadata().and_then(|meta| meta.modified()).ok().and_then(|time| time.elapsed().ok());
        if age.is_some_and(|age| age > PREPARED) {
            let _ = std::fs::remove_file(old.path());
        }
    }
    Ok(folder)
}

async fn prepared(
    State(app): State<App>,
    Query(Started { id }): Query<Started>,
    headers: HeaderMap,
) -> Result<Response, Error> {
    let gone = || problem(ErrorKind::NotFound, "This download is no longer ready. Download the folder again.");
    let name = app.activity.list().into_iter().find(|record| record.id == id).and_then(|record| record.to);
    let name = name.ok_or_else(gone)?;
    let place = app.data.join("downloads").join(id.to_string());
    let file = blocking(move || std::fs::File::open(place)).await.map_err(|_| gone())?;
    let size = file.metadata()?.len();
    Ok(send(file, size, format!("\"{id}\""), None, &name, &headers).await?)
}

impl Pack {
    fn title(&self) -> String {
        match self.paths.as_slice() {
            [only] => only.clone(),
            many => format!("{} items", many.len()),
        }
    }

    /// One item gives the archive its name, several the folder they are in.
    fn name(&self) -> String {
        let Some(first) = self.paths.first() else { return "Files".into() };
        let path = if self.paths.len() == 1 { first } else { first.rsplit_once('/').map_or("", |(folder, _)| folder) };
        path.rsplit('/').next().filter(|name| !name.is_empty()).unwrap_or("Files").into()
    }
}

impl App {
    /// Copies a text before it is replaced. Saving matters more, so when this fails the file is saved all the same.
    /// Files on other servers are left out: they would have to travel here first.
    fn hold(&self, path: &str, expected: &str) -> Option<Held> {
        if path.starts_with(".servers/") {
            return None;
        }
        // Anything else than what the page had read is not replaced, so there is nothing to keep.
        let open = self.storage.read(path).ok().filter(|open| open.version == expected)?;
        self.versions.hold(open.file).unwrap_or_else(|e| {
            tracing::warn!("cannot keep the earlier version of {path:?}: {e}");
            None
        })
    }

    /// Moves an item to the trash and returns its place there.
    fn throw_away(&self, path: &str) -> io::Result<String> {
        let place = self.storage.trash(path)?;
        self.keeping.arrived(place.rsplit('/').next().unwrap_or_default(), path)?;
        self.labels.follow(path, Some(&place))?;
        self.versions.follow(path, Some(&place))?;
        self.stills.forget(path);
        self.shares.follow(path, None)?; // Nobody expects a link to show what is in the trash.
        Ok(place)
    }

    /// What is known about an item goes where the item goes.
    fn follow(&self, from: &str, to: Option<&str>) -> io::Result<()> {
        self.labels.follow(from, to)?;
        self.versions.follow(from, to)?;
        self.stills.forget(from);
        self.shares.follow(from, to)
    }

    /// Does a quick change and writes down how it went.
    async fn record<T: Send + 'static>(
        &self,
        action: &str,
        item: &str,
        to: Option<&str>,
        work: impl FnOnce(Self) -> io::Result<T> + Send + 'static,
    ) -> io::Result<T> {
        let change = self.activity.begin(action, item, to);
        let app = self.clone();
        blocking(move || {
            // Ends here and not after the await, so a browser that left does not make finished work look lost.
            let result = work(app);
            change.end(&result, None);
            result
        })
        .await
    }

    /// Starts long work. It returns where the result is.
    fn start(
        &self,
        action: &str,
        item: &str,
        to: Option<&str>,
        work: impl FnOnce(Self, &Arc<Progress>) -> io::Result<String> + Send + 'static,
    ) -> Json<Started> {
        let change = self.activity.begin(action, item, to);
        let (app, id) = (self.clone(), change.id);
        tokio::task::spawn_blocking(move || {
            let result = work(app, &change.progress);
            let to = result.as_ref().ok().cloned();
            change.end(&result, to);
        });
        Json(Started { id })
    }
}

async fn about() -> Result<Json<updates::About>, Error> {
    Ok(Json(blocking(|| Ok(updates::about())).await?))
}

async fn look_for_update() -> Result<Json<updates::Found>, Error> {
    Ok(Json(blocking(updates::look).await?))
}

async fn update(State(app): State<App>) -> Json<Started> {
    app.start("update", "SilentFiles", None, |_, progress| {
        let program = updates::install(progress)?;
        std::thread::spawn(move || {
            // The page needs a moment to hear that it worked.
            std::thread::sleep(std::time::Duration::from_secs(2));
            updates::restart(&program);
        });
        Ok(String::new())
    })
}

async fn details(State(app): State<App>, Query(at): Query<At>) -> Result<Json<Details>, Error> {
    Ok(Json(blocking(move || app.storage.details(&at.path, at.count)).await?))
}

#[derive(Deserialize)]
struct NewRights {
    paths: Vec<String>,
    mode: u32,
    /// Also everything in a folder.
    inside: bool,
}

async fn set_rights(State(app): State<App>, Json(new): Json<NewRights>) -> Result<Json<Started>, Error> {
    let NewRights { paths, mode, inside } = new;
    if mode > 0o777 || paths.is_empty() {
        return Err(refuse("These permissions don't exist.").into());
    }
    let item = if let [only] = paths.as_slice() { only.clone() } else { format!("{} items", paths.len()) };
    Ok(app.start("permissions", &item, None, move |app, progress| {
        for path in &paths {
            app.storage.set_rights(path, mode, inside, progress)?;
        }
        Ok(paths[0].clone())
    }))
}

async fn check_up(State(app): State<App>) -> Result<Json<Checkup>, Error> {
    Ok(Json(blocking(move || app.storage.check_up()).await?))
}

async fn repair(State(app): State<App>, Json(what): Json<Repair>) -> Json<Started> {
    app.start("repair", "Files", None, move |app, progress| {
        app.storage.repair(what, progress)?;
        Ok(String::new())
    })
}

#[derive(Deserialize)]
struct Which {
    id: Option<u64>,
}

async fn list_activity(State(app): State<App>, Query(which): Query<Which>) -> Json<Vec<Record>> {
    let mut records = app.activity.list();
    if let Some(id) = which.id {
        records.retain(|record| record.id == id);
    }
    Json(records)
}

/// Stops one running change, or clears the list.
async fn forget_activity(State(app): State<App>, Query(which): Query<Which>) -> Result<StatusCode, Error> {
    match which.id {
        Some(id) => app.activity.stop(id),
        None => blocking(move || app.activity.clear()).await?,
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Only types that cannot run script open in the browser. The rest download, so a stored page or drawing never runs
/// as this site.
fn viewable(path: &str) -> Option<&'static str> {
    let (_, extension) = path.rsplit_once('.')?;
    Some(match extension.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "pdf" => "application/pdf",
        _ => return None,
    })
}

async fn read(State(app): State<App>, Query(at): Query<At>, headers: HeaderMap) -> Result<Response, Error> {
    let path = at.path.clone();
    let open = blocking(move || app.storage.read(&path)).await?;
    let kind = viewable(&at.path).filter(|_| !at.download);
    let name = at.path.rsplit('/').next().unwrap_or_default();
    Ok(send(open.file, open.size, open.version, kind, name, &headers).await?)
}

/// Sends a file, or the part of it that was asked for. Without a `kind` the browser saves it instead of showing it.
async fn send(
    file: std::fs::File,
    size: u64,
    version: String,
    kind: Option<&'static str>,
    name: &str,
    headers: &HeaderMap,
) -> io::Result<Response> {
    let range = headers.get(header::RANGE).and_then(|value| value.to_str().ok());
    let (start, length, status) = match range.and_then(|range| byte_range(range, size)) {
        Some((start, end)) => (start, end - start + 1, StatusCode::PARTIAL_CONTENT),
        None => (0, size, StatusCode::OK),
    };
    let mut file = tokio::fs::File::from_std(file);
    file.seek(SeekFrom::Start(start)).await?;
    // `take` keeps the body at the announced length when the file grows meanwhile.
    let mut response =
        (status, Body::from_stream(ReaderStream::with_capacity(file.take(length), CHUNK))).into_response();

    // Chrome does not show a PDF in a sandbox.
    let policy = if kind == Some("application/pdf") { "default-src 'none'" } else { "default-src 'none'; sandbox" };
    let out = response.headers_mut();
    out.insert(header::CONTENT_TYPE, HeaderValue::from_static(kind.unwrap_or("application/octet-stream")));
    out.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(policy));
    out.insert(header::CONTENT_LENGTH, length.into());
    out.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    out.insert(header::ETAG, version.parse().map_err(io::Error::other)?);
    if status == StatusCode::PARTIAL_CONTENT {
        let range = format!("bytes {start}-{}/{size}", start + length - 1);
        out.insert(header::CONTENT_RANGE, range.parse().map_err(io::Error::other)?);
    }
    if kind.is_none() {
        let name: String = name.bytes().map(|byte| format!("%{byte:02X}")).collect();
        let value = format!("attachment; filename*=UTF-8''{name}");
        out.insert(header::CONTENT_DISPOSITION, value.parse().map_err(io::Error::other)?);
    }
    Ok(response)
}

/// First and last byte of a single range. `None` means: send the whole file, which HTTP allows for any other form.
fn byte_range(range: &str, size: u64) -> Option<(u64, u64)> {
    let (start, end) = range.strip_prefix("bytes=")?.split_once('-')?;
    let last = size.checked_sub(1)?;
    let (start, end) = match (start, end) {
        ("", suffix) => (size.saturating_sub(suffix.parse().ok()?), last),
        (start, "") => (start.parse().ok()?, last),
        (start, end) => (start.parse().ok()?, end.parse::<u64>().ok()?.min(last)),
    };
    (start <= end).then_some((start, end))
}

// The interface, built into the binary

/// How long a packed download waits to be fetched.
const PREPARED: std::time::Duration = std::time::Duration::from_secs(60 * 60);

/// PDF.js with the fonts, character maps and image decoders it asks for, packed by `scripts/pack-pdf.sh`.
const PDF_ENGINE: &[u8] = include_bytes!("../web/dist/pdf.tar");
/// Its worker has rules of its own: it may run WebAssembly, which unpacks scanned pages. The page itself may not.
const WORKER_POLICY: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";

const APPLE_TOUCH_ICON: &[u8] = include_bytes!("../web/icon-apple.png");

const ASSETS: &[(&str, &str, &[u8])] = &[
    ("app.js", "text/javascript", include_bytes!("../web/app.js")),
    ("pictures.js", "text/javascript", include_bytes!("../web/pictures.js")),
    ("deck.js", "text/javascript", include_bytes!("../web/deck.js")),
    ("rope.js", "text/javascript", include_bytes!("../web/rope.js")),
    ("idle.js", "text/javascript", include_bytes!("../web/idle.js")),
    ("landing.js", "text/javascript", include_bytes!("../web/landing.js")),
    ("shelve.js", "text/javascript", include_bytes!("../web/shelve.js")),
    ("setup.js", "text/javascript", include_bytes!("../web/setup.js")),
    ("vcr.js", "text/javascript", include_bytes!("../web/vcr.js")),
    ("knob.js", "text/javascript", include_bytes!("../web/knob.js")),
    ("cinema.js", "text/javascript", include_bytes!("../web/cinema.js")),
    ("door.js", "text/javascript", include_bytes!("../web/door.js")),
    ("keychain.js", "text/javascript", include_bytes!("../web/keychain.js")),
    ("servers.js", "text/javascript", include_bytes!("../web/servers.js")),
    ("cassette.js", "text/javascript", include_bytes!("../web/cassette.js")),
    ("walkman.js", "text/javascript", include_bytes!("../web/walkman.js")),
    ("passage.js", "text/javascript", include_bytes!("../web/passage.js")),
    ("subtitles.js", "text/javascript", include_bytes!("../web/subtitles.js")),
    ("player.js", "text/javascript", include_bytes!("../web/player.js")),
    ("sound.js", "text/javascript", include_bytes!("../web/sound.js")),
    ("foley.js", "text/javascript", include_bytes!("../web/foley.js")),
    ("foley-worker.js", "text/javascript", include_bytes!("../web/foley-worker.js")),
    ("share.js", "text/javascript", include_bytes!("../web/share.js")),
    ("shares.js", "text/javascript", include_bytes!("../web/shares.js")),
    ("upload.js", "text/javascript", include_bytes!("../web/upload.js")),
    ("rack.js", "text/javascript", include_bytes!("../web/rack.js")),
    ("set.js", "text/javascript", include_bytes!("../web/set.js")),
    ("finder.js", "text/javascript", include_bytes!("../web/finder.js")),
    ("terminal.js", "text/javascript", include_bytes!("../web/terminal.js")),
    ("screws.svg", "image/svg+xml", include_bytes!("../web/screws.svg")),
    ("screws-brass.svg", "image/svg+xml", include_bytes!("../web/screws-brass.svg")),
    ("walnut.svg", "image/svg+xml", include_bytes!("../web/walnut.svg")),
    ("board.svg", "image/svg+xml", include_bytes!("../web/board.svg")),
    ("labels.js", "text/javascript", include_bytes!("../web/labels.js")),
    ("tabs.js", "text/javascript", include_bytes!("../web/tabs.js")),
    ("panes.js", "text/javascript", include_bytes!("../web/panes.js")),
    ("editor.js", "text/javascript", include_bytes!("../web/dist/editor.js")),
    ("style.css", "text/css", include_bytes!("../web/style.css")),
    ("icons.svg", "image/svg+xml", include_bytes!("../web/icons.svg")),
    ("mark.svg", "image/svg+xml", include_bytes!("../web/mark.svg")),
    ("app.webmanifest", "application/manifest+json", include_bytes!("../web/app.webmanifest")),
    ("icon-192.png", "image/png", include_bytes!("../web/icon-192.png")),
    ("icon-512.png", "image/png", include_bytes!("../web/icon-512.png")),
    ("icon-maskable.png", "image/png", include_bytes!("../web/icon-maskable.png")),
    ("icon-apple.png", "image/png", APPLE_TOUCH_ICON),
    ("install.js", "text/javascript", include_bytes!("../web/install.js")),
    ("roadmap.js", "text/javascript", include_bytes!("../web/roadmap.js")),
    ("more.js", "text/javascript", include_bytes!("../web/more.js")),
    ("roadmap.md", "text/markdown; charset=utf-8", include_bytes!("../ROADMAP.md")),
    ("files.js", "text/javascript", include_bytes!("../web/files.js")),
    ("optic.js", "text/javascript", include_bytes!("../web/optic.js")),
    ("floppy.js", "text/javascript", include_bytes!("../web/floppy.js")),
    ("about.js", "text/javascript", include_bytes!("../web/about.js")),
    ("microfiche.js", "text/javascript", include_bytes!("../web/microfiche.js")),
    ("office.js", "text/javascript", include_bytes!("../web/office.js")),
    ("printer.js", "text/javascript", include_bytes!("../web/printer.js")),
    ("pdf.tar", "application/x-tar", PDF_ENGINE),
    ("save.js", "text/javascript", include_bytes!("../web/save.js")),
    ("send.js", "text/javascript", include_bytes!("../web/send.js")),
    ("inbox.js", "text/javascript", include_bytes!("../web/inbox.js")),
    ("details.js", "text/javascript", include_bytes!("../web/details.js")),
    ("drafts.js", "text/javascript", include_bytes!("../web/drafts.js")),
    ("versions.js", "text/javascript", include_bytes!("../web/versions.js")),
    ("pc.js", "text/javascript", include_bytes!("../web/pc.js")),
    ("table.js", "text/javascript", include_bytes!("../web/table.js")),
    ("disk.svg", "image/svg+xml", include_bytes!("../web/disk.svg")),
    ("viewer.js", "text/javascript", include_bytes!("../web/viewer.js")),
    ("git.js", "text/javascript", include_bytes!("../web/git.js")),
    ("account.js", "text/javascript", include_bytes!("../web/account.js")),
    ("keys.js", "text/javascript", include_bytes!("../web/keys.js")),
    ("qr.js", "text/javascript", include_bytes!("../web/qr.js")),
    ("activity.js", "text/javascript", include_bytes!("../web/activity.js")),
    ("server.js", "text/javascript", include_bytes!("../web/server.js")),
    ("ui.js", "text/javascript", include_bytes!("../web/ui.js")),
    ("dom.js", "text/javascript", include_bytes!("../web/dom.js")),
    ("settings.js", "text/javascript", include_bytes!("../web/settings.js")),
    ("theme.js", "text/javascript", include_bytes!("../web/theme.js")),
    ("tube.js", "text/javascript", include_bytes!("../web/tube.js")),
    ("programs.js", "text/javascript", include_bytes!("../web/programs.js")),
    ("archivo-black.woff2", "font/woff2", include_bytes!("../web/fonts/archivo-black.woff2")),
    ("barlow-condensed.woff2", "font/woff2", include_bytes!("../web/fonts/barlow-condensed.woff2")),
    ("ibm-plex-mono.woff2", "font/woff2", include_bytes!("../web/fonts/ibm-plex-mono.woff2")),
    ("space-grotesk.woff2", "font/woff2", include_bytes!("../web/fonts/space-grotesk.woff2")),
];

/// Asset addresses carry a hash of all assets, so browsers can keep them forever and still get every update.
static PAGE: LazyLock<String> = LazyLock::new(|| {
    let mut hasher = DefaultHasher::new();
    ASSETS.hash(&mut hasher);
    include_str!("../web/index.html")
        .replace("{version}", &format!("{:x}", hasher.finish()))
        .replace("{release}", env!("CARGO_PKG_VERSION"))
});

/// The page for people with a share link. It loads its own small script and nothing of the file manager, and it can't be
/// installed: the program would open the sign-in of somebody else.
static SHARE_PAGE: LazyLock<String> = LazyLock::new(|| {
    let page = PAGE.replace("/app.js\"", "/share.js\"");
    page.lines().filter(|line| !line.contains("rel=\"manifest\"")).map(|line| format!("{line}\n")).collect()
});

/// Every script that `app.js` needs at the start, itself first. Named in the page, they all arrive together instead of one
/// after the other.
fn modules() -> Vec<&'static str> {
    let mut found = vec!["app.js"];
    let mut at = 0;
    while let Some(name) = found.get(at) {
        let source = ASSETS
            .iter()
            .find(|(asset, ..)| asset == name)
            .map_or("", |(.., bytes)| str::from_utf8(bytes).unwrap_or(""));
        for part in source.split("from \"./").skip(1) {
            if let Some((next, _)) = part.split_once('"')
                && !found.contains(&next)
            {
                found.push(next);
            }
        }
        at += 1;
    }
    found
}

/// The file manager, for somebody who is signed in and for somebody who is not. The second one asks for no files.
static MANAGER: LazyLock<[String; 2]> = LazyLock::new(|| {
    let script = "<script type=\"module\"";
    let base = PAGE.split_once("/app.js\"").and_then(|(head, _)| head.rsplit_once('"')).map_or("", |(_, base)| base);
    let links: String =
        modules().iter().map(|name| format!("<link rel=\"modulepreload\" href=\"{base}/{name}\">\n")).collect();
    let page = PAGE.replacen(script, &format!("{links}{script}"), 1);
    let signed_out = page.replacen("<div id=\"app\"", "<div id=\"app\" data-signed-out", 1);
    [page, signed_out]
});

async fn page(State(app): State<App>, headers: HeaderMap) -> Html<&'static str> {
    let [signed_in, signed_out] = &*MANAGER;
    Html(if app.auth.is_signed_in(account::session(&headers)) { signed_in } else { signed_out })
}

/// An address that does not exist. Somebody who typed it gets the file manager, which says so; a program gets nothing.
async fn elsewhere(app: State<App>, uri: axum::http::Uri, headers: HeaderMap) -> Response {
    let person = headers
        .get(header::ACCEPT)
        .and_then(|kinds| kinds.to_str().ok())
        .is_some_and(|kinds| kinds.contains("text/html"));
    if !person || uri.path().starts_with("/api/") {
        return StatusCode::NOT_FOUND.into_response();
    }
    (StatusCode::NOT_FOUND, page(app, headers).await).into_response()
}

async fn apple_touch_icon() -> Response {
    let headers = [(header::CONTENT_TYPE, "image/png"), (header::CACHE_CONTROL, "public, max-age=3600")];
    (headers, APPLE_TOUCH_ICON).into_response()
}

async fn asset(axum::extract::Path((_, name)): axum::extract::Path<(String, String)>) -> Response {
    let Some((_, kind, bytes)) = ASSETS.iter().find(|(asset, ..)| *asset == name) else {
        return pdf_part(&name).unwrap_or_else(|| StatusCode::NOT_FOUND.into_response());
    };
    let headers = [(header::CONTENT_TYPE, *kind), (header::CACHE_CONTROL, "public, max-age=31536000, immutable")];
    (headers, *bytes).into_response()
}

fn pdf_part(name: &str) -> Option<Response> {
    let mut engine = tar::Archive::new(io::Cursor::new(PDF_ENGINE));
    let part = engine.entries().ok()?.flatten().find(|part| part.path().is_ok_and(|path| path.as_os_str() == name))?;
    let start = usize::try_from(part.raw_file_position()).ok()?;
    let bytes = PDF_ENGINE.get(start..start + usize::try_from(part.size()).ok()?)?;
    let kind = match name.rsplit_once('.') {
        Some((_, "js")) => "text/javascript",
        Some((_, "wasm")) => "application/wasm",
        _ => "application/octet-stream",
    };
    let headers = [
        (header::CONTENT_TYPE, kind),
        (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
        (header::CONTENT_SECURITY_POLICY, WORKER_POLICY),
    ];
    Some((headers, bytes).into_response())
}

// Shared

/// Disk calls block, so they run off the async threads.
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> io::Result<T> + Send + 'static) -> io::Result<T> {
    tokio::task::spawn_blocking(work).await.map_err(io::Error::other)?
}

struct Error(io::Error);

impl From<io::Error> for Error {
    fn from(e: io::Error) -> Self {
        Self(e)
    }
}

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let status = match self.0.kind() {
            // cap-std reports a path that leaves the root as PermissionDenied.
            ErrorKind::NotFound | ErrorKind::NotADirectory => StatusCode::NOT_FOUND,
            ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => StatusCode::FORBIDDEN,
            // Another server, and not this one, is the problem.
            ErrorKind::NotConnected => StatusCode::BAD_GATEWAY,
            ErrorKind::TimedOut => StatusCode::GATEWAY_TIMEOUT,
            ErrorKind::InvalidInput | ErrorKind::InvalidFilename => StatusCode::BAD_REQUEST,
            ErrorKind::AlreadyExists => StatusCode::CONFLICT,
            ErrorKind::StorageFull | ErrorKind::QuotaExceeded => StatusCode::INSUFFICIENT_STORAGE,
            _ => {
                tracing::error!("{}", self.0);
                StatusCode::INTERNAL_SERVER_ERROR
            }
        };
        (status, explain(&self.0)).into_response()
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use serde_json::{Value, json};
    use tower::ServiceExt;

    use super::*;
    use crate::{remote::Servers, storage::Storage};

    const PASSWORD: &str = "correct horse";

    /// A signed-in browser, looking at a folder with a secret next to it that must stay out of reach.
    struct Browser {
        tmp: tempfile::TempDir,
        router: Router,
        cookie: String,
    }

    struct Answer {
        status: u16,
        headers: HeaderMap,
        body: String,
    }

    impl Answer {
        fn json(&self) -> Value {
            serde_json::from_str(&self.body).unwrap()
        }
    }

    impl Browser {
        async fn new() -> Self {
            let mut browser = Self::at(|data| Auth::open(data, Some(PASSWORD)).unwrap().0);
            let answer = browser.send("POST", "/api/login", &[], json!({ "password": PASSWORD }).to_string()).await;
            assert_eq!(answer.status, 204);
            let cookie = answer.headers[header::SET_COOKIE].to_str().unwrap();
            assert!(cookie.contains("HttpOnly; SameSite=Strict"));
            browser.cookie = cookie.split(';').next().unwrap().into();
            browser
        }

        fn at(auth: impl Fn(&Path) -> Auth) -> Self {
            let tmp = tempfile::tempdir().unwrap();
            let root = tmp.path().join("root");
            fs::create_dir_all(root.join("docs/deep")).unwrap();
            fs::write(root.join("docs/50% off & more.txt"), "hello").unwrap();
            fs::write(tmp.path().join("secret.txt"), "secret").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::symlink;
                symlink(tmp.path().join("secret.txt"), root.join("leak.txt")).unwrap();
                symlink(tmp.path(), root.join("up")).unwrap();
            }
            let data = tmp.path().join("data");
            fs::create_dir(&data).unwrap();
            let activity = Activity::open(&data).unwrap();
            let auth = auth(&data);
            let servers = Servers::open(&data, tokio::runtime::Handle::current()).unwrap();
            let disk = Disk::new(Storage::open(&root).unwrap(), servers, &data).unwrap();
            let router = router(
                disk,
                Git::new(&root, &data).unwrap(),
                auth,
                Setup::new(&data, &root, None),
                activity,
                &data,
                Proxy::Any,
            )
            .unwrap();
            let router =
                router.layer(axum::extract::connect_info::MockConnectInfo(SocketAddr::from(([127, 0, 0, 1], 9))));
            Self { tmp, router, cookie: String::new() }
        }

        fn path(&self, path: &str) -> std::path::PathBuf {
            self.tmp.path().join("root").join(path)
        }

        async fn send(&self, method: &str, uri: &str, headers: &[(&str, &str)], body: impl Into<Body>) -> Answer {
            let mut request = Request::builder().method(method).uri(uri);
            if !headers.iter().any(|(name, _)| *name == "cookie") {
                request = request.header("cookie", &self.cookie);
            }
            request = request.header("x-silentfiles", "1").header("content-type", "application/json");
            for (name, value) in headers {
                request = request.header(*name, *value);
            }
            let response = self.router.clone().oneshot(request.body(body.into()).unwrap()).await.unwrap();
            let (status, headers) = (response.status().as_u16(), response.headers().clone());
            let body = response.into_body().collect().await.unwrap().to_bytes();
            Answer { status, headers, body: String::from_utf8_lossy(&body).into() }
        }

        async fn get(&self, uri: &str) -> Answer {
            self.send("GET", uri, &[], "").await
        }
    }

    #[tokio::test]
    async fn the_first_start_makes_one_owner_from_this_computer_only() {
        let mut browser = Browser::at(Auth::waiting);
        let code = crate::setup::issue(&browser.tmp.path().join("data")).unwrap();
        let (host, origin) = (("host", "127.0.0.1:18097"), ("origin", "http://127.0.0.1:18097"));
        let state = async |browser: &Browser| browser.send("GET", "/api/setup", &[host], "").await.json();
        assert_eq!(browser.get("/api/login").await.json()["setup"], true);
        assert_eq!(state(&browser).await, json!({ "step": "code", "here": true }));
        for closed in ["/api/list?path=", "/api/account", "/api/setup/storage"] {
            assert!([401, 403].contains(&browser.send("GET", closed, &[host], "").await.status), "{closed}");
        }

        // Neither another name nor another page may use the code, even a right one.
        let right = json!({ "code": code }).to_string();
        let elsewhere = [("host", "files.example.com"), ("origin", "http://files.example.com")];
        for from in [&elsewhere[..], &[host, ("origin", "http://evil.example")], &[host]] {
            assert_eq!(browser.send("POST", "/api/setup/code", from, right.clone()).await.status, 403);
        }
        let wrong = json!({ "code": "nope" }).to_string();
        let answer = browser.send("POST", "/api/setup/code", &[host, origin], wrong).await;
        assert_eq!(answer.status, 400);
        assert!(!answer.body.contains("root"));

        let answer = browser.send("POST", "/api/setup/code", &[host, origin], right).await;
        assert_eq!(answer.status, 200);
        let cookie = answer.headers[header::SET_COOKIE].to_str().unwrap();
        assert!(cookie.contains("Path=/api/setup; Max-Age=900; HttpOnly; SameSite=Strict"));
        browser.cookie = cookie.split(';').next().unwrap().into();
        assert_eq!(state(&browser).await["step"], "owner");
        let owner = |password: &str| json!({ "name": "Sans", "password": password }).to_string();
        assert_eq!(browser.send("POST", "/api/setup/owner", &[host, origin], owner("short")).await.status, 400);
        assert_eq!(browser.send("POST", "/api/setup/owner", &[host, origin], owner(PASSWORD)).await.status, 204);
        assert_eq!(state(&browser).await["owner"], "Sans");
        let place = browser.send("GET", "/api/setup/storage", &[host], "").await.json();
        assert!(place["writable"] == true && place["folder"].as_str().unwrap().ends_with("root"));

        let finish =
            async || browser.send("POST", "/api/setup/finish", &[host, origin], r#"{"instance":"Home"}"#).await;
        let answer = finish().await;
        assert_eq!(answer.status, 204);
        let cookies: Vec<_> =
            answer.headers.get_all(header::SET_COOKIE).iter().map(|it| it.to_str().unwrap()).collect();
        assert!(cookies.len() == 2 && cookies[1].starts_with("silentfiles-setup=; "));
        assert_eq!(finish().await.status, 409);
        browser.cookie = cookies[0].split(';').next().unwrap().into();
        let account = browser.get("/api/account").await.json();
        assert_eq!((&account["owner"], &account["instance"]), (&json!("Sans"), &json!("Home")));
        assert_eq!(state(&browser).await, json!({ "step": "done" }));
        assert_eq!(browser.get("/api/login").await.json()["setup"], false);
        let names = json!({ "owner": "Me", "instance": "" }).to_string();
        assert_eq!(browser.send("POST", "/api/account/names", &[], names).await.status, 204);
        assert_eq!(browser.get("/api/account").await.json()["owner"], "Me");
    }

    #[tokio::test]
    async fn an_upload_goes_on_after_a_break() {
        let browser = Browser::new().await;
        let wanted = json!({ "path": "docs/film.bin", "size": 10, "modified": 5 }).to_string();
        let start = browser.send("POST", "/api/upload", &[], wanted.clone()).await.json();
        assert_eq!(start["at"], 0);
        let id = start["id"].as_str().unwrap();
        let piece = |at: u64| format!("/api/upload?id={id}&at={at}");
        assert_eq!(browser.send("PATCH", &piece(0), &[], "0123").await.json(), json!({ "at": 4, "done": false }));

        // The connection breaks in the middle of the next piece.
        let broken = broken_body(&["45", "break"]);
        browser.send("PATCH", &piece(4), &[], broken).await;
        assert!(!browser.path("docs/film.bin").exists());
        let again = browser.send("POST", "/api/upload", &[], wanted.clone()).await.json();
        assert_eq!((&again["id"], &again["at"]), (&start["id"], &json!(6)));

        // A piece for the wrong place changes nothing and says where to go on.
        let wrong = browser.send("PATCH", &piece(4), &[], "xx").await;
        assert_eq!((wrong.status, wrong.json()["at"].as_u64()), (409, Some(6)));
        assert_eq!(browser.send("PATCH", &piece(6), &[], "6789").await.json(), json!({ "at": 10, "done": true }));
        assert_eq!(fs::read_to_string(browser.path("docs/film.bin")).unwrap(), "0123456789");
        assert_eq!(browser.send("PATCH", &piece(6), &[], "6789").await.json(), json!({ "at": 10, "done": true }));
        assert_eq!(browser.send("POST", "/api/upload", &[], wanted).await.status, 409);

        // Stopping removes what arrived, and a file that grew is refused.
        for (name, end) in [("stopped", "DELETE"), ("grown", "PATCH")] {
            let wanted = json!({ "path": name, "size": 2, "modified": 5 }).to_string();
            let id = browser.send("POST", "/api/upload", &[], wanted).await.json()["id"].as_str().unwrap().to_owned();
            browser.send(end, &format!("/api/upload?id={id}&at=0"), &[], "too long").await;
            assert!(!browser.path(name).exists());
        }
        let left = fs::read_dir(browser.path("")).unwrap().flatten();
        assert!(!left.into_iter().any(|e| e.file_name().to_string_lossy().ends_with(".part")));
        let activity = browser.get("/api/activity").await.json();
        assert_eq!(activity.as_array().unwrap().iter().filter(|record| record["state"] == "running").count(), 0);
    }

    #[tokio::test]
    async fn saving_keeps_what_the_file_was() {
        let browser = Browser::new().await;
        let version = |answer: &Answer| answer.headers[header::ETAG].to_str().unwrap().to_owned();
        let first = version(&browser.send("PUT", "/api/file?path=docs/a.txt", &[], "one").await);
        let list = "/api/versions?path=docs/a.txt";
        assert_eq!(browser.get(list).await.json(), json!([]));
        let second = browser.send("PUT", "/api/file?path=docs/a.txt", &[("if-match", &first)], "second").await;
        assert_eq!(second.status, 201);
        // A save that is refused keeps nothing.
        let late = browser.send("PUT", "/api/file?path=docs/a.txt", &[("if-match", &first)], "late").await;
        assert_eq!(late.status, 409);
        let kept = browser.get(list).await.json();
        assert_eq!((kept.as_array().unwrap().len(), &kept[0]["size"]), (1, &json!(3)));
        let text = format!("/api/versions/text?path=docs/a.txt&id={}", kept[0]["id"].as_str().unwrap());
        assert_eq!(browser.get(&text).await.body, "one");
        assert_eq!(browser.get(&text.replace("a.txt", "b.txt")).await.status, 404);

        // They go to the trash and come back with their file, and end with it.
        browser.send("POST", "/api/trash?path=docs/a.txt", &[], "").await;
        assert_eq!(browser.get(list).await.json(), json!([]));
        let back = json!({ "from": ".trash/a.txt", "to": "docs/a.txt" }).to_string();
        assert_eq!(browser.send("POST", "/api/move", &[], back).await.status, 204);
        assert_eq!(browser.get(list).await.json(), kept);
        browser.send("DELETE", "/api/item?path=docs/a.txt", &[], "").await;
        assert_eq!(browser.get(list).await.json(), json!([]));
    }

    #[tokio::test]
    async fn the_trash_empties_itself_only_when_it_is_told_to() {
        let browser = Browser::new().await;
        browser.send("PUT", "/api/file?path=docs/a.txt", &[], "one").await;
        browser.send("POST", "/api/trash?path=docs/a.txt", &[], "").await;
        let keep = |days: u64| json!({ "days": days }).to_string();
        assert_eq!(browser.get("/api/trash/keeping").await.json(), json!({ "days": 0 }));
        assert_eq!(browser.send("PUT", "/api/trash/keeping", &[], keep(1)).await.status, 204);
        assert!(browser.path(".trash/a.txt").exists(), "its day is not over");
        assert_eq!(browser.send("PUT", "/api/trash/keeping", &[], keep(999)).await.status, 400);
        assert_eq!(browser.get("/api/trash/keeping").await.json(), json!({ "days": 1 }));
    }

    #[tokio::test]
    async fn a_link_with_a_password_shows_nothing_without_it() {
        let browser = Browser::new().await;
        let link = |password: &str| json!({ "path": "docs", "hours": 1, "password": password }).to_string();
        assert_eq!(browser.send("POST", "/api/shares", &[], link("short")).await.status, 400);
        let made = browser.send("POST", "/api/shares", &[], link("open sesame")).await;
        assert!(!made.body.contains("argon2") && made.json()["locked"] == true);
        assert!(!browser.get("/api/shares").await.body.contains("argon2"));
        let place = format!("/api/shared/{}", made.json()["id"].as_str().unwrap());
        for part in ["", "/file?path=50%25%20off%20%26%20more.txt", "/zip"] {
            assert_eq!(browser.get(&format!("{place}{part}")).await.status, 401, "{part}");
        }
        let knock = |password: &str| json!({ "password": password }).to_string();
        assert_eq!(browser.send("POST", &place, &[], knock("wrong")).await.status, 403);
        let open = browser.send("POST", &place, &[], knock("open sesame")).await;
        let cookie = open.headers[header::SET_COOKIE].to_str().unwrap();
        assert!(cookie.contains("HttpOnly; SameSite=Strict") && cookie.contains(&format!("Path={place};")));
        let pass = cookie.split(';').next().unwrap();
        let shown = browser.send("GET", &place, &[("cookie", pass)], "").await;
        assert_eq!((shown.status, shown.json()["top"].as_str()), (200, Some("docs")));

        // It opens no other link, and guessing is slowed down.
        let other = browser.send("POST", "/api/shares", &[], link("open sesame")).await.json();
        let other = format!("/api/shared/{}", other["id"].as_str().unwrap());
        assert_eq!(browser.send("GET", &other, &[("cookie", pass)], "").await.status, 401);
        for _ in 0..10 {
            browser.send("POST", &other, &[], knock("wrong")).await;
        }
        assert_eq!(browser.send("POST", &other, &[], knock("open sesame")).await.status, 429);
    }

    #[tokio::test]
    async fn a_link_that_takes_files_shows_nothing_and_has_limits() {
        let browser = Browser::new().await;
        fs::write(browser.path("docs/bill.txt"), "mine").unwrap();
        let link = |path: &str| json!({ "path": path, "hours": 1, "inbox": [3, 20] }).to_string();
        assert_eq!(browser.send("POST", "/api/shares", &[], link("docs/bill.txt")).await.status, 400);
        let made = browser.send("POST", "/api/shares", &[], link("docs")).await.json();
        let place = format!("/api/shared/{}", made["id"].as_str().unwrap());
        let shown = browser.get(&place).await;
        assert!(!shown.body.contains("a.txt") && !shown.body.contains("entries"), "{}", shown.body);
        for part in ["/file?path=bill.txt", "/zip"] {
            assert_eq!(browser.get(&format!("{place}{part}")).await.status, 404, "{part}");
        }
        let send = format!("{place}/send");
        let offer = |name: &str, size: u64| json!({ "name": name, "size": size, "modified": 7 }).to_string();
        for name in ["../out.txt", "deep/in.txt", ".bashrc", "", "a\\b", "line\nbreak"] {
            assert_eq!(browser.send("POST", &send, &[], offer(name, 1)).await.status, 400, "{name}");
        }
        // A taken name gets a number, and the owner's file stays.
        let started = browser.send("POST", &send, &[], offer("bill.txt", 6)).await.json();
        let at = |at: u64| format!("{send}?id={}&at={at}", started["id"].as_str().unwrap());
        assert_eq!(browser.send("PATCH", &at(0), &[], "yo").await.json()["at"], 2);
        assert_eq!(browser.send("POST", &send, &[], offer("bill.txt", 6)).await.json()["at"], 2, "it goes on");
        let own = format!("/api/upload?id={}&at=2", started["id"].as_str().unwrap());
        assert_eq!(browser.send("PATCH", &own, &[], "urs!").await.status, 404, "each way in has its own uploads");
        // What is on its way counts as well.
        assert_eq!(browser.send("POST", &send, &[], offer("large", 15)).await.status, 400);
        assert_eq!(browser.send("PATCH", &at(2), &[], "urs!").await.json()["done"], true);
        assert_eq!(fs::read_to_string(browser.path("docs/bill.txt")).unwrap(), "mine");
        assert_eq!(fs::read_to_string(browser.path("docs/bill (2).txt")).unwrap(), "yours!");
        for name in ["one", "two"] {
            assert_eq!(browser.send("POST", &send, &[], offer(name, 1)).await.status, 200);
        }
        assert_eq!(browser.send("POST", &send, &[], offer("three", 1)).await.status, 400);
        let listed = &browser.get("/api/shares").await.json()[0]["inbox"];
        assert_eq!((&listed["files"], &listed["bytes"]), (&json!(1), &json!(6)));
        // An ended link takes nothing more, also not the rest of a file.
        browser.send("DELETE", &format!("/api/shares?id={}", made["id"].as_str().unwrap()), &[], "").await;
        assert_eq!(browser.send("PATCH", &at(6), &[], "x").await.status, 404);
        // A link to look at takes nothing.
        let wanted = json!({ "path": "docs", "hours": 1 }).to_string();
        let look = browser.send("POST", "/api/shares", &[], wanted).await.json();
        let send = format!("/api/shared/{}/send", look["id"].as_str().unwrap());
        assert_eq!(browser.send("POST", &send, &[], offer("x", 1)).await.status, 404);
    }

    /// A body that ends with an error at "break".
    fn broken_body(parts: &'static [&'static str]) -> Body {
        let parts = parts.iter().map(|part| if *part == "break" { Err(io::Error::other("gone")) } else { Ok(*part) });
        Body::from_stream(futures_util::stream::iter(parts))
    }

    #[tokio::test]
    async fn a_share_link_opens_one_folder_and_nothing_else() {
        let mut browser = Browser::new().await;
        fs::write(browser.path("docs/.env"), "secret").unwrap();
        fs::write(browser.path("docs/deep/inner.txt"), "inner").unwrap();
        fs::write(browser.path("beside.txt"), "beside").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink("../beside.txt", browser.path("docs/out.txt")).unwrap();
        for path in ["", ".trash", "nothing", ".servers/nas", "../secret.txt", "leak.txt"] {
            let wanted = json!({ "path": path, "hours": 1 }).to_string();
            assert_ne!(browser.send("POST", "/api/shares", &[], wanted).await.status, 200, "{path}");
        }
        let wanted = json!({ "path": "docs", "hours": 24 }).to_string();
        let share = browser.send("POST", "/api/shares", &[], wanted).await.json();
        let id = share["id"].as_str().unwrap().to_owned();
        let owner = std::mem::take(&mut browser.cookie);

        let shown = browser.get(&format!("/api/shared/{id}")).await;
        assert_eq!(shown.json()["top"], "docs");
        let names: Vec<String> =
            shown.json()["entries"].as_array().unwrap().iter().map(|e| e["name"].as_str().unwrap().into()).collect();
        assert!(
            names.contains(&"deep".into()) && !names.contains(&".env".into()) && !names.contains(&"out.txt".into())
        );
        assert!(!shown.body.contains("secret"));
        let file = |path: &str| format!("/api/shared/{id}/file?path={path}");
        assert_eq!(browser.get(&file("deep/inner.txt")).await.body, "inner");
        for path in [".env", "out.txt", "../beside.txt", "..%2Fbeside.txt", "/../beside.txt", "deep/../../beside.txt"] {
            let answer = browser.get(&file(path)).await;
            assert!(answer.status == 404 || answer.status == 400, "{path}: {}", answer.status);
        }
        let zip = browser.get(&format!("/api/shared/{id}/zip")).await;
        assert_eq!(zip.status, 200);
        assert!(zip.body.contains("docs/deep/inner.txt"));
        assert!(!zip.body.contains(".env") && !zip.body.contains("out.txt"));
        // A link is not a session.
        for uri in ["/api/shares", "/api/list", "/api/file?path=docs/deep/inner.txt"] {
            assert_eq!(browser.get(uri).await.status, 401);
        }
        assert_eq!(browser.send("DELETE", &format!("/api/shares?id={id}"), &[], "").await.status, 401);

        // It follows a new name, and ends with the owner, or when the item goes to the trash.
        browser.cookie = owner;
        let to = json!({ "from": "docs", "to": "papers" }).to_string();
        assert_eq!(browser.send("POST", "/api/move", &[], to).await.status, 204);
        assert_eq!(browser.get(&file("deep/inner.txt")).await.body, "inner");
        assert_eq!(browser.get("/api/shares").await.json()[0]["opened"], 1);
        assert_eq!(browser.send("DELETE", &format!("/api/shares?id={id}"), &[], "").await.status, 204);
        assert_eq!(browser.get(&file("deep/inner.txt")).await.status, 404);
        let wanted = json!({ "path": "beside.txt", "hours": 1 }).to_string();
        let id = browser.send("POST", "/api/shares", &[], wanted).await.json()["id"].as_str().unwrap().to_owned();
        assert_eq!(browser.get(&format!("/api/shared/{id}/file")).await.body, "beside");
        assert_eq!(browser.send("POST", "/api/trash?path=beside.txt", &[], "").await.status, 200);
        assert_eq!(browser.get(&format!("/api/shared/{id}")).await.status, 404);
    }

    #[tokio::test]
    async fn search_finds_text_inside_files() {
        let browser = Browser::new().await;
        fs::write(browser.path("docs/deep/list.txt"), "milk\nTwo Lemons\nlemons again").unwrap();
        fs::write(browser.path("docs/deep/photo.bin"), b"lemons\0\xff").unwrap();
        fs::create_dir(browser.path("docs/.git")).unwrap();
        fs::write(browser.path("docs/.git/log"), "lemons").unwrap();
        let answer = browser.get("/api/search/inside?path=docs&q=lemons").await.json();
        assert_eq!(answer["all"], true);
        assert_eq!(answer["found"].as_array().unwrap().len(), 1, "{answer}");
        let hit = &answer["found"][0];
        assert_eq!((&hit["name"], &hit["line"]), (&json!("docs/deep/list.txt"), &json!(2)));
        assert_eq!(hit["text"], "Two Lemons");
        assert_eq!(browser.get("/api/search/inside?path=docs&q=secret").await.json()["found"], json!([]));
    }

    #[tokio::test]
    async fn folders_are_counted_and_pictures_have_small_copies() {
        let browser = Browser::new().await;
        fs::create_dir_all(browser.path("heavy/deep")).unwrap();
        fs::write(browser.path("heavy/one"), "12345").unwrap();
        fs::write(browser.path("heavy/deep/two"), "123").unwrap();
        let weights = browser.get("/api/weights").await.json();
        assert_eq!((&weights["folders"]["heavy"], &weights["next"]), (&json!([8, true]), &json!(null)));
        assert!(browser.get("/api/weights?q=heavy").await.json()["folders"].get("heavy").is_none());

        image::RgbImage::new(800, 400).save(browser.path("photo.png")).unwrap();
        let still = browser.get("/api/still?path=photo.png&side=240").await;
        assert_eq!(
            (still.status, &still.headers[header::CONTENT_TYPE]),
            (200, &HeaderValue::from_static("image/jpeg"))
        );
        let version = still.headers[header::ETAG].to_str().unwrap().to_owned();
        let again = browser.send("GET", "/api/still?path=photo.png&side=240", &[("if-none-match", &version)], "").await;
        assert_eq!(again.status, 304);
        assert_eq!(browser.get("/api/still?path=heavy/one&side=240").await.status, 415);
        assert_eq!(browser.get("/api/still?path=../photo.png&side=240").await.status, 400);
    }

    #[tokio::test]
    async fn search_can_ask_for_a_kind_a_size_and_a_time() {
        let browser = Browser::new().await;
        fs::create_dir(browser.path("trip.mp4")).unwrap();
        for (name, size) in [("trip.mp4/a.MP4", 10), ("b.mp4", 3000), ("Dockerfile", 10), ("odd.xyz", 10)] {
            fs::write(browser.path(name), vec![b'x'; size]).unwrap();
        }
        let names = async |query: &str| {
            let found = browser.get(&format!("/api/search?{query}")).await.json();
            let mut names: Vec<_> =
                found.as_array().unwrap().iter().map(|one| one["name"].as_str().unwrap().to_owned()).collect();
            names.sort();
            names
        };
        assert_eq!(names("types=mp4,webm").await, ["b.mp4", "trip.mp4/a.MP4"]);
        assert_eq!(names("types=mp4&above=1000").await, ["b.mp4"]);
        assert_eq!(names("types=mp4&below=1000").await, ["trip.mp4/a.MP4"]);
        assert_eq!(names("types=mp4&until=1000").await, [""; 0]);
        assert_eq!(names("q=trip&types=/").await, ["trip.mp4"]);
        assert_eq!(names("types=dockerfile").await, ["Dockerfile"]);
        let others = names("types=!mp4,dockerfile").await;
        assert!(others.contains(&"odd.xyz".into()) && !others.contains(&"b.mp4".into()), "{others:?}");
        let inside = browser.get("/api/search/inside?q=xxx&types=mp4&below=1000").await.json();
        assert_eq!(inside["found"].as_array().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn everything_needs_a_session_and_the_own_page() {
        let mut browser = Browser::new().await;
        let calls = [
            ("GET", "/api/list"),
            ("GET", "/api/search?q=a"),
            ("GET", "/api/weights"),
            ("GET", "/api/still?path=a.png&side=240"),
            ("GET", "/api/file?path=docs"),
            ("PUT", "/api/file?path=new"),
            ("PUT", "/api/folder?path=new"),
            ("POST", "/api/move"),
            ("POST", "/api/trash?path=docs"),
            ("DELETE", "/api/item?path=.trash/docs"),
            ("POST", "/api/copy"),
            ("POST", "/api/extract"),
            ("POST", "/api/compress"),
            ("POST", "/api/download"),
            ("GET", "/api/download?id=1"),
            ("GET", "/api/activity"),
            ("GET", "/api/account"),
            ("POST", "/api/account/email"),
            ("POST", "/api/account/password"),
            ("POST", "/api/account/two-step"),
            ("POST", "/api/account/two-step/confirm"),
            ("POST", "/api/account/two-step/off"),
            ("POST", "/api/account/passkey"),
            ("DELETE", "/api/account/passkey?id=1"),
            ("POST", "/api/account/passkey/confirm"),
            ("DELETE", "/api/account/device"),
            ("GET", "/api/access"),
            ("GET", "/api/git?path="),
            ("POST", "/api/git"),
            ("GET", "/api/git/diff?path="),
            ("POST", "/api/git/create"),
            ("POST", "/api/git/clone"),
            ("GET", "/api/github"),
            ("POST", "/api/github"),
            ("DELETE", "/api/github"),
            ("GET", "/api/github/projects"),
            ("POST", "/api/places"),
            ("POST", "/api/logout"),
        ];
        let forged = Request::put("/api/folder?path=new").header("cookie", &browser.cookie).body(Body::empty());
        assert_eq!(browser.router.clone().oneshot(forged.unwrap()).await.unwrap().status(), 403);
        assert_eq!(browser.send("POST", "/api/logout", &[], "").await.status, 204);
        for signed_out in [browser.cookie.clone(), "silentfiles=".into(), String::new()] {
            browser.cookie = signed_out;
            for (method, uri) in calls {
                assert_eq!(browser.send(method, uri, &[], "").await.status, 401, "{method} {uri}");
            }
        }
        assert!(!browser.path("new").exists());
        assert_eq!(browser.get("/browse/docs").await.status, 200);
    }

    #[tokio::test]
    async fn nothing_outside_the_root_is_reachable() {
        let browser = Browser::new().await;
        for path in ["../secret.txt", "docs/../../secret.txt", "/etc/passwd", "leak.txt", "up/secret.txt", "up", ".."] {
            for uri in [format!("/api/file?path={path}"), format!("/api/list?path={path}")] {
                let answer = browser.get(&uri).await;
                assert!((400..500).contains(&answer.status), "{uri}: {} {}", answer.status, answer.body);
            }
            let to = json!({ "from": "docs", "to": format!("{path}/x") }).to_string();
            assert!(browser.send("POST", "/api/move", &[], to).await.status >= 400, "{path}");
            assert!(browser.send("PUT", &format!("/api/file?path={path}/x"), &[], "x").await.status >= 400, "{path}");
        }
        assert!(!browser.get("/api/list").await.body.contains("leak.txt"));
        assert_eq!(browser.get("/api/search?q=secret").await.json(), json!([]));
        assert_eq!(fs::read_dir(browser.tmp.path()).unwrap().count(), 3, "only root, data and the secret");
    }

    #[tokio::test]
    async fn saving_never_overwrites_someone_elses_change() {
        let browser = Browser::new().await;
        let uri = "/api/file?path=docs/50%25%20off%20%26%20more.txt";
        let opened = browser.get(uri).await;
        assert_eq!(opened.body, "hello");
        let version = opened.headers[header::ETAG].to_str().unwrap().to_owned();

        assert_eq!(browser.send("PUT", uri, &[], "upload").await.status, 409);
        let saved = browser.send("PUT", uri, &[("if-match", &version)], "hello there").await;
        assert_eq!(saved.status, 201);
        assert_eq!(browser.send("PUT", uri, &[("if-match", &version)], "stale").await.status, 409);
        let version = saved.headers[header::ETAG].to_str().unwrap();
        assert_eq!(browser.send("PUT", uri, &[("if-match", version)], "again").await.status, 201);
        assert_eq!(browser.get(uri).await.body, "again");
        assert_eq!(fs::read_dir(browser.path("docs")).unwrap().count(), 2, "a temporary file was left behind");
    }

    #[tokio::test]
    async fn things_go_back_from_the_trash_to_where_they_were() {
        let browser = Browser::new().await;
        fs::write(browser.path("docs/a.txt"), "a").unwrap();
        assert_eq!(browser.send("POST", "/api/trash?path=docs/a.txt", &[], "").await.status, 200);
        assert_eq!(browser.get("/api/trash").await.json(), json!({ "a.txt": "docs/a.txt" }));
        assert_eq!(browser.send("POST", "/api/trash?path=docs", &[], "").await.status, 200);
        // Its folder is in the trash too, so it is made again.
        let back = browser.send("POST", "/api/trash/restore?path=.trash/a.txt", &[], "").await;
        assert_eq!(back.json()["path"], "docs/a.txt");
        assert!(browser.path("docs/a.txt").exists());
        // The name of the folder is taken now, and nothing is mixed or overwritten.
        let back = browser.send("POST", "/api/trash/restore?path=.trash/docs", &[], "").await;
        assert_eq!(back.json()["path"], "docs (2)");
        for path in ["", ".trash", ".trash/", "docs", ".trash/../docs", ".trash/nothing"] {
            let answer = browser.send("POST", &format!("/api/trash/restore?path={path}"), &[], "").await;
            assert!((400..500).contains(&answer.status), "{path}: {}", answer.status);
        }
        assert!(browser.path("docs/a.txt").exists() && browser.path("docs (2)").exists());
    }

    #[tokio::test]
    async fn an_unknown_address_shows_the_page_to_people_only() {
        let browser = Browser::new().await;
        let person = browser.send("GET", "/nothing-here", &[("accept", "text/html")], "").await;
        assert_eq!(person.status, 404);
        assert!(person.body.contains("id=\"app\""));
        for (address, kind) in [("/nothing-here", "*/*"), ("/api/nothing", "text/html")] {
            let answer = browser.send("GET", address, &[("accept", kind)], "").await;
            assert_eq!((answer.status, answer.body.len()), (404, 0), "{address}");
        }
    }

    #[tokio::test]
    async fn trash_can_be_undone_and_emptied() {
        let browser = Browser::new().await;
        for expected in [".trash/a.txt", ".trash/2 a.txt"] {
            assert_eq!(browser.send("PUT", "/api/file?path=a.txt", &[], "a").await.status, 201);
            let trashed = browser.send("POST", "/api/trash?path=a.txt", &[], "").await;
            assert_eq!(trashed.json()["path"], expected);
        }
        let undo = json!({ "from": ".trash/a.txt", "to": "a.txt" }).to_string();
        assert_eq!(browser.send("POST", "/api/move", &[], undo.clone()).await.status, 204);
        assert_eq!(browser.send("POST", "/api/move", &[], undo).await.status, 409);

        for path in ["", ".trash", ".trash/", ".trash/../docs"] {
            let answer = browser.send("DELETE", &format!("/api/item?path={path}"), &[], "").await;
            assert_eq!(answer.status, 400, "{path}");
        }
        assert_eq!(browser.send("DELETE", "/api/item?path=.trash/2%20a.txt", &[], "").await.status, 204);
        assert!(browser.path("a.txt").exists() && browser.path("docs").exists());
    }

    #[tokio::test]
    async fn deleting_for_good_skips_the_trash_and_never_follows_links() {
        let browser = Browser::new().await;
        // The links of these tests are only made on Unix.
        let items: &[&str] = if cfg!(unix) { &["docs", "up", "leak.txt"] } else { &["docs"] };
        for path in items {
            assert_eq!(browser.send("DELETE", &format!("/api/item?path={path}"), &[], "").await.status, 204, "{path}");
            assert!(browser.path(path).symlink_metadata().is_err(), "{path} is still there");
        }
        assert_eq!(fs::read_dir(browser.path(".trash")).unwrap().count(), 0);
        assert_eq!(fs::read_to_string(browser.tmp.path().join("secret.txt")).unwrap(), "secret");
    }

    impl Browser {
        /// Starts long work and waits for its record.
        async fn work(&self, uri: &str, body: Value) -> Value {
            let id = self.send("POST", uri, &[], body.to_string()).await.json()["id"].clone();
            for _ in 0..500 {
                let record = self.get(&format!("/api/activity?id={id}")).await.json()[0].clone();
                if record["state"] != "running" {
                    return record;
                }
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
            panic!("{uri} never ended");
        }
    }

    #[tokio::test]
    async fn copying_packing_and_unpacking_give_the_same_files_back() {
        let browser = Browser::new().await;
        fs::write(browser.path("docs/deep/x.bin"), vec![7; 300_000]).unwrap();
        for expected in ["copy", "copy (2)"] {
            let record = browser.work("/api/copy", json!({ "from": "docs", "to": "copy" })).await;
            assert_eq!((record["state"].as_str(), record["to"].as_str()), (Some("done"), Some(expected)), "{record}");
        }
        let packed = browser
            .work(
                "/api/compress",
                json!({ "paths": ["docs", "copy"], "to": "all.zip", "format": "zip", "subfolders": true }),
            )
            .await;
        assert_eq!(packed["to"], "all.zip", "{packed}");
        let unpacked = browser.work("/api/extract", json!({ "path": "all.zip" })).await;
        assert_eq!(unpacked["to"], "all", "{unpacked}");
        for folder in ["copy (2)", "all/docs", "all/copy"] {
            assert_eq!(fs::read(browser.path(folder).join("deep/x.bin")).unwrap(), vec![7; 300_000], "{folder}");
            assert!(browser.path(folder).join("50% off & more.txt").exists());
        }
        let left = fs::read_dir(browser.tmp.path().join("root")).unwrap();
        assert!(!left.flatten().any(|e| e.file_name().to_string_lossy().ends_with(".part")));
    }

    #[tokio::test]
    async fn folders_download_as_an_archive_with_or_without_subfolders() {
        let browser = Browser::new().await;
        fs::write(browser.path("docs/deep/inner.txt"), "inner").unwrap();
        for (subfolders, expected) in [(true, true), (false, false)] {
            let body = json!({ "paths": ["docs"], "format": "tar", "subfolders": subfolders });
            let record = browser.work("/api/download", body).await;
            assert_eq!(record["to"], "docs.tar", "{record}");
            let uri = format!("/api/download?id={}", record["id"]);
            let answer = browser.get(&uri).await;
            assert!(answer.headers[header::CONTENT_DISPOSITION].to_str().unwrap().starts_with("attachment"));
            assert!(answer.body.contains("docs/50% off & more.txt"));
            assert_eq!(answer.body.contains("docs/deep/inner.txt"), expected);
        }
        let whole = json!({ "paths": [""], "format": "zip", "subfolders": true });
        assert_eq!(browser.work("/api/download", whole).await["to"], "Files.zip");
        assert_eq!(browser.get("/api/download?id=1").await.status, 404);
    }

    #[tokio::test]
    async fn sign_ins_and_changes_say_who_it_was() {
        let browser = Browser::new().await;
        let from = [("x-forwarded-for", "10.1.2.3"), ("user-agent", "Mozilla/5.0 (X11; Linux) Firefox/150.0")];
        assert_eq!(
            browser.send("POST", "/api/login", &from, json!({ "password": "guess" }).to_string()).await.status,
            401
        );
        let log = browser.get("/api/access").await.json();
        assert_eq!(log[0]["allowed"], false);
        assert_eq!((&log[0]["address"], &log[0]["place"]), (&json!("10.1.2.3"), &json!("Your network")));
        assert_eq!(log[0]["device"], "Firefox on Linux");
        assert_eq!(log[1]["event"], "Signed in with password");
        browser.send("PUT", "/api/folder?path=new", &from, "").await;
        assert_eq!(browser.get("/api/activity").await.json()[0]["by"]["address"], "10.1.2.3");
        let account = browser.get("/api/account").await;
        assert_eq!(account.json()["sessions"][0]["this"], true);
        assert!(!account.body.contains("argon2") && !account.body.contains("hash"));
    }

    #[tokio::test]
    async fn failures_are_recorded_with_their_reason() {
        let browser = Browser::new().await;
        let failed = browser.work("/api/copy", json!({ "from": "docs", "to": "docs/deep/docs" })).await;
        assert_eq!(
            (failed["state"].as_str(), failed["error"].as_str()),
            (Some("failed"), Some("A folder can't be copied into itself."))
        );
        let text = "docs/50% off & more.txt";
        let failed = browser.work("/api/extract", json!({ "path": text })).await;
        assert!(failed["error"].as_str().unwrap().contains("can't open this kind"), "{failed}");
        let gone = browser.send("POST", "/api/trash?path=nothing", &[], "").await;
        assert_eq!((gone.status, gone.body.contains("no longer here")), (404, true), "{}", gone.body);
        assert_eq!(browser.get("/api/activity").await.json()[0]["error"], gone.body);
        assert_eq!(browser.send("DELETE", "/api/activity", &[], "").await.status, 204);
        assert_eq!(browser.get("/api/activity").await.json(), json!([]));
    }

    #[tokio::test]
    async fn folders_move_but_not_into_themselves_or_over_others() {
        let browser = Browser::new().await;
        assert_eq!(browser.send("PUT", "/api/folder?path=new", &[], "").await.status, 201);
        assert_eq!(browser.send("PUT", "/api/folder?path=new", &[], "").await.status, 409);
        for (from, to, status) in
            [("docs", "docs/deep/docs", 400), ("docs", "new", 409), ("", "x", 400), ("docs", "new/docs", 204)]
        {
            let body = json!({ "from": from, "to": to }).to_string();
            assert_eq!(browser.send("POST", "/api/move", &[], body).await.status, status, "{from} to {to}");
        }
        let found = browser.get("/api/search?q=DEEP").await.json();
        assert_eq!(found[0]["name"], "new/docs/deep");
    }

    #[tokio::test]
    async fn stored_pages_download_and_media_can_seek() {
        let browser = Browser::new().await;
        for name in ["page.html", "drawing.svg", "photo.PNG"] {
            fs::write(browser.path(name), "0123456789").unwrap();
        }
        for name in ["page.html", "drawing.svg"] {
            let answer = browser.get(&format!("/api/file?path={name}")).await;
            assert_eq!(answer.headers[header::CONTENT_TYPE], "application/octet-stream");
            assert!(answer.headers[header::CONTENT_DISPOSITION].to_str().unwrap().starts_with("attachment"));
            assert!(answer.headers[header::CONTENT_SECURITY_POLICY].to_str().unwrap().contains("sandbox"));
        }
        let part = browser.send("GET", "/api/file?path=photo.PNG", &[("range", "bytes=2-4")], "").await;
        assert_eq!((part.status, part.body.as_str()), (206, "234"));
        assert_eq!(part.headers[header::CONTENT_RANGE], "bytes 2-4/10");
        assert_eq!(part.headers[header::CONTENT_TYPE], "image/png");
    }

    #[test]
    fn byte_ranges() {
        for (range, size, expected) in [
            ("bytes=0-", 10, Some((0, 9))),
            ("bytes=5-99", 10, Some((5, 9))),
            ("bytes=-3", 10, Some((7, 9))),
            ("bytes=-99", 10, Some((0, 9))),
            ("bytes=10-", 10, None),
            ("bytes=5-2", 10, None),
            ("bytes=0-1,3-4", 10, None),
            ("bytes=0-", 0, None),
            ("bytes=-0", 10, None),
        ] {
            assert_eq!(byte_range(range, size), expected, "{range} of {size}");
        }
    }
}
