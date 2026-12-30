// The interface: moving around, folders, files and everything that changes them.

import { dropAllDrafts } from "./drafts.js";
import { h, icon, iconButton, iconKey, face, isCalm, canTransition, transition, key, plain } from "./dom.js";
import { GROUPS, endingsOf, fileIcon, isDeveloped, kindOf, typeOf } from "./files.js";
import { aboutSheet } from "./about.js";
import { roadmapSheet } from "./roadmap.js";
import { accessSheet, protect, signInWays } from "./account.js";
import { activitySheet, move, problemCard, run, showMoved } from "./activity.js";
import { openDetails } from "./details.js";
import { cloneInto, create as createRepository, gitKey, gitSheet, gitUrl } from "./git.js";
import { COLORS, allTags, labelOf, labelPanel, loadLabels, marks } from "./labels.js";
import * as tabs from "./tabs.js";
import * as panes from "./panes.js";
import * as pc from "./pc.js";
import { openCinema, prepare } from "./cinema.js";
import { watchPassage } from "./passage.js";
import { pauseAudio, playAudio, stopAudio } from "./player.js";
import * as programs from "./programs.js";
import { setKey } from "./set.js";
import { choose, editorSettings, onSettings, picker, setting, settingsSheet, viewControls } from "./settings.js";
import { moreKeys, moreSheet } from "./more.js";
import { gauge, isPinned, moved, opened, pin, rackUnderTelevision } from "./rack.js";
import { bay, tell, terminal } from "./terminal.js";
import {
  Problem, SERVERS, TRASH, call, fileUrl, inTrash, isFixed, join, listings, load, nameOf, onChanges, onServer, onSignedOut, parentOf, pathOfPage, pictureUrl, placeOf, stillUrl, titleOf, urlOf,
} from "./server.js";
import { arriving, letShow } from "./shelve.js";
import { burst, play, searching, television } from "./sound.js";
import { createFinder, sift } from "./finder.js";
import { connect, serversSheet } from "./servers.js";
import { createTube } from "./tube.js";
import { turnable } from "./knob.js";
import { createSlot } from "./vcr.js";
import { createSetup } from "./setup.js";
import { createDoor, dive, switchOff } from "./door.js";
import { createIdle, watchActions } from "./idle.js";
import { createLanding } from "./landing.js";
import { ask, openMenu, popUp, route, toast } from "./ui.js";
import { askForFiles, share, sharesSheet } from "./shares.js";
import { fromDrop, fromPicker, isUploading, upload } from "./upload.js";
import { openReader } from "./microfiche.js";
import { openPrinter } from "./printer.js";
import { isHomeApp, saveFile } from "./save.js";
import { openViewer } from "./viewer.js";

const EDITABLE = 2_000_000; // bytes
const app = document.getElementById("app");
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const days = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** What is on screen. A new object for every sheet, so late answers can tell that they are late. */
let here = { path: "" };
/** The archive as it was when the computing terminal took its place: what it showed, its items and its address */
let behind;
/** The search result that was pressed. Its file opens at the line that was found. */
let jump;
/** The page around this one, when this one is a pane of a split screen. */
const shell = parent !== window && parent.silentfiles;
app.toggleAttribute("data-pane", Boolean(shell));
if (shell) {
  // A pane is smaller than the screen, but its letters are as large as those around it.
  const follow = () => {
    document.documentElement.style.fontSize = parent.getComputedStyle(parent.document.documentElement).fontSize;
    app.toggleAttribute("data-phone", parent.matchMedia("(max-width: 45rem)").matches);
  };
  follow();
  addEventListener("resize", follow);
}

// On a phone the keys for what is selected lie over the machine. Inside the list, an iPhone cuts them off where the list ends.
const PHONE = matchMedia("(max-width: 45rem)");
const underList = h("div", { class: "under-list" });
function seatKeys(sheet = app.querySelector(".sheet")) {
  const bar = sheet?.querySelector(".chosen") ?? underList.firstChild;
  if (bar && !PHONE.matches) sheet?.querySelector(".rows table")?.parentElement.append(bar);
  underList.replaceChildren(...(bar && PHONE.matches ? [bar] : []));
}
/** Every drawing of a list makes new keys. The ones before it would act on what was selected then. */
function changeKeys(sheet) {
  underList.replaceChildren();
  seatKeys(sheet);
}
PHONE.addEventListener("change", () => seatKeys());

/** The first sheet needs the furniture around it. */
function furnish() {
  if (app.querySelector(".desk")) return;
  const desk = terminal(shell ? undefined : gauge);
  desk.append(pc.node);
  app.replaceChildren(...(shell ? [desk, underList] : [station(), panes.furnish([desk, underList])]));
  furnished(true);
}

/** Marks for the style sheet. `:has(.desk)` would make the browser style the whole page again for every new element. */
function furnished(on) {
  for (const node of [app, document.body]) node.toggleAttribute("data-desk", on);
}

/** The name that the owner gave this SilentFiles, for the tab of the browser */
let instance = "";
let headline;
const titled = () => headline && (document.title = `${headline} · ${instance || "SilentFiles"}`);
function named(title) {
  headline = title;
  titled();
  (shell || window.silentfiles).place(here.page && here.page !== "git" ? here.page : inTrash(here.path) ? TRASH : "");
  tabs.here(title);
  if (shell) shell.named(window, title);
  else panes.named(title);
}

function size(bytes) {
  const units = ["B", "kB", "MB", "GB", "TB"];
  let unit = 0;
  while (bytes >= 1000 && unit < units.length - 1) (bytes /= 1000), unit++;
  return `${unit && bytes < 10 ? bytes.toFixed(1) : Math.round(bytes)} ${units[unit]}`;
}

// Moving around

/** With Select on, pressing a row picks it instead of opening it. */
let selecting = false;
function setSelecting(on) {
  selecting = on;
  app.toggleAttribute("data-selecting", on);
  app.querySelector(".select")?.setAttribute("aria-pressed", on);
  if (on) here.selection?.update();
  else here.selection?.pick([]);
}

/** `from` is what was pressed: the disk with the file comes from there. */
async function go(path, from) {
  if (!(await mayOpen(path))) return;
  history.pushState(null, "", urlOf(path));
  const depth = (path) => (path ? path.split("/").length : 0);
  return show(path, here.page || depth(path) < depth(here.path) ? "out" : "in", from);
}

async function show(path, direction, from) {
  if (pc.isOpen() && behind.here.path === path && !behind.here.page) return uncover();
  const before = here;
  const now = (here = { path });
  if (before.path !== path) setSelecting(false);
  const seen = listings.has(path);
  furnish();
  named(titleOf(path));
  const known = shelf.find((item) => item.path === path && isReadable(path, item));
  const slow = setTimeout(() => here === now && !known && !pc.isOpen() && setSheet(path, waiting(path)), 100);
  try {
    const [listing] = await Promise.all([known ?? load(path), getLabels()]);
    if (isReadable(path, listing)) {
      // Most files are here at once, so what turns out to be no text never gets as far as the terminal.
      const reading = pc.has(path) ? undefined : pc.read(path);
      const found = await Promise.race([reading, new Promise((done) => setTimeout(done, 90))]);
      clearTimeout(slow);
      if (here !== now) return reading?.catch(() => {});
      if (found !== null) return await write({ ...listing, label: nameOf(path), path }, reading, before, from);
    }
    clearTimeout(slow);
    if (here !== now) return;
    const back = listing.dir && before.path.startsWith(path ? `${path}/` : "") && before.path !== path ? before.path : undefined;
    await setSheet(path, listing.dir ? folderSheet(path, listing.entries, back) : fileSheet(path, listing), direction, back);
    if (here !== now) return;
    const row = back && rowOf(back);
    if (row) row.querySelector("a").focus({ focusVisible: false });
    else app.querySelector("h1").focus({ preventScroll: true });
    if (seen && listing.dir) await freshen(now, listing);
  } catch (problem) {
    if (!(problem instanceof Problem)) throw problem;
    if (here !== now || problem.status === 401) return;
    setSheet(path, problemSheet(path, problem));
    if (!shell) tuned = undefined, readout(titleOf(path), "Not here", "");
  } finally {
    clearTimeout(slow);
  }
}

/** Asks for the folder again and shows what changed, unless that would disturb the owner. */
async function freshen(now, listing) {
  const fresh = await load(now.path, { again: true });
  const changed = JSON.stringify(fresh) !== JSON.stringify(listing);
  if (here === now && changed && fresh.dir && !app.querySelector("tr:has(input:checked), .search:is(:focus, :not(:placeholder-shown))")) {
    setSheet(now.path, folderSheet(now.path, fresh.entries));
  } else if (!changed) now.list = listings.get(now.path);
}

// The computing terminal

const isReadable = (path, entry) => !entry.dir && entry.size <= EDITABLE && !["image", "video", "audio", "pdf", "office", "archive"].includes(kindOf(path));

/** Opens a text in the terminal, which takes the place of the archive. The archive stays in the page as it is. */
async function write(item, reading, before, from) {
  const line = jump?.path === item.path ? jump.hit.line : undefined;
  jump = undefined;
  let still = false;
  if (!pc.isOpen()) {
    if (before.file || !before.sheet?.isConnected) {
      // Opened by its address: the folder of the file stands behind it.
      const now = here;
      const folder = parentOf(item.path);
      const { entries } = await load(folder).catch(() => ({ entries: [] }));
      if (here !== now) return;
      still = true;
      before = here = { path: folder };
      await setSheet(folder, folderSheet(folder, entries));
      if (here !== before) return;
    }
    behind = { here: before, shelf, address: before.address ?? urlOf(before.path), scrolled: before.sheet?.scrollTop ?? 0 };
  }
  app.toggleAttribute("data-file", true);
  await pc.open(item, reading, { from, line, still });
}

/** What stands for a file in the archive */
const homeOf = (path) => rowOf(path)?.querySelector("a");

/** The terminal goes, and the archive comes back as it was left. */
async function uncover() {
  const { here: was, shelf: items, address, scrolled } = behind;
  if (location.pathname !== address) history.pushState(null, "", address);
  const last = here.path;
  [here, shelf] = [was, items];
  app.toggleAttribute("data-file", false);
  // Behind the terminal the list can be taller, and near its end that moves it.
  if (was.sheet) was.sheet.scrollTop = scrolled;
  named(was.page ? PAGES[was.page].title : titleOf(was.path));
  const gone = pc.leave(homeOf);
  (homeOf(last) ?? app.querySelector("h1")).focus({ preventScroll: true, focusVisible: false });
  await gone;
  if (here !== was || was.page) return;
  await freshen(was, await was.list).catch((problem) => {
    if (!(problem instanceof Problem)) throw problem;
  });
}
const eject = async () => (await mayLeave()) && uncover();

/** Another text joins the open ones in the terminal. For anything else the terminal has to go. */
async function mayOpen(path) {
  if (!pc.isDirty()) return true;
  const entry = await load(path).catch(() => ({ dir: true }));
  return isReadable(path, entry) || mayLeave();
}
const mayLeave = () => pc.mayClose();

pc.connect({
  eject,
  go,
  isReadable,
  crumbs,
  describe: (item) => `${size(item.size)}, changed ${days.format(item.modified)}`,
  download: (item) => download([item]),
  menu: (anchor, item) => itemMenu(anchor, [item]),
  settings: () => goPage("settings"),
  places: markdownPlaces,
  isRoomy: () => (shell || panes).isRoomy(),
  openLive: (path, onclose) => (shell || panes).openLive(window, path, onclose),
  /** A file from the list beside the text */
  openAny(item, link) {
    if (isPicture(item)) look(item.path, link);
    else if (isPaper(item)) read(item.path, link);
    else if (isAudio(item.path)) listen(item.path);
    else if (isVideo(item)) watch(item.path, link);
    else go(item.path, link);
  },
  /** The television and the archive behind the terminal show the file as it is stored now. */
  stored(item) {
    const renew = (items) => items.map((other) => (other.path === item.path ? { ...other, ...item } : other));
    shelf = renew(shelf);
    if (behind) behind.shelf = renew(behind.shelf);
    const cells = rowOf(item.path);
    cells?.querySelector(".size").replaceChildren(size(item.size));
    cells?.querySelector(".modified").replaceChildren(dates.format(item.modified));
    tuneFile(item);
  },
  /** Another document is on the display. */
  turned(path, item) {
    here = { path, file: true };
    if (location.pathname !== urlOf(path)) history.pushState(null, "", urlOf(path));
    named(titleOf(path));
    if (!inTrash(path)) opened(path);
    tuneFile(item);
  },
});

