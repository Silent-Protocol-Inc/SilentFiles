// The slide viewer: looking at pictures. One place holds what is shown and how large; the viewer, the view close to its
// glass and the full screen with nothing but the picture only show it. optic.js moves the slide and the viewer.
import { lens, zoom as growth } from "./cinema.js";
import { FINGER, amount, h, icon, iconKey, isCalm, isPhone, key } from "./dom.js";
import { createScene } from "./optic.js";
import { swap } from "./player.js";
import { pictureUrl } from "./server.js";
import { setting } from "./settings.js";
import { play } from "./sound.js";

const MOST = 16;
const STEP = 1.4;
const SWIPE = 60; // pixels
const SECOND = 500; // The second press of a double-click comes within this time.
const RIM = 14; // The mount around the picture, in pixels
const SEAT = 380; // One slide is taken out and the next has locked, in milliseconds.
const DARK = 0.78;
const GUESS = 120; // So long the scene waits for the shape of the picture on a phone, in milliseconds.
const STANDBY = "Optical standby"; // On the display while no slide is in

let clear; // Ends the way home of the slide before

/**
 * `items` are the pictures around the one at `at`: {path, label, size}. `home(path)` finds what stands for a picture on
 * the page: the slide comes from there and goes back there. Resolves to the last one as soon as the page is back.
 */
