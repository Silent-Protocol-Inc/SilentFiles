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
    let saved = app.record("server", &name, None, move |app| app.storage.servers.save(before.as_deref(), server)).await;
    match saved {
        Ok(()) => Ok(StatusCode::NO_CONTENT.into_response()),
        Err(e) => match e.get_ref().and_then(|e| e.downcast_ref::<Stranger>()) {
            Some(stranger) => {
                let unknown = Unknown { fingerprint: stranger.fingerprint.clone(), reason: stranger.to_string() };
                Ok((StatusCode::CONFLICT, Json(unknown)).into_response())
            }
            None => Err(e.into()),
        },
    }
}

pub async fn remove(State(app): State<App>, Query(Named { name }): Query<Named>) -> Result<StatusCode, Error> {
    blocking(move || app.storage.servers.remove(&name)).await?;
    Ok(StatusCode::NO_CONTENT)
}
