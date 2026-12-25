//! Git repositories inside the served folder, through the `git` program of this computer.
//!
//! A repository can carry settings that run programs, and it may have arrived in an archive from anywhere. So nothing
//! runs in a repository whose own settings go beyond a list of harmless ones, and hooks never run.

use std::{
    fs, io,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};

use crate::{
    activity::Progress,
    github::Owner,
    problem::{problem, refuse},
};

const MAX_OUTPUT: u64 = 2 * 1024 * 1024;
/// A list of files that is cut off could hide something, so this is the most that is read of one.
const MAX_INDEX: u64 = 256 * 1024 * 1024;
const PATIENCE: Duration = Duration::from_secs(60);
const COMMITS: &str = "-n60";
/// Settings a repository may have. Names in between, such as those of remotes, are cut out before looking here.
const HARMLESS: &[&str] = &[
    "branch.description",
    "branch.merge",
    "branch.rebase",
    "branch.remote",
    "commit.gpgsign",
    "core.autocrlf",
    "core.bare",
    "core.eol",
    "core.filemode",
    "core.ignorecase",
    "core.logallrefupdates",
    "core.precomposeunicode",
    "core.repositoryformatversion",
    "core.safecrlf",
    "core.symlinks",
    "extensions.objectformat",
    "init.defaultbranch",
    "pull.ff",
    "pull.rebase",
    "push.autosetupremote",
    "push.default",
    "remote.fetch",
    "remote.prune",
    "remote.pushurl",
    "remote.tagopt",
    "remote.url",
    "submodule.active",
    "submodule.url",
    "user.email",
    "user.name",
];

pub struct Git {
    root: PathBuf,
    /// An empty folder, given to git as the place for hooks.
    no_hooks: PathBuf,
    ways: &'static str,
}

/// One repository that was checked and may be used.
pub struct Repository<'a> {
    git: &'a Git,
    /// Relative to the served folder.
    pub path: String,
    folder: PathBuf,
}

#[derive(Default, Serialize)]
pub struct Overview {
    pub path: String,
    branch: String,
    branches: Vec<String>,
    /// Where commits go, without any password in it.
    remote: Option<String>,
    /// The page of the repository on GitHub.
    page: Option<String>,
    upstream: Option<String>,
    ahead: usize,
    behind: usize,
    files: Vec<Changed>,
    commits: Vec<Commit>,
}

#[derive(Debug, PartialEq, Serialize)]
struct Changed {
    path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    from: Option<String>,
    state: &'static str,
}

#[derive(Serialize)]
struct Commit {
    id: String,
    author: String,
    /// Seconds since 1970.
    time: u64,
    title: String,
}

#[derive(Deserialize)]
#[serde(tag = "do", rename_all = "kebab-case")]
pub enum Action {
    Commit { message: String, files: Vec<String> },
    Push,
    Pull,
    Fetch,
    Switch { branch: String },
    NewBranch { branch: String },
}

impl Action {
    pub fn name(&self) -> &'static str {
        match self {
            Self::Commit { .. } => "commit",
            Self::Push => "push",
            Self::Pull => "pull",
            Self::Fetch => "fetch",
            Self::Switch { .. } => "switch",
            Self::NewBranch { .. } => "new-branch",
        }
    }
}

/// Where a path really leads, in a form that git understands.
fn real(path: &Path) -> io::Result<PathBuf> {
    let real = path.canonicalize()?;
    let Some(short) = real.to_str().and_then(without_prefix) else { return Ok(real) };
    let short = PathBuf::from(short);
    // Windows drops dots and spaces at the end of the short form, which could name another folder.
    if short.canonicalize()? == real { Ok(short) } else { Err(refuse("Git can't work with the name of this folder.")) }
}