function refresh() {
  listings.clear();
  if (pc.isOpen()) return;
  return here.page ? showPage(here.page) : show(here.path);
}

/** Puts a new sheet on the desk. The name that was pressed travels to where it is needed next. */
async function setSheet(path, children, direction, back) {
  if (pc.isOpen()) direction = undefined; // The machines change places, and the sheet is already in the one that comes.
  if (!direction && [children].flat().some((node) => node.matches?.(".rows")) && app.querySelector(".sheet .rows")) {
    // The list was built in this turn. Placing it is as much work again, so the browser may draw in between.
    const now = here;
    await new Promise((done) => setTimeout(done));
    if (here !== now) return;
  }
  const draw = () => {
    const old = app.querySelector(".sheet");
    const sheet = h("main", { class: "sheet", "data-of": here.page ? "page" : path }, here.page && here.page !== "git" ? wayBack() : crumbs(path), children);
    const place = () => {
      bay.replaceChildren(tabs.tabStrip({ go: visit, add: addMenu }), sheet);
      changeKeys(sheet);
      here.list = listings.get(path);
      here.sheet = sheet;
      // The list may be older than the end of the scene that brought its files.
      for (const row of sheet.querySelectorAll("tr[data-awaited]")) if (!arriving.has(row.dataset.path)) row.removeAttribute("data-awaited");
      if (!sheet.querySelector(".rows")) tell(here.file ? "1 record open" : sheet.querySelector("h1")?.textContent);
    };
    if (!direction && !here.page && old?.dataset.of === path && old.querySelector(".rows, .fresh") && sheet.querySelector(".fresh")) {
      // The same folder again after a change: it stays where it was scrolled to, and only what changed moves.
      const { scrollTop } = old;
      shuffle(place);
      sheet.scrollTop = scrollTop;
    } else place();
    // One movement at a time: when the whole sheet slides in, its rows stand still.
    if (direction) sheet.querySelector(".fresh")?.classList.remove("fresh");
    app.toggleAttribute("data-file", Boolean(here.file));
    if (pc.isOpen()) (behind = undefined), pc.leave(homeOf);
  };
  if (!direction || !canTransition()) return draw();
  const from = direction === "in" ? rowOf(path)?.querySelector("a span") : app.querySelector("h1");
  from?.style.setProperty("view-transition-name", "opened");
  document.documentElement.dataset.going = direction;
  const change = transition(() => {
    draw();
    const to = back ? rowOf(back)?.querySelector("a span") : app.querySelector("h1");
    to?.style.setProperty("view-transition-name", "opened");
    change.finished.finally(() => to?.style.removeProperty("view-transition-name"));
  });
  await change.updateCallbackDone;
}

const rowOf = (path) => app.querySelector(`tr[data-path="${CSS.escape(path)}"]`);

document.addEventListener("click", (event) => {
  const row = event.target.closest(".rows tr[data-path]");
  const several = event.ctrlKey || event.metaKey || event.shiftKey;
  if (row && !event.button && (selecting || several) && !event.target.closest("input, button")) {
    event.preventDefault();
    setSelecting(true);
    return here.selection.press(row, event.shiftKey);
  }
  const link = event.target.closest("a[data-path], a[data-page]");
  if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  jump = shelf.find((item) => item.path === link.dataset.path && item.hit);
  // The key of the open place leads back to where one was. More is lit for the pages behind it too, and opens its list from there.
  if (link.closest(".deck") && link.matches("[aria-current]") && (link.dataset.page !== "more" || here.page === "more") && !panes.isSplit?.()) return link.matches(".home") ? go("") : go(here.page ? here.path : "");
  if (link.dataset.page) goPage(link.dataset.page, link.getAttribute("href"));
  else if (isPicture(shelf.find((item) => item.path === link.dataset.path)) || (link.matches(".tape") && isPicture(link.dataset))) look(link.dataset.path, link);
  else if (isPaper(shelf.find((item) => item.path === link.dataset.path)) || (link.matches(".tape") && isPaper(link.dataset))) read(link.dataset.path, link);
  else if (isAudio(link.dataset.path) && !link.closest(".above")) listen(link.dataset.path);
  else if (isVideo(shelf.find((item) => item.path === link.dataset.path))) watch(link.dataset.path, link);
  else go(link.dataset.path, link);
});
for (const type of ["pointerover", "pointerdown", "focusin"]) {
  document.addEventListener(type, (event) => {
    const link = event.target.closest?.("a[data-path]");
    // A row that waits to be replaced may name a file that is gone.
    if (link && (!link.closest(".rows") || here.list === listings.get(here.path))) load(link.dataset.path).catch(() => {});
  });
}
const PAGES = {
  settings: {
    title: "Settings",
    draw: () => [h("header", {}, h("h1", { tabindex: "-1" }, "Settings"), moreKeys()), settingsSheet({ version: app.dataset.version, signOut })],
  },
  more: { title: "More", draw: () => moreSheet({ signOut }) },
  git: { title: "Git", draw: gitSheet },
  access: { title: "Access log", draw: accessSheet },
  servers: { title: "Servers", draw: () => serversSheet({ go, refresh }) },
  shares: { title: "Shared links", draw: () => sharesSheet({ refresh }) },
  shortcuts: { title: "Shortcuts", draw: shortcutsSheet },
  about: { title: "About", draw: aboutSheet },
  roadmap: { title: "Roadmap", draw: () => roadmapSheet({ version: app.dataset.version }) },
  activity: {
    title: "Activity",
    async draw() {
      const records = async () => (await call("GET", "/api/activity")).json();
      const clear = async () => (await call("DELETE", "/api/activity"), refresh());
      return activitySheet(await records(), { redraw: records, clear });
    },
  },
};

/** The page the address names, and the folder it is about: "/git/projects/site". */
function pageOfAddress() {
  const [name, ...path] = location.pathname.slice(1).split("/").map(decodeURIComponent);
  return PAGES[name] && { name, path: path.join("/") };
}

/** Labels come with the first page after signing in, and again after every change: they follow their items. */
let labelled;
const getLabels = () => (labelled ??= loadLabels().catch(() => (labelled = undefined)));
addEventListener("files-changed", () => (labelled = undefined));

function open(direction) {
  const page = pageOfAddress();
  return page ? showPage(page.name, direction) : show(pathOfPage(), direction);
}

/** What the keyboard can do. */
function shortcutsSheet() {
  const main = isMac ? "⌘" : "Ctrl";
  const groups = [
    ["Moving around", [["Open the item", ["Enter"]], ["Go through the items", ["↑", "↓", "←", "→"]], ["Search", ["/"]], ["New tab", [isMac ? "⌥" : "Alt", "T"]], ["Split the screen", [main, "\\"]], ["Show this page", ["?"]]]],
    [
      "Files and folders",
      [
        ["Select everything", [main, "A"]],
        ["Select one more item", [main, "click"]],
        ["Select a range", ["Shift", "click"]],
        ["Stop selecting", ["Esc"]],
        ["Download", [main, "Shift", "D"]],
        ["Rename", ["F2"]],
        ["Delete, asks first", ["Delete"]],
        ["Delete for good, without asking", [main, "Shift", isMac ? "⌫" : "Delete"]],
      ],
    ],
    ["Open file", [["Previous or next file", ["←", "→"]], ["Save", [main, "S"]], ["Find in the file", [main, "F"]], ["Undo", [main, "Z"]], ["Turn lines into a comment", [main, "/"]], ["Leave full screen", ["Esc"]]]],
    ["Pictures", [["Previous or next picture", ["←", "→"]], ["Larger or smaller", ["+", "-"]], ["Fit to screen", ["0"]], ["Only the picture", ["F"]], ["Close", ["Esc"]]]],
    [
      "Video",
      [
        ["Play or pause", ["Space"]],
        ["Back or forward 10 seconds", ["←", "→"]],
        ["Louder or quieter", ["↑", "↓"]],
        ["Sound on or off", ["M"]],
        ["Subtitles", ["C"]],
        ["Full screen", ["F"]],
        ["Next or previous video", ["N", "P"]],
      ],
    ],
  ];
  const line = ([what, keys]) => [h("dt", {}, what), h("dd", {}, keys.map((name) => h("kbd", {}, name)))];
  return [
    h("header", {}, h("h1", { tabindex: "-1" }, "Shortcuts")),
    h("div", { class: "shortcuts" }, groups.map(([title, lines]) => h("section", {}, h("h2", {}, title), h("dl", {}, lines.map(line))))),
  ];
}

async function goPage(name, address = `/${name}`) {
  if (!(await mayLeave())) return;
  history.pushState(null, "", address);
  showPage(name, "in");
}

async function showPage(name, direction) {
  const { title, draw } = PAGES[name];
  const path = pageOfAddress()?.path ?? "";
  const now = (here = { path: here.path, page: name, address: location.pathname });
  let sheet;
  try {
    // Any page can be opened directly, so each checks the session.
    await load("");
    sheet = await draw(path);
  } catch (problem) {
    if (problem.status === 401) return;
    sheet = problemSheet("", problem);
  }
  if (here !== now) return;
  furnish();
  named(title);
  await setSheet(name === "git" ? join(path, ".git") : "", sheet, direction);
  app.querySelector("h1").focus({ preventScroll: true });
  if (shell) return;
  tuned = undefined;
  onScreen = {};
  idle.stir();
  tube.show((program = await programs.testCard()));
  burst("preview");
  readout("Test card", `SilentFiles ${app.dataset.version}`, "");
}

addEventListener("popstate", async () => {
  const wanted = location.pathname;
  if (wanted === (here.address ?? urlOf(here.path))) return; // Only the place on this page changed.
  if (pc.isDirty() && !(pc.has(pathOfPage()) && !pageOfAddress())) {
    history.pushState(null, "", urlOf(here.path));
    if (!(await mayLeave())) return;
    history.pushState(null, "", wanted);
  }
  open("out");
});
const isUnsaved = () => pc.isDirty() || isUploading() || panes.isDirty();
addEventListener("beforeunload", (event) => isUnsaved() && event.preventDefault());
watchPassage(() => isUnsaved() || document.querySelector("dialog[open], .player[data-playing]"));
addEventListener("keydown", (event) => {
  if (event.key !== "/" || event.target.closest("input, dialog, [contenteditable]")) return;
  const search = app.querySelector(".search");
  if (search) event.preventDefault(), search.focus();
});

const placeLink = (path, props, ...children) => h("a", { href: urlOf(path), "data-path": path, ...props }, children);

/** Shows an address, for a tab. */
async function visit(url) {
  if (!(await mayLeave())) return false;
  history.pushState(null, "", url);
  await open();
  return true;
}

/** The plus key next to the tabs. */
function addMenu(anchor) {
  const folder = here.file ? parentOf(here.path) : here.path;
  const inFolder = !here.page && !inTrash(folder);
  const chooser = app.querySelector(".sheet input[type=file]");
  openMenu(anchor, [
    ["New tab", () => tabs.newTab(), isMac ? "⌥T" : "Alt T"],
    ["New pane", () => (shell || panes).split("/"), isMac ? "⌘\\" : "Ctrl \\"],
    inFolder && ["New folder", () => create(folder, "folder")],
    inFolder && ["New text file", () => create(folder, "file")],
    inFolder && chooser && ["Upload files", () => chooser.click()],
  ]);
}

