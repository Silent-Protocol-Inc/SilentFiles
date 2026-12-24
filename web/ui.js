// Menus, dialogs and messages.
import { SINK, face, gone, h, iconButton, isCalm, key, plain } from "./dom.js";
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
  if (anchor instanceof Element) {
    pop.showPopover({ source: anchor });
    focus();
    return pop;
  }
  pop.classList.add("at-point");
  whenReleased(() => {
    pop.showPopover();
    pop.style.left = `${Math.max(8, Math.min(anchor.x, innerWidth - pop.offsetWidth - 8))}px`;
    pop.style.top = `${Math.max(8, Math.min(anchor.y, innerHeight - pop.offsetHeight - 8))}px`;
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

export function openMenu(anchor, items) {
  const menu = popUp(anchor, "menu", items.filter(Boolean).map(([label, run, keys]) => plain([h("span", {}, label), keys && h("kbd", {}, keys)], () => (menu.hidePopover(), run()))));
  menu.addEventListener("keydown", (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const buttons = [...menu.children];
    buttons.at((buttons.indexOf(document.activeElement) + step) % buttons.length).focus();
  });
}

/**
 * Opens a dialog. `before` comes above the field and `content` below it; `only` leaves out Cancel. `other` is a second, more serious choice: [label, run]. It stays open and explains why when `run` fails. Resolves to whether it was
 * confirmed.
 */
export function ask({ title, text, before, field, content, action, danger, run, other, only }) {
  return new Promise((resolve) => {
    let confirmed = false;
    const input = field && h("input", { type: field.type ?? "text", value: field.value ?? "", inputmode: field.mode, list: field.list, placeholder: field.placeholder, required: true, autocomplete: field.autocomplete ?? "off", spellcheck: "false" });
    const error = h("p", { class: "error", role: "alert" });
    const confirm = h("button", { class: `key ${danger ? "danger" : "primary"}` }, face(action));
    const second = other && h("button", { class: "key danger" }, face(other[0]));
    const form = h(
      "form",
      {
        async onsubmit(event) {
          event.preventDefault();
          const pressed = event.submitter ?? confirm;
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
        },
      },
      h("h2", { id: "ask" }, title),
      text && h("p", {}, text),
      before,
      input && h("label", {}, field.label, input),
      content,
      error,
      h("div", { class: "buttons" }, !only && key("Cancel", () => dialog.close()), second, confirm),
    );
    const dialog = h("dialog", { "aria-labelledby": "ask", onclose: () => (play("shut"), gone(dialog, undefined, 180), resolve(confirmed)) }, form);
    document.body.append(dialog);
    dialog.showModal();
    play("menu");
    if (!input && !danger) confirm.focus();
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

