// Putting SilentFiles on the home screen of a phone or among the programs of a computer. Browsers that can do it hand out
// one offer when the page opens, so it is caught here and kept until somebody presses the key.
import { h, icon, key } from "./dom.js";

let offer;
let changed = () => {};
addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault(); // The browser would show a bar of its own.
  offer = event;
  changed();
});
addEventListener("appinstalled", () => {
  offer = undefined;
  installed = true;
  changed();
});

let installed = false;
const isApp = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isApple = () => navigator.standalone !== undefined; // Only iPhones and iPads know this word.

const steps = (...lines) => h("ol", { class: "steps" }, lines.map((line) => h("li", {}, line)));

/** What to say and offer on this device */
function ways() {
  if (isApp()) return [h("p", {}, "You are using the installed app.")];
  if (installed) return [h("p", {}, "Installed. Open SilentFiles from your home screen or your programs.")];
  const why = h("p", { class: "hint" }, "SilentFiles gets an icon of its own and opens without the bars of the browser. It still needs a connection to your server.");
  if (!isSecureContext) return [why, h("p", {}, "This works only over HTTPS. Open SilentFiles at an address that starts with https://.")];
  if (offer) {
    const install = async () => {
      const asked = offer;
      offer = undefined; // It can be used once. After a no, the browser may hand out another one.
      await asked.prompt();
      changed();
    };
    return [why, h("div", { class: "actions" }, key([icon("download"), "Install on this device"], install, { class: "primary" }))];
  }
  if (isApple()) return [why, steps("Press Share in Safari.", "Choose Add to Home Screen.", "Press Add.")];
  return [why, h("p", {}, "Open the menu of your browser and choose Install, Add to Home Screen or Add to Dock. Firefox on a computer can't do this.")];
}

export function installPart() {
  const part = h("section", { class: "about-part", "aria-live": "polite" });
  changed = () => part.replaceChildren(h("h2", {}, "On this device"), ...ways());
  changed();
  return part;
}
