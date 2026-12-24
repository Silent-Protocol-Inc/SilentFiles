# ADR-008: Pixel games on the television

## Status
Proposed. Planned for a release after 1.0; nothing of it is in 1.0.

## Date
2026-12-24

## Context
The television should also play small pixel games. A game is a file from somewhere, so it is as untrusted as a web page in the
preview. Phones hide the television in the file manager.

## Decision
A game is a folder ending in `.game` with a `game.json` (name, author, players) and a `game.js`. Opening it puts it on the
television.

**A game is a stranger.** It runs in a hidden frame with `sandbox="allow-scripts"`, served from `/live/` like an HTML preview
(ADR-006). It has no cookies, can't read files or call the server, and its content policy forbids the network.

**The frame and the page only exchange messages.** Every message is checked against this list, and anything else is dropped.

| From the game | Meaning |
|---|---|
| `ready` | It can start |
| `frame` with an `ImageBitmap` of 256 x 192 | The next picture, for `tube.update(picture)` |
| `sound` with a name or up to four tones | Played by `sound.js`, so the volume knob and Off hold |
| `save` with at most 64 kB of text | Kept in this browser under the path of the game |

| To the game | Meaning |
|---|---|
| `start` with the saved text | Begin |
| `input` with up, down, left, right, A, B, start | From keys, a gamepad or the keys on a phone |
| `pause`, `resume` | The tab is hidden, or another window is in front |

**The page keeps the clock.** It asks for a picture at each animation frame and not again before the last one has arrived. A game
that is silent for two seconds is stopped with a message, and the rest of SilentFiles keeps running.

**One module owns it,** `web/arcade.js`, with `insert(path)` and `eject()`. Previews wait while a game is in. Escape and the eject
key always work, because the page handles them before the game. Phones play in a window with the television and a key pad.

## What 1.0 already has
- `tube.update(picture)` changes the picture on the same channel, without tuning. It is what a game needs per frame.
- `/live/` serves strangers from their own origin with a secret id.
- `sound.js` makes tones without recordings, and `hushFor` silences the static.

## Order of work
1. `arcade.js` with the frame, the message check and one built-in game, on a computer.
2. Gamepad, pause and saving.
3. The window for phones.
4. A page on writing a game, with a template.

## Alternatives considered
- **A Web Worker.** Faster to start, but it has the origin of SilentFiles and could use the session.
- **WebAssembly emulators.** Large, and most game files for them can't be shared legally.
- **Drawing instructions in place of pictures.** Smaller messages, but a second drawing language to document.

## Consequences
- 256 x 192 pictures at 60 a second are about 12 MB a second between frame and page. To be measured on a phone in step 1.
- The format of a game becomes a promise after step 4, so it carries a version.
