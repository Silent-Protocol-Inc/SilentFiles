// The split screen: up to four panes, side by side.
//
// The first pane is this page. Every other pane is the same interface in a frame of its own, so each keeps its place,
// its unsaved text and its keyboard focus. Frames talk to this page through `window.silentfiles`.
import { h, icon, iconButton, isCalm, key } from "./dom.js";
import { call, nameOf, postJson } from "./server.js";
import { openMenu, toast } from "./ui.js";

const KEY = "silentfiles-panes";
const MOST = 4;
const room = h("div", { class: "panes" });
/** The main pane and the others, in the order of their places on screen. */
let panes = [];
let turned = false;
const share = { x: 50, y: 50 };
let live;

const main = () => panes.find((pane) => pane.main);
const inside = (pane) => (pane.main ? window : pane.frame?.contentWindow)?.silentfiles;
export const active = () => panes.find((pane) => pane.node.hasAttribute("data-active")) ?? main();
export const isSplit = () => panes.length > 1;

/** Puts the main pane in the room, and the panes that were open before this page was loaded. */
export function furnish(desk) {
  live = undefined;
  room.querySelectorAll(".pane").forEach((node) => node.remove());
  panes = [newPane({ main: true, title: "Files", body: desk })];
  let saved = {};
  try {
    saved = JSON.parse(sessionStorage.getItem(KEY)) ?? {};
  } catch {
    // Without storage every visit starts with one pane.
  }
  turned = Boolean(saved.turned);
  Object.assign(share, saved.share);
  for (const url of saved.urls ?? []) panes.push(framed(url));
  arrange();
  return room;
}

function save() {
  const urls = panes.filter((pane) => pane.address).map((pane) => pane.address());
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ urls, turned, share }));
  } catch {
    // The split screen works without it.
  }
}

function newPane({ title, body, tools = [], ...rest }) {
  const pane = { ...rest };
  pane.name = h("span", {}, title);
  const grip = h("button", { type: "button", class: "grip" }, icon("grip"), pane.name);
  const close = !pane.main && iconButton("close", "Close pane", () => shut(pane));
  const more = iconButton("more", "Pane options", () =>
    openMenu(more, [
      panes.length > 1 && ["Move to the next place", () => shift(pane, 1)],
      panes.length < 4 && [turned ? "Put panes side by side" : "Put panes on top of each other", () => ((turned = !turned), glide(arrange))],
      ["Same size for all", () => (Object.assign(share, { x: 50, y: 50 }), arrange())],
    ]),
  );
  const next = iconButton("columns", "Show the next pane", () => activate(panes[(panes.indexOf(active()) + 1) % panes.length]), { class: "icon next-pane" });
  pane.bar = h("div", { class: "pane-bar" }, grip, tools, next, more, close);
  pane.node = h("section", { class: "pane", "aria-label": title }, pane.bar, body);
  pane.node.addEventListener("pointerdown", () => activate(pane));
  pane.node.addEventListener("focusin", () => activate(pane));
  dragging(pane, grip);
  rename(pane, title);
  return pane;
}

function rename(pane, title) {
  pane.name.textContent = title;
  pane.node.setAttribute("aria-label", title);
  pane.bar.querySelector(".grip").setAttribute("aria-label", `Move ${title}. The arrow keys move it too.`);
}

function framed(url) {
  const frame = h("iframe", { src: url, title: "Files", allow: "fullscreen; autoplay" });
  const address = () => {
    const { pathname } = frame.contentWindow?.location ?? {};
    return pathname && pathname !== "blank" ? pathname : url;
  };
  return newPane({ title: "Files", body: frame, frame, address });
}

export function activate(pane) {
  for (const other of panes) other.node.toggleAttribute("data-active", other === pane);
}
const paneOf = (view) => panes.find((pane) => pane.frame?.contentWindow === view) ?? main();

/** Opens an address next to what is already open. */
export function split(url) {
  if (panes.length >= MOST) return toast("Four panes fit on the screen. Close one first.", undefined, "reject");
  const pane = framed(url);
  panes.push(pane);
  glide(arrange);
  activate(pane);
  pane.frame.addEventListener("load", () => pane.frame.contentWindow?.focus(), { once: true });
}

async function shut(pane) {
  if (pane.live) return pane.live.close();
  if (inside(pane) && !(await inside(pane).mayLeave())) return;
  if (live?.owner === pane) live.close();
  drop(pane);
}

function drop(...gone) {
  panes = panes.filter((pane) => !gone.includes(pane));
  gone.forEach((pane) => pane.node.remove());
  glide(arrange);
  activate(main());
}

// Places

