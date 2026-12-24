// Git repositories and the connected GitHub account.
import { run } from "./activity.js";
import { face, h, icon, iconKey, key } from "./dom.js";
import { call, postJson } from "./server.js";
import { ask, openMenu, toast } from "./ui.js";

const times = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const STATES = { new: "New", changed: "Changed", deleted: "Deleted", renamed: "Renamed", conflict: "Conflict" };
const json = async (response) => (await response).json();
const at = (path) => `path=${encodeURIComponent(path)}`;
const many = (number, one, more) => `${number.toLocaleString()} ${number === 1 ? one : more}`;
export const gitUrl = (path) => (path ? `/git/${path.split("/").map(encodeURIComponent).join("/")}` : "/git");
const find = async (path) => (await json(call("GET", `/api/git?${at(path)}`))).repository;

/** A key for folders that lie in a repository. It appears once the server has looked. */
export function gitKey(path) {
  const place = h("span", { hidden: true });
  find(path).then((repository) => {
    if (!repository) return;
    const changes = repository.files.length ? `, ${many(repository.files.length, "change", "changes")}` : "";
    const name = repository.branch || "no branch";
    place.replaceWith(h("a", { class: "key", href: gitUrl(repository.path), "data-page": "git", "aria-label": `Git, branch ${name}${changes}` }, face(icon("branch"), h("span", { class: "short" }, name), repository.files.length > 0 && h("b", { class: "count" }, repository.files.length))));
  }, () => place.remove());
  return place;
}

/** Lines of a change, each with its own mark, so colour is not needed to read them. */
function lines(text) {
  const kind = (line) => (/^(diff|index|---|\+\+\+|new file|deleted file|similarity|rename) ?/.test(line) ? "head" : { "+": "add", "-": "del", "@": "spot" }[line[0]]);
  const shown = text.split("\n", 3000);
  return h("pre", { class: "diff", tabindex: "0" }, shown.map((line) => h("span", { "data-kind": kind(line) }, `${line}\n`)), text.length > 0 && shown.length === 3000 && "The rest is not shown.");
}

/** Opens under its title and asks for its content then. */
function fold(title, load) {
  const body = h("div");
  const details = h("details", { ontoggle: async () => {
    if (!details.open || body.childElementCount) return;
    body.replaceChildren(h("p", {}, "Loading"));
    try {
      body.replaceChildren(lines(await (await load()).text()));
    } catch (problem) {
      body.replaceChildren(h("p", { class: "error" }, problem.message));
    }
  } }, h("summary", {}, title), body);
  return details;
}

export async function gitSheet(path) {
  const page = h("div", { class: "git" });
  const heading = h("h1", { tabindex: "-1" }, "Git");
  const header = h("header", {}, heading, h("div", { class: "actions" }));
  await draw();
  return [header, page];

  async function draw() {
    const now = await find(path);
    if (!now) {
      header.lastChild.replaceChildren();
      page.replaceChildren(h("div", { class: "note" }, h("p", {}, "This folder has no Git repository."), key("Create repository", () => create(path).then((made) => made && draw()), { class: "primary" })));
      return;
    }
    heading.textContent = now.path.split("/").at(-1) || "Files";
    const act = async (button, what) => {
      button?.setAttribute("aria-busy", "true");
      try {
        await run("/api/git", { path: now.path, ...what });
        await draw();
        return true;
      } catch (problem) {
        toast(problem.message, undefined, "error");
      } finally {
        button?.removeAttribute("aria-busy");
      }
    };
    const branches = key([icon("branch"), h("span", { class: "short" }, now.branch || "No branch")], () =>
      openMenu(branches, [
        ...now.branches.filter((name) => name !== now.branch).map((name) => [`Switch to ${name}`, () => act(branches, { do: "switch", branch: name })]),
        ["New branch…", () => ask({ title: "New branch", field: { label: "Name" }, action: "Create", run: (branch) => run("/api/git", { path: now.path, do: "new-branch", branch }).then(draw) })],
      ]),
    );
    branches.setAttribute("aria-label", `Branch ${now.branch || "none"}`);
    const pull = key(now.behind ? `Pull ${now.behind}` : "Pull", () => act(pull, { do: "pull" }), { disabled: !now.upstream });
    const push = key(now.ahead ? `Push ${now.ahead}` : "Push", () => act(push, { do: "push" }), { disabled: !now.remote || !now.commits.length, class: now.ahead ? "primary" : "" });
    const check = iconKey("reload", "Check the other server", () => act(check, { do: "fetch" }), { disabled: !now.remote });
    header.lastChild.replaceChildren(
      branches,
      pull,
      push,
      check,
      ...(now.page ? [h("a", { class: "key", href: now.page, target: "_blank", rel: "noopener noreferrer" }, face(icon("github"), "GitHub"))] : []),
    );
    const sync = now.upstream
      ? [now.ahead && `${many(now.ahead, "commit", "commits")} to push`, now.behind && `${many(now.behind, "commit", "commits")} to pull`].filter(Boolean).join(", ") || `Same as ${now.upstream}`
      : now.remote ? "This branch is not on the other server yet." : "Only on this server.";
    page.replaceChildren(
      h("p", { class: "facts", role: "status" }, sync, now.remote && ` ${now.remote}`),
      h("section", {}, h("h2", {}, "Changes"), now.files.length ? changes(now, act) : h("p", { class: "kept" }, "Everything is committed.")),
      h("section", {}, h("h2", {}, "Commits"), now.commits.length ? h("ol", { class: "commits" }, now.commits.map((commit, n) => commitLine(now, commit, n))) : h("p", { class: "kept" }, "No commits yet.")),
    );
  }

  function commitLine(now, commit, n) {
    const title = [h("strong", {}, commit.title || "No message"), h("span", {}, `${commit.author}, ${times.format(commit.time * 1000)}`)];
    // The newest commits are the ones the other side is missing.
    const waiting = now.upstream ? n < now.ahead : now.remote;
    return h(
      "li",
      {},
      fold(title, () => call("GET", `/api/git/diff?${at(now.path)}&commit=${commit.id}`)),
      waiting ? h("span", { class: "state" }, "Not pushed") : now.page && h("a", { class: "link", href: `${now.page}/commit/${commit.id}`, target: "_blank", rel: "noopener noreferrer", "aria-label": `${commit.id.slice(0, 7)} on GitHub` }, commit.id.slice(0, 7)),
    );
  }

  function changes(now, act) {
    const chosen = new Set(now.files);
    const message = h("textarea", { rows: "2", required: true, maxlength: "5000" });
    const commit = h("button", { class: "key primary" }, face("Commit"));
    const label = () => {
      commit.disabled = !chosen.size;
      commit.querySelector(".face").textContent = chosen.size === now.files.length ? "Commit all" : `Commit ${many(chosen.size, "file", "files")}`;
    };
    const boxes = now.files.map((file) =>
      h(
        "li",
        {},
        h("input", { type: "checkbox", checked: true, "aria-label": `Commit ${file.path}`, onchange: (event) => (event.target.checked ? chosen.add(file) : chosen.delete(file), label()) }),
        fold([h("strong", {}, file.path), file.from && h("span", {}, `was ${file.from}`)], () => call("GET", `/api/git/diff?${at(now.path)}&file=${encodeURIComponent(file.path)}`)),
        h("span", { class: "state", "data-kind": file.state }, STATES[file.state]),
      ),
    );
    label();
    return h(
      "form",
      {
        async onsubmit(event) {
          event.preventDefault();
          const files = [...chosen].flatMap((file) => [file.path, file.from].filter(Boolean));
          if (await act(commit, { do: "commit", message: message.value, files })) toast("Committed.");
        },
      },
      h("ul", { class: "changes" }, boxes),
      h("label", {}, "What did you change?", message),
      commit,
    );
  }
}

