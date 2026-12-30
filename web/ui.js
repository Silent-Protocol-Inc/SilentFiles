// Menus, dialogs and messages.
import { SINK, face, gone, h, icon, iconButton, isCalm, key, plain } from "./dom.js";
import { play } from "./sound.js";

const toastArea = document.getElementById("toast");
// Marks for the style sheet: a message or the keychain is on the page, so the sheet leaves room for it. The same rule with
// `:has()` would make the browser style the whole page again for every new element.
for (const [area, mark, query] of [[toastArea, "data-toast", "*"], [document.getElementById("uploads"), "data-keychain", ".keychain"]])
  new MutationObserver(() => document.body.toggleAttribute(mark, [...area.children].some((child) => child.matches(query)))).observe(area, { childList: true });

/** Shows something next to the key that was pressed, or at a point {x, y}, until the next press elsewhere. */
// A right-click menu opens while the button is still down. Letting go would count as a press outside and close it.
let held = false;
for (const type of ["pointerdown", "pointerup", "pointercancel"]) addEventListener(type, () => (held = type === "pointerdown"), true);
function whenReleased(run) {
  if (!held) return run();
  const go = () => {
    for (const type of ["pointerup", "pointercancel"]) removeEventListener(type, go);
    setTimeout(run);
  };
  for (const type of ["pointerup", "pointercancel"]) addEventListener(type, go);
}

export function popUp(anchor, name, ...content) {
  const pop = h("div", { class: `pop ${name}`, popover: "auto", ontoggle: (event) => event.newState === "closed" && (play("shut"), gone(pop)) }, content);
  document.body.append(pop);
  play("menu");
  const focus = () => (pop.querySelector("[autofocus]") ?? pop.querySelector("input:checked, button, select"))?.focus();
  const pin = ({ x, y }) => {
    pop.classList.add("at-point");
    pop.fit = () => {
      pop.style.left = `${Math.max(8, Math.min(x, innerWidth - pop.offsetWidth - 8))}px`;
      pop.style.top = `max(var(--clear-top), min(${y}px, 100dvh - ${pop.offsetHeight}px - var(--clear-bottom)))`;
    };
  };
  if (anchor instanceof Element) {
    pop.showPopover({ source: anchor });
    focus();
    // The list can be drawn again meanwhile, when an upload ends for example. Then its key is gone, and this stays where it was last.
    let place;
    const follow = () => {
      if (!pop.isConnected || !anchor.isConnected) return;
      place = pop.getBoundingClientRect();
      requestAnimationFrame(follow);
    };
    follow();
    const watch = new MutationObserver(() => {
      if (pop.isConnected && anchor.isConnected) return;
      watch.disconnect();
      if (!pop.isConnected) return;
      pin(place);
      pop.fit();
    });
    watch.observe(document.body, { childList: true, subtree: true });
    return pop;
  }
  pin(anchor);
  whenReleased(() => {
    pop.showPopover();
    pop.fit();
    focus();
  });
  return pop;
}

/** One line of text that runs along when it is too long for its place. Pointing at it holds it still. */
export function ticker(text = "") {
  const words = h("span");
  const again = h("span", { "aria-hidden": "true" });
  const node = h("span", { class: "ticker" }, words, again);
  const measure = () => {
    node.toggleAttribute("data-runs", words.offsetWidth > node.clientWidth);
    node.style.setProperty("--run", `${words.offsetWidth / 45 + 2}s`);
  };
  new ResizeObserver(measure).observe(node);
  node.write = (value) => {
    if (value === words.textContent) return;
    words.textContent = again.textContent = node.title = value;
    measure();
  };
  node.write(text);
  return node;
}

/** The old path above the new one. `write(from, to)` changes them. */
export function route() {
  const ends = [ticker(), ticker()];
  const rows = ["From", "To"].map((label, i) => h("div", {}, h("dt", {}, label), h("dd", {}, ends[i])));
  const node = h("dl", { class: "route" }, rows);
  node.write = (...paths) => paths.forEach((path, i) => ((rows[i].hidden = !path), ends[i].write(path || "")));
  return node;
}

