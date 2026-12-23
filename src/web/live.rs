//! The live preview of a web page that is being edited.
//!
//! The page is someone's code, so it must not act as the owner. It runs in a sandbox with an origin of its own, where
//! the session cookie is never sent. Its address holds a long random number instead, which opens one folder for
//! reading. Unless the owner allows it, the page can't reach the internet, so it has nowhere to send what it reads.

use std::{collections::VecDeque, io::ErrorKind, io::Read, sync::Mutex};

use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};

use super::{App, Error, blocking, send, viewable};
use crate::problem::problem;

const KEEP: usize = 16;
/// Tells the console next to the preview what the page logs.
const BRIDGE: &str = include_str!("../../web/bridge.js");
const ONLINE: &str = "sandbox allow-scripts allow-forms allow-modals; \
     default-src * data: blob: 'unsafe-inline' 'unsafe-eval'; frame-ancestors 'self'";

#[derive(Default)]
pub struct Previews(Mutex<VecDeque<Preview>>);

#[derive(Clone)]
struct Preview {
    id: String,
    /// The folder it may read: the Git repository the page is in, otherwise the folder of the page.
    folder: String,
    page: String,
    /// The text in the editor, which may not be saved yet.
    draft: Option<String>,
    online: bool,
}

impl Previews {
    fn all(&self) -> std::sync::MutexGuard<'_, VecDeque<Preview>> {
        self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn find(&self, id: &str) -> Option<Preview> {
        self.all().iter().find(|preview| preview.id == id).cloned()
    }

    /// Signing out ends every preview.
    pub fn clear(&self) {
        self.all().clear();
    }
}

#[derive(Deserialize)]
pub struct Wanted {
    path: String,
    #[serde(default)]
    online: bool,
}

#[derive(Serialize)]
pub struct Opened {
    id: String,
    address: String,
}

pub async fn open(State(app): State<App>, Json(Wanted { path, online }): Json<Wanted>) -> Result<Json<Opened>, Error> {
    let (git, page) = (app.git.clone(), path.clone());
    let repository = blocking(move || Ok(git.find(&page).ok().flatten().map(|repository| repository.path))).await?;
    let folder = repository.unwrap_or_else(|| path.rsplit_once('/').map_or("", |(folder, _)| folder).into());
    let mut number = [0_u8; 24];
    getrandom::fill(&mut number).map_err(std::io::Error::other)?;
    let id: String = number.iter().map(|byte| format!("{byte:02x}")).collect();
    let inside = path.strip_prefix(&folder).unwrap_or(&path).trim_start_matches('/');
    let address = format!("/live/{id}/{}", encoded(inside));
    let mut all = app.previews.all();
    all.push_back(Preview { id: id.clone(), folder, page: path, draft: None, online });
    if all.len() > KEEP {
        all.pop_front();
    }
    Ok(Json(Opened { id, address }))
}

#[derive(Deserialize)]
pub struct Which {
    id: String,
}

/// Shows text that is not saved yet.
pub async fn draft(State(app): State<App>, Query(which): Query<Which>, text: String) -> Result<StatusCode, Error> {
    let mut all = app.previews.all();
    let preview = all.iter_mut().find(|preview| preview.id == which.id).ok_or_else(ended)?;
    preview.draft = Some(text);
    Ok(StatusCode::NO_CONTENT)
}

pub async fn read(
    State(app): State<App>,
    Path((id, path)): Path<(String, String)>,
    headers: HeaderMap,
) -> Result<Response, Error> {
    let preview = app.previews.find(&id).ok_or_else(ended)?;
    if path.split('/').any(|name| name.starts_with('.')) {
        return Err(problem(ErrorKind::PermissionDenied, "A preview can't read hidden files.").into());
    }
    let inside = if path.ends_with('/') { path + "index.html" } else { path };
    let path = if preview.folder.is_empty() { inside } else { format!("{}/{inside}", preview.folder) };
    let kind = kind_of(&path);
    let mut response = if kind == "text/html; charset=utf-8" {
        let draft = preview.draft.filter(|_| path == preview.page);
        let text = blocking(move || {
            if let Some(draft) = draft {
                return Ok(draft.into_bytes());
            }
            let mut text = Vec::new();
            app.storage.read(&path)?.file.take(8_000_000).read_to_end(&mut text)?;
            Ok(text)
        });
        prepared(&String::from_utf8_lossy(&text.await?)).into_response()
    } else {
        let open = blocking(move || app.storage.read(&path)).await?;
        send(open.file, open.size, open.version, Some(kind), "", &headers).await?
    };
    let out = response.headers_mut();
    out.insert(header::CONTENT_TYPE, HeaderValue::from_static(kind));
    let policy = if preview.online { ONLINE.into() } else { offline(&id, &headers) };
    out.insert(header::CONTENT_SECURITY_POLICY, policy.parse().map_err(std::io::Error::other)?);
    // The page has an origin of its own, so its modules and requests need this. The address is the secret.
    out.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    Ok(response)
}

