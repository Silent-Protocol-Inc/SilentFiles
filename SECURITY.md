# Security

## Report a problem

Please report it privately and not in a public issue: write to security@silentprotocol.top. Say what you did, what happened
and which version you used.

Fixes go into the latest version.

## What SilentFiles protects against

- **Strangers.** Every address except the pages themselves, sign-in, previews and share links with
  their secret ids, and `/health` needs a session or a key.
  Ten wrong passwords in a minute stop an address, a hundred stop everyone. Fifty wrong two-step codes stop codes for a day.
- **Strangers during the first setup.** The page takes a code of 128 bits that only the terminal shows, for 15 minutes and one use.
  It works at `127.0.0.1` and `localhost`, or at one address that you name before the start. Nothing is saved before the last
  step, and the setup never opens again once there is an owner ([ADR-012](docs/decisions/ADR-012-first-setup.md)).
- **Other websites.** Changes need a header that other sites can't send, and the cookie is `SameSite=Strict`.
- **Paths that lead out.** The served folder is an open handle ([ADR-002](docs/decisions/ADR-002-capability-folder.md)).
- **Visitors with a share link.** They can only read, only the shared item, without hidden names, and only until the link ends
  ([ADR-009](docs/decisions/ADR-009-share-links.md)).
- **Programs with a key.** A key has 256 random bits, an end date, and rights to read or to read and change. It reaches files and
  never the account, share links or settings, so whoever finds one can't lock you out. Only its hash is kept
  ([ADR-013](docs/decisions/ADR-013-the-drive-and-its-keys.md)).
- **Files as weapons.** Stored web pages come back as downloads. Previews run apart from SilentFiles
  ([ADR-006](docs/decisions/ADR-006-panes-are-frames.md)). Archives and repositories are checked before they are used.
- **A lost data folder, in part.** The password is an Argon2id hash, and sessions are stored as hashes. Tokens and passwords of
  other servers are not encrypted.

`web/tests/attack.mjs` tries this against the running program. CI also checks every package for known faults.

## What it does not protect against

- **Someone with your session or your computer.** The owner may do everything with the files, so whoever becomes the owner may too.
  Serve only the folder you need.
- **A share link that is passed on.** Whoever has the address can use it. Choose a short time.
- **A key that is lost.** It works like you for files until you end it. Give every device a key of its own, and end the one that is gone.
- **A network without HTTPS.** SilentFiles speaks plain HTTP. Use it on the same computer, through a tunnel, or behind a proxy with
  HTTPS.
- **A hostile page in the live preview** that tells its own folder's content to someone over WebRTC.

## Good habits

Turn on two-step sign-in or add a passkey. Look at the access log now and then. Keep `SILENTFILES_ADDR` on `127.0.0.1`.
