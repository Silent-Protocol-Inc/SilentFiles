// Share links, for the owner: making one for a file or folder, and the page that lists and ends them.
import { face, h, iconKey, key } from "./dom.js";
import { call, nameOf, placeOf, postJson, urlOf } from "./server.js";
import { picker } from "./settings.js";
import { ask, toast } from "./ui.js";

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

/** Asks how long, then shows the link. */
export async function share(item) {
  let hours = "168";
  const password = h("input", { type: "text", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-describedby": "link-password" });
  let made;
  const done = await ask({
    title: `Share ${item.label ?? nameOf(item.path)}`,
    text: `Everyone who has the link can see and download ${item.dir ? "what is in this folder, except hidden files" : "this file"}. They can't change anything.`,
    content: h(
      "div",
      { class: "link-choices" },
      picker("The link works for", hours, LENGTHS, (value) => (hours = value)),
      h("label", {}, "Password, if you want one", password),
      h("p", { class: "hint", id: "link-password" }, "At least 8 characters. Send it separately from the link."),
    ),
    action: "Create link",
    run: async () => (made = await (await postJson("/api/shares", { path: item.path, hours: Number(hours), password: password.value })).json()),
  });
  if (!done) return;
  await ask({
    title: "The link is ready",
    text: `It works until ${when(made.until)}${made.locked ? " and asks for the password you chose. The password isn't shown again" : ""}. You can end it earlier under Shared links.`,
    content: h("div", {}, field(made), local && h("p", { class: "hint" }, "You opened SilentFiles on this computer itself, so this link works only here. Open SilentFiles under its address in your network to make links for others.")),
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
        h("p", { class: "hint" }, share.opened ? `Opened ${share.opened === 1 ? "once" : `${share.opened.toLocaleString()} times`}, last on ${when(share.last)}.` : "Not opened yet."),
      ),
      h("div", { class: "actions" }, h("a", { class: "key", href: addressOf(share), target: "_blank", rel: "noopener" }, face("Look")), key("Copy link", () => copy(share)), key("End link", () => end(share), { class: "danger" })),
    );
  return [
    h("header", {}, h("h1", { tabindex: "-1" }, "Shared links")),
    h("p", { class: "kept" }, "Each link opens one file or folder until its time is over. To make one, choose Share link in the menu of an item."),
    shares.length ? h("ul", { class: "servers" }, shares.map(card)) : h("p", { class: "empty" }, "Nothing is shared at the moment."),
  ];
}
