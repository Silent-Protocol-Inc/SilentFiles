// Knows file types: how to show them and which icon they get. The icons are drawn for SilentFiles: a sheet with a cut
// corner and a tape spine, a picture and the short name of the format.

import { pictureOf } from "./pictures.js";

/** Symbols on a 16 by 16 grid, drawn as lines, for everything that is not code. */
const SYMBOLS = {
  angle: "M5.500 3 1 8l4.500 5M10.500 3 15 8l-4.500 5",
  bars: "M2 2v12h12M5.500 11V8M9 11V4.500M12.500 11V7",
  book: "M8 3.500C6 2 4 2 2 2.500v11c2-.5 4-.5 6 1 2-1.500 4-1.500 6-1v-11c-2-.5-4-.5-6 1zM8 3.500v11",
  box: "M8 1l6 3v8l-6 3-6-3V4zM2 4l6 3.200L14 4M8 7.200V15",
  braces: "M6 2C3 2 5 7 2 8c3 1 1 6 4 6M10 2c3 0 1 5 4 6-3 1-1 6-4 6",
  branch: "M4 5v6M4 9.500c5 0 8-.5 8-3.500M4 2a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3M4 11a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3M12 3a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3",
  calendar: "M2 3.500h12V14H2zM2 7h12M5 1.500v3.500M11 1.500v3.500",
  chip: "M4 4h8v8H4zM6 1v3M10 1v3M6 12v3M10 12v3M1 6h3M1 10h3M12 6h3M12 10h3",
  crates: "M1 9h4.500v5H1zM5.500 9H10v5H5.500zM10 9h4.500v5H10zM3.500 4H8v5H3.500zM8 4h4.500v5H8z",
  cup: "M2 6h9v4a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4zM11 7h1.500a2 2 0 0 1 0 4H11M5 1v2.500M8 1v2.500",
  disc: "M8 1.500a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13M8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4",
  drop: "M8 1.500C5 5.500 3.500 7.500 3.500 10a4.500 4.500 0 0 0 9 0c0-2.500-1.500-4.500-4.500-8.500zM6 10.500a2 2 0 0 0 2 2",
  drum: "M2 4c0-3 12-3 12 0v8c0 3-12 3-12 0zM2 4c0 3 12 3 12 0M2 8c0 3 12 3 12 0",
  eye: "M1 8c4-6.500 10-6.500 14 0-4 6.500-10 6.500-14 0zM8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4",
  film: "M2 3h12v10H2zM5 3v10M11 3v10M2 8h3M11 8h3",
  flame: "M8 1.500c.5 3 4.500 4.500 4.500 8.500a4.500 4.500 0 0 1-9 0c0-1.800.8-3 2-4 0 1.500.7 2.200 1.500 2.500C7 6 7 3.500 8 1.500z",
  flask: "M6 1.500h4M7 1.500V6l-4.500 8h11L9 6V1.500M5 10h6",
  gear: "M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6M8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.500 1.500M11.500 11.500 13 13M13 3l-1.500 1.500M4.500 11.500 3 13",
  gem: "M4 2.500h8l3 3.500-7 8-7-8zM1 6h14M5.500 6 8 14l2.500-8",
  glyph: "M1.500 13 6 2.500l4.500 10.500M3 9.500h6M14 7.500v5.500M14 9a2 2.200 0 1 0 0 2.500",
  grid: "M2 3h12v10H2zM2 6.500h12M2 10h12M6.500 3v10",
  hash: "M6 2 4.500 14M11.500 2 10 14M2 6h12.500M1.500 10H14",
  helix: "M4 1c0 5 8 5 8 10v4M12 1c0 5-8 5-8 10v4M5 3h6M5 13h6",
  hex: "M8 1l6 3.500v7L8 15l-6-3.500v-7zM8 5l2.600 1.500v3L8 11 5.400 9.500v-3z",
  key: "M5 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6M8 8h7v3M11.500 8v2",
  lambda: "M4 2h2l6 12M7.300 6 3 14",
  layers: "M8 2l6.500 3.500L8 9 1.500 5.500zM1.500 8.500 8 12l6.500-3.500M1.500 11.500 8 15l6.500-3.500",
  lines: "M2 4h12M2 8h12M2 12h7",
  lock: "M3 7h10v7H3zM5 7V5a3 3 0 0 1 6 0v2M8 10v1.500",
  mail: "M1.500 3.500h13v9h-13zM1.500 4 8 9l6.500-5",
  moon: "M10.500 2A6.300 6.300 0 1 0 14 10.500 5.500 5.500 0 0 1 10.500 2z",
  mouse: "M4 2l8.500 6.500-4 .8L6.500 13z",
  nodes: "M5.500 1.500h5v4h-5zM1 10.500h5v4H1zM10 10.500h5v4h-5zM8 5.500V8M3.500 10.500V8h9v2.500",
  note: "M4 1.500h9.500v13H4zM2 4.500h3.500M2 8h3.500M2 11.500h3.500",
  page: "M3 1.500h7l3 3v10H3zM10 1.500v3h3",
  person: "M8 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6M2.500 14.500c.5-5 10.500-5 11 0",
  picture: "M2 3h12v10H2zM2 11.500 6 7l3 3 2-2 3 3.500",
  play: "M4 2l9.500 6L4 14z",
  pluses: "M4.500 5v6M1.500 8h6M11.500 5v6M8.500 8h6",
  prompt: "M2 3.500 6.500 8 2 12.500M8.500 12.500H14",
  rows: "M2 2.500h12v4H2zM2 9.500h12v4H2zM4.500 4.500h.1M4.500 11.500h.1",
  scales: "M8 1.500v13M4.500 14.500h7M2.500 4h11M2.500 4 .8 9h3.400zM13.500 4l-1.700 5h3.400z",
  scroll: "M4 2h9v9.500M4 2a2 2 0 0 0-2 2v1.500h2zM4 2v10a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2v-.5H8v.5a2 2 0 0 1-2 2",
  sliders: "M3 2v12M8 2v12M13 2v12M1 10h4M6 5h4M11 11h4",
  snake: "M13 3.500H6a2.700 2.700 0 0 0 0 5.400h4a2.500 2.500 0 0 1 0 5H2.500M12.500 1.500v2",
  spark: "M9 1 3 9h4.500L6.500 15 13 6.500H8.500z",
  speed: "M1 4.500h5M3 8h4M1 11.500h5M9 3l5 5-5 5",
  stack: "M8 1.500 14 5 8 8.500 2 5zM2 5v6l6 3.500 6-3.500V5M8 8.500v6",
  star: "M8 1.500l2 4.300 4.700.5-3.500 3.200 1 4.700L8 11.800l-4.200 2.400 1-4.700L1.300 6.300l4.700-.5z",
  tag: "M5 4 1 8l4 4M11 4l4 4-4 4M9.300 2.500 6.700 13.500",
  wave: "M2 6v4M5 3v10M8 5v6M11 2v12M14 6v4",
  wing: "M1.500 3c3 5 7 8 12 9.500M4.500 2.500C6.500 6 10 8.500 14 9.500M8.500 2.500c1 2 3 3.500 5.500 4.200M1.500 9c2 3 6 5 10 5",
  zip: "M6 2h2v2.200h2v2.200H8v2.200H6M6 10.500h4V14H6z",
};

