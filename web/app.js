// The interface: moving around, folders, files and everything that changes them.

import { h, icon, iconButton, iconKey, face, isCalm, key, plain } from "./dom.js";
import { GROUPS, fileIcon, kindOf, typeOf } from "./files.js";
import { accessSheet, signInForm } from "./account.js";
import { activitySheet, problemCard, run } from "./activity.js";
import { cloneInto, create as createRepository, gitKey, gitSheet, gitUrl } from "./git.js";
import * as programs from "./programs.js";
import { choose, dressEditor, editorSettings, onSettings, picker, setting, settingsSheet, viewControls } from "./settings.js";
import {
  Problem, TRASH, call, fileUrl, inTrash, join, listings, load, move, nameOf, numbered, onSignedOut, parentOf, pathOfPage, postJson, titleOf, urlOf,
} from "./server.js";
import { createTube } from "./tube.js";
import { ask, openMenu, popUp, toast } from "./ui.js";
import { openViewer } from "./viewer.js";

const EDITABLE = 2_000_000; // bytes
const app = document.getElementById("app");
const uploadArea = document.getElementById("uploads");
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** What is on screen. A new object for every sheet, so late answers can tell that they are late. */
let here = { path: "", dirty: false };
let uploading = 0;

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
  if (!on) here.selection?.pick([]);
}

async function go(path) {
  if (!(await mayLeave())) return;
  history.pushState(null, "", urlOf(path));
  const depth = (path) => (path ? path.split("/").length : 0);
  show(path, depth(path) < depth(here.path) ? "out" : "in");
}

async function show(path, direction) {
  const came = here.path;
  const now = (here = { path, dirty: false });
  if (came !== path) setSelecting(false);
  document.title = `${titleOf(path)} · SilentFiles`;
  const seen = listings.has(path);
  if (!app.querySelector(".sheet")) app.replaceChildren(station(), h("div", { class: "desk" }, h("nav"), h("main", { class: "sheet" })));
  const slow = setTimeout(() => here === now && setSheet(path, waiting(path)), 100);
  try {
    const listing = await load(path);
    clearTimeout(slow);
    if (here !== now) return;
    const back = listing.dir && came.startsWith(path ? `${path}/` : "") && came !== path ? came : undefined;
    await setSheet(path, listing.dir ? folderSheet(path, listing.entries, back) : fileSheet(path, listing), direction, back);
    if (here !== now) return;
    const row = back && rowOf(back);
    if (row) row.querySelector("a").focus({ focusVisible: false });
    else app.querySelector("h1").focus({ preventScroll: true });
    if (seen && listing.dir) {
      const fresh = await load(path, { again: true });
      const changed = JSON.stringify(fresh) !== JSON.stringify(listing);
      if (here === now && changed && !app.querySelector("tr:has(input:checked), .search:focus")) {
        setSheet(path, folderSheet(path, fresh.entries));
      }
    }
  } catch (problem) {
    if (!(problem instanceof Problem)) throw problem;
    if (here === now && problem.status !== 401) setSheet(path, problemSheet(path, problem));
  } finally {
    clearTimeout(slow);
  }
}

function refresh() {
  listings.clear();
  return here.page ? showPage(here.page) : show(here.path);
}

/** Puts a new sheet on the desk. The name that was pressed travels to where it is needed next. */
async function setSheet(path, children, direction, back) {
  const draw = () => {
    app.querySelector(".desk").replaceChildren(crumbs(path), h("main", { class: "sheet" }, children));
    app.toggleAttribute("data-file", !app.querySelector(".search, .settings, .git, .log, .shortcuts, .note, .waiting"));
  };
  if (!direction || isCalm() || !document.startViewTransition) return draw();
  const from = direction === "in" ? rowOf(path)?.querySelector("a span") : app.querySelector("h1");
  from?.style.setProperty("view-transition-name", "opened");
  document.documentElement.dataset.going = direction;
  const change = document.startViewTransition(() => {
    draw();
    const to = back ? rowOf(back)?.querySelector("a span") : app.querySelector("h1");
    to?.style.setProperty("view-transition-name", "opened");
    change.finished.finally(() => to?.style.removeProperty("view-transition-name"));
  });
  change.ready.catch(() => {}); // A newer change took over.
  await change.updateCallbackDone;
}

const rowOf = (path) => app.querySelector(`tr[data-path="${CSS.escape(path)}"]`);

