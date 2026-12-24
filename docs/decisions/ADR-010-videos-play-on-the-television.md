# ADR-010: Videos play on the television

Status: accepted, December 2026

## Context

Videos opened in a plain dark window over the page. Everything else in SilentFiles has a machine: music has the cassette
player, copying has the tape deck. The television stood next to the files and had nothing to do with films.

## Decision

- The television gets a recorder: a slot, tape keys and the volume knob. The sign-in page and the films use the same slot, from
  `web/vcr.js`.
- A film opens in a dialog that holds a second, larger set. The page behind and that set are scaled about the same point, by
  the same animation curve, so the small glass and the large one lie on each other at every moment. That gives one camera
  movement without a copy of the page.
- The film is drawn by the shader of the tube, `web/tube.js`, which already bends pictures. Snow and bad tracking are part of
  the same shader.
- On a full screen the browser shows the film itself, with nothing of the tube left.
- The television never moves, only the view does. Where no television with a slot is in view, as on phones, the page and the
  set pass by at the same speed, as if the eye went down from the files to a set below them.

## Consequences

- In front of the set a wide film is smaller than the window. The full screen key is one press away.
- Drawing a film through a shader costs more than showing it. When a computer draws more than about 20 frames in a row too
  late, the film itself is shown behind drawn glass. The same happens without WebGL.
- Every scene can be cut short: a press ends it, Escape turns it around, and with reduced motion there is none.
- The film starts only when its picture is found. It may start while the view is still moving.
- The scene takes about three seconds. The second press of a double-click does not count as a press that ends it.