/** Keeps the key of the open place down. A page without a key of its own belongs to More. */
function markPlace(place) {
  const keys = [...cabinet.querySelectorAll(".deck a:not(.brand)")];
  const at = keys.find((key) => (key.dataset.page ?? key.dataset.path) === place) ?? keys.find((key) => key.dataset.page === "more");
  for (const key of keys) key === at ? key.setAttribute("aria-current", "page") : key.removeAttribute("aria-current");
}

/** The way back from a page to the folder one came from. It stays in sight. */
const wayBack = () => h("nav", { class: "wayback", "aria-label": "Back" }, placeLink(here.path, { class: "key" }, face(icon("back"), h("span", { class: "short" }, `Back to ${titleOf(here.path)}`))));

/** The way back: every folder that the open sheet lies in. */
function crumbs(path) {
  const parts = path ? path.split("/") : [];
  const above = parts.map((_, i) => parts.slice(0, i).join("/"));
  const nav = h(
    "nav",
    { class: "above", "aria-label": "Folders", hidden: !above.length },
    above.map((folder) => placeLink(folder, {}, h("span", {}, titleOf(folder)))),
  );
  // The nearest folders matter most. The terminal draws this before it is seen, and only what is seen can be scrolled.
  const seen = new ResizeObserver(() => {
    if (!nav.clientWidth) return;
    seen.disconnect();
    nav.scrollTo(nav.scrollWidth, 0);
  });
  seen.observe(nav);
  return nav;
}

// The television. It stays where it is and shows whatever is pointed at.

const screen = h("canvas", { "aria-hidden": "true" });
const tube = createTube(screen);
let program; // What the glass shows, or showed before the set was left alone
const idle = createIdle({
  may: () => Boolean(glass.offsetWidth && program && app.querySelector(".desk")) && setting("signal") !== "standby",
  change(clock) {
    tube.show(clock ?? program);
    burst(clock ? "micro" : "preview", { minor: true, level: 0.55 });
  },
  update: (clock) => tube.update(clock),
});
watchActions(() => (shell || window.silentfiles)?.stir());
const label = h("strong");
const facts = h("span");
const counter = h("span", { class: "counter" });
const glass = placeLink("", { class: "glass" }, screen);
// The set on the sign-in page has no signal yet, so its static runs on. In front of the files each change of the picture brings its own static.
new ResizeObserver(() => television(glass.offsetWidth && app.querySelector(".door") ? 1 : 0)).observe(glass);
/** The item on the screen, and the items around it that the two arrow keys step through. */
let tuned;
let shelf = [];
/** What the television shows. Another pane may have asked for it. */
let displayed;
let signalled = setting("signal");
onSettings(() => {
  const signal = setting("signal");
  if (signal !== signalled && glass.offsetWidth) {
    play(signal === "standby" ? "cool" : signalled === "standby" ? "warm" : "mode");
  }
  signalled = signal;
  tube.setSignal(signal);
  here.redraw?.();
});

/** The volume of all sounds, in ten steps and off. Turned step by step, or pressed for off and on. */
let showKnob;
const knob = h("button", { class: "knob", type: "button", onclick: () => choose({ sound: !setting("sound") }) }, h("i"));
onSettings(() => {
  knob.title = setting("sound") ? `Sounds: ${setting("volume")}%` : "Sounds: off";
  knob.setAttribute("aria-label", knob.title);
  showKnob?.();
});
showKnob = turnable(knob, {
  steps: 10,
  spread: 240,
  at: () => (setting("sound") ? setting("volume") / 10 : 0),
  to: (step) => (play("detent", 0, 1, "tv"), choose(step ? { sound: true, volume: step * 10 } : { sound: false })),
});

const slot = createSlot();
/** Puts the film on the screen into the recorder. */
const starter = iconKey("play", "Insert the shown video", () => watch(displayed.path), { class: "start", disabled: true });
const cabinet = h("section", { class: "station", "aria-label": "Preview" });


function station() {
  const turns = () => [
    withName(iconKey("prev", "Previous item", () => panes.step(-1) || step(-1), { class: "turn" }), "Previous"),
    withName(iconKey("next", "Next item", () => panes.step(1) || step(1), { class: "turn" }), "Next"),
  ];
  const [back, next] = turns();
  const keys = h(
    "div",
    { class: "deck" },
    placeLink("", { class: "brand", "aria-label": "SilentFiles" }, icon("mark"), h("span", {}, "SilentFiles")),
    turns(), // For the slim set, which has no recorder
    h("a", { class: "key square home", href: "/", "data-path": "", "aria-label": "Files", title: "Files" }, face(icon("folder"), under("Files"))),
    panes.splitKey(() => (here.page ? "/" : urlOf(here.path))),
    setKey,
    linkKey("trash", "Trash", { "data-path": TRASH, href: urlOf(TRASH) }),
    linkKey("clock", "Activity", { href: "/activity", "data-page": "activity" }),
    linkKey("gear", "Settings", { href: "/settings", "data-page": "settings" }),
    linkKey("others", "More", { href: "/more", "data-page": "more", class: "key square others" }),
    iconKey("leave", "Sign out", signOut, { class: "leave" }),
  );
  // The recorder: without a tape inside only the outer keys and the one that starts the shown film do something.
  const recorder = h(
    "div",
    { class: "vcr" },
    slot,
    h("i", { class: "vent" }),
    h("div", { class: "keys" }, back, iconKey("rewind", "Rewind the tape", () => {}, { disabled: true }), starter, iconKey("fast-forward", "Wind the tape forward", () => {}, { disabled: true }), next),
    knob,
  );
  cabinet.replaceChildren(h("div", { class: "case" }, h("i", { class: "handle" }), glass, h("div", { class: "front" }, recorder, h("p", { class: "readout" }, label, facts, counter), keys)), rackUnderTelevision());
  return cabinet;
}

const linkTo = (page, title) => h("a", { class: "key", href: `/${page}`, "data-page": page }, face(title));
/** What the icon means, written below it where there is no pointer that could ask. The key has its full name already. */
const under = (name) => h("span", { class: "under", "aria-hidden": "true" }, name);
const withName = (key, name) => (key.firstChild.append(under(name)), key);
const linkKey = (name, title, props) => h("a", { class: "key square", "aria-label": title, title, ...props }, face(icon(name), under(title)));

function readout(name, about, position) {
  label.textContent = name;
  facts.textContent = about;
  counter.textContent = position;
}

/** Shows an item on the television. The words change at once; the picture follows when it is ready. `how` names the static that goes with it. */
async function tune(item, how = "preview") {
  if (tuned && tuned.path === item.path && tuned.modified === item.modified && tuned.entries === item.entries) return;
  tuned = item;
  const index = shelf.findIndex((other) => other.path === item.path);
  const position = index < 0 ? "" : `${String(index + 1).padStart(2, "0")}/${String(shelf.length).padStart(2, "0")}`;
  app.querySelector("tr[data-tuned]")?.removeAttribute("data-tuned");
  rowOf(item.path)?.setAttribute("data-tuned", "");
  await (shell || window.silentfiles).display(item, position, how);
}

let onScreen = {}; // Path and kind of the picture on the glass
let settle = () => {}; // Ends the search for the picture asked for last
async function display(item, position, how) {
  settle();
  // Counted is what the list shows.
  if (item.entries) item = { ...item, entries: item.entries.filter(({ name }) => (item.path || name !== TRASH) && (setting("hidden") || !name.startsWith("."))) };
  displayed = item;
  readout(titleOf(item.path), item.dir ? (item.entries ? count(item.entries.length) : "Folder") : size(item.size), position);
  glass.href = urlOf(item.path);
  starter.disabled = item.dir || kindOf(item.path) !== "video";
  glass.dataset.path = item.path;
  glass.setAttribute("aria-label", `Open ${titleOf(item.path)} from the preview`);
  if (!glass.offsetWidth) return; // Phones have no television.
  try {
    let found;
    const search = setTimeout(() => (found = searching()), 350);
    settle = () => (clearTimeout(search), found?.());
    const picture = await programs.draw(item, { fileUrl, stillUrl, load });
    if (displayed !== item) return;
    settle();
    program = picture;
    const kind = item.dir ? "folder" : kindOf(item.name).replace("code", "text");
    const { path, kind: before } = onScreen;
    onScreen = { path: item.path, kind };
    // The same item with news from the server is still the same channel.
    if (path === item.path) return idle.isResting() || tube.update(picture);
    if (idle.isResting()) return idle.stir(); // Brings the new picture.
    tube.show(picture);
    const minor = how === "micro";
    const sound = picture.broken ? "broken" : found ? "signal" : how === "channel" ? how : kind === "file" ? "unsupported" : kind === before ? "micro" : "preview";
    burst(sound, { minor, level: minor && sound !== "micro" ? 0.55 : 1 });
  } catch (problem) {
    if (!(problem instanceof Problem)) throw problem;
    if (displayed !== item) return;
    settle();
    burst("glitch");
  }
}

const count = (items) => (items === 1 ? "1 item" : `${items.toLocaleString()} items`);

/** In a folder the arrow keys change the preview; in an open file they turn to the next file. */
function step(by) {
  if (pc.isOpen()) return pc.step(by);
  const items = here.file ? shelf.filter((item) => !item.dir) : shelf;
  if (!items.length || here.page) {
    facts.textContent = "No items here to turn to";
    counter.textContent = "";
    return;
  }
  const at = items.findIndex((item) => item.path === tuned?.path);
  const next = items[at < 0 ? (by > 0 ? 0 : items.length - 1) : (at + by + items.length) % items.length];
  if (here.file) return turnTo(next.path);
  tune(next, "channel");
  rowOf(next.path)?.scrollIntoView({ block: "nearest" });
}

/** The row or tile that lies in a direction. */
function neighbour(row, direction) {
  const rows = [...row.parentNode.querySelectorAll("tr[data-path]")];
  const at = rows.indexOf(row);
  const sideways = direction === "Left" || direction === "Right";
  const forward = direction === "Down" || direction === "Right";
  if (!row.closest(".tiles")) return sideways ? undefined : rows[at + (forward ? 1 : -1)];
  if (sideways) return rows[at + (forward ? 1 : -1)];
  const beyond = forward ? rows.slice(at + 1) : rows.slice(0, at).reverse();
  const line = beyond.find((other) => other.offsetTop !== row.offsetTop)?.offsetTop;
  const distance = (other) => Math.abs(other.offsetLeft - row.offsetLeft);
  return beyond.filter((other) => other.offsetTop === line).sort((a, b) => distance(a) - distance(b))[0];
}

async function turnTo(path) {
  if (!(await mayOpen(path))) return;
  history.replaceState(null, "", urlOf(path));
  show(path);
}

// Crossing rows on the way to somewhere else should not change the picture.
let dwell;
const tuneRow = (row, wait) => {
  clearTimeout(dwell);
  const item = row && shelf.find((item) => item.path === row.dataset.path);
  if (item) dwell = setTimeout(() => row.isConnected && tune(item, "micro"), wait);
};
addEventListener("pointerover", (event) => event.pointerType === "mouse" && tuneRow(event.target.closest?.("tr[data-path]"), 90));
addEventListener("focusin", (event) => event.target.closest("tr[data-path] a") && tuneRow(event.target.closest("tr"), 0));
addEventListener("keydown", (event) => {
  const row = event.key.startsWith("Arrow") && event.target.closest?.("tr[data-path]");
  const next = row && neighbour(row, event.key.slice(5));
  if (next) event.preventDefault(), next.querySelector("a").focus();
  const turn = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (turn && here.file && !event.target.closest?.("input, video, audio, dialog, [popover], .cm-editor")) step(turn);
});

const heading = (path) => h("h1", { tabindex: "-1" }, titleOf(path));

