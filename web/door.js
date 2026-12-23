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
        { visibility: "hidden", transform: "none", opacity: 1 },
        { offset: fly / shut, visibility: "visible", transform: "none", opacity: 1, easing: "cubic-bezier(.4, 0, .6, 1)" },
        { visibility: "visible", transform: "scale(.86)", opacity: 0.12 },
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

/**
 * Flies into the screen of the television until it is the page. `draw` puts the new page in place. Both pictures move as
 * one: the new page starts at the size of the screen, exactly where the screen is.
 */
export async function dive(screen, draw) {
  if (isCalm() || !document.startViewTransition || !screen.offsetWidth) return draw();
  const root = document.documentElement;
  const { left, top, width, height } = screen.getBoundingClientRect();
  const [w, h] = [innerWidth, innerHeight];
  const zoom = Math.max(w / width, h / height) * 1.06; // The rim of the screen has to leave the view as well.
  const [x, y] = [left + width / 2, top + height / 2];
  root.dataset.diving = "";
  const change = document.startViewTransition(draw);
  const skip = () => change.skipTransition();
  const events = ["pointerdown", "keydown"];
  try {
    await change.ready;
    play("dive");
    const [old, next] = [[], []];
    const steps = 48;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const eased = t * t * t * (t * (6 * t - 15) + 10); // Starts and ends at rest.
      const scale = zoom ** eased; // Equal steps in size look like equal speed.
      const way = (scale - 1) / (zoom - 1);
      const [cx, cy] = [x + way * (w / 2 - x), y + way * (h / 2 - y)];
      old.push({ transform: `translate(${cx - scale * x}px, ${cy - scale * y}px) scale(${scale})` });
      const small = scale / zoom;
      const seen = Math.min(1, Math.max(0, (t - 0.3) / 0.35));
      next.push({ transform: `translate(${cx - (small * w) / 2}px, ${cy - (small * h) / 2}px) scale(${small})`, opacity: seen * seen * (3 - 2 * seen) });
    }
    const how = (part) => ({ duration: 1050, fill: "both", pseudoElement: `::view-transition-${part}(root)` });
    root.animate(old, how("old"));
    root.animate(next, how("new"));
    events.forEach((event) => addEventListener(event, skip, { once: true, capture: true }));
    await change.finished;
  } catch {
    // Left out by the browser, for example in a hidden tab. The new page is there all the same.
  } finally {
    events.forEach((event) => removeEventListener(event, skip, { capture: true }));
    delete root.dataset.diving;
  }
}
