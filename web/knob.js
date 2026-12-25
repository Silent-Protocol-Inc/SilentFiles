// Knobs that turn under the hand and snap from step to step, like a rotary switch.
import { isCalm } from "./dom.js";

const LEAVE = 0.6; // How far towards the next step the hand must turn before the knob jumps
const GIVE = 0.45; // How much of that way the knob itself moves: it holds on to its step

/**
 * Lets `node` be turned. `steps` is the number of jumps between its two ends, `spread` the degrees between them. `at()`
 * tells the step it is on, `to(step)` chooses one. Returns `show()`, to be called when the step has changed elsewhere.
 */
export function turnable(node, { steps, spread, at, to }) {
  let last; // The angle of the hand, while it holds the knob
  let hand = 0; // Where the hand is, counted in steps
  let turned = false;
  const show = (lean = 0) => {
    node.style.setProperty("--turn", `${((at() + lean) / steps - 0.5) * spread}deg`);
    node.style.setProperty("--level", `${(at() / steps) * spread}deg`);
  };
  const angle = ({ clientX, clientY }) => {
    const { left, top, width, height } = node.getBoundingClientRect();
    const [x, y] = [clientX - left - width / 2, clientY - top - height / 2];
    return Math.hypot(x, y) < 5 ? undefined : (Math.atan2(y, x) * 180) / Math.PI; // The middle has no direction.
  };
  const move = (step) => {
    const next = Math.min(steps, Math.max(0, step));
    if (next === at()) return;
    to(next);
    if (!isCalm()) navigator.vibrate?.(8);
  };

  node.addEventListener("pointerdown", (event) => {
    if (event.button) return;
    node.setPointerCapture(event.pointerId);
    [last, hand, turned] = [angle(event) ?? null, at(), false];
  });
  node.addEventListener("pointermove", (event) => {
    if (last === undefined) return;
    const now = angle(event);
    if (now === undefined) return;
    if (last !== null) hand += (((((now - last) % 360) + 540) % 360) - 180) / (spread / steps);
    last = now;
    hand = Math.min(steps + LEAVE, Math.max(-LEAVE, hand)); // The ends hold.
    if (Math.abs(hand - at()) < 0.15 && !turned) return;
    turned = true;
    node.setAttribute("data-turning", "");
    if (Math.abs(hand - at()) > LEAVE) move(Math.round(hand));
    show((hand - at()) * GIVE);
  });
  for (const type of ["pointerup", "pointercancel"]) {
    node.addEventListener(type, () => {
      last = undefined;
      node.removeAttribute("data-turning");
      show();
    });
  }
  // The click at the end of a turn is not a press.
  node.addEventListener("click", (event) => turned && event.detail && (event.stopImmediatePropagation(), event.preventDefault()), true);
  let rolled = 0;
  node.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      rolled += event.deltaMode ? event.deltaY * 40 : event.deltaY;
      if (Math.abs(rolled) < 40) return;
      move(at() - Math.sign(rolled));
      rolled = 0;
      show();
    },
    { passive: false },
  );
  show();
  return () => !node.hasAttribute("data-turning") && show();
}
