// The machine that searches: a display with a prompt and a block for a cursor, a row of lamps, and a key. And how the list
// below it closes up around what was found.
import { h, iconKey, isCalm, key } from "./dom.js";
import { picker } from "./settings.js";
import { play } from "./sound.js";
import { popUp } from "./ui.js";

/** Kept until the page is left: whether all files are searched, or only the open folder. */
let everywhere = true;
const LAMPS = 14;

/**
 * `look(now)` is called when the words or the place change, with `now` when the owner asked for it and does not type on.
 * `choice` offers all files next to this folder, `hint` is what can be asked. `filters` are the ones it can search for,
 * by name with a title and options. Returns the machine and what sets its lamp.
 */
export function createFinder(look, { choice, place, hint, filters }) {
  const words = h("span");
  const block = h("i");
  const echo = h("span", { class: "echo", "aria-hidden": "true" }, words, block);
  const status = h("span", { class: "says", role: "status" }, "Ready");
  let quiet = false; // Whether the next focus has no sound of its own
  const label = () => (choice && everywhere) || place === "" ? "Search all files" : "Search this folder";
  const input = h("input", { type: "search", class: "search", placeholder: hint, "aria-label": label(), enterkeyhint: "search", autocapitalize: "none", autocomplete: "off", spellcheck: false });

  /** Puts the block where the next letter goes. Without the keyboard it stands behind the words. */
  const follow = () => {
    const typing = document.activeElement === input;
    words.textContent = typing ? input.value.slice(0, input.selectionStart) : input.value || input.placeholder;
    // At the end of a long question it stays in sight, before the cross that clears.
    const end = input.clientWidth - (input.value ? 36 : 12);
    block.style.transform = `translateX(${Math.max(0, Math.min(words.offsetWidth - input.scrollLeft, end))}px)`;
  };
  const go = () => {
    if (!input.value.trim() && !active().length) {
      quiet = document.activeElement !== input;
      return input.focus();
    }
    if (matchMedia("(pointer: coarse)").matches) input.blur(); // The keyboard would lie over what is found.
    look(true);
  };
  let length = 0;
  input.addEventListener("input", ({ inputType = "" }) => {
    const now = input.value.length;
    if (!now && length > 1) play("wipe");
    else play("letter", 0, inputType.startsWith("delete") ? 0.65 : 1);
    length = now;
    follow();
    look();
  });
  input.addEventListener("focus", () => {
    if (!quiet) play("awake");
    quiet = false;
  });
  // Coming back to the window is no press.
  input.addEventListener("blur", () => (quiet = document.activeElement === input));
  for (const type of ["focus", "blur", "select", "keyup", "pointerup", "scroll", "selectionchange"]) input.addEventListener(type, () => requestAnimationFrame(follow));
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    play("lookup");
    go();
  });
  const wanted = {}; // The chosen option of every filter
  const active = () => Object.keys(filters).filter((name) => wanted[name]);
  const only = (name, value) => {
    wanted[name] = value;
    mark();
    look(true);
  };
  const narrow = h("button", { type: "button", class: "narrow", "aria-haspopup": "dialog", onclick: () => ask() });
  const mark = () => {
    const count = active().length;
    narrow.toggleAttribute("data-on", count > 0);
    narrow.textContent = count ? `Filter ${count}` : "Filter";
    narrow.setAttribute("aria-label", count ? `Filter the search, ${count} on` : "Filter the search");
  };
  mark();
  function ask() {
    const pickers = Object.entries(filters).map(([name, [title, options]]) => picker(title, wanted[name] ?? "", options, (value) => only(name, value)));
    const all = key("Search for everything", () => {
      for (const name of active()) delete wanted[name];
      for (const one of pickers) one.querySelector("select").value = "";
      mark();
      look(true);
    });
    popUp(narrow, "panel", h("p", { class: "hint" }, "Search only for files like this. Without a word, it lists all of them."), h("div", { class: "pickers" }, pickers), h("div", { class: "actions" }, all));
  }

  const scope = (all, text) =>
    h("label", {}, h("input", {
      type: "radio",
      name: "scope",
      checked: everywhere === all,
      onchange() {
        everywhere = all;
        input.setAttribute("aria-label", label());
        follow();
        if (input.value.trim() || active().length) look(true);
      },
    }), h("span", {}, text));

  const node = h(
    "div",
    { class: "finder", role: "search", "data-state": "ready", onfocusin: () => unfold(true) },
    choice ? h("fieldset", { class: "scope" }, h("legend", { class: "hidden" }, "Where to search"), scope(true, "All files"), scope(false, "This folder")) : h("span", { class: "scope" }, "File search"),
    narrow,
    h("span", { class: "lamps", "aria-hidden": "true" }, Array.from({ length: LAMPS }, (_, at) => h("i", { style: `--at: ${at}` }))),
    h("span", { class: "lookup", onclick: () => input.focus() }, status, h("span", { class: "prompt", "aria-hidden": "true" }, ">"), h("span", { class: "line" }, input, echo)),
    iconKey("find", "Find", go, { class: "primary", "data-sound": "lookup" }),
  );
  queueMicrotask(() => requestAnimationFrame(follow));

  /** At rest it is one line. It opens when it is used, and closes at the next press elsewhere if nothing is asked. */
  function unfold(on) {
    if (node.hasAttribute("data-open") === on) return;
    const others = [...node.querySelectorAll(".lookup, .key"), ...document.querySelectorAll(".sheet .tools, .sheet .rows")];
    const before = others.map((one) => one.getBoundingClientRect());
    node.toggleAttribute("data-open", on);
    for (const type of ["pointerdown", "focusin"]) (on ? addEventListener : removeEventListener)(type, away, true);
    follow();
    if (isCalm()) return;
    others.forEach((one, i) => {
      const now = one.getBoundingClientRect();
      const [x, y] = [before[i].left - now.left, before[i].top - now.top];
      if (x || y) one.animate({ transform: [`translate(${x}px, ${y}px)`, "none"] }, { duration: 180, easing: "cubic-bezier(.2, .8, .2, 1)" });
    });
    if (on) for (const one of node.querySelectorAll(".scope, .narrow, .lamps")) one.animate({ opacity: [0, 1], transform: ["translateY(-.5rem)", "none"] }, { duration: 180, easing: "cubic-bezier(.2, .8, .2, 1)" });
  }
  function away({ target }) {
    if (!node.isConnected) return [ "pointerdown", "focusin" ].forEach((type) => removeEventListener(type, away, true));
    if (node.contains(target) || target.closest?.(".pop") || input.value || active().length || node.dataset.state !== "ready") return;
    // A press lands where it was aimed at: the list moves only once it is over.
    setTimeout(() => node.contains(document.activeElement) || unfold(false), 180);
  }
  return {
    node,
    input,
    /** The place to search in, as a path */
    from: () => (choice && everywhere ? "" : place),
    /** The filters that are on, with their options; `only` sets one, or takes it off with "" */
    wanted,
    active,
    only,
    /** `state`: ready, busy, found or none */
    show(state, text) {
      node.dataset.state = state;
      if (state !== "ready") unfold(true);
      if (status.textContent !== text) status.textContent = text;
    },
  };
}

