// What may come next, as tapes on the shelves of their versions. Everything here is read from ROADMAP.md, so the page and the
// file in the repository always say the same.
import { face, h } from "./dom.js";
import { call } from "./server.js";
import { createTape } from "./vcr.js";

const ISSUES = "https://github.com/Silent-Protocol-Inc/SilentFiles/issues";
const capital = (text) => text[0].toUpperCase() + text.slice(1);

/** Shelves with their tapes, and what is left out on purpose */
export function readRoadmap(text) {
  const shelves = [];
  const never = [];
  let part = "";
  for (const line of text.split("\n")) {
    const title = line.match(/^## (?:Priority \d+: )?(.+)/);
    if (title) {
      part = title[1];
      if (line.includes("Priority")) shelves.push({ title: capital(part), tapes: [] });
      continue;
    }
    const cells = line.startsWith("| ") && line.slice(1, -1).split("|").map((cell) => cell.trim());
    if (cells && cells[0] !== "Feature") {
      const [name, gives, impact, difficulty] = cells;
      shelves.at(-1).tapes.push({ name, gives, impact, difficulty });
    }
    const left = part === "Left out on purpose" && line.match(/^- \*\*(.+)\.\*\* (.+)/);
    if (left) never.push({ name: left[1], why: left[2] });
  }
  return { shelves, never };
}

const LEVELS = ["Low", "Easy", "Medium", "High", "Hard"];
/** Three lamps and the word: how much it helps, or how much work it is */
const level = (label, words) => {
  const lit = [1, 1, 2, 3, 3][LEVELS.indexOf(words.split(" ")[0])];
  return h("div", { class: "level" }, h("dt", {}, label), h("dd", {}, h("span", { class: "leds", "data-lit": lit, "aria-hidden": "true" }, h("i"), h("i"), h("i")), words));
};

const tape = ({ name, gives, impact, difficulty }) => {
  const box = createTape(name);
  box.setAttribute("aria-hidden", "true"); // Its name is the heading beside it.
  return h("li", {}, h("div", { class: "spot" }, box), h("div", { class: "words" }, h("h3", {}, name), h("p", {}, gives)), h("dl", {}, level("Impact", impact), level("Difficulty", difficulty)));
};

export async function roadmapSheet({ version }) {
  const { shelves, never } = readRoadmap(await (await call("GET", new URL("roadmap.md", import.meta.url).pathname)).text());
  return [
    h("header", {}, h("h1", { tabindex: "-1" }, "Roadmap"), h("div", { class: "actions" }, h("a", { class: "key", href: ISSUES, target: "_blank", rel: "noopener" }, face("Tell us what you need")))),
    h("p", { class: "hint ahead" }, `You have version ${version}. These tapes are not recorded yet: the order can change, and none has a date.`),
    ...shelves.map(({ title, tapes }) => h("section", { class: "release" }, h("h2", {}, h("span", {}, title)), h("ul", {}, tapes.map(tape)))),
    h("section", { class: "about-part" }, h("h2", {}, "Left out on purpose"), h("dl", { class: "never" }, never.map(({ name, why }) => h("div", {}, h("dt", {}, name), h("dd", {}, why))))),
  ];
}