/** Moving a frame in the document would load it again, so panes only get another grid area. */
function arrange() {
  const count = panes.length;
  room.dataset.count = count;
  room.toggleAttribute("data-turned", turned);
  document.getElementById("app").toggleAttribute("data-split", count > 1);
  for (const [name, value] of Object.entries(share)) room.style.setProperty(`--${name}`, value);
  panes.forEach((pane, place) => {
    pane.node.dataset.place = place;
    if (!pane.node.isConnected || pane.node.parentNode !== room) room.append(pane.node);
  });
  const both = count > 2;
  across.hidden = count < 2 || (!both && turned);
  down.hidden = count < 2 || (!both && !turned);
  if (!across.isConnected) room.append(across, down);
  save();
}

function shift(pane, by) {
  const from = panes.indexOf(pane);
  swap(from, (from + by + panes.length) % panes.length);
}

function swap(from, to) {
  if (from === to) return;
  [panes[from], panes[to]] = [panes[to], panes[from]];
  glide(arrange);
}

/** Runs a change and lets the panes travel to their new places. */
function glide(change) {
  const before = new Map(panes.map(({ node }) => [node, node.getBoundingClientRect()]));
  change();
  if (isCalm()) return;
  for (const { node } of panes) {
    const [was, is] = [before.get(node), node.getBoundingClientRect()];
    if (!was?.width) node.animate({ opacity: [0, 1], transform: ["scale(.97)", "none"] }, { duration: 200, easing: "ease-out" });
    else if (was.x !== is.x || was.y !== is.y) node.animate({ transform: [`translate(${was.x - is.x}px, ${was.y - is.y}px)`, "none"] }, { duration: 260, easing: "cubic-bezier(.16, 1, .3, 1)" });
  }
}

function dragging(pane, grip) {
  let start;
  const under = (event) =>
    panes.findIndex(({ node }) => {
      const box = node.getBoundingClientRect();
      return node !== pane.node && event.clientX > box.left && event.clientX < box.right && event.clientY > box.top && event.clientY < box.bottom;
    });
  const end = () => {
    start = undefined;
    pane.node.style.removeProperty("translate");
    pane.node.removeAttribute("data-moving");
    panes.forEach(({ node }) => node.removeAttribute("data-target"));
  };
  grip.addEventListener("pointerdown", (event) => {
    if (event.button) return;
    start = event;
    grip.setPointerCapture(event.pointerId);
  });
  grip.addEventListener("pointermove", (event) => {
    if (!start) return;
    const [x, y] = [event.clientX - start.clientX, event.clientY - start.clientY];
    if (Math.hypot(x, y) < 6 && !pane.node.hasAttribute("data-moving")) return;
    pane.node.setAttribute("data-moving", "");
    pane.node.style.translate = `${x}px ${y}px`;
    const target = under(event);
    panes.forEach(({ node }, i) => node.toggleAttribute("data-target", i === target));
  });
  grip.addEventListener("pointerup", (event) => {
    const target = start && pane.node.hasAttribute("data-moving") ? under(event) : -1;
    if (target >= 0) swap(panes.indexOf(pane), target);
    end();
  });
  grip.addEventListener("pointercancel", end);
  grip.addEventListener("keydown", (event) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (by) event.preventDefault(), event.stopPropagation(), shift(pane, by), grip.focus();
  });
}

function divider(name, label) {
  const set = (value) => {
    share[name] = Math.min(80, Math.max(20, value));
    room.style.setProperty(`--${name}`, share[name]);
    node.setAttribute("aria-valuenow", Math.round(share[name]));
  };
  const node = h("div", {
    class: `divider ${name}`, role: "separator", tabindex: "0", "aria-label": label, "aria-valuemin": "20", "aria-valuemax": "80", "aria-valuenow": "50",
    "aria-orientation": name === "x" ? "vertical" : "horizontal",
    onpointerdown: (event) => node.setPointerCapture(event.pointerId),
    onpointermove(event) {
      if (!node.hasPointerCapture(event.pointerId)) return;
      const box = room.getBoundingClientRect();
      set(name === "x" ? ((event.clientX - box.left) / box.width) * 100 : ((event.clientY - box.top) / box.height) * 100);
    },
    onpointerup: save,
    ondblclick: () => (set(50), save()),
    onkeydown(event) {
      const by = { ArrowRight: 4, ArrowDown: 4, ArrowLeft: -4, ArrowUp: -4 }[event.key];
      if (by) event.preventDefault(), event.stopPropagation(), set(share[name] + by), save();
    },
  });
  return node;
}
const across = divider("x", "Width of the panes");
const down = divider("y", "Height of the panes");

// The live preview of a page, with its console

