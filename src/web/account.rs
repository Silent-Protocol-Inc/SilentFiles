//! Signing in, the owner's account and the list of sign-ins.

use std::io;

use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use webauthn_rs::prelude::{PublicKeyCredential, RegisterPublicKeyCredential};

use super::{App, Error, blocking, squares};
use crate::{
    auth::{Overview, Refused, SESSION, SignedIn, Site},
    visitor::{Access, VISITOR, current},
};

pub fn session(headers: &HeaderMap) -> &str {
    cookie_named(headers, "silentfiles")
}

pub fn cookie_named<'a>(headers: &'a HeaderMap, name: &str) -> &'a str {
    let cookies = headers.get(header::COOKIE).and_then(|value| value.to_str().ok()).unwrap_or_default();
    let named = |cookie: &'a str| cookie.split_once('=').filter(|(own, _)| *own == name).map(|(_, value)| value);
    cookies.split("; ").find_map(named).unwrap_or_default()
}

pub fn is_https(headers: &HeaderMap) -> bool {
    headers.get("x-forwarded-proto").is_some_and(|proto| proto == "https")
}

/// The name in the address bar. A wrong one only means that no passkey fits.
pub fn site(headers: &HeaderMap) -> Site {
    let host = headers.get(header::HOST).and_then(|value| value.to_str().ok()).unwrap_or_default();
    let name = host
        .rsplit_once(':')
        .filter(|(_, port)| port.bytes().all(|c| c.is_ascii_digit()))
        .map_or(host, |(name, _)| name);
    Site { name: name.into(), origin: format!("{}://{host}", if is_https(headers) { "https" } else { "http" }) }
}

pub fn cookie(token: &str, max_age: u64, https: bool) -> String {
    let secure = if https { "; Secure" } else { "" };
    format!("silentfiles={token}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Strict{secure}")
}

/// Runs account work, which is slow on purpose, without losing who asked for it.
pub async fn working<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> io::Result<T> {
    let visitor = current();
    blocking(move || Ok(VISITOR.sync_scope(visitor, work))).await
}

impl App {
    fn welcome(&self, headers: &HeaderMap, how: &str, result: Result<String, Refused>) -> Response {
        match result {
            Ok(token) => {
                self.access.add(&format!("Signed in with {how}"), true);
                // Browsers drop Secure cookies on plain HTTP, so it is set only when the proxy says HTTPS.
                let cookie = cookie(&token, SESSION.as_secs(), is_https(headers));
                (StatusCode::NO_CONTENT, [(header::SET_COOKIE, cookie)]).into_response()
            }
            Err(Refused::Wrong) => {
                self.access.add(&format!("Tried to sign in with a wrong {how}"), false);
                StatusCode::UNAUTHORIZED.into_response()
            }
            Err(Refused::TooManyTries) => {
                self.access.add("Blocked for a minute after too many tries", false);
                StatusCode::TOO_MANY_REQUESTS.into_response()
            }
            Err(Refused::TooManyCodes) => {
                self.access.add("Blocked for a day after too many wrong codes", false);
                let reason = "Too many wrong codes today. Use a passkey, or try again tomorrow.";
                (StatusCode::TOO_MANY_REQUESTS, reason).into_response()
            }
        }
    }

    /// Changes the account and writes it down.
    async fn change<T: Send + 'static>(
        &self,
        event: &'static str,
        work: impl FnOnce(Self) -> io::Result<T> + Send + 'static,
    ) -> Result<T, Error> {
        let app = self.clone();
        let result = working(move || work(app)).await??;
        self.access.add(event, true);
        Ok(result)
    }
}

pub async fn ways_in(State(app): State<App>, headers: HeaderMap) -> Json<Value> {
    let (email, passkey) = app.auth.asks_for(&site(&headers).name);
    let auth = app.auth.clone();
    let set_up = working(move || auth.is_set_up()).await.unwrap_or(true);
    Json(json!({ "email": email, "passkey": passkey, "setup": !set_up }))
}

