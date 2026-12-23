// The tape deck: shows long work as tape that winds from one reel to the other while the file travels along it.
import { h, plain } from "./dom.js";
import { fileIcon } from "./files.js";
import { nameOf } from "./server.js";

const SVG = "http://www.w3.org/2000/svg";
const EMPTY = 15;
const FULL = 37;
const REELS = [48, 272];
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

export function amount(bytes) {
  const names = ["B", "kB", "MB", "GB", "TB"];
  let at = 0;
  for (; bytes >= 1000 && at < 4; at++) bytes /= 1000;
  return `${number.format(at ? bytes : Math.round(bytes))} ${names[at]}`;
}

function duration(seconds) {
  if (seconds < 1) return "under 1 s";
  if (seconds < 60) return `${Math.ceil(seconds)} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
  return `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min`;
}

const draw = (tag, attributes, ...children) => {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
};

function reel(x) {
  const tape = draw("circle", { r: FULL, class: "wound" });
  const hub = draw(
    "g",
    {},
    draw("circle", { r: 13, class: "hub" }),
    ...[0, 120, 240].map((turn) => draw("path", { d: "M-2-11.500h4v7h-4z", class: "tooth", transform: `rotate(${turn})` })),
    draw("circle", { r: 3.5, class: "tooth" }),
  );
  return { tape, hub, turn: 0, node: draw("g", { transform: `translate(${x} 44)` }, draw("circle", { r: FULL + 3, class: "well" }), tape, hub) };
}

/**
 * `title` says what happens, `from` and `to` name the folders, `batch` is `{ at, of }` when several items go one after
 * another. `stop` stops the work.
 */
export function createDeck({ title, name, from, to, batch, stop }) {
  const [left, right] = REELS.map(reel);
  const path = draw("path", { class: "strand" });
  const icon = h("div", { class: "traveller" }, fileIcon(name));
  const percent = h("b");
  const heading = h("strong", {}, title);
  const details = h("dl");
  const gauge = h("div", { class: "gauge" }, h("i"));
  const node = h(
    "div",
    { class: "winder", role: "group", "aria-label": title },
    h("div", { class: "reels", role: "progressbar", "aria-label": title, "aria-valuemin": "0", "aria-valuemax": "100" }, draw("svg", { viewBox: "0 0 320 96", "aria-hidden": "true" }, path, left.node, right.node), gauge, icon),
    h("div", { class: "readout" }, heading, percent, details),
    stop && plain("Stop", stop, { class: "stop" }),
  );
  let goal = 0;
  let shown = 0;
  let known = false;
  let speed = 0;
  let last;
  let frame;
  let before;

  function paint(now) {
    const passed = Math.min((now - (before ?? now)) / 1000, 0.1);
    before = now;
    shown = calm.matches ? goal : shown + (goal - shown) * (1 - Math.exp(-passed * 7));
    if (goal - shown < 0.001) shown = goal;
    const at = known ? shown : 0.5;
    const radius = (part) => Math.sqrt(EMPTY ** 2 + part * (FULL ** 2 - EMPTY ** 2));
    const pace = goal === 1 && shown === 1 ? 0 : 150;
    for (const [side, r] of [[left, radius(1 - at)], [right, radius(at)]]) {
      side.tape.setAttribute("transform", `scale(${r / FULL})`);
      if (!calm.matches) side.hub.setAttribute("transform", `rotate(${(side.turn = (side.turn - ((passed * pace) / r) * 57.3) % 360)})`);
      side.r = r;
    }
    path.setAttribute("d", `M${REELS[0]} ${44 + left.r}L120 88H200L${REELS[1]} ${44 + right.r}`);
    node.style.setProperty("--done", at);
    if (node.isConnected) frame = requestAnimationFrame(paint);
  }

  const show = (values) =>
    details.replaceChildren(...Object.entries(values).flatMap(([label, value]) => (value ? [h("div", {}, h("dt", {}, label), h("dd", { title: value }, value))] : [])));

  return {
    node,
    start() {
      cancelAnimationFrame(frame);
      before = undefined;
      frame = requestAnimationFrame(paint);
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
      if (part && nameOf(part) !== name) icon.replaceChildren(fileIcon((name = nameOf(part))));
      const whole = Math.floor(goal * 100);
      percent.textContent = known ? `${whole}%` : "";
      node.querySelector(".reels").toggleAttribute("data-unknown", !known);
      if (known) node.querySelector(".reels").setAttribute("aria-valuenow", whole);
      show({
        From: from,
        To: to,
        Now: allFiles > 1 && name,
        Done: known ? `${amount(done)} of ${amount(total)}` : amount(done),
        Speed: speed && `${amount(speed)}/s`,
        "Time left": known && speed && goal < 1 && duration((total - done) / speed),
        Files: allFiles > 1 && `${files} of ${allFiles}`,
        Items: batch?.of > 1 && `${batch.at} of ${batch.of}`,
      });
    },
    /** Winds to the end, says so, and leaves. */
    finish(words, { total, files, took } = {}) {
      known = true;
      goal = 1;
      heading.textContent = words;
      percent.textContent = "100%";
      node.querySelector(".reels").removeAttribute("data-unknown");
      node.querySelector(".reels").setAttribute("aria-valuenow", 100);
      node.querySelector(".stop")?.remove();
      show({ From: from, To: to, Done: total && amount(total), Took: took !== undefined && duration(took / 1000), Files: files > 1 && `${files}`, Items: batch?.of > 1 && `${batch.at} of ${batch.of}` });
      setTimeout(() => node.remove(), 1400);
    },
  };
}
