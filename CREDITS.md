# Credits

SilentFiles draws its own mark, file icons, television, tapes, cassettes and player, and makes its sounds in the browser. The rest
comes from these projects, with thanks.

## In the interface

| | License | Source |
|---|---|---|
| Phosphor Icons (bold) | MIT | <https://phosphoricons.com> |
| Archivo Black | SIL OFL 1.1 | <https://github.com/Omnibus-Type/ArchivoBlack> |
| Barlow Condensed | SIL OFL 1.1 | <https://github.com/jpt/barlow> |
| Space Grotesk | SIL OFL 1.1 | <https://github.com/floriankarsten/space-grotesk> |
| IBM Plex Mono | SIL OFL 1.1 | <https://github.com/IBM/plex> |
| CodeMirror 6 and Lezer | MIT | <https://codemirror.net> |
| PDF.js | Apache 2.0 | <https://mozilla.github.io/pdf.js/> |

`web/dist/pdf.tar` holds PDF.js with what it needs to show any file: the character maps of Adobe, the Foxit and Liberation fonts, and
the decoders JBIG2 (PDFium), OpenJPEG and qcms. The license of each lies next to it in the same file.

The editor themes follow the palettes of One Dark, Dracula, Monokai, Nord, Tokyo Night, Gruvbox, Solarized and GitHub.

## In the program

The Rust packages and their versions are in [Cargo.lock](Cargo.lock). `deny.toml` lists the licenses that are allowed.
Small copies of pictures are made with [image](https://github.com/image-rs/image) (MIT or Apache 2.0), and HEIC photos are read with
[Heifer](https://github.com/HarpeLm/Heifer) (MIT or Apache 2.0). HEIC uses HEVC, which is covered by patents in some countries.

## Downloaded only when you ask

The country list for the access log is [IP to Country Lite by DB-IP](https://db-ip.com), CC BY 4.0.
