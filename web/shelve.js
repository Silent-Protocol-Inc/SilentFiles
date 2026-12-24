// What was uploaded is put on the shelf: its cassette is lifted out of the deck, carried to the list, turned on its edge
// and pushed into the slot that waits there. From then on it is a row like the others.
import { edgeOf, lookOf, picture } from "./cassette.js";
import { cue, h } from "./dom.js";
import { play } from "./sound.js";
import { FALL } from "./walkman.js";

const WHOLE = 1180; // Milliseconds from the deck to the shelf
const PUSH = 0.84; // The part of it at which the cassette stands in front of its slot
const PULL = 60; // Pixels it stands out before it is pushed in
const STEPS = 48;
const EDGE = 30 / 104;

/** Paths whose place in the list stays a dark slot until their cassette is there. */
export const arriving = new Set();
/** Shows the rows of `paths` as they are, whatever happened to the scene. */
export function letShow(paths, rowOf) {
  for (const path of paths) {
    arriving.delete(path);
    rowOf(path)?.removeAttribute("data-awaited");
  }
}

const part = (t, from, to) => Math.min(1, Math.max(0, (t - from) / (to - from)));
/** From rest to rest without a jerk, like a hand */
const hand = (t) => t ** 3 * (10 - 15 * t + 6 * t * t);
const middle = ({ left, top, width, height }) => [left + width / 2, top + height / 2];

/** The row comes in from where its cassette stood, and its spine lights up. */
function slideIn(row, distance, duration) {
  const cells = [...row.querySelectorAll("td:not(.pick)")];
  const tile = row.closest(".tiles");
  const frames = tile ? { opacity: [0, 1] } : { transform: [`translateX(${distance}px)`, "translateX(-3px)", "none"], offset: [0, 0.72, 1], easing: [FALL, "ease-out"] };
  const moves = cells.map((cell) => cell.animate(frames, { duration: duration / 0.72, fill: "backwards" }));
  moves[0]?.finished.then(
    () => {
      row.removeAttribute("data-awaited");
      row.setAttribute("data-landed", "");
      cue(row, 700, () => row.removeAttribute("data-landed"));
    },
    () => {},
  );
}

/**
 * Carries `cassette`, which belongs to `item`, to its row. `paths` came with it and follow into their own slots. `rowOf(path)`
 * finds a row, and `clear(box)` is told where on the screen it goes in, so that nothing lies over that place. A press
 * anywhere ends the scene.
 */
export async function shelve({ cassette, item, paths, rowOf, clear }) {
  const [first, ...others] = paths;
  const row = rowOf(first);
  const sheet = document.querySelector("main.sheet").getBoundingClientRect();
  const from = cassette.getBoundingClientRect();
  const to = row?.getBoundingClientRect();
  const tile = row?.closest(".tiles");
  // A row that is scrolled out of view takes the cassette in behind the edge of the list.
  const above = to && to.top < sheet.top;
  const seen = to && !above && to.bottom < Math.min(sheet.bottom, innerHeight);
  const size = tile ? Math.min(1.1, (to.width * 0.62) / from.width) : Math.min(1.15, ((to?.height ?? 52) * 0.9) / (from.width * EDGE));
  const [x, y] = middle(from);
  const goal = tile
    ? [to.left + to.width / 2, to.top + to.height * 0.45]
    : [(to?.left ?? sheet.left + 16) + 14 + (from.width * size) / 2, seen ? to.top + to.height / 2 : above ? sheet.top + 8 : Math.min(sheet.bottom, innerHeight) - 8];
  const [dx, dy] = [goal[0] - x, goal[1] - y];

  const face = cassette.cloneNode(true);
  face.removeAttribute("style");
  face.style.cssText = `--round: ${cassette.style.getPropertyValue("--round")}`;
  const box = h("div", { class: "solid" }, face, h("div", { class: "side" }, picture(edgeOf(lookOf(item)), "edge", "0 0 104 30")));
  const layer = h("div", { class: "handed", "aria-hidden": "true" }, box);
  layer.style.cssText = `left: ${from.left}px; top: ${from.top}px; --tape: ${from.width}px`;

  const flight = [];
  const turn = [];
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    const way = hand(part(t, 0.14, 0.77));
    const high = Math.sin(Math.PI * part(t, 0, 0.8)); // It is lifted, carried in a bow, and set down.
    const pushed = part(t, PUSH, 1) ** 2;
    const left = dx * way + (tile ? 0 : PULL * (way - pushed));
    const down = dy * way - from.height * 0.55 * high - (tile ? 26 * (way - pushed) : 0);
    flight.push({ transform: `translate(${left}px, ${down}px) rotate(${-6 * Math.sin(2 * Math.PI * part(t, 0, 0.8))}deg) scale(${1 + (size - 1) * way + 0.14 * high})` });
    const over = tile ? 0 : hand(part(t, 0.4, 0.78));
    turn.push({ transform: `translateZ(${-(from.width * EDGE * (1 - over) + from.height * over) / 2}px) rotateX(${-90 * over}deg)` });
  }
  document.body.append(layer);
  cassette.style.visibility = "hidden";
  const options = { duration: WHOLE, fill: "both" };
  const moves = [layer.animate(flight, options), box.animate(turn, options), layer.animate({ opacity: [1, 1, 0], offset: [0, 0.9, 1] }, options)];
  const scale = size * 1.1;
  const cues = [
    cue(layer, 40, () => play("glide")),
    cue(layer, 330, () => clear({ left: goal[0] - (from.width * scale) / 2, right: goal[0] + (from.width * scale) / 2 + PULL, top: goal[1] - 40, bottom: goal[1] + 40 })),
    cue(layer, WHOLE * PUSH, () => rowOf(first) && slideIn(rowOf(first), PULL, WHOLE * (1 - PUSH))),
    cue(layer, WHOLE - 20, () => play("seat")),
  ];
  const hurry = () => {
    for (const stop of cues) stop();
    for (const move of moves) move.cancel();
  };
  addEventListener("pointerdown", hurry, { once: true, capture: true });
  try {
    await moves[0].finished;
    // The others were right behind it.
    for (const path of others.slice(0, 8)) {
      const next = rowOf(path);
      if (!next) continue;
      slideIn(next, 28, 130);
      play("slot", 0, 1, "work");
      await new Promise((done) => setTimeout(done, 75));
    }
  } catch {
    // Someone was in a hurry.
  } finally {
    removeEventListener("pointerdown", hurry, { capture: true });
    layer.remove();
  }
  // The last rows finish their way.
  await new Promise((done) => setTimeout(done, 280));
}
