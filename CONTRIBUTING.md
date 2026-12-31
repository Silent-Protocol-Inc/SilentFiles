# Contributing

Changes come as pull requests against `main`. Keep each one to a single topic, and say what a user notices.

## Find something to do

- Fix something: pick an [open issue](https://github.com/Silent-Protocol-Inc/SilentFiles/issues), or send
  the fix for a fault you met.
- Build something: write an idea as an issue first when it is large, changes how SilentFiles works or adds a dependency. That way
  nobody builds what can't be merged. The [roadmap](ROADMAP.md) shows what is planned.
- Report something: the bug form asks for the steps, your system, and what you expected. Take names, paths, addresses and keys out
  of pictures and logs before you send them.
- Report a security problem in private, as [SECURITY.md](SECURITY.md) says. Never in an issue.

The [code of conduct](CODE_OF_CONDUCT.md) applies here, and it says where to report a person who breaks it.

[APP_MAP.md](APP_MAP.md) names the file and the test of every feature. [Architecture](docs/architecture.md) and
[decisions](docs/decisions/README.md) say why things are the way they are.

## Set up

- Rust: `rust-toolchain.toml` picks the version.
- [Deno](https://deno.com) for the interface's tests and the editor bundle.

```sh
cargo run -- some/folder          # the program
scripts/check.sh                  # format, lint, tests: the same as CI
cargo build --release
cd web
deno install
deno run -A npm:playwright install chromium webkit
SILENTFILES_BIN=../target/release/silentfiles deno task test:e2e phone write
```

The words after `test:e2e` pick sizes and parts; without any, everything runs. `SHOTS=folder` saves pictures. After changing
`web/editor.js` or a CodeMirror version, run `deno task build` and commit `web/dist/editor.js`. `deno run -A tests/pictures.mjs`
takes the pictures of the README again.

## What a change needs

- A test that fails without it.
- An answer within 500 ms for every new button. `deno task test:press` checks that.
- Movement only with transforms and `opacity`, and a calm version for reduced motion.
- Errors that name the cause and the next step.
- A record in `docs/decisions/` for a decision that is hard to undo.

## Commits and pull requests

Fork the repository, make a branch from `main` with a short name such as `fix/menu-place`, and open the pull request against `main`.

**One commit, one intent.** Somebody who never saw the code can say in one sentence what a commit does, test it, and take it back
without losing anything else. The number of files doesn't matter: code, tests, `CHANGELOG.md`, the guide and the app map belong in
one commit when they belong to one change.

- Two features, two faults, a clean-up, an update of a dependency, and a new version are separate commits.
- Something that others build on can come first, when it works and is tested by itself. Every commit builds and passes its tests.
- What can't be separated safely stays together, and the text of the commit says why.
- A lock file or a generated file goes with the change that needs it.
- Look again at a commit with more than about 15 files or 500 changed lines, without generated ones. One large feature may be fine.
  Five small fixes in one commit are not, however short they are.

Write the first line as an instruction in plain English: `Keep an open menu in its place when the list is drawn again`. Say below it
why, when that isn't clear. "Several fixes" says nothing to the person who looks for a fault next year.

A pull request holds one topic and as many commits as tell its story. Unrelated changes are separate pull requests. Published
history stays as it is: add a commit instead of rewriting one that others may have.

Before each commit, look at what goes in:

```sh
git add path/to/file              # or git add -p for parts of a file
git diff --cached --stat
git diff --cached --check
git diff --cached
```

## Versions

SilentFiles follows [semantic versioning](https://semver.org). To release:

1. In a pull request, change the version in `Cargo.toml`, add its part to `CHANGELOG.md`, and read the whole `README.md` against the
   program: the version, what it does, its size, the speed table and the pictures. `scripts/check.sh` fails when the version is missing.
2. Merge it, and push a tag such as `v1.2.0` on that commit of main.

The release workflow waits until CI is green for the commit, builds, tests and installs everything, and only then publishes it.
