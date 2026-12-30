# Guide

## Finding your way

On a large screen the television shows the selected item: the first lines of a text, a picture or a frame of a video. The
cassette rack below holds what you opened lately and what you pinned. On a phone, a recorder at the bottom takes the place of
both.

When you leave the files alone for a minute, the television shows the logo and then the desktop of an old computer with the
time and the date. The next move of the pointer, press or key brings the picture back.

The television comes in five sizes: micro, compact, medium, big and large. It picks the one that leaves room for the rack of
cassettes on your screen. The key with a small television changes to the next size that fits, and at the size the screen would
pick, the screen decides again. Under a big or large set without room for the rack, only the storage stays.

**Settings, Appearance** has the sizes too, and five models: Classic, which follows the theme, Walnut, Studio, Space age and
See-through. Both choices are kept in this browser.

- **Select** lets you pull several items out of the shelf, like tapes: press the ones you want, and press again to put one back.
  On a desktop, Ctrl or Shift and a click do the same. **Done** ends it. On a phone the keys for the selection take the place of
  the machine, so they cover no file.
- **View** changes the layout, the order, groups and filters, and shows hidden files. **Count folder sizes** can be turned off
  there when the disk is slow.
- In the two icon views a picture is an instant photo that shows a small copy of it.
- **A right-click** on an item, or its ⋮, opens what you need most. **More** shows the rest: open in a new tab or in a split
  screen, colors and tags, pin, duplicate, compress.
- **`?`** shows every shortcut.

The files lie in a machine with the shell of the television. The lamp at the top says whether the server can be reached.
The display at the bottom counts the records, how many of them are selected, and the size of the files. On a phone the
machine makes room for the files, and the display of the television counts them.

Shared links, other servers, the access log, the shortcuts, updates and the roadmap have links at the top of the settings. On a
phone they are behind **More** in the bar at the bottom, together with **Sign out**. Every page has a key at the top that says where
it leads back to, such as "Back to Files". The back gesture of the phone does the same, and so does another press on the key of
the page that is open.

## Upload

**Upload** takes files or a whole folder. You can also drag both from your device onto the page: a slot comes up that says where
they will go, which is the folder under the pointer, or else the one that is open. A name that is taken gets a number, so nothing is
overwritten.

If the connection breaks, the tape deck waits and goes on from where it was. Files over 8 MB continue in the middle. After you
close the page, choose the same file for the same folder within 24 hours and it goes on too, as long as SilentFiles was not
restarted in between.

When an upload is done, its cassette leaves the deck and slides into its place in the list. A press anywhere skips this, and calm mode leaves it out.

## Search

The machine above the list opens when you use it. It searches **All files**, or only **This folder** and the folders in it.
Press `/` to type, and Enter or
**Find** to search at once. Its lamp says what it does and how many it found.

**Filter** narrows it by type, size and time of the last change. The chips below the machine show what is chosen; press one to
drop it. With a filter you can search without typing: all videos over 1 GB, for example.

The search looks at names first, then inside text files. A result shows the line, and opens there. It leaves out files over 4 MB,
`.git`, the trash and other servers, and stops after 200 files or eight seconds.

## Share links

**Share link** in the menu of a file or folder makes an address for people without an account. You choose how long it works, from
one hour to one year. They can look and download, and can't change anything. Hidden files stay hidden.

**Ask for files** in the menu of a folder makes a link the other way round: whoever has it can put files into that folder. They see
the name of the folder and what they sent themselves, nothing else, and can't replace or delete anything. You choose how many files
the link takes, how much together, and how long it works.

A **QR code** comes with every link, on a label that a phone can scan or that you save as a picture. It is left out while you use
SilentFiles at `localhost`, because such a link works on no other device.

Both kinds can ask for a password of at least 8 characters. Send it separately from the link.

**Shared links** lists every link, shows how often it was opened and ends it. A link follows its item to a new name, and
ends when the item goes to the trash. It starts with the address you use yourself, so open SilentFiles under its public address
before you make one for others.

