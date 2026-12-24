// The tabs above the sheet. Each one remembers a place, and can have a name and a color of its own.
import { h, icon, iconButton, plain } from "./dom.js";
import { COLORS, swatches, tagEditor } from "./labels.js";
import { popUp } from "./ui.js";

const KEY = "silentfiles-tabs";
/** Only the main pane keeps its tabs; others start with one. */
const keeps = parent === window;
let tabs = [{ url: location.pathname, title: "Files" }];
let at = 0;
let visit;
if (keeps) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY));
    if (saved?.tabs.length) ({ tabs, at } = saved);
  } catch {
    // Without storage every visit starts with one tab.
  }
}
const strip = h("nav", { class: "tabs", "aria-label": "Tabs" });

function save() {
  if (!keeps) return;
  try {
    for (const store of [sessionStorage, localStorage]) store.setItem(KEY, JSON.stringify({ tabs, at }));
  } catch {
    // They last until the page closes.
  }
}

/** `go(url)` shows an address and returns false when the owner wants to stay; `add(anchor)` opens the menu of the plus key. */
export function tabStrip({ go, add }) {
  visit = go;
  strip.onadd = add;
  draw();
  return strip;
}

/** The open tab now shows this. */
export function here(title) {
  tabs[at] = { ...tabs[at], url: location.pathname, title };
  save();
  draw();
}

async function turnTo(index) {
  const from = at;
  at = index;
  if (await visit(tabs[index].url)) return true;
  at = from;
  return false;
}

export async function newTab(url = "/") {
  tabs.push({ url, title: "Files" });
  if (!(await turnTo(tabs.length - 1))) tabs.pop();
  draw();
  strip.querySelector("[aria-current]").scrollIntoView({ block: "nearest", inline: "nearest" });
}

async function close(index) {
  if (index === at && !(await turnTo(index ? index - 1 : 1))) return;
  tabs.splice(index, 1);
  if (index < at || at >= tabs.length) at--;
  save();
  draw();
}

function change(index, values) {
  Object.assign(tabs[index], values);
  save();
  draw();
}

const nameOfTab = (tab) => tab.name || tab.title;

/** Everything that can be changed about a tab. */
function options(anchor, index) {
  const tab = tabs[index];
  const name = h("input", { id: "tab-name", autofocus: true, maxlength: "60", autocomplete: "off", enterkeyhint: "done", value: tab.name ?? "", placeholder: tab.title, oninput: () => change(index, { name: name.value.trim() || undefined }) });
  const panel = popUp(
    anchor,
    "panel labels",
    h("form", { onsubmit: (event) => (event.preventDefault(), panel.hidePopover()) }, h("label", { for: "tab-name" }, "Name of this tab"), name),
    swatches(tab.color, (color) => change(index, { color })),
    tagEditor({
      used: () => tab.tags ?? [],
      add: (tag) => change(index, { tags: [...new Set([...(tab.tags ?? []), tag])] }),
      remove: (tag) => change(index, { tags: tab.tags.filter((other) => other !== tag) }),
    }),
    tabs.length > 1 && plain([icon("close"), "Close tab"], () => (panel.hidePopover(), close(index))),
  );
}

/** Under the tab, also when the keyboard opened it. A place and not the tab itself, which is drawn again meanwhile. */
function pointOf(link) {
  const { left, bottom } = link.getBoundingClientRect();
  return { x: left, y: bottom + 4 };
}

/** The tab that stood up last, so that it rises once and not each time the strip is drawn. */
let raised = at;

function draw() {
  const rises = raised !== at;
  raised = at;
  // The panel of a tab hangs on it, so drawing must not move the focus out of that panel.
  strip.replaceChildren(
    ...tabs.map((tab, index) => {
      const color = COLORS[tab.color]?.[1];
      const link = h(
        "a",
        {
          href: tab.url,
          "aria-current": index === at && "page",
          title: "Right-click to rename, color or tag this tab",
          async onclick(event) {
            if (event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            if (index === at) return options(pointOf(link), index);
            await turnTo(index);
          },
          onauxclick: (event) => event.button === 1 && tabs.length > 1 && (event.preventDefault(), close(index)),
          oncontextmenu: (event) => (event.preventDefault(), options(pointOf(link), index)),
        },
        h("span", {}, nameOfTab(tab)),
        tab.tags?.map((tag) => h("b", { class: "tag" }, tag)),
      );
      return h(
        "div",
        { class: "tab", "data-open": index === at, "data-rises": rises && index === at, style: color && `--swatch: ${color}` },
        link,
        tabs.length > 1 && iconButton("close", `Close tab ${nameOfTab(tab)}`, () => close(index)),
      );
    }),
    iconButton("plus", "Add a tab, pane, folder or file", (event) => strip.onadd(event.currentTarget), { class: "icon add" }),
  );
}