export function openViewer(items, at, { download, home }) {
  clear?.();
  return new Promise((resolve) => {
    const shade = h("i", { class: "shade" });
    const stage = h("div", { class: "stage", tabindex: "0", "aria-label": "Picture. Use plus, minus and the arrow keys." }, shade, h("i", { class: "pane-glass" }));
    const title = h("h2", { id: "viewer" });
    const place = h("p", { "aria-live": "polite" });
    const facts = h("span");
    const percent = h("output", { "aria-label": "Zoom" });
    let image; // The picture, and the mount it is in
    let plate;
    let turn = 0; // Counts the slides. What belongs to an older one is left out.
    let ready = false; // Whether the picture can be shown
    let seated = false; // Whether its slide has locked
    let full = false;
    let leaving = false;
    let lying = false; // Whether the whole viewer lies on its side
    let flipping = false;
    let begun = false; // Whether the scene has started
    let unwanted = false; // Whether it was closed before that
    const entered = Promise.withResolvers(); // Until the eye is in front of the glass

    /** On a phone held upright a wide picture has the viewer on its side: it fills the screen, also with the turning of the phone locked. The settings can keep it upright. */
    const mayLie = () => isPhone() && innerHeight > innerWidth && setting("viewer") === "turn";
    const wants = () => mayLie() && image.naturalWidth > image.naturalHeight;
    const turned = () => (lying ? "rotate(90deg)" : "");
    /** A point and a box of the screen, as the viewer has them */
    const point = ({ clientX, clientY }) => (lying ? { x: clientY, y: innerWidth - clientX } : { x: clientX, y: clientY });
    const boxOf = (node) => {
      const box = node.getBoundingClientRect();
      return lying ? { left: box.top, top: innerWidth - box.right, width: box.height, height: box.width } : box;
    };
    /** Lays the viewer on its side or puts it upright. It turns away and comes back in the other shape. */
    async function reshape(on, plainly) {
      const set = () => ((lying = on), room.toggleAttribute("data-lying", on));
      if (on === lying) return;
      if (plainly || isCalm()) return set();
      flipping = true;
      const edge = (angle) => (full ? { opacity: angle ? 0 : 1 } : { transform: `perspective(1400px) rotateY(${angle}deg) ${turned()}` });
      try {
        const off = view.animate([edge(0), edge(90)], { duration: 150, easing: "ease-in", fill: "forwards" });
        await off.finished;
        set();
        fit(); // Seen from the edge, nobody notices.
        off.cancel();
        await view.animate([edge(-90), edge(0)], { duration: 200, easing: "cubic-bezier(.15, .8, .3, 1)" }).finished;
      } catch {} // The viewer was closed.
      flipping = false;
    }
    // Where the picture is: its size compared to the original, and the shift from the middle.
    let zoom = 1;
    let x = 0;
    let y = 0;
    const smallest = () => {
      const rim = room.hasAttribute("data-full") ? 0 : 2 * RIM + 8;
      return Math.min(1, (stage.clientWidth - rim) / (image.offsetWidth || 1), (stage.clientHeight - rim) / (image.offsetHeight || 1));
    };
    const isFit = () => zoom <= smallest() * 1.001;
    const placed = (left, top, scale) => `translate(-50%, -50%) translate(${left}px, ${top}px) scale(${scale})`;

    function draw(glide) {
      const inside = (length, shown) => Math.max(0, (length * zoom - shown) / 2);
      const [wide, high] = [inside(image.offsetWidth, stage.clientWidth), inside(image.offsetHeight, stage.clientHeight)];
      x = Math.min(wide, Math.max(-wide, x));
      y = Math.min(high, Math.max(-high, y));
      plate.style.transition = glide && !isCalm() ? "transform 180ms cubic-bezier(.2, .8, .2, 1)" : "none";
      plate.style.transform = placed(x, y, zoom);
      const whole = isFit(); // Before the display changes, which may move the edge of the glass.
      percent.textContent = `${Math.round(zoom * 100)}%`;
      smaller.disabled = whole;
      bigger.disabled = zoom >= MOST;
      stage.dataset.zoomed = !whole;
    }
    function fit(glide) {
      zoom = smallest();
      x = y = 0;
      plate.style.setProperty("--rim", `${RIM / zoom}px`);
      draw(glide);
    }
    /** Zooms so that the spot under the pointer stays where it is. */
    function zoomTo(wanted, spot, glide) {
      if (!ready) return;
      const next = Math.min(MOST, Math.max(smallest(), wanted));
      const box = boxOf(stage);
      const px = spot ? spot.x - box.left - box.width / 2 : 0;
      const py = spot ? spot.y - box.top - box.height / 2 : 0;
      x = px - ((px - x) * next) / zoom;
      y = py - ((py - y) * next) / zoom;
      zoom = next;
      draw(glide);
    }
    /** A press while the slide still moves counts as soon as it sits. */
    let early;
    const soon = (run) => (ready ? run() : (early = run));
    const toggle = (spot) => (isFit() ? zoomTo(Math.max(1, zoom * 2.5), spot, true) : fit(true));

    /** The lamp comes on once the slide sits and its picture is there. */
    function light(first) {
      if (!ready || !seated || leaving) return;
      const from = getComputedStyle(shade).opacity;
      shade.getAnimations().forEach((one) => one.cancel());
      shade.style.opacity = 0;
      room.dataset.lamp = "on";
      if (first) play("lampOn");
      // A lamp jumps, dips and is there.
      if (!isCalm() && !full) shade.animate({ opacity: [from, from * 0.4, from * 0.55, 0], offset: [0, 0.35, 0.55, 1] }, { duration: first ? 150 : 110 });
    }
    function tell() {
      const item = items[at];
      title.textContent = title.title = item.label;
      place.textContent = items.length > 1 ? `Picture ${at + 1} of ${items.length}` : "";
    }

    /** Puts in the slide at `next`, coming from the side `way`. Without a side it is the first one. */
    function show(next, way) {
      const mine = ++turn;
      const old = plate;
      at = (next + items.length) % items.length;
      const item = items[at];
      image = h("img", { draggable: "false", alt: item.label, decoding: "async" });
      plate = h("div", { class: "plate" }, image);
      ready = false;
      early = undefined;
      stage.setAttribute("aria-busy", "true");
      if (way !== undefined) room.dataset.lamp = "waits";
      image.addEventListener("load", async () => {
        if (!begun) reshape(wants(), true);
        await image.decode().catch(() => {}); // Large ones are unpacked before they are lit, so nothing stops.
        if (mine !== turn || leaving) return;
        image.width = image.naturalWidth || 512; // Drawings may not say how large they are.
        stage.removeAttribute("aria-busy");
        facts.textContent = [image.naturalWidth && `${image.naturalWidth} × ${image.naturalHeight}`, item.size && amount(item.size)].filter(Boolean).join(", ");
        fit();
        // The neighbour is ready before it is asked for.
        if (items.length > 1) new Image().src = pictureUrl(items[(at + (way || 1) + items.length) % items.length].path);
        // A turn for a picture that was passed quickly may still be going on.
        while (flipping || wants() !== lying) {
          await Promise.all([entered.promise, ...(passing ?? []).map((one) => one.finished.catch(() => {}))]);
          if (flipping) await new Promise(requestAnimationFrame);
          else if (mine === turn && !leaving) await reshape(wants());
          if (mine !== turn || leaving) return;
          fit();
        }
        ready = true;
        light(way === undefined);
        early?.();
      });
      image.addEventListener("error", () => {
        if (mine !== turn) return;
        stage.removeAttribute("aria-busy");
        room.dataset.lamp = "error";
        facts.textContent = "This picture can't be shown. Download it to open it.";
      });
      image.src = pictureUrl(item.path);
      stage.prepend(plate);
      facts.textContent = percent.textContent = "";
      if (way === undefined) return;
      tell();
      stage.querySelectorAll(".plate ~ .plate").forEach((one) => one !== old && one.remove()); // Of a change that was overtaken
      if (isCalm()) return old.remove(), (seated = true);
      if (full) {
        // Nothing but pictures: one gives way to the other.
        const wait = image;
        old.animate({ opacity: [1, 0] }, { duration: 160, fill: "both" }).finished.then(() => old.remove(), () => {});
        wait.animate({ opacity: [0, 1] }, { duration: 160 });
        return;
      }
      exchange(old, way, mine);
    }

    /** The lamp goes down, a carriage takes the slide out to one side and brings the next from the other. */
    function exchange(old, way, mine) {
      seated = false;
      play(way > 0 ? "slideNext" : "slidePrevious");
      const wide = stage.clientWidth;
      const off = (side) => `${side * way * wide}px 0`;
      const now = getComputedStyle(old).translate;
      const dark = getComputedStyle(shade).opacity;
      [shade, old].forEach((node) => node.getAnimations().forEach((one) => one.cancel()));
      shade.style.opacity = DARK;
      shade.animate({ opacity: [dark, DARK] }, { duration: 90 });
      old.animate({ translate: [now === "none" ? "0 0" : now, off(-1)] }, { delay: 50, duration: 180, easing: "cubic-bezier(.5, 0, .75, .6)", fill: "both" }).finished.then(() => old.remove(), () => {});
      const comes = plate.animate({ translate: [off(1), `${-way * 4}px 0`, "0 0"], offset: [0, 0.82, 1], easing: ["cubic-bezier(.2, .7, .25, 1)", "ease-out"] }, { delay: 130, duration: SEAT - 130, fill: "backwards" });
      comes.finished.then(() => mine === turn && ((seated = true), light()), () => {});
    }
    const step = (way) => items.length > 1 && show(at + way, way);

    const pointers = new Map();
    let start;
    let lastTap = 0;
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    };
    stage.addEventListener("pointerdown", (event) => {
      if (event.button || room.hasAttribute("data-scene")) return;
      stage.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, point(event));
      start = { ...point(event), single: pointers.size === 1, fit: isFit() };
    });
    stage.addEventListener("pointermove", (event) => {
      const before = pointers.get(event.pointerId);
      if (!before) return;
      const old = pointers.size === 2 && spread();
      const here = point(event);
      pointers.set(event.pointerId, here);
      if (old) {
        const now = spread();
        x += now.middle.x - old.middle.x;
        y += now.middle.y - old.middle.y;
        zoomTo((zoom * now.distance) / old.distance, now.middle);
      } else {
        x += here.x - before.x;
        y += here.y - before.y;
        draw();
      }
    });
    const lift = (event) => {
      if (!pointers.delete(event.pointerId) || !start?.single || event.type !== "pointerup") return;
      const here = point(event);
      const moved = { x: here.x - start.x, y: here.y - start.y };
      if (start.fit && Math.abs(moved.x) > SWIPE && Math.abs(moved.x) > 2 * Math.abs(moved.y)) return step(-Math.sign(moved.x));
      if (event.pointerType !== "touch" || Math.hypot(moved.x, moved.y) > 10) return;
      // Touch browsers send no double click where they leave touches to the page.
      if (event.timeStamp - lastTap < 300) toggle(here), (lastTap = 0);
      else lastTap = event.timeStamp;
    };
    stage.addEventListener("pointerup", lift);
    stage.addEventListener("pointercancel", lift);
    stage.addEventListener("dblclick", (event) => event.pointerType !== "touch" && isSettled() && toggle(point(event)));
    stage.addEventListener("wheel", (event) => {
      event.preventDefault();
      const lines = event.deltaMode ? 33 : 1;
      zoomTo(zoom * Math.exp(-event.deltaY * lines * (event.ctrlKey ? 0.01 : 0.002)), point(event));
    }, { passive: false });

    // The viewer

    const smaller = iconKey("zoom-out", "Zoom out", () => soon(() => zoomTo(zoom / STEP, undefined, true)));
    const bigger = iconKey("zoom-in", "Zoom in", () => soon(() => zoomTo(zoom * STEP, undefined, true)));
    const whole = iconKey("full", "Full screen", async () => {
      if (document.fullscreenElement === room) return document.exitFullscreen();
      if (full) return through(false);
      // iPhones can't give a page the whole screen. There the picture fills the page.
      const own = room.requestFullscreen && (await room.requestFullscreen({ navigationUI: "hide" }).then(() => true, () => false));
      if (!own) through(true);
    });
    const gate = h("div", { class: "gate" });
    const front = h(
      "div",
      { class: "fascia" },
      h("div", { class: "readout" }, title, h("div", { class: "lines" }, place, facts, percent)),
      h("div", { class: "intake", "aria-hidden": "true" }, gate, h("i", { class: "slit" }), h("span", {}, "Slide input"), h("i", { class: "pilot" })),
      h(
        "div",
        { class: "keys" },
        items.length > 1 && iconKey("prev", "Previous picture", () => step(-1), { "data-sound": "none" }),
        items.length > 1 && iconKey("next", "Next picture", () => step(1), { "data-sound": "none" }),
        smaller,
        bigger,
        iconKey("fit", "Fit to screen", () => fit(true)),
        whole,
        iconKey("download", "Download", () => download(items[at])),
        key([icon("eject"), h("span", {}, "Eject")], () => leave(), { class: "eject", "aria-label": "Eject" }),
      ),
    );
    const device = h("div", { class: "case optic" }, h("div", { class: "window" }, stage, h("p", { class: "plaque", "aria-hidden": "true" }, "SilentFiles SV-35")), front);
    const view = h("div", { class: "view" }, device);
    const dim = h("i", { class: "dim", "aria-hidden": "true" });
    // A dialog itself may not fill the screen, so everything lies in a room inside it.
    const room = h("div", { class: "darkroom", tabindex: "-1", "data-lamp": "off" }, dim, view);
    const scene = createScene({ room, view, device, gate, dim, lies: () => lying });
    const opened = performance.now();
    const isSettled = () => !room.hasAttribute("data-scene") && performance.now() - opened > SECOND;

    const dialog = h(
      "dialog",
      {
        class: "viewer",
        "aria-labelledby": "viewer",
        oncancel: (event) => (event.preventDefault(), full ? whole.click() : leave()),
        // Browsers may close a dialog without asking when Escape is pressed again and again.
        onclose: () => !leaving && leave(),
        onpointermove: () => stir(),
        onpointerdown: () => (stir(), room.hasAttribute("data-scene") && performance.now() - opened > SECOND && scene.hurry()),
        onkeydown(event) {
          event.stopPropagation(); // The folder behind has its own keys.
          stir();
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          const keys = {
            "+": () => bigger.click(),
            "=": () => bigger.click(),
            "-": () => smaller.click(),
            0: () => fit(true),
            1: () => soon(() => zoomTo(1, undefined, true)),
            f: () => whole.click(),
            ArrowRight: () => (isFit() ? step(1) : ((x -= 80), draw(true))),
            ArrowLeft: () => (isFit() ? step(-1) : ((x += 80), draw(true))),
            ArrowDown: () => ((y -= 80), draw(true)),
            ArrowUp: () => ((y += 80), draw(true)),
          };
          const run = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
          if (!run) return;
          event.preventDefault();
          if (room.hasAttribute("data-scene")) scene.hurry();
          run();
        },
      },
      room,
    );

    // Full screen: the eye goes on through the glass until only the picture is left, and comes back the same way.
    let passing; // The movement through the glass
    async function through(on, duration = 440) {
      passing?.forEach((one) => one.cancel());
      full = on;
      swap(whole, on ? "unfull" : "full", on ? "Leave full screen" : "Full screen");
      stir();
      const fitted = isFit();
      const layouts = [false, true].map((clean) => {
        room.toggleAttribute("data-full", clean);
        return { box: boxOf(stage), zoom: fitted && ready ? smallest() : zoom };
      });
      if (!isCalm() && ready) {
        room.removeAttribute("data-full");
        room.setAttribute("data-passing", "");
        const [near, clean] = layouts;
        if (fitted) plate.style.setProperty("--rim", `${RIM / near.zoom}px`);
        const cover = Math.max(clean.box.width / near.box.width, clean.box.height / near.box.height) * 1.04;
        const middle = { width: near.box.width * cover, left: (clean.box.width - near.box.width * cover) / 2, top: (clean.box.height - near.box.height * cover) / 2 };
        const still = lens(near.box, middle);
        const [vx, vy] = [still.x - view.offsetWidth / 2, still.y - view.offsetHeight / 2];
        const eye = on ? growth(1, cover) : growth(cover, 1);
        const sizes = on ? growth(near.zoom, clean.zoom) : growth(clean.zoom, near.zoom);
        const timing = { duration, fill: "both" };
        passing = [
          view.animate({ transform: eye.map((s) => `${turned()} translate(${vx * (1 - s)}px, ${vy * (1 - s)}px) scale(${s})`) }, timing),
          // Seen from the eye, the picture only grows as far as it fits.
          plate.animate({ transform: eye.map((s, i) => placed(x / s, y / s, sizes[i] / s)) }, timing),
          // Glass and mount stay behind.
          stage.lastChild.animate({ opacity: on ? [1, 0, 0] : [0, 0, 1] }, timing),
          plate.animate({ opacity: on ? [1, 1, 0] : [0, 1, 1] }, { ...timing, pseudoElement: "::before" }),
        ];
        await Promise.all(passing.map((one) => one.finished)).catch(() => {});
        if (full !== on) return;
      }
      room.removeAttribute("data-passing");
      room.toggleAttribute("data-full", on);
      if (ready) fitted ? fit() : draw();
      passing?.forEach((one) => one.cancel());
      passing = undefined;
    }
    const filled = () => !leaving && (document.fullscreenElement === room) !== full && through(document.fullscreenElement === room);
    // With only the picture there, the keys leave when nobody moves.
    let resting;
    function stir() {
      room.removeAttribute("data-resting");
      clearTimeout(resting);
      resting = setTimeout(() => full && (FINGER.matches || !front.matches(":hover")) && room.setAttribute("data-resting", ""), 2000);
    }

    async function leave() {
      if (leaving) return scene.hurry();
      if (!begun) return void (unwanted = true);
      if (full) {
        if (document.fullscreenElement === room) await document.exitFullscreen().catch(() => {});
        await through(false, 260);
      }
      leaving = true;
      turn++;
      const last = items[at];
      room.setAttribute("data-scene", "");
      if (!isCalm()) {
        if (!scene.isFlying()) {
          play("lampOff");
          shade.style.opacity = 1;
          shade.animate({ opacity: [0, 1] }, { duration: 160, delay: 60, fill: "backwards" });
        }
        room.dataset.lamp = "off";
        title.textContent = STANDBY;
        await scene.back();
      }
      watcher.disconnect();
      removeEventListener("resize", sized);
      clearTimeout(resting);
      document.removeEventListener("fullscreenchange", filled);
      document.removeEventListener("visibilitychange", hidden);
      const rest = () => {
        clear = undefined;
        room.remove();
        document.querySelectorAll("[data-out]").forEach((node) => node.removeAttribute("data-out"));
      };
      if (!isCalm()) {
        // The page is free again while the viewer leaves.
        room.inert = true;
        document.body.append(room);
      }
      // Closed in the usual way, it would first give the focus back to the slide one came from, and every row would be styled twice.
      dialog.remove();
      resolve(last);
      clear = rest;
      await Promise.resolve();
      if (document.activeElement === document.body && before.isConnected) before.focus({ preventScroll: true });
      if (isCalm()) return rest();
      const to = home(last.path);
      document.querySelectorAll("[data-out]").forEach((node) => node !== to && node.removeAttribute("data-out"));
      to?.setAttribute("data-out", "");
      await scene.away(last, to);
      if (clear === rest) rest();
    }

    const hidden = () => document.hidden && scene.hurry(); // The clock of a hidden page nearly stands still.
    const watcher = new ResizeObserver(() => {
      if (ready && !passing && !flipping) stage.dataset.zoomed === "true" ? draw() : fit();
    });
    const sized = () => ready && entered.done && !flipping && reshape(wants(), true); // The phone was turned.
    addEventListener("resize", sized);
    document.addEventListener("fullscreenchange", filled);
    document.addEventListener("visibilitychange", hidden);
    document.body.append(dialog);
    const before = document.activeElement;
    dialog.showModal();
    room.focus({ preventScroll: true });
    watcher.observe(stage);
    title.textContent = STANDBY;
    show(at);
    const lock = () => {
      seated = true;
      if (leaving) return;
      if (room.dataset.lamp === "off") room.dataset.lamp = "waits";
      tell();
      light(true);
    };
    const enter = async () => {
      if (isCalm()) begun = true, lock();
      else {
        room.setAttribute("data-scene", "");
        if (mayLie() && !image.naturalWidth) {
          view.style.visibility = "hidden";
          await Promise.race([new Promise((sized) => image.addEventListener("load", sized, { once: true })), new Promise((late) => setTimeout(late, GUESS))]);
          view.style.visibility = "";
          if (!image.naturalWidth) reshape(true, true); // Most pictures are wide.
        } else reshape(wants(), true);
        begun = true;
        const entering = scene.enter(items[at], home(items[at].path), lock);
        if (unwanted) leave();
        await entering;
        if (!leaving) room.removeAttribute("data-scene");
      }
      entered.done = true;
      entered.resolve();
      sized(); // The phone may have been turned on the way in.
    };
    enter();
  });
}
