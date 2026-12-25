// The computing terminal PC-01: every file with text is written in here. One editor shows the open documents one after the
// other; how it looks follows the kind of file. floppy.js brings the machine in and takes it away again.
import { canTransition, face, h, icon, iconButton, iconKey, isCalm, key, plain, transition } from "./dom.js";
import { fileIcon, kindOf, typeOf } from "./files.js";
import { dropDraft, findDraft, keepDraft } from "./drafts.js";
import { createScene } from "./floppy.js";
import { call, fileUrl, inTrash, join, listings, load, nameOf, onServer, parentOf, putNew, titleOf, urlOf } from "./server.js";
import { choose, dressEditor, editorSettings, onSettings, setting } from "./settings.js";
import { play } from "./sound.js";
import { createTable } from "./table.js";
import { lampOf } from "./terminal.js";
import { ask, openMenu, toast } from "./ui.js";
import { openVersions } from "./versions.js";

const app = document.getElementById("app");
const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);
const press = (...keys) => (isMac ? keys.map((one) => ({ Ctrl: "⌘", Alt: "⌥", Shift: "⇧" })[one] ?? one).join("") : keys.join(" "));
const narrow = 720; // pixels. Below this the list of files lies over the text.
const COUNTABLE = 400_000; // letters. Longer texts are not counted while somebody types.

/** What the terminal is for each kind of file: its name on the display and the ways to look at the text */
const MODES = {
  code: { title: "Source code" },
  config: { title: "Configuration" },
  words: { title: "Word processor", plain: true },
  markdown: { title: "Markdown", views: [["text", "Edit text"], ["formatted", "Formatted"], ["beside", "Side by side"]] },
  data: { title: "Structured data", views: [["text", "Edit text"], ["table", "Table"]] },
  log: { title: "Log", locked: true },
};
const KINDS = [
  ["markdown", /\.(md|markdown|mdx)$/i],
  ["data", /\.(csv|tsv)$/i],
  ["log", /\.log$/i],
  ["words", /(\.(txt|text)|(^|\/)[^./]+)$/i],
  ["config", /(\.(json|jsonc|json5|ya?ml|toml|xml|plist|ini|cfg|conf|config|env|properties|webmanifest|editorconfig)|(^|\/)\.[^./]+)$/i],
];
/** A file without an ending is plain text, unless its type is known by name, such as a Dockerfile. */
const modeOf = (path) => {
  const mode = KINDS.find(([, names]) => names.test(path))?.[0] ?? "code";
  return mode === "words" && kindOf(path) === "code" ? "code" : mode;
};

let hooks;
let kit; // editor.js, once it is here
let editor;
let docs = [];
let active;
let live; // The preview of a page
let standing = false; // Whether the terminal is in its place
const later = new Map();
/** Runs `run` once things have been quiet for a moment. */
function soon(name, time, run) {
  clearTimeout(later.get(name));
  later.set(name, setTimeout(run, time));
}

// The machine

const title = h("h1", { tabindex: "-1" });
const facts = h("span", { class: "facts" });
const state = h("span", { class: "counter", role: "status" });
const lcd = h("div", { class: "readout" }, title, state, facts);
const gate = h("div", { class: "gate" });
const drive = h("div", { class: "drive", "aria-hidden": "true" }, h("i", { class: "slit" }, h("b")), gate, h("span", {}, "3.5 inch"), h("i", { class: "pilot" }));
const word = h("span");
const saveKey = key(word, () => save(), { class: "primary save", disabled: true, title: `Save (${press("Ctrl", "S")})` });
const ejectKey = key([icon("eject"), h("span", {}, "Eject")], () => hooks.eject(), { class: "tool", "aria-label": "Eject", title: "Eject: close the terminal", "data-sound": "pcKey" });
const wideWord = h("span", {}, "Expand");
const wideKey = key([icon("fit"), wideWord], () => widen(!app.hasAttribute("data-wide")), { class: "tool wide", "data-sound": "pcKey" });

const menus = { File: fileMenu, Edit: editMenu, View: viewMenu, Find: findMenu, Tools: toolMenu };
const menubar = h("div", { class: "menubar", role: "toolbar", "aria-label": "Terminal" }, Object.entries(menus).map(([name, items]) => {
  const button = plain(name, () => active && openMenu(button, items(button)), { "aria-haspopup": "menu" });
  return button;
}));
const saveHere = plain("Save", () => save(), { class: "save-here", disabled: true });
const fullButton = iconButton("full", "Full screen", () => clear(!app.hasAttribute("data-clean")), { class: "icon full-key" });
menubar.append(h("i"), saveHere, fullButton);

