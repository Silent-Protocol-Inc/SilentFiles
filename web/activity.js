// Work that takes a while, and the list of everything that was done.
import { h, icon, iconButton, key, plain } from "./dom.js";
import { Problem, call, listings, nameOf, parentOf, postJson, inTrash } from "./server.js";

const area = document.getElementById("uploads");
// While it runs, when it worked, when it did not.
const WORDS = {
  copy: ["Copying", "Copied", "Couldn't copy"],
  move: ["Moving", "Moved", "Couldn't move"],
  rename: ["Renaming", "Renamed", "Couldn't rename"],
  restore: ["Restoring", "Restored", "Couldn't restore"],
  trash: ["Moving to trash", "Moved to trash", "Couldn't move to trash"],
  delete: ["Deleting", "Deleted for good", "Couldn't delete"],
  extract: ["Extracting", "Extracted", "Couldn't extract"],
  compress: ["Compressing", "Compressed", "Couldn't compress"],
  upload: ["Uploading", "Uploaded", "Couldn't upload"],
  download: ["Packing", "Packed for download", "Couldn't pack"],
  save: ["Saving", "Saved", "Couldn't save"],
  file: ["Creating file", "Created file", "Couldn't create file"],
  "create-repository": ["Creating repository", "Created repository in", "Couldn't create repository in"],
  clone: ["Cloning", "Cloned", "Couldn't clone"],
  commit: ["Committing in", "Committed in", "Couldn't commit in"],
  push: ["Pushing", "Pushed", "Couldn't push"],
  pull: ["Pulling", "Pulled", "Couldn't pull"],
  fetch: ["Checking the other server of", "Checked the other server of", "Couldn't check the other server of"],
  switch: ["Switching the branch of", "Switched the branch of", "Couldn't switch the branch of"],
  "new-branch": ["Creating a branch in", "Created a branch in", "Couldn't create a branch in"],
  folder: ["Creating folder", "Created folder", "Couldn't create folder"],
};
const STATES = { running: "Running", done: "Done", failed: "Failed" };
const times = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

function wordsFor({ action, item, to, state }) {
  let kind = action;
  if (action === "move" && to) {
    if (inTrash(item) && !inTrash(to)) kind = "restore";
    else if (parentOf(item) === parentOf(to)) kind = "rename";
  }
  return (WORDS[kind] ?? [action, action, action])[Object.keys(STATES).indexOf(state)];
}

const record = async (id) => (await (await call("GET", `/api/activity?id=${id}`)).json())[0];
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * Starts long work and waits for its end. Shows a card with the progress once it takes a moment.
 * Returns the finished record, or throws the reason it failed.
 */
export async function run(url, body) {
  const { id } = await (await postJson(url, body)).json();
  const bar = h("progress", { max: "1", "aria-label": "Progress" });
  const text = h("span");
  const card = h("div", {}, text, bar, plain("Stop", () => call("DELETE", `/api/activity?id=${id}`), { class: "stop" }));
  try {
    for (let turn = 0; ; turn++) {
      await pause(Math.min(40 * 1.5 ** turn, 700));
      const now = await record(id);
      if (!now) throw new Problem(404);
      if (now.state === "done") return now;
      if (now.state === "failed") throw new Problem(422, now.error);
      if (turn > 4) {
        text.textContent = `${wordsFor(now)} ${nameOf(now.item)}`;
        if (now.total) bar.value = now.done / now.total;
        if (!card.isConnected) area.append(card);
      }
    }
  } finally {
    card.remove();
    listings.clear();
  }
}

/** A message that stays until it is dismissed. */
export function problemCard(title, reason) {
  const card = h("div", { role: "alert" }, h("span", {}, title), h("em", {}, reason), iconButton("close", "Dismiss", () => card.remove()));
  area.append(card);
}

export function activitySheet(records, { redraw, clear }) {
  let only = "all";
  const list = h("ol", { class: "log" });
  const line = (entry) => {
    const took = entry.state !== "running" && entry.took >= 1000 ? `, took ${Math.round(entry.took / 1000)} s` : "";
    return h(
      "li",
      { "data-state": entry.state },
      h("span", { class: "state" }, STATES[entry.state]),
      h(
        "div",
        {},
        h("p", {}, h("strong", {}, wordsFor(entry)), " ", entry.item || "Files", entry.to && [" to ", entry.to]),
        entry.error && h("p", { class: "reason" }, entry.error),
        entry.state === "running" && h("progress", { max: "1", value: entry.total ? entry.done / entry.total : null, "aria-label": "Progress" }),
        h("p", { class: "when" }, h("time", { datetime: new Date(entry.time).toISOString() }, times.format(entry.time)), took),
        entry.by?.address && h("p", { class: "when" }, [entry.by.device, entry.by.address, entry.by.place].filter(Boolean).join(", ")),
      ),
    );
  };
  const draw = () => {
    const shown = records.filter((entry) => only === "all" || entry.state === only);
    const empty = only === "all" ? "Nothing has been done yet." : "Nothing failed.";
    list.replaceChildren(...(shown.length ? shown.map(line) : [h("li", { class: "note" }, empty)]));
  };
  const tabs = h(
    "div",
    { class: "actions" },
    ...[["all", "Everything"], ["failed", "Failed"]].map(([value, label]) =>
      key(label, () => ((only = value), mark(), draw()), { "data-value": value }),
    ),
    records.length > 0 && key("Clear list", clear),
  );
  const mark = () => tabs.querySelectorAll("[data-value]").forEach((tab) => tab.setAttribute("aria-pressed", tab.dataset.value === only));
  mark();
  draw();
  const follow = async () => {
    await pause(1000);
    if (!list.isConnected) return;
    records = await redraw();
    draw();
    if (records.some((entry) => entry.state === "running")) follow();
  };
  if (records.some((entry) => entry.state === "running")) follow();
  return [h("header", {}, h("h1", { tabindex: "-1" }, "Activity"), tabs), list];
}
