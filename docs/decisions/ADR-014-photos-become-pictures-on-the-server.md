# ADR-014: HEIC and RAW photos become pictures on the server

Status: accepted, December 2026

## Context

iPhones save HEIC, which only Safari shows. Cameras save RAW, which no browser shows.

## Decision

- The server makes a JPEG when somebody looks at such a photo, in the size that the screen needs. It goes through the same limits
  and the same store as the small previews. The file itself is never changed, and a download is the original.
- HEIC is decoded by Heifer, a decoder in Rust without `unsafe` code. A decoder in the browser would need WebAssembly for the
  whole page, and the policy of the page would have to allow it.
- From a RAW file we take the largest JPEG that the camera put inside. Developing the sensor data needs a profile for every
  camera and gives another picture than the one the photographer saw.

## Consequences

- A large photo takes up to a few seconds the first time.
- A few cameras put no picture into the file. Then the viewer says that it can't show it and offers the download.
- HEIC uses HEVC, which is covered by patents in some countries. [CREDITS.md](../../CREDITS.md) says so.
