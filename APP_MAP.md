# App map

Where every feature of SilentFiles lives. Read this first, then the named file. The source is the truth; correct the map in the
same change that makes it wrong. Rules and reasons are in [docs/architecture.md](docs/architecture.md) and
[docs/decisions](docs/decisions/README.md).

Scope: the whole repository, read from the source on 31 December 2026 (version 1.1.2). "Tested by" names a part of
`web/tests/e2e.mjs` unless it names another file.

## Entry points

| | |
|---|---|
| Program | `src/main.rs`: arguments, environment, data folder, start and stop |
| Routes | `src/web.rs#router`: private routes behind `signed_in_only`, then public ones |
| Files of the interface | `src/web.rs#ASSETS`. A new module has to be added there |
| Page | `web/index.html`, `web/theme.js` (before the first paint), `web/app.js` |
| Addresses to pages | `web/app.js#PAGES`, `#visit`. A new page also needs a `get(page)` route |
| Commands | `scripts/check.sh`; in `web/`: `deno task build`, `test:e2e`, `test:press`, `test:attack`, `test:load`, `test:servers`, `test:update`, `test:drive` |

## Pages

| Page | Drawn by | Server | Tested by |
|---|---|---|---|
| First setup | `web/setup.js#createSetup` (sleeve, forms, owner tape), `web/app.js#showSignIn` (chooses between the two pages), `web/vcr.js#hold`, `#takeIn` (open bay), `web/account.js#protect` (passkey or app afterwards) | `/api/setup*` | `setup`, `finish` |
| Sign-in | `web/app.js#showSignIn`, `web/door.js#createDoor`, `web/account.js#signInForm` | `/api/login*` | `write`, `account` |
| `/`, `/browse/…` folder | `web/app.js#folderSheet` | `/api/list`, `/api/search` | `write`, `look`, `act` |
| `/browse/…` file | `web/app.js#fileSheet` | `/api/file` | `write`, `look` |
| `/settings` | `web/settings.js#settingsSheet`, `web/account.js#accountSections`, `web/git.js#githubSection` | `/api/account*`, `/api/github` | `look`, `account`, `git` |
| `/activity` | `web/activity.js#activitySheet` | `/api/activity` | `act` |
| `/access` | `web/account.js#accessSheet` | `/api/access`, `/api/places` | `account` |
| `/servers` | `web/servers.js#serversSheet` | `/api/servers` | `servers.mjs` |
| `/git`, `/git/…` | `web/git.js#gitSheet` | `/api/git*` | `git` |
| `/about` | `web/about.js`; `web/install.js#installPart` (home screen) with `web/app.webmanifest` and the icons | `/api/about`, `/api/update` | `update.mjs`, `next` |
| `/roadmap` | `web/roadmap.js`, reads `ROADMAP.md` | asset `roadmap.md` | `next` |
| `/more` (phones), links above the settings | `web/more.js#moreSheet`, `#moreKeys` | none | `ways` |
| Any other address | `web/app.js#problemSheet` | `src/web.rs#elsewhere`, status 404 | `ways` |
| `/shortcuts` | `web/app.js#shortcutsSheet` | none | `press.mjs` |

## Controls

