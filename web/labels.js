// Colors, flags and tags on files and folders.
import { h, icon, iconButton, plain } from "./dom.js";
import { call, nameOf, postJson } from "./server.js";
import { popUp, toast } from "./ui.js";

export const COLORS = { red: ["Red", "#ff6b5e"], orange: ["Orange", "#ff9f43"], yellow: ["Yellow", "#f6d743"], green: ["Green", "#5fd38a"], blue: ["Blue", "#6db7ff"], purple: ["Purple", "#c49bff"], gray: ["Gray", "#a9adb3"] };
let all = {};

export const labelOf = (path) => all[path] ?? {};
export const allTags = () => [...new Set(Object.values(all).flatMap((label) => label.tags ?? []))].sort((a, b) => a.localeCompare(b));
export async function loadLabels() {
  all = await (await call("GET", "/api/labels")).json();
}

/** A row of colors to pick from. `value` is the picked one. */
export function swatches(value, onpick) {
  const row = h("div", { class: "swatches", role: "group", "aria-label": "Color" });
  const pick = (name) => {
    for (const button of row.children) button.setAttribute("aria-pressed", button.dataset.color === name);
    onpick(name);
  };
  const swatch = (name, title, color) => plain(name ? "" : icon("close"), () => pick(name), { "data-color": name, "aria-label": title, title, "aria-pressed": (value ?? "") === name, style: color && `--swatch: ${color}` });
  row.append(swatch("", "No color"), ...Object.entries(COLORS).map(([name, [title, color]]) => swatch(name, title, color)));
  return row;
}

/** What a row shows of its label. */
export function marks(path) {
  const { color, flag, tags = [] } = labelOf(path);
  if (!color && !flag && !tags.length) return;
  const [title, value] = COLORS[color] ?? [];
  return h(
    "span",
    { class: "marks" },
    title && h("i", { class: "dot", role: "img", "aria-label": title, title, style: `--swatch: ${value}` }),
    flag && h("i", { class: "flag", role: "img", "aria-label": "Flagged", title: "Flagged" }, icon("flag")),
    tags.map((tag) => h("b", { class: "tag" }, tag)),
  );
}

/** The tags of something, with a way to add and remove them. `add` and `remove` return false when that failed. */
export function tagEditor({ used, add, remove }) {
  const list = h("ul", { class: "tags" });
  const draw = () => list.replaceChildren(...used().map((tag) => h("li", { class: "tag" }, tag, iconButton("close", `Remove tag ${tag}`, async () => (await remove(tag)) !== false && draw()))));
  draw();
  const input = h("input", { id: "new-tag", maxlength: "40", autocomplete: "off", list: "known-tags", enterkeyhint: "done" });
  const form = h(
    "form",
    {
      async onsubmit(event) {
        event.preventDefault();
        const tag = input.value.trim();
        if (tag && (await add(tag)) !== false) (input.value = ""), draw();
      },
    },
    h("label", { for: "new-tag" }, "Add a tag"),
    input,
    h("button", { class: "key" }, h("span", { class: "face" }, "Add")),
    h("datalist", { id: "known-tags" }, allTags().map((tag) => h("option", { value: tag }))),
  );
  return [list, form];
}

/** Lets the owner label items. `ondone` draws the list again. */
export function labelPanel(anchor, items, ondone) {
  const paths = items.map((item) => item.path);
  const shared = (test) => paths.every((path) => test(labelOf(path)));
  async function save(values) {
    try {
      await postJson("/api/labels", { paths, ...values });
      await loadLabels();
      ondone();
    } catch (problem) {
      toast(problem.message, undefined, "error");
      return false;
    }
  }
  const { color } = labelOf(paths[0]);
  // A place and not the button, which is drawn again with the list and would take the panel with it.
  const box = anchor instanceof Element && anchor.getBoundingClientRect();
  popUp(
    box ? { x: box.left, y: box.bottom + 4 } : anchor,
    "panel labels",
    h("strong", {}, items.length === 1 ? nameOf(paths[0]) : `${items.length} items`),
    swatches(shared((label) => label.color === color) ? color : undefined, (name) => save({ color: name })),
    h("label", { class: "switch" }, h("input", { type: "checkbox", role: "switch", checked: shared((label) => label.flag), onchange: (event) => save({ flag: event.target.checked }) }), "Flag"),
    tagEditor({
      used: () => [...new Set(paths.flatMap((path) => labelOf(path).tags ?? []))],
      add: (tag) => save({ add: [tag] }),
      remove: (tag) => save({ remove: [tag] }),
    }),
  );
}
