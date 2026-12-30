//! The routes of the first start. They answer only at the computer's own names, or at the address its owner named.

use std::io;

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{AppendHeaders, IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{App, Error, account};
use crate::{
    auth::{Refused, SESSION, SHORTEST_PASSWORD},
    problem::problem,
    setup::{Place, WHILE},
};

const COOKIE: &str = "silentfiles-setup";

fn token(headers: &HeaderMap) -> String {
    account::cookie_named(headers, COOKIE).to_owned()
}

fn cookie(token: &str, max_age: u64, https: bool) -> String {
    let secure = if https { "; Secure" } else { "" };
    format!("{COOKIE}={token}; Path=/api/setup; Max-Age={max_age}; HttpOnly; SameSite=Strict{secure}")
}

fn may_happen(app: &App, headers: &HeaderMap) -> bool {
    let site = account::site(headers);
    app.setup.may_happen_at(&site.name, &site.origin)
}

/// A request that changes something has to come from this very page.
fn check(app: &App, headers: &HeaderMap) -> io::Result<()> {
    let origin = headers.get(header::ORIGIN).map(HeaderValue::as_bytes);
    if may_happen(app, headers) && origin == Some(account::site(headers).origin.as_bytes()) {
        return Ok(());
    }
    Err(problem(io::ErrorKind::PermissionDenied, "SilentFiles can't be set up from this address."))
}

/// How far the setup is. Before the code it says nothing about the server.
pub async fn state(State(app): State<App>, headers: HeaderMap) -> Result<Json<Value>, Error> {
    let here = may_happen(&app, &headers);
    let state = account::working(move || {
        if app.auth.is_set_up() {
            return json!({ "step": "done" });
        }
        match app.setup.progress(&token(&headers)).filter(|_| here) {
            None => json!({ "step": "code", "here": here }),
            Some(owner) => json!({ "step": "owner", "here": here, "owner": owner, "shortest": SHORTEST_PASSWORD }),
        }
    });
    Ok(Json(state.await?))
}

#[derive(Deserialize)]
pub struct Code {
    code: String,
}

pub async fn enter(State(app): State<App>, headers: HeaderMap, Json(body): Json<Code>) -> Result<Response, Error> {
    check(&app, &headers)?;
    let own = app.clone();
    let result = account::working(move || own.setup.enter(&own.auth, &body.code)).await??;
    Ok(match result {
        Ok(token) => {
            app.access.add("Opened the setup with a code", true);
            let cookie = cookie(&token, WHILE.as_secs(), account::is_https(&headers));
            ([(header::SET_COOKIE, cookie)], Json(json!({ "shortest": SHORTEST_PASSWORD }))).into_response()
        }
        Err(Refused::Wrong) => {
            app.access.add("Tried to open the setup with a wrong code", false);
            let reason = "That code is invalid or has expired. Request a new code from the server terminal.";
            (StatusCode::BAD_REQUEST, reason).into_response()
        }
        Err(_) => {
            app.access.add("Blocked for a minute after too many tries", false);
            (StatusCode::TOO_MANY_REQUESTS, "Too many tries. Wait a minute, then try again.").into_response()
        }
    })
}

/// Every step gives the browser as much time again as the server does.
fn go_on(headers: &HeaderMap) -> [(header::HeaderName, String); 1] {
    [(header::SET_COOKIE, cookie(&token(headers), WHILE.as_secs(), account::is_https(headers)))]
}

#[derive(Deserialize)]
pub struct Owner {
    name: String,
    password: String,
}

pub async fn owner(State(app): State<App>, headers: HeaderMap, Json(body): Json<Owner>) -> Result<Response, Error> {
    check(&app, &headers)?;
    let token = token(&headers);
    account::working(move || app.setup.stage(&token, &body.name, &body.password)).await??;
    Ok((StatusCode::NO_CONTENT, go_on(&headers)).into_response())
}

pub async fn storage(State(app): State<App>, headers: HeaderMap) -> Result<Json<Place>, Error> {
    if !may_happen(&app, &headers) {
        return Err(io::Error::from(io::ErrorKind::PermissionDenied).into());
    }
    let token = token(&headers);
    Ok(Json(account::working(move || app.setup.place(&token)).await??))
}

#[derive(Deserialize)]
pub struct Finish {
    #[serde(default)]
    instance: String,
}

pub async fn finish(State(app): State<App>, headers: HeaderMap, Json(body): Json<Finish>) -> Result<Response, Error> {
    check(&app, &headers)?;
    let (own, token) = (app.clone(), token(&headers));
    let session = account::working(move || own.setup.finish(&own.auth, &token, &body.instance)).await??;
    app.access.add("Created the owner account", true);
    let https = account::is_https(&headers);
    let cookies = AppendHeaders([
        (header::SET_COOKIE, account::cookie(&session, SESSION.as_secs(), https)),
        (header::SET_COOKIE, cookie("", 0, https)),
    ]);
    Ok((StatusCode::NO_CONTENT, cookies).into_response())
}
