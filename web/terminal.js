// The machine around the files: a display with the name and the connection above them, and one below that counts what is shown.
import { h, icon, isCalm } from "./dom.js";
import { isStopped } from "./server.js";

const lamp = h("span", { class: "contact", role: "status" });
/** Both machines have one, and both say the same. */
const lamps = [lamp];
export function lampOf() {
  lamps.push(h("span", { class: "contact" }));
  return lamps.at(-1);
}
const parts = ["records", "picked", "bytes"].map((name) => h("span", { class: name }));
const tally = h("p", { class: "tally" }, parts);
/** The part of the machine that holds the tabs and the sheet. */
export const bay = h("div", { class: "drawer" });

/** Like a liquid crystal, a new text needs a moment to turn dark. */
function write(node, text) {
  if (node.textContent === text) return;
  node.textContent = text;
  if (!isCalm() && node.isConnected) node.animate({ opacity: [0.25, 1] }, { duration: 140, easing: "steps(3)" });
}

/** The display below: how much is listed, how much of it is selected, and the size of the files. */
export const tell = (...texts) => parts.forEach((part, at) => write(part, texts[at] || ""));

let reached;
function connection(now) {
  if (now === reached) return;
  reached = now;
  for (const one of lamps) {
    one.dataset.state = now ? "on" : "off";
    write(one, now ? "Connected" : "No connection");
  }
}

let soon;
/** Asks for a page that needs no session, so that looking does not keep anybody signed in. */
async function look() {
  clearTimeout(soon);
  if (document.hidden) return;
  try {
    const { status, headers } = await fetch("/shortcuts", { method: "HEAD", cache: "no-store" });
    connection(!isStopped(headers.get("cf-mitigated")) && status < 500);
  } catch {
    connection(false);
    if (navigator.onLine) soon = setTimeout(look, 3000); // The first request after a break often fails too.
  }
}

export function terminal(gauge) {
  connection(true);
  addEventListener("reached", ({ detail }) => connection(detail));
  addEventListener("offline", () => connection(false));
  addEventListener("online", look);
  document.addEventListener("visibilitychange", look);
  setInterval(look, 30000);
  const sign = h("div", { class: "nameplate" }, h("strong", {}, icon("mark"), "SilentFiles", h("span", {}, "Data archive")), h("small", {}, "Magnetic storage management system"), lamp);
  return h("div", { class: "berth" }, h("div", { class: "desk" }, sign, bay, h("div", { class: "counts" }, tally, gauge)));
}