#[derive(Deserialize)]
pub struct SignIn {
    #[serde(default)]
    email: String,
    password: String,
}

pub async fn sign_in(State(app): State<App>, headers: HeaderMap, Json(body): Json<SignIn>) -> Result<Response, Error> {
    let auth = app.auth.clone();
    let result = match working(move || auth.sign_in(&body.email, &body.password)).await? {
        Ok(SignedIn::CodeNeeded(ticket)) => return Ok(Json(json!({ "ticket": ticket })).into_response()),
        Ok(SignedIn::Done(token)) => Ok(token),
        Err(refused) => Err(refused),
    };
    Ok(app.welcome(&headers, "password", result))
}

#[derive(Deserialize)]
pub struct Code {
    ticket: String,
    code: String,
}

pub async fn sign_in_code(State(app): State<App>, headers: HeaderMap, Json(body): Json<Code>) -> Response {
    app.welcome(&headers, "code", app.auth.sign_in_with_code(&body.ticket, &body.code))
}

pub async fn passkey_options(State(app): State<App>, headers: HeaderMap) -> Result<Json<Value>, Error> {
    let (ticket, options) = app.auth.start_passkey_sign_in(&site(&headers))?;
    Ok(Json(json!({ "ticket": ticket, "options": options })))
}

#[derive(Deserialize)]
pub struct WithPasskey {
    ticket: String,
    credential: PublicKeyCredential,
}

pub async fn sign_in_passkey(State(app): State<App>, headers: HeaderMap, Json(body): Json<WithPasskey>) -> Response {
    let result = app.auth.sign_in_with_passkey(&site(&headers), &body.ticket, &body.credential);
    app.welcome(&headers, "passkey", result)
}

pub async fn sign_out(State(app): State<App>, headers: HeaderMap) -> impl IntoResponse {
    app.auth.sign_out(session(&headers));
    app.previews.clear();
    app.access.add("Signed out", true);
    (StatusCode::NO_CONTENT, [(header::SET_COOKIE, cookie("", 0, false))])
}

#[derive(Serialize)]
pub struct Account {
    #[serde(flatten)]
    overview: Overview,
    places: bool,
    /// Whether this address can have passkeys at all.
    passkeys_possible: bool,
}

pub async fn account(State(app): State<App>, headers: HeaderMap) -> Json<Account> {
    let site = site(&headers);
    let named = site.name.parse::<std::net::IpAddr>().is_err() && !site.name.starts_with('[');
    Json(Account {
        overview: app.auth.overview(session(&headers)),
        places: app.places.are_known(),
        passkeys_possible: named && (is_https(&headers) || site.name == "localhost"),
    })
}

#[derive(Deserialize)]
pub struct Names {
    owner: String,
    instance: String,
}

