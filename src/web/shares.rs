//! Share links. The owner makes and ends them; everyone who has the address can look and download, and nothing else.

use std::{
    collections::HashMap,
    fs::File,
    io::{self, ErrorKind},
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, Instant},
};

use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{Html, IntoResponse, Response},
};
use ring::hmac;
use serde::{Deserialize, Serialize};

use super::{App, Error, SHARE_PAGE, account, blocking, forget_old_packs, send, viewable};
use crate::{
    activity::Progress,
    archive::Format,
    auth::{hex, matches, random_hex},
    problem::problem,
    shares::Share,
    storage::{Entry, Pack},
    visitor::current,
};

/// A packed folder serves everyone who asks for it within this time.
const FRESH: Duration = Duration::from_secs(10 * 60);

#[derive(Deserialize)]
pub struct Wanted {
    path: String,
    hours: u64,
    password: Option<String>,
}

/// A link as its owner sees it. The hash of its password stays here.
#[derive(Serialize)]
pub struct Listed {
    #[serde(flatten)]
    share: Share,
    locked: bool,
}

impl From<Share> for Listed {
    fn from(mut share: Share) -> Self {
        let locked = share.lock.take().is_some();
        Self { share, locked }
    }
}

#[derive(Deserialize)]
pub struct Which {
    id: String,
}

pub async fn list(State(app): State<App>) -> Json<Vec<Listed>> {
    Json(app.shares.all().into_iter().map(Listed::from).collect())
}

pub async fn add(State(app): State<App>, Json(wanted): Json<Wanted>) -> Result<Json<Listed>, Error> {
    let Wanted { path, hours, password } = wanted;
    let item = path.clone();
    let share = app.record("share", &item, None, move |app| {
        app.storage.can_share(&path)?;
        app.shares.add(&path, hours, password.as_deref().filter(|password| !password.is_empty()))
    });
    Ok(Json(share.await?.into()))
}