/// Only the address of this preview, which is narrower than `'self'`. Browsers also disagree about what `'self'` is
/// for a page with an origin of its own.
fn offline(id: &str, headers: &HeaderMap) -> String {
    let host = headers.get(header::HOST).and_then(|host| host.to_str().ok()).unwrap_or_default();
    let host =
        if host.bytes().all(|byte| byte.is_ascii_alphanumeric() || b".:-[]".contains(&byte)) { host } else { "" };
    let own = format!("http://{host}/live/{id}/ https://{host}/live/{id}/");
    format!(
        "sandbox allow-scripts allow-forms allow-modals; default-src {own} data: blob: 'unsafe-inline' 'unsafe-eval'; \
         form-action {own}; frame-ancestors 'self'"
    )
}

fn ended() -> std::io::Error {
    problem(ErrorKind::NotFound, "This preview has ended. Open the file again.")
}

fn encoded(path: &str) -> String {
    let safe = |byte: u8| byte.is_ascii_alphanumeric() || b"/-_.~".contains(&byte);
    path.bytes().map(|byte| if safe(byte) { char::from(byte).into() } else { format!("%{byte:02X}") }).collect()
}

fn kind_of(path: &str) -> &'static str {
    let ending = path.rsplit_once('.').map_or(String::new(), |(_, ending)| ending.to_ascii_lowercase());
    match ending.as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" | "map" | "webmanifest" => "application/json",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "wasm" => "application/wasm",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "xml" => "application/xml",
        _ => viewable(path).unwrap_or("text/plain; charset=utf-8"),
    }
}

/// Adds the bridge right after the doctype, so it runs before the page's own scripts.
fn prepared(text: &str) -> String {
    let start = text.len() - text.trim_start_matches(['\u{feff}', ' ', '\t', '\r', '\n']).len();
    let doctype = text[start..].get(..9).is_some_and(|word| word.eq_ignore_ascii_case("<!doctype"));
    let after = if doctype { text[start..].find('>').map_or(start, |end| start + end + 1) } else { start };
    let (before, rest) = text.split_at(after);
    format!("{before}<script>{BRIDGE}</script>{}", with_readable_errors(rest))
}

/// To the preview, its own scripts come from another origin, and browsers then hide what went wrong in them. Asking
/// for them with `crossorigin` brings back the message and the line.
fn with_readable_errors(text: &str) -> String {
    let lower = text.to_ascii_lowercase();
    let mut out = String::with_capacity(text.len());
    let mut done = 0;
    for (at, tag) in lower.match_indices("<script") {
        let rest = &lower[at + tag.len()..];
        let attributes = &rest[..rest.find('>').unwrap_or(0)];
        let source = attributes.split_once("src=").map(|(_, value)| value.trim_start_matches(['"', '\'']));
        let own = source.is_some_and(|source| !source.starts_with("//") && !source.starts_with("http"));
        if own && attributes.starts_with(char::is_whitespace) && !attributes.contains("crossorigin") {
            out.push_str(&text[done..at + tag.len()]);
            out.push_str(" crossorigin");
            done = at + tag.len();
        }
    }
    out + &text[done..]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_gets_the_bridge_first_and_keeps_its_doctype() {
        let page = prepared(
            "\n<!DOCTYPE html>\n<html><script src=\"a.js\"></script><script src='https://x.org/b.js'></script>",
        );
        assert!(page.starts_with("\n<!DOCTYPE html><script>"), "{page}");
        assert!(page.contains("<script crossorigin src=\"a.js\">"), "{page}");
        assert!(page.contains("<script src='https://x.org/b.js'>"), "{page}");
        assert!(prepared("<p>é").ends_with("</script><p>é"));
        assert_eq!(encoded("a b/ü.html"), "a%20b/%C3%BC.html");
    }
}
