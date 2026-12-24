# Guide

## Finding your way

On a large screen the television shows the selected item: the first lines of a text, a picture or a frame of a video. The
cassette rack below holds what you opened lately and what you pinned. On a phone, a recorder at the bottom takes the place of
both.

- **Select** marks several items. On a desktop, Ctrl or Shift and a click do the same.
- **View** changes the layout, the order, groups and filters, and shows hidden files.
- **A right-click** on an item, or its ⋮, opens everything you can do with it.
- **`?`** shows every shortcut.

## Copy, move, delete

Copy and move ask for a folder and show the whole old and new path. While a long copy runs, a tape deck shows how far it is.

Delete asks whether to use the trash or delete for good. Settings can turn that question off. Ctrl+Shift+Delete deletes for good
at once. The trash lies in `.trash` inside your folder.

A move to another disk copies first and removes the original only when everything has arrived.

## Archives

**Extract** opens ZIP, 7Z, RAR and TAR. **Compress** and **Download** make ten kinds. For a folder, you choose whether folders
inside it come along.

SilentFiles refuses archives with more than a million items, and archives over 1 GB that unpack to more than 250 times their own
size.

## Editing

Text files open in the editor. Ctrl+S saves. If the file changed on the disk in the meantime, SilentFiles says so and overwrites
nothing by itself.

An HTML file opens with its preview and a console next to it. The preview runs apart from SilentFiles and can't reach your other
files or your sign-in. It has no internet until you press the globe above it.

## Split screen

Ctrl+\\ or the key with two panes splits the screen, up to four times. Drag a pane by its title to put it elsewhere, drag the line
between panes to resize them, and drag files from one pane to another. On a phone, one pane shows at a time.

## Music and video

A song opens in the cassette player, which stays open while you browse. The next songs of the folder follow. **–** puts it away; a
keychain with a small cassette stays at the edge and brings it back. What can play depends on your browser.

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

## Account and security

In Settings you set an email, change the password, turn on two-step sign-in with any authenticator app, and add passkeys. Keep the
recovery codes somewhere safe. Passkeys need HTTPS and a name, or `http://localhost`.

**Access log** lists every sign-in with its address, device and time. To see countries, download the country list once. Looking up
an address then happens on your own computer.

## Sounds and motion

The television hisses softly wherever it is in view, and stops for music and films. Settings can switch that off. Browsers allow sound only after the first press, so a
page that has just opened is silent.

Settings has the volume, a switch for the ticks while pointing, and a calm mode with less movement. SilentFiles also follows the
system setting for reduced motion.
