// The slot of a video recorder, on the sign-in page and on the television, and the tapes that go in and out of it.
import { cue, h, isCalm } from "./dom.js";
import { play } from "./sound.js";

const EASE = "cubic-bezier(.16, 1, .3, 1)";
const FALL = "cubic-bezier(.5, 0, .9, .6)";
const DEEP = { transform: "scale(.86)", opacity: 0.12 }; // Far back in the dark

export const createSlot = () => h("div", { class: "slot", "aria-hidden": "true" }, h("i", { class: "flap" }, "VIDEO"));
export const createTape = (name) => h("span", { class: "video", "aria-hidden": "true", "data-long": name.length > 14 }, h("b", {}, h("span", {}, name)));

const wait = (node, time) => new Promise((done) => cue(node, time, done));

/** Puts a tape into the slot without a scene. */
export function fill(slot, tape) {
  slot.querySelector(".video")?.remove();
  slot.prepend(tape);
  Object.assign(tape.style, DEEP);
  return tape;
}

/** Carries `tape` from where it is to the slot, where it is as large as the slot asks for. It goes in, and the flap falls shut behind it. */
export async function swallow(slot, tape) {
  const flap = slot.querySelector(".flap");
  const inside = tape.cloneNode(true);
  inside.removeAttribute("style");
  inside.classList.remove("carried");
  slot.querySelector(".video")?.remove();
  slot.prepend(inside);
  const [here, there] = [tape.getBoundingClientRect(), inside.getBoundingClientRect()];
  const from = new DOMMatrix(getComputedStyle(tape).transform);
  const middle = ({ left, top, width, height }) => [left + width / 2, top + height / 2];
  const [[x, y], [toX, toY]] = [middle(here), middle(there)];
  const at = `translate(${from.e + toX - x}px, ${from.f + toY - y}px) scale(${there.width / tape.offsetWidth})`;
  const [fly, enter, shut] = [420, 560, 680];
  // It is carried in front of the machine, a little closer to the eye, and set against the opening.
  tape.animate({ transform: [from.toString(), at] }, { duration: fly, easing: "cubic-bezier(.5, 0, .15, 1)", fill: "forwards" });
  tape.animate({ scale: [1, 1.07, 1], translate: ["0 0", "0 -1.25rem", "0 0"] }, { duration: fly, easing: "ease-in-out" });
  cue(tape, fly, () => (tape.style.visibility = "hidden"));
  // From there on the tape in the slot takes over: it recedes into the dark.
  inside.animate(
    [
      { transform: "none", opacity: 0 },
      { offset: fly / shut, transform: "none", opacity: 0 },
      { offset: fly / shut, transform: "none", opacity: 1, easing: "cubic-bezier(.4, 0, .6, 1)" },
      DEEP,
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
  cue(flap, 0, () => play("vhsIn")); // Has the contact, the way in and the flap at the times above.
  await wait(flap, shut);
}

/** Pushes the tape out until it lies in the opening. The flap falls shut once the tape is taken. */
export async function eject(slot) {
  const flap = slot.querySelector(".flap");
  const inside = slot.querySelector(".video");
  inside.getAnimations().forEach((old) => old.cancel());
  cue(flap, 0, () => play("vhsEject")); // The latch, the flap, the way out and the stop at the times below.
  flap.animate(
    [
      { transform: "none", easing: EASE },
      { offset: 0.2, transform: "rotateX(-88deg)" },
      { offset: 0.8, transform: "rotateX(-88deg)", easing: FALL },
      { transform: "none" },
    ],
    { duration: 800 },
  );
  inside.animate([DEEP, { transform: "none", opacity: 1 }], { delay: 140, duration: 300, easing: "cubic-bezier(.3, 0, .2, 1)", fill: "both" });
  await wait(flap, 440);
}

/** One tape is taken down out of the slot, the next comes up and goes in. */
export async function exchange(slot, tape) {
  const flap = slot.querySelector(".flap");
  const old = slot.querySelector(".video");
  slot.prepend(tape);
  const down = "translateY(130%)";
  old?.getAnimations().forEach((one) => one.cancel());
  old?.animate([DEEP, { offset: 0.5, transform: "none", opacity: 1, easing: FALL }, { transform: down, opacity: 1 }], { duration: 300, delay: 80, fill: "both" });
  tape.animate(
    [{ transform: down, opacity: 1, easing: EASE }, { offset: 0.55, transform: "none", opacity: 1, easing: "cubic-bezier(.4, 0, .6, 1)" }, DEEP],
    { duration: 380, delay: 320, fill: "both" },
  );
  flap.animate(
    [{ transform: "none", easing: EASE }, { offset: 0.18, transform: "rotateX(-88deg)" }, { offset: 0.85, transform: "rotateX(-88deg)", easing: FALL }, { transform: "none" }],
    { duration: 780 },
  );
  await wait(flap, 780);
  old?.remove();
}

// The open bay of the first start. The tape waits in it, and is taken in only once the server has saved the owner.

const CAUGHT = { transform: "scale(.955)", opacity: 0.86 };

/** Lays the tape into the opening, where it can still be read. */
export function hold(bay, tape) {
  tape.getAnimations().forEach((old) => old.cancel());
  bay.replaceChildren(tape);
}

/** A push as far as the first catch. It stays there until the answer comes. */
export function catchTape(bay) {
  const tape = bay.querySelector(".video");
  if (isCalm()) return;
  tape.animate([{ transform: "none", opacity: 1 }, CAUGHT], { duration: 80, easing: EASE, fill: "forwards" });
}

/** Back out to where it can be read. */
export function letGo(bay) {
  const tape = bay.querySelector(".video");
  play("vhsEject");
  if (isCalm()) return;
  tape.getAnimations().forEach((old) => old.cancel());
  tape.animate([CAUGHT, { offset: 0.7, transform: "scale(1.012)", opacity: 1 }, { transform: "none", opacity: 1 }], { duration: 260, easing: EASE });
}

/** The machine takes the tape in. */
export async function takeIn(bay) {
  const tape = bay.querySelector(".video");
  play("vhsIn");
  if (isCalm()) return void Object.assign(tape.style, DEEP);
  tape.animate([CAUGHT, { offset: 0.55, transform: "scale(.955)", opacity: 0.86, easing: "cubic-bezier(.4, 0, .6, 1)" }, DEEP], { duration: 620, fill: "forwards" });
  await wait(tape, 620);
  play("thread");
}
