#!/usr/bin/env bash
# The same checks as CI.
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(sed -n '/^version = /{s/.*"\(.*\)"/\1/p;q}' Cargo.toml)
for wanted in "README.md:version-$version-" "README.md:Version $version\"" "CHANGELOG.md:## [$version]"; do
  grep -qF -- "${wanted#*:}" "${wanted%%:*}" || { echo "${wanted%%:*} does not name version $version."; exit 1; }
done
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