const tree = h("nav", { class: "tree", "aria-label": "Files in this folder" });
const strip = h("div", { class: "docs", role: "group", "aria-label": "Open documents" });
const path = h("div", { class: "path" });
const views = h("div", { class: "views" });
const notice = h("div", { class: "notice", role: "alert", hidden: true });
const letters = h("div", { class: "letters" }); // The editor lives here.
const prose = h("article", { class: "prose", tabindex: "0" });
const other = h("div", { class: "beside" }, prose);
const paper = h("div", { class: "paper" }, letters, other);
const says = Object.fromEntries(["condition", "check", "place", "amount", "code", "format"].map((name) => [name, h(name === "check" ? "button" : "span", { class: name, ...(name === "check" && { type: "button" }) })]));
says.check.addEventListener("click", () => active?.wrong && (setView("text"), editor.center(active.wrong), editor.focus()));
const shade = h("i", { class: "shade", "aria-hidden": "true" });
const work = h("div", { class: "work" }, tree, h("div", { class: "column" }, strip, h("div", { class: "row" }, path, views), notice, paper));
const vdu = h("div", { class: "vdu" }, menubar, work, h("div", { class: "statusline" }, Object.values(says)), h("i", { class: "pane-glass" }), shade);
export const node = h(
  "section",
  { class: "pc", "aria-label": "Computing terminal", hidden: true },
  h("div", { class: "nameplate" }, h("strong", {}, icon("mark"), "SilentFiles", h("span", {}, "PC-01")), h("small", {}, "Personal computing terminal"), lampOf()),
  h("div", { class: "fascia" }, lcd, drive, h("div", { class: "keys" }, saveKey, ejectKey, wideKey)),
  h("div", { class: "window" }, vdu),
  h("div", { class: "chin", "aria-hidden": "true" }, h("i", { class: "vent" }), h("span", {}, "PC-01"), h("i", { class: "vent" })),
);
const scene = createScene({ pc: node, gate, shade, work });

prose.addEventListener("click", (event) => {
  // The page's address must stay, so links inside the text only scroll.
  const target = event.target.closest('a[href^="#"]')?.getAttribute("href").slice(1);
  if (target === undefined) return;
  event.preventDefault();
  prose.querySelector(`[id="${CSS.escape(target)}"]`)?.scrollIntoView({ behavior: isCalm() ? "auto" : "smooth" });
});

let tight = false;
let treeOpen = false; // On a narrow display, where the list lies over the text
new ResizeObserver(([{ contentRect }]) => {
  if (!contentRect.width) return;
  if (tight !== (contentRect.width < narrow || contentRect.height < 288)) {
    tight = !tight;
    treeOpen = false;
    vdu.toggleAttribute("data-tight", tight);
    if (active) setView(tight && active.view === "beside" ? "formatted" : active.view);
  }
  showTree();
  editor?.measure();
}).observe(vdu);
function showTree() {
  const was = vdu.hasAttribute("data-tree");
  vdu.toggleAttribute("data-tree", tight ? treeOpen : setting("tree"));
  if (!was && active) showList(wanted);
}
const switchTree = () => (tight ? (treeOpen = !treeOpen) : choose({ tree: !setting("tree") }), showTree());
onSettings(() => {
  showTree();
  dressEditor(paper);
  if (active?.state && editor && !active.filter) redress();
});

// Documents

/** The text of a file, or null when it is none. */
export async function read(path) {
  import("./editor.js").catch(() => {}); // Both are needed, so neither waits for the other.
  const response = await call("GET", fileUrl(path));
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await response.arrayBuffer());
    return text.includes("\0") ? null : { text, version: response.headers.get("ETag") };
  } catch {
    return null;
  }
}

const isChanged = (doc) => Boolean(doc.state && !doc.state.doc.eq(doc.clean));
const moment = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const isPlain = (doc) => Boolean(MODES[doc.mode].plain);
const looksOf = (doc) => ({ ...editorSettings(), ...(isPlain(doc) && { numbers: false, wrap: true }), ...doc.look });
const redress = () => editor.dress(looksOf(active), isPlain(active));

/** Whether the terminal stands where the archive was */
export const isOpen = () => standing;
export const isDirty = () => docs.some(isChanged);
export const has = (path) => docs.some((doc) => doc.path === path);

/**
 * Opens the text `reading` brings, or turns to it. `from` is what was pressed; without it the disk comes from below.
 * `still` puts the terminal there without a scene, `line` is where the text opens.
 */
