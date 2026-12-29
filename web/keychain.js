// What stays of the cassette player when it is put aside: a keychain at the edge of the screen. Its charm is a small
// copy of the cassette in the player, and its reels turn as long as the music plays. How it moves is in rope.js.
import { light, lookOf, picture } from "./cassette.js";
import { cue, h, isCalm } from "./dom.js";
import { nameOf } from "./server.js";
import { createRope } from "./rope.js";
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
const STRAP = [
  { d: "M0 0", stroke: INK, width: 10 },
  { d: "M0 0", stroke: "var(--control)", width: 7 },
  { d: "M0 0", stroke: "rgba(0, 0, 0, .45)", width: 1, dash: "3 2.500" },
];
const SEAM = [
  { d: "M42 15.500l11.500 4-2 6-11.500-4z", fill: "#23272d", stroke: INK, width: 1.500 },
  { d: "M44 18l8 2.800M43.300 20.500l8 2.800", stroke: "#8a9098", width: 1 },
];
// Each hangs on the one before it, from its own 0, 0 down.
const LINKS = [
  [...tube(ring(0, 12, 9, 9), STEEL, 2.6), ...tube("M0 19v8", STEEL, 2.6)],
  [...tube(ring(0, 8.5, 4, 5), STEEL, 2), ...tube("M0 12v8", STEEL, 2.6)],
  tube(ring(0, 10, 4, 5), STEEL, 2),
];
const group = (parts) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", "g");
  node.append(...picture(parts, "").children);
  return node;
};
/** The keychain in small, with the cassette of this file on it, for the button that hangs the player on it. */
export function charmOf(path) {
  const look = lookOf(path);
  const body = "M6 14.500h20a2 2 0 0 1 2 2V28a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V16.500a2 2 0 0 1 2-2z";
  const hub = (x) => ring(x, 22.500, 1.700, 1.700);
  return picture(
    [
      { d: "M16 0v6", stroke: INK, width: 6.500 },
      { d: "M16 0v6", stroke: "var(--control)", width: 4 },
      { d: ring(16, 10, 3.2, 4.2), stroke: INK, width: 3.600 },
      { d: ring(16, 10, 3.2, 4.2), stroke: STEEL, width: 1.600 },
      { d: body, fill: look.tint(), stroke: INK, width: 1.500 },
      { d: "M7 17h18v9H7z", fill: "#f5f2e9" },
      { d: "M7 17h18v2.500H7z", fill: look.color },
      { d: "M9.500 20h13v5h-13z", fill: INK },
      { d: hub(12.500) + hub(19.500), fill: "#f5f2e9" },
    ],
    "charm",
    "0 0 32 32",
  );
}
const degrees = ([x, y], [toX, toY]) => (Math.atan2(x - toX, toY - y) * 180) / Math.PI; // 0 is straight down

/**
 * `open()` brings the player back. `follow(x)` lets the player come along while the hand has pulled the keychain `x`
 * pixels out of the edge, and `reach()` tells how far that can go.
 */