const waiting = (path) => [
  h("header", {}, heading(path)),
  h("div", { class: "waiting", "aria-busy": "true", role: "status" }, h("span", {}, "Opening"), h("i"), h("i"), h("i")),
];

const problemSheet = (path, problem) => [
  h("header", {}, heading(path)),
  h("div", { class: "note" }, h("p", {}, problem.message), h("div", { class: "actions" }, placeLink("", { class: "key primary" }, face("Go to Files")), key("Try again", refresh))),
];

// A folder

// A folder

const DAY = 86_400_000;
const MB = 1_000_000;
const midnight = () => new Date().setHours(0, 0, 0, 0);
/** What the filters offer. Every choice but the first has a test. */
const SIZE_RANGES = [[0, MB - 1], [MB, 100 * MB], [100 * MB + 1, Infinity], [1000 * MB + 1, Infinity]];
const ageRange = (age) => (age === "older" ? [0, midnight() - 365 * DAY - 1] : [midnight() - age * DAY, Infinity]);
const within = (value, [from, to]) => value >= from && value <= to;
const FILTERS = {
  type: ["Type", [["", "Every type"], ...GROUPS.map((group) => [group, group])], (item, group) => typeOf(item.label, item.dir).group === group],
  age: [
    "Changed",
    [["", "Any time"], ["0", "Today"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["365", "Last 12 months"], ["older", "Longer ago"]],
    (item, age) => within(item.modified, ageRange(age)),
  ],
  color: ["Color", [["", "Any color"], ...Object.entries(COLORS).map(([name, [title]]) => [name, title])], (item, color) => labelOf(item.path).color === color],
  flag: ["Flag", [["", "All items"], ["yes", "Flagged"]], (item) => labelOf(item.path).flag],
  get tag() {
    return ["Tag", [["", "Any tag"], ...allTags().map((tag) => [tag, tag])], (item, tag) => labelOf(item.path).tags?.includes(tag)];
  },
  size: [
    "Size",
    [["", "Any size"], ["0", "Under 1 MB"], ["1", "1 to 100 MB"], ["2", "Over 100 MB"], ["3", "Over 1 GB"]],
    (item, step) => !item.dir && within(item.size, SIZE_RANGES[step]),
  ],
};
/** The filters the server can apply while it searches, as a part of the address */
const SEARCHED = {
  type: (group) => ({ types: endingsOf(group) }),
  size: (step) => range("above", "below", SIZE_RANGES[step]),
  age: (age) => range("since", "until", ageRange(age)),
};
const range = (low, high, [from, to]) => ({ [low]: from, ...(to < Infinity && { [high]: to }) });
const sizeStep = (item) => (item.size < MB ? 0 : item.size <= 100 * MB ? 1 : 2);

/** Filters belong to one folder, so nothing seems to be missing in the next one. */
let filters = { path: "" };

const ORDER = {
  name: (a, b) => collator.compare(a.label, b.label),
  modified: (a, b) => a.modified - b.modified,
  type: (a, b) => collator.compare(extension(a), extension(b)) || ORDER.name(a, b),
  size: (a, b) => bytesOf(a) - bytesOf(b),
};
const bytesOf = (item) => (item.dir ? (weights.get(item.path)?.[0] ?? 0) : item.size);
const extension = (item) => (item.dir ? "" : item.label.slice(item.label.lastIndexOf(".") + 1));

/** The group of an item: its place among the groups and its name. */
const GROUPING = {
  none: () => [0, ""],
  type(item) {
    const { group } = typeOf(item.label, item.dir);
    return [GROUPS.indexOf(group), group];
  },
  modified(item) {
    const age = midnight() - item.modified;
    const names = ["Today", "Yesterday", "Last 7 days", "Last 30 days", "Last 12 months", "Older"];
    const place = [0, DAY, 7 * DAY, 30 * DAY, 365 * DAY].findIndex((limit) => age <= limit);
    return [place < 0 ? 5 : place, names.at(place)];
  },
  color(item) {
    const { color } = labelOf(item.path);
    const place = Object.keys(COLORS).indexOf(color);
    return place < 0 ? [99, "No color"] : [place, COLORS[color][0]];
  },
  size: (item) => (item.dir ? [0, "Folders"] : [sizeStep(item) + 1, FILTERS.size[1][sizeStep(item) + 1][1]]),
};

function arrange(items) {
  const compare = ORDER[setting("sort")];
  const direction = setting("order") === "down" ? -1 : 1;
  const group = GROUPING[setting("group")];
  return items
    .map((item) => ({ ...item, group: group(item) }))
    .sort((a, b) => a.group[0] - b.group[0] || (setting("folders") && b.dir - a.dir) || direction * compare(a, b));
}

const TOO_MANY = "There may be more. Search in a smaller folder to see everything.";
function folderSheet(path, entries, back) {
  const trashed = inTrash(path);
  const items = entries
    .filter(({ name }) => path || name !== TRASH)
    .map((entry) => ({ ...entry, label: titleOf(join(path, entry.name)), path: join(path, entry.name) }));
  const body = h("div", { class: "rows" });
  const folder = { path, dir: true, name: nameOf(path), entries };
  if (filters.path !== path) filters = { path };
  tuned = undefined;
  /** What a search found, while there is one. */
  let found;
  /** Whether the search still reads files, and what it left out, in words. */
  let reading = false;
  let more = "";

  if (path === TRASH && items.length) {
    call("GET", "/api/trash").then((answer) => answer.json()).then((origins) => {
      for (const item of items) if (item.name in origins) item.origin = parentOf(origins[item.name]);
      if (!found && here.redraw === list) list();
    }).catch(() => {}); // Without it, the list only says less.
  }

  const list = () => {
    const all = found ?? items;
    const visible = all.filter((item) => setting("hidden") || !/(^|\/)\./.test(item.label));
    const active = Object.keys(FILTERS).filter((name) => filters[name]);
    const shown = visible.filter((item) => active.every((name) => FILTERS[name][2](item, filters[name])));
    const sorted = (shelf = arrange(shown));
    if (shelf.some(isVideo)) (window.requestIdleCallback ?? setTimeout)(prepare);
    const empty = () => {
      if (visible.length) return "Nothing here matches these filters.";
      if (all.length) return ["Everything here is hidden.", key("Show hidden files", () => choose({ hidden: true }))];
      if (found && !search.value.trim()) return "No file is like this.";
      if (found) return reading ? "No name matches so far." : `“${search.value.trim()}” is in no name and in no text file here.`;
      return trashed ? "The trash is empty." : "Nothing here yet. Drag files here from your device, or press Upload.";
    };
    body.replaceChildren(
      ...(active.length ? [activeFilters(active, shown.length, visible.length)] : []),
      ...(found && finder.active().length ? [h("div", { class: "filters", role: "status" }, h("span", {}, "Searching only for"), chips(finder.active(), finder.wanted, (name) => finder.only(name, "")))] : []),
      ...(found && more ? [h("p", { class: "looking", role: "status" }, more)] : []),
      sorted.length ? table(sorted, back) : h("div", { class: "note" }, [empty()].flat()),
    );
    if (body.isConnected) changeKeys();
    body.classList.toggle("hits", Boolean(found));
    if (!sorted.length) tell("No records");
    if (!found) finder.show("ready", "Ready");
    else if (reading) finder.show("busy", "Reading files");
    else finder.show(shown.length ? "found" : "none", shown.length ? `${shown.length.toLocaleString()} found` : "Nothing found");
  };
  const filter = (name, value) => {
    filters[name] = value;
    list();
  };
  const chips = (names, chosen, off) =>
    names.map((name) => {
      const [title, options] = FILTERS[name];
      const label = options.find(([value]) => value === chosen[name])[1];
      return plain([label, icon("close")], () => off(name), { "aria-label": `Remove filter: ${title}, ${label}` });
    });
  const activeFilters = (active, shown, total) =>
    h("div", { class: "filters", role: "status" }, h("span", {}, `Showing ${shown.toLocaleString()} of ${count(total)}`), chips(active, filters, (name) => filter(name, "")));
  here.redraw = list;

  let turn = 0;
  const look = async (now) => {
    const mine = ++turn;
    const query = search.value.trim();
    reading = false;
    more = "";
    const only = finder.active();
    if (!query && !only.length) {
      found = undefined;
      return sift(body, undefined, list);
    }
    if (!now) await new Promise((done) => setTimeout(done, 120));
    if (mine !== turn) return;
    finder.show("busy", query ? "Searching names" : "Looking through files");
    const from = finder.from();
    const asked = new URLSearchParams({ path: from, q: query, ...Object.assign({}, ...only.map((name) => SEARCHED[name](finder.wanted[name]))) });
    const ask = (what) => call("GET", `/api/search${what}?${asked}`);
    const isWanted = (item) => only.every((name) => FILTERS[name][2](item, finder.wanted[name]));
    const itemOf = (entry) => ({ ...entry, label: from ? entry.name.slice(from.length + 1) : entry.name, path: entry.name });
    try {
      const answer = await ask("");
      const names = await answer.json();
      if (mine !== turn) return;
      if (answer.headers.has("X-More")) more = TOO_MANY;
      // Reading files takes longer, so the names are shown first. One letter is in almost every file.
      reading = query.length > 1 && !onServer(from) && from !== SERVERS;
      const all = names.map(itemOf).filter(isWanted);
      await sift(body, new Set(all.map((item) => item.path)), () => ((found = all), list()), () => mine === turn);
      if (mine !== turn) return;
      if (reading) {
        if (!now) await new Promise((done) => setTimeout(done, 250));
        if (mine !== turn) return;
        if (!now) play("scan");
        const { found: hits, all: whole } = await (await ask("/inside")).json();
        if (mine !== turn) return;
        const known = new Map(found.map((item) => [item.path, item]));
        for (const { line, text, ...entry } of hits) {
          const item = { ...itemOf(entry), hit: { line, text } };
          if (isWanted(item)) known.set(entry.name, item);
        }
        found = [...known.values()];
        reading = false;
        if (!whole) more = TOO_MANY;
        sift(body, undefined, list);
      }
      play(found.length ? "found" : "missing", 0, now ? 1 : 0.6);
    } catch (problem) {
      if (mine !== turn) return;
      reading = false;
      list();
      toast(problem.message, undefined, "error");
    }
  };
  const finder = createFinder(look, { choice: path && !trashed && !onServer(path) && path !== SERVERS, place: path, hint: onServer(path) || path === SERVERS ? "Name" : "Name or text", filters: { type: FILTERS.type, size: FILTERS.size, age: FILTERS.age } });
  const search = finder.input;
  list();
  if (setting("weigh") && !onServer(path) && path !== SERVERS && items.some((item) => item.dir)) {
    const mine = here;
    const known = () => items.map((item) => weights.get(item.path)?.[0]).join();
    const before = known();
    void weigh(path, () => here === mine && here.redraw === list).then((all) => {
      if (all && !found && here === mine && setting("sort") === "size" && known() !== before) shuffle(list);
    });
  }
  // Coming back, the item that was open is still selected.
  queueMicrotask(() => tune(items.find((item) => back && (back === item.path || back.startsWith(`${item.path}/`))) ?? folder));

  const view = key([icon("sliders"), "View"], () =>
    popUp(
      view,
      "panel view-panel",
      viewControls(),
      h("h3", {}, "Filter this folder"),
      h("div", { class: "pickers" }, Object.entries(FILTERS).map(([name, [title, options]]) => picker(title, filters[name] ?? "", options, (value) => filter(name, value)))),
    ),
  );
  const chooserOf = (props) => {
    const input = h("input", { type: "file", multiple: true, hidden: true, ...props, onchange: () => (bring(path, fromPicker(input.files)), (input.value = "")) });
    return input;
  };
  const [chooser, folderChooser] = [chooserOf(), chooserOf({ webkitdirectory: true })];
  const uploads = [["Upload files…", () => chooser.click()], "webkitdirectory" in folderChooser && ["Upload a folder…", () => folderChooser.click()]];
  const select = key([icon("check"), "Select"], () => setSelecting(!selecting), { class: "select", "aria-pressed": selecting });
  here.folderMenu = trashed || path === SERVERS ? undefined : (point) => openMenu(point, [...making, ...uploads, ["Download this folder", () => download([folder])], ["Details and permissions…", () => details([folder])], ["Select everything", selectAll, isMac ? "⌘A" : "Ctrl A"]]);
  const clone = async () => {
    const made = await cloneInto(path);
    if (made) listings.clear(), go(made);
  };
  const making = [
    ["New folder", () => create(path, "folder")],
    ["New text file", () => create(path, "file")],
    ["Clone Git repository…", clone],
  ];
  const link = async () => {
    const made = await connect();
    if (made) go(join(SERVERS, made));
  };
  const actions = path === SERVERS
    ? [view, linkTo("servers", "Change servers"), key("Connect a server", link, { class: "primary" })]
    : trashed
    ? [select, view, path === TRASH && items.length > 0 && key("Empty trash", () => deleteForGood(items), { class: "danger" })]
    : [
        chooser,
        folderChooser,
        gitKey(path),
        select,
        view,
        iconKey("download", "Download this folder", () => download([folder]), { class: "wide-only" }),
        key([icon("plus"), "New"], (event) =>
          openMenu(event.currentTarget, [
            ["Folder", () => create(path, "folder")],
            ["Text file", () => create(path, "file")],
            ["Git repository", async () => (await createRepository(path)) && goPage("git", gitUrl(path))],
            ["Clone Git repository…", clone],
            ["Connect a server…", link],
          ]),
        ),
        key([icon("upload"), "Upload"], (event) => openMenu(event.currentTarget, uploads), { class: "primary" }),
      ];
  const menu = here.folderMenu; // Its own: while the next folder is fetched, `here` is that one already.
  const about = menu && iconKey("more", "Actions for this folder", (event) => menu(event.currentTarget), { class: "phone-only" });
  return [h("header", {}, about ? h("div", { class: "titled" }, heading(path), about) : heading(path), h("div", { class: "actions" }, finder.node, h("div", { class: "tools" }, actions))), body];
}

function table(sorted, back) {
  const box = (row) => row.querySelector("input");
  const chosen = () => sorted.filter((_, i) => rows[i] && box(rows[i]).checked);
  /** Tapes that go together follow each other, as if a hand ran along the shelf. */
  const inTurn = (rows) => rows.forEach((row, i) => row.style.setProperty("--wait", `${Math.min(i, 10) * 16}ms`));
  let last = 0;
  here.selection = {
    items: chosen,
    update,
    pick(paths) {
      if (paths.length) drawMore(sorted.length);
      const wanted = new Set(paths);
      const moving = rows.filter((row) => box(row).checked !== wanted.has(row.dataset.path));
      inTurn(moving);
      moving.forEach((row) => (box(row).checked = !box(row).checked));
      if (moving.length) play(paths.length ? "pull" : "push");
      update();
    },
    /** Turns one row over, or takes everything between it and the row before. */
    press(row, range) {
      const at = rows.indexOf(row);
      const moving = range ? rows.slice(Math.min(at, last), Math.max(at, last) + 1).filter((row) => !box(row).checked) : [row];
      inTurn(moving);
      moving.forEach((row) => (box(row).checked = !box(row).checked));
      play(box(row).checked ? "pull" : "push");
      last = at;
      update();
    },
  };
  const bar = h("div", { class: "chosen", hidden: !selecting });
  const everything = () => {
    selectAll();
    bar.querySelector("button")?.focus();
  };
  function update() {
    const items = chosen();
    bar.hidden = !selecting && !items.length;
    const files = (items.length ? items : sorted).filter((item) => !item.dir);
    tell(`${sorted.length.toLocaleString()} ${sorted.length === 1 ? "record" : "records"}`, items.length && `${items.length.toLocaleString()} selected`, files.length && size(files.reduce((sum, item) => sum + item.size, 0)));
    rows.forEach((row) => row.toggleAttribute("data-chosen", box(row).checked));
    const rest = items.length < sorted.length;
    bar.replaceChildren(
      h("div", { class: "picked" }, h("strong", { role: "status" }, items.length ? `${items.length} selected` : "Nothing selected"), rest && plain("Select everything", everything), plain("Done", () => setSelecting(false))),
      ...(items.length ? [h("div", { class: "acts" }, actionKeys(items).filter(Boolean))] : []),
    );
  }

  const down = setting("order") === "down";
  const column = (sort, label) =>
    h(
      "th",
      { class: sort, role: "columnheader", "aria-sort": setting("sort") === sort && (down ? "descending" : "ascending") },
      plain(label, () => {
        shuffle(() => choose({ sort, order: setting("sort") === sort && !down ? "down" : "up" }));
        app.querySelector(`th.${sort} button`).focus();
      }),
    );

  const rows = [];
  const tbody = h("tbody", { role: "rowgroup" });
  // Drawing thousands of rows at once would block the page, so the rest follows when it is scrolled near.
  const more = new IntersectionObserver(([edge]) => edge.isIntersecting && drawMore(rows.length + 80), { rootMargin: "1600px" });
  function drawMore(until) {
    for (const item of sorted.slice(rows.length, until)) {
      const name = item.group[1];
      if (name && name !== sorted[rows.length - 1]?.group[1]) {
        // The line has the same columns as the rows. One cell over all of them would bring back the column that small lists hide.
        tbody.append(h("tr", { class: "group", role: "row" }, h("th", { colspan: 2, scope: "rowgroup", role: "rowheader" }, name), h("td", { class: "modified", role: "cell" }), h("td", { colspan: 2, role: "cell" })));
      }
      rows.push(row(item, () => setSelecting(true)));
      tbody.append(rows.at(-1));
    }
    // Hundreds of rows that all move would stutter.
    tbody.toggleAttribute("data-many", rows.length > 300);
    more.disconnect();
    if (rows.length < sorted.length) more.observe(rows.at(-1));
  }
  // Enough for the screen, for what was already scrolled into view, and for the item one comes back from.
  const old = app.querySelector(".sheet");
  const drawn = old?.dataset.of === here.path ? old.querySelectorAll("tr[data-path]").length : 0;
  drawMore(Math.max(60, drawn, sorted.findIndex((item) => item.path === back) + 20));
  const head = h("tr", { role: "row" }, h("th", { class: "pick" }, h("span", { class: "hidden" }, "Selected")), column("name", "Name"), column("modified", "Changed"));
  head.append(column("size", "Size"), h("th", { class: "more" }, h("span", { class: "hidden" }, "Actions")));
  const view = setting("view");
  const kind = view === "list" || view === "compact" ? view : `tiles ${view}`;
  update();
  // Tiles are laid out with a grid, which would take the table roles away if they were not written out.
  return h("div", { class: `fresh ${kind}` }, h("table", { role: "table" }, h("thead", { role: "rowgroup" }, head), tbody), bar);
}

/** Rows glide from their old places to their new ones. */
function shuffle(redraw) {
  const first = () => [...app.querySelectorAll("tr[data-path]")].slice(0, 60);
  const places = new Map(first().map((row) => [row.dataset.path, [row.offsetLeft, row.offsetTop]]));
  redraw();
  app.querySelector(".fresh")?.classList.remove("fresh");
  if (isCalm()) return;
  const moves = first().map((row) => {
    const [left, top] = places.get(row.dataset.path) ?? [];
    return left === undefined ? [row] : [row, left - row.offsetLeft, top - row.offsetTop];
  });
  for (const [row, x, y] of moves) {
    if (x === undefined) row.animate({ opacity: [0, 1], transform: ["translateX(22px)", "none"] }, { duration: 280, easing: "cubic-bezier(.2,.9,.25,1)" });
    else if (x || y) row.animate({ transform: [`translate(${x}px, ${y}px)`, "none"] }, { duration: 280, easing: "cubic-bezier(.2,.9,.25,1)" });
  }
}

/** Pictures that were seen once. They do not develop again when the list is drawn anew. */
const developed = new Set();
/** A picture as an instant photo. It lies a little askew, always the same way, and develops when it arrives. */
function snapshot(item, photo) {
  const lean = ([...item.path].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) >>> 0, 7) % 9) / 2 - 2;
  photo.addEventListener("load", () => {
    // Very long ones, and small icons, are shown whole.
    const [wide, tall] = [photo.naturalWidth, photo.naturalHeight];
    photo.toggleAttribute("data-whole", Math.max(wide, tall) < 96 || Math.max(wide / tall, tall / wide) > 1.9);
    if (!developed.has(item.path) && !isCalm()) photo.animate({ opacity: [0, 0.5, 1] }, { duration: 700, easing: "ease-out" });
    developed.add(item.path);
  });
  return h("i", { class: "snapshot", style: `--lean: ${lean}deg` }, h("i", { class: "snapshot-face" }, photo));
}