export async function open(item, reading, { from, line, still }) {
  let doc = docs.find((doc) => doc.path === item.path);
  const known = Boolean(doc);
  if (!doc) {
    const mode = modeOf(item.path);
    doc = { path: item.path, item, mode, view: "text", locked: Boolean(MODES[mode].locked) || inTrash(item.path), look: {}, busy: true };
    if (mode === "markdown" && setting("markdown") && !line) doc.view = "formatted";
    if (mode === "data" && !line) doc.view = "table";
    docs.push(doc);
  }
  if (line) (doc.view = "text"), (doc.look.found = true); // The line that was found is marked, also in plain text.
  turnTo(doc);
  const filled = known ? Promise.resolve() : fill(doc, reading);
  if (!standing) {
    standing = true;
    await scene.enter({ item, from, still, seated: lamp });
  } else if (!known) play("diskRead");
  await filled;
  if (doc !== active || !doc.state) return;
  lookAround();
  if (line) editor.center(line);
  // A phone would bring up its keyboard, and over a formatted page there is nothing to type.
  if (!document.querySelector("dialog[open]")) (doc.view === "text" && !matchMedia("(pointer: coarse)").matches ? editor : title).focus({ preventScroll: true });
}

/** Lets the page draw and answer before the next piece of work. The disk is on its way meanwhile. */
const breath = () => new Promise((resolve) => setTimeout(resolve));

async function fill(doc, reading) {
  try {
    const [found, tools, draft] = await Promise.all([reading, import("./editor.js"), inTrash(doc.path) ? undefined : findDraft(doc.path)]);
    kit = tools;
    editor ??= kit.createEditor(letters);
    await breath();
    if (!found) throw new Error("This file isn't text, so it can't be shown here. Download it to open it.");
    doc.version = found.version;
    doc.state = await kit.createDocument({ text: found.text, name: nameOf(doc.path), settings: looksOf(doc), plain: isPlain(doc), locked: doc.locked }, calls);
    doc.clean = doc.state.doc;
    if (draft && draft.text !== found.text) {
      doc.state = kit.withText(doc.state, draft.text);
      doc.back = { time: draft.time, older: draft.version !== found.version };
      if (doc.locked) (doc.locked = false), (doc.unlock = true);
    } else if (draft) dropDraft(doc.path);
  } catch (problem) {
    doc.problem = problem.message;
  }
  await breath();
  doc.busy = false;
  if (doc === active) present();
}

const calls = {
  onChange(now) {
    active.state = now;
    active.fresh = false;
    live?.update(kit.textOf(now));
    refresh();
    soon("counting", 250, study);
    const doc = active;
    soon(`draft ${doc.path}`, 500, () => guard(doc));
  },
  onMove: (now) => showPlace(now),
  onSave: () => save(),
};

/** Keeps what is not saved on this device, so that a crash doesn't take it. */
function guard(doc) {
  if (!docs.includes(doc) || !doc.state) return;
  return isChanged(doc) ? keepDraft(doc.path, kit.textOf(doc.state), doc.version) : dropDraft(doc.path);
}
// A page in the background can be ended at any moment, above all on phones.
document.addEventListener("visibilitychange", () => document.hidden && docs.filter(isChanged).forEach(guard));

function turnTo(doc) {
  if (active === doc) return refresh();
  keep();
  closeLive();
  active = doc;
  hooks.turned(doc.path, doc.item);
  present();
  showList(parentOf(doc.path));
}
/** Remembers the cursor and the scroll position of the document that is left. */
function keep() {
  if (active?.state && editor && !active.filter) Object.assign(active, editor.leave());
}
function closeLive() {
  const open = live;
  live = undefined;
  open?.close();
}

/** Puts the active document on the display. */
function present() {
  dressEditor(paper);
  title.textContent = titleOf(active.path);
  node.dataset.mode = active.mode;
  prose.setAttribute("aria-label", `${nameOf(active.path)}, formatted`);
  path.replaceChildren(iconButton("folder", "List of files", switchTree, { class: "icon list-key" }), hooks.crumbs(active.path));
  if (active.state) {
    editor.show(active.state, { scroll: active.scroll });
    redress();
    if (active.unlock) (active.unlock = false), editor.lock(false);
  }
  setView(active.view);
  study();
}

function setView(view) {
  active.view = view;
  const { state: now, filter } = active;
  paper.dataset.view = now ? view : "none";
  if (now && (view === "formatted" || view === "beside")) format();
  if (now && view === "table") {
    active.table ??= createTable({ name: nameOf(active.path), text: () => kit.textOf(active.state), change: writeCell, locked: () => active.locked });
    active.table.draw();
  }
  other.replaceChildren(...(view === "table" && active.table ? [active.table.node] : [prose]));
  if (now && view !== "formatted" && view !== "table") editor.measure();
  drawViews(filter);
  refresh();
}
/** The table counts in the text as it is stored, the editor in lines that end with one letter. */
function writeCell({ from, to, insert }) {
  const windows = active.state.lineBreak.length > 1;
  const text = kit.textOf(active.state);
  const at = (place) => (windows ? place - text.slice(0, place).split("\r\n").length + 1 : place);
  editor.change({ from: at(from), to: at(to), insert });
}
const format = () => prose.replaceChildren(kit.formatted(kit.textOf(active.state), hooks.places(active.path)));

