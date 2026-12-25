// The owner's choices, kept in this browser, and the page to change them.
import { accountSections } from "./account.js";
import { canTransition, face, h, isCalm, isPhone, transition } from "./dom.js";
import { checkUp } from "./details.js";
import { githubSection } from "./git.js";
import { call } from "./server.js";
import { sizeChoices } from "./set.js";
import { toast } from "./ui.js";

const KEY = "silentfiles";
const SECTIONS = ["Appearance", "Files", "Code editor", "Account", "Security", "GitHub", "Server"];

/** The keys above the settings. They stay in view, bring their section up, and the one whose section is read is pressed in. */
function chapters() {
  const keys = SECTIONS.map((name) => {
    const id = name.toLowerCase().replace(" ", "-");
    const press = (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      history.replaceState(null, "", `#${id}`);
      bring(id, !isCalm());
    };
    return h("a", { class: "key", href: `#${id}`, onclick: press }, face(name));
  });
  const nav = h("nav", { class: "chapters", "aria-label": "Settings" }, keys);
  const sections = () => [...nav.parentNode.querySelectorAll(":scope > section[id]")];
  let sheet;
  // A short section at the end never reaches the top. Its key stays pressed until the reader scrolls.
  let aimed = false;

  const mark = (id) => {
    for (const key of keys) {
      if (key.hash !== `#${id}`) key.removeAttribute("aria-current");
      else if (!key.hasAttribute("aria-current")) {
        key.setAttribute("aria-current", "true");
        nav.scrollTo({ left: key.offsetLeft - (nav.clientWidth - key.offsetWidth) / 2, behavior: isCalm() ? "auto" : "smooth" });
      }
    }
  };
  const look = () => {
    if (aimed) return;
    const all = sections();
    const edge = nav.getBoundingClientRect().bottom + 48;
    const isEnd = sheet.scrollTop > 0 && sheet.scrollTop + sheet.clientHeight >= sheet.scrollHeight - 2;
    mark((isEnd ? all.at(-1) : (all.findLast((section) => section.getBoundingClientRect().top <= edge) ?? all[0])).id);
  };
  const bring = (id, glide) => {
    const section = sections().find((one) => one.id === id);
    if (!section) return;
    aimed = true;
    mark(id);
    const top = sheet.scrollTop + section.getBoundingClientRect().top - sheet.getBoundingClientRect().top - nav.offsetHeight;
    sheet.scrollTo({ top, behavior: glide ? "smooth" : "auto" });
    // The keyboard goes on from here.
    const heading = section.querySelector("h2");
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  };
  // Called before the page is in place when it slides in, once it is, and when it has gone.
  new ResizeObserver((_, observer) => {
    if (!nav.isConnected) return sheet && observer.disconnect();
    if (sheet) return look();
    sheet = nav.closest(".sheet");
    for (const type of ["wheel", "touchmove", "pointerdown", "keydown"]) sheet.addEventListener(type, () => (aimed = false), { passive: true, capture: true });
    sheet.addEventListener("scroll", look, { passive: true });
    if (location.hash) bring(location.hash.slice(1), false);
    look();
  }).observe(nav);
  return nav;
}
const THEMES = [
  ["afterhours", "After hours"],
  ["daylight", "Daylight"],
  ["rental", "Rental night"],
  ["nightbus", "Night bus"],
  ["amber", "Amber"],
];
const MODELS = [
  ["classic", "Classic"],
  ["walnut", "Walnut"],
  ["studio", "Studio"],
  ["space", "Space age"],
  ["clear", "See-through"],
];
// background, text, muted, active line, selection, keyword, string, value, name
const EDITOR_THEMES = {
  "one-dark": ["One Dark", "#282c34 #abb2bf #9599a1 #2c313c #3e4451 #c87dde #98c379 #d19a66 #61afef"],
  dracula: ["Dracula", "#282a36 #f8f8f2 #95a1ce #343746 #44475a #ff79c6 #f1fa8c #bd93f9 #8be9fd"],
  monokai: ["Monokai", "#272822 #f8f8f2 #9f9a86 #31322b #49483e #fb649a #e6db74 #ae81ff #66d9ef"],
  nord: ["Nord", "#2e3440 #d8dee9 #9ba6b9 #343b49 #434c5e #8ba8c6 #a3be8c #bd9bb7 #88c0d0"],
  "tokyo-night": ["Tokyo Night", "#1a1b26 #a9b1d6 #8288ac #1f2130 #283457 #bb9af7 #9ece6a #ff9e64 #7aa2f7"],
  "gruvbox-dark": ["Gruvbox Dark", "#282828 #ebdbb2 #a89984 #32302f #504945 #fc6958 #b8bb26 #d3869b #83a598"],
  "solarized-dark": ["Solarized Dark", "#002b36 #93a1a1 #8b9ca2 #073642 #0f4552 #8ea300 #2daba1 #e176aa #47a0de"],
  "solarized-light": ["Solarized Light", "#fdf6e3 #556b72 #606969 #eee8d5 #e2dcc6 #606e00 #1c726c #bd2971 #1d6ca4"],
  "github-dark": ["GitHub Dark", "#0d1117 #e6edf3 #8d96a0 #161b22 #1f3a5f #ff7b72 #a5d6ff #79c0ff #d2a8ff"],
  "github-light": ["GitHub Light", "#ffffff #1f2328 #656d76 #f6f8fa #b6d7ff #cf222e #0a3069 #0550ae #8250df"],
};
const VARIABLES = ["sheet", "text", "muted", "hover", "select", "code-keyword", "code-string", "code-value", "code-name"];
/** Everything with sounds of its own. foley.js knows which. */
const OBJECTS = [
  ["controls", "Buttons and menus"],
  ["tv", "Television"],
  ["recorder", "Video recorder"],
  ["player", "Cassette player and keychain"],
  ["rack", "Cassettes and rack"],
  ["slides", "Slide viewer"],
  ["fiche", "Microfiche reader"],
  ["pc", "Computing terminal"],
  ["search", "File search"],
  ["work", "Copying, moving and other work"],
  ["alerts", "Results and warnings"],
];
const DEFAULTS = {
  theme: "afterhours",
  model: "classic",
  signal: "full",
  viewer: "turn",
  motion: "system",
  sound: true,
  volume: 50,
  ...Object.fromEntries(OBJECTS.flatMap(([name]) => [[name, true], [`${name}Volume`, 50]])),
  pointing: false,
  snow: true,
  hidden: true,
  remove: "ask",
  archive: "zip",
  view: "list",
  sort: "name",
  order: "up",
  folders: true,
  weigh: true,
  group: "none",
  editor: "match",
  size: "14",
  indent: "2",
  tabs: false,
  wrap: false,
  syntax: true,
  numbers: true,
  activeLine: true,
  brackets: true,
  closeBrackets: true,
  suggest: true,
  spaces: false,
  live: true,
  markdown: true,
  tree: true,
};
const EDITOR_SWITCHES = [
  ["wrap", "Wrap long lines"],
  ["syntax", "Color the code"],
  ["numbers", "Line numbers"],
  ["activeLine", "Highlight the current line"],
  ["brackets", "Highlight matching brackets"],
  ["closeBrackets", "Close brackets and quotes"],
  ["suggest", "Suggest words while typing"],
  ["spaces", "Show spaces and tabs"],
  ["tabs", "Indent with tabs"],
  ["live", "Show web pages live, with a console"],
  ["markdown", "Open Markdown files formatted"],
];
const SAMPLE = `// Counts the tapes on a shelf
fn count(shelf: &[Tape]) -> usize {
\tlet rented = shelf.iter().filter(|tape| tape.rented).count();
\tprintln!("{} of {} are out tonight", rented, shelf.len());
\tshelf.len() - rented
}
`;