## Copy, move, delete

Copy and move ask for a folder and show the whole old and new path. While the work runs, a tape deck shows it: the item is the
cassette on the left, the copy is the one on the right, and its label is printed as the bytes arrive. Stop ends the work. After a
move, the left cassette comes out.

Delete asks whether to use the trash or delete for good. Settings can turn that question off. Ctrl+Shift+Delete deletes for good
at once. The trash lies in `.trash` inside your folder.

In the trash, each item says which folder it came from. **Restore** puts it back there. A folder that is gone is made again, and a
name that is taken gets a number. Things that came to the trash with an older version go to the top folder.

Settings, **Empty the trash** lets things in the trash go for good by themselves after 7, 30, 90 or 365 days. It is off until you
choose a time, and the time counts from when an item came to the trash.

A move to another disk copies first and removes the original only when everything has arrived.

## Archives

**Extract** opens ZIP, 7Z, RAR and TAR. **Compress** and **Download** make ten kinds. For a folder, you choose whether folders
inside it come along.

SilentFiles refuses archives with more than a million items, and archives over 1 GB that unpack to more than 250 times their own
size.

## Editing

A file with text becomes a floppy disk. The archive rolls aside, a computing terminal takes its place, and the disk goes into
its drive. The file itself stays where it is. A press on the page or a key ends the movement early.

| Kind of file | How it opens |
|---|---|
| Code | With colors, line numbers and folding |
| Plain text | As pages to write on, with a count of words |
| Markdown | Formatted. **Edit text** shows the text, **Side by side** shows both |
| Settings files such as JSON and YAML | As code. For JSON, the line at the bottom says whether it is valid and where the mistake is |
| CSV and TSV | As a table. Press a cell and type to change it. **Edit text** shows the file as it is |
| Logs | Read only, with a filter for lines. **Allow changes** makes it a normal text |

Settings can make the text of Markdown files come first. Scripts in Markdown never run, and pictures from other websites are
shown as links.

**Save** or Ctrl+S stores the file. The display shows "Modified", "Writing" and then "Saved", which appears only after the
server has stored the file. If that fails, your text stays and the terminal offers to try again. If the file changed on the
disk in the meantime, SilentFiles says so and overwrites nothing by itself.

The list beside the text opens more files of the folder. They stay open together, each with its own cursor and undo steps, and
an asterisk marks the ones that are not saved. **Eject** gives the disk back and returns to the archive as you left it. If something
is not saved, it asks first.

**Expand** gives the terminal the whole width. The key with four corners shows only the text, and Esc brings the terminal back.

An HTML file opens with its preview and a console next to it. The preview runs apart from SilentFiles and can't reach your other
files or your sign-in. It has no internet until you press the globe above it.

### Unsaved text and earlier versions

While you type, the text is also kept in this browser. After a crash or a closed tab it is offered back when you open the file.

Each time you save, the text from before is kept: the latest 20 of a file, for files up to 4 MB, 500 MB together. **Earlier versions**
in the menu of the terminal shows them. Bringing one back puts it on the display; the file changes only when you save.

## Split screen

Ctrl+\\ or the key with two panes splits the screen, up to four times. Drag a pane by its title to put it elsewhere, drag the line
between panes to resize them, and drag files from one pane to another. On a phone, one pane shows at a time.

## Pictures

A picture becomes a mounted slide. It comes out of its row, or out of the rack, goes into the slot of a slide viewer that is
pushed in from the right, and the lamp comes on. The colors are those of the file; the glass only adds a faint reflection at its
edge. The display shows the name, the place in the folder, the size and the zoom.

- **←** and **→**, the two keys on the viewer or a swipe change the slide.
- **+**, **-**, the wheel, a pinch or a double-click zoom. Drag to move. **0** fits the picture to the glass.
- **F** goes through the glass: nothing but the picture on the whole screen. The keys come back when you move.
- **Eject**, or Escape, brings the slide back to its file.

