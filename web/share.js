// The page behind a share link. People see it without an account, so it knows nothing of the file manager.
import { amount, face, h, icon } from "./dom.js";
import { fileIcon, isDeveloped, kindOf } from "./files.js";

const app = document.getElementById("app");
const [, , id, ...rest] = location.pathname.split("/");
const path = rest.map(decodeURIComponent).join("/").replace(/\/$/, "");
const times = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "short" });
const encoded = (path) => path.split("/").map(encodeURIComponent).join("/");
const page = (path) => `/s/${id}${path ? `/${encoded(path)}` : ""}`;
const file = (path, download) => `/api/shared/${id}/file?path=${encodeURIComponent(path)}${download ? "&download=true" : ""}`;
const inside = (name) => (path ? `${path}/${name}` : name);

const video = (...label) => h("span", { class: "video", "aria-hidden": "true" }, h("b", {}, label));
const sheet = (...children) =>
  app.replaceChildren(
    h(
      "main",
      { class: "lent" },
      h("div", { class: "lent-tapes" }, video("Silent"), h("span", { class: "video lime", "aria-hidden": "true" }, h("b", {}, icon("mark"), "Files"))),
      h("div", { class: "sheet" }, children),
    ),
  );

function look(kind, name) {
  if (kind === "image") return h("img", { src: `${file(path)}${isDeveloped(path) ? "&side=3840" : ""}`, alt: name });
  if (kind === "video") return h("video", { src: file(path), controls: true, playsinline: true, preload: "metadata" });
  if (kind === "audio") return h("audio", { src: file(path), controls: true, preload: "metadata" });
}

function draw({ name, top, dir, size, until, entries }) {
  const title = path ? name : top;
  document.title = `${title} · SilentFiles`;
  const kind = dir ? "" : kindOf(title);
  const steps = path.split("/").slice(0, -1);
  const trail = path && h("nav", { class: "trail", "aria-label": "Folders" }, h("a", { href: page("") }, top), steps.map((step, i) => [" / ", h("a", { href: page(steps.slice(0, i + 1).join("/")) }, step)]));
  const get = dir ? !path && entries.length > 0 && ["Download everything", `/api/shared/${id}/zip`] : ["Download", file(path, true)];
  const order = [...(entries ?? [])].sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name, undefined, { numeric: true }));
  sheet(
    h(
      "header",
      {},
      h("div", {}, trail, h("h1", {}, title), h("p", { class: "facts" }, [!dir && amount(size), `Shared with you until ${times.format(until * 1000)}`].filter(Boolean).join(". "))),
      h("div", { class: "actions" }, kind === "pdf" && h("a", { class: "key", href: file(path), target: "_blank", rel: "noopener" }, face("Open PDF")), get && h("a", { class: "key primary", href: get[1], download: "" }, face(icon("download"), get[0]))),
    ),
    h("div", { class: "lent-view" }, look(kind, title)),
    dir && !order.length && h("p", { class: "empty" }, "This folder is empty."),
    order.length > 0 &&
      h(
        "ul",
        { class: "lent-items" },
        order.map((entry) =>
          h(
            "li",
            {},
            h("a", { href: page(inside(entry.name)) }, fileIcon(entry.name, entry.dir), h("span", {}, entry.name)),
            h("span", { class: "size" }, entry.dir ? "Folder" : amount(entry.size)),
            !entry.dir && h("a", { class: "key square", href: file(inside(entry.name), true), download: "", "aria-label": `Download ${entry.name}` }, face(icon("download"))),
          ),
        ),
      ),
  );
}

/** For a link with a password. Nothing about the shared item is known before it is right. */
function askPassword() {
  document.title = "Password needed · SilentFiles";
  const input = h("input", { type: "password", required: true, autocomplete: "off" });
  const error = h("p", { class: "error", role: "alert" });
  const open = h("button", { class: "key primary" }, face("Open"));
  async function onsubmit(event) {
    event.preventDefault();
    if (open.getAttribute("aria-busy")) return;
    open.setAttribute("aria-busy", "true");
    error.textContent = "";
    try {
      const headers = { "X-SilentFiles": "1", "Content-Type": "application/json" };
      const answer = await fetch(`/api/shared/${id}`, { method: "POST", headers, body: JSON.stringify({ password: input.value }) });
      if (answer.ok) return start();
      error.textContent = await answer.text();
      input.select();
    } catch {
      error.textContent = "The server can't be reached. Check your connection, then try again.";
    } finally {
      open.removeAttribute("aria-busy");
    }
  }
  sheet(
    h("header", {}, h("h1", {}, "This link has a password")),
    h("form", { class: "lent-lock", onsubmit }, h("p", {}, "Whoever sent you the link knows it."), h("label", {}, "Password", input), error, open),
  );
  input.focus();
}

async function start() {
  try {
    const response = await fetch(`/api/shared/${id}?path=${encodeURIComponent(path)}`);
    if (response.ok) {
      const found = await response.json();
      if (found.files_left === undefined) return draw(found);
      document.title = `Send files to ${found.top} · SilentFiles`;
      const { inbox } = await import("./inbox.js");
      sheet(inbox(id, found));
    }
    else if (response.status === 401) askPassword();
    else sheet(h("header", {}, h("h1", {}, "Nothing to see here")), h("p", {}, response.status === 404 ? "This link has ended, or the file is no longer there. Ask the person who sent it for a new one." : "The server had a problem. Try again in a moment."));
  } catch {
    sheet(h("header", {}, h("h1", {}, "No connection")), h("p", {}, "The server can't be reached. Check your connection, then load this page again."));
  }
}
start();
