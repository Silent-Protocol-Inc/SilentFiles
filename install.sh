#!/bin/sh
# Installs SilentFiles on Linux, macOS and Termux:
#   curl -fsSL https://github.com/Silent-Protocol-Inc/SilentFiles/releases/latest/download/install.sh | sh
#
# SILENTFILES_VERSION   a version such as v1.0.0 (default: the latest)
# SILENTFILES_BIN       the folder to install into (default: ~/.local/bin, in Termux its own bin folder)
# SILENTFILES_DOWNLOAD  another place to download from: an address or a folder
#
# For a private copy of the repository, the GitHub command line program `gh` fetches the files, signed in to an account with access.
set -eu

repo=Silent-Protocol-Inc/SilentFiles

say() { printf '%s\n' "$*"; }
fail() { printf 'SilentFiles was not installed: %s\n' "$*" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

# Everything is in a function that is called on the last line, so half a download never runs.
main() {
  bin=${SILENTFILES_BIN:-$HOME/.local/bin}
  case "$(uname -s)" in
    Linux) system=unknown-linux-musl ;;
    Darwin) system=apple-darwin ;;
    *) fail "there is no build for $(uname -s). On Windows, use install.ps1." ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) machine=x86_64 ;;
    arm64 | aarch64) machine=aarch64 ;;
    *) fail "there is no build for $(uname -m) processors, only for x86_64 and arm64." ;;
  esac
  # A shell under Rosetta says x86_64 on an Apple processor.
  if [ "$system" = apple-darwin ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ]; then machine=aarch64; fi
  if [ -n "${TERMUX_VERSION:-}" ]; then
    [ "$machine" = aarch64 ] || fail "in Termux there is a build for arm64 only."
    system=linux-android
    bin=${SILENTFILES_BIN:-$PREFIX/bin}
  fi
  package=silentfiles-$machine-$system.tar.gz

  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  say "Downloading $package"
  download "$package"
  download SHA256SUMS

  wanted=$(awk -v name="$package" '$2 == name { print $1 }' "$work/SHA256SUMS")
  [ -n "$wanted" ] || fail "SHA256SUMS does not name $package."
  if has sha256sum; then found=$(sha256sum "$work/$package"); else found=$(shasum -a 256 "$work/$package"); fi
  [ "${found%% *}" = "$wanted" ] || fail "the download is damaged or was changed: its checksum is wrong."

  tar -xzf "$work/$package" -C "$work" silentfiles
  mkdir -p "$bin"
  # Moved into place in one step, so a running SilentFiles is not disturbed.
  cp "$work/silentfiles" "$bin/.silentfiles.new"
  chmod 755 "$bin/.silentfiles.new"
  mv -f "$bin/.silentfiles.new" "$bin/silentfiles"
  version=$("$bin/silentfiles" --version) || fail "the program does not start on this computer."

  say "Installed $version to $bin"
  case ":$PATH:" in
    *":$bin:"*) start=silentfiles ;;
    *)
      start=$bin/silentfiles
      say "That folder is not in your PATH. To start it by name, add this line to your shell profile:"
      say "  export PATH=\"$bin:\$PATH\""
      ;;
  esac
  say
  say "Start it with the folder you want to open:"
  say "  $start ~/Documents"
}

download() {
  place=${SILENTFILES_DOWNLOAD:-}
  if [ -n "$place" ] && [ -d "$place" ]; then
    cp "$place/$1" "$work/$1" || fail "$place has no $1."
    return
  fi
  version=${SILENTFILES_VERSION:-}
  if [ -z "$place" ]; then
    if [ -n "$version" ]; then place=https://github.com/$repo/releases/download/$version; else place=https://github.com/$repo/releases/latest/download; fi
  fi
  if has curl; then
    curl -fsSL --retry 3 -o "$work/$1" "$place/$1" 2>/dev/null && return
  elif has wget; then
    wget -qO "$work/$1" "$place/$1" && return
  fi
  if [ -z "${SILENTFILES_DOWNLOAD:-}" ] && has gh; then
    # shellcheck disable=SC2086 # Without a version there must be no argument at all.
    gh release download ${version:+"$version"} --repo "$repo" --pattern "$1" --dir "$work" --clobber && return
  fi
  fail "$1 could not be downloaded from $place."
}

main
