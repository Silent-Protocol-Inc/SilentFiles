// The sign-in page: one shelf with two video tapes and a television on its recorder. The lower tape is the key. It is
// pulled out while the server checks who is there, goes into the recorder when the answer is yes, and back when it is no.
import { signInForm } from "./account.js";
import { h, icon, isCalm, canTransition, transition } from "./dom.js";
import * as programs from "./programs.js";
import { play } from "./sound.js";

const EASE = "cubic-bezier(.16, 1, .3, 1)";
const FALL = "cubic-bezier(.5, 0, .9, .6)";
const OUT = "translateX(1.1em)";

/** `known` holds the ways to sign in, from `signInWays`. `enter` runs once the session is there. It gets a promise for the moment when the tape is in the recorder. */
export function createDoor({ glass, cabinet, tube, known, enter }) {
  const upper = h("span", { class: "video" }, h("b", {}, "Silent"));
  const tape = h("span", { class: "video lime" }, h("b", {}, icon("mark"), "Files"));
  const name = h("h1", { "aria-label": "SilentFiles" }, upper, tape);
  const set = h("div", { class: "case" }, glass, h("div", { class: "base", "aria-hidden": "true" }, h("i", { class: "vent" }), h("i", { class: "power" })));

  let asked = 0; // Only the newest picture is shown, whichever is ready first.
  const show = async (picture, how = "show") => {
    const turn = ++asked;
    const ready = await picture;
    if (turn !== asked || !node.isConnected) return;
    if (how === "show" && turn > 1) play("channel");
    tube[how](ready);
  };

  let out = false;
  function slide(next, sound = "vhsOut") {
    if (out === next) return;
    out = next;
    const from = getComputedStyle(tape).transform;
    tape.style.transform = out ? OUT : "";
    if (isCalm()) return;
    tape.animate({ transform: [from, out ? OUT : "none"] }, { duration: out ? 200 : 260, easing: EASE });
    play(sound);
  }

  /** Into the recorder, at its own size: off the pile, across to the slot, in, and the flap falls shut behind it. */
  async function insert() {
    node.classList.add("playing");
    if (isCalm()) return;
    const slot = form.querySelector(".slot");
    const flap = slot.querySelector(".flap");
    const inside = tape.cloneNode(true);
    inside.style.transform = "";
    slot.insertBefore(inside, flap);
    const [here, there] = [tape.getBoundingClientRect(), inside.getBoundingClientRect()];
    const from = new DOMMatrix(getComputedStyle(tape).transform);
    const at = `translate(${from.e + there.left - here.left}px, ${from.f + there.top - here.top}px)`;
    const [fly, enter, shut] = [420, 560, 680];
    name.style.zIndex = 3;
    // It is carried in front of the machine, a little closer to the eye, and set against the opening.
    tape.animate({ transform: [from.toString(), at] }, { duration: fly, easing: "cubic-bezier(.5, 0, .15, 1)", fill: "forwards" });
    tape.animate({ scale: [1, 1.07, 1], translate: ["0 0", "0 -1.25rem", "0 0"] }, { duration: fly, easing: "ease-in-out" });
    tape.animate({ opacity: [1, 1] }, { duration: fly }).finished.then(() => (tape.style.visibility = "hidden"), () => {});
    // From there on the tape in the slot takes over: it recedes into the dark.
    inside.animate(
      [
        { transform: "none", opacity: 0 },
        { offset: fly / shut, transform: "none", opacity: 0 },
        { offset: fly / shut, transform: "none", opacity: 1, easing: "cubic-bezier(.4, 0, .6, 1)" },
        { transform: "scale(.86)", opacity: 0.12 },
      ],
      { duration: shut, fill: "forwards" },
    );
    flap.animate(
      [
        { transform: "none", easing: EASE },
        { offset: 0.35, transform: "rotateX(-88deg)" },
        { offset: enter / shut, transform: "rotateX(-88deg)", easing: FALL },
        { transform: "none" },
      ],
      { duration: shut },
    );
    // Nothing holds the upper tape any more.
    const drop = `translateY(${tape.offsetTop - upper.offsetTop}px)`;
    upper.style.transform = drop;
    upper.animate(
      [
        { transform: "none", easing: FALL },
        { offset: 0.66, transform: drop, easing: "ease-out" },
        { offset: 0.83, transform: `${drop} translateY(-4px)`, easing: "ease-in" },
        { transform: drop },
      ],
      { delay: 190, duration: 300, fill: "backwards" },
    );
    play("vhsIn"); // Has the contact, the way in and the flap at the times above.
    await new Promise((done) => setTimeout(done, shut));
    play("thread");
  }

  const form = signInForm({
    known,
    done: () => enter(insert()),
    checking: () => slide(true),
    refused({ stay = false } = {}) {
      if (!stay) slide(false, "vhsBack");
      void show(programs.testCard(true));
    },
    waitForPasskey: () => void show(programs.passkey()),
    showCode: (code, how) => void show(programs.code(code), how),
    /** The next step comes in from the right, the one before from the left. The machine grows or shrinks to its form. */
    step(build, forward) {
      const moving = [set, name];
      const tops = moving.map((part) => part.getBoundingClientRect().top);
      build();
      if (!forward) slide(false), void show(programs.testCard());
      if (isCalm()) return;
      moving.forEach((part, i) => {
        const by = tops[i] - part.getBoundingClientRect().top;
        if (by) part.animate({ transform: [`translateY(${by}px)`, "none"] }, { duration: 320, easing: EASE });
      });
      const parts = form.querySelectorAll(":scope > :not(.display), .buttons > *");
      parts.forEach((part) => part.animate({ transform: [`translateX(${forward ? 2 : -2}rem)`, "none"], opacity: [0, 1] }, { duration: 300, easing: EASE }));
    },
  });

  cabinet.replaceChildren(set, h("div", { class: "recorder" }, form));
  const shelf = h("div", { class: "ledge" }, h("p", { class: "card" }, location.host));
  const node = h("main", { class: "door" }, h("div", { class: "bench" }, h("div", { class: "sleeve", "aria-hidden": "true" }, icon("mark")), name, cabinet), shelf);
  void show(programs.testCard());
  return { node, focus: () => form.querySelector("input:not([hidden])")?.focus() };
}

