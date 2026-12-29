# Roadmap

What may come after version 1.0, most useful first. The order can change, and nothing here has a date.
[CHANGELOG.md](CHANGELOG.md) lists what is already in the program.

Impact is how much a feature helps somebody who uses SilentFiles every day. Difficulty is how much has to be built and kept safe.

## Priority 2: planned for 1.1

| Feature | What it gives you | Impact | Difficulty |
|---|---|---|---|
| WebDAV | Open your files as a drive in Finder, Windows Explorer and phone apps | High | Hard |
| HEIC and RAW photos | See pictures from iPhones and cameras in every browser | High | Hard |
| Word, Excel and PowerPoint | Read office documents without a download | High | Hard |
| API keys | Let your own scripts work with files, with a key you can end | Medium | Easy |
| QR code for share links | Pass a link to a phone without typing | Medium | Easy |

## Priority 3: planned for 1.2

| Feature | What it gives you | Impact | Difficulty |
|---|---|---|---|
| Accounts for other people | Each person has a folder and rights of their own | High for teams, low for one person | Hard |
| Several main folders | Two disks or folders side by side | Medium | Medium |
| Share links that allow editing | Let somebody change the files you share | Medium | Medium |
| More languages | Indonesian first | Medium | Medium |
| Duplicate finder | See files you keep twice and get the space back | Medium | Medium |

Accounts for other people would change a decision: version 1.0 has one owner. It needs a new
[decision record](docs/decisions/README.md) before any code.

## Priority 4: later, or never

| Feature | What it gives you | Impact | Difficulty |
|---|---|---|---|
| Album covers and song details | The artist, the album and the cover in the cassette player | Medium | Medium |
| Preview pictures for videos | A still in the list without loading the film | Medium | Hard |
| Read-only folders | Protect a folder from changes made by mistake | Low | Medium |
| Checksums | Compare a file with a published SHA-256 sum | Low | Easy |
| Company sign-in | OIDC and LDAP | Low | Hard |

## Left out on purpose

- **Shell commands from the browser.** One mistake there gives away the whole server.
- **Editing office documents.** That is a program of its own size.
- **A sync client.** WebDAV covers part of it.

## Have a say

Open an issue and tell us what you want to do, not only the feature. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to help.
