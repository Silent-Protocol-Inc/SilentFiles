// What an item is, what takes its space, who may open it, and the check-up that puts wrong permissions right.
import { run as follow } from "./activity.js";
import { amount, h, key, plain } from "./dom.js";
import { fileIcon, kindOf } from "./files.js";
import { call, nameOf, onServer, postJson } from "./server.js";
import { play } from "./sound.js";
import { ask, toast } from "./ui.js";

const moment = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const count = (number, one, many) => `${number.toLocaleString()} ${number === 1 ? one : many}`;
const PEOPLE = [["Owner", 6], ["Group", 3], ["Everyone else", 0]];
const PRESETS = [["Standard", 0o755, "The owner can do everything, everyone else can look."], ["Private", 0o700, "Only the owner can look inside."], ["Read only", 0o555, "Nobody can change it, not even by accident."]];

/** Nine switches and the number they make. `folder` says what the third column means: opening a folder or running a file. */
function switchboard(start, folder) {
  let mode = start;
  const readout = h("output", { class: "octal", "aria-label": "Permissions as a number" });
  const switches = PEOPLE.map(([who, shift]) =>
    [["read", 4], ["change", 2], [folder ? "open" : "run", 1]].map(([right, bit]) => {
      const value = bit << shift;
      const input = h("input", { type: "checkbox", role: "switch", "aria-label": `${who}: ${right}`, onchange: () => set(input.checked ? mode | value : mode & ~value) });
      return { input, value };
    }),
  );
  const keys = PRESETS.map(([label, bits, hint]) => {
    const preset = folder ? bits : bits & 0o666;
    return { preset, node: h("button", { type: "button", title: hint, onclick: () => set(preset) }, label) };
  });
  function set(next) {
    mode = next;
    readout.textContent = mode.toString(8).padStart(3, "0");
    for (const { input, value } of switches.flat()) input.checked = Boolean(mode & value);
    for (const { preset, node } of keys) node.setAttribute("aria-pressed", preset === mode);
  }
  set(mode);
  const node = h(
    "div",
    { class: "switchboard" },
    h("div", { class: "columns" }, readout, ["Read", "Change", folder ? "Open" : "Run"].map((right) => h("span", { "aria-hidden": "true" }, right))),
    PEOPLE.map(([who], row) => h("div", { class: "people", role: "group", "aria-label": who }, h("b", { "aria-hidden": "true" }, who), switches[row].map(({ input }) => h("label", { class: "rocker" }, input)))),
  );
  return { node, presets: h("div", { class: "segments", role: "group", "aria-label": "Ready-made permissions" }, keys.map(({ node }) => node)), mode: () => mode };
}

const line = (name, ...value) => [h("dt", {}, name), h("dd", {}, value)];

/** Shows one item, or changes the permissions of several. `visit(path)` opens something that takes much space. */
export async function openDetails(items, visit, { fixed = false } = {}) {
  const [item] = items;
  const one = items.length === 1;
  const at = `/api/details?path=${encodeURIComponent(item.path)}`;
  const found = await (await call("GET", at)).json();
  const change = !fixed && (one ? found.mine : true) && (found.mode !== null || onServer(item.path));
  const folders = items.some(({ dir }) => dir);
  const board = change && switchboard(found.mode ?? (folders ? 0o755 : 0o644), folders);
  const deep = h("input", { type: "checkbox", role: "switch" });
  const contents = h("dd", { "aria-busy": "true" }, "Counting…");
  const largest = h("div", { class: "largest" });
  const counts = one && item.dir && !onServer(item.path);
  if (counts) {
    call("GET", `${at}&count=true`).then(async (answer) => {
      const { size, inside } = await answer.json();
      contents.replaceChildren(`${amount(size)} in ${count(inside.files, "file", "files")} and ${count(inside.folders, "folder", "folders")}`, inside.closed ? `. ${count(inside.closed, "folder", "folders")} could not be opened, so what they hold is missing here.` : "");
      if (!inside.largest.length) return;
      largest.append(
        h("h3", {}, "What takes the most space"),
        h("ul", {}, inside.largest.map((part) =>
          h("li", {}, plain([h("span", {}, part.name), h("small", {}, amount(part.size)), h("i", { style: `--part: ${part.size / size}` })], () => (largest.closest("dialog").close(), visit(`${item.path}/${part.name}`)), { "aria-label": `Open ${part.name}, ${amount(part.size)}` })))),
      );
    }).catch((problem) => (contents.textContent = problem.message)).finally(() => contents.removeAttribute("aria-busy"));
  }
  const hint = !change
    ? fixed || found.mode === null ? undefined : `Only ${found.owner} or the administrator of the computer can change these permissions.`
    : found.mode === null ? "This server doesn't say which permissions it has now. The switches show the usual ones."
    : one && kindOf(item.path) === "archive" && !item.dir ? "These belong to the archive itself. What is packed in it has its own, and gets them back when you extract it."
    : undefined;
  await ask({
    title: one ? found.name || "Files" : count(items.length, "item", "items"),
    content: h(
      "div",
      { class: "details" },
      one && h("div", { class: "record-card" }, fileIcon(item.path, item.dir), h("dl", {},
        counts ? [h("dt", {}, "Holds"), contents] : !item.dir && line("Size", amount(found.size)),
        found.modified > 0 && line("Changed", moment.format(found.modified)),
        found.owner && line("Owner", found.owner, found.group && found.group !== found.owner ? `, group ${found.group}` : ""),
        !board && found.mode !== null && line("Permissions", h("code", {}, found.mode.toString(8).padStart(3, "0"))))),
      largest,
      board && [h("h3", {}, "Permissions"), board.node, board.presets],
      board && folders && h("label", { class: "switch" }, deep, h("span", {}, "Also for everything inside")),
      hint && h("p", { class: "hint" }, hint),
    ),
    action: board ? "Set permissions" : "Close",
    only: !board,
    async run() {
      if (!board || (one && !deep.checked && board.mode() === found.mode)) return;
      const paths = items.map(({ path }) => path);
      // The panel closes at once. What takes longer goes on at the tape deck.
      const work = follow("/api/rights", { paths, mode: board.mode(), inside: deep.checked });
      if (deep.checked) work.then(() => toast("Permissions set."), () => {});
      else await work, toast("Permissions set.");
    },
  });
}