const picture = (item) => {
  const icon = fileIcon(item.label, item.dir);
  const tiles = setting("view") === "icons" || setting("view") === "gallery";
  if (!tiles || kindOf(item.label) !== "image" || item.dir) return icon;
  const large = item.size > 8 * MB; // Too much to load for a tile
  const small = stillUrl(item, setting("view") === "icons" ? 240 : 480);
  if (large && small === fileUrl(item.path)) return icon;
  const photo = h("img", { src: small, alt: "", loading: "lazy", decoding: "async" });
  const whole = snapshot(item, photo);
  photo.addEventListener("error", () => {
    // A kind the server does not know may be one the browser does.
    if (large || isDeveloped(item.path) || photo.getAttribute("src") === fileUrl(item.path)) whole.replaceWith(icon);
    else photo.src = fileUrl(item.path);
  });
  return whole;
};

/** What was counted in folders, by path: the bytes, and whether that is everything. It stays while other folders are shown. */
const weights = new Map();
function weightOf(path) {
  const [bytes, all] = weights.get(path) ?? [];
  return bytes === undefined ? "" : all ? size(bytes) : `over ${size(bytes)}`;
}

/** Counts the folders in `path` one after the other and writes their sizes into the list. `stays()` says whether it is still shown. */
async function weigh(path, stays) {
  for (let after = ""; after !== null; ) {
    const answer = await call("GET", `/api/weights?path=${encodeURIComponent(path)}&q=${encodeURIComponent(after)}`).then((answer) => answer.json()).catch(() => undefined);
    if (!answer || !stays()) return false; // The list is right without them.
    for (const [name, weight] of Object.entries(answer.folders)) {
      const inner = join(path, name);
      const before = weightOf(inner);
      weights.set(inner, weight);
      const cell = rowOf(inner)?.querySelector("td.size");
      if (!cell || weightOf(inner) === before) continue;
      cell.textContent = weightOf(inner);
      if (!isCalm()) cell.animate({ opacity: [0, 1] }, { duration: 220 });
    }
    after = answer.next;
  }
  return true;
}

function row(item, onpick) {
  return h(
    "tr",
    { role: "row", "data-path": item.path, "data-dir": Boolean(item.dir), "data-tuned": item.path === tuned?.path, "data-awaited": arriving.has(item.path) },
    h("td", { role: "cell", class: "pick" }, h("input", { type: "checkbox", "aria-label": `Select ${item.label}`, onchange: onpick })),
    h("td", { role: "cell", class: "name" }, placeLink(item.path, {}, picture(item), h("span", { title: item.label }, item.label, item.origin !== undefined && h("small", { class: "origin" }, `From ${titleOf(item.origin)}`), item.hit && h("small", {}, h("b", {}, `Line ${item.hit.line}`), item.hit.text)), marks(item.path))),
    h("td", { role: "cell", class: "modified" }, dates.format(item.modified)),
    h("td", { role: "cell", class: "size" }, item.dir ? weightOf(item.path) : size(item.size)),
    h("td", { role: "cell", class: "more" }, iconButton("more", `Actions for ${item.label}`, (event) => itemMenu(event.currentTarget, [item]))),
  );
}