let chosen = { ...DEFAULTS };
try {
  Object.assign(chosen, JSON.parse(localStorage.getItem(KEY)));
} catch {
  // Unreadable settings count as none.
}
const systemCalm = matchMedia("(prefers-reduced-motion: reduce)");
const listeners = [];
let showMixer; // Of the settings page that is open

export const setting = (name) => chosen[name];
export const editorSettings = () => ({ ...chosen });
export const onSettings = (listener) => (listeners.push(listener), listener());

function apply() {
  const root = document.documentElement;
  root.dataset.theme = chosen.theme;
  root.dataset.model = chosen.model;
  root.dataset.motion = systemCalm.matches || chosen.motion === "reduce" ? "reduce" : "full";
  const color = getComputedStyle(root).getPropertyValue("--bg").trim();
  document.querySelector("meta[name=theme-color]").content = color;
  showMixer?.(); // The knob of the television and other tabs change the volume too.
  for (const listener of [...listeners]) listener();
}
systemCalm.addEventListener("change", apply);
// Changed in another pane or tab.
addEventListener("storage", (event) => {
  if (event.key !== KEY || !event.newValue) return;
  chosen = { ...DEFAULTS, ...JSON.parse(event.newValue) };
  apply();
});

const palette = (name) => EDITOR_THEMES[name]?.[1].split(" ") ?? [];

/** Colours an element, such as the editor, in the chosen editor theme. */
export function dressEditor(node, name = chosen.editor) {
  const colors = palette(name);
  VARIABLES.forEach((variable, i) => (colors[i] ? node.style.setProperty(`--${variable}`, colors[i]) : node.style.removeProperty(`--${variable}`)));
  node.style.setProperty("--editor-size", `${chosen.size}px`);
}

