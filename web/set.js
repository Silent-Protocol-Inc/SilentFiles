// The size of the television. The screen decides which one stands there, until the key or the settings choose one.
import { canTransition, h, iconKey, transition } from "./dom.js";

const SIZES = { micro: "Micro", compact: "Compact", medium: "Medium", big: "Big", large: "Large" };
const ORDER = Object.keys(SIZES);
const KEY = "silentfiles-set";
const app = document.querySelector("#app");
const upright = matchMedia("(max-width: 62rem)"); // A tablet held upright: the rack stands beside the set.
const slim = matchMedia("(max-width: 62rem) and (max-height: 56rem)"); // No room for any of them: style.css lays out a slim one.
const forBig = matchMedia("(min-height: 41rem)");
const forLarge = matchMedia("(min-width: 84rem) and (min-height: 50rem)");
const low = matchMedia("(max-height: 45rem)");
const middle = matchMedia("(max-height: 57rem)");

let own; // What was chosen, whether it fits now or not
function read() {
  try {
    own = localStorage.getItem(KEY);
  } catch {
    // Without storage the choice lasts until the page is closed.
  }
}
read();

const fits = (size) => size !== "large" ? size !== "big" || (!upright.matches && forBig.matches) : !upright.matches && forLarge.matches;
const automatic = () => (upright.matches || low.matches ? "compact" : middle.matches ? "medium" : "big");
/** The chosen size, or the largest below it that fits */
const current = () => (slim.matches ? "slim" : ORDER.slice(0, ORDER.indexOf(own) + 1).findLast(fits) ?? automatic());
const next = () => {
  const sizes = ORDER.filter(fits);
  return sizes[(sizes.indexOf(current()) + 1) % sizes.length];
};

export const setKey = iconKey("television", "", () => choose(next()), { class: "set-key", "data-sound": "setAway" });
const note = h("p", { class: "set-note", role: "status" });

function place() {
  app.dataset.set = current();
  setKey.title = `Change to the ${next()} television`;
  setKey.setAttribute("aria-label", setKey.title);
  note.textContent = current() === "slim" ? "This window is too small for a television with a rack." : `On this screen: ${SIZES[current()].toLowerCase()}. A size without room here gives way to the next smaller one.`;
  for (const input of document.querySelectorAll("input[name=set]")) input.checked = input.value === (own ?? "auto");
}
for (const media of [upright, slim, forBig, forLarge, low, middle]) media.addEventListener("change", place);
place();
// Chosen in another pane or tab
addEventListener("storage", (event) => event.key === KEY && (read(), place()));

let swapping; // The latest change: an older one that ends must not undress it.
function choose(size) {
  const before = current();
  own = size;
  try {
    if (size) localStorage.setItem(KEY, size);
    else localStorage.removeItem(KEY);
  } catch {
    // See above.
  }
  if (current() === before || !canTransition() || !document.querySelector(".station .case")?.offsetWidth) return place();
  const root = document.documentElement;
  root.dataset.swap = ORDER.indexOf(current()) > ORDER.indexOf(before) ? "larger" : "smaller";
  dispatchEvent(new Event("set-swap"));
  const change = transition(place);
  swapping = change;
  change.finished.finally(() => swapping === change && delete root.dataset.swap);
}

export const sizeChoices = () => [
  h(
    "fieldset",
    { class: "segments" },
    h("legend", {}, "Television size"),
    [["auto", "Automatic"], ...Object.entries(SIZES)].map(([value, label]) =>
      h("label", { class: "choice" }, h("input", { type: "radio", name: "set", value, checked: value === (own ?? "auto"), onchange: () => choose(value === "auto" ? null : value) }), h("span", { class: "name" }, label)),
    ),
  ),
  note,
];