/** The most used actions as large keys, for an open file or a selection. */
const actionKeys = (items) => {
  const trashed = inTrash(items[0].path);
  const act = (name, title, word, run, props) => withName(iconKey(name, title, run, props), word);
  return [
    trashed && act("restore", "Restore", "Restore", () => restore(items)),
    act("download", "Download", "Download", () => download(items)),
    !trashed && act("copy", "Copy", "Copy", () => place(items, "copy"), { class: "wide-only" }),
    act("move", "Move", "Move", () => place(items, "move")),
    items.length === 1 && !trashed && act("rename", "Rename", "Rename", () => rename(items[0]), { class: "wide-only" }),
    act("trash", "Delete", "Delete", () => remove(items), { class: "danger" }),
    act("more", "More actions", "More", (event) => itemMenu(event.currentTarget, items)),
  ];
};

const details = (items) => openDetails(items, go, { fixed: inTrash(items[0].path) }).catch((problem) => toast(problem.message, undefined, "error"));

/** Everything that can be done with one item or several. */
function itemMenu(anchor, items) {
  const [item] = items;
  const one = items.length === 1;
  const trashed = inTrash(item.path);
  const fixed = items.some(({ path }) => isFixed(path));
  const change = !trashed && !fixed;
  const remote = onServer(item.path);
  openMenu(
    anchor,
    [
      trashed && ["Restore", () => restore(items)],
      one && fixed && ["Change servers", () => goPage("servers", "/servers")],
      one && !item.dir && kindOf(item.path) === "archive" && ["Extract here", () => extract(item)],
      !fixed && ["Download", () => download(items), isMac ? "⌘⇧D" : "Ctrl Shift D"],
      one && change && !remote && ["Share link…", () => share(item)],
      one && change && ["Rename", () => rename(item), "F2"],
      !fixed && ["Move to…", () => place(items, "move")],
      change && ["Copy to…", () => place(items, "copy")],
      !fixed && [one ? "Details and permissions…" : "Permissions…", () => details(items)],
      change && !remote && ["Delete", () => remove(items), "Del"],
      !fixed && (trashed || remote) && ["Delete for good", () => deleteForGood(items), isMac ? "⌘⇧⌫" : "Ctrl Shift Del"],
    ],
    [
      one && here.path !== item.path && ["Open", () => go(item.path), "Enter"],
      one && ["Open in new tab", () => tabs.newTab(urlOf(item.path))],
      one && ["Open in split screen", () => (shell || panes).split(urlOf(item.path))],
      change && ["Color, flag and tags…", () => labelPanel(anchor, items, () => here.redraw?.())],
      one && change && item.dir && !remote && ["Ask for files…", () => askForFiles(item)],
      one && !trashed && [isPinned(item.path) ? "Unpin from the rack" : "Pin to the rack", () => pin(item)],
      change && ["Duplicate", () => copyAll(items, (item) => item.path)],
      change && ["Compress…", () => compress(items)],
      change && !remote && ["Delete without trash", () => deleteForGood(items), isMac ? "⌘⇧⌫" : "Ctrl Shift Del"],
    ],
  );
}

/** The selection when the row is part of it, otherwise only the row. */
function itemsAt(row) {
  const picked = here.selection?.items() ?? [];
  const item = shelf.find((item) => item.path === row?.dataset.path);
  return !item || picked.includes(item) ? picked : [item];
}

const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);
const isTyping = (target) => target.closest?.("dialog, [popover], select, textarea, [contenteditable], input:not([type=checkbox], [type=radio])");
const selectAll = () => (setSelecting(true), here.selection?.pick(shelf.map((item) => item.path)));

addEventListener("contextmenu", (event) => {
  const row = event.target.closest?.(".rows tr[data-path]");
  if (!row) {
    // The empty space stands for the folder itself.
    const empty = here.folderMenu && event.target.closest?.(".sheet") && !event.target.closest("a, button, input, textarea, .chosen");
    if (empty) event.preventDefault(), here.folderMenu({ x: event.clientX, y: event.clientY });
    return;
  }
  event.preventDefault();
  const { left, bottom } = row.getBoundingClientRect();
  // The menu key on a keyboard has no place of its own.
  const point = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : { x: left + 48, y: bottom };
  itemMenu(point, itemsAt(row));
});
// iPhones and iPads have no `contextmenu`, so a long press is timed.
if (navigator.vendor.startsWith("Apple")) {
  let timer;
  let held = false;
  addEventListener("touchstart", (event) => {
    const row = event.target.closest?.(".rows tr[data-path]");
    held = false;
    clearTimeout(timer);
    if (!row || event.touches.length > 1) return;
    const { clientX: x, clientY: y } = event.touches[0];
    timer = setTimeout(() => ((held = true), itemMenu({ x, y }, itemsAt(row))), 480);
  }, { passive: true });
  addEventListener("touchmove", () => clearTimeout(timer), { passive: true });
  addEventListener("touchend", (event) => (clearTimeout(timer), held && event.preventDefault()), { passive: false });
}

addEventListener("keydown", (event) => {
  if (isTyping(event.target)) return;
  const items = here.file ? [{ path: here.path }] : itemsAt(event.target.closest?.("tr[data-path]"));
  const control = event.ctrlKey || event.metaKey;
  const erase = event.key === "Delete" || (isMac && event.key === "Backspace");
  let act;
  if (erase && items.length) act = control && event.shiftKey ? () => eraseNow(items) : !control && event.key === "Delete" && (() => remove(items));
  else if (control && event.shiftKey && event.key.toLowerCase() === "d" && items.length) act = () => download(items);
  else if (event.key === "?" && !here.page && !app.querySelector(".door")) act = () => goPage("shortcuts");
  else if (event.key === "F2" && items.length === 1) act = () => rename(items[0]);
  else if (control && event.key === "a" && here.selection && app.querySelector(".rows")) act = selectAll;
  else if (event.key === "Escape" && selecting) act = () => setSelecting(false);
  if (act) event.preventDefault(), act();
});

// A file

/** What is read in a device of its own: PDF files on the microfiche reader, Office files on the printer */
const isPaper = (item) => item && !item.dir && ["pdf", "office"].includes(kindOf(item.path));
const isPicture = (item) => item && !item.dir && kindOf(item.path) === "image";

/** Opens a picture above the folder, together with the ones around it. */
const isAudio = (path) => kindOf(path) === "audio";
/** Opens the cassette player, with the other audio of this folder behind its keys. */
function listen(path) {
  const around = shelf.filter((item) => !item.dir && isAudio(item.path)).map((item) => item.path);
  const at = around.indexOf(path);
  (shell || window.silentfiles).playAudio(at < 0 ? [path] : around, Math.max(at, 0), (song) => [
    rowOf(song)?.querySelector("a"),
    app.querySelector(`.tape[data-path="${CSS.escape(song)}"]`),
  ]);
}

const isVideo = (item) => item && !item.dir && kindOf(item.path) === "video";
async function watch(path, link) {
  const around = shelf.filter(isVideo).map((item) => item.path);
  const at = around.indexOf(path);
  (shell || window.silentfiles).pauseAudio();
  const last = await openCinema(at < 0 ? [path] : around, Math.max(at, 0), {
    download: (path) => download([{ path, label: nameOf(path) }]),
    home: (other) => (other === path && link?.isConnected ? link : (rowOf(other)?.querySelector("a") ?? app.querySelector(".still"))),
    set: { room: app, screen, slot, tube },
  });
  if (here.file) return last === path || turnTo(last);
  const item = shelf.find((item) => item.path === last);
  if (item) tune(item);
  rowOf(last)?.querySelector("a")?.focus();
}

async function look(path, link) {
  const around = shelf.filter(isPicture);
  const at = around.findIndex((item) => item.path === path);
  // A picture from the rack may lie in another folder.
  const last = await openViewer(at < 0 ? [{ path, label: nameOf(path) }] : around, Math.max(at, 0), {
    download: (item) => download([item]),
    home: (other) => (other === path && link?.isConnected ? link : (rowOf(other)?.querySelector("a") ?? app.querySelector(here.file ? ".picture" : `.tape[data-path="${CSS.escape(other)}"]`))),
  });
  if (here.file) return last.path === path || turnTo(last.path);
  opened(last.path);
  if (at >= 0) tune(last);
  (rowOf(last.path)?.querySelector("a") ?? app.querySelector(`.tape[data-path="${CSS.escape(last.path)}"]`))?.focus({ preventScroll: true });
}

async function read(path, link) {
  const shown = () => (link?.isConnected ? link : (rowOf(path)?.querySelector("a") ?? app.querySelector(`.tape[data-path="${CSS.escape(path)}"]`)));
  const open = kindOf(path) === "pdf" ? openReader : openPrinter;
  await open({ path, label: nameOf(path) }, { download: (item) => download([item]), home: shown });
  if (here.file) return;
  opened(path);
  shown()?.focus({ preventScroll: true });
}

function fileSheet(path, entry) {
  const kind = kindOf(path);
  const item = { ...entry, label: entry.name, path };
  const body = h("div", { class: "file" });
  here.file = true;
  if (!inTrash(path)) opened(path);
  tuneFile(item);
  const about = h("p", { class: "facts" });
  about.textContent = `${size(entry.size)}, changed ${dates.format(entry.modified)}`;
  const note = (text, ...more) => {
    body.replaceChildren(h("div", { class: "note" }, h("p", {}, text), more));
  };
  if (kind === "image") body.append(h("button", { type: "button", class: "picture", "aria-label": `Zoom ${entry.name}`, onclick: () => look(path) }, h("img", { src: pictureUrl(path), alt: "" })));
  else if (kind === "video") {
    const still = h("video", { src: `${fileUrl(path)}#t=1`, muted: true, playsinline: true, preload: "metadata", tabindex: "-1", "aria-hidden": "true" });
    body.append(h("button", { type: "button", class: "picture still", "aria-label": `Play ${entry.name}`, onclick: () => watch(path) }, still, h("span", { class: "key primary" }, face(icon("play")))));
  }
  else if (kind === "audio") note("Plays in the cassette player, also while you do something else.", key("Play", () => listen(path), { class: "primary" }));
  else if (kind === "pdf")
    note("Opens in the microfiche reader.", key("Read", () => read(path), { class: "primary" }));
  else if (kind === "office") note("The printer shows it, read only.", key("Read", () => read(path), { class: "primary" }));
  else if (kind === "archive") note("This is an archive.", key("Extract here", () => extract(item), { class: "primary" }));
  else note("This file can't be shown here. Download it to open it.");
  return [
    h(
      "header",
      {},
      h("div", {}, heading(path), about),
      h(
        "div",
        { class: "actions file-keys" },
        actionKeys([item]),
      ),
    ),
    body,
  ];
}

/** Finds the files around an open one, also when the page was opened directly. */
async function tuneFile(item) {
  if (!shelf.some((other) => other.path === item.path)) {
    const folder = parentOf(item.path);
    const { entries } = await load(folder).catch(() => ({ entries: [] }));
    if (here.path !== item.path) return;
    shelf = entries.map((entry) => ({ ...entry, label: entry.name, path: join(folder, entry.name) })).sort(ORDER.name);
  }
  tuned = undefined;
  tune(item);
}