export function choose(values) {
  chosen = { ...chosen, ...values };
  let message = "Saved in this browser.";
  try {
    localStorage.setItem(KEY, JSON.stringify(chosen));
  } catch {
    message = "This browser blocks storage, so your choice lasts until you close the page.";
  }
  const change = () => {
    apply();
    const note = document.querySelector(".kept");
    if (note) note.textContent = message;
  };
  if ((values.theme || values.model) && canTransition()) transition(change);
  else change();
}

const toggle = (name, label) =>
  h(
    "label",
    { class: "switch" },
    h("input", { type: "checkbox", role: "switch", checked: chosen[name], onchange: (event) => choose({ [name]: event.target.checked }) }),
    h("span", {}, label),
  );

/** The main switch and volume, and below them those of each object */
function mixer() {
  const strips = [["sound", "All sounds", "volume"], ...OBJECTS.map(([name, label]) => [name, label, `${name}Volume`])].map(([name, label, volume]) => {
    const on = h("input", { type: "checkbox", role: "switch", "data-sounds": name, onchange: () => choose({ [name]: on.checked }) });
    const slider = h("input", { type: "range", min: "5", max: "100", step: "5", "aria-label": `Volume: ${label}`, "data-sounds": name, oninput: () => choose({ [volume]: Number(slider.value) }) });
    const level = h("span", { class: "percent", "aria-hidden": "true" });
    return { name, volume, on, slider, level, node: h("div", { class: "strip" }, h("label", { class: "switch" }, on, h("span", {}, label)), slider, level) };
  });
  const snow = toggle("snow", "Static while the television has no signal");
  const pointing = toggle("pointing", "Tick while pointing at things");
  showMixer = () => {
    for (const { name, volume, on, slider, level } of strips) {
      on.checked = chosen[name];
      on.disabled = name !== "sound" && !chosen.sound;
      slider.disabled = !chosen.sound || !chosen[name];
      slider.value = chosen[volume];
      slider.style.setProperty("--part", `${((chosen[volume] - 5) / 95) * 100}%`);
      slider.setAttribute("aria-valuetext", `${chosen[volume]}%`);
      level.textContent = slider.disabled ? "Off" : `${chosen[volume]}%`;
    }
    snow.firstChild.disabled = !chosen.sound || !chosen.tv;
    pointing.firstChild.disabled = !chosen.sound || !chosen.controls;
  };
  showMixer();
  return h("fieldset", { class: "mixer" }, h("legend", {}, "Sounds"), strips.map(({ node }) => node), h("div", { class: "switches" }, snow, pointing));
}

function choices(name, legend, options, className = "segments") {
  return h(
    "fieldset",
    { class: className },
    h("legend", {}, legend),
    options.map(([value, label, art]) =>
      h(
        "label",
        { class: "choice" },
        h("input", {
          type: "radio",
          name,
          value,
          checked: chosen[name] === value,
          onchange: () => choose({ [name]: value }),
        }),
        art,
        h("span", { class: "name" }, label),
      ),
    ),
  );
}

export const picker = (label, value, options, onpick) =>
  h(
    "label",
    { class: "picker" },
    label,
    h(
      "select",
      { onchange: (event) => onpick(event.target.value) },
      options.map(([option, name]) => h("option", { value: option, selected: option === value }, name)),
    ),
  );

/** How folders are shown. The same controls sit on the settings page and behind the View key. */
export const viewControls = () => [
  choices("view", "Show as", [["list", "List"], ["compact", "Compact"], ["icons", "Icons"], ["gallery", "Large icons"]]),
  h(
    "div",
    { class: "pickers" },
    picker("Sort by", chosen.sort, [["name", "Name"], ["modified", "Date changed"], ["type", "Type"], ["size", "Size"]], (sort) => choose({ sort })),
    picker("Order", chosen.order, [["up", "Ascending"], ["down", "Descending"]], (order) => choose({ order })),
    picker("Group by", chosen.group, [["none", "No groups"], ["type", "Type"], ["modified", "Date changed"], ["size", "Size"], ["color", "Color"]], (group) => choose({ group })),
  ),
  h("div", { class: "switches" }, toggle("folders", "Folders first"), toggle("hidden", "Show hidden files"), toggle("weigh", "Count folder sizes")),
];

const set = (theme) => h("span", { class: "set", "data-theme": theme, "aria-hidden": "true" }, h("i"), h("b"));

function sample(name) {
  const code = h(
    "code",
    { "aria-hidden": "true" },
    h("em", { class: "k" }, "fn "),
    h("em", { class: "n" }, "open"),
    "() {\n  ",
    h("em", { class: "s" }, '"tape"'),
    ", ",
    h("em", { class: "v" }, "12"),
    "\n}",
  );
  dressEditor(code, name);
  return code;
}