On a phone held upright the viewer lies on its side for a wide picture, so that it fills the screen, and stands upright for a tall one.
To have it always upright, choose **Keep upright** under **Settings, Appearance, Slide viewer**, on the phone itself.

Press anywhere to skip the scene. In calm mode the viewer opens at once.

**Photos from iPhones and cameras** open too. SilentFiles turns a HEIC photo into a picture that every browser shows. A RAW file holds a
finished picture that the camera made, and the viewer shows that one. A few cameras leave it out; then only the download is
left. Downloads are always the original file.

## PDF files

A PDF becomes a sheet of film with every page as a tiny frame, 98 on a sheet. The film flies out of its row, goes under the pane of
a microfiche reader, and the tray moves it so that your page lies under the lens.

- **←** and **→**, Page Up and Page Down, or a swipe change the page. Or write a number, press a frame, or drag the film.
- **+**, **-** and a pinch zoom. **0** changes between the whole page and its full width.
- **R** turns the page, **N** shows light text on dark, **F** is the full screen.
- Text can be selected and copied. A locked PDF asks for its password.

Links inside a PDF and the search in it work after **Open in its own tab**, which uses the reader of your browser.

## Word, Excel and PowerPoint

These files are printed: the sheet goes into a dot matrix printer, and the paper comes out line by line. Word files are printed on
fanfold paper, tables on paper with green bars, and slides as cards.

- **←** and **→** change the sheet of a table or the slide. Or choose one by its name.
- **+** and **-** zoom. Text can be selected and copied.
- **Eject**, or Escape, tears the paper off and closes the printer.

You can read `.docx`, `.xlsx` and `.pptx` here, not change them. Fonts, line breaks and pages can differ from Office, and charts and
some drawings are only in the file itself; their place says so. A table shows the results that Excel saved, and nothing is
calculated again. Macros never run, pictures from other websites are not loaded, and a file with a password has to be downloaded.

## Details and permissions

**Details and permissions** in the menu of an item, or of the empty space for the folder itself, shows its size, its owner, what takes
the most space in a folder, and who may read, change and run it. The switches work for files, for folders, also with everything
inside, and for archives of every kind. An archive has its own permissions; what is packed in it keeps its own.

Settings, **Permissions and owners**, **Check the files** looks for files that you can't open, that belong to another user, or that
every user of the computer can change. It shows what it found and what it would do, and changes nothing before you press the key.
Giving files to another user needs the administrator, so SilentFiles shows the command for that.

## Music and video

A song opens in the cassette player, which stays open while you browse. The next songs of the folder follow. The small
charm at the top hangs the player on a keychain at the edge. Press or tap it, or pull it towards you with the mouse or a finger, and the player is back.
**Eject** stops the music: the player opens, the cassette goes back to its file, and the player leaves. The same happens after
the last song. Press **Play** on the way to go on listening.

A video becomes a tape. It comes out of its row, goes into the recorder of the television, and the view moves up to the screen.
On a phone the view goes down to a television below the files. Press anywhere to skip the scene. **Eject**, or Escape, brings the
tape back to its file. **F** shows the film alone on the whole screen. The knob sets the volume and snaps from step to step; on
phones that can, you feel each step. In calm mode there are no scenes.

**Subtitles** come from `.srt` and `.vtt` files in the same folder that begin with the name of the video, such as `Trip.srt` or
`Trip.id.srt`. The key **CC**, or **C**, goes through the languages and Off. SilentFiles remembers your choice.

What can play depends on your browser.

## Git

The Git page needs the `git` program. It shows changes, differences, branches and the last 60 commits, and commits, pulls and
pushes. Repositories whose settings could start other programs are refused.

