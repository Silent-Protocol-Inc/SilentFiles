// The slot that rises over the list while files are dragged in from the device. It says where they will go, or why they can't.
import { cue, h, isCalm } from "./dom.js";
import { play } from "./sound.js";
import { createSlot, createTape } from "./vcr.js";

export function createLanding() {
  const slot = createSlot();
  const tape = createTape("");
  const title = h("strong", {});
  const place = h("span", {});
  const node = h("div", { class: "landing" }, h("div", { class: "hatch" }, tape, slot), h("p", { role: "status" }, title, place));
  let up = false;
  let moves = []; // They hold their last picture, also while the sign is away, so the next time ends them first.
  const run = (what, ...how) => (moves.push(what.animate(...how)), moves.at(-1));

  function lower() {
    up = false;
    if (isCalm()) return node.remove();
    run(node, { transform: ["none", "translateY(1.25rem)"], opacity: [1, 0] }, { duration: 140, easing: "ease-in", fill: "forwards" }).onfinish = () => up || node.remove();
  }

  return {
    /** Called for every move of the pointer: `into` is the name of the folder, `refusal` the reason when there is none. */
    show(desk, { into, refusal, count }) {
      const label = count ? `${count} ${count === 1 ? "item" : "items"}` : "Your files";
      const texts = [refusal ? "Can't drop here" : "Drop to upload", refusal ?? `${label} into ${into}`];
      if (title.textContent !== texts[0]) title.textContent = texts[0];
      if (place.textContent !== texts[1]) place.textContent = texts[1];
      node.toggleAttribute("data-refused", Boolean(refusal));
      if (up) return;
      up = true;
      tape.querySelector("span").textContent = label;
      for (const old of moves.splice(0)) old.cancel();
      desk.append(node);
      play("grab");
      if (!isCalm()) run(node, { transform: ["translateY(2.5rem)", "none"], opacity: [0, 1] }, { duration: 260, easing: "cubic-bezier(.16, 1, .3, 1)" });
    },
    hide: () => up && lower(),
    /** The files were let go: the tape drops into the slot, and the flap falls shut behind it. */
    take() {
      if (!up) return;
      play("drop");
      if (isCalm()) return lower();
      const down = `translateY(${slot.offsetTop - tape.offsetTop}px)`;
      run(tape, [{ transform: "none", opacity: 1, easing: "cubic-bezier(.5, 0, .9, .6)" }, { offset: 0.4, transform: down, opacity: 1, easing: "cubic-bezier(.4, 0, .6, 1)" }, { transform: `${down} scale(.86)`, opacity: 0 }], { duration: 340, fill: "forwards" });
      cue(node, 400, () => up && lower());
    },
  };
}
