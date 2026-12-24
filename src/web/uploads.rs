//! Large files that arrive in pieces. When the connection breaks, what arrived stays, and the browser goes on from there.

use std::{
    collections::{HashMap, VecDeque},
    io::{self, ErrorKind, SeekFrom},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

use axum::{
    Json,
    body::Body,
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use http_body_util::BodyExt;
use serde::{Deserialize, Serialize};
use tokio::{
    io::{AsyncSeekExt, AsyncWriteExt},
    time::timeout,
};

use super::{App, Error, blocking};
use crate::{
    activity::Change,
    auth::random_hex,
    disk::Incoming,
    problem::{problem, refuse},
    storage::KEPT_UPLOAD,
};

/// A connection that is silent this long is given up, so the browser can go on over a new one.
const SILENT: Duration = Duration::from_secs(30);

#[derive(Default)]
pub struct Uploads {
    slots: Mutex<HashMap<String, Slot>>,
    /// The last ones that arrived, with their size. When only the answer got lost, the browser asks again.
    done: Mutex<VecDeque<(String, u64)>>,
}

struct Slot {
    wanted: Wanted,
    used: Instant,
    /// Its number in the activity list.
    change: u64,
    arriving: Arc<tokio::sync::Mutex<Option<Arriving>>>,
}

struct Arriving {
    incoming: Incoming,
    file: tokio::fs::File,
    at: u64,
    size: u64,
    change: Change,
}

/// The same file for the same place is the same upload, also after the page was closed.
#[derive(Clone, PartialEq, Deserialize)]
pub struct Wanted {
    path: String,
    size: u64,
    /// When the file was changed on the device it comes from.
    modified: u64,
}

#[derive(Serialize)]
pub struct Started {
    id: String,
    at: u64,
}

#[derive(Deserialize)]
pub struct Which {
    id: String,
    #[serde(default)]
    at: u64,
}

#[derive(Serialize)]
struct Arrived {
    at: u64,
    done: bool,
}

impl Uploads {
    fn all(&self) -> MutexGuard<'_, HashMap<String, Slot>> {
        self.slots.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn find(&self, id: &str) -> io::Result<Arc<tokio::sync::Mutex<Option<Arriving>>>> {
        let mut all = self.all();
        let slot = all.get_mut(id).ok_or_else(gone)?;
        slot.used = Instant::now();
        Ok(slot.arriving.clone())
    }

    fn arrived(&self, id: &str) -> Option<u64> {
        let done = self.done.lock().unwrap_or_else(PoisonError::into_inner);
        done.iter().find(|(known, _)| known == id).map(|(_, size)| *size)
    }

    fn remember(&self, id: &str, size: u64) {
        let mut done = self.done.lock().unwrap_or_else(PoisonError::into_inner);
        done.truncate(99);
        done.push_front((id.into(), size));
    }

    fn forget(&self, id: &str) -> Option<Slot> {
        self.all().remove(id)
    }
}

fn gone() -> io::Error {
    problem(ErrorKind::NotFound, "This upload is no longer known. It starts again.")
}

pub async fn open(State(app): State<App>, Json(wanted): Json<Wanted>) -> Result<Json<Started>, Error> {
    let known = {
        let mut all = app.uploads.all();
        all.retain(|_, slot| slot.used.elapsed() < KEPT_UPLOAD);
        all.iter().find(|(_, slot)| slot.wanted == wanted).map(|(id, _)| id.clone())
    };
    if let Some(id) = known
        && let Ok(arriving) = app.uploads.find(&id)
        && let Some(arriving) = arriving.lock().await.as_ref()
    {
        return Ok(Json(Started { id, at: arriving.at }));
    }
    let (storage, path, size) = (app.storage.clone(), wanted.path.clone(), wanted.size);
    let (incoming, file) = blocking(move || {
        match storage.list(&path) {
            Ok(_) => return Err(ErrorKind::AlreadyExists.into()),
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        // Better now than after an hour.
        if storage.space()?.free < size {
            return Err(ErrorKind::StorageFull.into());
        }
        let mut incoming = storage.upload(&path)?;
        let file = incoming.take_file()?;
        Ok((incoming, file))
    })
    .await?;
    let change = app.activity.begin("upload", &wanted.path, None);
    change.progress.expect(size);
    let id = random_hex(16);
    let number = change.id;
    let arriving = Arriving { incoming, file: tokio::fs::File::from_std(file), at: 0, size, change };
    let arriving = Arc::new(tokio::sync::Mutex::new(Some(arriving)));
    app.uploads.all().insert(id.clone(), Slot { wanted, used: Instant::now(), change: number, arriving });
    Ok(Json(Started { id, at: 0 }))
}

/// Takes one piece. It has to begin where the last one ended; otherwise the answer says where that is.
pub async fn piece(State(app): State<App>, Query(which): Query<Which>, body: Body) -> Result<Response, Error> {
    // On its own, because a browser that leaves would otherwise stop this between writing and counting.
    let work = tokio::spawn(async move { receive(&app, &which, body).await });
    Ok(work.await.map_err(io::Error::other).map_err(Error)??)
}

async fn receive(app: &App, which: &Which, body: Body) -> io::Result<Response> {
    let slot = app.uploads.find(&which.id).ok();
    let mut place = match &slot {
        Some(slot) => Some(slot.lock().await),
        None => None,
    };
    let Some(place) = place.as_mut().filter(|place| place.is_some()) else {
        read_away(body).await;
        let at = app.uploads.arrived(&which.id).ok_or_else(gone)?;
        return Ok(Json(Arrived { at, done: true }).into_response());
    };
    let arriving = place.as_mut().ok_or_else(gone)?;
    if arriving.at != which.at {
        read_away(body).await;
        return Ok((StatusCode::CONFLICT, Json(Arrived { at: arriving.at, done: false })).into_response());
    }
    let taken = arriving.take(body).await;
    let lost = taken.as_ref().is_err_and(|e| e.kind() == ErrorKind::ConnectionAborted);
    if lost || (taken.is_ok() && arriving.at < arriving.size) {
        taken?;
        return Ok(Json(Arrived { at: arriving.at, done: false }).into_response());
    }
    // It is complete, or it can't go on.
    let Arriving { incoming, file, at, change, .. } = place.take().ok_or_else(gone)?;
    let result = match taken {
        Ok(()) => finish(incoming, file).await,
        Err(e) => Err(e),
    };
    if result.is_ok() {
        app.uploads.remember(&which.id, at);
    }
    app.uploads.forget(&which.id);
    change.end(&result, None);
    result?;
    Ok(Json(Arrived { at, done: true }).into_response())
}

/// An answer before the end of the body cuts the connection, and the browser would never see it.
async fn read_away(mut body: Body) {
    let mut left = 64 << 20;
    while let Ok(Some(Ok(frame))) = timeout(SILENT, body.frame()).await {
        left -= frame.data_ref().map_or(0, |data| data.len() as i64);
        if left < 0 {
            break;
        }
    }
}

async fn finish(incoming: Incoming, file: tokio::fs::File) -> io::Result<String> {
    file.sync_all().await?;
    drop(file.into_std().await); // Windows cannot rename an open file.
    blocking(move || incoming.finish(None)).await
}

impl Arriving {
    async fn take(&mut self, mut body: Body) -> io::Result<()> {
        let lost = || problem(ErrorKind::ConnectionAborted, "The connection was lost.");
        self.file.seek(SeekFrom::Start(self.at)).await?;
        let result = loop {
            let frame = match timeout(SILENT, body.frame()).await {
                Ok(None) => break Ok(()),
                Ok(Some(Ok(frame))) => frame,
                Ok(Some(Err(_))) | Err(_) => break Err(lost()),
            };
            let Ok(data) = frame.into_data() else { continue };
            if self.at + data.len() as u64 > self.size {
                break Err(refuse("The file grew while it was uploaded. Upload it again."));
            }
            self.file.write_all(&data).await?;
            self.at += data.len() as u64;
            self.change.progress.add(data.len() as u64)?;
        };
        self.file.flush().await?;
        result
    }
}

pub async fn stop(State(app): State<App>, Query(which): Query<Which>) -> StatusCode {
    if let Some(slot) = app.uploads.forget(&which.id) {
        app.activity.stop(slot.change);
        // Waits for the piece that is being written.
        if let Some(arriving) = slot.arriving.lock().await.take() {
            let stopped = problem(ErrorKind::Interrupted, "You stopped this before it finished.");
            arriving.change.end::<()>(&Err(stopped), None);
        }
    }
    StatusCode::NO_CONTENT
}