export function createKeychain({ open, follow, reach }) {
  const cassette = createCassette();
  const chain = picture(STRAP, "chain", VIEW);
  const strap = [...chain.children];
  const seam = group(SEAM);
  const links = LINKS.map(group);
  chain.append(seam, ...links);
  const swinging = h("span", { class: "swinging" }, chain, cassette.node);
  const node = h("button", { type: "button", class: "keychain", "data-sound": "charm", onclick: open }, picture(HOLDER, "holder", VIEW), swinging);

  const rope = createRope();
  rope.settle();
  const sewn = degrees(...rope.points.slice(rope.strap - 1, rope.strap + 1)); // How the seam sits at rest
  let unit = 1; // Pixels in one unit of the rope
  let coming = () => {};
  let leaving;
  let out = 0; // Units the keychain is pulled out of the edge
  let speed = 0; // Units a second
  let hold; // Where the hand took it, while it does
  let dragged = false;
  let calmer = 0; // Until when the air takes more, after it was let go
  let seen = { angle: 0, way: 0 };
  let touched; // The last place of a pointer that brushes against it
  let frame;
  let before;

  function show() {
    const { points, strap: last } = rope;
    const round = (point) => `${point[0].toFixed(2)} ${point[1].toFixed(2)}`;
    let line = `M${round(points[0])}`;
    for (let i = 1; i < last - 1; i++) line += `Q${round(points[i])} ${round([0, 1].map((axis) => (points[i][axis] + points[i + 1][axis]) / 2))}`;
    line += `Q${round(points[last - 1])} ${round(points[last])}`;
    strap.forEach((path, i) => {
      path.setAttribute("d", line);
      // Cloth that is stretched gets thinner.
      path.setAttribute("stroke-width", STRAP[i].width * (1 - 0.18 * rope.stretch));
    });
    seam.setAttribute("transform", `translate(${round(points[last])}) rotate(${(degrees(points[last - 1], points[last]) - sewn).toFixed(2)}) translate(-47 -22)`);
    links.forEach((link, i) => link.setAttribute("transform", `translate(${round(points[last + i])}) rotate(${degrees(points[last + i], points[last + i + 1]).toFixed(2)})`));
    const [x, y] = points[last + links.length];
    cassette.node.style.transform = `translate(${((x - 37) / 16).toFixed(4)}rem, ${(y / 16).toFixed(4)}rem) rotate(${rope.angle.toFixed(2)}deg)`;
    if (leaving) return;
    node.style.transform = out ? `translateX(${-out * unit}px)` : "";
    follow(out * unit);
  }

  /** Metal and plastic touch where the charm turns around, as hard as it swung far. */
  function listen() {
    const { angle } = rope;
    const way = Math.sign(angle - seen.angle);
    if (way && seen.way && way !== seen.way && Math.abs(seen.angle) > 4) play("charmSwing", 0, Math.min(1, 0.15 + Math.abs(seen.angle) / 45));
    seen = { angle, way: way || seen.way };
  }

  function step(now) {
    const passed = Math.min((now - (before ?? now - 16)) / 1000, 0.05);
    before = now;
    if (!hold && out) {
      for (let i = 0; i < 4; i++) {
        speed += ((-out * 260 - speed * 27) * passed) / 4;
        out += (speed * passed) / 4;
      }
      if (out < 0.2) out = speed = 0; // The edge stops it.
    }
    rope.run(passed, hold ? 4 : now < calmer ? 3 : 2);
    if (!hold) listen();
    const still = !hold && !out && rope.speed < 2 && Math.abs(rope.angle) < 0.3;
    if (still) rope.settle();
    show();
    frame = still || !node.isConnected ? undefined : requestAnimationFrame(step);
    if (!frame) before = undefined;
  }
  const wake = () => (frame ??= requestAnimationFrame(step));

  /** A push to the side, in units a second. */
  function swing(x) {
    if (isCalm()) return;
    rope.push(0.6, x, 0);
    wake();
  }

  /** Where a pointer is, in units from the corner of the keychain. */
  function placeOf({ clientX, clientY }) {
    const box = node.getBoundingClientRect();
    unit = box.width / 100 || 1;
    return [(clientX - box.left) / unit, (clientY - box.top) / unit];
  }

  // A pointer that comes across takes the charm along a little, from where it touches it and as fast as it goes.
  const brush = (event) => {
    if (event.pointerType !== "mouse" || hold || leaving || isCalm() || !event.target.closest(".cassette, .chain")) return (touched = undefined);
    const at = placeOf(event);
    const last = touched;
    touched = { at, time: event.timeStamp };
    if (!last) return;
    const passed = Math.max(4, event.timeStamp - last.time) / 1000;
    if (passed > 0.12) return;
    const way = [0, 1].map((axis) => (at[axis] - last.at[axis]) / passed);
    const fast = Math.hypot(...way);
    if (!fast) return;
    const most = Math.min(800, Math.max(140, fast)) / fast;
    rope.push(rope.find(...at)[0], way[0] * most, way[1] * most, Math.min(0.5, passed * 14));
    wake();
  };
  node.addEventListener("pointermove", brush);
  node.addEventListener("pointerleave", () => (touched = undefined));

  node.addEventListener("pointerdown", (event) => {
    if (event.button || hold || leaving) return;
    node.setPointerCapture(event.pointerId);
    const at = placeOf(event);
    const { left, top } = node.getBoundingClientRect();
    hold = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, last: event.clientX, place: rope.find(...at), left: left + out * unit, top };
    speed = 0;
    dragged = false;
  });
  node.addEventListener("pointermove", (event) => {
    if (event.pointerId !== hold?.id) return;
    // A finger that taps rolls a little.
    if (!dragged && Math.hypot(hold.x - event.clientX, hold.y - event.clientY) < (event.pointerType === "mouse" ? 5 : 12)) return;
    if (!dragged) coming();
    dragged = true;
    node.setAttribute("data-held", "");
    const passed = Math.max(1, event.timeStamp - hold.at) / 1000;
    speed += ((hold.last - event.clientX) / unit / passed - speed) * Math.min(1, passed / 0.04);
    [hold.last, hold.at] = [event.clientX, event.timeStamp];
    // First the strap gets straight and stretches, then the player gives way.
    const far = rope.hold(...hold.place, (event.clientX - hold.left) / unit, (event.clientY - hold.top) / unit);
    const most = reach() / unit;
    const tight = far > 0;
    if (tight && !hold.tight) {
      play("charm", 0, 0.45);
      if (!isCalm()) navigator.vibrate?.(8);
    }
    hold.tight = tight;
    out = far > most ? most + (far - most) * 0.2 : far;
    wake();
  });
  const letGo = (event) => {
    if (event.pointerId !== hold?.id) return;
    if (event.timeStamp - hold.at > 80) speed = 0; // It was held still.
    hold = undefined;
    node.removeAttribute("data-held");
    if (!dragged) return;
    rope.free();
    calmer = performance.now() + 500;
    // Far enough, or thrown.
    if (event.type === "pointerup" && (out + Math.max(0, speed) * 0.15) * unit > reach() * 0.25) return open();
    if (isCalm()) return rest();
    wake();
  };
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) node.addEventListener(type, letGo);
  // The click at the end of a pull is not a press.
  node.addEventListener("click", (event) => dragged && event.detail && (event.stopImmediatePropagation(), event.preventDefault()), true);

  function rest() {
    cancelAnimationFrame(frame);
    frame = before = hold = touched = undefined;
    out = speed = 0;
    seen = { angle: 0, way: 0 };
    node.removeAttribute("data-held");
    rope.settle();
    show();
  }

  return {
    node,
    write(path) {
      cassette.write(path);
      node.title = `Show the player: ${nameOf(path)}`;
      node.setAttribute("aria-label", node.title);
      if (!node.isConnected || leaving || hold) return;
      swing(-260);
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
      // The holder stops, and the charm swings on.
      const cues = [cue(node, 190, () => play("charmIn")), cue(node, 260, () => swing(-420))];
      coming = () => (entrance.cancel(), cues.forEach((stop) => stop()));
    },
    /** Goes ahead of the player that it pulls in, and is gone when the player stands. */
    takeDown() {
      coming();
      if (!node.isConnected || leaving) return;
      const from = -out * unit;
      if (isCalm()) return rest(), node.remove();
      hold = undefined;
      out = speed = 0;
      node.inert = true;
      node.setAttribute("aria-hidden", "true");
      node.style.transform = "";
      const last = (leaving = node.animate({ transform: [`translateX(${from}px)`, `translateX(${-reach()}px)`], opacity: [1, 0] }, { duration: 380, easing: OUT, fill: "forwards" }));
      rope.free();
      wake();
      last.finished.then(() => (node.remove(), last.cancel(), (leaving = undefined), rest()), () => {});
    },
  };
}