| Control | Interface | Server |
|---|---|---|
| Television: display, previous, next, split, trash, activity, settings, sign out | `web/app.js#station`, `#step`, `#tune`; picture in `web/tube.js`, `web/programs.js` | none |
| Standby picture after a minute without an action: logo, then a retro desktop with time and date | `web/idle.js#createIdle`; drawn by `web/programs.js#logo`, `#desktop` | none |
| Size of the television: micro, compact, medium, big, large, automatic; its key and its settings | `web/set.js`; layouts under `data-set` in `web/style.css` | none |
| Model of the television: classic, walnut, studio, space age, see-through | `web/settings.js#MODELS`, `data-model` in `web/style.css`, `web/walnut.svg`, `web/board.svg`; screws in every corner `web/screws.svg`, `web/screws-brass.svg` (`--screws`) | none |
| Cassette rack: pinned, opened lately, free space | `web/rack.js` | `/api/space` |
| Tabs, their menu, names and colors | `web/tabs.js` | none |
| Archive machine: name, connection lamp, tabs, sheet, counts | `web/terminal.js` (`terminal`, `bay`, `tell`), filled by `web/app.js#setSheet` and `#table`; styles `.desk`, `.drawer`, `.nameplate`, `.counts`, `--slot` | `reached` events from `web/server.js#call`; `HEAD /shortcuts` every 30 s, without a session |
| The keys above the settings: bring a section up, show which one is read | `web/settings.js#chapters`; test part `chapters` | none |
| A new check by Cloudflare: load again, or a card | `web/passage.js#watchPassage`, told by `web/server.js#isStopped`; test part `machine` | none |
| Search machine: display, lamp, Find, all files or this folder | `web/finder.js`; the search itself is `look` in `web/app.js#folderSheet` | `/api/search`, `/api/search/inside` |
| Select, View, New, Upload | `web/app.js#folderSheet`, `web/settings.js#viewControls`, `web/app.js#create` | `/api/search`, `/api/folder`, `/api/file` |
| Upload files or a folder, go on after a broken connection | `web/send.js` (pieces, also for guests), `web/upload.js#upload`, `#fromPicker`, `#fromDrop`; dragged from the device: `web/app.js` (dragover, drop), `web/landing.js` | `/api/upload` |
| Start of the page | `web/app.js` (last lines: `data-signed-out`, `warmUp`), `web/tube.js#setUp`; test part `write` | `src/web.rs#page`, `#MANAGER`, `#modules` (names every start script in the page) |
| Search inside files | `web/app.js#folderSheet` | `/api/search/inside` |
| Search by type, size and time | `web/finder.js` (key Filter), `web/app.js#SEARCHED`; test part `narrow` | `src/storage.rs#Wanted` |
| Folder sizes | `web/app.js#weigh`, `#weightOf`, setting `weigh`; test part `sizes` | `/api/weights`, `src/storage.rs#weigh` |
| Photo previews: instant print in the icon views, picture on the television | `web/app.js#picture`, `#snapshot`, `web/server.js#stillUrl`; test part `sizes` | `/api/still`, `src/stills.rs` |
| Share links: make, list, end, password | `web/shares.js`; the page of a guest is `web/share.js`; test part `share` | `/api/shares`, `/s/{id}`, `/api/shared/{id}` |
| Ask for files: a link that takes them | `web/shares.js#askForFiles`; the page of a guest is `web/inbox.js`; test part `inbox` | `src/shares.rs`, `src/web/shares.rs`, `src/web/uploads.rs` |
| Details and permissions, repair | `web/details.js`; repair is on `/settings`; test part `rights` | `src/storage/rights.rs`, `src/archive.rs`, `src/remote.rs` |
| Unsaved text, earlier versions | `web/drafts.js`, `web/versions.js`, both used by `web/pc.js`; test part `safety` | `src/versions.rs` |
| Restore from the trash, "From …" in its list | `web/app.js#restore`, origins in `#folderSheet`; test part `ways` | `src/trash.rs#Keeping` (`from`), `/api/trash`, `/api/trash/restore` |
| Way back from a page, key of the open page | `web/app.js#wayBack`, `#markPlace`; test part `ways` | none |
| Menus with More, names under icons | `web/ui.js#openMenu` (`rest`), `web/app.js#itemMenu`, `#under` | none |
| Search that opens when used | `web/finder.js#unfold` | none |
| Trash that empties itself | `web/settings.js#trashChoice`; test part `safety` | `src/trash.rs`, `/api/trash/keeping` |
| PDF files | `web/microfiche.js#openReader` (film, tray, pages, scenes), called by `web/app.js#read`; test part `reader` | `/api/file`; PDF.js from `web/dist/pdf.tar` by `src/web.rs#pdf_part` |
| Word, Excel, PowerPoint files | `web/printer.js#openPrinter` (paper, head, tearing), `web/office.js#readOffice` (reads the file), called by `web/app.js#read`; test part `print` | `/api/file` |
| iPhone and camera photos | `web/files.js#DEVELOPED`, `web/server.js#pictureUrl`; test part `photos` | `/api/still`, `src/photos.rs`, `src/web.rs#show_still` |
| QR code of a link | `web/qr.js`, used by `web/shares.js`; test part `keys` | `/api/qr`, `src/web/account.rs#squares` |
| Keys for drives and scripts | `web/keys.js` on `/settings#drives`; test part `keys` | `/api/keys` |
| Sort, group, filter | `web/app.js#arrange`, `#table` | none |
| Item menu (right-click, ⋮) | `web/app.js#itemMenu` | below |
| Download, one item or an archive | `web/app.js#download`, `#archiveChoice` | `/api/file`, `/api/download` |
| Download in the app on an iPhone home screen: share sheet | `web/save.js#saveFile`, called by `web/app.js#fetchFile` and `web/microfiche.js`; progress in `web/activity.js#downloadDeck`; test part `pocket` | as above |
| Keys for a selection, outside the list on phones | `web/app.js#seatKeys`; test part `pocket` | none |
| Copy, move, duplicate | `web/app.js#place`, `#copyAll`; the tape deck in `web/deck.js#createDeck`, `web/activity.js#run` | `/api/copy`, `/api/move` |
| Rename | `web/app.js#rename` | `/api/move` |
| Extract, compress | `web/app.js#extract`, `#compress` | `/api/extract`, `/api/compress` |
| Trash, delete for good, undo | `web/app.js#remove`, `#trash`, `#eraseNow` | `/api/trash`, `/api/item`, `/api/move` |
| Color, flag, tags | `web/labels.js#labelPanel` | `/api/labels` |
| Pin to the rack | `web/rack.js#pin` | none |
| Computing terminal: modes, open files, saving, views | `web/pc.js` (`open`, `save`, `clear`, `leave`), connected by `web/app.js#pc.connect`, `web/settings.js#dressEditor` | `/api/file` with `If-Match` |
| One editor for all open files | `web/editor.js#createEditor`, `#createDocument`, bundled to `web/dist/editor.js` | none |
| CSV and TSV as a table | `web/table.js` | none |
| Disk, and the exchange of archive and terminal | `web/floppy.js#createScene`, `web/disk.svg`, poses shared with the slides in `web/optic.js` | none |
| Formatted Markdown | `web/markdown.js#formatted` | none |
| Split screen, drag between panes | `web/panes.js`, `web/app.js#folderUnder` | none |
| Live preview and console | `web/panes.js#openLive`, `web/bridge.js` | `/api/live`, `/live/{id}/…` |
| Slide viewer: pictures from a row, a rack tape or a file page (`web/app.js#look`) | `web/viewer.js#openViewer` holds what is shown, zoom and full screen; `web/optic.js#createScene` moves slide, viewer and view; test part `slides` | `/api/file` |
| Music | `web/player.js#playAudio`, `web/walkman.js` (`insert`, `eject` on the Eject key and after the last song, `back`), `web/cassette.js`, `web/shelve.js` (an upload is put into the list), `web/keychain.js` (`charmOf` draws the button that puts the player aside) (the charm is brushed, pulled, brings the player back), `web/rope.js` (how it hangs and moves) | `/api/file` |
| Video | `web/cinema.js#openCinema` (scenes, camera, full screen), `web/player.js#transport` (keys and sliders), `web/vcr.js` (slot and tapes, also on the sign-in page), `web/knob.js#turnable` (volume knob, also for the sounds knob of the television), `web/tube.js` (film and snow on the glass) | `/api/file` |
| Subtitles | `web/subtitles.js`, used by `web/cinema.js`; test part `subs` | `/api/list`, `/api/file` |
| Shortcut keys | the `keydown` listeners in `web/app.js`, `web/player.js`, `web/viewer.js` | none |