/** From 0 at `from` to 1 at `to`, and no further in either direction */
const between = (at, from, to) => Math.min(1, Math.max(0, (at - from) / (to - from)));

// The flight into the screen, in milliseconds
const INSIDE = 660; // Nothing of the television is left in view.
const BLACK = 730; // The tube is dark.
const SPARK = 820; // A white line shoots out sideways from the middle.
const OPEN = 910; // It tears open, with the new page behind it.
const CLEAR = 1240; // From here on the scan lines fade.
const DONE = 1700;
/** How far the picture is torn sideways, as a part of its width, and until when */
const TEARS = [[SPARK, 0], [850, 0.05], [880, -0.03], [OPEN, 0.015], [940, -0.03], [975, 0.02], [1010, -0.01], [1130, 0], [1160, 0.006]];
const tear = (at) => TEARS.find(([until]) => at < until)?.[1] ?? 0;
/** How high the white stands while it tears open: in jerks, as a tube finds its picture */
const HEIGHTS = [[OPEN, 0.006], [935, 0.16], [960, 0.09], [990, 0.55]];
const height = (at) => HEIGHTS.find(([until]) => at < until)?.[1] ?? 1;

/**
 * Flies into the screen of the television until its frame is out of view. Then the tube switches on: black, a white line
 * that tears open, and the new page, put in place by `draw`, behind scan lines that clear. There is one flash.
 */