// extensions | short name | color | symbol
const CODE = `
js mjs cjs|JS|#f4d53d|letters
ts mts cts|TS|#5b9bf0|letters
jsx|JSX|#7fe0f2|atom
tsx|TSX|#4aa8e0|atomTyped
vue|VUE|#5fd39b|mountains
svelte|SVL|#ff7a4d|flame
astro|AST|#c79bff|rocket
html htm xhtml|HTM|#ff8552|globe
css|CSS|#6aa8ff|brush
scss sass|SCS|#f084b6|roller
less|LES|#7f95e0|drops
styl|STY|#a3d977|pencil
json jsonc json5 webmanifest|JSN|#e8c26a|braces
xml xsd xsl xslt plist|XML|#a8c97f|tag
yaml yml|YML|#f08a8a|outline
toml|TOM|#d49a6a|sliders
ini cfg conf properties editorconfig|CFG|#a9b4c2|sliders
rs|RS|#f0915a|crab
go|GO|#6fd8ea|gopher
py pyw pyi|PY|#ffd65c|snake
ipynb|NB|#ff9f45|notebook
rb erb gemspec|RB|#ff6f75|gem
php phtml|PHP|#a8aef0|elephant
java|JV|#ff9b62|cup
class jar war|JAR|#d98a5c|jar
kt kts|KT|#c08bff|island
scala sc|SCA|#ff7d7d|stairs
groovy|GRV|#6fc7d1|record
gradle|GDL|#7fc4b0|elephantTools
clj cljs edn|CLJ|#9ada6f|lambdaParens
swift|SWF|#ff8a5c|swallow
m mm|OBJ|#8fb3ff|chip
c|C|#8cb6e8|bigC
h hpp hh hxx|H|#c3a5ea|bigH
cpp cc cxx ino|C++|#6f9df2|bigCpp
cs csx|C#|#a07be8|sharp
vb|VB|#7d8bea|window
fs fsx fsi|F#|#66c5e8|fork
dart|DRT|#5cc8f5|dart
lua|LUA|#8794ff|moon
pl pm|PL|#8fb0c9|camel
r rmd|R|#8db4f2|chart
jl|JL|#b58de0|juggler
ex exs|EX|#a98bd1|potion
erl hrl|ERL|#f0708f|phone
hs lhs|HS|#a392d6|lambda
ml mli|ML|#f2a65a|camel2
elm|ELM|#7ccbe0|tree
lisp el scm rkt|LSP|#b7d38c|parens
zig|ZIG|#f7b046|bolt
nim|NIM|#f5dc6b|crown
v sv vhd vhdl|HDL|#86c9b0|signal
asm s|ASM|#b8bec8|chip
wasm wat|WSM|#9087f5|cube
sol|SOL|#b2b7c4|links
cob cbl|COB|#7ea6c9|reels
f f90 f95 for|FOR|#a98fd6|punchcard
pas dpr|PAS|#f2cf63|triangle
matlab mlx|MAT|#f0925f|peaks
sh bash zsh fish ksh|SH|#a6e07a|shell
ps1 psm1 psd1|PS|#6ea2f0|shellBolt
bat cmd|BAT|#c6ccd4|bat
awk sed|AWK|#a9c98b|auk
vim|VIM|#7cc98a|pencil
sql|SQL|#f2a7c3|drum
graphql gql|GQL|#f277c0|web
prisma|PRS|#8fa6b8|cube
proto|PB|#7fc7a8|web
tf tfvars hcl|TF|#a184f0|blocks
nix|NIX|#86b9f0|flake
cmake|CMK|#83c17f|hammer
diff patch|DIF|#8fd694|plusMinus
hbs mustache ejs njk liquid|TPL|#f0a35e|mustache
pug|PUG|#c9a08a|pug
glsl vert frag wgsl hlsl|GPU|#8be0c0|sphere
gd|GD|#7fb4e0|gamepad
tex bib|TEX|#7cc7bd|sigma`;