/// Labels open nothing, so they need no password.
pub async fn set_names(State(app): State<App>, Json(body): Json<Names>) -> Result<StatusCode, Error> {
    app.change("Changed the names", move |app| app.auth.set_names(&body.owner, &body.instance)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub struct NewEmail {
    password: String,
    email: String,
}

pub async fn set_email(State(app): State<App>, Json(body): Json<NewEmail>) -> Result<StatusCode, Error> {
    app.change("Changed the email", move |app| app.auth.set_email(&body.password, &body.email)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub struct NewPassword {
    password: String,
    new: String,
}

pub async fn set_password(
    State(app): State<App>,
    headers: HeaderMap,
    Json(body): Json<NewPassword>,
) -> Result<StatusCode, Error> {
    let token = session(&headers).to_owned();
    app.change("Changed the password", move |app| app.auth.set_password(&token, &body.password, &body.new)).await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub struct Unlock {
    password: String,
}

pub async fn start_two_step(State(app): State<App>, Json(body): Json<Unlock>) -> Result<Json<Value>, Error> {
    let auth = app.auth.clone();
    let (ticket, secret) = working(move || auth.start_two_step(&body.password)).await??;
    let link = format!("otpauth://totp/SilentFiles:owner?secret={secret}&issuer=SilentFiles");
    let rows = squares(&link)?;
    Ok(Json(json!({ "ticket": ticket, "secret": secret, "link": link, "rows": rows })))
}

pub async fn finish_two_step(State(app): State<App>, Json(body): Json<Code>) -> Result<Json<Value>, Error> {
    let codes =
        app.change("Turned on two-step sign-in", move |app| app.auth.finish_two_step(&body.ticket, &body.code)).await?;
    Ok(Json(json!({ "codes": codes })))
}

pub async fn stop_two_step(State(app): State<App>, Json(body): Json<Unlock>) -> Result<StatusCode, Error> {
    app.change("Turned off two-step sign-in", move |app| app.auth.stop_two_step(&body.password)).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn start_passkey(
    State(app): State<App>,
    headers: HeaderMap,
    Json(body): Json<Unlock>,
) -> Result<Json<Value>, Error> {
    let auth = app.auth.clone();
    let (ticket, options) = working(move || auth.start_passkey(&body.password, &site(&headers))).await??;
    Ok(Json(json!({ "ticket": ticket, "options": options })))
}

#[derive(Deserialize)]
pub struct NewPasskey {
    ticket: String,
    name: String,
    credential: RegisterPublicKeyCredential,
}

pub async fn finish_passkey(
    State(app): State<App>,
    headers: HeaderMap,
    Json(body): Json<NewPasskey>,
) -> Result<StatusCode, Error> {
    let work = move |app: App| app.auth.finish_passkey(&site(&headers), &body.ticket, &body.name, &body.credential);
    app.change("Added a passkey", work).await?;
    Ok(StatusCode::CREATED)
}

#[derive(Deserialize)]
pub struct Which {
    id: Option<String>,
}

pub async fn remove_passkey(State(app): State<App>, Query(which): Query<Which>) -> Result<StatusCode, Error> {
    app.change("Removed a passkey", move |app| app.auth.remove_passkey(&which.id.unwrap_or_default())).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Signs out one device, or without an id every other one.
pub async fn sign_out_device(State(app): State<App>, headers: HeaderMap, Query(which): Query<Which>) -> StatusCode {
    app.auth.sign_out_device(which.id.as_deref(), session(&headers));
    app.access.add(if which.id.is_some() { "Signed out a device" } else { "Signed out all other devices" }, true);
    StatusCode::NO_CONTENT
}

pub async fn list_access(State(app): State<App>) -> Json<Vec<Access>> {
    Json(app.access.list())
}

pub async fn install_places(State(app): State<App>) -> Result<StatusCode, Error> {
    app.change("Downloaded the country list", |app| app.places.install()).await?;
    Ok(StatusCode::NO_CONTENT)
}

// Keys for the owner's own programs

pub async fn list_keys(State(app): State<App>) -> Json<Vec<Value>> {
    let shown = app.keys.list().into_iter().rev().map(|key| {
        json!({ "id": key.id, "name": key.name, "write": key.write, "made": key.made, "until": key.until, "used": key.used })
    });
    Json(shown.collect())
}

#[derive(Deserialize)]
pub struct NewKey {
    password: String,
    name: String,
    write: bool,
    days: Option<u64>,
}

pub async fn add_key(State(app): State<App>, Json(new): Json<NewKey>) -> Result<Json<Value>, Error> {
    let work = move |app: App| {
        app.auth.check(&new.password)?;
        app.keys.add(&new.name, new.write, new.days)
    };
    Ok(Json(json!({ "key": app.change("Made a key for a program", work).await? })))
}

pub async fn end_key(State(app): State<App>, Query(which): Query<Which>) -> Result<StatusCode, Error> {
    app.change("Ended a key", move |app| app.keys.end(&which.id.unwrap_or_default())).await?;
    Ok(StatusCode::NO_CONTENT)
}
