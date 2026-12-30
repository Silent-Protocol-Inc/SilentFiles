# Changelog

This project follows [semantic versioning](https://semver.org).

## [1.1.2]

- On phones, the list fills its width again when it is grouped. In the list and compact views it ended after two thirds.
- **Downloads in the app on an iPhone's home screen** open the share sheet, where **Save to Files** is. They ended on a preview
  without a way back. The same goes for "Open in its own tab" of a PDF, for recovery codes and for QR codes. A file can have up
  to 500 MB there; Safari has no such limit.
- On phones, the keys for a selection no longer lie inside the list, where an iPhone can cut them off.
- The keys on the page of a file have room for their words on phones, and the same shape as the other keys.
- The path above a file or folder starts at the nearest folder also in the editor.
- The View panel, the details and other windows stay clear of the clock and the home bar of a phone.
- The details open at their beginning on small screens. They opened scrolled down to the permissions.
- "Done" is on the screen on the smallest phones while you select.
- A phone on its side shows more of the list: search and keys share one line.

## [1.1.1]

- On phones, the menu of a folder opens also while the next folder is still being fetched.
- An open menu stays where it is when the list is drawn again, for example at the end of an upload. It jumped to the corner.

## [1.1.0]

- **Your files as a drive.** Finder, Windows Explorer, phone apps, rclone and other programs open the folder over WebDAV, at `/dav/`.
  What they replace or delete goes to the trash.
- **Keys for programs and scripts.** Settings, Drives makes a key that reads, or reads and changes, your files, until a day you
  choose. A key never reaches the account or the settings, and you can end it at once.
- **Word, Excel and PowerPoint files** open read only on a dot matrix printer: documents on fanfold paper, tables on paper with
  green bars, slides as cards. Nothing in a file runs, and nothing is loaded from other websites.
- **Photos from iPhones and cameras.** HEIC photos open in every browser. For RAW files the slide viewer shows the picture that the
  camera put inside. Both have previews in the list, and a download is always the original.
- **A QR code for every share link**, to scan or to save as a picture.
- **First setup in the browser.** The first start in a terminal prints a setup code and opens a page that asks for it. The sleeve on
  the shelf turns and carries the forms: your name and password, the folder, and a passkey or an authenticator app. Your owner tape
  goes into the recorder when the server has saved everything.
- The installer for Linux, macOS and Termux offers to start SilentFiles in a folder you choose. `--install-only` leaves that out.
- `--setup-code` prints a new code while SilentFiles runs, and `--open` opens the page in your browser.
- `SILENTFILES_SETUP` decides whether the first start uses the page. Docker, services and scripts get a printed password, as
  before. Existing accounts change nothing.
- Settings has names for you and for this SilentFiles. The second one is shown in the browser tab.
- When another program uses the port, the message says how to choose a different one.
- After a break in the network, "Connected" comes back within seconds. It could take half a minute.

## [1.0.1]

- When the folder can't be read again after an upload, the page says so. Before, the upload itself looked as if it had failed.
- iPhones and iPads also find the app icon at its usual address, `/apple-touch-icon.png`.

## [1.0.0]

The first version.

- **Files**: upload, download, copy, move, rename, duplicate, trash with undo. Four views, sorting, groups, filters, hidden
  files, tabs, colors, flags and tags. Select mode, right-click menus and shortcuts.
- **Uploads** of files and whole folders, by a key or dragged from the device onto the page or onto one folder. They go on
  after a broken connection. The finished cassette is put into its
  place in the list.
- **Search** in names and inside text files, in all files or one folder, by type, size and time.
- **Folder sizes** in the list, and **small copies of photos**, shown as instant prints.
- **Links for others** to a file or folder, or to put files into a folder, with an end date, limits and a password.
- **Microfiche reader** for PDF files: every page is a frame on a film that moves under a lens. Page numbers, zoom, turning, light
  text on dark, full screen, text that can be copied, and files with a password.
- **Unsaved text** survives a crash, and the **earlier versions** of a text can be brought back.
- **Details and permissions** of files, folders and archives, and a key that finds and repairs wrong ones.
- **Trash** that remembers where things were and puts them back, and empties itself after a time you choose.
- **Easy to find the way**: every page says where its back key leads, the keys on a phone have names, and pages needed less often
  are behind More. Menus start with what is needed most.
- **About page** with the version, a search for updates and a key that installs them.
- **Archives**: extract ZIP, 7Z, RAR and TAR; make ten kinds; download folders as any of them.
- **Computing terminal** for files with text. The file becomes a floppy disk, the archive rolls aside, and the terminal takes
  its place and reads the disk. It has a mode for code, plain writing, Markdown, settings files, tables and logs, keeps several
  files open, and grows to the full width or to a full screen with nothing but the text. Its display says "Saved" only after
  the server has stored the file.
- **Editor**: ten themes. Markdown as text, formatted or side by side. Live preview and console for HTML files.
- **Split screen** with up to four panes.
- **Git**: changes, differences, commits, branches, pull, push, clone, and a GitHub account.
- **Slide viewer** for pictures: each one becomes a mounted slide that goes into a lit viewer, with zoom and a full screen
  that shows nothing but the picture. On a phone held upright the viewer lies on its side for a wide picture, so that it
  fills the screen, or stays upright if you choose so.
- **Cassette player** for music. On Eject, and after the last song, the cassette goes back to its file.
- **Television with a recorder** that plays videos as tapes, with subtitles from `.srt` and `.vtt` files.
- **On the home screen** of a phone, or as an app on a computer.
- **Roadmap** in the program: what may come next.
- **Other servers** over SFTP, FTP and FTPS.
- **Security**: two-step sign-in, passkeys, signed-in devices, access log, activity log.
- **Television** in five sizes, chosen by the screen or by you, and five models: Classic, Walnut, Studio, Space age and
  See-through.
- **Standby picture**: after a minute without anybody, the television shows the logo and a retro desktop with the time and
  the date.
- **Archive machine** around the files, in the shell of the television: a display with the connection, tabs as index
  dividers, a slot for every record, and a display that counts records, selection and size.
- **Looks**: five themes, sounds computed in the browser without recordings, with a switch and a volume for each object, and a calm mode with less movement.
- **Busy SSH servers** that hang up during sign-in are asked again, up to three times.
- **Behind Cloudflare** an open page loads again by itself when the visitor has to be checked again, and never while something would
  be lost.
- **Runs on** Linux, macOS, Windows, Termux and Docker, with a one-line install.
