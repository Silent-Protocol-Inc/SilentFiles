# ADR-003: An interface without a framework

## Status
Accepted

## Date
2026-12-23

## Context
Every press has to show a result within 500 ms, also on a phone. The interface is one screen with many states and a lot of drawn
objects that move.

## Decision
Plain JavaScript modules and one stylesheet, built into the program. CodeMirror 6 is the only dependency that reaches the browser.
Deno bundles it and runs the tests.

## Alternatives considered
- **React, Svelte or Solid.** They would tidy up some code that keeps the page in step. They also add a build step, updates and
  code that runs before the first press works.
- **Rust in the browser.** One language, but another toolchain and a larger download.

## Consequences
- No build step while working on the interface: change a file and build the program.
- `app.js` has to keep the page in step by hand. New features go into modules of their own.
- `web/dist/editor.js` is committed and has to be rebuilt when CodeMirror changes.
