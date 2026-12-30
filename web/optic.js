// The way of a picture into the slide viewer and out again. It comes out of its row as a mounted slide, the viewer is
// pushed in from the right, takes the slide through the slot on its front, and the eye moves up to it.
import { cue, h } from "./dom.js";
import { zoom } from "./cinema.js";
import { pictureUrl } from "./server.js";
import { play } from "./sound.js";

export const TILT = 56; // Degrees. How far the slide lies back when it goes into the slot
const GLIDE = "cubic-bezier(.45, 0, .15, 1)";
const SETTLE = "cubic-bezier(.12, .78, .2, 1)";
// When each part begins, in milliseconds. They overlap, and the whole takes a second and a half.
const ARRIVE = 110, ALIGN = 390, INSERT = 690, SEATED = 900, NEARER = 1010, NEAR = 1480;

/** A mounted slide. The picture itself is the film in it. */
export function createSlide({ path, label }) {
  const film = h("img", { src: pictureUrl(path), alt: "", draggable: "false" });
  const slide = h("div", { class: "slide", "aria-hidden": "true" }, h("div", { class: "film" }, film), h("span", {}, label));
  const shape = () => film.naturalWidth && slide.style.setProperty("--shape", Math.min(1.5, Math.max(0.67, film.naturalWidth / film.naturalHeight)));
  film.addEventListener("load", shape);
  film.addEventListener("error", () => film.remove());
  if (film.complete) shape();
  return slide;
}

/** The same pose at every size: the vanishing point moves along. */
export const lean = (size, angle, turn = 0) => `rotate(${turn}deg) perspective(${size * 4}px) rotateX(${angle}deg)`;
export const pose = (size, x, y, scale, angle = 0, turn = 0) => `translate(${x - size / 2}px, ${y - size / 2}px) scale(${scale}) ${lean(size, angle, turn)}`;

/** A thing as it lies over its file */
export function over(from, size) {
  const node = from?.querySelector?.(".type, .icon, img") ?? from;
  const box = node?.isConnected && node.getBoundingClientRect();
  if (!box?.width || box.bottom < 0 || box.top > innerHeight) return;
  return { x: box.left + box.width / 2, y: box.top + box.height / 2, scale: Math.min(3, Math.max(0.2, Math.min(box.width, box.height) / size)) };
}
/** Something of `size` in a slot, from above it to deep inside */
export const sunk = (size) => (part) => `translateY(${size * (0.17 + part * 0.66)}px) ${lean(size, TILT)}`;