## Shared parts of the interface

| | |
|---|---|
| Elements, keys, page changes, calm mode | `web/dom.js` |
| Menus, dialogs, messages | `web/ui.js` |
| Requests, paths, news between panes | `web/server.js` |
| File types, icons | `web/files.js`, `web/pictures.js`, `web/icons.svg` |
| Choices of the owner, themes | `web/settings.js`, theme values at the top of `web/style.css` |
| When a sound plays, how loud, the static, the motors | `web/sound.js` |
| The sounds themselves, computed as samples, and the object each belongs to | `web/foley.js#objectOf`, prepared by `web/foley-worker.js` |
| Switch and volume of all sounds and of each object | `web/settings.js#mixer`, `web/sound.js#busOf`, knob in `web/app.js`; test part `mixer` |
| Sound measurements; before and after on one page | `web/tests/foley.mjs`; `web/tests/sounds/page.mjs` |
| Rules and table of all sounds, written by `web/tests/sounds/manifest.mjs` | `docs/sounds.md` |
| Ties a sound to the clock of an animation | `web/dom.js` `cue` |
| The cassette: drawing, look by name, flight into a machine | `web/cassette.js`, `web/walkman.js#createCassette`, `#arrival` |
| Flight into the screen, switching off | `web/door.js#dive`, `#switchOff` |