const TEXT = `
txt text|TXT|#f5f2e9|lines
md markdown mdx|MD|#b9d3ff|hash
rst adoc org|DOC|#d3c7a8|lines
log|LOG|#c3c9a4|rows
csv tsv|CSV|#8fdc9f|grid
srt vtt ass|SUB|#e3c0f0|lines
env|ENV|#f2e07a|key
ics|ICS|#ff9d8f|calendar
vcf|VCF|#a8d8c9|person`;

const IMAGE = `
heic heif hif|HEI|#e0b8d8|picture
cr2 cr3 nef nrw arw sr2 dng raf orf rw2 pef srw|RAW|#c9b8a0|eye
png|PNG|#87dde9|picture
jpg jpeg|JPG|#9fd0ff|picture
gif|GIF|#c7a5ff|picture
webp|WBP|#8fe3c0|picture
avif|AVF|#a4e08b|picture`;

const DRAWING = `
svg|SVG|#ffc15c|nodes
ico icns|ICO|#b6cbe8|star
bmp tif tiff|BMP|#b7c6cf|picture
raw|RAW|#c9b8a0|eye
psd psb|PSD|#6fb7ff|layers
ai eps|AI|#ffab4d|mouse
fig sketch xd|UI|#f59ad8|mouse
blend|BLD|#ffa35c|box
obj stl fbx gltf glb 3mf step stp|3D|#9fc6b8|box
dwg dxf|CAD|#f08f7a|mouse`;

const VIDEO = `
mp4 m4v|MP4|#9db1ff|film
webm|WBM|#7fd6c2|film
mov|MOV|#c6b6ff|film`;

const AUDIO = `
mp3|MP3|#f29bc1|wave
m4a|M4A|#ffb0a0|wave
ogg oga opus|OGG|#f0c078|wave
wav|WAV|#a0d8ef|wave
flac|FLC|#d7a8f0|wave`;

const PDF = "pdf|PDF|#ff7a70|page";
const OFFICE = `
docx docm|DOC|#7fb0ff|page
xlsx xlsm|XLS|#79d08f|grid
pptx pptm ppsx|PPT|#ff9a66|bars`;