To push to GitHub, connect an account in Settings with a
[fine-grained token](https://github.com/settings/personal-access-tokens) that has _Contents: Read and write_. Git sends the token
to github.com only.

## Other servers

The Servers page connects SFTP, FTP and FTPS servers. The first time, compare the fingerprint of an SFTP server with the one its
owner gave you. Files are fetched whole before they open, so a large video takes a moment.

Plain FTP sends passwords and files unprotected. Use it only inside your own network.

Items on other servers have no trash. A folder with links in it can't be moved away, because the links would be lost.

## Your files as a drive

1. Open **Settings, Drives** and press **Make a key**. Say where you will use it, whether it may change files, and how long it works.
2. Copy the key. It is shown only once.
3. Connect to the address that is shown with it, which ends in `/dav/`. Type any user name, and the key as the password.

| Program | Where |
|---|---|
| Finder | Go, Connect to Server |
| Windows Explorer | This PC, Map network drive. Windows accepts only an address with HTTPS |
| Linux | The file manager, Connect to Server, with `davs://` in front of the address |
| Phones | An app that can use WebDAV |
| rclone | A remote of the type `webdav`, vendor `other` |

What a program replaces or deletes goes to the trash. The hidden helper files that macOS leaves behind are the exception. Each
computer gets a key of its own, so that you can end one without the others.

### Scripts

The same key works for scripts, in a header:

```sh
curl -H "Authorization: Bearer $KEY" "https://files.example.com/api/list?path=Photos"
curl -H "Authorization: Bearer $KEY" "https://files.example.com/api/file?path=notes.txt"
curl -H "Authorization: Bearer $KEY" -T notes.txt "https://files.example.com/api/file?path=notes.txt"
```

A key reaches files, the search and the trash. Your account, share links, other servers, Git and the settings stay closed to it. The
addresses below `/api/` can change with a new version; `/dav/` will not.

## Account and security

**Names** in Settings are labels: yours, and one for this SilentFiles, which the browser tab shows.

In Settings you set an email, change the password, turn on two-step sign-in with any authenticator app, and add passkeys. Keep the
recovery codes somewhere safe. Passkeys need HTTPS and a name, or `http://localhost`.

**Access log** lists every sign-in with its address, device and time. To see countries, download the country list once. Looking up
an address then happens on your own computer.

## About and updates

**About and updates** shows the version and what SilentFiles is made of. **Check for updates** asks GitHub for the newest
version, only when you press it. **Update now** downloads it, compares its checksum, tries it, and restarts SilentFiles with it. The
version from before stays next to it as `silentfiles.previous`. Where SilentFiles can't replace itself, on Windows and in Docker, the
page shows the command to run.

**What comes next** opens the roadmap: what is planned, how useful it is, how hard it is to build, and what was left out on purpose.

## On your phone or as an app

**On this device** on the same page puts SilentFiles on the home screen or among your apps, where it opens without the bars of
the browser. This needs HTTPS. On an iPhone or iPad, use the steps shown there. Your files stay on the server, so it needs a
connection.

In the app on the home screen of an iPhone or iPad, a download opens the share sheet. Choose **Save to Files** to keep the file, or
send it to another app. When fetching takes longer than a moment, SilentFiles asks you to press **Save or share** first. Files over
500 MB have to be downloaded in Safari.

## Sounds and motion

The television answers every change of its picture with static: short for the next file, stronger for a new channel,
unsteady for a damaged file. On the sign-in page it has no
signal, and its static runs on until you are in. You can switch that off in the settings.
Browsers allow sound only after the first press, so a page that has just opened is silent.
[All sounds and the rules behind them](sounds.md).

Every kind of work has its own motor: copying runs two reels, moving is faster, downloads wind at high speed, archives are pressed
or unwound. Only one motor is heard at a time, it gets quieter after a few seconds, and it stops when the work stops. While music
or a film plays, all other sounds step back.

**Settings, Appearance, Sounds** has a switch and a volume for all sounds, and the same for each object: only the television, only
the cassette player, and so on. 50% is the start; 100% is louder. Off for all sounds is silent mode. The knob on the television
turns the main volume, and a press on it switches the sounds off and on. There is also a calm mode with less movement. SilentFiles also follows the
system setting for reduced motion.