/**
 * Shows the page at `path` as it is typed. `view` is the window of the editor.
 * Returns {update(text), close()}, or nothing when there is no room.
 */
export function openLive(view, path, onclose) {
  live?.close();
  if (panes.length > MOST - 2) return void toast("Four panes fit on the screen. Close one first.", undefined, "reject");
  const frame = h("iframe", { class: "page", sandbox: "allow-scripts allow-forms allow-modals", title: `Preview of ${nameOf(path)}` });
  const lines = h("div", { class: "log-lines", role: "log", "aria-label": "Console", tabindex: "0" });
  let id;
  let online = false;
  let text;
  let closed = false;

  const line = (kind, words) => {
    const atEnd = lines.scrollHeight - lines.scrollTop - lines.clientHeight < 40;
    lines.append(h("p", { "data-kind": kind }, h("b", {}, { error: "Error", warn: "Warning", result: "Result", run: "Run" }[kind]), h("span", {}, words)));
    if (lines.childElementCount > 500) lines.firstChild.remove();
    if (atEnd) lines.scrollTop = lines.scrollHeight;
  };
  const start = async () => {
    try {
      const made = await (await postJson("/api/live", { path, online })).json();
      if (closed) return;
      id = made.id;
      if (text !== undefined) await sendDraft();
      address = made.address;
      if (frame.src) reload();
      else frame.src = address;
    } catch (problem) {
      line("error", problem.message);
    }
  };
  const sendDraft = () => call("PUT", `/api/live?id=${id}`, { body: text, headers: { "Content-Type": "text/plain" } });
  let address;
  // Setting `src` again would add a step to the Back button. An answer may arrive after the pane was closed.
  const reload = () => frame.contentWindow?.location.replace(address);
  const net = iconButton("globe", "Allow the internet", () => {
    online = !online;
    net.setAttribute("aria-pressed", online);
    start();
  }, { "aria-pressed": "false" });
  const heard = (event) => {
    if (event.source !== frame.contentWindow || typeof event.data?.text !== "string") return;
    if (event.data.kind === "start") lines.replaceChildren();
    else line(["error", "warn", "result"].includes(event.data.kind) ? event.data.kind : "log", event.data.text);
  };
  addEventListener("message", heard);

  const input = h("input", { "aria-label": "Run JavaScript in the page", placeholder: "Run JavaScript", autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
  const run = h("form", {
    onsubmit(event) {
      event.preventDefault();
      if (!input.value.trim()) return;
      line("run", input.value);
      frame.contentWindow?.postMessage({ run: input.value }, "*");
      input.value = "";
    },
  }, input, h("button", { class: "key" }, h("span", { class: "face" }, "Run")));

  const it = {
    owner: paneOf(view),
    update(now) {
      text = now;
      clearTimeout(it.timer);
      it.timer = setTimeout(() => id && sendDraft().then(reload, (problem) => line("error", problem.message)), 350);
    },
    /** Another file of the page changed. */
    refresh: () => id && reload(),
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(it.timer);
      removeEventListener("message", heard);
      live = undefined;
      drop(preview, log);
      onclose?.();
    },
  };
  const preview = newPane({ title: `Preview: ${nameOf(path)}`, body: frame, live: it, tools: [iconButton("reload", "Load the page again", reload), net] });
  const log = newPane({ title: "Console", body: h("div", { class: "console" }, lines, run), live: it, tools: [iconButton("trash", "Clear the console", () => lines.replaceChildren())] });
  live = it;
  panes.push(preview, log);
  glide(arrange);
  // A phone shows one pane at a time.
  activate(matchMedia("(max-width: 45rem)").matches ? preview : it.owner);
  start();
  return it;
}

/** Opens by itself only where the preview, the console and the text fit next to each other. */
export const isRoomy = () => matchMedia("(min-width: 62.01rem)").matches && panes.length <= MOST - 2;
export const refreshLive = () => live?.refresh();
addEventListener("files-changed", refreshLive);

/** What frames may ask of the page around them. */
export const shell = {
  isRoomy,
  split,
  openLive,
  activate: (view) => activate(paneOf(view)),
  named: (view, title) => (rename(paneOf(view), title), save()),
};
export const named = (title) => main() && rename(main(), title);
/** Whether any other pane has text that is not saved. */
export const isDirty = () => panes.some((pane) => !pane.main && inside(pane)?.isDirty?.());
export const step = (by) => {
  const pane = active();
  if (!pane || pane.main || !inside(pane)) return false;
  inside(pane).step(by);
  return true;
};
export const splitKey = (address) => key(icon("columns"), () => split(address()), { class: "square split-key", "aria-label": "Split screen", title: "Split screen" });
