// The microfiche reader: reading PDF files. All pages of the file lie as tiny frames on a sheet of film, 14 by 7 as on the
// real ones. The lens stands still, the tray moves the film under it, and the page below the lens is on the large glass.
import { lens, zoom as growth } from "./cinema.js";
import { FINGER, cue, face, h, icon, iconKey, isCalm, key } from "./dom.js";
import { over } from "./optic.js";
import { swap } from "./player.js";
import { fileUrl } from "./server.js";
import { play } from "./sound.js";
import { isHomeApp, saveFile } from "./save.js";

const ACROSS = 14;
const ON_ONE = ACROSS * 7;
const FULL_SIZE = 96 / 72; // A PDF counts in points, a page in pixels.
const WIDEST = 2; // A page that fills the glass gets no larger than this, or its text looks silly.
const [LEAST, MOST] = [0.2, 6];
const STEP = 1.25;
const PIXELS = 16_000_000; // iPhones draw nothing on a larger canvas.
const EDGE = 12; // Around the page, in pixels
const MOVE = 340;
const GLIDE = "cubic-bezier(.45, 0, .15, 1)";
// When each part of the way in begins, in milliseconds.
const ARRIVE = 90, LAY = 640, CLOSE = 800, LAMP = 830, NEARER = 930, NEAR = 1400;

let engine;
/** The PDF engine is large, so it is only fetched when there is something to read. */
function start() {
  engine ??= import("./pdf.js").then(
    (pdf) => ((pdf.GlobalWorkerOptions.workerSrc = new URL("./pdf.worker.js", import.meta.url).href), pdf),
    (problem) => {
      engine = undefined;
      throw problem;
    },
  );
  return engine;
}

/** A sheet of film. `frames` are what the pages come on; without them it is only looked at from far away. */
const createFiche = (label, range, frames) =>
  h("div", { class: "fiche", "aria-hidden": "true" }, h("div", { class: "film-title" }, h("b", {}, label), h("span", {}, range)), h("div", { class: "frames" }, frames));

let clear; // Ends the way home of the film before

