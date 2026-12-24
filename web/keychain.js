// What stays of the cassette player when it is put aside: a keychain at the edge of the screen. Its charm is a small
// copy of the cassette in the player, and its reels turn as long as the music plays.
import { light, picture } from "./cassette.js";
import { cue, h, isCalm } from "./dom.js";
import { SWING } from "./foley.js";
import { nameOf } from "./server.js";
import { play } from "./sound.js";
import { createCassette } from "./walkman.js";

const OUT = "cubic-bezier(.16, .84, .3, 1)";
const INK = "#101114";
const STEEL = "#c3c7cb";
/** Something round and long: its outline, its color, and the light along its upper side. */
const tube = (d, color, width, shine = 0.5) => [
  { d, stroke: INK, width: width + 3 },
  { d, stroke: color, width },
  { d, stroke: `rgba(255, 255, 255, ${shine})`, width: width / 3.5 },
];
const ring = (x, y, rx, ry) => `M${x - rx} ${y}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0-${2 * rx} 0z`;
const VIEW = "0 0 100 78";
/** The side of the player that still looks out: its shell, the wheel for the volume, and the eye for the strap. */
const SHELL = "M101 1.500H92a8 8 0 0 0-8 8V54a8 8 0 0 0 8 8h9z";
const HOLDER = [
  { d: SHELL, fill: "var(--case)" },
  light(SHELL, "rgba(255, 255, 255, .5)", "rgba(0, 0, 0, .28)", 0, 62),
  { d: SHELL, stroke: "#000", width: 2 },
  { d: "M92.500 30H101V54H92.500z", fill: "#15171b", stroke: "#000", width: 1.500 },
  { d: "M93.500 33H101M93.500 36H101M93.500 39H101M93.500 42H101M93.500 45H101M93.500 48H101M93.500 51H101", stroke: "#6b7178", width: 1.500 },
  { d: ring(91, 14, 4.5, 4.5), fill: "#0b0c0e", stroke: STEEL, width: 2 },
];
// The strap goes through the eye and back, and is sewn together above the ring.
const STRAP = "M91 14C78 2 54 2 47 22";
const CHAIN = [
  { d: STRAP, stroke: INK, width: 10 },
  { d: STRAP, stroke: "var(--control)", width: 7 },
  { d: STRAP, stroke: "rgba(0, 0, 0, .45)", width: 1, dash: "3 2.500" },
  { d: "M42 15.500l11.500 4-2 6-11.500-4z", fill: "#23272d", stroke: INK, width: 1.500 },
  { d: "M44 18l8 2.800M43.300 20.500l8 2.800", stroke: "#8a9098", width: 1 },
  ...tube(ring(46, 34, 9, 9), STEEL, 2.6),
  ...tube("M46 41v9", STEEL, 2.6),
  ...tube(ring(46, 53.5, 4, 5), STEEL, 2),
  ...tube("M46 57v8", STEEL, 2.6),
  ...tube(ring(46, 69, 4, 5), STEEL, 2),
];

// The charm is a pendulum that turns around as often as its sound has contacts.
const HALF = SWING.seconds / (SWING.angles.length - 1); // Seconds from one side to the other
const STIFF = (Math.PI / HALF) ** 2;
const DRAG = 3.4;
const LEAN = 30; // Degrees it leans at most while it is pulled
const radians = (degrees) => (degrees * Math.PI) / 180;
const leanAt = (pulled) => LEAN * Math.tanh(pulled / 70);

/**
 * `open()` brings the player back. `follow(x)` lets the player come along while the hand has pulled the keychain `x`
 * pixels out of the edge, and `reach()` tells how far that can go.
 */
