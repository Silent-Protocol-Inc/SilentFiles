//! Looks for a newer SilentFiles and puts it in the place of this one. Both only when the owner asks: nothing is ever sent
//! or fetched on its own.

use std::{
    env, fs,
    io::{self, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

use serde::{Deserialize, Serialize};

use crate::{
    activity::Progress,
    auth::hex,
    problem::{problem, refuse},
};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const LATEST: &str = "https://api.github.com/repos/Silent-Protocol-Inc/SilentFiles/releases/latest";
const INSTALL: &str = "https://github.com/Silent-Protocol-Inc/SilentFiles/releases/latest/download/install";
/// Many times what the program needs, so that a wrong download can't fill the disk.
const LARGEST: u64 = 300_000_000;

/// What GitHub says about a release. Other places that offer updates answer the same way.
#[derive(Deserialize)]
struct Release {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    published_at: Option<String>,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    size: u64,
}

#[derive(Serialize)]
pub struct Found {
    version: String,
    newer: bool,
    page: String,
    notes: String,
    published: Option<String>,
}

#[derive(Serialize)]
pub struct About {
    version: &'static str,
    system: String,
    /// Whether SilentFiles may replace itself here.
    can_update: bool,
    /// What to run instead where it may not.
    command: String,
    /// The administrator turned the search for updates off.
    off: bool,
}

/// Where updates come from: an address that answers like GitHub, or `None` when it is turned off.
fn source() -> Option<String> {
    match env::var("SILENTFILES_UPDATES") {
        Ok(chosen) if chosen == "no" => None,
        Ok(chosen) if !chosen.is_empty() => Some(chosen),
        _ => Some(LATEST.into()),
    }
}

/// The package made for this kind of computer. A running program can't be replaced on Windows.
fn package() -> Option<String> {
    let system = match env::consts::OS {
        "linux" => "unknown-linux-musl",
        "macos" => "apple-darwin",
        "android" => "linux-android",
        _ => return None,
    };
    Some(format!("silentfiles-{}-{system}.tar.gz", env::consts::ARCH))
}

fn in_docker() -> bool {
    Path::new("/.dockerenv").exists()
}

/// This program, when its folder can be written to. In the Docker image it can't: there the whole image is replaced.
fn replaceable() -> Option<PathBuf> {
    let program = env::current_exe().ok()?;
    let folder = program.parent()?;
    let open = tempfile_in(folder).is_ok_and(|place| fs::remove_file(place).is_ok());
    (package().is_some() && open).then_some(program)
}

fn tempfile_in(folder: &Path) -> io::Result<PathBuf> {
    let place = folder.join(format!(".silentfiles-{}.new", crate::auth::random_hex(8)));
    fs::OpenOptions::new().write(true).create_new(true).open(&place)?;
    Ok(place)
}

pub fn about() -> About {
    let command = if in_docker() {
        "docker compose pull && docker compose up -d".into()
    } else if cfg!(windows) {
        format!("irm {INSTALL}.ps1 | iex")
    } else {
        format!("curl -fsSL {INSTALL}.sh | sh")
    };
    About {
        version: VERSION,
        system: format!("{} on {}", env::consts::ARCH, env::consts::OS),
        can_update: replaceable().is_some(),
        command,
        off: source().is_none(),
    }
}

fn get(address: &str) -> io::Result<ureq::Body> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(10)))
        .timeout_recv_response(Some(Duration::from_secs(20)))
        .timeout_global(Some(Duration::from_secs(600)))
        .build()
        .into();
    let answer = agent.get(address).header("User-Agent", concat!("SilentFiles/", env!("CARGO_PKG_VERSION"))).call();
    answer.map(ureq::http::Response::into_body).map_err(|e| match e {
        ureq::Error::StatusCode(404) => problem(io::ErrorKind::NotFound, "No version is published yet."),
        ureq::Error::StatusCode(403 | 429) => {
            refuse("GitHub was asked too often from this network. Try again in an hour.")
        }
        ureq::Error::StatusCode(code) => refuse(format!("The server with the updates answered with error {code}.")),
        e => problem(io::ErrorKind::Other, format!("The server with the updates can't be reached: {e}.")),
    })
}

fn latest() -> io::Result<Release> {
    let source = source().ok_or_else(|| refuse("The search for updates is turned off on this server."))?;
    get(&source)?.read_json().map_err(|e| refuse(format!("The answer about updates can't be read: {e}.")))
}

/// 1.10.0 is newer than 1.9.2. Anything that is no plain version is never newer.
fn is_newer(version: &str, than: &str) -> bool {
    let parts = |text: &str| {
        let parts: Option<Vec<u64>> = text.split('.').map(|part| part.parse().ok()).collect();
        parts.filter(|parts| parts.len() == 3)
    };
    matches!((parts(version), parts(than)), (Some(version), Some(than)) if version > than)
}

pub fn look() -> io::Result<Found> {
    let release = latest()?;
    let version = release.tag_name.trim_start_matches('v').to_owned();
    Ok(Found {
        newer: is_newer(&version, VERSION),
        version,
        page: Some(release.html_url).filter(|page| page.starts_with("https://")).unwrap_or_default(),
        notes: release.body.unwrap_or_default().chars().take(4000).collect(),
        published: release.published_at,
    })
}