export async function dive(screen, draw) {
  if (!screen.offsetWidth) return draw();
  const { left, top, width, height: tall } = screen.getBoundingClientRect();
  const [w, high] = [innerWidth, innerHeight];
  // The glass is rounded and has a dark rim, so only its middle may fill the view.
  const zoom = Math.max(w / width, high / tall) / 0.66;
  const [x, y] = [left + width / 2, top + tall / 2];
  await switchTube("dive", DONE, draw, (at) => {
    // It pulls harder and harder, and is still moving when the tube goes dark.
    const scale = zoom ** (Math.min(at / INSIDE, 1) ** 2.1 + 0.1 * between(at, INSIDE, BLACK));
    const way = Math.min(1, (scale - 1) / (zoom - 1));
    const [cx, cy] = [x + way * (w / 2 - x), y + way * (high / 2 - y)];
    const open = height(at);
    const wide = 1 - (1 - between(at, SPARK, OPEN - 20)) ** 3;
    // The page settles from slightly too large. The white layer stays on it as glare for a moment: a CSS filter would look
    // the same, but Safari's engine stops for over a second when it first needs one.
    const glare = 0.55 * (1 - between(at, OPEN, CLEAR)) ** 2;
    const large = 1 + 0.025 * (1 - between(at, OPEN, CLEAR)) ** 3;
    return {
      "old(root)": { transform: `matrix(${scale}, 0, 0, ${scale}, ${cx - scale * x}, ${cy - scale * y})`, opacity: 1 - between(at, INSIDE - 30, BLACK) },
      "new(root)": {
        transform: squeeze(large, large * open, tear(at)),
        opacity: open < 0.5 ? 0 : 1, // Until then there is only white.
      },
      // The scan lines roll slowly while they fade.
      "new(scan)": { transform: `translateY(${-high * 0.12 * between(at, OPEN, DONE)}px)`, opacity: open < 1 ? 0 : (1 - between(at, CLEAR, DONE)) ** 1.6 },
      "new(flash)": { transform: squeeze(wide, open, tear(at)), opacity: at < SPARK ? 0 : Math.max(glare, (1 - between(at, 965, 1120)) ** 1.5) },
    };
  });
}

/** The tube switches off: the page snaps into a white line, the line into a dot, and the dot dies in the dark. */
export function switchOff(draw) {
  return switchTube("dark", 760, draw, (at) => {
    const shape = squeeze(Math.max(8 / innerWidth, 1 - between(at, 200, 330) ** 0.6), Math.max(0.006, 1 - between(at, 0, 170) ** 0.7));
    return {
      "old(root)": { transform: shape, opacity: at < 200 ? 1 : 0 },
      "new(root)": { opacity: between(at, 440, 760) },
      "new(scan)": { opacity: 0 },
      "new(flash)": { transform: shape, opacity: between(at, 40, 170) * (1 - between(at, 340, 460)) },
    };
  });
}

/** A layer as large as the view, squeezed towards the middle and moved sideways by a part of its width */
const squeeze = (wide, open, aside = 0) =>
  `matrix(${wide}, 0, 0, ${open}, ${(innerWidth / 2) * (1 - wide) + aside * innerWidth}, ${(innerHeight / 2) * (1 - open)})`;

/** Swaps the page with `draw`. `picture(at)` says how each layer looks at that moment. A press or a key skips the rest. */
async function switchTube(sound, duration, draw, picture) {
  if (!canTransition()) return draw();
  const root = document.documentElement;
  const layers = ["scan", "flash"].map((name) => h("div", { class: name, "aria-hidden": "true" }));
  root.dataset.diving = "";
  const change = transition(() => {
    draw();
    document.body.append(...layers);
  });
  const heard = [];
  const skip = () => (heard.forEach((silence) => silence()), change.skipTransition());
  const events = ["pointerdown", "keydown"];
  try {
    await change.ready;
    heard.push(play(sound));
    if (sound === "dark") heard.push(play("eject", 0.42)); // The tape comes out while the shelf comes into view.
    const steps = Math.round((duration / 1000) * 60);
    const pictures = Array.from({ length: steps + 1 }, (_, i) => picture((i / steps) * duration));
    for (const layer of Object.keys(pictures[0])) {
      root.animate(pictures.map((all) => all[layer]), { duration, fill: "both", pseudoElement: `::view-transition-${layer}` });
    }
    events.forEach((event) => addEventListener(event, skip, { once: true, capture: true }));
    await change.finished;
  } catch {
    // Left out by the browser, for example in a hidden tab. The new page is there all the same.
  } finally {
    events.forEach((event) => removeEventListener(event, skip, { capture: true }));
    layers.forEach((layer) => layer.remove());
    delete root.dataset.diving;
  }
}
