# ADR-005: Archives in Rust libraries

## Status
Accepted

## Date
2026-12-23

## Context
People expect any archive to open, on every platform. Archives come from strangers.

## Decision
A Rust library for every format: zip, tar, sevenz-rust2, rars, flate2, bzip2, lzma-rust2, zstd and lz4_flex. What they unpack goes
through `archive.rs`, which limits items and bytes, and through the folder handle of ADR-002.

## Alternatives considered
- **The programs `7z`, `unrar` and `tar`.** Different on every system and often missing.

## Consequences
- The same formats and the same errors everywhere.
- Limits against archive bombs refuse some honest archives: over a million items, or over 1 GB and 250 times the packed size.