/** `item` is {path, label}, `home()` finds what stands for it on the page. Resolves as soon as the page is back. */
export function openReader(item, { download, home }) {
  clear?.();
  return new Promise((resolve) => {
    const file = Promise.withResolvers();
    file.promise.catch(() => {});
    let pdf, task, doc;
    let at = 0; // The page, counted from 1
    let leaf; // The page on the glass: {node, canvas, words, page, sheet, number}
    let turn = 0;
    let scale = 1; // Pixels of the screen for each point of the page
    let fit = "width"; // width, page, or nothing after zooming
    let quarter = 0; // How far the pages are turned
    let negative = false;
    let drawing; // What is being drawn sharp now
    let spare; // The next page, drawn before it is asked for
    let leaving = false;
    let full = false;
    let passing;

    const matte = h("div", { class: "matte", tabindex: "0", role: "region", "aria-label": "Page" });
    const shade = h("i", { class: "shade" });
    const old = h("div", { class: "passing", "aria-hidden": "true" });
    const title = h("h2", { id: "reader" }, "Optical standby");
    const number = h("input", { type: "text", inputmode: "numeric", autocomplete: "off", "aria-label": "Page", disabled: true, onfocus: () => number.select(), onchange: () => go(Number.parseInt(number.value, 10) || at) });
    const count = h("span", { class: "pages" });
    const percent = h("output", { "aria-label": "Zoom" });
    const news = h("p", { class: "vh", role: "status" });
    const ring = h("i", { class: "ring" });
    const lid = h("i", { class: "lid" });
    const tray = h("div", { class: "tray", role: "slider", tabindex: "0", "aria-label": "Film", "aria-valuemin": "1", "aria-valuenow": "1", "aria-valuemax": "1" });
    let fiche = createFiche(item.label, "", []);
    let base = -1; // The first page on the film in the tray, counted from 0
    let frames = [];
    tray.append(fiche, ring, lid);

    // The page on the glass

    const total = (page) => (page.rotate + quarter) % 360;
    const sizeOf = (page) => page.getViewport({ scale: 1, rotation: total(page) });
    function fitted(sheet) {
      const wide = (matte.clientWidth - 2 * EDGE) / sheet.width;
      const high = (matte.clientHeight - parseFloat(getComputedStyle(matte).paddingBottom) - 2 * EDGE) / sheet.height;
      return Math.max(0.05, fit === "page" ? Math.min(wide, high) : Math.min(wide, WIDEST));
    }
    function lay(one, size = scale) {
      one.node.style.width = `${one.sheet.width * size}px`;
      one.node.style.height = `${one.sheet.height * size}px`;
      one.node.style.setProperty("--total-scale-factor", size);
    }
    const ratio = (sheet) => Math.min(devicePixelRatio || 1, Math.sqrt(PIXELS / (sheet.width * scale * sheet.height * scale)));
    const nameOf = (page, sheet) => [page.pageNumber, quarter, Math.round(sheet.width * scale * ratio(sheet))].join();

    async function paint(page, sheet) {
      const canvas = h("canvas", {});
      const viewport = page.getViewport({ scale: scale * ratio(sheet), rotation: total(page) });
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const work = page.render({ canvas, viewport });
      canvas.stop = () => work.cancel();
      return { canvas, done: work.promise };
    }
    /** Draws the page as sharp as this screen can show it, over what is there. */
    async function sharpen() {
      const mine = leaf;
      const name = nameOf(mine.page, mine.sheet);
      if (mine.name === name) return;
      mine.name = name;
      drawing?.stop();
      let canvas;
      if (spare?.name === name) canvas = spare.canvas;
      else {
        matte.setAttribute("aria-busy", "true");
        const work = await paint(mine.page, mine.sheet);
        drawing = work.canvas;
        try {
          await work.done;
        } catch (problem) {
          if (problem.name === "RenderingCancelledException") return;
          throw problem;
        }
        canvas = work.canvas;
      }
      if (mine !== leaf || mine.name !== name || leaving) return;
      spare = drawing = undefined;
      matte.removeAttribute("aria-busy");
      const before = mine.canvas;
      mine.canvas = canvas;
      mine.node.prepend(canvas);
      if (before) mine.node.prepend(before);
      // The lens finds its focus: the blurred page of the film gives way to the sharp one.
      if (before && !isCalm()) await canvas.animate({ opacity: [0, 1] }, { duration: 140 }).finished.catch(() => {});
      before?.remove();
      if (mine === leaf) prepare();
    }
    async function prepare() {
      const mine = turn;
      const next = at + 1;
      if (next > doc.numPages || spare) return;
      try {
        const page = await doc.getPage(next);
        const sheet = sizeOf(page);
        if (mine !== turn || (fit ? Math.abs(fitted(sheet) - scale) > 0.001 : false)) return;
        const name = nameOf(page, sheet);
        const work = await paint(page, sheet);
        await work.done;
        if (mine === turn || at === next) spare = { name, canvas: work.canvas };
      } catch {} // It is drawn when it is asked for.
    }
    async function write(mine) {
      const words = h("div", { class: "textLayer" });
      const viewport = mine.page.getViewport({ scale, rotation: total(mine.page) });
      await new pdf.TextLayer({ textContentSource: mine.page.streamTextContent(), container: words, viewport }).render().catch(() => {});
      if (mine !== leaf) return;
      mine.words?.remove();
      mine.words = words;
      mine.node.append(words);
    }

    /** Puts `page` on the glass. It comes from where it lies on the film, seen from the page before. */
    async function show(wanted, { from = "top", again = false } = {}) {
      const next = Math.min(doc.numPages, Math.max(1, wanted));
      if (next === at && !again) return settle(true);
      const mine = ++turn;
      const before = at;
      at = next;
      tell();
      const same = Math.floor((next - 1) / ON_ONE) * ON_ONE === base;
      if (same) settle(true);
      else load(next > before);
      if (before && !again) play(same ? (next > before ? "ficheNext" : "fichePrevious") : "ficheChange", 0, 1, "fiche");
      try {
        const page = await doc.getPage(next);
        if (mine !== turn || leaving) return;
        const sheet = sizeOf(page);
        if (fit) scale = fitted(sheet);
        const node = h("div", { class: "leaf" });
        const gone = leaf;
        leaf = { node, page, sheet, number: next };
        const small = frames[(next - 1) % ON_ONE]?.picture;
        if (small && !quarter) {
          // Until the page is drawn sharp, its frame is seen, large and out of focus.
          leaf.canvas = h("canvas", { width: small.width, height: small.height });
          leaf.canvas.getContext("2d").drawImage(small, 0, 0);
          node.append(leaf.canvas);
        }
        lay(leaf);
        const place = gone?.node.getBoundingClientRect();
        matte.replaceChildren(node);
        matte.scrollTop = from === "top" ? 0 : matte.scrollHeight;
        matte.scrollLeft = (matte.scrollWidth - matte.clientWidth) / 2;
        zoomed();
        if (gone && !again && !isCalm()) travel(gone.node, place, before, next);
        await Promise.all([sharpen(), write(leaf)]);
      } catch (problem) {
        if (mine === turn && !leaving) fail(problem);
      }
    }
    /** The film moves under the lens, so the pages move over the glass the same way. */
    function travel(node, place, before, next) {
      const across = Math.sign(((next - 1) % ACROSS) - ((before - 1) % ACROSS));
      const down = Math.sign(Math.floor((next - 1) / ACROSS) - Math.floor((before - 1) / ACROSS));
      const box = matte.getBoundingClientRect();
      const way = (side) => `${side * across * box.width}px ${side * down * box.height}px`;
      old.replaceChildren(node);
      Object.assign(node.style, { position: "absolute", left: `${place.left - box.left}px`, top: `${place.top - box.top}px`, margin: 0 });
      const timing = { duration: MOVE, easing: GLIDE, fill: "both" };
      node.animate({ translate: ["0 0", way(-1)] }, timing).finished.then(() => node.remove(), () => {});
      leaf.node.animate({ translate: [way(1), "0 0"] }, { ...timing, fill: "backwards" });
    }
    const go = (page, options) => (doc ? show(page, options) : undefined);
    const step = (way, options) => {
      if (!doc) return;
      if (at + way >= 1 && at + way <= doc.numPages) return show(at + way, options);
      // The tray meets its stop.
      if (!isCalm()) fiche.animate({ translate: ["0 0", `${-way * 7}px 0`, "0 0"] }, { duration: 160, easing: "ease-out" });
      play("off");
    };

    function tell() {
      number.value = at;
      count.textContent = `of ${doc.numPages}`;
      news.textContent = `Page ${at} of ${doc.numPages}`;
      previous.disabled = at <= 1;
      following.disabled = at >= doc.numPages;
      tray.setAttribute("aria-valuenow", at);
      tray.setAttribute("aria-valuetext", `Page ${at} of ${doc.numPages}`);
      matte.setAttribute("aria-label", `Page ${at} of ${doc.numPages}`);
    }
    function zoomed() {
      percent.textContent = `${Math.round((scale / FULL_SIZE) * 100)}%`;
      smaller.disabled = scale <= LEAST * FULL_SIZE;
      bigger.disabled = scale >= MOST * FULL_SIZE;
      swap(width, fit === "width" ? "fit" : "fit-width", fit === "width" ? "Whole page" : "Fit the width");
    }
    let later;
    /** Another size. The spot on the page under `spot` stays where it is. */
    function zoomTo(wanted, spot, kept) {
      if (!leaf) return;
      const box = matte.getBoundingClientRect();
      const [x, y] = spot ? [spot.x - box.left, spot.y - box.top] : [box.width / 2, box.height / 2];
      const place = leaf.node.getBoundingClientRect();
      const [px, py] = [(x + box.left - place.left) / place.width, (y + box.top - place.top) / place.height];
      if (!kept) fit = undefined;
      scale = kept ? wanted : Math.min(MOST * FULL_SIZE, Math.max(LEAST * FULL_SIZE, wanted));
      lay(leaf);
      const now = leaf.node.getBoundingClientRect();
      matte.scrollLeft += now.left + px * now.width - (x + box.left);
      matte.scrollTop += now.top + py * now.height - (y + box.top);
      zoomed();
      clearTimeout(later);
      later = setTimeout(() => leaf && !leaving && sharpen().catch(fail), 140);
    }
    /** The first line that can be read stays the first line. */
    function refit() {
      if (!leaf || !fit) return;
      const { left, top, width } = matte.getBoundingClientRect();
      const isAtTop = matte.scrollTop <= 1;
      zoomTo(fitted(leaf.sheet), { x: left + width / 2, y: top }, true);
      if (isAtTop) matte.scrollTop = 0;
    }

    function fail(problem) {
      matte.removeAttribute("aria-busy");
      room.dataset.lamp = "error";
      shade.style.opacity = 0;
      console.warn(problem);
      matte.replaceChildren(h("div", { class: "blank" }, h("p", { role: "alert" }, "This PDF can't be shown here. Try it in its own tab, or download it."), h("div", { class: "actions" }, own("Open in its own tab"))));
      leaf = undefined;
    }
    /** Resolves to the password that is typed in. */
    function askPassword(wrong, answer) {
      const field = h("input", { type: "password", autocomplete: "off", required: true, id: "reader-password" });
      light();
      matte.replaceChildren(
        h(
          "form",
          { class: "blank", onsubmit: (event) => (event.preventDefault(), matte.replaceChildren(), answer(field.value)) },
          h("label", { for: "reader-password" }, "This PDF is locked. Its password:"),
          field,
          wrong && h("p", { class: "error", role: "alert" }, "That password is wrong."),
          h("button", { type: "submit", class: "key primary" }, face("Unlock")),
        ),
      );
      field.focus();
    }

    // The film in the tray

    /** A small picture as film has it: the paper is dark blue, and light comes through the text. */
    function negate(small) {
      const canvas = h("canvas", { width: small.width, height: small.height });
      const pen = canvas.getContext("2d");
      pen.drawImage(small, 0, 0);
      for (const [mode, color] of [["difference", "#fff"], ["lighten", "#2b3f6e"]]) {
        pen.globalCompositeOperation = mode;
        pen.fillStyle = color;
        pen.fillRect(0, 0, canvas.width, canvas.height);
      }
      return canvas;
    }
    /** Puts the film with the page `at` in the tray. */
    function load(forward) {
      const before = base < 0 ? undefined : fiche;
      base = Math.floor((at - 1) / ON_ONE) * ON_ONE;
      const last = Math.min(doc.numPages, base + ON_ONE);
      frames = Array.from({ length: ON_ONE }, (_, i) => ({ node: h("i", { "data-used": base + i < last }), number: base + i + 1 }));
      const next = createFiche(item.label, doc.numPages > ON_ONE ? `${base + 1} to ${last}` : `${last} ${last === 1 ? "page" : "pages"}`, frames.map((one) => one.node));
      fiche.before(next);
      if (!before) fiche.remove();
      fiche = next;
      settle();
      if (before && !isCalm()) {
        const way = forward ? 1 : -1;
        const timing = { duration: MOVE + 80, easing: GLIDE, fill: "both" };
        before.animate({ translate: ["0 0", `0 ${-way * 115}%`] }, timing).finished.then(() => before.remove(), () => before.remove());
        next.animate({ translate: [`0 ${way * 115}%`, "0 0"] }, { ...timing, fill: "backwards" });
      } else before?.remove();
      develop(fiche);
    }
    /** Draws the pages of the film, the nearest to the lens first and one at a time, so reading is never held up. */
    async function develop(mine) {
      const isOver = () => leaving || mine !== fiche;
      for (;;) {
        const near = (one) => Math.abs(one.number - at);
        const next = frames.filter((one) => !one.picture && !one.failed && one.number <= doc.numPages).sort((a, b) => near(a) - near(b))[0];
        if (!next) return;
        while (!isOver() && (matte.hasAttribute("aria-busy") || document.hidden)) await new Promise((done) => setTimeout(done, 60));
        if (isOver()) return;
        try {
          const page = await doc.getPage(next.number);
          const plain = page.getViewport({ scale: 1 });
          const [wide, high] = [next.node.clientWidth * 2, next.node.clientHeight * 2];
          const viewport = page.getViewport({ scale: Math.min(wide / plain.width, high / plain.height) });
          const canvas = h("canvas", { width: Math.max(1, Math.round(viewport.width)), height: Math.max(1, Math.round(viewport.height)) });
          await page.render({ canvas, viewport }).promise;
          if (isOver()) return;
          next.picture = canvas;
          next.node.append(negate(canvas));
        } catch {
          next.failed = true;
        }
        await new Promise((done) => setTimeout(done, 12));
      }
    }
    let [x, y] = [0, 0]; // Where the film lies in the tray
    const middle = (one) => ({ x: one.node.offsetLeft + one.node.offsetWidth / 2, y: one.node.offsetTop + one.node.offsetHeight / 2 });
    function put(glide) {
      fiche.style.transition = glide && !isCalm() ? `transform ${MOVE}ms ${GLIDE}` : "none";
      fiche.style.transform = `translate(${x}px, ${y}px)`;
    }
    /** Brings the frame of the page under the lens. */
    function settle(glide) {
      const one = frames[(at - 1) % ON_ONE];
      if (!one || !tray.clientWidth) return;
      const spot = middle(one);
      [x, y] = [tray.clientWidth / 2 - spot.x, tray.clientHeight / 2 - spot.y];
      put(glide);
    }
    /** The page whose frame is nearest to this spot of the tray */
    function nearest(left, top) {
      const [first, right, below] = [middle(frames[0]), middle(frames[1]), middle(frames[ACROSS])];
      const within = (value, most) => Math.min(most, Math.max(0, Math.round(value)));
      const column = within((left - x - first.x) / (right.x - first.x), ACROSS - 1);
      const row = within((top - y - first.y) / (below.y - first.y), 6);
      return Math.min(doc.numPages, base + row * ACROSS + column + 1);
    }
    let hand;
    tray.addEventListener("pointerdown", (event) => {
      if (event.button || hand || !frames.length || room.hasAttribute("data-scene")) return;
      tray.setPointerCapture(event.pointerId);
      const { e, f } = new DOMMatrix(getComputedStyle(fiche).transform);
      [x, y] = [e, f]; // Caught where it is
      put();
      hand = { id: event.pointerId, x: event.clientX, y: event.clientY, far: 0, page: at, speed: [0, 0], time: event.timeStamp };
      tray.setAttribute("data-held", "");
    });
    tray.addEventListener("pointermove", (event) => {
      if (event.pointerId !== hand?.id) return;
      const [dx, dy] = [event.clientX - hand.x, event.clientY - hand.y];
      const span = Math.max(1, event.timeStamp - hand.time);
      Object.assign(hand, { x: event.clientX, y: event.clientY, time: event.timeStamp, far: hand.far + Math.hypot(dx, dy), speed: [0.6 * (dx / span) + 0.4 * hand.speed[0], 0.6 * (dy / span) + 0.4 * hand.speed[1]] });
      x += dx;
      y += dy;
      put();
      const page = nearest(tray.clientWidth / 2, tray.clientHeight / 2);
      if (page !== hand.page) (hand.page = page), (number.value = page), play("detent"); // A catch for every frame
    });
    const release = (event) => {
      if (event.pointerId !== hand?.id) return;
      const { far, speed, time } = hand;
      hand = undefined;
      tray.removeAttribute("data-held");
      if (event.type === "pointercancel") return settle(true), tell();
      const box = tray.getBoundingClientRect();
      const still = event.timeStamp - time > 80;
      const target = far < 6 ? nearest(event.clientX - box.left, event.clientY - box.top) : nearest(tray.clientWidth / 2 - (still ? 0 : speed[0] * 90), tray.clientHeight / 2 - (still ? 0 : speed[1] * 90));
      number.value = target;
      show(target);
    };
    tray.addEventListener("pointerup", release);
    tray.addEventListener("pointercancel", release);
    tray.addEventListener("wheel", (event) => {
      event.preventDefault();
      if (event.timeStamp - (tray.turned ?? -999) < 120 || Math.abs(event.deltaY + event.deltaX) < 4) return;
      tray.turned = event.timeStamp;
      step(Math.sign(event.deltaY + event.deltaX));
    }, { passive: false });

    // Reading with a wheel or fingers. At the end of a page the next one comes.

    const isAtEnd = (way) => (way > 0 ? matte.scrollTop + matte.clientHeight >= matte.scrollHeight - 2 : matte.scrollTop <= 1);
    let pushed = 0;
    let rested = 0;
    matte.addEventListener("wheel", (event) => {
      if (event.ctrlKey) {
        event.preventDefault();
        return zoomTo(scale * Math.exp(-event.deltaY * (event.deltaMode ? 33 : 1) * 0.01), { x: event.clientX, y: event.clientY });
      }
      const way = Math.sign(event.deltaY);
      const quiet = event.timeStamp - rested > 220; // One push of the wheel or the fingers ends with a pause.
      rested = event.timeStamp;
      if (!way || !isAtEnd(way)) return (pushed = 0);
      if (quiet && pushed !== -way) return (pushed = way), step(way, { from: way > 0 ? "top" : "end" });
    }, { passive: true });
    let touch;
    const spread = ([a, b]) => ({ far: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, spot: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 } });
    matte.addEventListener("touchstart", (event) => {
      const { touches } = event;
      if (touches.length === 2) touch = { ...spread(touches), scale };
      else touch = touches.length === 1 && !touch ? { x: touches[0].clientX, y: touches[0].clientY, up: isAtEnd(-1), down: isAtEnd(1) } : undefined;
    }, { passive: true });
    matte.addEventListener("touchmove", (event) => {
      if (event.touches.length !== 2 || !touch?.far) return;
      event.preventDefault();
      const now = spread(event.touches);
      zoomTo((touch.scale * now.far) / touch.far, now.spot);
    }, { passive: false });
    matte.addEventListener("touchend", (event) => {
      const began = touch;
      if (event.touches.length) return;
      touch = undefined;
      if (began?.x === undefined || !getSelection().isCollapsed) return;
      const [dx, dy] = [event.changedTouches[0].clientX - began.x, event.changedTouches[0].clientY - began.y];
      if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy) && matte.scrollWidth <= matte.clientWidth + 1) step(-Math.sign(dx));
      else if (Math.abs(dy) > 70 && (dy < 0 ? began.down : began.up)) step(-Math.sign(dy), { from: dy < 0 ? "top" : "end" });
    });

    // The device

    // In an app on the home screen of an iPhone, that tab would have no way back. The share sheet can print and save.
    const own = (label) => isHomeApp ? h("button", { type: "button", class: "key", title: "Print, save or share", ...(label ? {} : { "aria-label": "Print, save or share" }), onclick: () => saveFile(fileUrl(item.path), item.path.split("/").at(-1)) }, face(label ? "Print, save or share" : icon("new-tab"))) : h("a", { class: "key", href: fileUrl(item.path), target: "_blank", rel: "noopener", title: "Open in its own tab, to search and print", ...(label ? {} : { "aria-label": "Open in its own tab" }) }, face(label ?? icon("new-tab")));
    const previous = iconKey("prev", "Previous page", () => step(-1), { "data-sound": "none", disabled: true });
    const following = iconKey("next", "Next page", () => step(1), { "data-sound": "none", disabled: true });
    const smaller = iconKey("zoom-out", "Zoom out", () => zoomTo(scale / STEP));
    const bigger = iconKey("zoom-in", "Zoom in", () => zoomTo(scale * STEP));
    const width = iconKey("fit", "Whole page", () => ((fit = fit === "width" ? "page" : "width"), refit()));
    const quarterKey = iconKey("turn", "Turn the page", () => leaf && ((quarter = (quarter + 90) % 360), (spare = undefined), (fit ??= "width"), show(at, { again: true })));
    const film = iconKey("negative", "Light text on dark", () => {
      negative = !negative;
      room.toggleAttribute("data-negative", negative);
      film.setAttribute("aria-pressed", negative);
    }, { "aria-pressed": "false" });
    const whole = iconKey("full", "Full screen", async () => {
      if (document.fullscreenElement === room) return document.exitFullscreen();
      if (full) return through(false);
      const real = room.requestFullscreen && (await room.requestFullscreen({ navigationUI: "hide" }).then(() => true, () => false));
      if (!real) through(true);
    });
    const side = h(
      "div",
      { class: "reader-side" },
      h("div", { class: "readout" }, title, h("div", { class: "lines" }, h("label", {}, "Page ", number), count, percent)),
      tray,
      h("div", { class: "keys" }, previous, following, smaller, bigger, width, quarterKey, film, whole, own(), iconKey("download", "Download", () => download(item)), key([icon("eject"), h("span", {}, "Eject")], () => leave(), { class: "eject", "aria-label": "Eject" })),
    );
    const device = h("div", { class: "case reader" }, h("div", { class: "window" }, h("i", { class: "hood" }), h("div", { class: "ground" }, matte, old, shade, h("i", { class: "pane-glass" })), h("p", { class: "plaque", "aria-hidden": "true" }, "SilentFiles MF-98")), side);
    const view = h("div", { class: "view" }, device);
    const dim = h("i", { class: "dim", "aria-hidden": "true" });
    const room = h("div", { class: "darkroom", tabindex: "-1", "data-lamp": "off" }, dim, view, news);
    const dialog = h(
      "dialog",
      {
        class: "viewer",
        "aria-labelledby": "reader",
        oncancel: (event) => (event.preventDefault(), full ? whole.click() : leave()),
        onclose: () => !leaving && leave(),
        onpointermove: () => stir(),
        onpointerdown: () => (stir(), room.hasAttribute("data-scene") && performance.now() - opened > 500 && hurry()),
        onkeydown(event) {
          event.stopPropagation(); // The folder behind has its own keys.
          stir();
          if (event.ctrlKey || event.metaKey || event.altKey || event.target.matches("input") || !doc) return;
          const onFilm = event.target === tray;
          const wide = matte.scrollWidth > matte.clientWidth + 1 && !onFilm;
          const page = (way) => (event.target.closest("button, a") ? undefined : isAtEnd(way) ? step(way, { from: way > 0 ? "top" : "end" }) : matte.scrollBy({ top: way * matte.clientHeight * 0.88, behavior: isCalm() ? "auto" : "smooth" }));
          const keys = {
            "+": () => bigger.click(),
            "=": () => bigger.click(),
            "-": () => smaller.click(),
            0: () => width.click(),
            f: () => whole.click(),
            r: () => quarterKey.click(),
            n: () => film.click(),
            ArrowRight: wide ? undefined : () => step(1),
            ArrowLeft: wide ? undefined : () => step(-1),
            ArrowDown: onFilm ? () => go(at + ACROSS) : () => matte.scrollBy({ top: 70 }),
            ArrowUp: onFilm ? () => go(at - ACROSS) : () => matte.scrollBy({ top: -70 }),
            PageDown: () => page(1),
            PageUp: () => page(-1),
            " ": event.target.closest("button, a") ? undefined : () => page(event.shiftKey ? -1 : 1),
            Home: () => go(1),
            End: () => go(doc.numPages),
          };
          const run = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
          if (!run) return;
          event.preventDefault();
          if (room.hasAttribute("data-scene")) hurry();
          run();
        },
      },
      room,
    );

    // The way in and out

    let events = [];
    let flyer;
    const opened = performance.now();
    const then = (time, run) => events.push(cue(room, time, run));
    const hear = (time, name) => then(time, () => play(name, 0, 1, "fiche"));
    const move = (node, change, options) => node.animate(change, { fill: "both", ...options });
    const ended = (animations) => Promise.all(animations.map((one) => one.finished)).then(() => true, () => false);
    const bench = () => (innerWidth / innerHeight < 0.8 ? 0.84 : 0.64);
    const below = () => `translateY(${(innerHeight / bench()) * 1.05}px)`;
    const hurry = () => room.getAnimations({ subtree: true }).filter((one) => Number.isFinite(one.effect.getComputedTiming().endTime)).forEach((one) => one.finish());
    const forget = () => (events.forEach((stop) => stop()), (events = []));
    const rest = () => [view, device, dim, lid].forEach((node) => node.getAnimations().forEach((one) => one.cancel()));
    const OPEN = "rotateX(-76deg)";
    const pose = (size, spot, turned = 0) => `translate(${spot.x - size.width / 2}px, ${spot.y - size.height / 2}px) scale(${spot.scale}) rotate(${turned}deg)`;
    const launch = () => {
      flyer = createFiche(item.label, "", []);
      flyer.classList.add("loose");
      room.append(flyer);
      return { width: flyer.offsetWidth, height: flyer.offsetHeight };
    };
    /** The tray as it stands before the eye now */
    const bed = (size) => {
      const box = tray.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2, scale: Math.min(box.width / size.width, box.height / size.height) * 0.92 };
    };

    function light() {
      if (leaving) return;
      room.dataset.lamp = "on";
      shade.style.opacity = 0;
      if (!isCalm()) shade.animate({ opacity: [1, 0.4, 0.62, 0], offset: [0, 0.3, 0.5, 1] }, { duration: 190 });
    }
    async function enter() {
      if (isCalm()) return;
      room.setAttribute("data-scene", "");
      const near = bench();
      view.style.transform = `scale(${near})`;
      const size = launch();
      const from = home();
      const begin = over(from, size.width) ?? { x: innerWidth / 2, y: innerHeight + size.height, scale: 0.6 };
      const goal = bed(size);
      from?.setAttribute("data-out", "");
      hear(0, "ficheOut");
      hear(ARRIVE, "readerIn");
      hear(LAY, "ficheIn");
      const part = (time) => time / LAY;
      move(flyer, [
        { transform: pose(size, begin), opacity: 0, easing: "ease-out" },
        { offset: part(60), opacity: 1 },
        { offset: part(190), transform: pose(size, { x: begin.x + 14, y: begin.y - 18, scale: begin.scale * 1.3 }, -5), opacity: 1, easing: "cubic-bezier(.4, 0, .3, 1)" },
        { offset: part(430), transform: pose(size, { x: begin.x + (goal.x - begin.x) * 0.55, y: Math.max(size.height * 0.6, Math.min(begin.y, goal.y) - size.height * 0.35), scale: 1.05 }, 5), easing: "cubic-bezier(.5, 0, .2, 1)" },
        { transform: pose(size, goal), opacity: 1 },
      ], { duration: LAY });
      // Heavy: it rises onto the bench, goes a little too far and sinks into its feet.
      move(device, [{ transform: below(), easing: "cubic-bezier(.12, .78, .2, 1)" }, { offset: 0.84, transform: "translateY(-6px)", easing: "ease-in-out" }, { transform: "translateY(0)" }], { delay: ARRIVE, duration: 500 });
      move(lid, [{ transform: OPEN, easing: "cubic-bezier(.5, 0, .9, .6)" }, { transform: "none" }], { delay: LAY + 20, duration: CLOSE - LAY - 20 });
      move(dim, { opacity: [0, 0.84, 0.84, 1], offset: [0, 0.4, NEARER / NEAR, 1] }, { duration: NEAR });
      // Under the lens the film grows from a sheet into its frames.
      then(CLOSE - 60, () => {
        flyer.style.visibility = "hidden";
        tray.setAttribute("data-loaded", "");
        fiche.animate({ scale: [0.4, 1], opacity: [0.4, 1] }, { duration: 420, easing: GLIDE });
      });
      device.animate({ translate: ["0 0", "0 2px", "0 0"] }, { delay: CLOSE - 10, duration: 100 });
      then(LAMP, () => (play("lampOn", 0, 1, "fiche"), light()));
      const nearer = move(view, { transform: growth(near, 1).map((s) => `scale(${s})`) }, { delay: NEARER, duration: NEAR - NEARER });
      if (!(await ended([nearer])) || leaving) return;
      view.style.transform = "";
      dim.style.opacity = 1;
      rest();
      flyer.remove();
      room.removeAttribute("data-scene");
    }

    /** The eye goes on through the glass until only the page is left, and comes back the same way. */
    async function through(on) {
      full = on;
      swap(whole, on ? "unfull" : "full", on ? "Leave full screen" : "Full screen");
      stir();
      passing?.forEach((one) => one.cancel());
      const measure = (clean) => {
        room.toggleAttribute("data-full", clean);
        refit();
        return { glass: matte.getBoundingClientRect(), page: leaf?.node.getBoundingClientRect(), high: matte.scrollTop };
      };
      const [near, far] = on ? [measure(false), measure(true)] : [measure(false), measure(true)];
      if (!isCalm() && leaf) {
        measure(false);
        room.setAttribute("data-passing", "");
        const cover = Math.max(innerWidth / near.glass.width, innerHeight / near.glass.height) * 1.04;
        const box = { width: near.glass.width * cover, left: (innerWidth - near.glass.width * cover) / 2, top: (innerHeight - near.glass.height * cover) / 2 };
        const still = lens(near.glass, box);
        const eye = on ? growth(1, cover) : growth(cover, 1);
        const mid = (a, b, part) => a + (b - a) * part;
        const start = leaf.node.getBoundingClientRect();
        view.style.transformOrigin = `${still.x}px ${still.y}px`;
        leaf.node.style.transformOrigin = "0 0";
        const timing = { duration: 420, fill: "both" };
        passing = [
          view.animate({ transform: eye.map((s) => `scale(${s})`) }, timing),
          // Seen from the eye, the page only goes from its place on the glass to its place on the screen.
          leaf.node.animate({
            transform: eye.map((s) => {
              const part = (s - 1) / (cover - 1);
              const [left, top, wide] = [mid(near.page.left, far.page.left, part), mid(near.page.top, far.page.top, part), mid(near.page.width, far.page.width, part)];
              return `translate(${(left - still.x) / s + still.x - start.left}px, ${(top - still.y) / s + still.y - start.top}px) scale(${wide / start.width / s})`;
            }),
          }, timing),
        ];
        await Promise.all(passing.map((one) => one.finished)).catch(() => {});
        if (full !== on) return;
      }
      room.removeAttribute("data-passing");
      room.toggleAttribute("data-full", on);
      refit();
      settle();
      passing?.forEach((one) => one.cancel());
      passing = undefined;
      view.style.transformOrigin = "";
      if (leaf) leaf.node.style.transformOrigin = "";
      matte.focus({ preventScroll: true });
    }
    const filled = () => !leaving && (document.fullscreenElement === room) !== full && through(document.fullscreenElement === room);
    let resting;
    function stir() {
      room.removeAttribute("data-resting");
      clearTimeout(resting);
      resting = setTimeout(() => full && (FINGER.matches || !side.matches(":hover")) && room.setAttribute("data-resting", ""), 2200);
    }

    async function leave() {
      if (leaving) return hurry();
      leaving = true;
      turn++;
      forget();
      drawing?.stop();
      clearTimeout(later);
      if (full) {
        if (document.fullscreenElement === room) await document.exitFullscreen().catch(() => {});
        await through(false);
      }
      const calm = isCalm();
      const near = bench();
      room.setAttribute("data-scene", "");
      watcher.disconnect();
      clearTimeout(resting);
      document.removeEventListener("fullscreenchange", filled);
      document.removeEventListener("visibilitychange", hidden);
      if (!calm) {
        const { a, f } = new DOMMatrix(getComputedStyle(view).transform);
        const [dark, high] = [getComputedStyle(dim).opacity, getComputedStyle(device).transform];
        play("lampOff", 0, 1, "fiche");
        shade.style.opacity = 1;
        shade.animate({ opacity: [0, 1] }, { duration: 150 });
        room.dataset.lamp = "off";
        rest();
        view.style.transform = `scale(${near})`;
        dim.style.opacity = 0.84;
        const back = view.animate({ transform: growth(a, near).map((s) => `translateY(${f}px) scale(${s})`) }, { duration: a > near + 0.02 ? 320 : 1 });
        dim.animate({ opacity: [dark, 0.84] }, { duration: 320 });
        if (high !== "none") device.animate({ transform: [high, "none"] }, { duration: 200 });
        lid.animate({ transform: ["none", OPEN] }, { delay: 200, duration: 150, fill: "both", easing: GLIDE });
        fiche.animate({ scale: [1, 0.4], opacity: [1, 0] }, { delay: 120, duration: 200, fill: "both", easing: GLIDE });
        await ended([back]);
      }
      task?.destroy().catch(() => {});
      if (!calm) {
        // The page is free again while the reader leaves.
        room.inert = true;
        document.body.append(room);
      }
      if (dialog.open) dialog.close();
      dialog.remove();
      const over_ = () => {
        clear = undefined;
        room.remove();
        document.querySelectorAll("[data-out]").forEach((node) => node.removeAttribute("data-out"));
      };
      resolve();
      if (calm) return over_();
      clear = over_;
      await Promise.resolve();
      flyer?.remove();
      const to = home();
      to?.setAttribute("data-out", "");
      const size = launch();
      const begin = bed(size);
      const goal = over(to, size.width);
      view.style.transform = `scale(${near})`;
      play("ficheBack", 0, 1, "fiche");
      play("readerOut", 0.05, 1, "fiche");
      const flying = move(flyer, [
        { transform: pose(size, begin), opacity: 1, easing: GLIDE },
        { offset: goal ? 0.86 : 0.4, opacity: 1 },
        { transform: goal ? pose(size, goal) : pose(size, { ...begin, y: begin.y + innerHeight * 0.2 }), opacity: 0 },
      ], { duration: 430 });
      const sinking = move(device, { transform: ["translateY(0)", below()] }, { delay: 50, duration: 400, easing: "cubic-bezier(.55, 0, .85, .5)" });
      move(dim, { opacity: [0.84, 0] }, { duration: 420, easing: "ease-in-out" });
      then(340, () => document.querySelectorAll("[data-out]").forEach((node) => node.removeAttribute("data-out")));
      await ended([flying, sinking]);
      if (clear === over_) over_();
    }

    const hidden = () => document.hidden && hurry(); // The clock of a hidden page nearly stands still.
    const watcher = new ResizeObserver(() => {
      if (passing || leaving) return;
      refit();
      settle();
    });
    document.addEventListener("fullscreenchange", filled);
    document.addEventListener("visibilitychange", hidden);
    document.body.append(dialog);
    dialog.showModal();
    room.focus({ preventScroll: true });
    [previous, following, smaller, bigger].forEach((one) => (one.disabled = true));

    (async () => {
      pdf = await start();
      const near = new URL(".", import.meta.url).href;
      task = pdf.getDocument({ url: fileUrl(item.path), cMapUrl: near, cMapPacked: true, standardFontDataUrl: near, wasmUrl: near, enableXfa: false, maxImageSize: 100_000_000 });
      task.onPassword = (answer, reason) => leaving || arrived.then(() => leaving || askPassword(reason === pdf.PasswordResponses.INCORRECT_PASSWORD, answer));
      return task.promise;
    })().then(file.resolve, file.reject);
    const arrived = enter().then(() => leaving || isCalm() === false || light());
    title.textContent = title.title = item.label;
    matte.setAttribute("aria-busy", "true");
    file.promise.then(
      (found) => {
        if (leaving) return;
        doc = found;
        number.disabled = false;
        tray.setAttribute("aria-valuemax", doc.numPages);
        number.style.width = `${String(doc.numPages).length + 1.5}ch`;
        watcher.observe(matte);
        watcher.observe(tray);
        show(1);
        arrived.then(() => leaving || (matte.focus({ preventScroll: true }), document.activeElement === matte));
      },
      (problem) => leaving || arrived.then(() => leaving || fail(problem)),
    );
  });
}
