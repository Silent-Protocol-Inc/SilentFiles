# Settings

SilentFiles takes one argument, the folder to open, and reads these environment variables. There is no configuration file.

| Variable | Default | Meaning |
|---|---|---|
| `SILENTFILES_PASSWORD` | made at the first start | At least 12 characters. A password that you choose in Settings wins over this one. |
| `SILENTFILES_ADDR` | `127.0.0.1:8097` | The address and port to listen on. |
| `SILENTFILES_PROXY` | not set | `yes` behind a reverse proxy on another computer or outside the container, `cloudflare` behind Cloudflare. |
| `SILENTFILES_DATA` | see below | The folder for what SilentFiles remembers. |

`SILENTFILES_PROXY` decides whom the program believes about a visitor's address. Requests from this computer may always name one
in `X-Forwarded-For`. With `yes`, every request may, so nothing but the proxy should reach the port. The limit on password
guesses counts by this address.

## Locked out

```sh
silentfiles --reset-sign-in ~/Documents
```

This resets how you sign in; your files stay as they are. Name the same folder that you serve, because every folder has its own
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
| `account.json` | Password hash (Argon2id), email, two-step secret, public keys of passkeys, hashes of sign-ins |
| `activity.jsonl` | The latest changes |
| `access.jsonl` | The latest sign-ins and account events |
| `labels.json` | Colors, flags and tags |
| `github.json` | The GitHub token, if you connected an account |
| `servers.json` | Other servers, with their passwords or keys |
| `countries.mmdb` | The country list, if you downloaded it |
| `downloads/`, `remote/` | Archives for download and files from other servers, for a short time |

The GitHub token, and the passwords of other servers, are stored as they are, because SilentFiles has to send them. Protect a
backup of this folder like a password.

Appearance, view and editor choices stay in the browser that you made them in.