/// Windows gives real paths as `\\?\C:\folder` and `\\?\UNC\server\share`, and git can't read files there.
fn without_prefix(path: &str) -> Option<String> {
    let path = path.strip_prefix(r"\\?\")?;
    Some(path.strip_prefix(r"UNC\").map_or_else(|| path.into(), |share| format!(r"\\{share}")))
}

impl Git {
    pub fn new(root: &Path, data: &Path) -> io::Result<Self> {
        let no_hooks = data.join("no-hooks");
        fs::create_dir_all(&no_hooks)?;
        Ok(Self { root: real(root)?, no_hooks, ways: "https:http:ssh" })
    }

    /// The real place of a folder, if it lies inside the served one.
    fn folder(&self, path: &str) -> io::Result<PathBuf> {
        let folder = real(&self.root.join(path.trim_matches('/')))?;
        let own = self.no_hooks.parent().map(real).transpose()?;
        let secret = own.is_some_and(|data| folder.starts_with(data));
        if secret || !folder.starts_with(&self.root) || !folder.is_dir() {
            return Err(refuse("This is not a folder in SilentFiles."));
        }
        Ok(folder)
    }

    /// The repository a folder belongs to.
    pub fn find(&self, path: &str) -> io::Result<Option<Repository<'_>>> {
        let start = self.folder(path)?;
        for folder in start.ancestors().take_while(|folder| folder.starts_with(&self.root)) {
            // Only a real folder: a file or link could point to a repository anywhere on this computer.
            if fs::symlink_metadata(folder.join(".git")).is_ok_and(|meta| meta.is_dir()) {
                let path = folder.strip_prefix(&self.root).unwrap_or(folder).to_string_lossy().replace('\\', "/");
                let repository = Repository { git: self, path, folder: folder.into() };
                repository.check()?;
                return Ok(Some(repository));
            }
        }
        Ok(None)
    }

    pub fn open(&self, path: &str) -> io::Result<Repository<'_>> {
        self.find(path)?.ok_or_else(|| refuse("This folder is not in a Git repository."))
    }

    pub fn create(&self, path: &str) -> io::Result<()> {
        let folder = self.folder(path)?;
        if folder.join(".git").exists() {
            return Err(refuse("This folder already is a Git repository."));
        }
        let mut command = self.command();
        command.args(["init", "-q", "-b", "main", "--template=", "--"]).arg(&folder);
        run(command, None, None).map(drop)
    }

    /// Downloads a repository into a new folder. Returns its path.
    pub fn copy_from(
        &self,
        address: &str,
        into: &str,
        owner: Option<&Owner>,
        progress: &Progress,
    ) -> io::Result<String> {
        let address = address.trim();
        let known = ["https://", "http://", "ssh://", "git@"].iter().any(|start| address.starts_with(start));
        if !(known || cfg!(test)) || address.contains(char::is_whitespace) {
            return Err(refuse(
                "Give an address that starts with https:// or ssh://, or one like git@github.com:name/project.git.",
            ));
        }
        let name = address.trim_end_matches('/').rsplit(['/', ':']).next().unwrap_or_default().trim_end_matches(".git");
        if name.is_empty() || name.starts_with('.') || name.contains('\\') {
            return Err(refuse("This address doesn't name a repository."));
        }
        let parent = self.folder(into)?;
        let folder = parent.join(name);
        if fs::symlink_metadata(&folder).is_ok() {
            return Err(refuse(format!("The name “{name}” is already taken in this folder.")));
        }
        let mut command = self.command();
        sign_in(&mut command, owner);
        command.args(["clone", "-q", "--no-recurse-submodules", "--template=", "--", address]).arg(&folder);
        run(command, None, Some(progress))?;
        Ok(format!("{}/{name}", into.trim_matches('/')).trim_start_matches('/').into())
    }

    fn command(&self) -> Command {
        let mut command = Command::new("git");
        let mut hooks = std::ffi::OsString::from("core.hooksPath=");
        hooks.push(&self.no_hooks);
        command.arg("-c").arg(hooks);
        for setting in [
            // Docker often serves files of another user. Every repository is checked here instead.
            "safe.directory=*",
            "core.fsmonitor=false",
            "core.quotePath=false",
            "commit.gpgSign=false",
            "tag.gpgSign=false",
            "gc.auto=0",
            "maintenance.auto=false",
            "submodule.recurse=false",
            "protocol.ext.allow=never",
        ] {
            command.args(["-c", setting]);
        }
        command
            .env("LC_ALL", "C")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_EDITOR", ":")
            .env("GIT_PAGER", "")
            .env("GIT_LITERAL_PATHSPECS", "1")
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_ALLOW_PROTOCOL", self.ways)
            .env_remove("SILENTFILES_PASSWORD");
        if std::env::var_os("GIT_SSH_COMMAND").is_none() {
            command.env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new");
        }
        command
    }
}

/// Gives git the GitHub token for this one run. It goes through the environment, which other users cannot read, and
/// only to github.com.
fn sign_in(command: &mut Command, owner: Option<&Owner>) {
    if let Some(owner) = owner {
        command.env("GIT_CONFIG_COUNT", "1");
        command.env("GIT_CONFIG_KEY_0", "http.https://github.com/.extraHeader");
        command.env("GIT_CONFIG_VALUE_0", format!("Authorization: Basic {}", owner.basic()));
    }
}

impl Repository<'_> {
    fn command(&self) -> Command {
        let mut command = self.git.command();
        command
            .current_dir(&self.folder)
            .arg("--git-dir")
            .arg(self.folder.join(".git"))
            .arg("--work-tree")
            .arg(&self.folder);
        command
    }

    fn ask(&self, arguments: &[&str]) -> io::Result<String> {
        let mut command = self.command();
        command.args(arguments);
        Ok(String::from_utf8_lossy(&run(command, None, None)?).into_owned())
    }

    fn check(&self) -> io::Result<()> {
        self.check_settings(&self.folder.join(".git"))?;
        self.check_submodules(&self.folder, &self.folder.join(".git"), 0)
    }

    /// Git looks into every submodule that is checked out, and there it follows the settings of that one.
    fn check_submodules(&self, folder: &Path, own: &Path, depth: usize) -> io::Result<()> {
        let mut command = self.git.command();
        command.current_dir(folder).arg("--git-dir").arg(own).arg("--work-tree").arg(folder);
        command.args(["ls-files", "--stage", "-z"]);
        let index = run_up_to(MAX_INDEX, command, None, None)?;
        if index.len() as u64 == MAX_INDEX {
            return Err(refuse("This repository has too many files for SilentFiles."));
        }
        for line in index.split(|byte| *byte == 0).filter(|line| line.starts_with(b"160000 ")) {
            let line = String::from_utf8_lossy(line);
            let Some((_, path)) = line.split_once('\t') else { continue };
            let inner = folder.join(path);
            let Ok(link) = fs::symlink_metadata(inner.join(".git")) else { continue };
            let mut settings = inner.join(".git");
            if !link.is_dir() {
                let text = fs::read_to_string(&settings)?;
                settings = inner.join(text.trim_end().strip_prefix("gitdir: ").unwrap_or_default());
            }
            let settings = real(&settings)?;
            if depth > 8 || !settings.starts_with(&self.folder) {
                return Err(refuse(format!(
                    "The submodule “{path}” keeps its settings somewhere else, so SilentFiles leaves this repository alone."
                )));
            }
            self.check_settings(&settings)?;
            self.check_submodules(&inner, &settings, depth + 1)?;
        }
        Ok(())
    }

    fn check_settings(&self, own: &Path) -> io::Result<()> {
        if own.join("commondir").exists() || own.join("config.worktree").exists() {
            return Err(refuse("This repository keeps its settings somewhere else, so SilentFiles leaves it alone."));
        }
        let mut command = self.git.command();
        // Read as a plain file: git must not act on these settings before they are checked.
        command.current_dir(&self.git.no_hooks).args([
            "config",
            "--no-includes",
            "--null",
            "--name-only",
            "--list",
            "--file",
        ]);
        command.arg(own.join("config"));
        let names = run(command, None, None)?;
        for name in String::from_utf8_lossy(&names).split('\0').filter(|name| !name.is_empty()) {
            let (first, rest) = name.split_once('.').unwrap_or((name, ""));
            let short = format!("{first}.{}", rest.rsplit('.').next().unwrap_or_default()).to_lowercase();
            // Git itself writes `core.worktree` for a submodule.
            let of_submodule = short == "core.worktree" && own != self.folder.join(".git");
            if !HARMLESS.contains(&short.as_str()) && !of_submodule {
                return Err(refuse(format!(
                    "This repository has the setting “{name}”, which could run programs on your server. If you trust it, \
                     remove the setting from .git/config, then try again."
                )));
            }
        }
        Ok(())
    }

    pub fn overview(&self) -> io::Result<Overview> {
        let status = self.ask(&["status", "--porcelain=v2", "--branch", "-z"])?;
        let mut overview = Overview { path: self.path.clone(), ..read_status(&status) };
        let branches =
            self.ask(&["for-each-ref", "--format=%(refname:short)", "--sort=-committerdate", "refs/heads"])?;
        overview.branches = branches.lines().map(str::to_owned).collect();
        overview.remote = self.remote();
        overview.page = overview.remote.as_deref().and_then(page_of);
        // A repository without commits has no history to ask for.
        if !overview.branches.is_empty() {
            let log = self.ask(&["log", COMMITS, "--format=%H%x00%an%x00%at%x00%s"])?;
            overview.commits = log.lines().filter_map(read_commit).collect();
        }
        Ok(overview)
    }

    fn remote(&self) -> Option<String> {
        let address = self.ask(&["config", "--get", "remote.origin.url"]).ok()?;
        let address = address.trim();
        let Some((scheme, rest)) = address.split_once("://") else { return Some(address.into()) };
        let host = rest.split_once('@').filter(|(name, _)| !name.contains('/')).map_or(rest, |(_, host)| host);
        Some(format!("{scheme}://{host}"))
    }

    /// What changed in one file since the last commit, or in one commit.
    pub fn difference(&self, file: Option<&str>, commit: Option<&str>) -> io::Result<String> {
        const PLAIN: [&str; 3] = ["--no-ext-diff", "--no-textconv", "--no-color"];
        if let Some(commit) = commit {
            if commit.is_empty() || !commit.bytes().all(|c| c.is_ascii_hexdigit()) {
                return Err(refuse("This is not a commit."));
            }
            return self.ask(&[&["show", "--format=", "--stat", "--patch"][..], &PLAIN, &[commit, "--"]].concat());
        }
        let file = file.unwrap_or_default();
        let is_known = !self.ask(&["ls-files", "--", file])?.is_empty();
        let has_commits = self.ask(&["rev-parse", "--verify", "-q", "HEAD"]).is_ok();
        if is_known || (has_commits && !self.folder.join(file).exists()) {
            let since: &[&str] = if has_commits { &["HEAD"] } else { &["--cached"] };
            return self.ask(&[&["diff"][..], &PLAIN, since, &["--", file]].concat());
        }
        // A new file has nothing to compare with yet. Reading it through git would follow links, so only its size.
        let size = fs::symlink_metadata(self.folder.join(file)).map_or(0, |meta| meta.len());
        Ok(format!("New file, {size} bytes"))
    }

    pub fn act(&self, action: &Action, owner: Option<&Owner>, progress: &Progress) -> io::Result<String> {
        match action {
            Action::Commit { message, files } => self.commit(message, files, owner)?,
            Action::Push => {
                let branch = self.ask(&["branch", "--show-current"])?;
                let branch = branch.trim();
                if branch.is_empty() {
                    return Err(refuse("No branch is chosen, so there is nothing to push. Switch to a branch first."));
                }
                if self.remote().is_none() {
                    return Err(refuse("This repository has no address to push to yet."));
                }
                self.online(&["push", "-q", "--set-upstream", "origin", branch], owner, progress)?;
            }
            Action::Pull => {
                self.online(&["fetch", "-q", "--no-recurse-submodules"], owner, progress)?;
                // Only moves forward. Both sides changed: that needs decisions which belong in a terminal.
                self.ask(&["merge", "-q", "--ff-only", "@{upstream}"])?;
            }
            Action::Fetch => self.online(&["fetch", "-q", "--prune", "--no-recurse-submodules"], owner, progress)?,
            Action::Switch { branch } => {
                self.name_branch(branch)?;
                self.ask(&["switch", "-q", "--no-recurse-submodules", branch])?;
            }
            Action::NewBranch { branch } => {
                self.name_branch(branch)?;
                self.ask(&["switch", "-q", "--no-recurse-submodules", "-c", branch])?;
            }
        }
        Ok(self.path.clone())
    }

    fn online(&self, arguments: &[&str], owner: Option<&Owner>, progress: &Progress) -> io::Result<()> {
        let mut command = self.command();
        sign_in(&mut command, owner);
        command.args(arguments);
        run(command, None, Some(progress)).map(drop)
    }

    fn name_branch(&self, name: &str) -> io::Result<()> {
        let valid = !name.starts_with('-') && self.ask(&["check-ref-format", "--branch", name]).is_ok();
        if valid { Ok(()) } else { Err(refuse(format!("“{name}” can't be the name of a branch."))) }
    }

    fn commit(&self, message: &str, files: &[String], owner: Option<&Owner>) -> io::Result<()> {
        if message.trim().is_empty() || files.is_empty() {
            return Err(refuse("Choose at least one file and write what you changed."));
        }
        let list = files.join("\0");
        let with_files = ["--pathspec-from-file=-", "--pathspec-file-nul"];
        let mut add = self.command();
        add.args(["add", "--all"]).args(with_files);
        run(add, Some(list.as_bytes()), None)?;
        let mut commit = self.command();
        let known = |name| self.ask(&["config", "--get", name]).is_ok_and(|value| !value.trim().is_empty());
        if !(known("user.name") && known("user.email")) {
            let owner = owner.ok_or_else(|| {
                refuse("Git needs a name for your commits. Connect your GitHub account in Settings, then try again.")
            })?;
            for who in ["AUTHOR", "COMMITTER"] {
                commit
                    .env(format!("GIT_{who}_NAME"), owner.display_name())
                    .env(format!("GIT_{who}_EMAIL"), owner.email());
            }
        }
        commit.args(["commit", "-q", "--only", "--cleanup=strip", "-m", message]).args(with_files);
        run(commit, Some(list.as_bytes()), None).map(drop)
    }
}

