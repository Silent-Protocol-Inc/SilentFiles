// The tape rack under the television: pinned items, files opened lately and the space that is left.
import { cue, h, icon, iconButton, isCalm } from "./dom.js";
import { edgeOf, lookOf, picture } from "./cassette.js";
import { typeOf } from "./files.js";
import { play } from "./sound.js";
import { call, nameOf, parentOf, titleOf, urlOf } from "./server.js";

const KEY = "silentfiles-rack";
const RECENT = 30;
const GLIDE = { duration: 280, easing: "cubic-bezier(.2, .9, .25, 1)" };
const units = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
let kept = { pins: [], recent: [] };
const read = () => {
  try {
    kept = { ...kept, ...JSON.parse(localStorage.getItem(KEY)) };
  } catch {
    // Without storage the rack lasts until the page closes.
  }
};
read();
addEventListener("storage", (event) => event.key === KEY && (read(), draw()));

function keep(values) {
  kept = { ...kept, ...values };
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    // See above.
  }
  draw();
}

export const isPinned = (path) => kept.pins.some((item) => item.path === path);
export function pin(item) {
  const off = isPinned(item.path);
  keep({ pins: off ? kept.pins.filter(({ path }) => path !== item.path) : [...kept.pins, { path: item.path, dir: Boolean(item.dir) }] });
  // Only what the owner does is heard, and only where the rack is seen. The history changes in silence.
  if (rack.offsetWidth && !isCalm()) off ? play("push") : cue(rack, GLIDE.duration, () => play("rackSeat"));
}
export function opened(path) {
  if (kept.recent[0]?.path !== path) keep({ recent: [{ path }, ...kept.recent.filter((item) => item.path !== path)].slice(0, RECENT) });
}

/** Follows an item that moved. Without `to` it is gone. */
export function moved(from, to) {
  const follow = (items) =>
    items.flatMap((item) => {
      if (item.path !== from && !item.path.startsWith(`${from}/`)) return [item];
      return to === undefined ? [] : [{ ...item, path: to + item.path.slice(from.length) }];
    });
  const next = { pins: follow(kept.pins), recent: follow(kept.recent) };
  if (JSON.stringify(next) !== JSON.stringify({ pins: kept.pins, recent: kept.recent })) keep(next);
}

function tape({ path, dir }, pinned) {
  const type = typeOf(nameOf(path), dir);
  const where = titleOf(parentOf(path));
  return h(
    "li",
    {},
    h("a", { class: "tape", href: urlOf(path), "data-path": path, title: path, style: `--tape: ${type.color}` }, h("b", { "aria-hidden": "true" }, type.label), h("span", {}, nameOf(path)), h("small", {}, where), picture(edgeOf(lookOf(path)), "edge", "0 0 104 30")),
    pinned && iconButton("close", `Unpin ${nameOf(path)}`, () => pin({ path })),
  );
}

const lists = h("div", { class: "tapes" });
const space = h("p", { class: "space", hidden: true });
/** The same reading for the machine with the files, where the screen has no room for the rack. */
export const gauge = h("p", { class: "space", hidden: true });
const rack = h("nav", { class: "rack", "aria-label": "Tape rack" }, lists, space);

function draw() {
  const recent = kept.recent.filter((item) => !isPinned(item.path));
  const group = (title, items, pinned) => items.length > 0 && [h("h2", {}, h("span", {}, title)), h("ul", {}, items.map((item) => tape(item, pinned)))];
  const none = h("p", { class: "hint" }, "Files you open wait here. To keep one, choose Pin to the rack in its menu.");
  const places = new Map([...lists.querySelectorAll(".tape")].map((node) => [node.dataset.path, node.parentNode.offsetTop]));
  lists.replaceChildren(...[group("Pinned", kept.pins, true), group("Opened lately", recent), !kept.pins.length && !recent.length && none].flat().filter(Boolean));
  if (!places.size || isCalm()) return;
  // Cassettes glide to their new slots, and a new one slides in from the side.
  for (const node of [...lists.querySelectorAll(".tape")].slice(0, 12)) {
    const item = node.parentNode;
    const before = places.get(node.dataset.path);
    if (before === undefined) item.animate({ opacity: [0, 1], transform: ["translateX(3rem)", "none"] }, GLIDE);
    else if (before !== item.offsetTop) item.animate({ transform: [`translateY(${before - item.offsetTop}px)`, "none"] }, GLIDE);
  }
}

const amount = (bytes) => {
  const names = ["MB", "GB", "TB"];
  let at = 0;
  for (bytes /= 1e6; bytes >= 1000 && at < 2; at++) bytes /= 1000;
  return `${units.format(bytes)} ${names[at]}`;
};

async function measure() {
  try {
    const { free, total } = await (await call("GET", "/api/space")).json();
    for (const node of [space, gauge]) {
      node.replaceChildren(h("span", {}, `${amount(free)} free`), h("span", {}, `of ${amount(total)}`), h("meter", { min: "0", max: total, high: total * 0.9, value: total - free, "aria-label": "Used space" }));
      node.hidden = !total;
    }
  } catch {
    space.hidden = gauge.hidden = true;
  }
}

export function rackUnderTelevision() {
  draw();
  measure();
  return rack;
}
