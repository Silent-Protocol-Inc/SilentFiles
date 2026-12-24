//! Who is asking: address, country and device. Also the list of sign-ins.

use std::{
    collections::VecDeque,
    fs::{self, OpenOptions},
    io::{self, Read, Write},
    net::{IpAddr, SocketAddr},
    path::{Path, PathBuf},
    sync::{
        Mutex, RwLock,
        atomic::{AtomicUsize, Ordering::Relaxed},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::http::{HeaderMap, header};
use serde::{Deserialize, Serialize};

use crate::problem::{problem, refuse};

const KEPT: usize = 1000;
const COUNTRIES: &str = "countries.mmdb";
/// The country list is about 8 MB; anything much larger is something else.
const MAX_COUNTRIES: u64 = 64 * 1024 * 1024;

#[derive(Clone, Default, Debug, PartialEq, Serialize, Deserialize)]
pub struct Visitor {
    pub address: String,
    pub place: String,
    pub device: String,
}

tokio::task_local! {
    /// Set for every request, so whatever is written down also says who did it.
    pub static VISITOR: Visitor;
}

pub fn current() -> Visitor {
    VISITOR.try_with(Clone::clone).unwrap_or_default()
}

/// Which program passes requests on, and so whose word counts for the address.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Proxy {
    /// Trusts the header only when the request comes from this computer.
    Local,
    Any,
    Cloudflare,
}

impl Proxy {
    pub fn from_setting(value: Option<&str>) -> Result<Self, String> {
        match value {
            None | Some("") => Ok(Self::Local),
            Some("yes") => Ok(Self::Any),
            Some("cloudflare") => Ok(Self::Cloudflare),
            Some(other) => Err(format!("SILENTFILES_PROXY is “{other}”, but only “yes” and “cloudflare” exist")),
        }
    }

    pub fn address(self, peer: SocketAddr, headers: &HeaderMap) -> IpAddr {
        let peer = peer.ip().to_canonical();
        let read = |name: &str| headers.get(name)?.to_str().ok()?.rsplit(',').next()?.trim().parse::<IpAddr>().ok();
        let told = match self {
            Self::Local if !peer.is_loopback() => None,
            // Every proxy adds the address it saw at the end, so earlier ones may be invented by the visitor.
            Self::Local | Self::Any => read("x-forwarded-for"),
            Self::Cloudflare => read("cf-connecting-ip"),
        };
        told.unwrap_or(peer).to_canonical()
    }
}

/// Finds countries in a list on this disk. No address is ever sent anywhere.
pub struct Places {
    folder: PathBuf,
    list: RwLock<Option<maxminddb::Reader<Vec<u8>>>>,
}

impl Places {
    pub fn open(folder: &Path) -> Self {
        let list = maxminddb::Reader::open_readfile(folder.join(COUNTRIES)).ok();
        Self { folder: folder.into(), list: RwLock::new(list) }
    }

    pub fn are_known(&self) -> bool {
        self.list.read().unwrap().is_some()
    }

    pub fn find(&self, address: IpAddr) -> String {
        if address.is_loopback() {
            return "This computer".into();
        }
        let local = match address {
            IpAddr::V4(v4) => {
                v4.is_private() || v4.is_link_local() || (v4.octets()[0] == 100 && v4.octets()[1] & 0xC0 == 64)
            }
            IpAddr::V6(v6) => v6.is_unique_local() || v6.is_unicast_link_local(),
        };
        if local {
            return "Your network".into();
        }
        let list = self.list.read().unwrap();
        let name = list.as_ref().and_then(|list| {
            let country = list.lookup(address).ok()?.decode::<maxminddb::geoip2::Country>().ok()??;
            country.country.names.english.map(str::to_owned)
        });
        name.unwrap_or_default()
    }

    /// Fetches this month's free country list.
    pub fn install(&self) -> io::Result<()> {
        let now = time::OffsetDateTime::now_utc();
        // On the first days of a month its list may not be out yet.
        let before = now - time::Duration::days(20);
        let mut result = Err(refuse("No list was found."));
        for date in [now, before] {
            result = self.fetch(&format!("{}-{:02}", date.year(), u8::from(date.month())));
            if result.is_ok() {
                break;
            }
        }
        result
    }

    fn fetch(&self, month: &str) -> io::Result<()> {
        let url = format!("https://download.db-ip.com/free/dbip-country-lite-{month}.mmdb.gz");
        let agent: ureq::Agent =
            ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(60))).build().into();
        let failed =
            |e| problem(io::ErrorKind::Other, format!("The country list could not be downloaded from db-ip.com: {e}."));
        let mut response = agent.get(&url).call().map_err(failed)?;
        let mut list = Vec::new();
        flate2::read::GzDecoder::new(response.body_mut().as_reader()).take(MAX_COUNTRIES).read_to_end(&mut list)?;
        let reader = maxminddb::Reader::from_source(list.clone())
            .map_err(|e| refuse(format!("The downloaded country list can't be read: {e}.")))?;
        write_whole(&self.folder.join(COUNTRIES), &list)?;
        *self.list.write().unwrap() = Some(reader);
        Ok(())
    }
}