const KEEPING = [["0", "Only when I empty it"], ["7", "After 7 days"], ["30", "After 30 days"], ["90", "After 90 days"], ["365", "After a year"]];
/** When things in the trash go for good. The server does it, so this choice is kept there. */
function trashChoice() {
  const node = h("div", { class: "pickers" });
  async function draw() {
    const { days } = await (await call("GET", "/api/trash/keeping")).json();
    const options = KEEPING.some(([value]) => value === String(days)) ? KEEPING : [...KEEPING, [String(days), `After ${days} days`]];
    node.replaceChildren(picker("Empty the trash", String(days), options, async (value) => {
      try {
        await call("PUT", "/api/trash/keeping", { body: JSON.stringify({ days: Number(value) }), headers: { "Content-Type": "application/json" } });
        toast(value === "0" ? "The trash keeps everything until you empty it." : "Saved. The time counts from when an item came to the trash.");
      } catch (problem) {
        toast(problem.message, undefined, "error");
        draw();
      }
    }));
  }
  draw().catch((problem) => node.replaceChildren(h("p", { class: "hint" }, problem.message)));
  return node;
}

export function settingsSheet({ version, signOut }) {
  const editors = [["match", "Match SilentFiles", sample("match")]];
  for (const [name, [label]] of Object.entries(EDITOR_THEMES)) editors.push([name, label, sample(name)]);
  const preview = h("div", { class: "preview" });
  let turn = 0;
  const drawPreview = async () => {
    const mine = ++turn;
    const { openEditor } = await import("./editor.js");
    if (mine !== turn) return;
    dressEditor(preview);
    preview.replaceChildren();
    openEditor({ parent: preview, text: SAMPLE, name: "sample.rs", settings: chosen });
  };
  const watch = () => (preview.isConnected || !turn ? drawPreview() : listeners.splice(listeners.indexOf(watch), 1));
  listeners.push(watch);
  watch();
  return h(
    "div",
    { class: "settings" },
    chapters(),
    h("p", { class: "kept", role: "status" }, "Appearance, files and editor choices are saved in this browser."),
    h(
      "section",
      { id: "appearance" },
      h("h2", {}, "Appearance"),
      choices("theme", "Theme", THEMES.map(([value, label]) => [value, label, set(value)]), "themes"),
      choices("model", "Television model", MODELS.map(([value, label]) => [value, label, h("span", { class: "model", "data-model": value }, h("i"))]), "themes"),
      sizeChoices(),
      choices("signal", "Television picture", [["full", "Moving signal"], ["static", "Still lines"], ["off", "Clean"], ["standby", "Switched off"]]),
      isPhone() && choices("viewer", "Slide viewer", [["turn", "Turn for wide pictures"], ["upright", "Keep upright"]]),
      choices("motion", "Animation", [["system", "Follow my device"], ["reduce", "Reduced"]]),
      mixer(),
    ),
    h(
      "section",
      { id: "files" },
      h("h2", {}, "Files"),
      viewControls(),
      choices("remove", "When deleting", [["ask", "Ask me"], ["trash", "Move to trash without asking"]]),
      trashChoice(),
      checkUp(),
      h("div", { class: "actions" }, h("a", { class: "key", href: "/servers", "data-page": "servers" }, face("Other servers")), h("a", { class: "key", href: "/shares", "data-page": "shares" }, face("Shared links")), h("a", { class: "key", href: "/shortcuts", "data-page": "shortcuts" }, face("Keyboard shortcuts"))),
    ),
    h(
      "section",
      { id: "code-editor" },
      h("h2", {}, "Code editor"),
      choices("editor", "Editor theme", editors, "editors"),
      choices("size", "Text size", [["12", "Small"], ["14", "Normal"], ["16", "Large"], ["19", "Extra large"]]),
      choices("indent", "Indent size", [["2", "2 spaces"], ["4", "4 spaces"], ["8", "8 spaces"]]),
      h("div", { class: "switches" }, EDITOR_SWITCHES.map(([name, label]) => toggle(name, label))),
      h("h3", {}, "Try it"),
      preview,
    ),
    accountSections({ signOut }),
    githubSection(),
    h(
      "section",
      { id: "server" },
      h("h2", {}, "Server"),
      h(
        "dl",
        {},
        h("dt", {}, "Version"),
        h("dd", {}, version),
        h("dt", {}, "Address"),
        h("dd", {}, "Set by ", h("code", {}, "SILENTFILES_ADDR"), " when the server starts"),
      ),
      h("div", { class: "actions" }, h("a", { class: "key", href: "/about", "data-page": "about" }, face("About and updates")), h("a", { class: "key", href: "/roadmap", "data-page": "roadmap" }, face("Roadmap"))),
    ),
  );
}

apply();