function drawViews() {
  const { mode, view, path } = active;
  const asked = active;
  const choices = (MODES[mode].views ?? []).filter(([name]) => name !== "beside" || !tight);
  const buttons = choices.map(([name, label]) => plain(label, () => setView(name), { "aria-pressed": String(name === view), "data-sound": "detent" }));
  if (/\.x?html?$/i.test(path)) buttons.push(plain("Preview", preview, { hidden: Boolean(live) }));
  if (mode === "log" && active.state) {
    buttons.push(
      h("input", { type: "search", "aria-label": "Show only lines with", placeholder: "Only lines with", autocomplete: "off", autocapitalize: "off", spellcheck: "false", value: active.filter ?? "", oninput: (event) => soon("filter", 120, () => asked === active && filterLines(event.target.value)) }),
      plain(active.locked ? "Allow changes" : "Only read", () => setLocked(!active.locked), { "data-sound": "detent" }),
    );
  }
  views.replaceChildren(...buttons);
  views.hidden = !buttons.length;
}

function setLocked(locked) {
  if (active.filter) filterLines("");
  active.locked = locked;
  editor.lock(locked);
  drawViews();
  refresh();
  if (!locked) editor.focus();
}

/** Shows only the lines with `wanted`, each with the number it has in the file. The document itself does not change. */
async function filterLines(wanted) {
  const doc = active;
  if (!doc.filter) keep();
  doc.filter = wanted || undefined;
  if (!wanted) {
    editor.show(doc.state, { scroll: doc.scroll });
    return refresh();
  }
  const numbers = [];
  const found = [];
  let at = 0;
  for (const line of doc.state.doc.iterLines()) if (++at && line.toLowerCase().includes(wanted.toLowerCase())) numbers.push(at), found.push(line);
  const settings = { ...looksOf(doc), numbers: true };
  const only = await kit.createDocument({ text: found.join("\n"), name: nameOf(doc.path), settings, locked: true, numberOf: (n) => String(numbers[n - 1] ?? "") }, { onSave() {} });
  if (doc !== active || doc.filter !== wanted) return;
  editor.show(only);
  refresh();
  says.amount.textContent = found.length === 1 ? "1 line found" : `${found.length.toLocaleString()} lines found`;
}

/** The page as it is typed, in panes of its own */
function preview() {
  const doc = active;
  live = hooks.openLive(doc.path, () => {
    live = undefined;
    if (active) drawViews();
  });
  live?.update(kit.textOf(doc.state));
  drawViews();
}
/** Once the terminal stands still, a page may open its preview. */
function lookAround() {
  if (active?.state && /\.x?html?$/i.test(active.path) && !live && setting("live") && hooks.isRoomy()) preview();
}

// What the displays say. All of it is what is really the case.

function condition(doc) {
  if (doc.busy) return ["reading", "Reading"];
  if (doc.problem) return ["failed", "Can't open"];
  if (doc.saving) return ["writing", "Writing"];
  if (doc.failed) return ["failed", "Not saved"];
  if (isChanged(doc)) return ["modified", "Modified"];
  if (doc.fresh) return ["saved", "Saved"];
  return doc.locked ? ["ready", "Read only"] : ["ready", "Ready"];
}
/** The lamp of the drive is on only while a file is read or written. */
const lamp = () => (node.dataset.lamp = docs.some((doc) => doc.busy || doc.saving) ? "waits" : active?.failed || active?.problem ? "error" : "off");

function refresh() {
  if (!active) return;
  const [name, text] = condition(active);
  const changed = isChanged(active);
  node.dataset.state = name;
  state.textContent = says.condition.textContent = text;
  facts.textContent = `${MODES[active.mode].title} · ${hooks.describe(active.item)}`;
  word.textContent = active.saving ? "Saving" : changed ? "Save" : "Saved";
  saveKey.disabled = saveHere.disabled = !changed || Boolean(active.saving);
  saveKey.toggleAttribute("aria-busy", Boolean(active.saving));
  paper.setAttribute("aria-busy", Boolean(active.busy));
  lamp();
  showNotice();
  drawStrip();
}

