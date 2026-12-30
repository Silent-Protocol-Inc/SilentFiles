// Keys for the owner's own programs: drives in the file manager of a computer or phone, and scripts.
import { h, iconKey, key } from "./dom.js";
import { call, postJson } from "./server.js";
import { picker } from "./settings.js";
import { ask, toast } from "./ui.js";

const LENGTHS = [["30", "30 days"], ["90", "90 days"], ["365", "1 year"], ["", "Until I end it"]];
const RIGHTS = [["", "Only read"], ["write", "Read and change"]];
const days = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const day = (seconds) => days.format(seconds * 1000);
const drive = `${location.origin}/dav/`;

function copyable(label, value) {
  const input = h("input", { type: "text", readonly: true, value, onfocus: () => input.select() });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast("Copied.");
    } catch {
      input.focus();
      toast("The browser didn't allow copying. It is selected, copy it with your keyboard.", undefined, "error");
    }
  };
  return h("div", {}, h("label", {}, label, h("span", { class: "address" }, input, iconKey("copy", `Copy ${label.toLowerCase()}`, copy))));
}

export function keysSection() {
  const part = h("div", { class: "part" }, h("p", { class: "kept" }, "Loading"));
  const draw = async () => {
    try {
      part.replaceChildren(...cards(await (await call("GET", "/api/keys")).json(), draw));
    } catch (problem) {
      part.replaceChildren(h("p", { class: "error" }, problem.message));
    }
  };
  draw();
  return h("section", { id: "drives" }, h("h2", {}, "Drives and programs"), part);
}

function cards(keys, draw) {
  const over = ({ until }) => until && until * 1000 < Date.now();
  const state = (one) => [one.write ? "Reads and changes files." : "Only reads files.", over(one) ? `Ended ${day(one.until)}.` : one.until ? `Works until ${day(one.until)}.` : "Works until you end it.", one.used ? `Last used ${day(one.used)}.` : "Not used yet."].join(" ");
  const end = (one) =>
    ask({
      title: over(one) ? `Remove ${one.name}?` : `End ${one.name}?`,
      text: "Drives and programs that use this key lose their access at once.",
      action: over(one) ? "Remove" : "End key",
      danger: true,
      run: async () => (await call("DELETE", `/api/keys?id=${one.id}`), draw()),
    });
  return [
    h("div", { class: "setting" }, h("div", {}, h("h3", {}, "Keys"), h("p", {}, "A key opens your files as a drive on a computer or phone, or lets a script work with them. It never reaches your account or these settings.")), h("div", { class: "actions" }, key("Make a key", () => make(draw), { class: "primary" }))),
    keys.length > 0 && h("ul", { class: "devices" }, keys.map((one) => h("li", {}, h("div", {}, h("strong", {}, one.name), h("p", {}, state(one))), key(over(one) ? "Remove" : "End", () => end(one), { "aria-label": `${over(one) ? "Remove" : "End"} ${one.name}` })))),
  ].filter(Boolean);
}

async function make(draw) {
  const name = h("input", { type: "text", maxlength: 40, required: true, autocomplete: "off", placeholder: "Laptop" });
  let write = "write";
  let length = "365";
  let made;
  const done = await ask({
    title: "Make a key",
    before: h("div", { class: "link-choices" }, h("label", {}, "Where you will use it", name), picker("It may", write, RIGHTS, (value) => (write = value)), picker("It works for", length, LENGTHS, (value) => (length = value))),
    field: { label: "Your password", type: "password", autocomplete: "current-password" },
    action: "Make key",
    run: async (password) => (made = (await (await postJson("/api/keys", { password, name: name.value, write: Boolean(write), days: length ? Number(length) : undefined })).json()).key),
  });
  if (!done) return;
  draw();
  const plain = location.protocol === "http:" && !["localhost", "127.0.0.1"].includes(location.hostname);
  await ask({
    title: "Your key",
    text: "It is shown only now. Whoever has it can use it like you, so treat it like a password.",
    content: h(
      "div",
      { class: "link-choices" },
      copyable("Key", made),
      copyable("Address of the drive", drive),
      h("p", { class: "hint" }, "To open your files as a drive, connect to this address. Type any user name, and the key as the password."),
      plain && h("p", { class: "hint" }, "This page has no HTTPS, so others in the network could read the key. Windows also refuses such a drive."),
    ),
    action: "I saved it",
    only: true,
  });
}
