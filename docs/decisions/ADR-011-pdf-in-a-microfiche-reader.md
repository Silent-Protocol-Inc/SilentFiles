# ADR-011: PDF files open in a microfiche reader, drawn by PDF.js

Status: accepted, December 2026

## Context

PDF files opened in a tab of the browser. That looks different in every browser, and phones often download the file instead. The
owner wanted PDF files to open over the page, as pictures do, in a machine of their own.

## Decision

- The machine is a microfiche reader. A sheet of film holds 98 pages, 14 by 7, so the film is also the overview of the document.
  The lens stands still and the tray moves the film, as on a real one.
- PDF.js draws the pages. Browsers have no interface that draws a page into an element, and the reader that is built into them
  can't be styled, moved or asked for its page number.
- PDF.js comes from npm as it is published, in the build for older browsers. `scripts/pack-pdf.sh` packs it with its fonts,
  character maps and decoders into one file, `web/dist/pdf.tar`, which is part of the program.
- The decoders are WebAssembly. Only the worker gets a policy that allows it. The page keeps the strict one, and scripts inside a
  PDF are never run.
- The page is drawn over a layer of real text, so it can be selected and read aloud by a screen reader.

## Consequences

- The program is about 4.5 MB larger. Nothing of it is loaded before the first PDF is opened.
- A fault in PDF.js is a fault here. A new version is one command and one commit.
- Links and the search inside a PDF are left to the reader of the browser, one key away.