function showNotice() {
  if (!isChanged(active)) active.back = undefined;
  const { back } = active;
  const returned = back && `Your unsaved changes from ${moment.format(back.time)} are back.${back.older ? " The file itself was changed since then." : ""}`;
  const text = active.problem ?? (active.failed ? `${nameOf(active.path)} was not saved. ${active.failed}` : returned);
  notice.toggleAttribute("data-calm", text === returned);
  notice.hidden = !text;
  if (!text) return notice.replaceChildren();
  if (notice.firstChild?.textContent === text) return;
  if (text === returned) return notice.replaceChildren(h("p", {}, text), h("div", {}, plain("Keep them", () => ((active.back = undefined), refresh())), plain("Use the saved text", () => putText(active.clean.sliceString(0, undefined, active.state.lineBreak)))));
  notice.replaceChildren(h("p", {}, text), active.problem ? plain("Download", () => hooks.download(active.item)) : plain("Try again", () => save()));
}

/** Puts another text on the display, as a change like any other: it can be undone, and only saving makes it stay. */
function putText(text) {
  if (active.filter) filterLines("");
  if (active.locked) setLocked(false);
  const { state: now } = active;
  editor.change({ from: 0, to: now.doc.length, insert: now.toText(text) });
  if (active.view !== "text") setView(active.view);
}

/** Scrolls only `box`. `scrollIntoView` would also pull a machine that is still on its way into the page. */
function bringIn(box, node) {
  if (!node) return;
  const [frame, place] = [box.getBoundingClientRect(), node.getBoundingClientRect()];
  if (place.left < frame.left || place.right > frame.right) box.scrollLeft += place.left - frame.left - 8;
  if (place.top < frame.top || place.bottom > frame.bottom) box.scrollTop += place.top - frame.top - frame.height / 3;
}

const signature = () => docs.map((doc) => `${doc.path}|${isChanged(doc)}|${doc === active}`).join("\n");
let drawn;
function drawStrip() {
  if (drawn === signature()) return;
  drawn = signature();
  strip.replaceChildren(...docs.map((doc) => {
    const name = nameOf(doc.path);
    return h(
      "div",
      { class: "doc", "data-open": doc === active, "data-changed": isChanged(doc) },
      plain([fileIcon(name), h("span", {}, name), isChanged(doc) && h("b", { class: "hidden" }, ", not saved")], () => (turnTo(doc), lookAround()), { "aria-current": doc === active && "true", title: doc.path, "data-sound": "detent" }),
      iconButton("close", `Close ${name}`, () => close(doc)),
    );
  }));
  strip.dataset.count = docs.length;
  bringIn(strip, strip.querySelector("[data-open]"));
}

const showPlace = (now) => {
  const { head } = now.selection.main;
  const line = now.doc.lineAt(head);
  says.place.textContent = `Line ${line.number}, column ${head - line.from + 1}`;
};

/** What takes a moment to find out: the words, whether JSON is right, the formatted page beside the text */
function study() {
  const { state: now, mode, path, view } = active ?? {};
  for (const name of ["check", "place", "amount", "code", "format"]) says[name].textContent = "";
  says.check.hidden = true;
  if (!now) return;
  showPlace(now);
  says.code.textContent = `UTF-8 ${now.lineBreak === "\n" ? "LF" : "CRLF"}`;
  says.format.textContent = typeOf(nameOf(path)).label ?? "";
  const lines = now.doc.lines;
  says.amount.textContent = lines === 1 ? "1 line" : `${lines.toLocaleString()} lines`;
  if (now.doc.length < COUNTABLE && (mode === "words" || mode === "markdown")) {
    const text = kit.textOf(now);
    const words = text.match(/\S+/g)?.length ?? 0;
    says.amount.textContent = `${words === 1 ? "1 word" : `${words.toLocaleString()} words`}, ${[...text].length.toLocaleString()} characters`;
  }
  if (mode === "data" && active.table && view === "table") says.amount.textContent = active.table.size().map((n, i) => `${n.toLocaleString()} ${["row", "column"][i]}${n === 1 ? "" : "s"}`).join(", ");
  if (view === "beside") format();
  active.wrong = undefined;
  if (/\.(json|webmanifest)$/i.test(path) && now.doc.length) {
    says.check.hidden = false;
    try {
      JSON.parse(kit.textOf(now));
      says.check.textContent = "Valid JSON";
      says.check.disabled = true;
    } catch {
      active.wrong = kit.mistake(now) ?? lines;
      says.check.textContent = `Not valid JSON, line ${active.wrong}`;
      says.check.disabled = false;
    }
  }
}

// The files around the document