## The program

| Part | File | Notes |
|---|---|---|
| First setup: code, limits, one owner | `src/setup.rs`, routes in `src/web/setup.rs`, options in `src/main.rs`; `the_first_start_makes_one_owner_from_this_computer_only` in `src/web.rs` | `setup.json`, `setup.lock` |
| Sign-in, sessions, two-step, passkeys, limits on guesses | `src/auth.rs`, routes in `src/web/account.rs` | `account.json` |
| Addresses, devices, countries, access log | `src/visitor.rs` | `access.jsonl`, `countries.mmdb` |
| Long work, progress, log | `src/activity.rs` | `activity.jsonl` |
| One tree over folder and servers | `src/disk.rs` | `.servers/<name>/…` |
| The served folder | `src/storage.rs` | the only place that opens the owner's files |
| Archives | `src/archive.rs` | formats in `Format`, limits at the top |
| SFTP, FTP, FTPS | `src/remote.rs` | `servers.json`; `crypto()` is the one TLS provider |
| Git, GitHub | `src/git.rs`, `src/github.rs`, routes in `src/web/git.rs` | `github.json`; settings of a repository and its submodules are checked first (`check`) |
| Live previews | `src/web/live.rs` | |
| Uploads in pieces | `src/web/uploads.rs` | one hidden file per upload, kept for 24 hours |
| Share links | `src/shares.rs`, `src/web/shares.rs` | `shares.json`; follows moves |
| Keys: make, end, what each may do | `src/keys.rs#may`, routes in `src/web/account.rs` | `keys.json` |
| The drive (WebDAV): methods, locks, XML | `src/web/dav.rs`; `web/tests/drive.mjs`, with litmus where it is installed | locks only in memory |
| Pictures out of HEIC and RAW | `src/photos.rs`, `src/stills.rs` | `stills/` |
| Labels | `src/labels.rs` | `labels.json`; follows moves |
| Updates: look, check, replace, restart | `src/updates.rs` | `SILENTFILES_UPDATES`; keeps `silentfiles.previous` |
| Words for errors | `src/problem.rs` | |

Path of a change, for example a move: `web/app.js#place` → `web/activity.js#run` → `POST /api/move` → `src/web.rs#rename` →
`src/activity.rs` (job) → `src/disk.rs#rename` or `#carry` → `src/storage.rs` → `src/labels.rs#follow`.

## Tests and delivery

| | |
|---|---|
| Rust tests | `#[cfg(test)]` at the end of the module they test |
| Browser tests | `web/tests/`; `server.mjs` starts a program with a folder of its own |
| README pictures | `web/tests/pictures.mjs` |
| How changes are offered | `CONTRIBUTING.md`, `.github/pull_request_template.md`, `.github/ISSUE_TEMPLATE/` |
| CI | `.github/workflows/ci.yml`; `web/tests/server.mjs#shareOf` deals the tests out by `web/tests/durations.json` (renew: `web/tests/durations.mjs`). A test that fails gets one more try alone, and says so |
| Time of every run | `.github/times.mjs`, started by `.github/workflows/again.yml` |
| What a release waits for | `checks` in `.github/workflows/release.yml`: a green `ci.yml` for the same commit on main. The image that was tested is the one that is published |
| Runs that GitHub lost | `.github/workflows/again.yml`, decided by `.github/lost.sh`. A step that only downloads has a name with "Get " |
| Release | `.github/workflows/release.yml`, `install.sh`, `install.ps1`, `Dockerfile`, `compose.yaml` |

## Not covered by tests

- Pushing to GitHub with a real token, and an update from the real GitHub.
- Real phones, and Safari itself. WebKit stands in for it.
- The Termux build on a real device.
- Games on the television are a plan only: `docs/decisions/ADR-008-games-on-the-television.md`.
- `motion.mjs` runs by hand: its timing depends on the machine.
