# ADR-002: The served folder is an open handle, not a path

## Status
Accepted

## Date
2026-12-23

## Context
The usual hole in a file manager is a path that leads out of the folder: `..`, an absolute path, a link, or a folder that becomes a
link between the check and the use.

## Decision
`storage.rs` opens the folder once with cap-std and does everything through that handle. Each part of a path is resolved inside it.

## Alternatives considered
- **Compare paths after `canonicalize`.** The file can change between the check and the use.
- **chroot or a container.** Needs root or Docker, and does not exist on Windows.

## Consequences
- Links that lead out of the folder are not followed.
- SilentFiles' own data can lie inside the served folder, for example when someone serves their home folder. Storage hides that
  one place by an extra check.
