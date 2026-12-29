// Watching a video. The file becomes a tape, the television takes it, and the eye moves up to the screen until the set
// fills the view. The television stands still all the while. Where none is in view, as on a phone, the eye goes down from the
// files to a set that stands below them, and the tape goes in there.
// On a full screen only the film is left.
import { cue, h, icon, iconKey, isCalm, key } from "./dom.js";
import { turnable } from "./knob.js";
import { SKIP, swap, transport } from "./player.js";
import { nameOf } from "./server.js";
import { setting } from "./settings.js";
import { burst, hushFor, play, searching } from "./sound.js";
import { createSubtitles } from "./subtitles.js";
import { createTube } from "./tube.js";
import { createSlot, createTape, eject, exchange, fill, swallow } from "./vcr.js";

const LIP = 1.075; // The canvas is this much larger than its glass.
const BOOT = 440; // The recorder takes this long to thread a tape.
const LEAST = 380; // Static shows for at least this long, in milliseconds.
const SECOND = 500; // The second press of a double-click comes within this time.

const canvas = h("canvas", { "aria-hidden": "true" });
let tube; // One for all films: browsers allow only a few of them.
let stage;
let giveBack; // Ends the way home of the tape before

/** Gets the large screen ready, so the first film does not wait for it. */
export function prepare() {
  tube ??= createTube(canvas, () => stage?.setAttribute("data-plain", ""));
}