export function createKeychain({ open, follow, reach }) {
  const cassette = createCassette();
  const swinging = h("span", { class: "swinging" }, picture(CHAIN, "chain", VIEW), cassette.node);
  const node = h("button", { type: "button", class: "keychain", "data-sound": "charm", onclick: open }, picture(HOLDER, "holder", VIEW), swinging);

  let quiet = () => {}; // Ends the sound of the last swing
  let coming = () => {};
  let leaving;
  let angle = 0; // Degrees, positive to the left
  let turning = 0; // Degrees a second
  let out = 0; // Pixels the keychain is pulled out of the edge
  let speed = 0; // Pixels a second
  let shove = { force: 0, until: 0 };
  let hold; // Where the hand took it, while it does
  let dragged = false;
  let frame;
  let before;

  function show() {
    swinging.style.rotate = `${angle.toFixed(2)}deg`;
    node.style.transform = out ? `translateX(${-out}px)` : "";
    follow(out);
  }
  function step(now) {
    const passed = Math.min((now - (before ?? now - 16)) / 1000, 0.05);
    before = now;
    const parts = Math.ceil(passed / 0.004);
    const time = passed / parts;
    for (let i = 0; i < parts; i++) {
      // In the hand it holds its lean. Free, it swings.
      const force = hold ? (hold.lean - angle) * 1600 - turning * 64 : -angle * STIFF - turning * DRAG + (now < shove.until ? shove.force : 0);
      turning += force * time;
      angle += turning * time;
      if (hold) continue;
      speed += (-out * 260 - speed * 27) * time;
      out += speed * time;
      if (out < 0) out = speed = 0; // The edge stops it.
    }
    const still = !hold && !out && now > shove.until && Math.abs(angle) < 0.15 && Math.abs(turning) < 3;
    if (still) angle = turning = 0;
    show();
    frame = still || !node.isConnected ? undefined : requestAnimationFrame(step);
    if (!frame) before = undefined;
  }
  const wake = () => (frame ??= requestAnimationFrame(step));

  /** A push to the left, or with a negative strength to the right. Every swing after it is smaller than the one before. */
  function swing(strength = 1) {
    if (isCalm()) return;
    // Held for one half swing, a force takes it twice as far as it would rest under it.
    shove = { force: (strength * 13 * STIFF) / 2, until: performance.now() + HALF * 1000 };
    wake();
    quiet();
    quiet = play("charmSwing", 0, Math.min(1, Math.abs(strength)));
  }

  // The pointer brushes against it, and pushes it the way it goes.
  const brush = ({ pointerType, movementX }) => {
    if (pointerType !== "mouse" || hold || performance.now() < shove.until + 240) return;
    swing(-Math.sign(movementX || 1) * Math.min(1.25, 0.65 + Math.abs(movementX) / 40));
  };
  node.addEventListener("pointerenter", brush);
  node.addEventListener("pointermove", (event) => Math.abs(event.movementX) > 5 && brush(event));

  node.addEventListener("pointerdown", (event) => {
    if (event.button || hold) return;
    node.setPointerCapture(event.pointerId);
    const { top } = node.getBoundingClientRect();
    hold = { id: event.pointerId, x: event.clientX, at: event.timeStamp, last: event.clientX, out, arm: Math.max(24, event.clientY - top - 14), lean: angle };
    speed = 0;
    dragged = false;
  });
  node.addEventListener("pointermove", (event) => {
    if (event.pointerId !== hold?.id) return;
    const pulled = hold.x - event.clientX;
    if (!dragged && Math.abs(pulled) < 5) return;
    if (!dragged) coming();
    dragged = true;
    node.setAttribute("data-held", "");
    const passed = Math.max(1, event.timeStamp - hold.at) / 1000;
    speed += ((hold.last - event.clientX) / passed - speed) * Math.min(1, passed / 0.04);
    [hold.last, hold.at] = [event.clientX, event.timeStamp];
    // First the chain leans, then the player gives way. Together they keep the charm under the hand.
    const all = hold.out + pulled;
    hold.lean = leanAt(all);
    const far = hold.out + pulled - hold.arm * (Math.sin(radians(hold.lean)) - Math.sin(radians(leanAt(hold.out))));
    const most = reach();
    out = far > most ? most + (far - most) * 0.2 : Math.max(0, far);
    wake();
  });
  const letGo = (event) => {
    if (event.pointerId !== hold?.id) return;
    if (event.timeStamp - hold.at > 80) speed = 0; // It was held still.
    hold = undefined;
    node.removeAttribute("data-held");
    if (!dragged) return;
    // Far enough, or thrown.
    if (event.type === "pointerup" && out + speed * 0.15 > reach() * 0.35) return open();
    if (isCalm()) [out, speed, angle, turning] = [0, 0, 0, 0];
    else quiet = play("charmSwing", 0, 0.8);
    wake();
  };
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) node.addEventListener(type, letGo);
  // The click at the end of a pull is not a press.
  node.addEventListener("click", (event) => dragged && event.detail && (event.stopImmediatePropagation(), event.preventDefault()), true);

  function rest() {
    cancelAnimationFrame(frame);
    frame = before = hold = undefined;
    angle = turning = out = speed = 0;
    shove.until = 0;
    node.removeAttribute("data-held");
    swinging.style.rotate = node.style.transform = "";
  }

  return {
    node,
    write(path) {
      cassette.write(path);
      node.title = `Show the player: ${nameOf(path)}`;
      node.setAttribute("aria-label", node.title);
      if (!node.isConnected || leaving || hold) return;
      swing(0.7);
    },
    wind: cassette.wind,
    run: cassette.run,
    /** Comes out of the edge once the player is nearly gone. */
    hang(place) {
      leaving?.cancel();
      leaving = undefined;
      node.inert = false;
      node.removeAttribute("aria-hidden");
      rest();
      place.append(node);
      if (isCalm()) return;
      const entrance = node.animate({ transform: ["translateX(110%)", "none"] }, { duration: 300, delay: 190, easing: OUT, fill: "backwards" });
      const cues = [cue(node, 190, () => play("charmIn")), cue(node, 260, () => swing())];
      coming = () => (entrance.cancel(), cues.forEach((stop) => stop()));
    },
    /** Goes ahead of the player that it pulls in, and is gone when the player stands. */
    takeDown() {
      coming();
      quiet();
      if (!node.isConnected || leaving) return;
      const from = -out;
      rest();
      if (isCalm()) return node.remove();
      node.inert = true;
      node.setAttribute("aria-hidden", "true");
      const last = (leaving = node.animate({ transform: [`translateX(${from}px)`, `translateX(${-reach()}px)`], opacity: [1, 0] }, { duration: 380, easing: OUT, fill: "forwards" }));
      last.finished.then(() => (node.remove(), last.cancel(), (leaving = undefined)), () => {});
    },
  };
}