/// "Firefox on Windows". Only for people to recognise their own devices; anyone can send any text here.
pub fn device(headers: &HeaderMap) -> String {
    let agent = headers.get(header::USER_AGENT).and_then(|value| value.to_str().ok()).unwrap_or_default();
    let find =
        |names: &[(&str, &'static str)]| names.iter().find(|(mark, _)| agent.contains(mark)).map(|(_, name)| *name);
    let system = find(&[
        ("iPhone", "iPhone"),
        ("iPad", "iPad"),
        ("Android", "Android"),
        ("Windows", "Windows"),
        ("Mac OS X", "Mac"),
        ("CrOS", "ChromeOS"),
        ("Linux", "Linux"),
    ]);
    // Most browsers also name the ones they descend from, so the order matters.
    let browser = find(&[
        ("Edg", "Edge"),
        ("OPR/", "Opera"),
        ("SamsungBrowser", "Samsung Internet"),
        ("Firefox", "Firefox"),
        ("FxiOS", "Firefox"),
        ("CriOS", "Chrome"),
        ("Chrome", "Chrome"),
        ("Safari", "Safari"),
    ]);
    match (browser, system) {
        (Some(browser), Some(system)) => format!("{browser} on {system}"),
        (Some(only), None) | (None, Some(only)) => only.into(),
        (None, None) => "Unknown device".into(),
    }
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs()
}

/// Replaces a file in one step, readable only by this user.
pub fn write_whole(path: &Path, content: &[u8]) -> io::Result<()> {
    let temp = path.with_extension("new");
    let mut options = OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&temp)?;
    file.write_all(content)?;
    file.sync_all()?;
    drop(file);
    fs::rename(temp, path)
}

/// One thing that happened at the door.
#[derive(Clone, Serialize, Deserialize)]
pub struct Access {
    /// Seconds since 1970.
    pub time: u64,
    pub event: String,
    pub allowed: bool,
    #[serde(flatten)]
    pub visitor: Visitor,
}

pub struct AccessLog {
    path: PathBuf,
    entries: Mutex<VecDeque<Access>>,
    lines: AtomicUsize,
}

impl AccessLog {
    pub fn open(folder: &Path) -> io::Result<Self> {
        let path = folder.join("access.jsonl");
        let text = match fs::read_to_string(&path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => String::new(),
            other => other?,
        };
        let mut entries: VecDeque<Access> = text.lines().filter_map(|line| serde_json::from_str(line).ok()).collect();
        entries.drain(..entries.len().saturating_sub(KEPT));
        write_whole(&path, lines_of(&entries).as_bytes())?;
        Ok(Self { path, lines: AtomicUsize::new(entries.len()), entries: Mutex::new(entries) })
    }

    pub fn add(&self, event: &str, allowed: bool) {
        let entry = Access { time: now(), event: event.into(), allowed, visitor: current() };
        let mut entries = self.entries.lock().unwrap();
        // Someone who keeps knocking at a closed door must not push everything else out of the list.
        let is_same = |last: &Access| last.event == entry.event && last.visitor.address == entry.visitor.address;
        if event.starts_with("Blocked") && entries.back().is_some_and(is_same) {
            return;
        }
        let line = serde_json::to_string(&entry).unwrap_or_default() + "\n";
        let written =
            OpenOptions::new().append(true).open(&self.path).and_then(|mut file| file.write_all(line.as_bytes()));
        if let Err(e) = written {
            tracing::error!("cannot write the access list: {e}");
        }
        entries.push_back(entry);
        if entries.len() > KEPT {
            entries.pop_front();
        }
        if self.lines.fetch_add(1, Relaxed) > 10 * KEPT {
            self.lines.store(entries.len(), Relaxed);
            if let Err(e) = write_whole(&self.path, lines_of(&entries).as_bytes()) {
                tracing::error!("cannot shorten the access list: {e}");
            }
        }
    }

    /// Newest first.
    pub fn list(&self) -> Vec<Access> {
        self.entries.lock().unwrap().iter().rev().cloned().collect()
    }
}

fn lines_of(entries: &VecDeque<Access>) -> String {
    entries.iter().map(|entry| serde_json::to_string(entry).unwrap_or_default() + "\n").collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_access_list_stays_short_and_useful() {
        let folder = tempfile::tempdir().unwrap();
        let log = AccessLog::open(folder.path()).unwrap();
        log.add("Signed in with a password", true);
        for _ in 0..2 * KEPT {
            log.add("Blocked for a minute after too many tries", false);
        }
        assert_eq!(log.list().len(), 2);
        for _ in 0..11 * KEPT {
            log.add("Tried to sign in with a wrong password", false);
        }
        let lines = fs::read_to_string(folder.path().join("access.jsonl")).unwrap().lines().count();
        assert!((KEPT..=10 * KEPT + 2).contains(&lines), "{lines} lines");
        assert_eq!(AccessLog::open(folder.path()).unwrap().list().len(), KEPT);
    }

    #[test]
    fn only_a_trusted_proxy_can_name_the_address() {
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", "6.6.6.6, 203.0.113.9".parse().unwrap());
        headers.insert("cf-connecting-ip", "198.51.100.7".parse().unwrap());
        let find = |proxy: Proxy, peer: &str| proxy.address(peer.parse().unwrap(), &headers).to_string();
        assert_eq!(find(Proxy::Local, "192.0.2.1:9"), "192.0.2.1");
        assert_eq!(find(Proxy::Local, "127.0.0.1:9"), "203.0.113.9");
        assert_eq!(find(Proxy::Local, "[::ffff:127.0.0.1]:9"), "203.0.113.9");
        assert_eq!(find(Proxy::Any, "172.17.0.1:9"), "203.0.113.9");
        assert_eq!(find(Proxy::Cloudflare, "172.17.0.1:9"), "198.51.100.7");
    }

    #[test]
    fn devices_have_names_people_know() {
        let name = |agent: &str| device(&HeaderMap::from_iter([(header::USER_AGENT, agent.parse().unwrap())]));
        assert_eq!(name("Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36 Edg/140.0"), "Edge on Windows");
        assert_eq!(
            name("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Version/26.0 Safari/604.1"),
            "Safari on iPhone"
        );
        assert_eq!(name("curl/8"), "Unknown device");
    }
}
