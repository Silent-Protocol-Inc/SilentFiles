# ADR-001: One program, one owner, no database

## Status
Accepted

## Date
2026-12-23

## Context
SilentFiles is for one person who wants their files in a browser, on hardware from a phone with Termux to a server. Setting it up
should take one command.

## Decision
A single Rust program with the interface inside it. It serves one folder to one owner. What it remembers is a handful of small
files in a data folder.

## Alternatives considered
- **User accounts and rights.** Much of a file manager with many users is about who may do what. One owner needs none of it, and
  there is no wrong right to set. Two people can run two copies.
- **SQLite.** Useful for searching a lot of history. The logs are capped at 1,000 entries, and the rest is small.

## Consequences
- Installing is copying a file, and a backup is copying a folder.
- There are no share links and no second user. That needs a new decision.
