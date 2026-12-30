// Work that takes a while, and the list of everything that was done.
import { SINK, gone, h, iconButton, key } from "./dom.js";
import { createDeck } from "./deck.js";
import { play } from "./sound.js";
import { Problem, announce, call, listings, nameOf, parentOf, placeOf, postJson, inTrash } from "./server.js";

const area = document.getElementById("uploads");
// While it runs, when it worked, when it did not.
const WORDS = {
  copy: ["Copying", "Copied", "Couldn't copy"],
  move: ["Moving", "Moved", "Couldn't move"],
  rename: ["Renaming", "Renamed", "Couldn't rename"],
  restore: ["Restoring", "Restored", "Couldn't restore"],
  trash: ["Moving to trash", "Moved to trash", "Couldn't move to trash"],
  delete: ["Deleting", "Deleted for good", "Couldn't delete"],
  permissions: ["Setting permissions of", "Set permissions of", "Couldn't set all permissions of"],
  repair: ["Repairing permissions in", "Repaired permissions in", "Couldn't repair everything in"],
  expire: ["Deleting", "Deleted after its time in the trash", "Couldn't delete from the trash"],
  extract: ["Extracting", "Extracted", "Couldn't extract"],
  compress: ["Compressing", "Compressed", "Couldn't compress"],
  share: ["Creating a link to", "Created a link to", "Couldn't create a link to"],
  unshare: ["Ending the link to", "Ended the link to", "Couldn't end the link to"],
  upload: ["Uploading", "Uploaded", "Couldn't upload"],
  receive: ["Receiving through a link:", "Arrived through a link:", "Didn't arrive through a link:"],
  update: ["Updating", "Updated", "Couldn't update"],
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
  server: ["Connecting to", "Connected", "Couldn't connect to"],
  folder: ["Creating folder", "Created folder", "Couldn't create folder"],
};
/** Which motor the tape deck runs for it. Everything else sounds like copying. */
const KINDS = { move: "move", restore: "move", download: "download", clone: "download", update: "download", pull: "download", push: "upload", compress: "compress", extract: "extract" };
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

function deckFor({ action, item, to }, batch, stop) {
  const running = wordsFor({ action, item, to, state: "running" });
  const goal = action === "download" ? "This device" : to && placeOf(to);
  const deck = createDeck({ kind: KINDS[action], title: `${running} ${nameOf(item) || item}`, item, from: placeOf(item), to: goal, leaves: action === "move", batch, stop });
  return deck;
}
const put = (deck, scene) => (area.append(deck.node), deck.start(scene));

/** Waits for the end of long work and shows it on the tape deck. Returns the finished record, or throws the reason. */
export async function follow(id, batch) {
  let deck;
  try {
    for (let turn = 0; ; turn++) {
      await pause(Math.min(40 * 1.5 ** turn, 400));
      const now = await record(id);
      if (!now) throw new Problem(404);
      if (now.state === "failed") throw new Problem(422, now.error);
      const show = turn > 2 || (now.state === "done" && (now.action === "copy" || now.action === "move"));
      // In a row of small items the scene would only be cut off again and again.
      const scene = !batch || (batch.at === 1 && (now.state !== "done" || batch.of === 1));
      if (show && !deck) put((deck = deckFor(now, batch, () => call("DELETE", `/api/activity?id=${id}`))), scene);
      if (now.state === "done") {
        deck?.finish(`${wordsFor(now)} ${nameOf(now.item)}`, { total: now.total, files: now.files, took: now.took, to: now.to && placeOf(now.to) });
        return now;
      }
      deck?.update({ ...now, allFiles: now.all_files });
    }
  } catch (problem) {
    deck?.node.remove();
    throw problem;
  } finally {
    listings.clear();
    announce();
  }
}

export const run = async (url, body, batch) => follow((await (await postJson(url, body)).json()).id, batch);

/** Moves an item. Another disk takes a while, and that is followed to its end. */
export async function move(from, to) {
  const response = await postJson("/api/move", { from, to });
  if (response.status === 202) await follow((await response.json()).id);
  else return true;
}

/** Shows a move that was over in an instant, so it is clear what went where. */
export function showMoved(items, to) {
  const [{ path, size }] = items;
  const one = items.length === 1;
  const deck = createDeck({ kind: "move", title: "", item: path, leaves: true, from: placeOf(one ? path : parentOf(path)), to: placeOf(one ? (to ? `${to}/${nameOf(path)}` : nameOf(path)) : to), batch: { at: items.length, of: items.length } });
  put(deck, true);
  const total = items.some((item) => item.dir) ? 0 : items.reduce((sum, item) => sum + (item.size ?? 0), 0);
  deck.finish(`Moved ${one ? nameOf(path) : `${items.length} items`}`, { total: size === undefined ? 0 : total });
}

export function downloadDeck(name, stop) {
  const deck = createDeck({ kind: "download", title: `Fetching ${name}`, item: name, from: "Your files", to: "This device", stop });
  put(deck, true);
  return deck;
}

export function uploadDeck({ what, name, to, total, stop }) {
  const deck = createDeck({ kind: "upload", title: `Uploading ${what}`, item: to || name, from: "This device", to: placeOf(to), stop });
  deck.update({ total });
  put(deck, true);
  return deck;
}

/** A message that stays until it is dismissed. */
export function problemCard(title, reason) {
  const card = h("div", { role: "alert" }, h("span", {}, title), h("em", {}, reason), iconButton("close", "Dismiss", () => gone(card, SINK)));
  area.append(card);
  play("error");
  return card;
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