/** Looks for wrong owners and permissions first, and repairs only what the owner leaves switched on. */
export function checkUp() {
  const report = h("div", { class: "check-up", "aria-live": "polite" }, h("p", { class: "hint" }, "Finds files you can't open, files that belong to another user, and files that every user of this computer can change."));
  const look = key("Check the files", async () => {
    report.setAttribute("aria-busy", "true");
    look.setAttribute("aria-busy", "true");
    try {
      show(await (await call("GET", "/api/repair")).json());
    } catch (problem) {
      toast(problem.message, undefined, "error");
    } finally {
      report.removeAttribute("aria-busy");
      look.removeAttribute("aria-busy");
    }
  });
  function show({ items, foreign, locked, open, closed, examples, owner, can_give, command }) {
    if (!foreign && !locked && !open) {
      play("done");
      return report.replaceChildren(h("p", {}, `All good. ${count(items, "item was", "items were")} checked and nothing needs a repair.`, closed ? ` ${count(closed, "folder", "folders")} could not be opened.` : ""));
    }
    const kinds = [
      ["locked", locked, `${count(locked, "item", "items")} the owner can't open`, "Lets the owner in again."],
      ["open", open, `${count(open, "item", "items")} every user can change`, "Only the owner and the group can change them afterwards."],
      ["foreign", foreign, `${count(foreign, "item belongs", "items belong")} to another user`, can_give ? `Gives them to ${owner}, who owns the served folder.` : "Only the administrator of the computer can give files to another user. This command does it:"],
    ].filter(([, number]) => number);
    const wanted = {};
    const list = kinds.map(([name, , text, hint]) => {
      const possible = name !== "foreign" || can_give;
      const input = h("input", { type: "checkbox", role: "switch", checked: possible, disabled: !possible, onchange: () => ((wanted[name] = input.checked), ready()) });
      wanted[name] = possible;
      return h("div", { class: "fault" }, h("label", { class: "switch" }, input, h("span", {}, text)), h("p", { class: "hint" }, hint), !possible && command && h("code", {}, command));
    });
    const repair = key("Repair", async () => {
      repair.setAttribute("aria-busy", "true");
      try {
        await follow("/api/repair", { foreign: false, locked: false, open: false, ...wanted });
        show(await (await call("GET", "/api/repair")).json());
      } catch {
        // The tape deck shows the reason.
      } finally {
        repair.removeAttribute("aria-busy");
      }
    }, { class: "primary" });
    const ready = () => (repair.disabled = !Object.values(wanted).some(Boolean));
    ready();
    report.replaceChildren(
      h("p", {}, `${count(items, "item", "items")} checked.`, closed ? ` ${count(closed, "folder", "folders")} could not be opened.` : ""),
      ...list,
      h("p", { class: "hint" }, "For example: ", examples.flatMap((path, i) => [i ? ", " : "", h("code", {}, path || "the served folder itself")])),
      repair,
    );
  }
  return [h("h3", {}, "Permissions and owners"), report, h("div", { class: "actions" }, look)];
}