let wanted; // The folder that belongs in the list
let inList; // What stands in it: folder and names
async function showList(folder) {
  wanted = folder;
  if (!vdu.hasAttribute("data-tree")) return; // It is drawn when somebody opens it.
  const { entries } = await load(folder).catch(() => ({ entries: [] }));
  if (wanted !== folder || !active) return;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const shown = entries.filter((entry) => setting("hidden") || !entry.name.startsWith(".")).sort((a, b) => b.dir - a.dir || collator.compare(a.name, b.name));
  const now = [folder, ...shown.map((entry) => entry.name)].join("/");
  if (now === inList) return markCurrent();
  inList = now;
  const line = (entry) => {
    const at = join(folder, entry.name);
    return h("li", {}, h("a", { href: urlOf(at), title: entry.name, onclick: (event) => choosePath(event, { ...entry, label: entry.name, path: at }) }, fileIcon(entry.name, entry.dir), h("span", {}, entry.name)));
  };
  const up = folder && h("li", {}, h("a", { href: urlOf(parentOf(folder)), onclick: (event) => choosePath(event, { dir: true, path: parentOf(folder) }) }, icon("up"), h("span", {}, "Folder above")));
  const list = h("ul", {}, up);
  tree.replaceChildren(h("h2", {}, titleOf(folder)), list);
  // A large folder comes in portions, so that nothing stands still meanwhile.
  for (let at = 0; at < shown.length; at += 40) {
    await breath();
    if (!list.isConnected) return;
    list.append(...shown.slice(at, at + 40).map(line));
  }
  markCurrent();
}
function markCurrent() {
  tree.querySelector("[aria-current]")?.removeAttribute("aria-current");
  const link = active && [...tree.querySelectorAll("a")].find((link) => link.getAttribute("href") === urlOf(active.path));
  link?.setAttribute("aria-current", "true");
  bringIn(tree, link);
}
function choosePath(event, item) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.button) return;
  event.preventDefault();
  event.stopPropagation(); // The page would leave the terminal for a folder.
  if (item.dir) return showList(item.path);
  if (tight) (treeOpen = false), showTree();
  hooks.openAny(item, event.currentTarget);
}

/** The next document of the folder that can be written in */
export async function step(by) {
  const folder = parentOf(active.path);
  const { entries } = await load(folder).catch(() => ({ entries: [] }));
  const names = entries.filter((entry) => hooks.isReadable(join(folder, entry.name), entry)).map((entry) => entry.name).sort(new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare);
  const next = names[(names.indexOf(nameOf(active.path)) + by + names.length) % names.length];
  if (!next || next === nameOf(active.path)) return;
  // Whoever leafs through a folder does not collect documents.
  const left = active;
  await hooks.go(join(folder, next));
  if (active !== left && !isChanged(left)) remove(left);
}

// Saving and closing

/** Writes a document to its file. Nothing says "saved" before the server did. Resolves to whether it is stored. */
async function save(doc = active, { asks = true } = {}) {
  if (!doc || doc.saving || !isChanged(doc)) return !doc?.saving;
  const { state: now } = doc;
  const body = kit.textOf(now);
  const began = performance.now();
  doc.saving = true;
  refresh();
  play("diskWrite");
  try {
    const response = await call("PUT", fileUrl(doc.path), { body, headers: { "If-Match": doc.version } });
    doc.version = response.headers.get("ETag");
    doc.clean = now.doc;
    doc.failed = undefined;
    doc.fresh = true;
    guard(doc);
    doc.item = { ...doc.item, size: new Blob([body]).size, modified: Date.now() };
    listings.clear();
    if (doc === active) hooks.stored(doc.item);
    play("diskSaved", Math.max(0, 0.34 - (performance.now() - began) / 1000));
    return true;
  } catch (problem) {
    const elsewhere = problem.status === 409 || problem.status === 404;
    if (elsewhere && asks) return void setTimeout(() => saveCopy(doc, body));
    doc.failed = elsewhere ? "It changed on the server. Save it to put your version next to it." : problem.message;
    play("diskFailed");
    return false;
  } finally {
    doc.saving = false;
    refresh();
  }
}
const saveCopy = (doc, body) =>
  ask({
    title: "This file changed on the server",
    text: "Someone or something changed it after you opened it. Save your version next to it?",
    action: "Save a copy",
    async run() {
      const copy = await putNew(doc.path, body);
      listings.clear();
      doc.clean = doc.state.doc;
      docs = docs.filter((one) => one !== doc);
      await dropDraft(doc.path); // The text has a file of its own now.
      if (active === doc) active = undefined;
      hooks.go(copy);
    },
  });
async function saveAll(list) {
  for (const doc of list) if (!(await save(doc, { asks: false }))) throw new Error(`${nameOf(doc.path)} was not saved. ${doc.failed ?? ""}`);
}

