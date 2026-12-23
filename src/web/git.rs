//! Git repositories and the connected GitHub account.

use axum::{
    Json,
    extract::{Query, State},
    http::StatusCode,
};
use serde::{Deserialize, Serialize};

use super::{App, At, Error, Started, blocking};
use crate::{
    git::{Action, Overview},
    github::Project,
};

#[derive(Serialize)]
pub struct Found {
    repository: Option<Overview>,
}

pub async fn overview(State(app): State<App>, Query(At { path, .. }): Query<At>) -> Result<Json<Found>, Error> {
    let overview = move || app.git.find(&path)?.map(|repository| repository.overview()).transpose();
    Ok(Json(Found { repository: blocking(overview).await? }))
}

#[derive(Deserialize)]
pub struct What {
    path: String,
    file: Option<String>,
    commit: Option<String>,
}

pub async fn difference(State(app): State<App>, Query(what): Query<What>) -> Result<String, Error> {
    let work = move || app.git.open(&what.path)?.difference(what.file.as_deref(), what.commit.as_deref());
    Ok(blocking(work).await?)
}

#[derive(Deserialize)]
pub struct Do {
    path: String,
    #[serde(flatten)]
    action: Action,
}

pub async fn act(State(app): State<App>, Json(Do { path, action }): Json<Do>) -> Json<Started> {
    app.start(action.name(), &path.clone(), None, move |app, progress| {
        app.git.open(&path)?.act(&action, app.github.owner().as_ref(), progress)
    })
}

pub async fn create(State(app): State<App>, Json(At { path, .. }): Json<At>) -> Result<StatusCode, Error> {
    app.record("create-repository", &path.clone(), None, move |app| app.git.create(&path)).await?;
    Ok(StatusCode::CREATED)
}

#[derive(Deserialize)]
pub struct Clone {
    address: String,
    into: String,
}

pub async fn clone(State(app): State<App>, Json(Clone { address, into }): Json<Clone>) -> Json<Started> {
    // An address can hold a password, which does not belong in the activity list.
    let shown = address.rsplit('@').next().unwrap_or_default().to_owned();
    app.start("clone", &shown, None, move |app, progress| {
        app.git.copy_from(&address, &into, app.github.owner().as_ref(), progress)
    })
}

#[derive(Serialize)]
pub struct Account {
    login: Option<String>,
}

pub async fn account(State(app): State<App>) -> Json<Account> {
    Json(Account { login: app.github.owner().map(|owner| owner.login) })
}

#[derive(Deserialize)]
pub struct Token {
    token: String,
}

pub async fn connect(State(app): State<App>, Json(Token { token }): Json<Token>) -> Result<StatusCode, Error> {
    let github = app.github.clone();
    blocking(move || github.connect(&token)).await?;
    app.access.add("Connected GitHub", true);
    Ok(StatusCode::NO_CONTENT)
}

pub async fn disconnect(State(app): State<App>) -> Result<StatusCode, Error> {
    app.github.disconnect()?;
    app.access.add("Disconnected GitHub", true);
    Ok(StatusCode::NO_CONTENT)
}

pub async fn projects(State(app): State<App>) -> Result<Json<Vec<Project>>, Error> {
    Ok(Json(blocking(move || app.github.projects()).await?))
}