const SWEEP = 220; // How long the beam takes from the first row to the last that is in sight
/**
 * Draws a new list so that the eye can follow it: a beam runs down the rows, those that are not in `keeps` go out as it
 * passes, and the others close up. `stays()` says whether this is still the newest search; if not, nothing is drawn.
 */
export async function sift(body, keeps, draw, stays = () => true) {
  const sheet = body.closest(".sheet");
  const inSight = () => {
    const { top, bottom } = sheet.getBoundingClientRect();
    return [...body.querySelectorAll("tr[data-path]")].slice(0, 200).map((row) => [row, row.getBoundingClientRect()]).filter(([, box]) => box.bottom > top && box.top < bottom);
  };
  if (!sheet || isCalm() || document.hidden) return draw();
  const before = inSight();
  const leaving = before.filter(([row]) => keeps && !keeps.has(row.dataset.path));
  if (leaving.length) {
    const [first, last] = [before[0][1].top, before.at(-1)[1].bottom];
    const beam = h("i", { class: "beam", "aria-hidden": "true" });
    body.append(beam);
    const from = first - body.getBoundingClientRect().top;
    beam.animate([{ transform: `translateY(${from}px)`, opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.88 }, { transform: `translateY(${from + last - first}px)`, opacity: 0 }], { duration: SWEEP + 40, fill: "both" });
    for (const [row, box] of leaving) {
      row.animate({ opacity: [1, 0], transform: ["none", "scale(.985)"] }, { duration: 110, delay: ((box.top - first) / Math.max(1, last - first)) * SWEEP * 0.7, easing: "ease-out", fill: "forwards" });
    }
    await new Promise((done) => setTimeout(done, SWEEP + 40));
    beam.remove();
    if (!stays()) return;
  }
  const places = new Map(before.map(([row, box]) => [row.dataset.path, box]));
  draw();
  let fresh = 0;
  for (const [row, box] of inSight()) {
    const old = places.get(row.dataset.path);
    if (old && Math.abs(old.top - box.top) + Math.abs(old.left - box.left) < 1) continue;
    if (old) row.animate({ transform: [`translate(${old.left - box.left}px, ${old.top - box.top}px)`, "none"] }, { duration: 300, easing: "cubic-bezier(.16, 1, .3, 1)" });
    else row.animate({ opacity: [0, 1], transform: ["translateY(12px)", "none"] }, { duration: 240, delay: Math.min(fresh++, 8) * 18, easing: "cubic-bezier(.16, 1, .3, 1)", fill: "backwards" });
  }
}
