// The sign-in page: one shelf with two video tapes and a television on its recorder. The lower tape is the key. It is
// pulled out while the server checks who is there, goes into the recorder when the answer is yes, and back when it is no.
import { signInForm } from "./account.js";
import { h, icon, isCalm } from "./dom.js";
import * as programs from "./programs.js";
import { play } from "./sound.js";

const EASE = "cubic-bezier(.16, 1, .3, 1)";
const FALL = "cubic-bezier(.5, 0, .9, .6)";
const OUT = "translateX(.6em)";

/** `enter` runs once the session is there. It gets a promise for the moment when the tape is in the recorder. */
export function createDoor({ glass, cabinet, tube, enter }) {
  const upper = h("span", {}, h("b", {}, "Silent"));
  const tape = h("span", {}, h("b", {}, icon("mark"), "Files"));
  const name = h("h1", { "aria-label": "SilentFiles" }, upper, tape);
  const set = h("div", { class: "case" }, glass, h("div", { class: "base", "aria-hidden": "true" }, h("i", { class: "vent" }), h("i", { class: "lamp" })));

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

  /** Into the slot of the recorder: up from the pile, across, in, and the flap falls shut behind it. */
  async function insert() {
    node.classList.add("playing");
    if (isCalm()) return;
    const slot = form.querySelector(".slot");
    const flap = slot.firstChild;
    const [here, there] = [tape.getBoundingClientRect(), slot.getBoundingClientRect()];
    const from = new DOMMatrix(getComputedStyle(tape).transform);
    const size = (there.width * 0.94) / here.width;
    const x = from.e + (there.left + there.right - here.left - here.right) / 2;
    const y = from.f + (there.top + there.bottom - here.top - here.bottom) / 2;
    const at = `translate(${x}px, ${y}px)`;
    name.style.zIndex = 3;
    tape.style.opacity = 0;
    tape.animate(
      [
        { transform: from.toString(), opacity: 1, easing: "cubic-bezier(.45, 0, .2, 1)" },
        { offset: 0.72, transform: `${at} scale(${size})`, opacity: 1, easing: "ease-in" },
        { offset: 0.96, transform: `${at} scale(${size * 0.86})`, opacity: 1 },
        { transform: `${at} scale(${size * 0.86})`, opacity: 0 },
      ],
      { duration: 380 },
    );
    tape.animate({ translate: ["0 0", "0 -1.5rem", "0 0"] }, { duration: 270, easing: "ease-in-out" });
    flap.animate(
      [
        { transform: "none", easing: EASE },
        { offset: 0.3, transform: "rotateX(-86deg)" },
        { offset: 0.8, transform: "rotateX(-86deg)", easing: FALL },
        { transform: "none" },
      ],
      { duration: 440 },
    );
    // Nothing holds the upper tape any more.
    const drop = `translateY(${tape.offsetTop - upper.offsetTop}px)`;
    upper.style.transform = drop;
    upper.animate(
      [
        { transform: "none", easing: FALL },
        { offset: 0.7, transform: drop, easing: "ease-out" },
        { offset: 0.85, transform: `${drop} translateY(-3px)`, easing: "ease-in" },
        { transform: drop },
      ],
      { delay: 90, duration: 250, fill: "backwards" },
    );
    play("glide");
    const cue = (sound, after) => new Promise((done) => setTimeout(() => (play(sound), done()), after));
    void cue("slot", 270);
    void cue("seat", 290);
    await cue("door", 430);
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
  const node = h("main", { class: "door" }, h("div", { class: "bench" }, name, cabinet), shelf);
  void show(programs.testCard());
  return { node, focus: () => form.querySelector("input:not([hidden])")?.focus() };
}
