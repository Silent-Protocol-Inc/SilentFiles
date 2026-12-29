// What a file was before it was saved here: a box of disks, one for each earlier text.
import { amount, h } from "./dom.js";
import { createDisk } from "./floppy.js";
import { call, nameOf } from "./server.js";
import { play } from "./sound.js";
import { ask, toast } from "./ui.js";

const PREVIEW = 20_000; // letters
const days = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const hours = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

/** Shows the earlier versions of a file. `bring(text, time)` puts one of them on the display. */
export async function openVersions(path, bring) {
  const at = `path=${encodeURIComponent(path)}`;
  const kept = await (await call("GET", `/api/versions?${at}`)).json();
  if (!kept.length) return toast("There are no earlier versions yet. One is kept each time you save.");
  let chosen = kept[0];
  let text;
  const paper = h("pre", { class: "earlier", tabindex: "0", "aria-label": "Text of this version" });
  async function look(version) {
    chosen = version;
    text = undefined;
    paper.setAttribute("aria-busy", "true");
    const found = await (await call("GET", `/api/versions/text?${at}&id=${version.id}`)).text();
    if (chosen !== version) return;
    text = found;
    paper.textContent = found.length > PREVIEW ? `${found.slice(0, PREVIEW)}\n…` : found || "This version is empty.";
    paper.scrollTop = 0;
    paper.removeAttribute("aria-busy");
  }
  const box = h(
    "div",
    { class: "disk-box", role: "radiogroup", "aria-label": "Earlier versions, the newest first" },
    kept.map((version) =>
      h(
        "label",
        {},
        h("input", { type: "radio", name: "version", checked: version === chosen, "data-sound": "none", onchange: () => (play("detent"), look(version).catch((problem) => (paper.textContent = problem.message))) }),
        createDisk({ path, label: hours.format(version.made) }),
        h("span", {}, days.format(version.made), h("small", {}, `${hours.format(version.made)}, ${amount(version.size)}`)),
      ),
    ),
  );
  await look(chosen);
  await ask({
    title: `Earlier versions of ${nameOf(path)}`,
    text: "Bringing one back puts its text on the display. The file changes only when you save.",
    content: h("div", { class: "earlier-versions" }, box, paper),
    action: "Bring this one back",
    run() {
      if (text === undefined) throw new Error("This version is still being read. Try again in a moment.");
      bring(text);
    },
    other: ["Delete all versions", async () => (await call("DELETE", `/api/versions?${at}`), toast("The earlier versions are deleted."))],
  });
}
