//! Startup only: settings, listener, shutdown.

mod activity;
mod archive;
mod auth;
mod disk;
mod git;
mod github;
mod keys;
mod labels;
mod photos;
mod problem;
mod remote;
mod setup;
mod shares;
mod stills;
mod storage;
mod trash;
mod updates;
mod versions;
mod visitor;
mod web;

use std::{
    env,
    error::Error,
    fs,
    io::IsTerminal,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};

use tokio::{net::TcpListener, sync::oneshot, time::sleep};
use tracing_subscriber::EnvFilter;

const HELP: &str = "\
Usage: silentfiles [FOLDER]
       silentfiles --reset-sign-in [FOLDER]
       silentfiles --setup-code [FOLDER]

Serves FOLDER (default: the current folder) as a file manager in your browser.

--reset-sign-in forgets the password, two-step sign-in, passkeys and devices, for when you are locked out.
The next start then makes a new password. Your files stay as they are.

--setup-code prints a new code for the first setup of a SilentFiles that runs already.
--open opens the page in your browser once SilentFiles is ready.

Settings (environment variables):
  SILENTFILES_PASSWORD  Password to sign in, at least 12 characters.
                        Without it, the first start makes one and prints it.
                        A password chosen in the settings page wins over this one.
  SILENTFILES_SETUP     The first start in a terminal opens a setup page and prints a code for it. Set to no to get
                        a printed password, to yes for the page also without a terminal, or to the address
                        of your proxy, such as https://files.example.com, to allow the setup there
  SILENTFILES_ADDR      Address to listen on (default: 127.0.0.1:8097)
  SILENTFILES_PROXY     Set to yes behind a reverse proxy on another computer or in Docker, or to
                        cloudflare behind Cloudflare, so that the access list shows real addresses
  SILENTFILES_UPDATES   Set to no to turn the search for updates off
  SILENTFILES_DATA      Folder for what SilentFiles remembers, such as the activity list
                        (default: a folder in your user profile)";

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let mut arguments = env::args().skip(1).peekable();
    let (mut reset, mut code, mut open) = (false, false, false);
    while let Some(option) =
        arguments.next_if(|it| matches!(it.as_str(), "--reset-sign-in" | "--setup-code" | "--open"))
    {
        match option.as_str() {
            "--reset-sign-in" => reset = true,
            "--setup-code" => code = true,
            _ => open = true,
        }
    }
    let folder = arguments.next().unwrap_or_else(|| ".".into());
    if let "-h" | "--help" = folder.as_str() {
        println!("{HELP}");
        return Ok(());
    }
    if let "-V" | "--version" = folder.as_str() {
        println!("silentfiles {}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    // For GitHub and the country list. It fails only when it is already there.
    let _ = remote::crypto().install_default();
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();

    let storage = storage::Storage::open(Path::new(&folder)).map_err(|e| format!("cannot open {folder}: {e}"))?;
    let data = data_folder(Path::new(&folder))?;
    let data_problem = |e| format!("cannot use {}: {e}", data.display());
    if reset {
        auth::Auth::reset(&data).map_err(data_problem)?;
        println!("The sign-in was reset. Restart SilentFiles to get a new password.");
        return Ok(());
    }
    if code {
        println!("Your setup code: {}", setup::issue_again(&data).map_err(|e| e.to_string())?);
        println!("It works once, for 15 minutes.");
        return Ok(());
    }
    let chosen = env::var("SILENTFILES_PASSWORD").ok();
    if chosen.as_ref().is_some_and(|password| password.chars().count() < auth::SHORTEST_PASSWORD) {
        return Err(format!("SILENTFILES_PASSWORD needs at least {} characters", auth::SHORTEST_PASSWORD).into());
    }
    let proxy = visitor::Proxy::from_setting(env::var("SILENTFILES_PROXY").ok().as_deref())?;
    let addr = env::var("SILENTFILES_ADDR").unwrap_or_else(|_| "127.0.0.1:8097".into());
    let page = SetupPage::from_setting(env::var("SILENTFILES_SETUP").ok().as_deref())?;
    let listener = TcpListener::bind(&addr).await.map_err(|e| match e.kind() {
        std::io::ErrorKind::AddrInUse => {
            format!("{addr} is in use by another program. Choose another port: SILENTFILES_ADDR=127.0.0.1:8098 silentfiles {folder}")
        }
        _ => format!("cannot listen on {addr}: {e}"),
    })?;

    let terminal = std::io::stdout().is_terminal();
    let wanted = page.wanted.unwrap_or(terminal);
    let setting_up = setup::begins(&data, wanted, chosen.is_some()).map_err(data_problem)?;
    let (auth, made) = if setting_up {
        (auth::Auth::waiting(&data), None)
    } else {
        auth::Auth::open(&data, chosen.as_deref()).map_err(data_problem)?
    };
    let setup = setup::Setup::new(&data, Path::new(&folder), page.origin.clone());
    let activity = activity::Activity::open(&data).map_err(data_problem)?;
    let git = git::Git::new(Path::new(&folder), &data).map_err(data_problem)?;
    let servers = remote::Servers::open(&data, tokio::runtime::Handle::current()).map_err(data_problem)?;
    let storage = storage.hide(&data).map_err(data_problem)?;
    let disk = disk::Disk::new(storage, servers, &data).map_err(data_problem)?;
    let app = web::router(disk, git, auth, setup, activity.clone(), &data, proxy).map_err(data_problem)?;
    let address = listener.local_addr()?;
    let code = if setting_up { Some(setup::issue(&data).map_err(data_problem)?) } else { None };
    println!("SilentFiles is ready: http://{address}");
    if let Some(code) = code {
        say_setup(address, page.origin.as_deref(), &folder, terminal.then_some(&code));
    }
    if open {
        open_browser(address, setting_up);
    }
    if let Some(password) = made {
        println!("Your password: {password}");
        println!("It is shown only this once. You can change it in the settings.");
    }
    let (stopping, stopped) = oneshot::channel();
    let signal = async {
        shutdown().await;
        let _ = stopping.send(());
    };
    tokio::select! {
        done = axum::serve(listener, app.into_make_service_with_connect_info::<std::net::SocketAddr>()).with_graceful_shutdown(signal) => done?,
        // A download that never ends must not keep the program alive.
        () = async { let _ = stopped.await; sleep(Duration::from_secs(8)).await } => {}
    }
    // Leaving `main` waits for work in progress, so it is told to stop and to remove what it had made.
    activity.stop_all();
    Ok(())
}

/// What SILENTFILES_SETUP says.
struct SetupPage {
    wanted: Option<bool>,
    origin: Option<String>,
}

impl SetupPage {
    fn from_setting(setting: Option<&str>) -> Result<Self, String> {
        let page = |wanted, origin| Ok(Self { wanted, origin });
        match setting.map(str::trim) {
            None | Some("") => page(None, None),
            Some("no") => page(Some(false), None),
            Some("yes") => page(Some(true), None),
            Some(address) => match url::Url::parse(address) {
                Ok(url) if url.scheme() == "https" => page(Some(true), Some(url.origin().ascii_serialization())),
                _ => Err("SILENTFILES_SETUP takes no, yes, or an address that starts with https://".into()),
            },
        }
    }
}

/// Where this computer itself reaches the server. "All addresses" is none that a browser can open.
fn from_here(mut address: SocketAddr) -> SocketAddr {
    match address.ip() {
        IpAddr::V4(ip) if ip.is_unspecified() => address.set_ip(Ipv4Addr::LOCALHOST.into()),
        IpAddr::V6(ip) if ip.is_unspecified() => address.set_ip(Ipv6Addr::LOCALHOST.into()),
        _ => {}
    }
    address
}

/// `code` is there only for a terminal: services write what they print into a log.
fn say_setup(address: SocketAddr, origin: Option<&str>, folder: &str, code: Option<&String>) {
    let (here, port) = (from_here(address), address.port());
    println!();
    println!("Set it up here:  {}/setup", origin.map_or(format!("http://{here}"), Into::into));
    let Some(code) = code else {
        println!("For the code, run this in a terminal:  silentfiles --setup-code {folder}");
        return;
    };
    println!("Your setup code: {code}");
    println!("It works once, for 15 minutes. For a new one: silentfiles --setup-code {folder}");
    if let Some(server) = env::var("SSH_CONNECTION").ok().and_then(|it| it.split(' ').nth(2).map(str::to_owned)) {
        let user = env::var("USER").unwrap_or_else(|_| "user".into());
        let there = if port < 10_000 { port + 10_000 } else { port };
        println!();
        println!("From another computer, run this there, then open http://127.0.0.1:{there}/setup");
        println!("  ssh -N -L {there}:{here} {user}@{server}");
    }
    println!();
}

/// Only for somebody who sits at this computer. Without a browser the printed address is enough.
fn open_browser(address: SocketAddr, setting_up: bool) {
    let screen =
        !cfg!(target_os = "linux") || env::var_os("DISPLAY").is_some() || env::var_os("WAYLAND_DISPLAY").is_some();
    if !screen || env::var_os("SSH_CONNECTION").is_some() {
        return;
    }
    // Passkeys need a name, not a number.
    let page = format!("http://localhost:{}/{}", address.port(), if setting_up { "setup" } else { "" });
    let mut opener = if cfg!(windows) {
        let mut explorer = Command::new("explorer");
        explorer.arg(page);
        explorer
    } else {
        let mut opener = Command::new(if cfg!(target_os = "macos") { "open" } else { "xdg-open" });
        opener.arg(page);
        opener
    };
    let _ = opener.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
}

/// Every served folder gets its own data folder, which only this user can read.
fn data_folder(served: &Path) -> Result<PathBuf, Box<dyn Error>> {
    let data = if let Some(chosen) = env::var_os("SILENTFILES_DATA") {
        PathBuf::from(chosen)
    } else {
        let profile = |name: &str| env::var_os(name).filter(|value| !value.is_empty()).map(PathBuf::from);
        let base = if cfg!(windows) {
            profile("LOCALAPPDATA")
        } else {
            profile("XDG_STATE_HOME").or_else(|| Some(profile("HOME")?.join(".local/state")))
        };
        let base = base.ok_or("no user profile found: set SILENTFILES_DATA to a folder for SilentFiles to use")?;
        let served = served.canonicalize()?.to_string_lossy().into_owned();
        let name: String = served.chars().map(|c| if c.is_alphanumeric() { c } else { '-' }).collect();
        base.join("silentfiles").join(name.trim_matches('-'))
    };
    fs::create_dir_all(&data).map_err(|e| format!("cannot create {}: {e}", data.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&data, fs::Permissions::from_mode(0o700))?;
    }
    Ok(data)
}

async fn shutdown() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut term = signal(SignalKind::terminate()).expect("SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_setup_address_is_one_that_answers() {
        for (listens, here) in [
            ("127.0.0.1:8097", "127.0.0.1:8097"),
            ("0.0.0.0:80", "127.0.0.1:80"),
            ("[::1]:8097", "[::1]:8097"),
            ("[::]:8097", "[::1]:8097"),
            ("192.168.1.5:8097", "192.168.1.5:8097"),
        ] {
            assert_eq!(from_here(listens.parse().unwrap()).to_string(), here);
        }
    }
}