const STEPS = 20;
/** The volume knob, with a slider inside for the keyboard and for screen readers. `by` turns it some steps. */
function createDial(input, media) {
  const node = h("div", { class: "knob dial", title: "Volume", hidden: input.hidden }, input, h("i"));
  const at = () => Math.round(input.value * STEPS);
  const to = (step) => {
    input.value = step / STEPS;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const show = turnable(node, { steps: STEPS, spread: 270, at, to });
  node.addEventListener("pointerdown", () => input.focus({ preventScroll: true }));
  node.addEventListener("mousedown", (event) => event.preventDefault()); // The slider keeps the focus.
  media.addEventListener("volumechange", show);
  return { node, by: (steps) => to(Math.min(STEPS, Math.max(0, at() + steps))) };
}

/**
 * The way of the eye. It starts gently, takes longer to arrive than to leave, and grows by the same share in the same
 * time, because a picture that doubles looks like the same step at every size.
 */
const glide = (time) => {
  const t = 1 - (1 - time) ** 1.3;
  return t ** 3 * (t * (t * 6 - 15) + 10);
};
export const zoom = (from, to) => Array.from({ length: 41 }, (_, i) => from * (to / from) ** glide(i / 40));

/** The point that stays where it is when `from` grows into `to`, and how much it grows */
export function lens(from, to) {
  const factor = to.width / from.width;
  const still = (a, b) => (b - factor * a) / (1 - factor || 1e-6);
  return { factor, x: still(from.left, to.left), y: still(from.top, to.top) };
}

const finite = (animation) => Number.isFinite(animation.effect.getComputedTiming().endTime);

/**
 * Plays the video at `at`. `home(path)` finds what stands for a file on the page: the tape comes from there and goes back
 * there. `set` is the television of the page: `room`, everything the eye moves through, `screen`, `slot` and `tube`.
 * Resolves to the path of the last film as soon as the page is back.
 */
export function openCinema(paths, at, { download, home, set }) {
  giveBack?.();
  return new Promise((resolve) => {
    prepare();
    const video = h("video", { playsinline: true, preload: "auto" });
    hushFor(video);
    const subtitles = createSubtitles(video);
    const title = h("h2", { id: "cinema" });
    const place = h("p");
    const slot = createSlot();

    let turn = 0; // Counts the tapes. A scene stops when a newer one began.
    let began; // Starts the film once its picture is found
    let begun = false; // Whether the first scene is over
    let near; // Whether the eye has moved up to the television of the page
    let carried; // The tape on its way
    let leaving = false;
    let hurried = false; // Whether somebody pressed to skip the scene
    const opened = performance.now();
    const controls = transport(video, {
      onload(path, start) {
        title.textContent = title.title = nameOf(path);
        place.textContent = paths.length > 1 ? `Video ${paths.indexOf(path) + 1} of ${paths.length}` : "";
        video.setAttribute("aria-label", nameOf(path));
        began = start;
        void subtitles.load(path);
        void (turn++ ? change(path) : enter(path));
      },
    });

    const isFull = () => document.fullscreenElement === room;
    const whole = iconKey("full", "Full screen", async () => {
      if (isFull()) return document.exitFullscreen();
      if (room.requestFullscreen) return room.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
      video.webkitEnterFullscreen?.(); // iPhones only fill the screen with the video itself.
    });
    stage = h("div", { class: "glass screen", "data-plain": !tube.works() }, video, canvas, subtitles.node, h("span", { class: "buffering", "aria-hidden": "true" }));
    const dial = createDial(controls.volume, video);
    const front = h(
      "div",
      { class: "front" },
      h("div", { class: "readout" }, h("div", { class: "about" }, title, place), controls.status, controls.scrub),
      h("div", { class: "vcr" }, slot, h("i", { class: "vent" }), key([icon("eject"), "Eject"], () => leave(), { class: "eject", "data-sound": "panel" })),
      h("div", { class: "transport" }, controls.keys, h("div", { class: "keys side" }, controls.pace, subtitles.key, controls.mute, whole, iconKey("download", "Download", () => download(controls.path()))), dial.node),
    );
    const hull = h("i", { class: "case hull", "aria-hidden": "true" });
    const machine = h("div", { class: "theatre" }, hull, stage, front);
    const dim = h("i", { class: "dim", "aria-hidden": "true" });
    // A dialog itself may not fill the screen, so everything lies in a room inside it.
    const room = h("div", { class: "room", tabindex: "-1" }, dim, machine);

    const keys = {
      " ": () => controls.toggle.click(),
      k: () => controls.toggle.click(),
      ArrowLeft: () => controls.jump(-SKIP),
      ArrowRight: () => controls.jump(SKIP),
      ArrowUp: () => dial.by(2),
      ArrowDown: () => dial.by(-2),
      m: () => controls.mute.click(),
      f: () => whole.click(),
      c: () => subtitles.key.click(),
      n: () => controls.next.click(),
      p: () => controls.back.click(),
    };
    const dialog = h(
      "dialog",
      {
        class: "cinema",
        "aria-labelledby": "cinema",
        oncancel: (event) => (event.preventDefault(), leave()),
        // Browsers may close a dialog without asking when Escape is pressed again and again.
        onclose: () => !leaving && leave(),
        onkeydown(event) {
          event.stopPropagation(); // The folder behind has its own keys.
          stir();
          if (event.key === "Escape") return event.preventDefault(), leave();
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          // A slider keeps its arrows, and Space presses the key that has the focus.
          const { target } = event;
          if (event.key.startsWith("Arrow") && target.matches("input")) return;
          if (event.key === " " && target.closest("button")) return;
          const run = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
          if (!run) return;
          event.preventDefault();
          run();
        },
        onpointermove: () => stir(),
        onpointerdown: () => (stir(), performance.now() - opened > SECOND && hurry()),
      },
      room,
    );

    // The scenes

    /** Ends every movement at once. Whoever presses something does not want to watch the machine. */
    function hurry() {
      if (!room.hasAttribute("data-scene")) return;
      hurried = true;
      const moving = [...room.getAnimations({ subtree: true }), ...set.room.getAnimations({ subtree: true })];
      moving.filter(finite).forEach((one) => one.finish());
    }
    const hidden = () => document.hidden && hurry(); // The clock of a hidden page nearly stands still.

    /** A tape for the way, `grown` times as large as those in the slot `like` */
    function carry(path, like, grown = 1) {
      const tape = createTape(nameOf(path));
      tape.classList.add("carried");
      tape.style.fontSize = `${Number.parseFloat(getComputedStyle(like).fontSize) * grown}px`;
      return tape;
    }
    /** Lays the tape over the row of its file, inside the view. */
    function lay(tape, from) {
      const spot = from?.getBoundingClientRect() ?? { left: innerWidth / 2, top: innerHeight, height: 0 };
      const { width, height } = tape.getBoundingClientRect();
      tape.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, spot.left))}px`;
      tape.style.top = `${Math.max(8, Math.min(innerHeight - height - 8, spot.top + (spot.height - height) / 2))}px`;
    }

    /**
     * The tape is pulled out of the row of its file: it sticks a little, gives way, and is held up to the eye, lying flat
     * with its name to read. Resolves when it has been shown.
     */
    async function pull(tape, small) {
      const { width, height } = tape.getBoundingClientRect();
      const within = (scale, x, y) => `translate(${x}px, ${y}px) scale(${scale})`;
      const start = within(small, (-width * (1 - small)) / 2, 0); // As large as its row, at the left end
      const room = Math.min(innerWidth - 8 - width - Number.parseFloat(tape.style.left), 28);
      const held = (scale) => within(scale, Math.max(0, room), -Math.min(height * 0.35, 20));
      tape.dataset.home = start;
      play("vhsOut");
      const shown = tape.animate(
        [
          { transform: start, opacity: 0 },
          { offset: 0.1, transform: start, opacity: 1, easing: "cubic-bezier(.3, 0, .6, 1)" },
          { offset: 0.24, transform: within(small * 1.03, (-width * (1 - small)) / 2 + 7, 0), opacity: 1, easing: "cubic-bezier(.2, .75, .2, 1)" },
          { offset: 0.66, transform: held(1), opacity: 1, easing: "ease-in-out" },
          { transform: held(1.015), opacity: 1 },
        ],
        { duration: 780, fill: "forwards" },
      );
      await shown.finished.catch(() => {}); // Called off
    }

    /** Measured with the page at its own size. */
    let view;
    function measure() {
      set.room.style.scale = machine.style.scale = "";
      view = lens(set.screen.getBoundingClientRect(), canvas.getBoundingClientRect());
      const { left, top } = machine.getBoundingClientRect();
      set.room.style.transformOrigin = `${view.x}px ${view.y}px`;
      machine.style.transformOrigin = `${view.x - left}px ${view.y - top}px`;
    }
    /**
     * Moves the eye to the screen, or back. The page and the set grow about the same point and at the same rate, so the
     * glass of the one stays on the glass of the other. It starts from wherever the eye is.
     */
    function travel(there, duration) {
      const now = Number.parseFloat(getComputedStyle(set.room).scale) || 1;
      const goal = there ? view.factor : 1;
      const shades = [dim, hull, front].map((node) => [node, getComputedStyle(node).opacity]);
      const move = (node, frames) => node.animate(frames, { duration, fill: "both" });
      const all = [
        move(set.room, { scale: zoom(now, goal) }),
        move(machine, { scale: zoom(now / view.factor, goal / view.factor) }),
        ...shades.map(([node, from]) =>
          // The front comes in when the real one has grown large, and leaves before it gets small.
          node.animate({ opacity: node === dim ? (there ? [from, from, 1] : [from, 0, 0]) : there ? [from, from, 1, 1] : [from, 0, 0], ...(node !== dim && there && { offset: [0, 0.42, 0.62, 1] }) }, { duration, fill: "both", easing: "linear" }),
        ),
      ];
      near = there;
      return Promise.all(all.map((one) => one.finished)).then(() => {
        if (near !== there) return;
        set.room.style.scale = there ? goal : "";
        machine.style.scale = there ? "" : 1 / view.factor;
        [dim, hull, front].forEach((node) => (node.style.opacity = there ? "" : 0));
        all.forEach((one) => one.cancel());
      }, () => {});
    }

    const arrived = () => !leaving && tube.coarse(false);

    /** Lowers the eye from the files to the set below them, or raises it again. Both pass by at the same speed. */
    function tilt(down, duration, delay = 0) {
      const way = Array.from({ length: 41 }, (_, i) => (down ? glide(i / 40) : 1 - glide(i / 40)) * innerHeight);
      const timing = { duration, delay, fill: "both" };
      const all = [
        set.room.animate({ transform: way.map((y) => `translateY(${-y}px)`) }, timing),
        machine.animate({ transform: way.map((y) => `translateY(${innerHeight - y}px)`) }, timing),
        dim.animate({ opacity: down ? [0, 0, 1] : [1, 0, 0] }, timing),
      ];
      cue(machine, delay, () => play("glide", 0, 1, "recorder"));
      return Promise.all(all.map((one) => one.finished)).then(() => down && all.forEach((one) => one.cancel()), () => {});
    }

    /** Waits until the film can be shown, with static on the glass, then lets it start. */
    async function find(mine) {
      const since = performance.now();
      if (video.readyState < 3 && !video.error) {
        const found = searching();
        await new Promise((done) => ["canplay", "error"].forEach((type) => video.addEventListener(type, done, { once: true })));
        found?.();
      }
      const rest = LEAST - (performance.now() - since);
      if (rest > 0 && !isCalm()) await new Promise((done) => setTimeout(done, rest));
      if (mine !== turn) return;
      room.removeAttribute("data-scene");
      if (video.error) return; // The static stays, and the display says why.
      tube.snow(false);
      burst("signal");
      began();
    }

    async function enter(path) {
      const mine = turn;
      const from = home(path);
      const seen = set.slot.offsetWidth && set.screen.offsetWidth;
      room.setAttribute("data-scene", "");
      document.body.append(dialog);
      document.documentElement.setAttribute("data-cinema", "");
      dialog.showModal();
      tube.coarse(!isCalm());
      tube.rest(Boolean(seen) && !isCalm()); // Nobody sees it before the tape is in.
      tube.setSignal(signal());
      tube.show(video);
      tube.snow(true);
      if (seen) measure();
      if (isCalm()) {
        fill(slot, createTape(nameOf(path))).parentNode.setAttribute("data-loaded", "");
        if (seen) (set.room.style.scale = view.factor), (near = true);
      } else {
        const target = seen ? set.slot : slot;
        const own = target.querySelector(".flap").offsetWidth;
        const grown = Math.max(1, Math.min(1.8, 460 / own, (innerWidth - 24) / own));
        carried = carry(path, target, grown);
        room.append(carried);
        lay(carried, from);
        from?.setAttribute("data-out", "");
        const pulled = pull(carried, 0.9 / grown);
        if (seen) {
          machine.style.visibility = "hidden";
          [dim, hull, front].forEach((node) => (node.style.opacity = 0)); // Until the eye moves
        } else {
          await tilt(true, 640, 260); // Once the tape is out of its row
        }
        await pulled;
        if (mine !== turn) return;
        if (hurried) fill(target, createTape(nameOf(path)));
        else await swallow(target, carried);
        carried.remove();
        carried = undefined;
        if (mine !== turn) return;
        target.setAttribute("data-loaded", "");
        play("thread");
        if (seen) {
          fill(slot, createTape(nameOf(path)));
          slot.setAttribute("data-loaded", "");
          machine.style.visibility = "";
          machine.style.scale = 1 / view.factor; // On the glass of the page
          set.tube.rest(true);
          tube.rest(false);
          // The recorder threads the tape and the set looks for the picture. Only then does the eye move.
          if (!hurried) await new Promise((done) => cue(machine, BOOT, done));
          if (mine !== turn) return;
          void travel(true, hurried ? 420 : 980).then(arrived);
        } else arrived();
      }
      begun = true;
      controls.toggle.focus({ preventScroll: true });
      await find(mine);
    }

    /** Another tape, in front of the screen */
    async function change(path) {
      const mine = turn;
      if (!begun) {
        // The first one had not even arrived.
        hurry();
        carried?.remove();
        carried = undefined;
        begun = true;
        machine.style.visibility = "";
        tube.rest(false);
        if (set.slot.offsetWidth && !near) set.tube.rest(true), void travel(true, 420).then(arrived);
        else arrived();
      }
      room.setAttribute("data-scene", "");
      tube.show(video);
      tube.snow(true);
      const tape = createTape(nameOf(path));
      if (isCalm()) fill(slot, tape);
      else await exchange(slot, tape);
      if (mine === turn) await find(mine);
    }

    async function leave() {
      if (leaving) return hurry();
      leaving = true;
      turn++;
      const last = controls.path();
      const seen = near && set.slot.offsetWidth;
      controls.stop();
      room.setAttribute("data-scene", "");
      room.removeAttribute("data-full");
      if (isFull()) await document.exitFullscreen().catch(() => {});
      let back = true; // Whether the television has a tape to give back
      if (carried) {
        // Called off on its way: it goes back to where it is from.
        back = false;
        const { transform } = getComputedStyle(carried);
        carried.getAnimations().forEach((one) => one.cancel());
        machine.style.visibility = "hidden";
        play("vhsBack");
        const { finished } = carried.animate({ transform: [transform, carried.dataset.home], opacity: [1, 1, 0] }, { duration: 300, easing: "cubic-bezier(.45, 0, .15, 1)", fill: "forwards" });
        await finished.catch(() => {});
      } else if (!isCalm()) {
        tube.coarse(true);
        tube.snow(true);
        burst("glitch");
        await new Promise((done) => cue(machine, 170, done)); // The signal is gone before the eye moves.
        if (seen) await travel(false, 640);
        else {
          await tilt(false, 480);
        }
      }
      for (const [target, type, run] of listeners) target.removeEventListener(type, run);
      clearTimeout(resting);
      clearTimeout(waiting);
      document.documentElement.removeAttribute("data-cinema");
      Object.assign(set.room.style, { scale: "", transformOrigin: "" });
      set.room.getAnimations().forEach((one) => one.cancel());
      if (dialog.open) dialog.close();
      dialog.remove();
      tube.show(document.createElement("canvas"));
      set.tube.rest(false);
      set.slot.removeAttribute("data-loaded");
      resolve(last);
      if (back && seen && !isCalm()) void bringHome(last);
      else document.querySelectorAll("[data-out]").forEach((node) => node.removeAttribute("data-out"));
    }

    /** The television gives the tape back, and it becomes its file again. The page can be used all the while. */
    async function bringHome(path) {
      const tape = carry(path, set.slot);
      let over = false;
      giveBack = () => {
        over = true;
        giveBack = undefined;
        tape.remove();
        set.slot.querySelector(".video")?.remove();
        document.querySelectorAll("[data-out]").forEach((node) => node.removeAttribute("data-out"));
      };
      fill(set.slot, createTape(nameOf(path)));
      document.querySelectorAll("[data-out]").forEach((node) => node.removeAttribute("data-out"));
      home(path)?.setAttribute("data-out", ""); // Another film may have been the last one.
      await eject(set.slot);
      if (over) return;
      const inside = set.slot.querySelector(".video").getBoundingClientRect();
      set.slot.querySelector(".video").remove();
      document.body.append(tape);
      Object.assign(tape.style, { left: `${inside.left}px`, top: `${inside.top}px` });
      const spot = home(path)?.getBoundingClientRect();
      const visible = spot && spot.top > 0 && spot.bottom < innerHeight;
      const goal = visible ? `translate(${spot.left - inside.left}px, ${spot.top + (spot.height - inside.height) / 2 - inside.top}px)` : "translateY(2.5rem)";
      const way = { duration: visible ? 460 : 260, easing: "cubic-bezier(.5, 0, .15, 1)", fill: "forwards" };
      tape.animate({ transform: ["none", goal] }, way);
      tape.animate({ opacity: visible ? [1, 1, 1, 0] : [1, 0] }, { ...way, easing: "linear" });
      cue(tape, way.duration * 0.75, () => document.querySelectorAll("[data-out]").forEach((node) => node.removeAttribute("data-out")));
      await new Promise((done) => cue(tape, way.duration, done));
      if (!over) giveBack();
    }

    // Full screen: the eye goes on through the bezel until only the film is left, and comes back the same way.
    async function filled() {
      const full = isFull();
      swap(whole, full ? "unfull" : "full", full ? "Leave full screen" : "Full screen");
      stir();
      room.removeAttribute("data-full");
      if (leaving) return;
      if (!isCalm() && video.videoWidth) {
        const box = canvas.getBoundingClientRect();
        const shape = video.videoWidth / video.videoHeight;
        const [wide, tall] = [box.width / LIP, box.height / LIP];
        const width = Math.min(wide, tall * shape);
        const film = { width, left: box.left + (box.width - width) / 2, top: box.top + (box.height - width / shape) / 2 };
        const most = Math.min(innerWidth, innerHeight * shape);
        const { factor, x, y } = lens(film, { width: most, left: (innerWidth - most) / 2, top: (innerHeight - most / shape) / 2 });
        const { left, top } = machine.getBoundingClientRect();
        const transformOrigin = `${x - left}px ${y - top}px`;
        const scale = full ? zoom(1, factor) : zoom(factor, 1);
        const move = machine.animate({ scale, transformOrigin: [transformOrigin, transformOrigin] }, { duration: 460 });
        await move.finished.catch(() => {});
      }
      if (full && isFull()) room.setAttribute("data-full", "");
    }
    // On a full screen the keys leave when nobody moves and the video plays.
    let resting;
    function stir() {
      room.removeAttribute("data-resting");
      clearTimeout(resting);
      resting = setTimeout(() => {
        if (isFull() && !video.paused && !front.matches(":hover")) room.setAttribute("data-resting", "");
      }, 2500);
    }
    // The turning reel shows only when the video really waits, and not for the blink between two pictures.
    let waiting;
    const wait = (on) => {
      clearTimeout(waiting);
      if (on) waiting = setTimeout(() => !room.hasAttribute("data-scene") && stage.setAttribute("aria-busy", "true"), 250);
      else stage.removeAttribute("aria-busy");
    };
    const resized = () => {
      if (!near || leaving || isFull()) return;
      if (!set.slot.offsetWidth) return (set.room.style.scale = ""), (near = false);
      measure();
      set.room.style.scale = view.factor;
    };
    const signal = () => (setting("signal") === "standby" ? "full" : setting("signal"));
    const listeners = [
      [document, "fullscreenchange", filled],
      [document, "visibilitychange", hidden],
      [window, "resize", resized],
      ...["play", "pause"].map((type) => [video, type, stir]),
      ...["loadeddata", "seeked", "play"].map((type) => [video, type, () => tube.wake()]),
      ...["waiting"].map((type) => [video, type, () => wait(true)]),
      ...["playing", "canplay", "error", "emptied"].map((type) => [video, type, () => wait(false)]),
    ];
    for (const [target, type, run] of listeners) target.addEventListener(type, run);

    let touched = false;
    stage.addEventListener("pointerdown", (event) => (touched = room.hasAttribute("data-scene") || (event.pointerType === "touch" && room.hasAttribute("data-resting"))), true);
    stage.addEventListener("click", () => {
      // During the scene, and on a resting screen, the first touch does only that.
      if (!touched) controls.toggle.click();
      touched = false;
    });
    stage.addEventListener("dblclick", () => performance.now() - opened > 2 * SECOND && !room.hasAttribute("data-scene") && whole.click());

    controls.play(paths, at);
  });
}