/** `view` is what the eye moves through, `device` stands in it, `gate` ends in the slot, and `dim` lies over the page. `lies()` tells whether the viewer lies on its side at the end. */
export function createScene({ room, view, device, gate, dim, lies }) {
  let sounds = [];
  let events = [];
  let flyer; // The slide on its way
  let within; // The slide in the slot
  let phase = "none"; // none, flying, seated
  const hear = (time, name) => sounds.push(cue(room, time, () => play(name)));
  const then = (time, run) => events.push(cue(room, time, run));
  const move = (node, frames, options) => node.animate(frames, { fill: "both", ...options });
  /** Whether they came to their end and were not called off */
  const ended = (animations) => Promise.all(animations.map((one) => one.finished)).then(() => true, () => false);
  /** How small the viewer is while the slide goes in */
  const bench = () => (lies() ? (innerWidth / innerHeight) * 0.97 : matchMedia("(max-aspect-ratio: 4/5)").matches ? 0.82 : 0.62);
  const outside = () => `translateX(${innerWidth / bench()}px)`;
  /** The eye between the bench and the glass. A viewer that ends on its side turns on the way. */
  const eye = (from, to) => {
    const near = bench();
    return zoom(from, to).map((scale) => `rotate(${lies() ? (90 * Math.log(scale / near)) / Math.log(1 / near) : 0}deg) scale(${scale})`);
  };

  /** Where the slide stands on the slot, in front of the viewer on the bench */
  function mouth(size) {
    const box = gate.getBoundingClientRect();
    const scale = (box.width * 0.8) / size;
    return { x: box.left + box.width / 2, y: box.bottom - size * scale * 0.33, scale };
  }
  const launch = (item) => {
    flyer = createSlide(item);
    room.append(flyer);
    return flyer.offsetWidth;
  };
  const load = (item) => gate.replaceChildren((within = createSlide(item)));
  function still() {
    sounds.forEach((stop) => stop());
    sounds = [];
  }

  /** What was still to come does not happen any more. */
  function forget() {
    still();
    events.forEach((stop) => stop());
    events = [];
  }

  /** Brings the picture in. `seated` runs when the slide has locked. Resolves with the eye in front of the glass. */
  async function enter(item, from, seated) {
    const near = bench();
    phase = "flying";
    view.style.transform = `scale(${near})`;
    load(item);
    const size = launch(item);
    const start = over(from, size) ?? { x: innerWidth / 2, y: innerHeight + size, scale: 0.6 };
    const slot = mouth(size);
    const inside = sunk(gate.clientWidth * 0.8);
    // Lifted off its row, held up to be seen, then set on the slot.
    const lifted = { x: start.x + size * 0.12, y: start.y - size * 0.1, scale: start.scale * 1.25 };
    const held = { x: start.x + (slot.x - start.x) * 0.45, y: Math.max(size * 0.6, Math.min(start.y, slot.y) - size * 0.35) };
    from?.setAttribute("data-out", "");
    hear(0, "slideOut");
    hear(ARRIVE, "viewerIn");
    hear(INSERT - 20, "slideIn");
    const part = (time) => time / INSERT;
    move(flyer, [
      { transform: pose(size, start.x, start.y, start.scale), opacity: 0, easing: "ease-out" },
      { offset: part(60), opacity: 1 },
      { offset: part(170), transform: pose(size, lifted.x, lifted.y, lifted.scale, 0, -4), opacity: 1, easing: "cubic-bezier(.4, 0, .3, 1)" },
      { offset: part(ALIGN), transform: pose(size, held.x, held.y, 1, 0, -7), easing: "cubic-bezier(.5, 0, .2, 1)" },
      { transform: pose(size, slot.x, slot.y, slot.scale, TILT), opacity: 1 },
    ], { duration: INSERT });
    then(INSERT, () => ((flyer.style.visibility = "hidden"), (within.style.visibility = "visible")));
    move(within, { transform: [inside(0), inside(0.12), inside(1.05), inside(1)], offset: [0, 0.2, 0.88, 1], easing: ["ease-out", "cubic-bezier(.45, 0, .7, .9)", "ease-out"] }, { delay: INSERT, duration: SEATED - INSERT });
    // Heavy: it comes in fast, brakes for long, and leans a little into the stop.
    move(device, [
      { transform: `${outside()} rotate(0deg)`, easing: SETTLE },
      { offset: 0.8, transform: "translateX(-5px) rotate(-.35deg)", easing: "ease-in-out" },
      { transform: "translateX(0) rotate(0deg)" },
    ], { delay: ARRIVE, duration: 480 });
    // The lock of the slide is felt in the whole housing.
    device.animate({ translate: ["0 0", "0 3px", "0 0"] }, { delay: SEATED - 20, duration: 110, easing: "ease-out" });
    move(dim, { opacity: [0, 0.82, 0.82, 1], offset: [0, 0.4, NEARER / NEAR, 1] }, { duration: NEAR });
    then(SEATED, () => ((phase = "seated"), seated()));
    const nearer = move(view, { transform: eye(near, 1) }, { delay: NEARER, duration: NEAR - NEARER });
    if (await ended([nearer])) rest();
  }
  /** In front of the glass, with nothing moving */
  function rest() {
    phase = "seated";
    view.style.transform = "";
    dim.style.opacity = 1;
    for (const node of [view, device, dim]) node.getAnimations().forEach((one) => one.cancel());
    flyer?.remove();
    gate.replaceChildren(); // Deep inside, where nobody sees it
  }

  /** The eye goes back until the whole viewer is in sight. */
  async function back() {
    if (phase !== "seated") return;
    forget();
    const { a, b } = new DOMMatrix(getComputedStyle(view).transform);
    const shade = getComputedStyle(dim).opacity;
    rest();
    const near = bench();
    const far = move(view, { transform: eye(Math.hypot(a, b), near) }, { duration: 340 });
    move(dim, { opacity: [shade, 0.82] }, { duration: 340 });
    await ended([far]);
    view.style.transform = `scale(${near})`;
    dim.style.opacity = 0.82;
    [view, dim].forEach((node) => node.getAnimations().forEach((one) => one.cancel()));
  }

  /** The slide goes home to `to`, the viewer leaves to the right. The page can be used all the while. */
  async function away(item, to) {
    forget();
    const flying = phase === "flying";
    phase = "none";
    const shade = getComputedStyle(dim).opacity;
    const place = getComputedStyle(device).transform;
    let size, begin, wait;
    if (flying) {
      // Called off on its way: it turns round where it is.
      [size, begin, wait] = [flyer.offsetWidth, getComputedStyle(flyer).transform, 0];
    } else {
      flyer?.remove();
      load(item);
      within.style.visibility = "visible";
      size = launch(item);
      const slot = mouth(size);
      const inside = sunk(gate.clientWidth * 0.8);
      [begin, wait] = [pose(size, slot.x, slot.y, slot.scale, TILT), 190];
      hear(0, "slideEject");
      move(within, { transform: [inside(1), inside(-0.04), inside(0)], offset: [0, 0.7, 1], easing: ["cubic-bezier(.2, .8, .3, 1)", "ease-in-out"] }, { duration: wait });
      flyer.style.visibility = "hidden";
      then(wait, () => ((within.style.visibility = "hidden"), (flyer.style.visibility = "visible")));
    }
    for (const node of [flyer, device, dim, view]) node.getAnimations().forEach((one) => one.cancel());
    const goal = over(to, size);
    const matrix = new DOMMatrix(begin);
    const end = goal ? pose(size, goal.x, goal.y, goal.scale) : `translate(0px, ${innerHeight * 0.12}px) ${matrix}`;
    const home = move(flyer, [
      { transform: begin, opacity: 1, easing: GLIDE },
      ...(goal && !flying ? [{ offset: 0.4, transform: pose(size, matrix.e + size / 2 + (goal.x - matrix.e - size / 2) * 0.3, Math.max(size * 0.6, matrix.f), 0.92, 0, 5), opacity: 1, easing: GLIDE }] : []),
      { offset: goal ? 0.86 : 0.3, opacity: 1 },
      { transform: end, opacity: 0 },
    ], { delay: wait, duration: goal ? 430 : 260 });
    hear(wait + 40, "viewerOut");
    const out = move(device, { transform: [place === "none" ? "translateX(0)" : place, outside()] }, { delay: wait + 40, duration: 400, easing: "cubic-bezier(.55, 0, .85, .5)" });
    move(dim, { opacity: [shade, 0] }, { delay: wait, duration: 400, easing: "ease-in-out" });
    then(wait + 330, () => document.querySelectorAll("[data-out]").forEach((node) => node.removeAttribute("data-out")));
    await ended([home, out]);
  }

  /** Ends every movement at once. Whoever presses something does not want to watch the machine. */
  function hurry() {
    still();
    room.getAnimations({ subtree: true }).filter((one) => Number.isFinite(one.effect.getComputedTiming().endTime)).forEach((one) => one.finish());
  }
  return { enter, back, away, hurry, isFlying: () => phase === "flying" };
}
