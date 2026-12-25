//! The connected GitHub account. Its token stays in the data folder and is sent to github.com only.

use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

use serde::{Deserialize, Serialize, de::DeserializeOwned};

use crate::{
    problem::{problem, refuse},
    visitor::write_whole,
};

pub struct GitHub {
    path: PathBuf,
    owner: Mutex<Option<Owner>>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Owner {
    pub login: String,
    name: Option<String>,
    id: u64,
    #[serde(default)]
    token: String,
}

#[derive(Serialize, Deserialize)]
pub struct Project {
    full_name: String,
    clone_url: String,
    private: bool,
}

impl Owner {
    /// The address GitHub gives everyone who keeps their real one private.
    pub fn email(&self) -> String {
        format!("{}+{}@users.noreply.github.com", self.id, self.login)
    }

    pub fn display_name(&self) -> &str {
        self.name.as_deref().filter(|name| !name.is_empty()).unwrap_or(&self.login)
    }

    /// The token in the form of a basic sign-in.
    pub fn basic(&self) -> String {
        base64(format!("x-access-token:{}", self.token).as_bytes())
    }

    #[cfg(test)]
    pub fn test() -> Self {
        Self { login: "tester".into(), name: None, id: 1, token: "t".into() }
    }
}

impl GitHub {
    pub fn open(folder: &Path) -> Self {
        let path = folder.join("github.json");
        let owner = fs::read(&path).ok().and_then(|text| serde_json::from_slice(&text).ok());
        Self { path, owner: Mutex::new(owner) }
    }

    pub fn owner(&self) -> Option<Owner> {
        self.owner.lock().unwrap().clone()
    }

    pub fn connect(&self, token: &str) -> io::Result<()> {
        let token = token.trim();
        if token.is_empty() || !token.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_') {
            return Err(refuse("That doesn't look like a GitHub token. It starts with github_pat_ or ghp_."));
        }
        let owner = Owner { token: token.into(), ..ask("/user", token)? };
        write_whole(&self.path, &serde_json::to_vec(&owner)?)?;
        *self.owner.lock().unwrap() = Some(owner);
        Ok(())
    }

    pub fn disconnect(&self) -> io::Result<()> {
        *self.owner.lock().unwrap() = None;
        match fs::remove_file(&self.path) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }

    /// The projects the account may use, last changed first.
    pub fn projects(&self) -> io::Result<Vec<Project>> {
        let owner = self.owner().ok_or_else(|| refuse("Connect your GitHub account first."))?;
        ask("/user/repos?sort=pushed&per_page=100", &owner.token)
    }
}

fn ask<T: DeserializeOwned>(what: &str, token: &str) -> io::Result<T> {
    let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(20))).build().into();
    let request = agent
        .get(format!("https://api.github.com{what}"))
        .header("Authorization", format!("Bearer {token}"))
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", concat!("SilentFiles/", env!("CARGO_PKG_VERSION")));
    let mut response = request.call().map_err(|e| match e {
        ureq::Error::StatusCode(401) => refuse("GitHub doesn't accept this token. Make a new one, then try again."),
        ureq::Error::StatusCode(code) => refuse(format!("GitHub answered with error {code}. Try again later.")),
        e => problem(io::ErrorKind::Other, format!("GitHub can't be reached: {e}.")),
    })?;
    response
        .body_mut()
        .read_json()
        .map_err(|e| problem(io::ErrorKind::Other, format!("GitHub's answer can't be read: {e}.")))
}

fn base64(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut text = String::new();
    for part in bytes.chunks(3) {
        let number = part.iter().fold(0, |value, byte| value << 8 | usize::from(*byte)) << (8 * (3 - part.len()));
        for place in 0..4 {
            text.push(if place <= part.len() { char::from(LETTERS[number >> (18 - 6 * place) & 63]) } else { '=' });
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_the_standard() {
        for (text, expected) in [("", ""), ("f", "Zg=="), ("fo", "Zm8="), ("foo", "Zm9v"), ("foobar", "Zm9vYmFy")] {
            assert_eq!(base64(text.as_bytes()), expected);
        }
    }

    #[test]
    fn a_token_is_checked_before_it_is_sent() {
        let folder = tempfile::tempdir().unwrap();
        let github = GitHub::open(folder.path());
        for bad in ["", "two words", "a\r\nX-Evil: 1"] {
            assert!(github.connect(bad).unwrap_err().to_string().contains("doesn't look like"));
        }
        assert!(github.owner().is_none() && github.projects().is_err());
        github.disconnect().unwrap();
    }
}
