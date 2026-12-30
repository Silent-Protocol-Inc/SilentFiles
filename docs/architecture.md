# How SilentFiles is built

One Rust program serves a page, and the page talks to it over a small HTTP interface. Everything the browser needs is inside the
program.

```
browser ── web/*.js, style.css ──┐
                                 │ HTTP
src/web.rs ── routes, sign-in check, headers
  ├── web/account.rs   sign-in, two-step, passkeys, devices
  ├── web/setup.rs     the first setup, open until there is an owner
  ├── web/dav.rs       the folder as a WebDAV drive
  ├── web/git.rs       Git and GitHub
  ├── web/live.rs      preview of HTML files
  ├── web/servers.rs   other servers
  ├── web/shares.rs    share links, for the owner and for visitors
  └── web/uploads.rs   large files in pieces
        │
        ├── auth.rs      the account, one JSON file
        ├── keys.rs      keys for drives and scripts, and what each may do
        ├── setup.rs     the setup code and the one moment when an account is made
        ├── activity.rs  long work, its progress and the log
        ├── disk.rs      one tree over the folder and other servers
        │     ├── storage.rs  the served folder, through cap-std
        │     │     └── archive.rs
        │     └── remote.rs   SFTP, FTP, FTPS
        ├── git.rs       runs the git program
        ├── versions.rs, trash.rs   earlier texts; where trash came from and when it goes
        ├── stills.rs    small copies of pictures, in the data folder
        ├── photos.rs    pictures out of HEIC and RAW files
        ├── updates.rs   finds, checks and installs a new version
        └── labels.rs, shares.rs, visitor.rs, github.rs, problem.rs
```

## Rules that hold everywhere

**Only `storage.rs` touches the served folder.** It resolves every path inside an open folder handle (cap-std), so `..`, absolute
paths and links can't lead out. `git.rs` is the exception: it starts `git` in a folder that it has checked itself.

**A file is never half written.** New content goes to a hidden file next to its place and takes the name in one step.

**Nothing is overwritten by accident.** Reading a file gives its version. Saving names that version and fails if the file has
another one by now.

**Long work does not hold a request.** It starts a job, and the page asks `/api/activity` how it goes.

**An upload in pieces is one hidden file.** `uploads.rs` knows how much has arrived and takes a piece only at that place, so a repeated
or lost piece can't damage the file. It gets its name when it is complete.

**An unknown address is a page only for people.** A browser gets the page with status 404, and the page says what is missing. Programs
and everything below `/api/` get an empty 404.

**Every private route is behind one layer.** `web/tests/attack.mjs` reads the routes from the source and tries each of them
without a session.

**Errors say what happened.** `problem.rs` turns system errors into sentences for the owner.

## The page

Plain JavaScript modules without a framework. `dom.js` builds elements, `server.js` talks to the program, `app.js` holds the file
views. Only the editor and the Markdown reader are bundled: `deno task build` packs CodeMirror and Lezer into `web/dist/editor.js`, which is committed, so building
the program needs no JavaScript tools.

PDF.js comes ready made from npm. `scripts/pack-pdf.sh` packs it with its fonts and decoders into `web/dist/pdf.tar`, and `web.rs` serves
the parts one by one. Only the worker of PDF.js may run WebAssembly, by a policy of its own; the page may not.

`office.js` reads Word, Excel and PowerPoint files in the browser, without a library ([ADR-015](decisions/ADR-015-office-files-are-printed.md)).
It builds elements and text, never HTML from a string, and asks for nothing outside the file.

`markdown.js` builds every element itself and never passes text to the browser as HTML, so nothing in a file can run.

Files are served as `/assets/<version>/<name>`, so a new version has new addresses.

Movement uses only transforms and `opacity`. CSS filters are not used on anything that moves or changes: Safari's engine
stopped for more than a second when one was repainted. The one exception is a still page of a PDF, shown as light text on dark.

## Tests

| | |
|---|---|
| `scripts/check.sh` | Format, lint and the Rust tests |
| `deno task test:e2e` | Every feature in a real browser, on desktop, tablet, phone and 320 px. `ENGINE=webkit` for Safari's engine |
| `deno task test:press` | Presses every button; each must answer within 500 ms |
| `deno task test:load` | Benchmark, 200 clients at once, races, broken uploads, crashes while saving |
| `deno task test:attack` | Strangers, other websites, paths that lead out, guesses, floods |
| `deno task test:servers` | Real SFTP, FTP and FTPS servers, from `web/tests/servers/` |
| `deno task test:update` | A changed download that must be refused, and a real update with its restart |
| `web/tests/motion.mjs` | Dropped frames and jumps in every movement |