pub async fn end(State(app): State<App>, Query(Which { id }): Query<Which>) -> Result<StatusCode, Error> {
    let Some(share) = app.shares.find(&id) else { return Ok(StatusCode::NO_CONTENT) };
    app.record("unshare", &share.path, None, move |app| {
        let _ = std::fs::remove_file(packed(&app, &id)); // Often there is none.
        app.shares.end(&id)
    })
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

// Everyone with the address

pub async fn page() -> Response {
    let mut response = Html(SHARE_PAGE.as_str()).into_response();
    response.headers_mut().insert("x-robots-tag", HeaderValue::from_static("noindex, nofollow"));
    response
}

#[derive(Deserialize)]
pub struct At {
    #[serde(default)]
    path: String,
    #[serde(default)]
    download: bool,
}

#[derive(Serialize)]
pub struct Shown {
    #[serde(flatten)]
    entry: Entry,
    /// The name of the shared item itself.
    top: String,
    until: u64,
    entries: Option<Vec<Entry>>,
}

fn ended() -> io::Error {
    problem(ErrorKind::NotFound, "This link has ended, or it was never there. Ask for a new one.")
}

/// Opens links that have a password.
pub struct Door {
    /// Made at every start, so a restart asks for the passwords again.
    key: hmac::Key,
    /// Wrong tries by link: when, and from which address.
    tries: Mutex<HashMap<String, Vec<(Instant, String)>>>,
}

const WINDOW: Duration = Duration::from_secs(60);
const MOST_TRIES: usize = 10;
/// From all addresses together.
const MOST_TRIES_TOGETHER: usize = 60;

impl Default for Door {
    fn default() -> Self {
        Self { key: hmac::Key::new(hmac::HMAC_SHA256, random_hex(32).as_bytes()), tries: Mutex::default() }
    }
}

impl Door {
    /// Proves that somebody knew this password of this link. It says nothing about any other link.
    fn pass(&self, share: &Share) -> Option<String> {
        let lock = share.lock.as_ref()?;
        Some(hex(hmac::sign(&self.key, format!("{} {lock}", share.id).as_bytes()).as_ref()))
    }

    fn lets_in(&self, share: &Share, headers: &HeaderMap) -> bool {
        self.pass(share).is_none_or(|pass| {
            let shown = account::cookie_named(headers, "silentfiles-link");
            ring::digest::digest(&ring::digest::SHA256, shown.as_bytes()).as_ref()
                == ring::digest::digest(&ring::digest::SHA256, pass.as_bytes()).as_ref()
        })
    }

    /// Counts the try before it is checked, so that many at once cannot slip through.
    fn allow_try(&self, id: &str, address: &str) -> bool {
        let mut tries = self.tries.lock().unwrap_or_else(PoisonError::into_inner);
        tries.retain(|_, tries| {
            tries.retain(|(at, _)| at.elapsed() < WINDOW);
            !tries.is_empty()
        });
        let own = tries.entry(id.into()).or_default();
        if own.len() >= MOST_TRIES_TOGETHER || own.iter().filter(|(_, from)| from == address).count() >= MOST_TRIES {
            return false;
        }
        own.push((Instant::now(), address.into()));
        true
    }

    fn succeeded(&self, id: &str, address: &str) {
        if let Some(own) = self.tries.lock().unwrap_or_else(PoisonError::into_inner).get_mut(id) {
            own.retain(|(_, from)| from != address);
        }
    }
}

/// The link, for somebody who may use it.
fn enter(app: &App, id: &str, headers: &HeaderMap) -> Result<Share, Response> {
    let share = app.shares.find(id).ok_or_else(|| Error(ended()).into_response())?;
    if app.door.lets_in(&share, headers) {
        return Ok(share);
    }
    Err((StatusCode::UNAUTHORIZED, "This link has a password.").into_response())
}

#[derive(Deserialize)]
pub struct Knock {
    password: String,
}

pub async fn unlock(
    State(app): State<App>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(Knock { password }): Json<Knock>,
) -> Result<Response, Error> {
    let share = app.shares.find(&id).ok_or_else(ended)?;
    let (Some(lock), Some(pass)) = (share.lock.clone(), app.door.pass(&share)) else {
        return Ok(StatusCode::NO_CONTENT.into_response());
    };
    let address = current().address;
    if !app.door.allow_try(&id, &address) {
        let reason = "Too many wrong passwords. Wait a minute, then try again.";
        return Ok((StatusCode::TOO_MANY_REQUESTS, reason).into_response());
    }
    if !blocking(move || Ok(matches(&password, &lock))).await? {
        return Ok((StatusCode::FORBIDDEN, "This is not the password of this link.").into_response());
    }
    app.door.succeeded(&id, &address);
    let secure = if account::is_https(&headers) { "; Secure" } else { "" };
    let cookie = format!("silentfiles-link={pass}; Path=/api/shared/{id}; HttpOnly; SameSite=Strict{secure}");
    Ok((StatusCode::NO_CONTENT, [(header::SET_COOKIE, cookie)]).into_response())
}

fn packed(app: &App, id: &str) -> std::path::PathBuf {
    app.data.join("downloads").join(format!("share-{id}"))
}

pub async fn look(
    State(app): State<App>,
    Path(id): Path<String>,
    Query(at): Query<At>,
    headers: HeaderMap,
) -> Result<Response, Error> {
    let share = match enter(&app, &id, &headers) {
        Ok(share) => share,
        Err(answer) => return Ok(answer),
    };
    let shown = blocking(move || {
        let listing = app.storage.list_for_guest(&share.path, &at.path)?;
        if at.path.is_empty() {
            app.shares.count(&id)?;
        }
        let top = share.path.rsplit('/').next().unwrap_or_default().into();
        Ok(Shown { entry: listing.entry, top, until: share.until, entries: listing.entries })
    });
    Ok(Json(shown.await?).into_response())
}

pub async fn read(
    State(app): State<App>,
    Path(id): Path<String>,
    Query(at): Query<At>,
    headers: HeaderMap,
) -> Result<Response, Error> {
    let share = match enter(&app, &id, &headers) {
        Ok(share) => share,
        Err(answer) => return Ok(answer),
    };
    let (path, open) = blocking(move || {
        let path = app.storage.for_guest(&share.path, &at.path)?;
        let open = app.storage.read(&path)?;
        Ok((path, open))
    })
    .await?;
    let kind = viewable(&path).filter(|_| !at.download);
    let name = path.rsplit('/').next().unwrap_or_default();
    Ok(send(open.file, open.size, open.version, kind, name, &headers).await?)
}

/// The whole folder as a ZIP file. One at a time, so that nobody can fill the disk or keep it busy by asking often.
pub async fn pack(State(app): State<App>, Path(id): Path<String>, headers: HeaderMap) -> Result<Response, Error> {
    let share = match enter(&app, &id, &headers) {
        Ok(share) => share,
        Err(answer) => return Ok(answer),
    };
    let name = format!("{}.zip", share.path.rsplit('/').next().unwrap_or("Files"));
    let turn = app.packing.clone().lock_owned().await;
    let file = blocking(move || {
        // It goes on when the visitor leaves, so the next one finds it ready.
        let _turn = turn;
        let place = packed(&app, &id);
        let age = place.metadata().and_then(|meta| meta.modified()).ok().and_then(|time| time.elapsed().ok());
        if age.is_none_or(|age| age > FRESH) {
            forget_old_packs(&app.data)?;
            let pack = Pack {
                paths: vec![share.path.clone()],
                format: Format::Zip,
                subfolders: true,
                guest: Some(share.path),
            };
            let half = place.with_extension("new");
            let made = File::create(&half)
                .and_then(|file| app.storage.pack(&pack, file, &Arc::new(Progress::default())))
                .and_then(|()| std::fs::rename(&half, &place));
            if made.is_err() {
                let _ = std::fs::remove_file(&half);
            }
            made?;
        }
        File::open(place)
    })
    .await?;
    let meta = file.metadata().map_err(Error)?;
    let version = format!("\"{:x}\"", meta.len());
    Ok(send(file, meta.len(), version, None, &name, &headers).await?)
}