/** Where links and pictures in a Markdown file lead. Nothing is loaded from other sites. */
function markdownPlaces(path) {
  const inFiles = (url) => {
    if (/^[a-z][a-z\d+.-]*:|^\/\//i.test(url)) return;
    const [address] = url.split(/[?#]/);
    const steps = [];
    let part;
    try {
      part = decodeURIComponent(address);
    } catch {
      part = address;
    }
    for (const step of (part.startsWith("/") ? part : `${parentOf(path)}/${part}`).split("/")) {
      if (step === "..") steps.pop();
      else if (step && step !== ".") steps.push(step);
    }
    return steps.join("/");
  };
  return {
    find(url) {
      if (url.startsWith("#")) return { href: `#md-${url.slice(1).toLowerCase()}` };
      if (/^(https?|mailto):/i.test(url)) return { href: url };
      const target = inFiles(url);
      return target ? { href: urlOf(target), path: target } : undefined;
    },
    picture(url) {
      if (/^data:image\/(png|jpeg|gif|webp|avif);/i.test(url)) return url;
      const target = inFiles(url);
      return target ? fileUrl(target) : undefined;
    },
  };
}

// Changing things

/** Hands a download to the browser, and says so: some browsers show nothing at first. */
function fetchFile(url, name) {
  if (isHomeApp) return saveFile(url, name);
  h("a", { href: url, download: name }).click();
  toast(`Downloading ${name}.`);
}

/** Links that hold their file themselves: recovery codes and QR codes */
if (isHomeApp)
  addEventListener("click", (event) => {
    const link = event.target.closest?.('a[download][href^="data:"]');
    if (!link) return;
    event.preventDefault();
    saveFile(link.href, link.download);
  });

// What the server can make, most useful first.
const ARCHIVES = [
  ["zip", "ZIP, opens everywhere"],
  ["zip-store", "ZIP, no compression (fastest)"],
  ["seven-zip", "7Z, very small"],
  ["rar", "RAR"],
  ["tar", "TAR, no compression"],
  ["tar-gz", "TAR.GZ"],
  ["tar-bz2", "TAR.BZ2"],
  ["tar-xz", "TAR.XZ, very small"],
  ["tar-zst", "TAR.ZST, small and fast"],
  ["tar-lz4", "TAR.LZ4, fast"],
];
const ENDINGS = { "zip-store": ".zip", "seven-zip": ".7z" };
const endingOf = (format) => ENDINGS[format] ?? `.${format.replace("-", ".")}`;

/** Asks for the kind of archive, and whether folders bring their subfolders. */
function archiveChoice(items) {
  const chosen = { format: setting("archive"), subfolders: true };
  const folders = items.some((item) => item.dir);
  const content = h(
    "div",
    { class: "archive" },
    picker("Archive", chosen.format, ARCHIVES, (format) => {
      chosen.format = format;
      choose({ archive: format });
    }),
    folders &&
      h(
        "label",
        { class: "switch" },
        h("input", { type: "checkbox", role: "switch", checked: true, onchange: (event) => (chosen.subfolders = event.target.checked) }),
        "Include subfolders",
      ),
  );
  return { chosen, content };
}

/** One file downloads as it is. A folder or several items are packed first. */
function download(items) {
  const [item] = items;
  if (items.length === 1 && !item.dir) return fetchFile(`${fileUrl(item.path)}&download=true`, nameOf(item.path));
  const { chosen, content } = archiveChoice(items);
  return ask({
    title: items.length === 1 ? `Download ${titleOf(item.path)}` : `Download ${items.length} items`,
    text: "Everything is packed into one archive first.",
    content,
    action: "Download",
    async run() {
      const work = run("/api/download", { paths: items.map((item) => item.path), ...chosen });
      work.then(
        ({ id, to }) => fetchFile(`/api/download?id=${id}`, to),
        (problem) => problemCard(`Couldn't download ${items.length === 1 ? titleOf(item.path) : `${items.length} items`}`, problem.message),
      );
    },
  });
}

function create(folder, what) {
  const isFile = what === "file";
  let path;
  return ask({
    title: isFile ? "New text file" : "New folder",
    field: { label: "Name", value: isFile ? "untitled.txt" : "" },
    action: "Create",
    async run(name) {
      path = join(folder, name);
      if (name.includes("/")) throw new Problem(400, "A name can't have a slash in it.");
      await call("PUT", isFile ? fileUrl(path) : `/api/folder?path=${encodeURIComponent(path)}`);
      listings.clear();
      go(path);
    },
  });
}

const rename = (item) =>
  ask({
    title: "Rename",
    field: { label: "New name", value: nameOf(item.path) },
    action: "Rename",
    async run(name) {
      if (name.includes("/")) throw new Problem(400, "A name can't have a slash in it.");
      const to = join(parentOf(item.path), name);
      if (to === item.path) return;
      await move(item.path, to);
      afterMove(item.path, to);
    },
  });

/** Stays with an open file that moved; otherwise shows the folder again. */
function afterMove(from, to) {
  moved(from, to);
  if (selecting) setSelecting(false);
  listings.clear();
  if (here.path !== from) return pc.has(from) ? pc.renamed(from, to) : refresh();
  history.replaceState(null, "", urlOf(to));
  if (pc.has(from)) pc.renamed(from, to);
  else show(to);
}

/** Asks for a folder, then moves or copies the items there. */
function place(items, how) {
  let at = parentOf(items[0].path);
  const moving = new Set(items.map((item) => item.path));
  if (inTrash(at)) at = "";
  const places = h("div", { class: "places" });
  const copy = how === "copy";
  const one = items.length === 1 && nameOf(items[0].path);
  const way = route();
  const note = h("p", { class: "hint", role: "status", hidden: true });
  const target = (item) => join(at, nameOf(item.path));
  const going = () => items.filter((item) => target(item) !== item.path);
  let allow;
  async function draw() {
    const here = !copy && !going().length;
    allow(!here);
    note.hidden = !here;
    if (here) note.textContent = one ? "It is in this folder now. Choose another one." : "They are in this folder now. Choose another one.";
    way.write(placeOf(one ? items[0].path : parentOf(items[0].path)), placeOf(one ? join(at, one) : at));
    const name = h("strong", {}, titleOf(at));
    try {
      const { entries } = await load(at);
      if (copy) (note.textContent = "That name is taken here, so the copy gets a number."), (note.hidden = !(one && entries.some((entry) => entry.name === one)));
      const folders = entries.filter((entry) => entry.dir && entry.name !== TRASH && !moving.has(join(at, entry.name)));
      folders.sort((a, b) => collator.compare(a.name, b.name));
      const enter = (path) => () => ((at = path), draw());
      places.replaceChildren(
        h("p", {}, "Into ", name),
        at && plain([icon("up"), titleOf(parentOf(at))], enter(parentOf(at))),
        ...folders.map((entry) => plain([icon("folder"), titleOf(join(at, entry.name))], enter(join(at, entry.name)))),
      );
    } catch (problem) {
      places.replaceChildren(h("p", {}, problem.message));
    }
  }
  const what = one || `${items.length} items`;
  return ask({
    title: `${copy ? "Copy" : "Move"} ${what}`,
    before: [way, note],
    content: places,
    action: copy ? "Copy here" : "Move here",
    ready: (say) => ((allow = say), draw()),
    async run() {
      if (copy) return void copyAll(items, target);
      const all = going();
      let instant = true;
      for (const item of all) (instant = (await move(item.path, target(item))) && instant), moved(item.path, target(item));
      if (instant) showMoved(all, at);
      sayMoved(all.map((item) => [item.path, target(item)]), at);
      afterMove(all[0].path, target(all[0]));
    },
  });
}

/** Says what moved, as pairs of the old and the new path, and offers the way back. */
function sayMoved(pairs, at) {
  toast(`${pairs.length === 1 ? nameOf(pairs[0][0]) : `${pairs.length} items`} moved to ${titleOf(at)}.`, async () => {
    for (const [from, to] of pairs) await move(to, from), moved(to, from);
    afterMove(pairs[0][1], pairs[0][0]);
  });
}

/** Does long work item by item and says how it ended. The page stays usable meanwhile. */
async function runAll(items, doing, done, start) {
  let last;
  let worked = 0;
  for (const [i, item] of items.entries()) {
    try {
      last = await start(item, { at: i + 1, of: items.length });
      if (last !== undefined) worked++;
    } catch (problem) {
      problemCard(`Couldn't ${doing} ${nameOf(item.path)}`, problem.message);
    }
  }
  if (worked) toast(done(worked === 1 ? nameOf(last) : `${worked} items`));
  if (here.file || here.page) listings.clear();
  else refresh();
}

const copyAll = (items, target) =>
  runAll(items, "copy", (what) => `Copied. Look for ${what}.`, (item, batch) => run("/api/copy", { from: item.path, to: target(item) }, batch).then(({ to }) => to));

const extract = (item) =>
  runAll([item], "extract", (what) => `Extracted to ${what}.`, async ({ path }) => {
    try {
      return (await run("/api/extract", { path })).to;
    } catch (problem) {
      if (!/ password/.test(problem.message)) throw problem;
    }
    let result;
    await ask({
      title: `${nameOf(path)} has a password`,
      field: { label: "Password of the archive", type: "password" },
      action: "Extract",
      run: async (password) => (result = (await run("/api/extract", { path, password })).to),
    });
    return result;
  });

function compress(items) {
  const [{ path }] = items;
  const folder = parentOf(path);
  const name = items.length === 1 && items[0].dir ? nameOf(path) : items.length === 1 ? nameOf(path).replace(/(.)\.[^.]*$/, "$1") : titleOf(folder);
  const { chosen, content } = archiveChoice(items);
  return ask({
    title: items.length === 1 ? `Compress ${nameOf(path)}` : `Compress ${items.length} items`,
    field: { label: "Name", value: name },
    content,
    action: "Compress",
    async run(name) {
      const ending = endingOf(chosen.format);
      const to = join(folder, name.toLowerCase().endsWith(ending) ? name : name + ending);
      const pack = { paths: items.map((item) => item.path), to, ...chosen };
      runAll([{ path: to }], "compress to", (what) => `Compressed to ${what}.`, async () => (await run("/api/compress", pack)).to);
    },
  });
}

/** Asks whether to use the trash, unless the owner chose not to be asked. */
function remove(items) {
  // Other servers have no trash.
  if (inTrash(items[0].path) || onServer(items[0].path)) return deleteForGood(items);
  if (setting("remove") === "trash") return trash(items);
  return ask({
    title: items.length === 1 ? `Delete ${nameOf(items[0].path)}?` : `Delete ${items.length} items?`,
    text: "The trash keeps it until you empty the trash. Deleting for good can't be undone.",
    action: "Move to trash",
    run: () => void trash(items),
    other: ["Delete for good", () => eraseNow(items)],
  });
}

/** Leaves an open file that is gone; otherwise shows the folder again. */
function afterRemoval(items) {
  items.forEach((item) => moved(item.path));
  listings.clear();
  if (pc.isOpen()) return void (pc.forget(items.map((item) => item.path)) || uncover());
  const open = here.file && items.find((item) => item.path === here.path);
  if (open) go(parentOf(open.path));
  else refresh();
}

async function trash(items) {
  if (!(await mayLeave())) return;
  const gone = [];
  hideRows(items);
  try {
    for (const { path } of items) {
      const response = await call("POST", `/api/trash?path=${encodeURIComponent(path)}`);
      gone.push([(await response.json()).path, path]);
    }
    const what = items.length === 1 ? nameOf(items[0].path) : `${items.length} items`;
    toast(`${what} moved to trash.`, async () => {
      for (const [from, to] of gone) await move(from, to);
      refresh();
    }, "trash");
  } catch (problem) {
    toast(problem.message, undefined, "error");
  }
  afterRemoval(items);
}

/** Puts things from the trash back where they were. */
async function restore(items) {
  hideRows(items);
  const back = [];
  for (const { path } of items) {
    try {
      const answer = await call("POST", `/api/trash/restore?path=${encodeURIComponent(path)}`);
      const to = (await answer.json()).path;
      back.push([path, to]);
      moved(path, to);
    } catch (problem) {
      problemCard(`Couldn't restore ${nameOf(path)}`, problem.message);
    }
  }
  if (back.length) {
    const places = new Set(back.map(([, to]) => parentOf(to)));
    const where = places.size === 1 ? titleOf([...places][0]) : "their folders";
    toast(back.length === 1 ? `${nameOf(back[0][1])} is back in ${where}.` : `${back.length} items are back in ${where}.`);
  }
  listings.clear();
  if (here.file && back[0]?.[0] === here.path) return go(back[0][1]);
  refresh();
}

const deleteForGood = (items) =>
  ask({
    title: items.length === 1 ? `Delete ${nameOf(items[0].path)} for good?` : `Delete ${items.length} items for good?`,
    text: "This can't be undone.",
    action: "Delete for good",
    danger: true,
    run: () => eraseNow(items),
  });

async function eraseNow(items) {
  hideRows(items);
  let gone = 0;
  for (const { path } of items) {
    try {
      await call("DELETE", `/api/item?path=${encodeURIComponent(path)}`);
      gone++;
    } catch (problem) {
      problemCard(`Couldn't delete ${nameOf(path)}`, problem.message);
    }
  }
  if (gone) toast(gone === 1 ? "Deleted for good." : `${gone} items deleted for good.`, undefined, "trash");
  afterRemoval(items);
}

function hideRows(items) {
  const paths = new Set(items.map((item) => item.path));
  if (selecting) setSelecting(false); // What was selected goes, so there is nothing more to choose.
  for (const row of app.querySelectorAll("tbody tr[data-path]")) {
    if (!paths.has(row.dataset.path)) continue;
    row.inert = true; // Its file is about to be gone: no press and no look ahead any more.
    leave(row);
  }
}

function leave(row) {
  if (isCalm()) return row.remove();
  row.animate({ transform: ["none", "translateX(4rem)"], opacity: [1, 0] }, { duration: 140, easing: "ease-in", fill: "forwards" }).onfinish = () => row.remove();
}

// Uploads

async function bring(folder, items) {
  const seen = () => here.path === folder && !here.page;
  const { deck, paths = [] } = await upload(folder, items, (paths) => {
    if (seen() && !isCalm() && !document.hidden) for (const path of paths) arriving.add(path);
  });
  try {
    if (seen()) {
      try {
        await refresh();
      } catch (problem) {
        if (seen()) problemCard("Couldn't refresh the folder", problem.message);
        return;
      }
    }
    if (seen() && deck && arriving.has(paths[0])) await deck.handOver(paths, rowOf);
  } finally {
    letShow(paths, rowOf);
  }
}

const canDrop = () => app.querySelector(".search") && !inTrash(here.path) && here.path !== SERVERS;
// Files from the device go into the folder under the pointer, or into the one that is open

const landing = createLanding();
let ours = false; // A picture of the page itself also counts as a file for the browser.
addEventListener("dragstart", () => (ours = true), true);
addEventListener("dragend", () => (ours = false), true);
const hasFiles = (event) => event.dataTransfer.types.includes("Files");
const refusal = () => (inTrash(here.path) ? "The trash takes no new files" : here.path === SERVERS ? "Open a server first" : "Open a folder first");
let gone;
function dragEnds() {
  unmark();
  landing.hide();
}
addEventListener("dragover", (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault(); // Otherwise the browser would leave the page and open the file.
  clearTimeout(gone);
  gone = setTimeout(dragEnds, 3000); // Some browsers say nothing when a drag is called off. A resting hand is reported all the time.
  const target = ours ? undefined : folderUnder(event);
  event.dataTransfer.dropEffect = target ? "copy" : "none";
  if (!target?.node.hasAttribute("data-drop")) unmark(), target?.node.setAttribute("data-drop", "");
  const desk = app.querySelector(".desk");
  if (desk && !ours) landing.show(desk, { into: target && titleOf(target.path), refusal: target ? undefined : refusal(), count: [...event.dataTransfer.items].filter((item) => item.kind === "file").length });
});
// Out of the window, or called off, when nothing says any more what was dragged. Safari also says this on the way from one
// part of the page to the next; the next move follows at once.
addEventListener("dragleave", (event) => {
  if (event.relatedTarget) return;
  clearTimeout(gone);
  gone = setTimeout(dragEnds, 150);
});
addEventListener("drop", (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  clearTimeout(gone);
  const target = ours ? undefined : folderUnder(event);
  if (!target) return dragEnds();
  unmark();
  landing.take();
  fromDrop(event.dataTransfer.items).then((items) => bring(target.path, items), () => toast("The browser couldn't read what you dropped. Use Upload instead."));
});

// Rows can be dragged onto folders, also into another pane

const ROWS = "application/x-silentfiles";
addEventListener("dragstart", (event) => {
  const row = event.target.closest?.(".rows tr[data-path]");
  if (!row || inTrash(here.path)) return;
  const chosen = here.selection.items();
  const paths = chosen.some((item) => item.path === row.dataset.path) ? chosen.map((item) => item.path) : [row.dataset.path];
  event.dataTransfer.setData(ROWS, JSON.stringify(paths));
  event.dataTransfer.effectAllowed = "copyMove";
});
/** The folder under the pointer: a folder in the list, or the one that is open. */
function folderUnder(event) {
  if (!canDrop()) return;
  const row = event.target.closest?.(".rows tr[data-path]");
  const item = row && shelf.find((item) => item.path === row.dataset.path);
  return item?.dir ? { path: item.path, node: row } : { path: here.path, node: app.querySelector(".sheet") };
}
const unmark = () => app.querySelector("[data-drop]")?.removeAttribute("data-drop");
const copies = (event) => event.ctrlKey || event.altKey;
addEventListener("dragover", (event) => {
  if (!event.dataTransfer.types.includes(ROWS)) return;
  const target = folderUnder(event);
  unmark();
  if (!target) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = copies(event) ? "copy" : "move";
  target.node.setAttribute("data-drop", "");
});
addEventListener("drop", async (event) => {
  unmark();
  const paths = event.dataTransfer.types.includes(ROWS) && JSON.parse(event.dataTransfer.getData(ROWS));
  const target = paths && folderUnder(event);
  if (!target) return;
  event.preventDefault();
  const items = paths.filter((path) => path !== target.path && (copies(event) || parentOf(path) !== target.path)).map((path) => ({ path }));
  if (!items.length) return;
  const to = (item) => join(target.path, nameOf(item.path));
  if (copies(event)) return copyAll(items, to);
  const done = [];
  try {
    for (const item of items) await move(item.path, to(item)), done.push(item), moved(item.path, to(item));
  } catch (problem) {
    toast(problem.message, undefined, "error");
  }
  if (done.length) sayMoved(done.map((item) => [item.path, to(item)]), target.path);
  refresh();
});

// Signing in and out

/** The sign-in page is the logo at full size; its bars shrink into the first spines. */
function change(draw) {
  if (!canTransition()) return draw();
  transition(() => void draw());
}

/** The session is over. The page is ready to be shown in one piece before it takes the place of the old one. */
async function signedOut() {
  if (shell) return shell.signedOut();
  showSignIn(await signInWays());
}

function showSignIn(known, why) {
  // Unsaved text must survive an expired session, so the sign-in page does not replace it.
  if (app.querySelector(".door") || pc.isDirty() || panes.isDirty()) return;
  pc.reset();
  here = { path: here.path }; // Answers still on their way belong to the page that is gone.
  stopAudio();
  headline = undefined;
  const first = known.now.setup;
  document.title = `${first ? "Set up" : "Sign in"} · SilentFiles`;
  if (first || location.pathname === "/setup") history.replaceState(null, "", first ? "/setup" : "/");
  tuned = undefined;
  onScreen = {};
  glass.removeAttribute("href");
  glass.removeAttribute("aria-label");
  idle.stir();
  program = undefined;
  const again = (ways, text) => (door.node.remove(), showSignIn({ now: ways, later: Promise.resolve(ways) }, text));
  const door = (first ? createSetup : createDoor)({
    glass,
    cabinet,
    tube,
    known,
    signIn: (text) => signInWays().then(({ now }) => again({ ...now, setup: false }, text)),
    async enter(taped, protection) {
      if (first) history.replaceState(null, "", "/");
      listings.clear();
      const path = pathOfPage();
      const listing = pageOfAddress() ? undefined : await load(path).catch(() => {});
      const picture = listing && programs.draw({ dir: true, name: "", path, entries: listing.entries }, { fileUrl, load }).catch(() => {});
      await taped;
      const program = await picture;
      if (program) tube.show(program);
      if (!isCalm()) await new Promise((done) => setTimeout(done, 260)); // The set finds the channel first.
      await dive(glass, () => (app.replaceChildren(), furnished(false), open()));
      warmUp();
      if (protection) protect(protection);
    },
  });
  app.removeAttribute("data-split");
  app.replaceChildren(door.node);
  furnished(false);
  app.removeAttribute("data-file");
  door.focus();
  if (why) toast(why);
  if (first) call("GET", "/api/setup").then(async (response) => door.power(await response.json())).catch((problem) => toast(problem.message, undefined, "error"));
  // The answer may have come too late for the first picture.
  else if (!known.now.setup) known.later.then((late) => late.setup && door.node.isConnected && again(late));
}

async function signOut() {
  if (!(await mayLeave())) return;
  if (panes.isDirty() && !(await ask({ title: "Leave without saving?", text: "Another pane has changes that are not saved.", action: "Sign out" }))) return;
  const [known] = await Promise.all([signInWays(), call("POST", "/api/logout").catch(() => {})]);
  dropAllDrafts(); // The next one at this device must not find them.
  listings.clear();
  here = { path: "" };
  await switchOff(() => showSignIn(known));
}

/** Shows what others changed, unless that would disturb the owner. */
async function renew() {
  listings.clear();
  panes.refreshLive();
  if (!app.querySelector(".door")) await loadLabels().catch(() => {});
  const now = here;
  if (here.page || here.file || app.querySelector(".door")) return;
  const fresh = await load(here.path).catch(() => {});
  if (fresh?.dir && here === now && !app.querySelector("tr:has(input:checked), .search:is(:focus, :not(:placeholder-shown))")) setSheet(here.path, folderSheet(here.path, fresh.entries));
}

addEventListener("keydown", (event) => {
  if (event.code !== "KeyT" || !event.altKey || event.ctrlKey || app.querySelector(".door")) return;
  event.preventDefault();
  tabs.newTab();
});
addEventListener("keydown", (event) => {
  if (event.key !== "\\" || !(event.ctrlKey || event.metaKey) || app.querySelector(".door")) return;
  event.preventDefault();
  (shell || panes).split(here.page ? "/" : urlOf(here.path));
});

window.silentfiles = { ...panes.shell, place: markPlace, playAudio, pauseAudio, stir: idle.stir, display, step, mayLeave, signedOut, isDirty: pc.isDirty };
if (shell) for (const type of ["pointerdown", "focusin"]) addEventListener(type, () => shell.activate(window));
onChanges(renew);
onSignedOut(signedOut);
/** The editor is large, and its first use is its slowest. Both happen here, while nothing moves, before the first file is opened. */
let warm = false;
function warmUp() {
  if (warm) return;
  warm = true;
  if (!shell) call("GET", "/api/account").then(async (response) => ((instance = (await response.json()).instance), titled())).catch(() => {});
  (window.requestIdleCallback ?? setTimeout)(async () => {
    const editor = await import("./editor.js").catch(() => {}); // Leaving the page now stops it. Whoever needs it asks again.
    if (editor) (window.requestIdleCallback ?? setTimeout)(() => editor.openEditor({ parent: h("div"), text: "one\ntwo\n", name: "warm.txt", settings: editorSettings() }));
  });
}
addEventListener("named", (event) => ((instance = event.detail), titled()));
// The server knows whether somebody is signed in, so nothing is asked for in vain.
if (app.hasAttribute("data-signed-out")) signedOut();
else {
  if (location.pathname === "/setup") history.replaceState(null, "", "/"); // The setup is over.
  open(), warmUp();
}