/// Fetches the newest version, checks it, and puts it where this program is. The old one stays beside it. Returns the
/// program to start.
pub fn install(progress: &Progress) -> io::Result<PathBuf> {
    let program = replaceable().ok_or_else(|| refuse("SilentFiles may not replace itself here."))?;
    let release = latest()?;
    let version = release.tag_name.trim_start_matches('v');
    if !is_newer(version, VERSION) {
        return Err(refuse(format!("SilentFiles {VERSION} is the newest version.")));
    }
    let asset = |name: &str| {
        let found = release.assets.iter().find(|asset| asset.name == name);
        found.ok_or_else(|| refuse(format!("SilentFiles {version} has no {name}.")))
    };
    let package = package().ok_or_else(|| refuse("There is no package for this kind of computer."))?;
    let archive = asset(&package)?;
    progress.expect(archive.size);
    let sums = get(&asset("SHA256SUMS")?.browser_download_url)?;
    let sums = sums.into_with_config().limit(100_000).read_to_string().map_err(io::Error::other)?;

    let mut packed = Vec::new();
    let mut body = get(&archive.browser_download_url)?.into_reader().take(LARGEST);
    progress.copy(&mut body, &mut packed)?;
    check(&packed, &package, &sums)?;

    let folder = program.parent().unwrap_or(Path::new("."));
    let place = tempfile_in(folder)?;
    let done = unpack(&packed, &place).and_then(|()| try_out(&place, version)).and_then(|()| {
        // Kept, so that the way back is one command.
        fs::copy(&program, program.with_extension("previous"))?;
        fs::rename(&place, &program)
    });
    if done.is_err() {
        let _ = fs::remove_file(&place);
    }
    done.map(|()| program)
}

fn check(packed: &[u8], name: &str, sums: &str) -> io::Result<()> {
    let wanted = sums.lines().find_map(|line| {
        let (sum, file) = line.split_once(char::is_whitespace)?;
        (file.trim_start_matches([' ', '*']) == name).then_some(sum)
    });
    let found = hex(ring::digest::digest(&ring::digest::SHA256, packed).as_ref());
    if wanted.is_some_and(|wanted| wanted.eq_ignore_ascii_case(&found)) {
        Ok(())
    } else {
        Err(refuse("The download is damaged or was changed: its checksum is wrong. Nothing was installed."))
    }
}

fn unpack(packed: &[u8], place: &Path) -> io::Result<()> {
    let mut archive = tar::Archive::new(BufReader::new(flate2::read::GzDecoder::new(packed)));
    for entry in archive.entries()? {
        let entry = entry?;
        if entry.path()?.as_os_str() == "silentfiles" && entry.header().entry_type().is_file() {
            let mut file = fs::File::create(place)?;
            io::copy(&mut entry.take(LARGEST), &mut file)?;
            #[cfg(unix)]
            file.set_permissions(std::os::unix::fs::PermissionsExt::from_mode(0o755))?;
            file.flush()?;
            return file.sync_all();
        }
    }
    Err(refuse("The package holds no program. Nothing was installed."))
}

/// A program that does not start here, for whatever reason, never replaces one that does.
fn try_out(place: &Path, version: &str) -> io::Result<()> {
    let said = Command::new(place).arg("--version").output();
    if said.is_ok_and(|said| String::from_utf8_lossy(&said.stdout).trim() == format!("silentfiles {version}")) {
        Ok(())
    } else {
        Err(refuse("The new version doesn't start on this computer. Nothing was changed."))
    }
}

/// Turns this process into the new program. The number of the process stays, so what started it notices nothing.
pub fn restart(program: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let problem = Command::new(program).args(env::args_os().skip(1)).exec();
        tracing::error!("cannot start {}: {problem}. Restart SilentFiles by hand.", program.display());
    }
    #[cfg(not(unix))]
    let _ = program;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_higher_version_is_newer() {
        for (version, than, newer) in [
            ("1.0.1", "1.0.0", true),
            ("1.10.0", "1.9.9", true),
            ("1.0.0", "1.0.0", false),
            ("0.9.9", "1.0.0", false),
            ("2.0.0-beta.1", "1.0.0", false),
            ("latest", "1.0.0", false),
            ("2", "1.0.0", false),
        ] {
            assert_eq!(is_newer(version, than), newer, "{version}");
        }
    }

    #[test]
    fn a_changed_download_is_refused() {
        let sum = hex(ring::digest::digest(&ring::digest::SHA256, b"program").as_ref());
        let sums = format!("{}  other.tar.gz\n{sum}  one.tar.gz\n{sum} *two.tar.gz\n", "0".repeat(64));
        assert!(check(b"program", "one.tar.gz", &sums).is_ok() && check(b"program", "two.tar.gz", &sums).is_ok());
        assert!(check(b"programs", "one.tar.gz", &sums).is_err());
        assert!(check(b"program", "other.tar.gz", &sums).is_err());
        assert!(check(b"program", "none.tar.gz", &sums).is_err());
    }
}