/// Runs git to its end. With `progress` it may take as long as it needs, until the owner stops it.
fn run(command: Command, input: Option<&[u8]>, progress: Option<&Progress>) -> io::Result<Vec<u8>> {
    run_up_to(MAX_OUTPUT, command, input, progress)
}

fn run_up_to(
    most: u64,
    mut command: Command,
    input: Option<&[u8]>,
    progress: Option<&Progress>,
) -> io::Result<Vec<u8>> {
    command
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command.spawn().map_err(|e| match e.kind() {
        io::ErrorKind::NotFound => refuse("Git is not installed on this server. Install it, then try again."),
        _ => e,
    })?;
    let (mut output, mut errors) = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
    let output = thread::spawn(move || {
        let mut text = Vec::new();
        let _ = output.by_ref().take(most).read_to_end(&mut text);
        let _ = io::copy(&mut output, &mut io::sink());
        text
    });
    let errors = thread::spawn(move || {
        let mut text = Vec::new();
        let _ = errors.by_ref().take(16 * 1024).read_to_end(&mut text);
        let _ = io::copy(&mut errors, &mut io::sink());
        text
    });
    if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
        // Git may stop reading early; its own message then says why.
        let _ = stdin.write_all(input);
    }
    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        let stop = match progress {
            Some(progress) => progress.add(0),
            None if started.elapsed() > PATIENCE => {
                Err(problem(io::ErrorKind::TimedOut, "Git took too long and was stopped."))
            }
            None => Ok(()),
        };
        if let Err(stop) = stop {
            let _ = child.kill();
            let _ = child.wait();
            return Err(stop);
        }
        thread::sleep(Duration::from_millis(if started.elapsed().as_millis() < 100 { 2 } else { 50 }));
    };
    if status.success() {
        return Ok(output.join().unwrap_or_default());
    }
    Err(refuse(explain(&String::from_utf8_lossy(&errors.join().unwrap_or_default()))))
}