/** Asks about unsaved changes. Resolves to whether the documents may go. */
export async function mayClose(list = docs) {
  const changed = list.filter(isChanged);
  if (!changed.length) return true;
  const names = new Intl.ListFormat("en").format(changed.map((doc) => nameOf(doc.path)));
  return ask({
    title: changed.length === 1 ? "Leave without saving?" : `Leave ${changed.length} files without saving?`,
    text: changed.length === 1 ? `Your changes to this file will be lost if you don't save them: ${names}` : `Changes to these files will be lost if you don't save them: ${names}`,
    action: "Save and leave",
    run: () => saveAll(changed),
    other: ["Leave without saving", () => changed.forEach((doc) => ((doc.clean = doc.state.doc), dropDraft(doc.path)))],
  });
}

async function close(doc) {
  if (docs.length === 1) return hooks.eject();
  if (await mayClose([doc])) remove(doc);
}
function remove(...gone) {
  const at = docs.indexOf(gone.includes(active) ? active : undefined);
  docs = docs.filter((doc) => !gone.includes(doc));
  if (!docs.length) return;
  if (at >= 0) {
    closeLive();
    active = undefined;
    turnTo(docs[Math.min(at, docs.length - 1)]);
  }
  refresh();
}
/** Files that are gone. Resolves to whether any document is left. */
export function forget(paths) {
  const gone = docs.filter((doc) => paths.includes(doc.path));
  gone.forEach((doc) => dropDraft(doc.path));
  if (gone.length === docs.length) gone.forEach((doc) => doc.state && (doc.clean = doc.state.doc));
  else if (gone.length) remove(...gone);
  return docs.some((doc) => !gone.includes(doc));
}
export function renamed(from, to) {
  const doc = docs.find((doc) => doc.path === from);
  if (!doc) return;
  if (isChanged(doc)) dropDraft(from), soon(`draft ${to}`, 0, () => guard(doc));
  doc.path = to;
  doc.item = { ...doc.item, path: to, name: nameOf(to), label: nameOf(to) };
  drawn = undefined;
  if (doc !== active) return refresh();
  keep();
  hooks.turned(to, doc.item);
  present();
  showList(parentOf(to));
}

function empty() {
  closeLive();
  docs = [];
  active = undefined;
  drawn = undefined;
  standing = false;
}
/** The terminal goes and the archive comes back. `home(path)` finds what stands for the file there. */
export async function leave(home) {
  if (!standing) return;
  const { path, item } = active ?? { path: "", item: { path: "", label: "" } };
  empty();
  if (app.hasAttribute("data-clean") || app.hasAttribute("data-wide")) (app.removeAttribute("data-clean"), widen(false, true));
  await scene.away({ ...item, path }, home(path));
}
/** Everything off at once, for the sign-in page */
export function reset() {
  empty();
  app.removeAttribute("data-wide");
  app.removeAttribute("data-clean");
  scene.reset();
}
export const hurry = scene.hurry;
export const connect = (given) => (hooks = given);

// Closer to the display

const root = document.documentElement;
let sight; // The latest change: an older one that ends must not undress it.
function look(name, draw) {
  scene.hurry();
  if (!canTransition()) return draw();
  root.dataset.sight = name;
  const change = transition(draw);
  sight = change;
  change.finished.finally(() => sight === change && delete root.dataset.sight);
}
const tellWide = () => {
  const wide = app.hasAttribute("data-wide");
  wideWord.textContent = wide ? "Reduce" : "Expand";
  wideKey.setAttribute("aria-label", wideWord.textContent);
  wideKey.title = wide ? "Reduce: bring the television back" : "Expand: more room for the text";
};
tellWide();
/** With the whole width for the terminal, or beside the television */
function widen(wide, still) {
  const draw = () => (app.toggleAttribute("data-wide", wide), tellWide());
  if (still) return draw();
  // On a phone the terminal fills the page already, so its key goes on to the text alone.
  if (matchMedia("(max-width: 45rem)").matches) return clear(true);
  play("roll", 0, 0.5, "pc");
  const { left } = node.getBoundingClientRect();
  look(wide ? "wide" : "beside", () => {
    draw();
    root.style.setProperty("--along", `${Math.abs(left - node.getBoundingClientRect().left)}px`);
  });
}
/** Only the text, without any machine around it. The eye moves up to the glass until its frame is out of sight. */
function clear(clean) {
  const place = vdu.getBoundingClientRect();
  const draw = () => {
    app.toggleAttribute("data-clean", clean);
    fullButton.replaceChildren(icon(clean ? "unfull" : "full"));
    fullButton.setAttribute("aria-label", (fullButton.title = clean ? "Leave full screen" : "Full screen"));
    const box = clean ? place : vdu.getBoundingClientRect();
    const grow = Math.max(innerWidth / box.width, innerHeight / box.height);
    // The middle of the glass comes to the middle of the page.
    root.style.setProperty("--near", `translate(${innerWidth / 2 - grow * (box.left + box.width / 2)}px, ${innerHeight / 2 - grow * (box.top + box.height / 2)}px) scale(${grow})`);
  };
  look(clean ? "near" : "far", draw);
}
node.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  if (tight && treeOpen) switchTree();
  else if (app.hasAttribute("data-clean")) clear(false);
});
addEventListener("keydown", (event) => {
  const main = event.ctrlKey || event.metaKey;
  if (!active || !main || event.defaultPrevented || document.querySelector("dialog[open]")) return;
  const act = { s: () => save(), f: ["text", "beside"].includes(active.view) && (() => editor.run("find")) }[event.key.toLowerCase()];
  if (!act || event.shiftKey || event.altKey) return;
  event.preventDefault();
  act();
});

