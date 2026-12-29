// The page for other servers: connecting, changing and removing them. Their files are folders like any other.
import { face, h, key } from "./dom.js";
import { Problem, SERVERS, call, join, listings, postJson, urlOf } from "./server.js";
import { picker } from "./settings.js";
import { ask, toast } from "./ui.js";

const KINDS = {
  sftp: { label: "SFTP (SSH)", port: 22, about: "Encrypted. Works with nearly every server that you can reach over SSH." },
  ftps: { label: "FTPS", port: 21, about: "FTP with encryption (explicit TLS)." },
  ftp: { label: "FTP", port: 21, about: "Not encrypted: anyone on the way can read your password and files. Use it only in your own network." },
};

/** Opens the form for a new server, or for one that is there. Returns its name once it is connected. */
export async function connect(old) {
  const values = { kind: "sftp", host: "", port: 22, user: "", folder: "", name: "", ...old };
  const field = (name, label, props) => {
    const input = h("input", { name, type: "text", value: values[name] ?? "", autocomplete: "off", autocapitalize: "none", spellcheck: "false", ...props });
    return { input, node: h("label", {}, label, input) };
  };
  const name = field("name", "Name", { required: true, maxlength: "60", placeholder: "Home NAS" });
  const host = field("host", "Address", { required: true, inputmode: "url", placeholder: "nas.local" });
  const port = field("port", "Port", { required: true, type: "number", min: "1", max: "65535" });
  const user = field("user", "User name");
  const password = field("password", "Password", { type: "password", autocomplete: "new-password", placeholder: old ? "Unchanged" : "" });
  const folder = field("folder", "Start in this folder", { placeholder: "The one the server chooses" });
  const secret = h("textarea", { name: "key", rows: "4", spellcheck: "false", autocapitalize: "none", placeholder: old ? "Unchanged" : "-----BEGIN OPENSSH PRIVATE KEY-----" });
  const keyField = h("details", {}, h("summary", {}, "Sign in with a private key"), h("label", {}, "Private key", secret), h("p", { class: "hint" }, "If the key has a password, type it in the password field."));
  const about = h("p", { class: "hint" });
  const setKind = (kind) => {
    const { port: usual } = KINDS[values.kind];
    if (Number(port.input.value) === usual) port.input.value = KINDS[kind].port;
    values.kind = kind;
    about.textContent = KINDS[kind].about;
    keyField.hidden = kind !== "sftp";
  };
  setKind(values.kind);
  const read = () => {
    const server = {
      name: name.input.value.trim(),
      kind: values.kind,
      host: host.input.value.trim(),
      port: Number(port.input.value),
      user: user.input.value.trim(),
      password: password.input.value,
      key: values.kind === "sftp" ? secret.value.trim() : "",
      folder: folder.input.value.trim(),
    };
    // Another server has another key.
    const same = old && ["kind", "host", "port"].every((part) => old[part] === server[part]);
    return { before: old?.name, trusted: same ? old.trusted : undefined, ...server };
  };

  let made;
  const save = async (server) => {
    try {
      await postJson("/api/servers", server);
    } catch (problem) {
      if (problem.status !== 409 || !problem.message.startsWith("{")) throw problem;
      const { fingerprint, reason, changed } = JSON.parse(problem.message);
      const trusted = await ask({
        title: changed ? "The key of this server changed" : "Is this your server?",
        text: reason,
        content: h("div", {}, h("p", {}, h("code", { class: "print" }, fingerprint)), h("p", { class: "hint" }, "Compare it with the fingerprint that the server itself shows. Your password is sent only after you accept.")),
        action: "Accept and connect",
        danger: changed,
        run: () => save({ ...server, trusted: fingerprint }),
      });
      if (!trusted) throw new Problem(400, "Not connected. The key of the server was not accepted.");
    }
    made = server.name;
  };
  const done = await ask({
    title: old ? `Change ${old.name}` : "Connect a server",
    content: h(
      "div",
      { class: "server-form" },
      picker("Type", values.kind, Object.entries(KINDS).map(([kind, { label }]) => [kind, label]), setKind),
      about,
      name.node,
      h("div", { class: "beside" }, host.node, port.node),
      user.node,
      password.node,
      keyField,
      folder.node,
    ),
    action: old ? "Save" : "Connect",
    run: () => save(read()),
  });
  if (!done) return;
  listings.clear();
  toast(old ? `${made} is saved.` : `${made} is connected.`);
  return made;
}

/** `go` opens a folder, `refresh` draws the page again. */
export async function serversSheet({ go, refresh }) {
  const servers = await (await call("GET", "/api/servers")).json();
  const add = key("Connect a server", async () => {
    const made = await connect();
    if (made) go(join(SERVERS, made));
  }, { class: "primary" });
  const remove = (server) =>
    ask({
      title: `Remove ${server.name}?`,
      text: "SilentFiles forgets the address and the password. The files on the server stay as they are.",
      action: "Remove",
      danger: true,
      async run() {
        await call("DELETE", `/api/servers?name=${encodeURIComponent(server.name)}`);
        listings.clear();
      },
    }).then((gone) => gone && (toast(`${server.name} is removed.`), refresh()));
  const card = (server) => {
    const path = join(SERVERS, server.name);
    return h(
      "li",
      {},
      h("div", {}, h("h2", {}, server.name), h("p", { class: "hint" }, `${KINDS[server.kind].label}, ${server.user ? `${server.user} at ` : ""}${server.host}, port ${server.port}`)),
      h(
        "div",
        { class: "actions" },
        h("a", { class: "key primary", href: urlOf(path), "data-path": path }, face("Open")),
        key("Change", async () => (await connect(server)) && refresh()),
        key("Remove", () => remove(server), { class: "danger" }),
      ),
    );
  };
  return [
    h("header", {}, h("h1", { tabindex: "-1" }, "Servers"), h("div", { class: "actions" }, add)),
    h("p", { class: "kept" }, "Connect a server over SFTP, FTPS or FTP, and its folders stand next to your own. Addresses and passwords stay in the data folder of SilentFiles."),
    servers.length ? h("ul", { class: "servers" }, servers.map(card)) : h("p", { class: "empty" }, "No server is connected yet."),
  ];
}
