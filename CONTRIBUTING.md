# Contributing

Changes come as pull requests against `main`. Keep each one to a single topic, and say what a user notices.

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

## Versions

SilentFiles follows [semantic versioning](https://semver.org). To release:

1. In a pull request, change the version in `Cargo.toml`, add its part to `CHANGELOG.md`, and read the whole `README.md` against the
   program: the version, what it does, its size, the speed table and the pictures. `scripts/check.sh` fails when the version is missing.
2. Merge it, and push a tag such as `v1.2.0` on that commit of main.

The release workflow waits until CI is green for the commit, builds, tests and installs everything, and only then publishes it.
