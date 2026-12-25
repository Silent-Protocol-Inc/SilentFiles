// The plate on the back of the machine: what this is, which version, and whether there is a newer one.
import { run as follow } from "./activity.js";
import { face, h, icon, key } from "./dom.js";
import { installPart } from "./install.js";
import { call } from "./server.js";
import { play } from "./sound.js";
import { ask, toast } from "./ui.js";

const HOME = "https://github.com/Silent-Protocol-Inc/SilentFiles";
const days = new Intl.DateTimeFormat(undefined, { dateStyle: "long" });
const line = (name, value) => h("div", {}, h("dt", {}, name), h("dd", {}, value));
const away = (label, href) => h("a", { class: "key", href, target: "_blank", rel: "noopener" }, face(label));
const CREDITS = [
  ["Phosphor Icons", "MIT", "https://phosphoricons.com"],
  ["CodeMirror and Lezer", "MIT", "https://codemirror.net"],
  ["PDF.js", "Apache 2.0", "https://mozilla.github.io/pdf.js/"],
  ["Archivo Black", "SIL OFL 1.1", "https://github.com/Omnibus-Type/ArchivoBlack"],
  ["Barlow Condensed", "SIL OFL 1.1", "https://github.com/jpt/barlow"],
  ["Space Grotesk", "SIL OFL 1.1", "https://github.com/floriankarsten/space-grotesk"],
  ["IBM Plex Mono", "SIL OFL 1.1", "https://github.com/IBM/plex"],
];

const running = () => call("GET", "/api/about").then((answer) => answer.json()).catch(() => undefined);

/** The new program needs a moment to start. Then the page has to be the new one too. */
async function untilRunning(version) {
  for (let i = 0; i < 60; i++) {
    await new Promise((done) => setTimeout(done, 500));
    if ((await running())?.version === version) return location.reload();
  }
  throw new Error("SilentFiles is installed, but did not come back. Restart it on its computer.");
}

export async function aboutSheet() {
  const { version, system, can_update, command, off } = await (await call("GET", "/api/about")).json();
  const news = h("div", { class: "news", "aria-live": "polite" }, h("p", { class: "hint" }, off ? "The administrator of this server turned the search for updates off." : "SilentFiles asks GitHub for the newest version only when you press the key."));
  const look = key([icon("reload"), "Check for updates"], async () => {
    look.setAttribute("aria-busy", "true");
    try {
      show(await (await call("GET", "/api/update")).json());
    } catch (problem) {
      news.replaceChildren(h("p", {}, problem.message));
      play("error");
    } finally {
      look.removeAttribute("aria-busy");
    }
  }, { disabled: off });

  function show(found) {
    play("done");
    if (!found.newer) return news.replaceChildren(h("p", {}, `SilentFiles ${version} is the newest version.`));
    const install = () =>
      ask({
        title: `Update to SilentFiles ${found.version}?`,
        text: "It is downloaded and checked, then SilentFiles restarts by itself. This takes a few seconds. Uploads that are running begin again. The old version is kept next to the new one.",
        action: "Update now",
      }).then(async (yes) => {
        if (!yes) return;
        try {
          await follow("/api/update", {}).catch(async (problem) => {
            // The restart can cut off the very request that asks how it goes.
            const now = await running();
            if (now && now.version !== found.version) throw problem;
          });
          toast("Installed. SilentFiles restarts.");
          await untilRunning(found.version);
        } catch (problem) {
          news.append(h("p", { class: "error" }, problem.message));
        }
      });
    const parts = [
      h("h3", {}, `SilentFiles ${found.version} is here`),
      found.published && h("p", { class: "hint" }, `Published on ${days.format(new Date(found.published))}.`),
      found.notes && h("div", { class: "notes", tabindex: "0", "aria-label": "What is new" }, found.notes),
      ...(can_update
        ? [h("div", { class: "actions" }, key("Update now", install, { class: "primary" }), found.page && away("What is new", found.page))]
        : [h("p", {}, "SilentFiles can't replace itself here. Run this on its computer, then restart it:"), h("code", {}, command)]),
    ];
    news.replaceChildren(...parts.filter(Boolean));
  }

  return [
    h("header", {}, h("h1", { tabindex: "-1" }, "About")),
    h(
      "div",
      { class: "rating" },
      h("p", { class: "maker" }, icon("mark"), "SilentFiles"),
      h("dl", {}, line("Version", version), line("System", system), line("License", "Apache 2.0"), line("Made by", "Silent Protocol Inc.")),
      h("p", { class: "caution" }, "Your files stay on your own computer."),
    ),
    h("section", { class: "about-part" }, h("h2", {}, "Updates"), news, h("div", { class: "actions" }, look)),
    installPart(),
    h("section", { class: "about-part" }, h("h2", {}, "What comes next"), h("p", { class: "hint" }, "The features planned for the next versions, and what stays out on purpose."), h("div", { class: "actions" }, h("a", { class: "key", href: "/roadmap", "data-page": "roadmap" }, face("Roadmap")))),
    h("section", { class: "about-part" }, h("h2", {}, "Source and help"), h("div", { class: "actions" }, away("Source code", HOME), away("Guide", `${HOME}/blob/main/docs/guide.md`), away("Changes", `${HOME}/blob/main/CHANGELOG.md`), away("License", `${HOME}/blob/main/LICENSE`)), h("p", { class: "hint" }, "Found a security problem? Write to ", h("a", { href: "mailto:security@silentprotocol.top" }, "security@silentprotocol.top"), ".")),
    h("section", { class: "about-part" }, h("h2", {}, "With thanks to"), h("ul", { class: "thanks" }, CREDITS.map(([name, license, href]) => h("li", {}, h("a", { href, target: "_blank", rel: "noopener" }, name), h("small", {}, license))))),
  ];
}