const ARCHIVE = `
zip|ZIP|#e5c07b|zip
gz tgz bz2 xz zst br|GZ|#cfae83|zip
tar|TAR|#bfa389|box
7z|7Z|#c9cdb0|zip
rar|RAR|#d99ab8|zip
iso img dmg vhd vmdk qcow2|ISO|#b0bfd0|disc
deb rpm apk ipa msi pkg appimage snap flatpak|PKG|#b5d08a|box`;

const FILE = `
mkv avi wmv flv mpg mpeg|VID|#8c9bd9|film
aac wma aiff mid midi|AUD|#cf95b0|wave
exe com app|EXE|#a5b8e8|play
dll so dylib o a lib|LIB|#b3b3c6|gear
bin dat|BIN|#acb1b8|chip
doc odt rtf pages|DOC|#7fb0ff|page
xls ods numbers|XLS|#79d08f|grid
ppt odp key|PPT|#ff9a66|bars
epub mobi azw3|EPB|#a7dba0|book
db sqlite sqlite3 mdb|DB|#c6a7e8|drum
parquet avro arrow feather|DAT|#87c5d6|drum
ttf otf woff woff2 eot|FNT|#f0d9a0|glyph
pem crt cer der p12 pfx|CRT|#f2c879|scroll
pub asc gpg pgp sig|KEY|#f2e07a|key
eml msg mbox|EML|#ffc6a8|mail
torrent|TOR|#9ed99a|nodes
bak old orig swp tmp|BAK|#9aa2ac|disc
part crdownload|DL|#8c939c|disc
pcap har|NET|#8fc0c0|nodes`;

/** Files known by their whole name. */
const NAMES = `
dockerfile containerfile docker-compose.yml docker-compose.yaml compose.yaml compose.yml .dockerignore|DKR|#6bb8ff|whaleShip
makefile gnumakefile justfile rakefile taskfile.yml|MK|#e0b27a|hammer
cargo.toml cargo.lock rust-toolchain.toml rustfmt.toml|CRG|#e8a06a|crate
package.json package-lock.json .npmrc|NPM|#ff7f7f|parcel
yarn.lock pnpm-lock.yaml bun.lock bun.lockb|LCK|#f5b26b|lock
composer.json composer.lock gemfile gemfile.lock pipfile pipfile.lock poetry.lock go.mod go.sum|DEP|#c9b58f|parcel
requirements.txt pyproject.toml setup.py|PIP|#ffe08a|snake
tsconfig.json jsconfig.json|TSC|#7fb0f5|sliders
.gitignore .gitattributes .gitmodules .gitkeep|GIT|#ff8a65|branch
license license.txt license.md copying notice|LIC|#e8dca0|scales
readme readme.md readme.txt|READ|#d6ff3f|book
changelog.md changelog history.md|LOG|#b8d8a0|scroll
.env.local .env.example .env.production|ENV|#f2e07a|key
.htaccess nginx.conf caddyfile|WEB|#7fd19a|servers
.bashrc .zshrc .profile .bash_profile .vimrc|RC|#a6e07a|shell
jenkinsfile vagrantfile procfile|CI|#a9c0d8|robot
cmakelists.txt|CMK|#83c17f|hammer
robots.txt|BOT|#b9c4d0|robot`;

const types = new Map();
const names = new Map();
const fill = (target, kind, group, table) => {
  for (const line of table.trim().split("\n")) {
    const [keys, label, color, symbol] = line.split("|");
    for (const name of keys.split(" ")) target.set(name, { kind, group, label, color, symbol });
  }
};
fill(types, "code", "Code", CODE);
fill(types, "text", "Documents", TEXT);
fill(types, "image", "Images", IMAGE);
fill(types, "file", "Images", DRAWING);
fill(types, "video", "Videos", VIDEO);
fill(types, "audio", "Audio", AUDIO);
fill(types, "pdf", "Documents", PDF);
fill(types, "office", "Documents", OFFICE);
fill(types, "archive", "Archives", ARCHIVE);
fill(types, "file", "Other files", FILE);
fill(names, "code", "Code", NAMES);
for (const name of ["mkv", "avi", "wmv", "flv", "mpg", "mpeg"]) types.get(name).group = "Videos";
for (const name of ["aac", "wma", "aiff", "mid", "midi"]) types.get(name).group = "Audio";
for (const name of "doc odt rtf pages xls ods numbers ppt odp epub mobi azw3".split(" ")) types.get(name).group = "Documents";

const UNKNOWN = { kind: "file", group: "Other files", label: "", color: "#acb1b8", symbol: "page" };
const FOLDER = { kind: "folder", group: "Folders", label: "", color: "#e0a83f", symbol: "" };

