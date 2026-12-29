// The tape deck: shows long work as copying from one cassette to another. The file has the same cassette as in the rack, and the label of
// the copy gets its print while the bytes arrive.
import { blankOf, lookOf, picture } from "./cassette.js";
import { SINK, amount, gone, h, isCalm, key } from "./dom.js";
import { nameOf } from "./server.js";
import { motor, play } from "./sound.js";
import { shelve } from "./shelve.js";
import { route } from "./ui.js";
import { FALL, OPEN, OUT, SHUT, arrival, createCassette, departure } from "./walkman.js";

const LONG = new Set(["Done", "Now"]); // These get a line of their own.

// The scene when a deck comes, in milliseconds: the pair flies in, drops one after the other, the doors shut, the reels start.
const FIRST = { in: 90, hover: 470, drop: 550, seated: 730 };
const SECOND = { in: 160, hover: 560, drop: 660, seated: 840 };
const CLAP = 970;
const REELS = 1060;

function duration(seconds) {
  if (seconds < 1) return "under 1 s";
  if (seconds < 60) return `${Math.ceil(seconds)} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
  return `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min`;
}

/** The counter: three number wheels that roll like in a real one. Each carries the next one along on its way from 9 to 0. */
function createCounter() {
  const strips = [100, 10, 1].map(() => h("i", {}, Array.from({ length: 11 }, (_, digit) => h("b", {}, digit % 10))));
  return {
    node: h("span", { class: "wheels", "aria-hidden": "true" }, strips.map((strip) => h("span", {}, strip)), h("em", {}, "%")),
    roll(value) {
      [100, 10, 1].forEach((unit, i) => {
        const below = unit === 1 ? value % 1 : Math.max(0, (value % unit) - unit + 1);
        const at = (Math.floor(value / unit) % 10) + below;
        strips[i].style.transform = `translateY(${(-at * 100) / 11}%)`;
      });
    },
  };
}

/** A bay with a cassette in it. */
function createDock(item) {
  const cassette = createCassette();
  cassette.write(item);
  cassette.wind(0);
  const hatch = h("div", { class: "hatch" });
  return { ...cassette, hatch, bay: h("div", { class: "dock" }, h("div", { class: "drives" }), cassette.node, hatch) };
}

/**
 * `kind` is the sort of work, for its sound. `title` says what happens to `item`; `from` and `to` are the old and the new place, in words. Without `to` there is one bay. With
 * `leaves`, the item is gone from its old place at the end. `batch` is `{ at, of }` when several items go one after another. `stop`
 * stops the work.
 */
export function createDeck({ kind = "copy", title, item, from, to, leaves, batch, stop }) {
  const source = createDock(item);
  const target = to && createDock(item);
  const docks = [source, target].filter(Boolean);
  const blank = target && picture(blankOf(lookOf(item)), "blank");
  const written = target?.node.querySelector(".written");
  written?.before(blank);
  const heading = h("strong", {}, title);
  const counter = createCounter();
  const ends = route();
  ends.write(from, to);
  const details = h("dl", { class: "details" });
  const filled = h("i");
  const bays = h(
    "div",
    { class: `docks${target ? "" : " single"}`, role: "progressbar", "aria-label": title, "aria-valuemin": "0", "aria-valuemax": "100", "data-unknown": true },
    source.bay,
    target && [h("span", { class: "onward", "aria-hidden": "true" }, h("i"), h("i"), h("i")), target.bay],
  );
  const foot = h("div", { class: "foot" }, h("div", { class: "readout" }, h("div", { class: "gauge" }, filled), details), stop && key("Stop", stop, { class: "halt", "data-sound": "cancel" }));
  const node = h("div", { class: "winder", role: "group", "aria-label": title }, h("div", { class: "readout head" }, heading, counter.node), bays, ends, foot);
  let goal = 0;
  let shown = 0;
  let known = false;
  let speed = 0;
  let last;
  let frame;
  let reel;
  let before;
  let drawn;
  let loaded = 0; // When both cassettes are in and the reels may turn
  let wound;
  const ready = new Promise((done) => (wound = done)); // The copy is complete and its reels stand still.

  const pause = (time) => new Promise((done) => setTimeout(done, time));
  const move = (what, frames, options) => what.animate(frames, { fill: "backwards", ...options });
  const cue = (time, happen) => setTimeout(() => node.isConnected && happen(), time);
  const give = (depth) => ({ translate: ["0 0", `0 ${depth}px`, "0 0"] });

  /** Both cassettes are put in. Everything rests where it ends up, so the scene may be cut off at any moment. */
  function load() {
    const { top } = node.getBoundingClientRect();
    const plans = docks.map((dock, i) => arrival(dock.node, top, i ? SECOND : FIRST));
    move(node, { transform: ["translateY(calc(100% + 3rem))", "none"] }, { duration: 460, easing: OUT });
    cue(FIRST.in, () => play("glide"));
    docks.forEach((dock, i) => {
      const { seated } = i ? SECOND : FIRST;
      for (const [frames, options] of plans[i]) move(dock.node, frames, options);
      move(dock.hatch, { transform: [OPEN, SHUT] }, { delay: CLAP - 140, duration: 140, easing: FALL });
      // The machine takes the weight of each cassette.
      move(node, give(3), { delay: seated, duration: 100, easing: "ease-out", fill: "none" });
      cue(seated, () => play("seat"));
    });
    move(node, give(2), { delay: CLAP, duration: 110, easing: "ease-out", fill: "none" });
    cue(CLAP, () => play("door", 0, 1, "work"));
  }

  /** The item has left its old place: its cassette is taken out there. */
  function takeOut() {
    const away = () => node.setAttribute("data-moved", "");
    if (isCalm() || document.hidden) return away();
    move(source.hatch, { transform: [SHUT, OPEN, OPEN, SHUT], offset: [0, 0.22, 0.72, 1], easing: [OUT, "linear", FALL] }, { duration: 680 });
    move(source.node, departure(), { delay: 110, duration: 360, fill: "both" }).finished.then(away, away);
    cue(110, () => play("glide"));
    cue(680, () => play("door", 0, 1, "work"));
  }

  function paint(now) {
    const passed = Math.min((now - (before ?? now)) / 1000, 0.1);
    before = now;
    if (now >= loaded) shown = isCalm() ? goal : shown + (goal - shown) * (1 - Math.exp(-passed * 7));
    if (goal - shown < 0.001) shown = goal;
    const at = known ? shown : 0;
    if (at !== drawn) {
      drawn = at;
      for (const dock of docks) dock.wind(at);
      if (target) (blank.style.opacity = 1 - at), (written.style.opacity = at);
      filled.style.transform = `scaleX(${at})`;
      counter.roll(at * 100);
    }
    if (node.isConnected) frame = requestAnimationFrame(paint);
    else reel?.stop();
  }

  const rows = {};
  const show = (values) => {
    for (const [label, value] of Object.entries(values)) {
      if (value && !rows[label]) details.append((rows[label] = h("div", { class: LONG.has(label) && "long", "data-row": label }, h("dt", {}, label), h("dd"))));
      if (rows[label]) rows[label].hidden = !value;
      if (value && rows[label].lastChild.textContent !== value) rows[label].lastChild.textContent = value;
    }
  };

  return {
    node,
    /** Call it once the deck is on the page. With `scene`, the cassettes are put in first. */
    start(scene) {
      const plays = scene && !isCalm() && !document.hidden;
      if (plays) {
        load();
        loaded = performance.now() + REELS;
      } else node.setAttribute("data-plain", "");
      cancelAnimationFrame(frame);
      before = undefined;
      frame = requestAnimationFrame(paint);
      reel = motor(kind, plays ? REELS / 1000 : 0);
      const turn = () => {
        node.setAttribute("data-running", "");
        for (const dock of docks) dock.run(true);
      };
      if (plays) cue(REELS, turn);
      else turn();
    },
    /** `done` and `total` in bytes; `part` is the file it is at, `files` of `allFiles` are finished. */
    update({ done = 0, total = 0, part, files, allFiles }) {
      const now = performance.now();
      known = total > 0;
      goal = known ? Math.min(done / total, 1) : 0;
      if (last && now > last.now && done > last.done) {
        const current = ((done - last.done) * 1000) / (now - last.now);
        speed = speed ? speed * 0.7 + current * 0.3 : current;
      }
      last = { now, done };
      bays.toggleAttribute("data-unknown", !known);
      if (known) bays.setAttribute("aria-valuenow", Math.floor(goal * 100));
      show({
        Now: allFiles > 1 && part && nameOf(part),
        Done: known ? `${amount(done)} of ${amount(total)}` : amount(done),
        Speed: speed && `${amount(speed)}/s`,
        Left: known && speed && goal < 1 && duration((total - done) / speed),
        Files: allFiles > 1 && `${files} of ${allFiles}`,
        Items: batch?.of > 1 && `${batch.at} of ${batch.of}`,
      });
    },
    /** Says something in place of the title for a while. Without words, the title is back. */
    say(words) {
      heading.textContent = words ?? title;
      reel?.rest(Boolean(words));
    },
    /** After `finish`: the new cassette is taken out and put on the shelf, into the rows of `paths`. */
    async handOver(paths, rowOf) {
      await ready;
      if (!node.isConnected || node.inert || isCalm() || document.hidden) return;
      move(target.hatch, { transform: [SHUT, OPEN, OPEN, SHUT], offset: [0, 0.24, 0.7, 1], easing: [OUT, "linear", FALL] }, { duration: 640 });
      cue(640, () => play("door", 0, 1, "work"));
      const clear = ({ left, right, top, bottom }) => {
        const own = node.getBoundingClientRect();
        if (own.left < right && own.right > left && own.top < bottom && own.bottom > top) gone(node, SINK);
      };
      await pause(130); // The door is out of the way.
      if (node.isConnected) await shelve({ cassette: target.node, item, paths, rowOf, clear });
    },
    /** Winds to the end, says so, and leaves. */
    finish(words, { total, files, took, to: place = to } = {}) {
      known = true;
      goal = 1;
      setTimeout(() => {
        reel?.stop(true);
        node.removeAttribute("data-running");
        for (const dock of docks) dock.run(false);
        if (leaves && target && node.isConnected) takeOut();
        wound();
      }, Math.max(loaded - performance.now(), 0) + 650);
      heading.textContent = heading.title = words;
      bays.removeAttribute("data-unknown");
      bays.setAttribute("aria-valuenow", 100);
      node.querySelector(".halt")?.remove();
      foot.append(key("Close", () => gone(node, SINK), { class: "halt" }));
      ends.write(from, place);
      details.replaceChildren();
      for (const label in rows) delete rows[label];
      show({ Done: total && amount(total), Took: took !== undefined && duration(took / 1000), Files: files > 1 && `${files}`, Items: batch?.of > 1 && `${batch.at} of ${batch.of}` });
      // Long enough to read both paths, unless the next item is waiting. It stays while someone points at it.
      const leave = () => (matchMedia("(hover: hover)").matches && node.matches(":hover") ? setTimeout(leave, 1000) : gone(node, SINK));
      // It lies over the list, so the next press elsewhere puts it away.
      const elsewhere = (event) => {
        if (node.isConnected && !node.contains(event.target)) gone(node, SINK), wound();
        if (!node.isConnected) removeEventListener("pointerdown", elsewhere);
      };
      addEventListener("pointerdown", elsewhere);
      setTimeout(leave, batch && batch.at < batch.of ? 700 : innerWidth < 720 ? 3500 : 6000); // On a phone it covers half the list.
    },
  };
}
