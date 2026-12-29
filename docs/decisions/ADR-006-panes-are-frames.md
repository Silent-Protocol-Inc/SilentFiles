# ADR-006: Panes are frames, previews are strangers

## Status
Accepted

## Date
2026-12-24

## Context
Two needs look alike: up to four places side by side, each with every feature, and an HTML file running next to its source. The
second one runs code that may be hostile.

## Decision
A pane is SilentFiles itself in an iframe, with its own state. A preview is served from `/live/<id>/`, where the id is a secret,
with a sandbox policy that gives it an origin of its own. It has no cookie and reaches the internet only after a press.

## Alternatives considered
- **Several states in one page.** Every module would have to learn which pane it belongs to.
- **Previews on another port or domain.** Stronger, but one more thing to set up behind a proxy.

## Consequences
- Each pane costs the memory of one more page.
- A policy can't close every way out: in Chromium, WebRTC can send data past it. A hostile page could tell someone what is in its
  own folder. Open unknown pages in the editor only.