export const GROUPS = ["Folders", "Images", "Videos", "Audio", "Documents", "Code", "Archives", "Other files"];

export function typeOf(name, dir = false) {
  if (dir) return FOLDER;
  const lower = name.slice(name.lastIndexOf("/") + 1).toLowerCase();
  return names.get(lower) ?? types.get(lower.slice(lower.lastIndexOf(".") + 1)) ?? UNKNOWN;
}

/**
 * What the server needs to find a group: endings and whole names, or all others after a "!". Folders are "/". Some names
 * belong to another group than their ending, so `typeOf` has the last word about what comes back.
 */
export function endingsOf(group) {
  if (group === "Folders") return "/";
  const known = [...types, ...names];
  const list = (test) => known.filter(([, type]) => test(type.group)).map(([key]) => key).join(",");
  return group === UNKNOWN.group ? `!${list((other) => other !== group)}` : list((other) => other === group);
}

/** Photos that only some browsers show, or none. The server makes a picture of them that all can. */
const DEVELOPED = /\.(heic|heif|hif|cr2|cr3|nef|nrw|arw|sr2|dng|raf|orf|rw2|pef|srw)$/i;
export const isDeveloped = (path) => DEVELOPED.test(path);

export const kindOf = (name) => typeOf(name).kind;

// The drawing, on a 40 by 40 grid. The picture tube uses the same shapes on a canvas.
export const SHEET = "M7 2h21l9 9v24a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3z";
export const SPINE = "M7 2h3v36H7a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3z";
export const CORNER = "M28 2v6a3 3 0 0 0 3 3h6z";
export const FOLDER_BACK = "M4 6h12l4 5h14a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z";
export const FOLDER_FRONT = "M7 17h27a3 3 0 0 1 3 3v13a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V20a3 3 0 0 1 3-3z";

/** Longer names get smaller letters, so every name fills the same width. */
const letterSize = (label) => [0, 13, 13, 12, 10][label.length];

/** What stands on the sheet, for both the page and the canvas: paths in groups with a place, and a text. */
export function face({ label, color, symbol }) {
  const ink = "#101114";
  if (symbol === "letters") return { groups: [{ x: 12, y: 13, scale: 1, parts: [{ d: "M0 0h23v21H0z", fill: ink }] }], text: { label, x: 23.5, y: 30.5, size: 20, color } };
  const text = label && { label, x: 23.5, y: 36, size: letterSize(label), color: ink };
  const parts = pictureOf(symbol, color);
  if (parts) return { groups: [{ x: 12.700, y: 7, scale: 0.9, parts }], text };
  const line = [{ d: SYMBOLS[symbol], stroke: ink, width: 1.7 }];
  return { groups: [label ? { x: 14, y: 6.500, scale: 1.180, parts: line } : { x: 13, y: 12, scale: 1.300, parts: line }], text };
}

const SVG = "http://www.w3.org/2000/svg";
const part = (tag, attributes, text = "") => {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.textContent = text;
  return node;
};

export function fileIcon(name, dir) {
  const type = typeOf(name, dir);
  const icon = part("svg", { viewBox: "0 0 40 40", class: "type", "aria-hidden": "true" });
  const ink = "#101114";
  if (dir) {
    icon.append(
      part("path", { d: FOLDER_BACK, fill: "#a8741d" }),
      part("path", { d: "M10 12h21v8H10z", fill: "#f5f2e9" }),
      part("path", { d: FOLDER_FRONT, fill: type.color }),
      part("path", { d: "M12 23h3v8h-3zM17 23h3v8h-3zM22 23h4l3 2.500V31h-7z", fill: ink }),
    );
    return icon;
  }
  icon.append(
    part("path", { d: SHEET, fill: type.color }),
    part("path", { d: SPINE, fill: "#000", "fill-opacity": 0.3 }),
    part("path", { d: CORNER, fill: "#fff", "fill-opacity": 0.55 }),
  );
  const { groups, text } = face(type);
  for (const { x, y, scale, parts } of groups) {
    const group = part("g", { transform: `translate(${x} ${y}) scale(${scale})`, "stroke-linecap": "round", "stroke-linejoin": "round" });
    for (const { d, fill = "none", stroke = "none", width = 0 } of parts) group.append(part("path", { d, fill, stroke, "stroke-width": width }));
    icon.append(group);
  }
  if (text) icon.append(part("text", { x: text.x, y: text.y, "text-anchor": "middle", fill: text.color, "font-size": text.size }, text.label));
  return icon;
}
