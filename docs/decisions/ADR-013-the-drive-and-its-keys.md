# ADR-013: The drive speaks WebDAV, and programs have keys of their own

Status: accepted, December 2026

## Context

People want their files in Finder, Windows Explorer and phone apps, and scripts want to work with them. All of these can send a
password, but none can answer a two-step code or a passkey. The password of the owner opens everything, also the account itself.

## Decision

- The drive is WebDAV at `/dav/`, class 1 and 2. Every system can open it without a program of ours.
- `src/web/dav.rs` answers the protocol itself. It sits on the same `disk.rs` as the page, so the folder handle, the trash and the
  "never half written" rule hold here too. The Rust packages for WebDAV bring their own way to files, which would go around them.
- Programs sign in with a key: 256 random bits, kept only as a hash, with an end date. The drive takes it as the password of Basic
  sign-in, scripts send it as a Bearer token. The password of the owner never opens the drive.
- What a key may do is a short list in `src/keys.rs`. A new route is closed to keys until somebody adds it there.
- What a program replaces or deletes goes to the trash. Drives have no undo of their own.
- Locks are kept in memory. They end with a restart, and the programs ask for new ones.

## Consequences

- Properties that programs want to store with a file are refused, because there is no place for them. Three litmus tests for locks
  and three for properties fail for that reason. The others pass, and `web/tests/drive.mjs` checks that this stays so.
- Windows refuses Basic sign-in without HTTPS, so there the drive needs a proxy with HTTPS.
