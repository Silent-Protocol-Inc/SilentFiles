//! Startup only: settings, listener, shutdown.

mod activity;
mod archive;
mod auth;
mod disk;
mod git;
mod github;
mod labels;
mod problem;
mod remote;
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
    path::{Path, PathBuf},
    time::Duration,
};

use tokio::{net::TcpListener, sync::oneshot, time::sleep};
use tracing_subscriber::EnvFilter;

const HELP: &str = "\
Usage: silentfiles [FOLDER]
       silentfiles --reset-sign-in [FOLDER]

Serves FOLDER (default: the current folder) as a file manager in your browser.

--reset-sign-in forgets the password, two-step sign-in, passkeys and devices, for when you are locked out.
The next start then makes a new password. Your files stay as they are.

Settings (environment variables):
  SILENTFILES_PASSWORD  Password to sign in, at least 12 characters.
                        Without it, the first start makes one and prints it.
                        A password chosen in the settings page wins over this one.
  SILENTFILES_ADDR      Address to listen on (default: 127.0.0.1:8097)
  SILENTFILES_PROXY     Set to yes behind a reverse proxy on another computer or in Docker, or to
                        cloudflare behind Cloudflare, so that the access list shows real addresses
  SILENTFILES_UPDATES   Set to no to turn the search for updates off
  SILENTFILES_DATA      Folder for what SilentFiles remembers, such as the activity list
                        (default: a folder in your user profile)";

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let mut arguments = env::args().skip(1).peekable();
    let reset = arguments.next_if(|argument| argument == "--reset-sign-in").is_some();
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
    let chosen = env::var("SILENTFILES_PASSWORD").ok();
    if chosen.as_ref().is_some_and(|password| password.chars().count() < auth::SHORTEST_PASSWORD) {
        return Err(format!("SILENTFILES_PASSWORD needs at least {} characters", auth::SHORTEST_PASSWORD).into());
    }
    let proxy = visitor::Proxy::from_setting(env::var("SILENTFILES_PROXY").ok().as_deref())?;
    let addr = env::var("SILENTFILES_ADDR").unwrap_or_else(|_| "127.0.0.1:8097".into());
    let listener = TcpListener::bind(&addr).await.map_err(|e| format!("cannot listen on {addr}: {e}"))?;

    let (auth, made) = auth::Auth::open(&data, chosen.as_deref()).map_err(data_problem)?;
    let activity = activity::Activity::open(&data).map_err(data_problem)?;
    let git = git::Git::new(Path::new(&folder), &data).map_err(data_problem)?;
    let servers = remote::Servers::open(&data, tokio::runtime::Handle::current()).map_err(data_problem)?;
    let storage = storage.hide(&data).map_err(data_problem)?;
    let disk = disk::Disk::new(storage, servers, &data).map_err(data_problem)?;
    let app = web::router(disk, git, auth, activity.clone(), &data, proxy).map_err(data_problem)?;
    println!("SilentFiles is ready: http://{}", listener.local_addr()?);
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
