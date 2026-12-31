<p align="center"><img src="web/mark.svg" width="72" alt=""></p>
<h1 align="center">SilentFiles</h1>
<p align="center">Your files, in a browser, on your own computer.<br>One program of 34 MB, one owner, one folder. No database and no account with anyone.</p>

<p align="center">
  <a href="https://github.com/Silent-Protocol-Inc/SilentFiles/actions/workflows/ci.yml"><img src="https://github.com/Silent-Protocol-Inc/SilentFiles/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/Silent-Protocol-Inc/SilentFiles/stargazers"><img src="https://img.shields.io/github/stars/Silent-Protocol-Inc/SilentFiles?style=flat" alt="GitHub stars"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/version-1.1.2-d7ff3e?labelColor=101114" alt="Version 1.1.2"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-86c5d8?labelColor=101114" alt="License: Apache 2.0"></a>
  <a href="rust-toolchain.toml"><img src="https://img.shields.io/badge/Rust-1.100-f5743d?labelColor=101114" alt="Rust 1.100"></a>
  <a href="docs/install.md"><img src="https://img.shields.io/badge/runs_on-Linux_|_macOS_|_Windows_|_Termux_|_Docker-f5f2e9?labelColor=101114" alt="Runs on Linux, macOS, Windows, Termux and Docker"></a>
</p>

<p align="center"><a href="https://silentprotocol.top">Silent Protocol</a> · <a href="https://sansyourways.xyz">Sans’s portfolio</a></p>

![The file list next to a television that shows the selected file](docs/pictures/files.jpg)

## Install

**Linux, macOS and Termux**

```sh
curl -fsSL https://github.com/Silent-Protocol-Inc/SilentFiles/releases/latest/download/install.sh | sh
```

**Windows** (PowerShell)

```powershell
irm https://github.com/Silent-Protocol-Inc/SilentFiles/releases/latest/download/install.ps1 | iex
```

**Docker**

```sh
docker run -d --name silentfiles -p 127.0.0.1:8097:8097 -v "$PWD:/files" -v silentfiles:/data ghcr.io/silent-protocol-inc/silentfiles:1
docker logs silentfiles
```

## Start

```sh
silentfiles ~/Documents
```

The first time, it prints an address and a setup code. Open the address, type the code, and the page takes you through the rest:
your password, the folder and, if you want, a passkey or an authenticator app. After that, open <http://127.0.0.1:8097> and sign in. To reach your files from
another device, put it [behind a reverse proxy with HTTPS](docs/install.md#open-it-from-other-devices).

## What it does

| | |
|---|---|
| **Files** | Upload files and whole folders, which goes on after a broken connection. Download, copy, move, rename, duplicate, and a trash that puts things back where they were. List, compact and two icon views with photo previews, folder sizes, sorting, grouping and filters. Tabs, colors, flags and tags. |
| **Search** | All files or one folder: names, and the text inside files. Filters for type, size and time. A result opens at its line. |
| **Links for others** | A file or folder for someone without an account, or a folder that they can put files into. Each link has an end date, a QR code and, if you want one, a password. |
| **As a drive** | Open your files in Finder, Windows Explorer, phone apps or rclone over WebDAV. Programs and scripts use a key that you can end. |
| **Archives** | Makes ZIP, 7Z, RAR and TAR (GZ, BZ2, XZ, ZST, LZ4) and opens them. Folders download as any of ten kinds. |
| **Code** | A computing terminal with an editor in ten themes, for code, writing, Markdown, settings files, tables and logs. Several files stay open. Unsaved text survives a crash, and earlier versions can be brought back. HTML files open with a live preview and a console beside them. |
| **Git** | Changes, differences, commits, branches, pull, push and clone, with a GitHub account if you connect one. |
| **Split screen** | Up to four panes that you drag, resize and drop files between. |
| **Pictures, documents, music, video** | A slide viewer that also shows iPhone and camera photos, a microfiche reader for PDF files, a printer for Word, Excel and PowerPoint files, a cassette player that goes on while you browse, and a video player with subtitles. |
| **On your phone** | Goes on the home screen and opens like an app. On an iPhone, downloads go to the share sheet, to save them to Files or send them on. |
| **Permissions** | For files, folders with everything in them, and archives. One key looks for wrong permissions and owners, and repairs what it can. |
| **Other servers** | SFTP, FTP and FTPS servers appear as folders. Copy between them and here. |
| **Security** | Two-step sign-in, passkeys, signed-in devices, a log of every sign-in and every change. |
| **Updates** | Looked for when you ask, checked, and installed from the About page. |

<table>
  <tr>
    <td width="50%"><img src="docs/pictures/editor.jpg" alt="The code editor with a Rust file"><br><sub>The editor</sub></td>
    <td width="50%"><img src="docs/pictures/live-preview.jpg" alt="An HTML file, its preview and a console in three panes"><br><sub>HTML with its preview and console</sub></td>
  </tr>
  <tr>
    <td><img src="docs/pictures/music.jpg" alt="A cassette player over the file list"><br><sub>Every song gets its own cassette, drawn from its name</sub></td>
    <td><img src="docs/pictures/sign-in.jpg" alt="The sign-in page: a television, a video recorder and two tapes on a shelf"><br><sub>Signing in puts the tape into the recorder</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/pictures/phone-sign-in.jpg" width="260" alt="Signing in on a phone">
  <img src="docs/pictures/phone-files.jpg" width="260" alt="The file list on a phone">
</p>

## How fast it is

Measured by `web/tests/load.mjs` on 30 December 2026 with version 1.1, the middle of three runs, with the program and the test on
the same rented server. CI runs the same test for every change to the program and fails when a limit is passed.

| | Measured |
|---|---:|
| Start | 32 ms |
| List 1,000 files | 12 ms |
| Search 10,000 files | 90 ms |
| Upload | 212 MB/s |
| Download | 496 MB/s |
| 200 clients at once | 610 requests/s |
| Memory after that | 37 MB |

Every button also has to answer within 500 ms, on a phone and on a desktop screen. `web/tests/press.mjs` presses them all.

## Star history

<a href="https://www.star-history.com/?type=date&repos=Silent-Protocol-Inc%2FSilentFiles">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=Silent-Protocol-Inc/SilentFiles&type=date&theme=dark&legend=top-left">
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=Silent-Protocol-Inc/SilentFiles&type=date&legend=top-left">
    <img alt="Star history chart of SilentFiles" src="https://api.star-history.com/chart?repos=Silent-Protocol-Inc/SilentFiles&type=date&legend=top-left">
  </picture>
</a>

## Documents

- [Installing, updating and running as a service](docs/install.md)
- [Settings and files on disk](docs/configuration.md)
- [Guide to every feature](docs/guide.md)
- [How it is built](docs/architecture.md) and [why it is built that way](docs/decisions/README.md)
- [Security](SECURITY.md), [contributing](CONTRIBUTING.md), [code of conduct](CODE_OF_CONDUCT.md), [changelog](CHANGELOG.md), [roadmap](ROADMAP.md), [credits](CREDITS.md)

## Not included

SilentFiles has one owner. It has no accounts for other people and no sync client, and it does not edit office
documents. [The roadmap](ROADMAP.md) says what may come next.

## License

[Apache License 2.0](LICENSE). Fonts, icons and packages by others keep their own licenses, listed in [CREDITS.md](CREDITS.md).