/** Each item is [label, run, keys]. `rest` is what is needed less often: it takes the place of the others when More is pressed. */
export function openMenu(anchor, items, rest = []) {
  const button = ([label, run, keys]) => plain([h("span", {}, label), keys && h("kbd", {}, keys)], () => (menu.hidePopover(), run()));
  const others = rest.filter(Boolean).map(button);
  const further = plain([h("span", {}, "More"), icon("more")], () => {
    menu.replaceChildren(...others);
    menu.fit?.();
    others[0].focus();
    play("menu");
    if (isCalm()) return;
    others.forEach((one, i) => one.animate({ opacity: [0, 1], transform: ["translateX(.75rem)", "none"] }, { duration: 140, delay: i * 14, easing: "cubic-bezier(.2, .8, .2, 1)", fill: "backwards" }));
  }, { class: "further", "aria-expanded": "false" });
  const menu = popUp(anchor, "menu", items.filter(Boolean).map(button), others.length > 1 ? further : others);
  menu.addEventListener("keydown", (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const buttons = [...menu.children];
    buttons.at((buttons.indexOf(document.activeElement) + step) % buttons.length).focus();
  });
}

/**
 * Opens a dialog. `before` comes above the field and `content` below it; `only` leaves out Cancel. `ready` gets a function that says whether the answer can be given now. `other` is a second, more serious choice: [label, run]. It stays open and explains why when `run` fails. Resolves to whether it was
 * confirmed.
 */
export function ask({ title, text, before, field, content, action, danger, run, other, only, ready }) {
  return new Promise((resolve) => {
    let confirmed = false;
    const input = field && h("input", { type: field.type ?? "text", value: field.value ?? "", inputmode: field.mode, list: field.list, placeholder: field.placeholder, required: true, autocomplete: field.autocomplete ?? "off", spellcheck: "false" });
    const error = h("p", { class: "error", role: "alert" });
    const confirm = h("button", { class: `key ${danger ? "danger" : "primary"}` }, face(action));
    // No submit button: Enter would press the first one of a form, and this one can't be undone.
    const second = other && key(other[0], () => answer(second), { class: "danger" });
    async function answer(pressed) {
      pressed.setAttribute("aria-busy", "true");
      error.textContent = "";
      try {
        await (pressed === second ? other[1] : run)?.(field?.type === "password" ? input.value : input?.value.trim());
        confirmed = true;
        dialog.close();
      } catch (problem) {
        error.textContent = problem.message;
        play("error");
        input?.focus();
      } finally {
        pressed.removeAttribute("aria-busy");
      }
    }
    const form = h(
      "form",
      { onsubmit: (event) => (event.preventDefault(), answer(confirm)) },
      h("h2", { id: "ask" }, title),
      text && h("p", {}, text),
      before,
      input && h("label", {}, field.label, input),
      content,
      error,
      // What can't be undone stands apart from the way out and from the safe choice.
      h("div", { class: `buttons ${other ? "apart" : ""}` }, second, !only && key("Cancel", () => dialog.close()), confirm),
    );
    const dialog = h("dialog", { "aria-labelledby": "ask", onclose: () => (play("shut"), gone(dialog, undefined, 180), resolve(confirmed)) }, form);
    ready?.((can) => (confirm.disabled = !can));
    document.body.append(dialog);
    dialog.showModal();
    play("menu");
    if (!input && !danger) confirm.focus();
    if (!input) dialog.scrollTop = 0; // Its beginning comes first, also when its button is below the edge of a small screen.
    if (input) {
      input.focus();
      if (input.type === "url") return;
      const dot = input.value.lastIndexOf(".");
      input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
    }
  });
}

let toastTimer;
/** `sound` is what goes with it: "done" unless it says that something went wrong or away. */
export function toast(message, undo, sound = "done") {
  play(sound);
  clearTimeout(toastTimer);
  for (const moving of toastArea.getAnimations()) moving.cancel();
  const close = () => {
    if (isCalm()) return toastArea.replaceChildren();
    // Another message that arrives meanwhile cancels this.
    toastArea.animate(SINK, { duration: 150, easing: "ease-in" }).onfinish = () => toastArea.replaceChildren();
  };
  const undoNow = async () => {
    close();
    try {
      await undo();
      play("restore");
    } catch (problem) {
      toast(problem.message, undefined, "error");
    }
  };
  toastArea.replaceChildren(h("p", {}, message), undo ? plain("Undo", undoNow) : "", iconButton("close", "Dismiss", close));
  toastTimer = setTimeout(close, undo ? 10_000 : 6_000);
}

