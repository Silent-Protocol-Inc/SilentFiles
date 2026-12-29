#!/usr/bin/env bash
# Packs PDF.js and what it needs into web/dist/pdf.tar. Run it with a version to update: scripts/pack-pdf.sh 6.5.438
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
npm pack --silent "pdfjs-dist@${1:?which version}" >/dev/null
tar -xzf ./*.tgz
from=$work/package
mkdir pack && cd pack
# The builds for older browsers, so that phones a few years old can read too.
cp "$from/legacy/build/pdf.min.mjs" pdf.js
cp "$from/legacy/build/pdf.worker.min.mjs" pdf.worker.js
cp "$from/LICENSE" LICENSE-pdfjs
cp "$from/cmaps/LICENSE" LICENSE-cmaps
cp "$from"/standard_fonts/LICENSE_* .
cp "$from"/cmaps/*.bcmap "$from"/standard_fonts/*.{pfb,ttf} .
cp "$from"/wasm/{jbig2,openjpeg,qcms_bg}.wasm .
for name in JBIG2 OPENJPEG PDFJS_JBIG2 PDFJS_OPENJPEG PDFJS_QCMS QCMS; do cp "$from/wasm/LICENSE_$name" .; done
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=2026-01-01 -cf "$root/web/dist/pdf.tar" -- *
sha256sum "$root/web/dist/pdf.tar"
