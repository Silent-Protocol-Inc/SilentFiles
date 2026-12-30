// The printer: reading Word, Excel and PowerPoint files. It prints them on fanfold paper: letters on plain sheets, tables
// on green bars. The paper leaves at the top, so reading on is the paper moving up out of the machine.
import { cue, h, icon, iconKey, isCalm, key } from "./dom.js";
import { fileIcon } from "./files.js";
import { Unreadable, readOffice } from "./office.js";
import { over } from "./optic.js";
import { fileUrl } from "./server.js";
import { play } from "./sound.js";

const LARGEST = 100e6;
const STEP = 1.2;
const [LEAST, MOST] = [0.3, 4];
const GLIDE = "cubic-bezier(.45, 0, .15, 1)";
// When each part of the way in begins, in milliseconds.
const ARRIVE = 60, FEED = 620;
const LINES = 9; // Steps of the paper while it prints
const PRINT = 900;

let clear; // Ends the way home of the paper before

/** `item` is {path, label}, `home()` finds what stands for it on the page. Resolves as soon as the page is back. */
export function openPrinter(item, { download, home }) {
  clear?.();
  return new Promise((resolve) => {
    let doc;
    let zoom = 1;
    let at = 0; // The sheet or slide that is read
    let turn = 0;
    let leaving = false;
    let slides = [];
    const stopLoading = new AbortController();

    const bay = h("div", { class: "outfeed", tabindex: "0", role: "region", "aria-label": "Document" });
    const head = h("i", { class: "print-head" });
    const knob = h("i", { class: "platen-knob" });
    const title = h("h2", { id: "printer" }, item.label);
    const choice = h("select", { "aria-label": "Part of the document", hidden: true, onchange: () => go(choice.selectedIndex) });
    const facts = h("span", {}, "Receiving");
    const percent = h("output", { "aria-label": "Zoom" }, "100%");
    const news = h("p", { class: "vh", role: "status" });
    const previous = iconKey("prev", "Previous", () => go(at - 1), { hidden: true });
    const following = iconKey("next", "Next", () => go(at + 1), { hidden: true });
    const smaller = iconKey("zoom-out", "Zoom out", () => zoomTo(zoom / STEP), { disabled: true });
    const bigger = iconKey("zoom-in", "Zoom in", () => zoomTo(zoom * STEP), { disabled: true });
    const device = h(
      "div",
      { class: "case printer" },
      h("div", { class: "window paper-bay" }, bay, h("i", { class: "bail" }, h("i"), h("i"), h("i")), h("div", { class: "carriage", "aria-hidden": "true" }, h("i", { class: "ribbon" }), head)),
      knob,
      h("div", { class: "fascia" }, h("div", { class: "readout" }, title, h("div", { class: "lines" }, choice, facts, percent)), h("i", { class: "pilot", "aria-hidden": "true" }), h("div", { class: "keys" }, previous, following, smaller, bigger, iconKey("download", "Download", () => download(item)), key([icon("eject"), h("span", {}, "Eject")], () => leave(), { class: "eject", "aria-label": "Eject" }))),
    );
    const view = h("div", { class: "view" }, device);
    const dim = h("i", { class: "dim", "aria-hidden": "true" });
    const room = h("div", { class: "darkroom", tabindex: "-1", "data-lamp": "off" }, dim, view, news);
    const dialog = h(
      "dialog",
      {
        class: "viewer",
        "aria-labelledby": "printer",
        oncancel: (event) => (event.preventDefault(), leave()),
        onclose: () => !leaving && leave(),
        onpointerdown: () => room.hasAttribute("data-scene") && hurry(),
        onkeydown(event) {
          event.stopPropagation(); // The folder behind has its own keys.
          if (event.ctrlKey || event.metaKey || event.altKey || event.target === choice) return;
          const run = { "+": () => bigger.click(), "=": () => bigger.click(), "-": () => smaller.click(), 0: () => zoomTo(1), "[": () => go(at - 1), "]": () => go(at + 1) }[event.key];
          if (run) event.preventDefault(), run();
        },
      },
      room,
    );

    // The paper

    let paper; // {node, print}: what is in the machine
    const strip = () => h("i", { class: "holes", "aria-hidden": "true" });
    function put(...content) {
      const print = h("div", { class: "printed" }, content);
      const node = h("div", { class: "sheaf", "data-kind": doc.kind }, strip(), print, strip());
      const before = paper;
      paper = { node, print };
      bay.replaceChildren(node);
      bay.scrollTo(0, 0);
      size();
      return before;
    }
    const wide = () => bay.clientWidth - 2 * (paper.node.firstChild.offsetWidth || 0);
    /** Slides are drawn in their own measure, so they fill the paper at 100 percent. */
    function size() {
      if (paper && doc.kind === "powerpoint") {
        const scale = zoom * Math.min(1.25, (wide() - 32) / doc.wide);
        paper.print.style.zoom = scale.toFixed(4);
        // Enough paper follows the last slide to bring it to the top as well.
        paper.print.style.paddingBottom = `${Math.max(72, (bay.clientHeight - 90) / scale - doc.high)}px`;
      } else if (paper) paper.print.style.zoom = zoom;
      percent.textContent = `${Math.round(zoom * 100)}%`;
      smaller.disabled = zoom <= LEAST;
      bigger.disabled = zoom >= MOST;
    }
    /** What is in the middle stays there. */
    function zoomTo(wanted) {
      if (!paper) return;
      const [part, side] = [(bay.scrollTop + bay.clientHeight / 2) / bay.scrollHeight, (bay.scrollLeft + bay.clientWidth / 2) / bay.scrollWidth];
      const isAtTop = bay.scrollTop < 2;
      zoom = Math.min(MOST, Math.max(LEAST, wanted));
      size();
      if (!isAtTop) bay.scrollTop = part * bay.scrollHeight - bay.clientHeight / 2;
      bay.scrollLeft = side * bay.scrollWidth - bay.clientWidth / 2;
    }

    /** Prints line by line: the head runs across, the paper moves up by one step. The text can be read from the first line on. */
    function print() {
      if (isCalm() || document.hidden) return;
      const far = Math.min(bay.clientHeight, paper.node.offsetHeight);
      const steps = Array.from({ length: LINES + 1 }, (_, i) => far * (1 - i / LINES));
      const frames = steps.flatMap((y, i) => (i ? [{ offset: (i - 0.45) / LINES, transform: `translateY(${steps[i - 1]}px)`, easing: "ease-in-out" }, { offset: i / LINES, transform: `translateY(${y}px)` }] : [{ offset: 0, transform: `translateY(${y}px)` }]));
      play("printRun");
      const run = paper.node.animate(frames, { duration: PRINT });
      const way = head.parentNode.clientWidth - head.offsetWidth - 8;
      head.animate({ transform: Array.from({ length: LINES + 1 }, (_, i) => `translateX(${i % 2 ? way : 0}px)`) }, { duration: PRINT });
      knob.animate({ rotate: ["0deg", "300deg"] }, { duration: PRINT, easing: `steps(${LINES})` });
      return run.finished.catch(() => {});
    }
    bay.addEventListener("scroll", () => {
      knob.style.rotate = `${Math.round(bay.scrollTop / 2)}deg`;
      if (doc?.kind !== "powerpoint") return;
      const line = bay.getBoundingClientRect().top + slides[0].getBoundingClientRect().height * 0.4;
      const now = slides.findLastIndex((one) => one.getBoundingClientRect().top <= line);
      if (now >= 0 && now !== at) (at = now), tell();
    }, { passive: true });

    function tell() {
      const { length } = doc.sheets;
      const many = length > 1;
      choice.hidden = previous.hidden = following.hidden = !many;
      if (many) choice.selectedIndex = at;
      previous.disabled = at <= 0;
      following.disabled = at >= length - 1;
      facts.textContent = doc.kind === "word" ? "Read only" : many ? `of ${length}` : doc.sheets[0].name;
    }
    async function go(wanted) {
      if (!doc || wanted < 0 || wanted >= doc.sheets.length || (wanted === at && paper)) return;
      if (doc.kind === "powerpoint") return slides[wanted].scrollIntoView({ block: "start", behavior: isCalm() ? "auto" : "smooth" });
      at = wanted;
      tell();
      const mine = ++turn;
      try {
        const node = await doc.sheets[at].draw();
        if (mine !== turn || leaving) return;
        put(node);
        news.textContent = doc.sheets[at].name ?? "";
        print();
      } catch (problem) {
        if (mine === turn && !leaving) fail(problem);
      }
    }

    /** Slides are drawn when they come near, so a long talk opens as fast as a short one. */
    function layOut() {
      const near = new IntersectionObserver((seen) => {
        for (const { target, isIntersecting } of seen) {
          if (!isIntersecting) continue;
          near.unobserve(target);
          Promise.resolve()
            .then(() => doc.sheets[slides.indexOf(target)].draw())
            .then((node) => target.replaceChildren(node), () => target.replaceChildren(h("p", { class: "cut" }, "This slide is damaged.")));
        }
      }, { root: bay, rootMargin: "100% 0px" });
      slides = doc.sheets.map(() => h("div", { class: "slide-place", style: `--wide: ${doc.wide}px; --high: ${doc.high}px` }));
      put(slides);
      slides.forEach((one) => near.observe(one));
    }

    function fail(problem) {
      room.dataset.lamp = "error";
      facts.textContent = "Paper out";
      if (!(problem instanceof Unreadable)) console.warn(problem);
      bay.replaceChildren(h("div", { class: "blank" }, h("p", { role: "alert" }, problem instanceof Unreadable ? problem.message : "This file can't be shown here. Download it to open it."), key("Download", () => download(item), { class: "primary" })));
    }

    // The way in and out

    let events = [];
    let flyer;
    const then = (time, run) => events.push(cue(room, time, run));
    const move = (node, change, options) => node.animate(change, { fill: "both", ...options });
    const ended = (...all) => Promise.all(all.map((one) => one.finished)).then(() => true, () => false);
    const hurry = () => room.getAnimations({ subtree: true }).filter((one) => Number.isFinite(one.effect.getComputedTiming().endTime)).forEach((one) => one.finish());
    const below = () => `translateY(${innerHeight * 1.05}px)`;
    const pose = (spot, turned = 0) => `translate(${spot.x - 40}px, ${spot.y - 40}px) scale(${spot.scale}) rotate(${turned}deg)`;
    const launch = (node) => ((flyer = h("i", { class: "sheet-flyer", "aria-hidden": "true" }, node)), room.append(flyer), flyer);
    /** Where the paper leaves the machine */
    const mouth = () => {
      const box = head.parentNode.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top, scale: 0.7 };
    };

    async function enter() {
      if (isCalm()) return;
      room.setAttribute("data-scene", "");
      const from = home();
      const begin = over(from, 80) ?? { x: innerWidth / 2, y: innerHeight + 80, scale: 0.6 };
      const goal = mouth();
      from?.setAttribute("data-out", "");
      play("printerIn", ARRIVE / 1000);
      const sheet = launch(fileIcon(item.label));
      move(sheet, [
        { transform: pose(begin), opacity: 0, easing: "ease-out" },
        { offset: 0.12, opacity: 1 },
        { offset: 0.6, transform: pose({ x: (begin.x + goal.x) / 2, y: Math.max(60, goal.y - 220), scale: 1.25 }, 6), easing: "cubic-bezier(.5, 0, .8, .6)" },
        { offset: 0.96, opacity: 1 },
        { transform: pose(goal), opacity: 0 },
      ], { duration: FEED - 20 });
      const rising = move(device, [{ transform: below(), easing: "cubic-bezier(.12, .78, .2, 1)" }, { offset: 0.84, transform: "translateY(-5px)", easing: "ease-in-out" }, { transform: "translateY(0)" }], { delay: ARRIVE, duration: 480 });
      const dark = move(dim, { opacity: [0, 1] }, { duration: 420 });
      const waits = room.animate([], { duration: FEED });
      if (!(await ended(rising, dark, waits)) || leaving) return;
      [rising, dark].forEach((one) => one.cancel());
      dim.style.opacity = 1;
      sheet.remove();
      room.removeAttribute("data-scene");
    }

    async function leave() {
      if (leaving) return hurry();
      leaving = true;
      turn++;
      stopLoading.abort();
      events.forEach((stop) => stop());
      document.removeEventListener("visibilitychange", hidden);
      watcher.disconnect();
      const calm = isCalm();
      const high = getComputedStyle(device).transform;
      if (!calm) {
        room.getAnimations({ subtree: true }).forEach((one) => one.cancel());
        room.dataset.lamp = "off";
        // The paper is torn off at the edge of the machine, and goes back to its place as the file it was.
        if (paper) {
          play("paperTear");
          bay.style.overflow = "hidden";
          move(paper.node, [{ transform: "none", easing: "ease-in" }, { offset: 0.3, transform: "translateY(-10px) rotate(-.6deg)", easing: "cubic-bezier(.5, 0, .9, .5)" }, { transform: "translateY(-110%) rotate(1.4deg)" }], { duration: 260 });
        }
        room.inert = true;
        document.body.append(room);
      }
      if (dialog.open) dialog.close();
      dialog.remove();
      const done = () => {
        clear = undefined;
        room.remove();
        document.querySelectorAll("[data-out]").forEach((node) => node.removeAttribute("data-out"));
      };
      resolve();
      if (calm) return done();
      clear = done;
      await Promise.resolve();
      flyer?.remove();
      const to = home();
      to?.setAttribute("data-out", "");
      const begin = mouth();
      const goal = over(to, 80);
      const sheet = launch(fileIcon(item.label));
      play("printerOut", 0.14);
      const flying = move(sheet, [{ transform: pose({ ...begin, y: begin.y - 40, scale: 1.3 }, -6), opacity: 0 }, { offset: 0.2, opacity: 1, easing: GLIDE }, { offset: 0.88, opacity: 1 }, { transform: goal ? pose(goal) : pose({ ...begin, y: begin.y - 200, scale: 1 }), opacity: 0 }], { delay: 120, duration: 400 });
      const sinking = move(device, { transform: [high === "none" ? "translateY(0)" : high, below()] }, { delay: 180, duration: 380, easing: "cubic-bezier(.55, 0, .85, .5)" });
      const light = move(dim, { opacity: [1, 0] }, { delay: 120, duration: 400, easing: "ease-in-out" });
      then(440, () => document.querySelectorAll("[data-out]").forEach((node) => node.removeAttribute("data-out")));
      await ended(flying, sinking, light);
      if (clear === done) done();
    }

    const hidden = () => document.hidden && hurry();
    const watcher = new ResizeObserver(() => paper && size());
    document.addEventListener("visibilitychange", hidden);
    document.body.append(dialog);
    dialog.showModal();
    room.focus({ preventScroll: true });
    watcher.observe(bay);

    const file = (async () => {
      const response = await fetch(fileUrl(item.path), { signal: stopLoading.signal });
      if (!response.ok) throw new Error(`status ${response.status}`);
      if (Number(response.headers.get("Content-Length")) > LARGEST) throw new Unreadable("This file is too large to show here.");
      return readOffice(new Uint8Array(await response.arrayBuffer()));
    })();
    file.catch(() => {});
    enter()
      .then(async () => {
        if (leaving) return;
        room.dataset.lamp = "waits";
        doc = await file;
        if (leaving) return;
        choice.append(...doc.sheets.map(({ name }) => h("option", {}, name ?? "")));
        if (doc.kind === "powerpoint") layOut();
        else put(await doc.sheets[0].draw());
        if (leaving) return;
        room.dataset.lamp = "on";
        tell();
        news.textContent = `${item.label} is printed.`;
        bay.focus({ preventScroll: true });
        await print();
      })
      .catch((problem) => leaving || fail(problem));
  });
}
