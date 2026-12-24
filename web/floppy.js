// The exchange of the two machines. The file comes out of its row as a disk, the archive rolls away to the right, the
// computing terminal rolls into the same place, takes the disk and lights up. On the way back everything runs home.
import { cue, h, isCalm } from "./dom.js";
import { fileIcon, typeOf } from "./files.js";
import { TILT, over, pose, sunk } from "./optic.js";
import { play } from "./sound.js";

const LEAVE = "cubic-bezier(.5, 0, .85, .5)";
const SETTLE = "cubic-bezier(.12, .78, .2, 1)";
// When each part begins, in milliseconds. One place for two machines: the second starts when the first is out of sight.
const DEPART = 100, ARRIVE = 420, ALIGN = 700, INSERT = 900, SEATED = 1080, LIT = 1130, OPEN = 1330;
const GONE = 210, RETURN = 530, HOME = 930;

/** A 3.5 inch disk with the name of its file. The strip has the color of its type. */
export const createDisk = ({ path, label }) =>
  h("div", { class: "disk", "aria-hidden": "true" }, h("i", { style: `background: ${typeOf(path).color}` }), fileIcon(path), h("span", {}, label));

/** `pc` is the terminal, `gate` ends in the slot of its drive, `shade` darkens its glass and `work` is what the glass shows. */
export function createScene({ pc, gate, shade, work }) {
  const air = h("div", { class: "flight", "aria-hidden": "true" });
  let stops = [];
  let moves = [];
  let finish; // Ends the present scene at once
  let since = 0;

  const deskOf = () => pc.parentNode.querySelector(".desk");
  const then = (time, run) => stops.push(cue(air, time, run));
  const hear = (time, name) => stops.push(cue(air, time, () => play(name)));
  const move = (node, frames, options) => moves.push(node.animate(frames, { fill: "both", ...options }));
  /** From here on `second` is seen in place of `first`. */
  function change(time, first, second) {
    move(first, { visibility: ["visible", "hidden"] }, { delay: time - 1, duration: 1, easing: "step-end" });
    move(second, { visibility: ["hidden", "visible"] }, { delay: time - 1, duration: 1, easing: "step-end" });
  }
  const outside = () => `translateX(${innerWidth - pc.getBoundingClientRect().left + 40}px)`;

  function clear() {
    stops.forEach((stop) => stop());
    moves.forEach((one) => one.cancel());
    stops = [];
    moves = [];
    air.remove();
    air.replaceChildren();
    gate.replaceChildren();
    document.querySelectorAll("[data-out]").forEach((node) => node.removeAttribute("data-out"));
  }
  /** Runs a scene of `length`. Whatever happens on the way, `end` leaves the page as it has to be. */
  function run(length, end, draw) {
    return new Promise((resolve) => {
      finish = () => {
        finish = undefined;
        clear();
        end();
        resolve();
      };
      since = performance.now();
      document.body.append(air);
      draw();
      then(length, () => finish?.());
    });
  }

  const launch = (item) => {
    const flyer = createDisk(item);
    air.append(flyer);
    return [flyer, flyer.offsetWidth];
  };
  const load = (item) => {
    const within = createDisk(item);
    gate.replaceChildren(within);
    return within;
  };
  /** Where the disk stands on the slot */
  function mouth(size) {
    const box = gate.getBoundingClientRect();
    const scale = (box.width * 0.8) / size;
    return { x: box.left + box.width / 2, y: box.bottom - size * scale * 0.33, scale };
  }

  function enter({ item, from, still, seated }) {
    finish?.();
    const desk = deskOf();
    pc.hidden = false;
    desk.inert = true;
    const end = () => (desk.setAttribute("data-away", ""), seated());
    if (still || isCalm()) return end();
    return run(OPEN, end, () => {
      const far = outside();
      const [flyer, size] = launch(item);
      const within = load(item);
      const place = pc.getBoundingClientRect();
      const start = over(from, size) ?? { x: innerWidth / 2, y: innerHeight + size, scale: 0.6 };
      const slot = mouth(size);
      // Held in front of the empty place while the machines change.
      const held = { x: start.x + (place.left + place.width * 0.42 - start.x) * 0.7, y: Math.max(size * 0.7, Math.min(innerHeight - size * 0.7, (start.y + place.top + place.height * 0.4) / 2)) };
      const inside = sunk(gate.clientWidth * 0.8);
      const part = (time) => time / INSERT;
      from?.setAttribute("data-out", "");
      hear(0, "diskOut");
      hear(DEPART, "archiveAway");
      hear(ARRIVE, "pcIn");
      hear(INSERT - 20, "diskIn");
      hear(LIT, "screenOn");
      move(flyer, [
        { transform: pose(size, start.x, start.y, start.scale), opacity: 0, easing: "ease-out" },
        { offset: part(70), opacity: 1 },
        { offset: part(190), transform: pose(size, start.x + size * 0.14, start.y - size * 0.12, Math.max(0.5, start.scale * 1.3), 0, -5), opacity: 1, easing: "cubic-bezier(.4, 0, .2, 1)" },
        { offset: part(430), transform: pose(size, held.x, held.y, 1, 0, 3), easing: "ease-in-out" },
        { offset: part(ALIGN), transform: pose(size, held.x + size * 0.05, held.y - size * 0.05, 1, 0, 1), easing: "cubic-bezier(.5, 0, .2, 1)" },
        { transform: pose(size, slot.x, slot.y, slot.scale, TILT), opacity: 1 },
      ], { duration: INSERT });
      // It gives way a little before it rolls: something this heavy has to be pushed first.
      move(desk, [
        { transform: "none", easing: "ease-in-out" },
        { offset: 0.16, transform: "translateX(-3px)", easing: LEAVE },
        { transform: far },
      ], { delay: DEPART, duration: ARRIVE - DEPART });
      move(pc, [
        { transform: far, easing: SETTLE },
        { offset: 0.82, transform: "translateX(-5px)", easing: "ease-in-out" },
        { transform: "none" },
      ], { delay: ARRIVE, duration: 460 });
      change(INSERT, flyer, within);
      move(within, { transform: [inside(0), inside(0.12), inside(1.05), inside(1)], offset: [0, 0.2, 0.88, 1], easing: ["ease-out", "cubic-bezier(.45, 0, .7, .9)", "ease-out"] }, { delay: INSERT, duration: SEATED - INSERT });
      // The lock is felt in the whole housing.
      moves.push(pc.animate({ translate: ["0 0", "0 2px", "0 0"] }, { delay: SEATED - 20, duration: 110, easing: "ease-out" }));
      then(SEATED, seated);
      move(shade, { opacity: [1, 0.35, 0.5, 0], offset: [0, 0.3, 0.5, 1] }, { delay: LIT, duration: 130 });
      move(work, { opacity: [0, 1] }, { delay: LIT + 60, duration: 120, easing: "ease-out" });
    });
  }

  /** The disk goes home to `to`. The archive can be used as soon as it stands. */
  function away(item, to) {
    finish?.();
    const desk = deskOf();
    desk.removeAttribute("data-away");
    desk.inert = false;
    const end = () => (pc.hidden = true);
    if (isCalm() || !pc.offsetWidth) return end();
    return run(HOME, end, () => {
      const far = outside();
      const within = load(item);
      const [flyer, size] = launch(item);
      const slot = mouth(size);
      const goal = over(to, size);
      const inside = sunk(gate.clientWidth * 0.8);
      const wait = GONE - 20;
      const part = (time) => (time - wait) / (HOME - wait);
      to?.setAttribute("data-out", "");
      hear(0, "diskEject");
      hear(GONE, "pcOut");
      hear(RETURN, "archiveBack");
      move(shade, { opacity: [0, 1] }, { duration: 90 });
      move(within, { transform: [inside(1), inside(-0.04), inside(0)], offset: [0, 0.7, 1], easing: ["cubic-bezier(.2, .8, .3, 1)", "ease-in-out"] }, { delay: 40, duration: wait - 40 });
      change(wait, within, flyer);
      const held = { x: Math.max(size * 0.6, slot.x - size * 0.7), y: Math.max(size * 0.7, slot.y + size * 0.9) };
      move(flyer, [
        { transform: pose(size, slot.x, slot.y, slot.scale, TILT), opacity: 1, easing: "cubic-bezier(.3, 0, .2, 1)" },
        { offset: part(RETURN - 40), transform: pose(size, held.x, held.y, 0.95, 0, -4), opacity: 1, easing: "cubic-bezier(.45, 0, .15, 1)" },
        { offset: goal ? 0.88 : 0.8, opacity: 1 },
        { transform: goal ? pose(size, goal.x, goal.y, goal.scale) : pose(size, held.x, innerHeight + size, 0.8, 0, -8), opacity: goal ? 0 : 1 },
      ], { delay: wait, duration: HOME - wait });
      move(pc, [{ transform: "none", easing: LEAVE }, { transform: far }], { delay: GONE, duration: RETURN - GONE });
      move(desk, [
        { transform: far, easing: SETTLE },
        { offset: 0.84, transform: "translateX(-4px)", easing: "ease-in-out" },
        { transform: "none" },
      ], { delay: RETURN, duration: HOME - RETURN });
    });
  }

  // Whoever presses something does not want to watch the machines. The second press of a double click is no such press.
  for (const type of ["pointerdown", "keydown"]) addEventListener(type, () => performance.now() - since > 450 && finish?.(), true);
  addEventListener("resize", () => finish?.());

  return { enter, away, hurry: () => finish?.(), reset: () => (finish?.(), (pc.hidden = true)) };
}
