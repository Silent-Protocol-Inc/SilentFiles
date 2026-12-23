// Pictures in a pop-up: zoom, move around, turn to the next one.
import { gone, h, iconKey, isCalm } from "./dom.js";
import { fileUrl } from "./server.js";

const MOST = 16;
const STEP = 1.4;
const SWIPE = 60; // pixels

/** `items` are the pictures around the one at `at`: {path, label}. Resolves to the last one seen. */
export function openViewer(items, at, { download }) {
  return new Promise((resolve) => {
    const image = h("img", { draggable: "false", onload: loaded, onerror: failed });
    const stage = h("div", { class: "stage", tabindex: "0", "aria-label": "Picture. Use plus, minus and the arrow keys." }, image);
    const title = h("h2", { id: "viewer" });
    const place = h("p", { "aria-live": "polite" });
    const percent = h("output", { "aria-label": "Zoom" });
    // Where the picture is: its size compared to the original, and the shift from the middle.
    let zoom = 1;
    let x = 0;
    let y = 0;
    const smallest = () => Math.min(1, stage.clientWidth / (image.offsetWidth || 1), stage.clientHeight / (image.offsetHeight || 1));
    const isFit = () => zoom <= smallest() * 1.001;

    function draw(glide) {
      const room = (length, shown) => Math.max(0, (length * zoom - shown) / 2);
      const [wide, high] = [room(image.offsetWidth, stage.clientWidth), room(image.offsetHeight, stage.clientHeight)];
      x = Math.min(wide, Math.max(-wide, x));
      y = Math.min(high, Math.max(-high, y));
      image.style.transition = glide && !isCalm() ? "transform 180ms cubic-bezier(.2, .8, .2, 1)" : "none";
      image.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${zoom})`;
      percent.textContent = `${Math.round(zoom * 100)}%`;
      smaller.disabled = isFit();
      bigger.disabled = zoom >= MOST;
      stage.dataset.zoomed = !isFit();
    }
    function fit(glide) {
      zoom = smallest();
      x = y = 0;
      draw(glide);
    }
    /** Zooms so that the spot under the pointer stays where it is. */
    function zoomTo(wanted, point, glide) {
      const next = Math.min(MOST, Math.max(smallest(), wanted));
      const box = stage.getBoundingClientRect();
      const px = point ? point.x - box.left - box.width / 2 : 0;
      const py = point ? point.y - box.top - box.height / 2 : 0;
      x = px - ((px - x) * next) / zoom;
      y = py - ((py - y) * next) / zoom;
      zoom = next;
      draw(glide);
    }
    const toggle = (point) => (isFit() ? zoomTo(Math.max(1, zoom * 2.5), point, true) : fit(true));

    function loaded() {
      stage.removeAttribute("aria-busy");
      image.width = image.naturalWidth || 512; // Drawings may not say how large they are.
      fit();
    }
    function failed() {
      stage.removeAttribute("aria-busy");
      place.textContent = "This picture can't be shown. Download it to open it.";
    }
    function show(next) {
      at = (next + items.length) % items.length;
      const item = items[at];
      stage.setAttribute("aria-busy", "true");
      image.removeAttribute("style");
      image.removeAttribute("width");
      image.alt = item.label;
      image.src = fileUrl(item.path);
      title.textContent = item.label;
      place.textContent = items.length > 1 ? `Picture ${at + 1} of ${items.length}` : "";
      // The neighbour is ready before it is asked for.
      if (items.length > 1) new Image().src = fileUrl(items[(at + 1) % items.length].path);
    }

    const pointers = new Map();
    let start;
    let lastTap = 0;
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    };
    stage.addEventListener("pointerdown", (event) => {
      if (event.button) return;
      stage.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      start = { x: event.clientX, y: event.clientY, single: pointers.size === 1, fit: isFit() };
    });
    stage.addEventListener("pointermove", (event) => {
      const before = pointers.get(event.pointerId);
      if (!before) return;
      const old = pointers.size === 2 && spread();
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (old) {
        const now = spread();
        x += now.middle.x - old.middle.x;
        y += now.middle.y - old.middle.y;
        zoomTo((zoom * now.distance) / old.distance, now.middle);
      } else {
        x += event.clientX - before.x;
        y += event.clientY - before.y;
        draw();
      }
    });
    const lift = (event) => {
      if (!pointers.delete(event.pointerId) || !start?.single || event.type !== "pointerup") return;
      const moved = { x: event.clientX - start.x, y: event.clientY - start.y };
      if (start.fit && items.length > 1 && Math.abs(moved.x) > SWIPE && Math.abs(moved.x) > 2 * Math.abs(moved.y)) return show(at - Math.sign(moved.x));
      if (event.pointerType !== "touch" || Math.hypot(moved.x, moved.y) > 10) return;
      // Touch browsers send no double click where they leave touches to the page.
      if (event.timeStamp - lastTap < 300) toggle(event), (lastTap = 0);
      else lastTap = event.timeStamp;
    };
    stage.addEventListener("pointerup", lift);
    stage.addEventListener("pointercancel", lift);
    stage.addEventListener("dblclick", (event) => event.pointerType !== "touch" && toggle({ x: event.clientX, y: event.clientY }));
    stage.addEventListener("wheel", (event) => {
      event.preventDefault();
      const lines = event.deltaMode ? 33 : 1;
      zoomTo(zoom * Math.exp(-event.deltaY * lines * (event.ctrlKey ? 0.01 : 0.002)), { x: event.clientX, y: event.clientY });
    }, { passive: false });

    const smaller = iconKey("zoom-out", "Zoom out", () => zoomTo(zoom / STEP, undefined, true));
    const bigger = iconKey("zoom-in", "Zoom in", () => zoomTo(zoom * STEP, undefined, true));
    const dialog = h(
      "dialog",
      {
        class: "viewer",
        "aria-labelledby": "viewer",
        onclose() {
          watcher.disconnect();
          gone(dialog, undefined, 180);
          resolve(items[at]);
        },
        onkeydown(event) {
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          const keys = {
            "+": () => bigger.click(),
            "=": () => bigger.click(),
            "-": () => smaller.click(),
            0: () => fit(true),
            1: () => zoomTo(1, undefined, true),
            ArrowRight: () => (isFit() ? show(at + 1) : ((x -= 80), draw(true))),
            ArrowLeft: () => (isFit() ? show(at - 1) : ((x += 80), draw(true))),
            ArrowDown: () => ((y -= 80), draw(true)),
            ArrowUp: () => ((y += 80), draw(true)),
          };
          event.stopPropagation(); // The folder behind has its own keys.
          if (!keys[event.key]) return;
          event.preventDefault();
          keys[event.key]();
        },
      },
      h("header", {}, h("div", {}, title, place), iconKey("close", "Close", () => dialog.close())),
      stage,
      h(
        "footer",
        { class: "actions" },
        items.length > 1 && iconKey("prev", "Previous picture", () => show(at - 1)),
        smaller,
        percent,
        bigger,
        iconKey("fit", "Fit to screen", () => fit(true)),
        items.length > 1 && iconKey("next", "Next picture", () => show(at + 1)),
        iconKey("download", "Download", () => download(items[at])),
      ),
    );
    const watcher = new ResizeObserver(() => (stage.dataset.zoomed === "true" ? draw() : fit()));
    document.body.append(dialog);
    dialog.showModal();
    stage.focus();
    watcher.observe(stage);
    show(at);
  });
}