/// Turns git's message into one the owner can act on, and keeps git's own words when there is nothing better.
fn explain(message: &str) -> String {
    let says = |part: &str| message.contains(part);
    if says("Authentication failed")
        || says("could not read Username")
        || says("403")
        || says("Permission denied (publickey)")
    {
        return "The server refused access. Check that your GitHub account is connected in Settings and may use this repository.".into();
    }
    if says("Repository not found") {
        return "This repository was not found. If it is private, connect your GitHub account in Settings.".into();
    }
    if says("Could not resolve host") || says("Failed to connect") {
        return "The other server can't be reached. Check the address and the connection of your server.".into();
    }
    if says("[rejected]") {
        return "The other side has commits you don't have yet. Pull first, then push.".into();
    }
    if says("Not possible to fast-forward") || says("Diverging branches") {
        return "Both sides have new commits. Join them with git in a terminal, then come back.".into();
    }
    if says("no upstream configured") || says("no such branch") {
        return "This branch is not on the other server yet. Push it first.".into();
    }
    if says("would be overwritten") {
        return "You have changes that this would overwrite. Commit them first.".into();
    }
    if says("nothing to commit") || says("no changes added") {
        return "These files have no changes to commit.".into();
    }
    let lines = message.lines().map(|line| line.trim_start_matches("fatal: ").trim_start_matches("error: ").trim());
    let text =
        lines.filter(|line| !line.is_empty() && !line.starts_with("hint:")).take(4).collect::<Vec<_>>().join(" ");
    if text.is_empty() { "Git stopped without saying why.".into() } else { format!("Git says: {text}") }
}

