// The sign-in page: one shelf with two video tapes and a television on its recorder. The lower tape is the key. It is
// pulled out while the server checks who is there, goes into the recorder when the answer is yes, and back when it is no.
import { signInForm } from "./account.js";
import { h, icon, isCalm } from "./dom.js";
import * as programs from "./programs.js";
import { play } from "./sound.js";

const EASE = "cubic-bezier(.16, 1, .3, 1)";
const FALL = "cubic-bezier(.5, 0, .9, .6)";
const OUT = "translateX(1.1em)";

/** `enter` runs once the session is there. It gets a promise for the moment when the tape is in the recorder. */
export function createDoor({ glass, cabinet, tube, enter }) {
  const upper = h("span", { class: "video" }, h("b", {}, "Silent"));
  const tape = h("span", { class: "video lime" }, h("b", {}, icon("mark"), "Files"));
  const name = h("h1", { "aria-label": "SilentFiles" }, upper, tape);
  const set = h("div", { class: "case" }, glass, h("div", { class: "base", "aria-hidden": "true" }, h("i", { class: "vent" }), h("i", { class: "power" })));

  let asked = 0; // Only the newest picture is shown, whichever is ready first.
  const show = async (picture, how = "show") => {
    const turn = ++asked;
    const ready = await picture;
    if (turn === asked && node.isConnected) tube[how](ready);
  };

  let out = false;
  function slide(next) {
    if (out === next) return;
    out = next;
    const from = getComputedStyle(tape).transform;
    tape.style.transform = out ? OUT : "";
    if (isCalm()) return;
    tape.animate({ transform: [from, out ? OUT : "none"] }, { duration: out ? 200 : 260, easing: EASE });
    play(out ? "pull" : "push");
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
    play("glide");
    const cue = (sound, after) => new Promise((done) => setTimeout(() => (play(sound), done()), after));
    void cue("slot", 390);
    void cue("seat", 440);
    await cue("load", shut);
  }

  const form = signInForm({
    done: () => enter(insert()),
    checking: () => slide(true),
    refused({ stay = false } = {}) {
      if (!stay) slide(false);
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
const LINE = 850; // The picture has collapsed into a line.
const OPEN = 900; // The next picture opens out of it.
const DONE = 1240;
/** How far the picture tears sideways, as a part of its width, and until when */
const TEARS = [[690, 0.012], [715, -0.03], [740, 0.018], [765, 0], [OPEN, 0], [930, -0.022], [960, 0.014], [990, -0.006]];
const tear = (at) => (at < INSIDE ? 0 : (TEARS.find(([until]) => at < until)?.[1] ?? 0));

/**
 * Flies into the screen of the television until its frame is out of view. Then the tube switches: the picture tears,
 * collapses into a white line, and the new page, put in place by `draw`, opens out of that line. There is one flash.
 */
export async function dive(screen, draw) {
  if (isCalm() || !document.startViewTransition || !screen.offsetWidth) return draw();
  const root = document.documentElement;
  const { left, top, width, height } = screen.getBoundingClientRect();
  const [w, high] = [innerWidth, innerHeight];
  // The glass is rounded and has a dark rim, so only its middle may fill the view.
  const zoom = Math.max(w / width, high / height) / 0.66;
  const [x, y] = [left + widthigh / 2, top + height / 2];
  const flash = h("div", { class: "flash", "aria-hidden": "true" });
  root.dataset.diving = "";
  const change = document.startViewTransition(() => {
    draw();
    document.body.append(flash);
  });
  const skip = () => change.skipTransition();
  const events = ["pointerdown", "keydown"];
  try {
    await change.ready;
    play("dive");
    const [old, next, white] = [[], [], []];
    const steps = Math.round((DONE / 1000) * 60);
    for (let i = 0; i <= steps; i++) {
      const at = (i / steps) * DONE;
      // It pulls harder and harder, and is still moving when the tube switches.
      const t = Math.min(at / INSIDE, 1);
      const scale = zoom ** (t ** 2.1 + 0.12 * between(at, INSIDE, LINE));
      const way = Math.min(1, (scale - 1) / (zoom - 1));
      const [cx, cy] = [x + way * (w / 2 - x), y + way * (high / 2 - y)];
      const shut = Math.max(0.004, 1 - between(at, 750, LINE) ** 0.6);
      const middle = (from) => high / 2 + shut * (from - high / 2);
      old.push({
        transform: `matrix(${scale}, 0, 0, ${scale * shut}, ${cx - scale * x + tear(at) * w}, ${middle(cy - scale * y)})`,
        filter: `brightness(${1 + 5 * between(at, INSIDE, LINE)})`,
        opacity: at < OPEN ? 1 : 0,
      });
      const wide = Math.max(0.004, 1 - (1 - between(at, OPEN, 1060)) ** 4);
      next.push({
        transform: `matrix(1, 0, 0, ${wide}, ${tear(at) * w}, ${(high / 2) * (1 - wide)})`,
        filter: `brightness(${1 + 2 * (1 - between(at, OPEN, DONE)) ** 2})`,
        opacity: at < OPEN ? 0 : 1,
      });
      // The white follows the picture as it shuts, stays as a line, and opens with the next picture.
      const tall = at < OPEN ? shut : wide;
      white.push({
        transform: `matrix(1, 0, 0, ${tall}, 0, ${(high / 2) * (1 - tall)})`,
        opacity: at < OPEN ? between(at, 730, 830) : (1 - between(at, 940, DONE)) ** 2,
      });
    }
    const run = (frames, layer) => root.animate(frames, { duration: DONE, fill: "both", pseudoElement: `::view-transition-${layer}` });
    run(old, "old(root)");
    run(next, "new(root)");
    run(white, "new(flash)");
    events.forEach((event) => addEventListener(event, skip, { once: true, capture: true }));
    await change.finished;
  } catch {
    // Left out by the browser, for example in a hidden tab. The new page is there all the same.
  } finally {
    events.forEach((event) => removeEventListener(event, skip, { capture: true }));
    flash.remove();
    delete root.dataset.diving;
  }
}