// The menus

const run = (name) => () => (["text", "beside"].includes(active.view) || setView("text"), editor.run(name));
const mark = (on, label) => `${on ? "✓ " : ""}${label}`;
function fileMenu(anchor) {
  const doc = active;
  const changed = docs.filter(isChanged);
  return [
    isChanged(doc) && ["Save", () => save(), press("Ctrl", "S")],
    changed.length > 1 && ["Save all", () => saveAll(changed).catch(() => {})],
    ["Download", () => hooks.download(doc.item)],
    doc.state && !inTrash(doc.path) && !onServer(doc.path) && ["Earlier versions…", () => openVersions(doc.path, putText).catch((problem) => toast(problem.message, undefined, "error"))],
    ["More for this file…", () => hooks.menu(anchor, doc.item)],
    docs.length > 1 && [`Close ${nameOf(doc.path)}`, () => close(doc)],
    ["Eject", () => hooks.eject()],
  ];
}
function editMenu() {
  if (!active.state) return [];
  const free = !active.locked;
  return [
    free && ["Undo", run("undo"), press("Ctrl", "Z")],
    free && ["Redo", run("redo"), isMac ? "⇧⌘Z" : "Ctrl Y"],
    ["Select everything", run("selectAll"), press("Ctrl", "A")],
    free && !isPlain(active) && ["Turn lines into a comment", run("toggleComment"), press("Ctrl", "/")],
    active.mode === "log" && !inTrash(active.path) && [free ? "Only read" : "Allow changes", () => setLocked(free)],
  ];
}
function viewMenu() {
  const settings = looksOf(active);
  const flip = (name) => () => ((active.look = { ...active.look, [name]: !settings[name] }), redress());
  const size = Number(setting("size"));
  return [
    ...(MODES[active.mode].views ?? []).filter(([name]) => name !== "beside" || !tight).map(([name, label]) => [mark(active.view === name, label), () => setView(name)]),
    active.state && [mark(settings.wrap, "Wrap long lines"), flip("wrap")],
    active.state && [mark(settings.numbers, "Line numbers"), flip("numbers")],
    [mark(vdu.hasAttribute("data-tree"), "List of files"), switchTree],
    size < 24 && ["Larger letters", () => choose({ size: size + 1 })],
    size > 11 && ["Smaller letters", () => choose({ size: size - 1 })],
    [app.hasAttribute("data-clean") ? "Leave full screen" : "Full screen", () => clear(!app.hasAttribute("data-clean"))],
  ];
}
function findMenu() {
  return [
    [active.locked ? "Find" : "Find and replace", run("find"), press("Ctrl", "F")],
    ["Find next", run("findNext"), isMac ? "⌘G" : "F3"],
    ["Find previous", run("findPrevious"), isMac ? "⇧⌘G" : "Shift F3"],
    ["Go to line…", run("line"), isMac ? "⌥⌘G" : "Ctrl Alt G"],
  ];
}
function toolMenu() {
  const { state: now, path, wrong, locked, mode } = active;
  const json = now && /\.(json|webmanifest)$/i.test(path);
  return [
    json && !wrong && !locked && ["One value on each line", () => {
      const unit = editorSettings().tabs ? "\t" : " ".repeat(Number(editorSettings().indent));
      editor.change({ from: 0, to: now.doc.length, insert: kit.tidyJson(kit.textOf(now), unit).replaceAll("\n", now.lineBreak) });
    }],
    json && wrong && [`Go to the mistake in line ${wrong}`, () => (setView("text"), editor.center(wrong), editor.focus())],
    now && !MODES[mode].plain && ["Fold everything", run("fold")],
    now && !MODES[mode].plain && ["Unfold everything", run("unfold")],
    /\.x?html?$/i.test(path) && !live && ["Preview", preview],
    ["Editor settings", () => hooks.settings()],
  ];
}