async function mayLeave() {
  if (!here.dirty) return true;
  const leave = await ask({ title: "Leave without saving?", text: "Your changes to this file will be lost.", action: "Leave" });
  if (leave) here.dirty = false;
  return leave;
}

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
  if (link.dataset.page) goPage(link.dataset.page, link.getAttribute("href"));
  else if (isPicture(shelf.find((item) => item.path === link.dataset.path))) look(link.dataset.path);
  else go(link.dataset.path);
});
for (const type of ["pointerover", "pointerdown", "focusin"]) {
  document.addEventListener(type, (event) => {
    const link = event.target.closest?.("a[data-path]");
    if (link) load(link.dataset.path).catch(() => {});
  });
}
const PAGES = {
  settings: {
    title: "Settings",
    draw: () => [h("header", {}, h("h1", { tabindex: "-1" }, "Settings")), settingsSheet({ version: app.dataset.version, signOut })],
  },
  git: { title: "Git", draw: gitSheet },
  access: { title: "Access log", draw: accessSheet },
  shortcuts: { title: "Shortcuts", draw: shortcutsSheet },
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

function open(direction) {
  const page = pageOfAddress();
  return page ? showPage(page.name, direction) : show(pathOfPage(), direction);
}

/** What the keyboard can do. */
function shortcutsSheet() {
  const main = isMac ? "⌘" : "Ctrl";
  const groups = [
    ["Moving around", [["Open the item", ["Enter"]], ["Go through the items", ["↑", "↓", "←", "→"]], ["Search this folder", ["/"]], ["Show this page", ["?"]]]],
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
    ["Open file", [["Previous or next file", ["←", "→"]], ["Save", [main, "S"]], ["Find in the file", [main, "F"]], ["Undo", [main, "Z"]], ["Turn lines into a comment", [main, "/"]]]],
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
  const now = (here = { path: here.path, dirty: false, page: name });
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
  document.title = `${title} · SilentFiles`;
  if (!app.querySelector(".sheet")) app.replaceChildren(station(), h("div", { class: "desk" }));
  await setSheet(name === "git" ? join(path, ".git") : "", sheet, direction);
  app.querySelector("h1").focus({ preventScroll: true });
  tuned = undefined;
  tube.show(await programs.testCard());
  readout("Test card", `SilentFiles ${app.dataset.version}`, "");
}

addEventListener("popstate", async () => {
  const wanted = location.pathname;
  if (here.dirty) {
    history.pushState(null, "", urlOf(here.path));
    if (!(await mayLeave())) return;
    history.pushState(null, "", wanted);
  }
  open("out");
});
addEventListener("beforeunload", (event) => (here.dirty || uploading) && event.preventDefault());
addEventListener("keydown", (event) => {
  if (event.key !== "/" || event.target.closest("input, dialog, [contenteditable]")) return;
  const search = app.querySelector(".search");
  if (search) event.preventDefault(), search.focus();
});

const placeLink = (path, props, ...children) => h("a", { href: urlOf(path), "data-path": path, ...props }, children);

/** The way back: one tab for every folder that the open sheet lies in. */
function crumbs(path) {
  const parts = path ? path.split("/") : [];
  const above = parts.map((_, i) => parts.slice(0, i).join("/"));
  const nav = h(
    "nav",
    { class: "above", "aria-label": "Folders", hidden: !above.length },
    above.map((folder) => placeLink(folder, {}, h("span", {}, titleOf(folder)))),
  );
  queueMicrotask(() => nav.scrollTo(nav.scrollWidth, 0));
  return nav;
}

// The television. It stays where it is and shows whatever is pointed at.

const screen = h("canvas", { "aria-hidden": "true" });
const tube = createTube(screen);
const label = h("strong");
const facts = h("span");
const counter = h("span", { class: "counter" });
const glass = placeLink("", { class: "glass" }, screen);
/** The item on the screen, and the items around it that the two arrow keys step through. */
let tuned;
let shelf = [];
onSettings(() => {
  tube.setSignal(setting("signal"));
  here.redraw?.();
});

const cabinet = h("section", { class: "station", "aria-label": "Preview" });

function station() {
  const keys = h(
    "div",
    { class: "deck" },
    iconKey("prev", "Previous item", () => step(-1)),
    iconKey("next", "Next item", () => step(1)),
    h("i", { class: "vent" }),
    linkKey("trash", "Trash", { "data-path": TRASH, href: urlOf(TRASH) }),
    linkKey("clock", "Activity", { href: "/activity", "data-page": "activity" }),
    linkKey("gear", "Settings", { href: "/settings", "data-page": "settings" }),
    iconKey("leave", "Sign out", signOut),
  );
  const brand = placeLink("", { class: "brand" }, icon("mark"), h("span", {}, "SilentFiles"));
  cabinet.replaceChildren(h("div", { class: "case" }, glass, h("div", { class: "front" }, h("p", { class: "readout" }, label, facts, counter), keys, brand)));
  return cabinet;
}

const linkKey = (name, title, props) => h("a", { class: "key square", "aria-label": title, title, ...props }, face(icon(name)));

function readout(name, about, position) {
  label.textContent = name;
  facts.textContent = about;
  counter.textContent = position;
}

/** Shows an item on the television. The words change at once; the picture follows when it is ready. */
async function tune(item) {
  if (tuned && tuned.path === item.path && tuned.modified === item.modified && tuned.entries === item.entries) return;
  tuned = item;
  const index = shelf.findIndex((other) => other.path === item.path);
  const position = index < 0 ? "" : `${String(index + 1).padStart(2, "0")}/${String(shelf.length).padStart(2, "0")}`;
  readout(titleOf(item.path), item.dir ? (item.entries ? count(item.entries.length) : "Folder") : size(item.size), position);
  glass.href = urlOf(item.path);
  glass.dataset.path = item.path;
  glass.setAttribute("aria-label", `Open ${titleOf(item.path)} from the preview`);
  app.querySelector("tr[data-tuned]")?.removeAttribute("data-tuned");
  rowOf(item.path)?.setAttribute("data-tuned", "");
  try {
    const picture = await programs.draw(item, { fileUrl, load });
    if (tuned === item) tube.show(picture);
  } catch (problem) {
    if (!(problem instanceof Problem)) throw problem;
  }
}

const count = (items) => (items === 1 ? "1 item" : `${items.toLocaleString()} items`);

/** In a folder the arrow keys change the preview; in an open file they turn to the next file. */
function step(by) {
  const items = here.file ? shelf.filter((item) => !item.dir) : shelf;
  if (!items.length || here.page) return;
  const at = items.findIndex((item) => item.path === tuned?.path);
  const next = items[at < 0 ? (by > 0 ? 0 : items.length - 1) : (at + by + items.length) % items.length];
  if (here.file) return turnTo(next.path);
  tune(next);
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
  if (!(await mayLeave())) return;
  history.replaceState(null, "", urlOf(path));
  show(path);
}

// Crossing rows on the way to somewhere else should not change the picture.
let dwell;
const tuneRow = (row, wait) => {
  clearTimeout(dwell);
  const item = row && shelf.find((item) => item.path === row.dataset.path);
  if (item) dwell = setTimeout(() => row.isConnected && tune(item), wait);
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
  h("div", { class: "note" }, h("p", {}, problem.message), key("Try again", refresh), placeLink("", {}, "Go to Files")),
];

// A folder

// A folder

const DAY = 86_400_000;
const MB = 1_000_000;
const midnight = () => new Date().setHours(0, 0, 0, 0);
/** What the filters offer. Every choice but the first has a test. */
const FILTERS = {
  type: ["Type", [["", "Every type"], ...GROUPS.map((group) => [group, group])], (item, group) => typeOf(item.label, item.dir).group === group],
  age: [
    "Changed",
    [["", "Any time"], ["0", "Today"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["365", "Last 12 months"]],
    (item, days) => item.modified >= midnight() - days * DAY,
  ],
  size: [
    "Size",
    [["", "Any size"], ["0", "Under 1 MB"], ["1", "1 to 100 MB"], ["2", "Over 100 MB"]],
    (item, step) => !item.dir && sizeStep(item) === Number(step),
  ],
};
const sizeStep = (item) => (item.size < MB ? 0 : item.size <= 100 * MB ? 1 : 2);

/** Filters belong to one folder, so nothing seems to be missing in the next one. */
let filters = { path: "" };

const ORDER = {
  name: (a, b) => collator.compare(a.label, b.label),
  modified: (a, b) => a.modified - b.modified,
  type: (a, b) => collator.compare(extension(a), extension(b)) || ORDER.name(a, b),
  size: (a, b) => a.size - b.size,
};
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

function folderSheet(path, entries, back) {
  const trashed = inTrash(path);
  const items = entries
    .filter(({ name }) => path || name !== TRASH)
    .map((entry) => ({ ...entry, label: entry.name, path: join(path, entry.name) }));
  const body = h("div", { class: "rows" });
  const folder = { path, dir: true, name: nameOf(path), entries };
  if (filters.path !== path) filters = { path };
  tuned = undefined;
  /** What a search found, while there is one. */
  let found;

  const list = () => {
    const all = found ?? items;
    const visible = all.filter((item) => setting("hidden") || !/(^|\/)\./.test(item.label));
    const active = Object.keys(FILTERS).filter((name) => filters[name]);
    const shown = visible.filter((item) => active.every((name) => FILTERS[name][2](item, filters[name])));
    const sorted = (shelf = arrange(shown));
    const empty = () => {
      if (visible.length) return "Nothing here matches these filters.";
      if (all.length) return ["Everything here is hidden.", key("Show hidden files", () => choose({ hidden: true }))];
      if (found) return `Nothing here is called “${search.value.trim()}”.`;
      return trashed ? "The trash is empty." : "Nothing here yet. Drop files on this page, or press Upload.";
    };
    body.replaceChildren(
      ...(active.length ? [activeFilters(active, shown.length, visible.length)] : []),
      sorted.length ? table(sorted) : h("div", { class: "note" }, [empty()].flat()),
    );
  };
  const filter = (name, value) => {
    filters[name] = value;
    list();
  };
  const activeFilters = (active, shown, total) =>
    h(
      "div",
      { class: "filters", role: "status" },
      h("span", {}, `Showing ${shown.toLocaleString()} of ${count(total)}`),
      active.map((name) => {
        const [title, options] = FILTERS[name];
        const label = options.find(([value]) => value === filters[name])[1];
        return plain([label, icon("close")], () => filter(name, ""), { "aria-label": `Remove filter: ${title}, ${label}` });
      }),
    );
  here.redraw = list;

  let turn = 0;
  const search = h("input", {
    type: "search",
    class: "search",
    placeholder: "Search this folder",
    "aria-label": "Search this folder and the folders in it",
    async oninput() {
      const mine = ++turn;
      const query = search.value.trim();
      if (!query) {
        found = undefined;
        return list();
      }
      await new Promise((done) => setTimeout(done, 120));
      if (mine !== turn) return;
      try {
        const response = await call("GET", `/api/search?path=${encodeURIComponent(path)}&q=${encodeURIComponent(query)}`);
        const entries = await response.json();
        if (mine !== turn) return;
        found = entries.map((entry) => ({ ...entry, label: path ? entry.name.slice(path.length + 1) : entry.name, path: entry.name }));
        list();
      } catch (problem) {
        toast(problem.message);
      }
    },
  });
  list();
  // Coming back, the item that was open is still selected.
  queueMicrotask(() => tune(items.find((item) => back && (back === item.path || back.startsWith(`${item.path}/`))) ?? folder));

  const view = key([icon("sliders"), "View"], () =>
    popUp(
      view,
      "panel",
      viewControls(),
      h("h3", {}, "Filter this folder"),
      h("div", { class: "pickers" }, Object.entries(FILTERS).map(([name, [title, options]]) => picker(title, filters[name] ?? "", options, (value) => filter(name, value)))),
    ),
  );
  const chooser = h("input", { type: "file", multiple: true, hidden: true, onchange: () => upload(path, [...chooser.files]) });
  const select = key([icon("check"), "Select"], () => setSelecting(!selecting), { class: "select", "aria-pressed": selecting });
  body.addEventListener("contextmenu", (event) => {
    if (event.target.closest(".rows tr[data-path]") || trashed) return;
    event.preventDefault();
    openMenu({ x: event.clientX, y: event.clientY }, [...making, ["Upload files", () => chooser.click()], ["Download this folder", () => download([folder])], ["Select everything", selectAll, isMac ? "⌘A" : "Ctrl A"]]);
  });
  const clone = async () => {
    const made = await cloneInto(path);
    if (made) listings.clear(), go(made);
  };
  const making = [
    ["New folder", () => create(path, "folder")],
    ["New text file", () => create(path, "file")],
    ["Clone Git repository…", clone],
  ];
  const actions = trashed
    ? [select, view, path === TRASH && items.length > 0 && key("Empty trash", () => deleteForGood(items), { class: "danger" })]
    : [
        chooser,
        gitKey(path),
        select,
        view,
        iconKey("download", "Download this folder", () => download([folder])),
        key([icon("plus"), "New"], (event) =>
          openMenu(event.currentTarget, [
            ["Folder", () => create(path, "folder")],
            ["Text file", () => create(path, "file")],
            ["Git repository", async () => (await createRepository(path)) && goPage("git", gitUrl(path))],
            ["Clone Git repository…", clone],
          ]),
        ),
        key([icon("upload"), "Upload"], () => chooser.click(), { class: "primary" }),
      ];
  return [h("header", {}, heading(path), h("div", { class: "actions" }, search, actions)), body];
}

function table(sorted) {
  const box = (row) => row.querySelector("input");
  const chosen = () => sorted.filter((_, i) => rows[i] && box(rows[i]).checked);
  let last = 0;
  here.selection = {
    items: chosen,
    pick(paths) {
      if (paths.length) drawMore(sorted.length);
      rows.forEach((row) => (box(row).checked = paths.includes(row.dataset.path)));
      update();
    },
    /** Turns one row over, or takes everything between it and the row before. */
    press(row, range) {
      const at = rows.indexOf(row);
      if (range) rows.slice(Math.min(at, last), Math.max(at, last) + 1).forEach((row) => (box(row).checked = true));
      else box(row).checked = !box(row).checked;
      last = at;
      update();
    },
  };
  const bar = h("div", { class: "chosen", hidden: true });
  const all = h("input", {
    type: "checkbox",
    "aria-label": "Select everything",
    onchange() {
      here.selection.pick(all.checked ? sorted.map((item) => item.path) : []);
    },
  });
  function update() {
    const items = chosen();
    all.checked = items.length === sorted.length;
    all.indeterminate = items.length > 0 && !all.checked;
    bar.hidden = !items.length;
    rows.forEach((row) => row.toggleAttribute("data-chosen", box(row).checked));
    bar.replaceChildren(
      h("strong", {}, `${items.length} selected`),
      ...(items.length ? actionKeys(items).filter(Boolean) : []),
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
  const more = new IntersectionObserver(([edge]) => edge.isIntersecting && drawMore(rows.length + 200), { rootMargin: "800px" });
  function drawMore(until) {
    for (const item of sorted.slice(rows.length, until)) {
      const name = item.group[1];
      if (name && name !== sorted[rows.length - 1]?.group[1]) {
        tbody.append(h("tr", { class: "group", role: "row" }, h("th", { colspan: 5, scope: "rowgroup", role: "rowheader" }, name)));
      }
      rows.push(row(item, update));
      tbody.append(rows.at(-1));
    }
    more.disconnect();
    if (rows.length < sorted.length) more.observe(rows.at(-1));
  }
  drawMore(200);
  const head = h("tr", { role: "row" }, h("th", { class: "pick" }, all), column("name", "Name"), column("modified", "Changed"));
  head.append(column("size", "Size"), h("th", { class: "more" }, h("span", { class: "hidden" }, "Actions")));
  const view = setting("view");
  const kind = view === "list" || view === "compact" ? view : `tiles ${view}`;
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
    const [left, top] = places.get(row.dataset.path) ?? [row.offsetLeft, row.offsetTop];
    return [row, left - row.offsetLeft, top - row.offsetTop];
  });
  for (const [row, x, y] of moves) {
    if (x || y) row.animate({ transform: [`translate(${x}px, ${y}px)`, "none"] }, { duration: 280, easing: "cubic-bezier(.2,.9,.25,1)" });
  }
}

const picture = (item) => {
  const icon = fileIcon(item.label, item.dir);
  const tiles = setting("view") === "icons" || setting("view") === "gallery";
  if (!tiles || kindOf(item.label) !== "image" || item.dir || item.size > 8 * MB) return icon;
  const photo = h("img", { class: "type", src: fileUrl(item.path), alt: "", loading: "lazy", decoding: "async" });
  photo.addEventListener("error", () => photo.replaceWith(icon));
  return photo;
};

function row(item, onpick) {
  return h(
    "tr",
    { role: "row", "data-path": item.path, "data-tuned": item.path === tuned?.path },
    h("td", { role: "cell", class: "pick" }, h("input", { type: "checkbox", "aria-label": `Select ${item.label}`, onchange: onpick })),
    h("td", { role: "cell", class: "name" }, placeLink(item.path, {}, picture(item), h("span", { title: item.label }, item.label))),
    h("td", { role: "cell", class: "modified" }, dates.format(item.modified)),
    h("td", { role: "cell", class: "size" }, item.dir ? "" : size(item.size)),
    h("td", { role: "cell", class: "more" }, iconButton("more", `Actions for ${item.label}`, (event) => itemMenu(event.currentTarget, [item]))),
  );
}

/** The most used actions as large keys, for an open file or a selection. */
const actionKeys = (items) => [
  iconKey("download", "Download", () => download(items)),
  !inTrash(items[0].path) && iconKey("copy", "Copy", () => place(items, "copy")),
  iconKey("move", "Move", () => place(items, "move")),
  items.length === 1 && !inTrash(items[0].path) && iconKey("rename", "Rename", () => rename(items[0])),
  iconKey("trash", "Delete", () => remove(items), { class: "danger" }),
  iconKey("more", "More actions", (event) => itemMenu(event.currentTarget, items)),
];

/** Everything that can be done with one item or several. */
function itemMenu(anchor, items) {
  const [item] = items;
  const one = items.length === 1;
  const trashed = inTrash(item.path);
  openMenu(anchor, [
    one && here.path !== item.path && ["Open", () => go(item.path), "Enter"],
    ["Download", () => download(items), isMac ? "⌘⇧D" : "Ctrl Shift D"],
    one && !item.dir && kindOf(item.path) === "archive" && ["Extract here", () => extract(item)],
    one && !trashed && ["Rename", () => rename(item), "F2"],
    ["Move to…", () => place(items, "move")],
    !trashed && ["Copy to…", () => place(items, "copy")],
    !trashed && ["Duplicate", () => copyAll(items, (item) => item.path)],
    !trashed && ["Compress…", () => compress(items)],
    !trashed && ["Delete", () => remove(items), "Del"],
    [trashed ? "Delete for good" : "Delete without trash", () => deleteForGood(items), isMac ? "⌘⇧⌫" : "Ctrl Shift Del"],
  ]);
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
  if (!row) return;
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

const isPicture = (item) => item && !item.dir && kindOf(item.path) === "image";

/** Opens a picture above the folder, together with the ones around it. */
async function look(path) {
  const last = await openViewer(shelf.filter(isPicture), shelf.filter(isPicture).findIndex((item) => item.path === path), {
    download: (item) => download([item]),
  });
  if (here.file) return last.path === path || turnTo(last.path);
  tune(last);
  rowOf(last.path)?.querySelector("a")?.focus();
}

function fileSheet(path, entry) {
  const kind = kindOf(path);
  const item = { ...entry, label: entry.name, path };
  const body = h("div", { class: "file" });
  here.file = true;
  tuneFile(item);
  const about = h("p", { class: "facts" });
  const describe = (bytes, modified) => (about.textContent = `${size(bytes)}, changed ${dates.format(modified)}`);
  describe(entry.size, entry.modified);
  const save = key("Save", () => {}, { class: "primary", hidden: true, disabled: true });
  const note = (text, ...more) => body.replaceChildren(h("div", { class: "note" }, h("p", {}, text), more));
  if (kind === "image") body.append(h("button", { type: "button", class: "picture", "aria-label": `Zoom ${entry.name}`, onclick: () => look(path) }, h("img", { src: fileUrl(path), alt: "" })));
  else if (kind === "video") body.append(h("video", { src: fileUrl(path), controls: true, playsinline: true }));
  else if (kind === "audio") body.append(h("audio", { src: fileUrl(path), controls: true }));
  else if (kind === "pdf")
    note("PDF files open in their own tab.", h("a", { class: "key primary", href: fileUrl(path), target: "_blank", rel: "noopener" }, face("Open PDF")));
  else if (kind === "archive") note("This is an archive.", key("Extract here", () => extract(item), { class: "primary" }));
  else if (entry.size > EDITABLE) note("This file can't be shown here. Download it to open it.");
  else {
    body.append(h("div", { class: "waiting", role: "status" }, h("span", {}, "Opening"), h("i"), h("i"), h("i")));
    edit(path, body, save, describe).then(
      (shown) => shown || note("This file can't be shown here. Download it to open it."),
      (problem) => note(problem.message),
    );
  }
  return [
    h(
      "header",
      {},
      h("div", {}, heading(path), about),
      h(
        "div",
        { class: "actions" },
        save,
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

/** Opens the editor in `body`. Returns false when the file is not text. */
async function edit(path, body, saveButton, onsaved) {
  const now = here;
  const [response, { openEditor }] = await Promise.all([call("GET", fileUrl(path)), import("./editor.js")]);
  let opened = response.headers.get("ETag");
  let saved;
  try {
    saved = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await response.arrayBuffer());
  } catch {
    return false;
  }
  if (saved.includes("\0")) return false;

  let saving = false;
  const changed = () => {
    now.dirty = text() !== saved;
    saveButton.disabled = saving || !now.dirty;
    saveButton.firstChild.textContent = saving ? "Saving" : now.dirty ? "Save" : "Saved";
  };
  async function save() {
    if (saving || !now.dirty) return;
    const body = text();
    saving = true;
    changed();
    try {
      const response = await call("PUT", fileUrl(path), { body, headers: { "If-Match": opened } });
      opened = response.headers.get("ETag");
      saved = body;
      onsaved(new Blob([body]).size, Date.now());
      listings.clear();
    } catch (problem) {
      if (problem.status === 409 || problem.status === 404) await saveCopy(body);
      else toast(problem.message);
    } finally {
      saving = false;
      changed();
    }
  }
  async function saveCopy(body) {
    await ask({
      title: "This file changed on the server",
      text: "Someone or something changed it after you opened it. Save your version next to it?",
      action: "Save a copy",
      async run() {
        const copy = await putNew(path, body);
        now.dirty = false;
        listings.clear();
        go(copy);
      },
    });
  }
  body.replaceChildren();
  dressEditor(body);
  const text = await openEditor({ parent: body, text: saved, name: nameOf(path), settings: editorSettings(), onChange: changed, onSave: save });
  // A file with mixed line endings is only "changed" once someone edits it.
  saved = text();
  saveButton.addEventListener("click", save);
  saveButton.hidden = false;
  saveButton.firstChild.textContent = "Saved";
  return true;
}

/** Creates a file and returns its path. When the name is taken, adds a number to it. */
async function putNew(path, body, send = (url) => call("PUT", url, { body })) {
  for (let number = 1; ; number++) {
    const target = number === 1 ? path : numbered(path, number);
    try {
      await send(fileUrl(target));
      return target;
    } catch (problem) {
      if (problem.status !== 409 || number === 99) throw problem;
    }
  }
}

// Changing things

const fetchFile = (url, name) => h("a", { href: url, download: name }).click();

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
  listings.clear();
  if (here.path !== from) return refresh();
  history.replaceState(null, "", urlOf(to));
  show(to);
}

/** Asks for a folder, then moves or copies the items there. */
function place(items, how) {
  let at = parentOf(items[0].path);
  const moving = new Set(items.map((item) => item.path));
  if (inTrash(at)) at = "";
  const places = h("div", { class: "places" });
  async function draw() {
    const name = h("strong", {}, titleOf(at));
    try {
      const { entries } = await load(at);
      const folders = entries.filter((entry) => entry.dir && entry.name !== TRASH && !moving.has(join(at, entry.name)));
      folders.sort((a, b) => collator.compare(a.name, b.name));
      const enter = (path) => () => ((at = path), draw());
      places.replaceChildren(
        h("p", {}, "Into ", name),
        at && plain([icon("up"), titleOf(parentOf(at))], enter(parentOf(at))),
        ...folders.map((entry) => plain([icon("folder"), entry.name], enter(join(at, entry.name)))),
      );
    } catch (problem) {
      places.replaceChildren(h("p", {}, problem.message));
    }
  }
  draw();
  const copy = how === "copy";
  const what = items.length === 1 ? nameOf(items[0].path) : `${items.length} items`;
  return ask({
    title: `${copy ? "Copy" : "Move"} ${what}`,
    content: places,
    action: copy ? "Copy here" : "Move here",
    async run() {
      const target = (item) => join(at, nameOf(item.path));
      if (copy) return void copyAll(items, target);
      for (const item of items) if (target(item) !== item.path) await move(item.path, target(item));
      toast(`Moved to ${titleOf(at)}.`);
      afterMove(items[0].path, target(items[0]));
    },
  });
}

/** Does long work item by item and says how it ended. The page stays usable meanwhile. */
async function runAll(items, doing, done, start) {
  let last;
  let worked = 0;
  for (const item of items) {
    try {
      last = await start(item);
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
  runAll(items, "copy", (what) => `Copied. Look for ${what}.`, (item) => run("/api/copy", { from: item.path, to: target(item) }).then(({ to }) => to));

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
  if (inTrash(items[0].path)) return deleteForGood(items);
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
  listings.clear();
  here.dirty = false;
  const open = here.file && items.find((item) => item.path === here.path);
  if (open) go(parentOf(open.path));
  else refresh();
}

async function trash(items) {
  if (!(await mayLeave())) return;
  const moved = [];
  hideRows(items);
  try {
    for (const { path } of items) {
      const response = await call("POST", `/api/trash?path=${encodeURIComponent(path)}`);
      moved.push([(await response.json()).path, path]);
    }
    const what = items.length === 1 ? nameOf(items[0].path) : `${items.length} items`;
    toast(`${what} moved to trash.`, async () => {
      for (const [from, to] of moved) await move(from, to);
      refresh();
    });
  } catch (problem) {
    toast(problem.message);
  }
  afterRemoval(items);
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
  if (gone) toast(gone === 1 ? "Deleted for good." : `${gone} items deleted for good.`);
  afterRemoval(items);
}

function hideRows(items) {
  const paths = new Set(items.map((item) => item.path));
  for (const link of app.querySelectorAll("tbody a[data-path]")) if (paths.has(link.dataset.path)) leave(link.closest("tr"));
}

function leave(row) {
  if (isCalm()) return row.remove();
  row.animate({ transform: ["none", "translateX(4rem)"], opacity: [1, 0] }, { duration: 140, easing: "ease-in", fill: "forwards" }).onfinish = () => row.remove();
}

// Uploads

async function upload(folder, files) {
  if (!files.length) return;
  for (const file of files) {
    const bar = h("progress", { max: "1", value: "0", "aria-label": `Uploading ${file.name}` });
    const line = h("div", {}, h("span", {}, file.name), bar);
    uploadArea.append(line);
    uploading++;
    try {
      await putNew(join(folder, file.name), file, (url) => send(url, file, (done) => (bar.value = done)));
      line.remove();
    } catch (problem) {
      bar.replaceWith(h("em", {}, problem.message), iconButton("close", "Dismiss", () => line.remove()));
    } finally {
      uploading--;
    }
  }
  if (here.path === folder) refresh();
  else listings.clear();
}

/** `fetch` cannot report upload progress. */
function send(url, file, onprogress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    request.setRequestHeader("X-SilentFiles", "1");
    request.upload.onprogress = (event) => onprogress(event.loaded / (event.total || 1));
    request.onload = () => (request.status < 300 ? resolve() : reject(new Problem(request.status, request.responseText)));
    request.onerror = () => reject(new Problem(0));
    request.send(file);
  });
}

const canDrop = () => app.querySelector(".search") && !inTrash(here.path);
addEventListener("dragover", (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  document.body.classList.toggle("dropping", Boolean(canDrop()));
});
addEventListener("dragleave", (event) => event.relatedTarget ?? document.body.classList.remove("dropping"));
addEventListener("drop", (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  document.body.classList.remove("dropping");
  if (!canDrop()) return;
  const items = [...event.dataTransfer.items].filter((item) => item.kind === "file");
  const files = items.filter((item) => !item.webkitGetAsEntry()?.isDirectory).map((item) => item.getAsFile());
  if (files.length < items.length) toast("Folders can't be uploaded. Open the folder and drop its files.");
  upload(here.path, files);
});

// Signing in and out

/** The sign-in page is the logo at full size; its bars shrink into the first spines. */
function change(draw) {
  if (isCalm() || !document.startViewTransition) return draw();
  document.startViewTransition(() => void draw());
}

function showSignIn() {
  // Unsaved text must survive an expired session, so the sign-in page does not replace it.
  if (app.querySelector(".door") || here.dirty) return;
  const form = signInForm({
    async done() {
      listings.clear();
      if (!pageOfAddress()) await load(pathOfPage()).catch(() => {});
      change(() => (app.replaceChildren(), open()));
    },
    wrong: async () => tube.show(await programs.testCard(true)),
  });
  here = { path: here.path, dirty: false }; // Answers still on their way belong to the page that is gone.
  document.title = "Sign in · SilentFiles";
  tuned = undefined;
  glass.removeAttribute("href");
  glass.removeAttribute("aria-label");
  cabinet.replaceChildren(h("div", { class: "case" }, glass, h("div", { class: "front" }, form)));
  const logo = h("h1", { "aria-label": "SilentFiles" }, h("span", {}, "Silent"), h("span", {}, "Files"));
  app.replaceChildren(h("main", { class: "door" }, logo, cabinet));
  app.removeAttribute("data-file");
  form.querySelector("input:not([hidden])").focus();
  programs.testCard().then((card) => app.querySelector(".door") && tube.show(card));
}

async function signOut() {
  if (!(await mayLeave())) return;
  await call("POST", "/api/logout").catch(() => {});
  listings.clear();
  here = { path: "", dirty: false };
  change(showSignIn);
}

onSignedOut(showSignIn);
open();
// Ready before the first file is opened.
(window.requestIdleCallback ?? setTimeout)(() => import("./editor.js"));
