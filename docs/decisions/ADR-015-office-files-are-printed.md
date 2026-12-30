# ADR-015: Office files are read in the browser and printed

Status: accepted, December 2026

## Context

Word, Excel and PowerPoint files could only be downloaded. Showing them like Office does needs a program such as LibreOffice on the
server, which is larger than SilentFiles many times over, or a service of somebody else, who would then get the files.

## Decision

- `web/office.js` reads the files itself. They are ZIP archives with XML inside, and the browser has a reader for both.
- It shows text, styles, lists, tables, pictures, number formats and simple shapes. Charts and other drawings are named at their place
  and not drawn.
- It builds elements and text and never HTML from a string. Links go only to `http`, `https` and `mailto`. Pictures come only out of
  the file. There is a limit for what one file may unpack to.
- The machine is a dot matrix printer, because these files are paper: fanfold for documents, green bars for tables, cards for slides.

## Consequences

- No new package, and nothing is loaded before the first of these files is opened.
- Pages and line breaks differ from Office. The guide says so.
- The older formats `.doc`, `.xls` and `.ppt` stay downloads.
