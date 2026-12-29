// Small building blocks. Text only ever becomes text nodes and attributes, never HTML.

const ICONS = new URL("icons.svg", import.meta.url).pathname;

export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
    else if (value === true) node.setAttribute(name, "");
    else if (value !== false && value != null) node.setAttribute(name, value);
  }
  node.append(...children.flat(Infinity).filter((child) => child != null && child !== false));
  return node;
}

export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `${ICONS}#${name}`);
  svg.append(use);
  return svg;
}

export const plain = (label, onclick, props = {}) => h("button", { type: "button", onclick, ...props }, label);

/** A raised key: the target stays put while the face travels down into its shadow. */
export const face = (...label) => h("span", { class: "face" }, ...label);
export const key = (label, onclick, { class: name = "", ...props } = {}) =>
  plain(face(label), onclick, { ...props, class: `key ${name}` });
export const iconKey = (name, label, onclick, props = {}) =>
  key(icon(name), onclick, { "aria-label": label, title: label, ...props, class: `square ${props.class ?? ""}` });
export const iconButton = (name, label, onclick, props = {}) =>
  plain(icon(name), onclick, { "aria-label": label, title: label, class: "icon", ...props });

/**
 * Calls `happen` once `time` milliseconds of the animations that start now have passed. It runs on the clock of the
 * pictures, so a late frame moves the sound with it. Returns what calls it off.
 */
export function cue(node, time, happen) {
  const clock = node.animate([], { duration: time });
  clock.finished.then(happen, () => {});
  return () => clock.cancel();
}

export const FINGER = matchMedia("(pointer: coarse)");
/** The width is not a media query: Safari updates those only after it reports the new size. */
export const isPhone = () => FINGER.matches && Math.min(innerWidth, innerHeight) <= 720;
export const isCalm = () => document.documentElement.dataset.motion === "reduce";

/**
 * Takes something away the way it came. It counts as gone at once: it can no longer be pressed or read. With `keyframes`
 * it moves by them; without, its own transition ends first.
 */
export function gone(node, keyframes, duration = 150) {
  if (isCalm() || !node.isConnected) return node.remove();
  node.inert = true;
  node.setAttribute("aria-hidden", "true");
  if (keyframes) node.animate(keyframes, { duration, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" });
  setTimeout(() => node.remove(), duration);
}
export const SINK = { opacity: [1, 0], transform: ["none", "translateY(14px) scale(.98)"] };

const RELEASE = [
  { transform: "translateY(3px) scale(.95)" },
  { transform: "translateY(-1.5px) scale(1.018)", offset: 0.43 },
  { transform: "translateY(.4px) scale(.996)", offset: 0.73 },
  { transform: "none" },
];
let pressed;
const release = (target) => {
  if (target && !target.disabled && !isCalm()) target.querySelector(".face").animate(RELEASE, { duration: 320 });
};
addEventListener("pointerdown", (event) => (pressed = event.target.closest?.(".key")), true);
addEventListener("pointercancel", () => (pressed = undefined), true);
addEventListener("pointerup", () => (release(pressed), (pressed = undefined)), true);
// A press from the keyboard has no pointer.
addEventListener("click", (event) => event.detail === 0 && release(event.target.closest?.(".key")), true);

let slowOnes = 0;

/** Whether one page may turn into the next: not when motion is unwanted, unknown to the browser, or too much for the computer */
export const canTransition = () => !isCalm() && slowOnes < 2 && Boolean(document.startViewTransition);

/** Starts a view transition. Without a graphics card it can crawl. Then it is cut short, and after two such times there are no more. */
export function transition(draw) {
  const change = document.startViewTransition(draw);
  change.ready.then(
    () => {
      const from = performance.now();
      let frames = 0;
      requestAnimationFrame(function count(now) {
        frames++;
        if (now - from < 300) return requestAnimationFrame(count);
        if (frames >= 6) return;
        slowOnes++;
        change.skipTransition();
      });
    },
    () => {}, // A newer change took over.
  );
  return change;
}

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
export function amount(bytes) {
  const names = ["B", "kB", "MB", "GB", "TB"];
  let at = 0;
  for (; bytes >= 1000 && at < 4; at++) bytes /= 1000;
  return `${number.format(at ? bytes : Math.round(bytes))} ${names[at]}`;
}
