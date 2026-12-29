# ADR-007: Other servers as folders

## Status
Accepted

## Date
2026-12-24

## Context
SFTP, FTP and FTPS servers should feel like folders, with copying in both directions.

## Decision
Connected servers appear under `.servers/<name>`. `disk.rs` sends each path to the served folder or to a server. Files are fetched
whole into the data folder. At most six connections per server work at once.

## Alternatives considered
- **Mounting (FUSE, sshfs).** Needs rights and drivers that Termux and most containers do not have.
- **Reading pieces of remote files.** Faster for video, but every reader would need two ways.

## Consequences
- Opening a large file waits for all of it.
- FTPS uses TLS 1.2.
- Servers have no trash, and links on them can't be moved.
