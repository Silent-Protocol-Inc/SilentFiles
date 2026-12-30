# Settings

SilentFiles takes one argument, the folder to open, and reads these environment variables. There is no configuration file.

| Variable | Default | Meaning |
|---|---|---|
| `SILENTFILES_PASSWORD` | made at the first start | At least 12 characters. A password that you choose in Settings wins over this one. |
| `SILENTFILES_SETUP` | the page in a terminal, a printed password elsewhere | How the first start goes. `no` always prints a password, `yes` always waits for the setup page, and an address such as `https://files.example.com` also allows the setup there. It has no effect once there is an owner. |
| `SILENTFILES_ADDR` | `127.0.0.1:8097` | The address and port to listen on. |
| `SILENTFILES_PROXY` | not set | `yes` behind a reverse proxy on another computer or outside the container, `cloudflare` behind Cloudflare. |
| `SILENTFILES_DATA` | see below | The folder for what SilentFiles remembers. |
| `SILENTFILES_UPDATES` | GitHub | `no` turns the search for updates off. An address replaces the one of GitHub; it has to answer in the same form. |

`SILENTFILES_PROXY` decides whom the program believes about a visitor's address. Requests from this computer may always name one
in `X-Forwarded-For`. With `yes`, every request may, so nothing but the proxy should reach the port. The limit on password
guesses counts by this address.

## Locked out

```sh
silentfiles --reset-sign-in ~/Documents
```

This resets how you sign in; your files stay as they are. The setup page does not come back: the next start prints a new password. Name the same folder that you serve, because every folder has its own
data.

## Files on disk

| System | Data folder |
|---|---|
| Linux, macOS, Termux | `~/.local/state/silentfiles/<folder>` |
| Windows | below `%LOCALAPPDATA%` |
| Docker | `/data` |

On Linux, macOS and Termux only your user can read it. When it lies inside the folder that you serve, SilentFiles hides it.

| File | Content |
|---|---|
| `account.json` | Password hash (Argon2id), your name and the one of this SilentFiles, email, two-step secret, public keys of passkeys, hashes of sign-ins |
| `setup.json` | A hash of the setup code, until the setup is finished |
| `activity.jsonl` | The latest changes |
| `access.jsonl` | The latest sign-ins and account events |
| `labels.json` | Colors, flags and tags |
| `shares.json` | Links for others, with hashes of their passwords |
| `keys.json` | Keys for drives and scripts: a hash of each, its name, what it may do and when it ends |
| `trash.json` | How long the trash keeps things, and since when each is in it |
| `versions/` | Earlier versions of texts, as they were |
| `stills/` | Small copies of pictures, up to 1 GB. You can delete it: they are made again |
| `github.json` | The GitHub token, if you connected an account |
| `servers.json` | Other servers, with their passwords or keys |
| `countries.mmdb` | The country list, if you downloaded it |
| `downloads/`, `remote/` | Archives for download and files from other servers, for a short time |

The GitHub token, and the passwords of other servers, are stored as they are, because SilentFiles has to send them. Protect a
backup of this folder like a password.

### Backup and restore

1. Stop SilentFiles, so that nothing is written during the copy.
2. Copy the data folder with its permissions, for example with `cp -a` or `tar`. Your own files are not in it; back them up too.
3. To restore, stop SilentFiles, put the folder back in its place and start it again.

The data folder is named after the folder that you serve. If that has another path on the new computer, name the restored folder
in `SILENTFILES_DATA`. It has to belong to the user who runs SilentFiles.

Appearance, view and editor choices stay in the browser that you made them in.
