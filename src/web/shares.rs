//! Share links. The owner makes and ends them; everyone who has the address can look and download, and nothing else.

use std::{fs::File, io, io::ErrorKind, sync::Arc, time::Duration};

use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode},
    response::{Html, IntoResponse, Response},
};
use serde::{Deserialize, Serialize};

use super::{App, Error, SHARE_PAGE, blocking, forget_old_packs, send, viewable};
use crate::{
    activity::Progress,
    archive::Format,
    problem::problem,
    shares::Share,
    storage::{Entry, Pack},
};

/// A packed folder serves everyone who asks for it within this time.
const FRESH: Duration = Duration::from_secs(10 * 60);

#[derive(Deserialize)]
pub struct Wanted {
    path: String,
    hours: u64,
}

#[derive(Deserialize)]
pub struct Which {
    id: String,
}

pub async fn list(State(app): State<App>) -> Json<Vec<Share>> {
    Json(app.shares.all())
}

pub async fn add(State(app): State<App>, Json(Wanted { path, hours }): Json<Wanted>) -> Result<Json<Share>, Error> {
    let item = path.clone();
    let share = app.record("share", &item, None, move |app| {
        app.storage.can_share(&path)?;
        app.shares.add(&path, hours)
    });
    Ok(Json(share.await?))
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

fn packed(app: &App, id: &str) -> std::path::PathBuf {
    app.data.join("downloads").join(format!("share-{id}"))
}

pub async fn look(State(app): State<App>, Path(id): Path<String>, Query(at): Query<At>) -> Result<Json<Shown>, Error> {
    let share = app.shares.find(&id).ok_or_else(ended)?;
    let shown = blocking(move || {
        let listing = app.storage.list_for_guest(&share.path, &at.path)?;
        if at.path.is_empty() {
            app.shares.count(&id)?;
        }
        let top = share.path.rsplit('/').next().unwrap_or_default().into();
        Ok(Shown { entry: listing.entry, top, until: share.until, entries: listing.entries })
    });
    Ok(Json(shown.await?))
}

pub async fn read(
    State(app): State<App>,
    Path(id): Path<String>,
    Query(at): Query<At>,
    headers: HeaderMap,
) -> Result<Response, Error> {
    let share = app.shares.find(&id).ok_or_else(ended)?;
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
    let share = app.shares.find(&id).ok_or_else(ended)?;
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