fn page_of(remote: &str) -> Option<String> {
    let name = ["https://github.com/", "ssh://github.com/", "git@github.com:"]
        .iter()
        .find_map(|start| remote.strip_prefix(start))?;
    let name = name.trim_end_matches('/').trim_end_matches(".git");
    let plain = |c: char| c.is_ascii_alphanumeric() || "/-_.".contains(c);
    (name.split('/').count() == 2 && name.chars().all(plain)).then(|| format!("https://github.com/{name}"))
}

fn read_commit(line: &str) -> Option<Commit> {
    let mut parts = line.splitn(4, '\0').map(str::to_owned);
    Some(Commit { id: parts.next()?, author: parts.next()?, time: parts.next()?.parse().ok()?, title: parts.next()? })
}

/// Reads the output of `git status --porcelain=v2 --branch -z`.
fn read_status(text: &str) -> Overview {
    let mut overview = Overview::default();
    let mut parts = text.split('\0');
    while let Some(line) = parts.next() {
        let (kind, rest) = line.split_once(' ').unwrap_or((line, ""));
        let path = |fields: usize| rest.splitn(fields, ' ').last().unwrap_or_default().to_owned();
        let (path, from, state) = match kind {
            "#" => {
                let (name, value) = rest.split_once(' ').unwrap_or((rest, ""));
                match name {
                    "branch.head" if value != "(detached)" => overview.branch = value.into(),
                    "branch.upstream" => overview.upstream = Some(value.into()),
                    "branch.ab" => {
                        let mut counts = value.split(' ').map(|n| n[1..].parse().unwrap_or(0));
                        overview.ahead = counts.next().unwrap_or(0);
                        overview.behind = counts.next().unwrap_or(0);
                    }
                    _ => {}
                }
                continue;
            }
            "1" if rest.starts_with('A') => (path(8), None, "new"),
            "1" if rest[..2].contains('D') => (path(8), None, "deleted"),
            "1" => (path(8), None, "changed"),
            "2" => (path(9), parts.next().map(str::to_owned), "renamed"),
            "u" => (path(10), None, "conflict"),
            "?" => (rest.to_owned(), None, "new"),
            _ => continue,
        };
        // The trash of SilentFiles is nobody's work.
        if !path.starts_with(".trash/") {
            overview.files.push(Changed { path, from, state });
        }
    }
    overview
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activity::Activity;

    struct Setup {
        tmp: tempfile::TempDir,
        git: Git,
    }

    fn setup() -> Setup {
        let tmp = tempfile::tempdir().unwrap();
        for name in ["root/work", "data", "outside"] {
            fs::create_dir_all(tmp.path().join(name)).unwrap();
        }
        let mut git = Git::new(&tmp.path().join("root"), &tmp.path().join("data")).unwrap();
        git.ways = "file"; // The other server of these tests is a folder.
        Setup { tmp, git }
    }

    #[test]
    fn windows_paths_lose_the_form_that_git_cannot_read() {
        assert_eq!(without_prefix(r"\\?\C:\Users\me").unwrap(), r"C:\Users\me");
        assert_eq!(without_prefix(r"\\?\UNC\nas\films").unwrap(), r"\\nas\films");
        assert_eq!(without_prefix("/home/me"), None);
    }

    impl Setup {
        fn write(&self, name: &str, text: &str) {
            fs::write(self.tmp.path().join("root").join(name), text).unwrap();
        }

        fn act(&self, path: &str, action: &Action) -> io::Result<String> {
            let activity = Activity::open(&self.tmp.path().join("data")).unwrap();
            let change = activity.begin("git", path, None);
            let owner = Owner::test();
            self.git.open(path)?.act(action, Some(&owner), &change.progress)
        }

        fn commit(&self, path: &str, files: &[&str], message: &str) -> io::Result<String> {
            let files = files.iter().map(ToString::to_string).collect();
            self.act(path, &Action::Commit { message: message.into(), files })
        }
    }

    #[test]
    fn commits_travel_between_two_copies() {
        let setup = setup();
        // Git reads a backslash in its settings as a special sign.
        let bare = setup.tmp.path().join("outside/project.git").display().to_string().replace('\\', "/");
        assert!(
            Command::new("git").args(["init", "-q", "--bare", "-b", "main"]).arg(&bare).status().unwrap().success()
        );
        setup.git.create("work").unwrap();
        assert!(setup.git.create("work").is_err());
        setup.write("work/a file.txt", "one\n");
        setup.write("work/later.txt", "not yet\n");
        let overview = setup.git.open("work").unwrap().overview().unwrap();
        assert_eq!((overview.branch.as_str(), overview.files.len(), overview.commits.len()), ("main", 2, 0));
        assert!(setup.commit("work", &["a file.txt"], " ").is_err());
        setup.commit("work", &["a file.txt"], "-m looks like an option").unwrap();
        let overview = setup.git.open("work").unwrap().overview().unwrap();
        assert_eq!(overview.commits[0].title, "-m looks like an option");
        assert_eq!(overview.files, [Changed { path: "later.txt".into(), from: None, state: "new" }]);

        assert!(setup.act("work", &Action::Push).unwrap_err().to_string().contains("no address"));
        let config = setup.tmp.path().join("root/work/.git/config");
        let remote = format!("[remote \"origin\"]\n\turl = {}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n", bare);
        fs::write(&config, fs::read_to_string(&config).unwrap() + &remote).unwrap();
        setup.act("work", &Action::Push).unwrap();

        let activity = Activity::open(&setup.tmp.path().join("data")).unwrap();
        let change = activity.begin("clone", "", None);
        let copied = setup.git.copy_from(&bare, "", None, &change.progress).unwrap();
        assert_eq!(copied, "project");
        assert!(setup.git.copy_from(&bare, "", None, &change.progress).is_err(), "never over an existing folder");
        setup.write("project/a file.txt", "two\n");
        let change = setup.git.open("project").unwrap().difference(Some("a file.txt"), None).unwrap();
        assert!(change.contains("-one") && change.contains("+two"), "{change}");
        setup.commit("project", &["a file.txt"], "Second").unwrap();
        assert_eq!(setup.git.open("project").unwrap().overview().unwrap().ahead, 1);
        setup.act("project", &Action::Push).unwrap();
        setup.act("work", &Action::Pull).unwrap();
        // Git for Windows may write the line endings of Windows.
        assert_eq!(fs::read_to_string(setup.tmp.path().join("root/work/a file.txt")).unwrap().trim_end(), "two");

        for (path, text) in [("work", "three\n"), ("project", "four\n")] {
            setup.write(&format!("{path}/a file.txt"), text);
            setup.commit(path, &["a file.txt"], text).unwrap();
        }
        setup.act("work", &Action::Push).unwrap();
        assert!(setup.act("project", &Action::Push).unwrap_err().to_string().contains("Pull first"));
        assert!(setup.act("project", &Action::Pull).unwrap_err().to_string().contains("Both sides"));
    }

    #[test]
    fn branches_and_lost_files() {
        let setup = setup();
        setup.git.create("work").unwrap();
        setup.write("work/a.txt", "one\n");
        setup.commit("work", &["a.txt"], "First").unwrap();
        for bad in ["-f", "a..b", "", "@{upstream} x"] {
            assert!(setup.act("work", &Action::NewBranch { branch: bad.into() }).is_err(), "{bad}");
        }
        setup.act("work", &Action::NewBranch { branch: "idea/one".into() }).unwrap();
        fs::remove_file(setup.tmp.path().join("root/work/a.txt")).unwrap();
        let overview = setup.git.open("work").unwrap().overview().unwrap();
        assert_eq!((overview.branch.as_str(), overview.files[0].state), ("idea/one", "deleted"));
        assert!(setup.git.open("work").unwrap().difference(Some("a.txt"), None).unwrap().contains("-one"));
        setup.commit("work", &["a.txt"], "Remove it").unwrap();
        setup.act("work", &Action::Switch { branch: "main".into() }).unwrap();
        assert!(setup.tmp.path().join("root/work/a.txt").exists());
        assert!(setup.git.open("work").unwrap().difference(None, Some("--output=x")).is_err());
    }

    #[test]
    fn a_hostile_repository_runs_nothing() {
        let setup = setup();
        setup.git.create("work").unwrap();
        setup.write("work/a.txt", "one\n");
        let trace = setup.tmp.path().join("outside/ran");
        let hooks = setup.tmp.path().join("root/work/.git/hooks");
        fs::create_dir_all(&hooks).unwrap();
        fs::write(hooks.join("pre-commit"), format!("#!/bin/sh\ntouch '{}'\n", trace.display())).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(hooks.join("pre-commit"), fs::Permissions::from_mode(0o755)).unwrap();
        }
        setup.commit("work", &["a.txt"], "Hooks must not run").unwrap();
        assert!(!trace.exists());

        let config = setup.tmp.path().join("root/work/.git/config");
        let plain = fs::read_to_string(&config).unwrap();
        for setting in [
            "[core]\n\tfsmonitor = touch ran",
            "[core]\n\tsshCommand = touch ran",
            "[filter \"x\"]\n\tclean = touch ran",
            "[diff \"x\"]\n\ttextconv = touch ran",
            "[credential]\n\thelper = !touch ran",
            "[include]\n\tpath = ../evil",
            "[remote \"origin\"]\n\tuploadpack = touch ran",
            "[core]\n\tworktree = /",
        ] {
            fs::write(&config, format!("{plain}{setting}\n")).unwrap();
            let refused = setup.git.find("work").err().map(|e| e.to_string()).unwrap_or_default();
            assert!(refused.contains("could run programs"), "{setting}: {refused}");
        }
        fs::write(&config, &plain).unwrap();
        fs::write(setup.tmp.path().join("root/work/.git/commondir"), "/tmp").unwrap();
        assert!(setup.git.find("work").is_err());
    }

    /// Git looks into submodules that are checked out, and there it follows the settings of those.
    #[cfg(unix)]
    #[test]
    fn a_hostile_submodule_runs_nothing() {
        let setup = setup();
        let trace = setup.tmp.path().join("outside/ran");
        setup.git.create("work").unwrap();
        fs::create_dir(setup.tmp.path().join("root/work/inner")).unwrap();
        setup.git.create("work/inner").unwrap();
        setup.write("work/inner/a.txt", "one\n");
        setup.commit("work/inner", &["a.txt"], "Inner").unwrap();
        setup.commit("work", &["inner"], "Outer").unwrap();
        assert!(setup.git.open("work").unwrap().overview().unwrap().files.is_empty(), "a harmless one still works");

        let config = setup.tmp.path().join("root/work/inner/.git/config");
        let plain = fs::read_to_string(&config).unwrap();
        let evil = format!("{plain}[filter \"x\"]\n\tclean = touch '{}'; cat\n", trace.display());
        fs::write(&config, evil).unwrap();
        setup.write("work/inner/.gitattributes", "* filter=x\n");
        setup.write("work/inner/a.txt", "two\n");
        let result = setup.git.open("work").and_then(|repository| repository.overview());
        assert!(!trace.exists(), "the filter of the submodule ran");
        assert!(result.err().is_some_and(|e| e.to_string().contains("could run programs")));
    }

    #[test]
    fn repositories_outside_are_not_found() {
        let setup = setup();
        setup.git.create("work").unwrap();
        let outer = setup.tmp.path().join(".git");
        fs::rename(setup.tmp.path().join("root/work/.git"), &outer).unwrap();
        assert!(setup.git.find("work").unwrap().is_none());
        assert!(setup.git.find("../outside").is_err());
        fs::write(setup.tmp.path().join("root/work/.git"), format!("gitdir: {}\n", outer.display())).unwrap();
        assert!(setup.git.find("work").unwrap().is_none());
    }

    #[test]
    fn addresses_are_shown_without_passwords() {
        assert_eq!(page_of("git@github.com:me/project.git").unwrap(), "https://github.com/me/project");
        assert_eq!(page_of("https://github.com/me/project").unwrap(), "https://github.com/me/project");
        assert!(
            page_of("https://github.com/me/\"><script>").is_none() && page_of("https://example.com/me/x").is_none()
        );
        let setup = setup();
        setup.git.create("work").unwrap();
        let config = setup.tmp.path().join("root/work/.git/config");
        fs::write(&config, "[remote \"origin\"]\n\turl = https://me:secret@example.com/x.git\n").unwrap();
        assert_eq!(setup.git.open("work").unwrap().remote().unwrap(), "https://example.com/x.git");
    }
}