export async function create(path) {
  try {
    await postJson("/api/git/create", { path });
    return true;
  } catch (problem) {
    toast(problem.message, undefined, "error");
  }
}

/** Asks for an address and downloads the repository into `into`. Resolves to its path. */
export async function cloneInto(into) {
  let made;
  const { login } = await json(call("GET", "/api/github")).catch(() => ({}));
  const projects = login ? await json(call("GET", "/api/github/projects")).catch(() => []) : [];
  const list = h("datalist", { id: "projects" }, projects.map((project) => h("option", { value: project.clone_url }, project.full_name)));
  await ask({
    title: "Clone a repository",
    text: login ? `Type an address, or pick one of the projects of ${login}.` : "Private projects need your GitHub account, connected in Settings.",
    field: { label: "Address", type: "url", list: "projects", placeholder: "https://github.com/name/project" },
    content: list,
    action: "Clone",
    run: async (address) => (made = await run("/api/git/clone", { address, into })),
  });
  return made?.to;
}

export function githubSection() {
  const part = h("div", { class: "part" });
  const setting = (text, action) => part.replaceChildren(h("div", { class: "setting" }, h("div", {}, h("h3", {}, "Account"), h("p", {}, text)), h("div", { class: "actions" }, action)));
  const draw = async () => {
    try {
      const { login } = await json(call("GET", "/api/github"));
      if (login) setting(`Connected as ${login}. Commits carry this name, and private projects work.`, key("Disconnect", async () => (await call("DELETE", "/api/github"), draw())));
      else setting("Not connected. Connect it to push, to clone private projects and to sign your commits with your name.", key([icon("github"), "Connect"], connect, { class: "primary" }));
    } catch (problem) {
      part.replaceChildren(h("p", { class: "error" }, problem.message));
    }
  };
  const connect = () =>
    ask({
      title: "Connect GitHub",
      before: h(
        "ol",
        { class: "steps" },
        h("li", {}, h("a", { href: "https://github.com/settings/personal-access-tokens/new", target: "_blank", rel: "noopener noreferrer" }, "Make a token on GitHub"), "."),
        h("li", {}, "Choose the repositories you want to use here."),
        h("li", {}, "Under permissions, set Contents to Read and write."),
      ),
      field: { label: "Paste the token", type: "password" },
      content: h("p", { class: "hint" }, "It stays on your server and is sent only to github.com."),
      action: "Connect",
      run: async (token) => (await postJson("/api/github", { token }), draw()),
    });
  draw();
  return h("section", { id: "github" }, h("h2", {}, "GitHub"), part);
}
