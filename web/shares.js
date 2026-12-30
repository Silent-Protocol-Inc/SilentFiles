// Share links, for the owner: making one for a file or folder, and the page that lists and ends them.
import { amount, face, h, iconKey, key } from "./dom.js";
import { call, nameOf, placeOf, postJson, urlOf } from "./server.js";
import { pictureOf, qr, rowsOf } from "./qr.js";
import { picker } from "./settings.js";
import { ask, toast } from "./ui.js";

const COUNTS = [["1", "1 file"], ["10", "10 files"], ["100", "100 files"], ["1000", "1,000 files"]];
const SIZES = [["100000000", "100 MB"], ["1000000000", "1 GB"], ["10000000000", "10 GB"], ["100000000000", "100 GB"]];

const LENGTHS = [["1", "1 hour"], ["24", "1 day"], ["168", "1 week"], ["720", "30 days"], ["8760", "1 year"]];
const times = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const when = (seconds) => times.format(seconds * 1000);
const addressOf = ({ id }) => `${location.origin}/s/${id}`;
const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);

async function copy(share) {
  try {
    await navigator.clipboard.writeText(addressOf(share));
    toast("Link copied.");
  } catch {
    toast("The browser didn't allow copying. Select the link and copy it.", undefined, "error");
  }
}

const field = (share) => {
  const input = h("input", { type: "text", readonly: true, value: addressOf(share), "aria-label": `Link to ${nameOf(share.path)}`, onfocus: () => input.select() });
  return h("div", { class: "address" }, input, iconKey("copy", "Copy link", () => copy(share)));
};

/** The link as a printed label, for a phone nearby or a sheet of paper. The code is made on this server. */
const label = (share, rows) =>
  h(
    "figure",
    { class: "qr-label" },
    qr(rows, `QR code of the link to ${nameOf(share.path)}`),
    h("figcaption", {}, h("strong", {}, nameOf(share.path)), h("span", {}, `Until ${when(share.until)}`), h("a", { class: "link", href: pictureOf(rows), download: `QR code ${nameOf(share.path)}.png` }, "Save as a picture")),
  );

async function showCode(share) {
  const rows = await rowsOf(addressOf(share));
  await ask({ title: "Scan to open the link", text: share.locked ? "It asks for the password after that." : undefined, content: label(share, rows), action: "Done", only: true });
}

/** Asks how long, then shows the link. */
export const share = (item) => makeLink(item, false);
/** A link through which others put files into a folder, without seeing what is in it. */
export const askForFiles = (item) => makeLink(item, true);

async function makeLink(item, takes) {
  let [files, bytes] = ["100", "1000000000"];
  let hours = "168";
  const password = h("input", { type: "text", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-describedby": "link-password" });
  let made;
  const done = await ask({
    title: `${takes ? "Ask for files in" : "Share"} ${item.label ?? nameOf(item.path)}`,
    text: takes ? "Everyone who has the link can put files into this folder. They see its name, but nothing that is in it, and they can't replace or delete anything." : `Everyone who has the link can see and download ${item.dir ? "what is in this folder, except hidden files" : "this file"}. They can't change anything.`,
    content: h(
      "div",
      { class: "link-choices" },
      picker("The link works for", hours, LENGTHS, (value) => (hours = value)),
      takes && [picker("It takes at most", files, COUNTS, (value) => (files = value)), picker("And together at most", bytes, SIZES, (value) => (bytes = value))],
      h("label", {}, "Password, if you want one", password),
      h("p", { class: "hint", id: "link-password" }, "At least 8 characters. Send it separately from the link."),
    ),
    action: "Create link",
    run: async () => (made = await (await postJson("/api/shares", { path: item.path, hours: Number(hours), password: password.value, inbox: takes ? [Number(files), Number(bytes)] : undefined })).json()),
  });
  if (!done) return;
  // The link is made. Without its code it still works.
  const rows = local ? undefined : await rowsOf(addressOf(made)).catch(() => undefined);
  await ask({
    title: "The link is ready",
    text: `It works until ${when(made.until)}${made.locked ? " and asks for the password you chose. The password isn't shown again" : ""}. You can end it earlier under Shared links.`,
    content: h("div", { class: "made-link" }, field(made), rows && label(made, rows), local && h("p", { class: "hint" }, "You opened SilentFiles on this computer itself, so this link works only here. Open SilentFiles under its address in your network to make links for others.")),
    action: "Done",
    only: true,
  });
}

export async function sharesSheet({ refresh }) {
  const shares = await (await call("GET", "/api/shares")).json();
  const end = (share) =>
    ask({
      title: `End the link to ${nameOf(share.path)}?`,
      text: "Whoever has it can't open it any more.",
      action: "End link",
      danger: true,
      run: () => call("DELETE", `/api/shares?id=${share.id}`),
    }).then((ended) => ended && (toast("The link has ended."), refresh()));
  const card = (share) =>
    h(
      "li",
      {},
      h(
        "div",
        {},
        h("h2", {}, h("a", { href: urlOf(share.path), "data-path": share.path }, nameOf(share.path))),
        h("p", { class: "hint" }, `${placeOf(share.path)}. Works until ${when(share.until)}.${share.locked ? " Asks for a password." : ""}`),
        share.inbox && h("p", { class: "hint" }, `Takes files. ${share.inbox.files.toLocaleString()} of ${share.inbox.most_files.toLocaleString()} arrived, ${amount(share.inbox.bytes)} of ${amount(share.inbox.most_bytes)}.`),
        h("p", { class: "hint" }, share.opened ? `Opened ${share.opened === 1 ? "once" : `${share.opened.toLocaleString()} times`}, last on ${when(share.last)}.` : "Not opened yet."),
      ),
      h("div", { class: "actions" }, h("a", { class: "key", href: addressOf(share), target: "_blank", rel: "noopener" }, face("Look")), key("Copy link", () => copy(share)), !local && key("QR code", () => showCode(share).catch((problem) => toast(problem.message, undefined, "error"))), key("End link", () => end(share), { class: "danger" })),
    );
  return [
    h("header", {}, h("h1", { tabindex: "-1" }, "Shared links")),
    h("p", { class: "kept" }, "Each link opens one file or folder until its time is over. To make one, choose Share link in the menu of an item, or Ask for files in the menu of a folder."),
    shares.length ? h("ul", { class: "servers" }, shares.map(card)) : h("p", { class: "empty" }, "Nothing is shared at the moment."),
  ];
}
