//! The other servers that the owner connected.

use axum::{
    Json,
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};

use super::{App, Error, blocking};
use crate::remote::{Server, Stranger};

#[derive(Deserialize)]
pub struct Saved {
    /// The name it had, when a server is changed.
    before: Option<String>,
    #[serde(flatten)]
    server: Server,
}

#[derive(Serialize)]
struct Unknown {
    fingerprint: String,
    reason: String,
    changed: bool,
}

#[derive(Deserialize)]
pub struct Named {
    name: String,
}

pub async fn list(State(app): State<App>) -> Json<Vec<Server>> {
    Json(app.storage.servers.list())
}

/// Answers 409 with the fingerprint when the owner has to accept the key of the server first.
pub async fn save(State(app): State<App>, Json(Saved { before, server }): Json<Saved>) -> Result<Response, Error> {
    let name = server.name.clone();
    let place = app.clone();
    let saved = blocking(move || place.storage.servers.save(before.as_deref(), server)).await;
    let stranger = saved.as_ref().err().and_then(|e| e.get_ref()).and_then(|e| e.downcast_ref::<Stranger>());
    if let Some(stranger) = stranger {
        let Stranger { fingerprint, changed } = stranger;
        let unknown = Unknown { fingerprint: fingerprint.clone(), reason: stranger.to_string(), changed: *changed };
        return Ok((StatusCode::CONFLICT, Json(unknown)).into_response());
    }
    app.record("server", &name, None, |_| saved).await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

pub async fn remove(State(app): State<App>, Query(Named { name }): Query<Named>) -> Result<StatusCode, Error> {
    blocking(move || app.storage.servers.remove(&name)).await?;
    Ok(StatusCode::NO_CONTENT)
}
