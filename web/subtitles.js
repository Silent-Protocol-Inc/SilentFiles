// The words under a film. They come from .srt and .vtt files that lie next to it and appear on the glass like the captions
// of an old television: white letters on black.
import { h, key } from "./dom.js";
import { kindOf } from "./files.js";
import { keep, kept } from "./player.js";
import { fileUrl, load, nameOf, parentOf } from "./server.js";

const LARGEST = 5e6; // bytes
const NOTE = 1800; // milliseconds that the name of the chosen subtitles stays on the glass
const NONE = { label: "Off", code: "off" };

/** Old files are often not in UTF-8. */
function read(bytes) {
  const [a, b] = new Uint8Array(bytes);
  if (a === 0xff && b === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (a === 0xfe && b === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const TIMES = /^\s*((?:\d+:)?\d+:\d+[.,]\d+)\s*-->\s*((?:\d+:)?\d+:\d+[.,]\d+)(.*)$/;
const seconds = (time) => time.replace(",", ".").split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
const SIGNS = { amp: "&", lt: "<", gt: ">", nbsp: "\u00a0", lrm: "\u200e", rlm: "\u200f" };

/** Both kinds of files are a line with two times, followed by the words up to an empty line. */
export function parse(text) {
  const cues = [];
  const lines = text.split(/\r\n|\r|\n/);
  for (let at = 0; at < lines.length; at++) {
    const [, from, to, rest] = TIMES.exec(lines[at]) ?? [];
    if (!from) continue;
    let words = [];
    while (lines[at + 1]?.trim() && !TIMES.test(lines[at + 1])) words.push(lines[++at]);
    const top = /\{\\an[789]\}/.test(words.join()) || /\bline:(?:[0-3]?\d%|\d\b)/.test(rest);
    words = words.map((line) =>
      line
        .replace(/\{\\[^}]*\}|<\/?(?:[ibuvc]|font|lang|ruby|rt)\b[^>]*>|<[\d:.]+>/gi, "")
        .replace(/&(\w+);/g, (sign, name) => SIGNS[name] ?? sign)
        .trim(),
    );
    const [start, end] = [seconds(from), seconds(to)];
    if (end > start && words.some(Boolean)) cues.push({ start, end, top, lines: words.filter(Boolean) });
  }
  return cues.sort((a, b) => a.start - b.start);
}

const stem = (name) => name.replace(/\.[^.]*$/, "");

/** What `film.en.srt` is called: the language, when the last part names one */
function named(name, film) {
  const own = stem(name);
  const rest = own.startsWith(film) ? own.slice(film.length).replace(/^[\s._-]+/, "") : own;
  const code = rest.split(/[\s._]/)[0];
  if (/^[a-z]{2,3}(-[a-z]+)?$/i.test(code)) {
    const label = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" }).of(code);
    if (label) return { label: rest === code ? label : `${label}, ${rest.slice(code.length + 1)}`, code: code.toLowerCase() };
  }
  return { label: rest || "On", code: "" };
}

/** The subtitles of a film: those that begin with its name, or all of them when it is the only film in its folder. */
async function around(path) {
  const { entries } = await load(parentOf(path));
  const film = stem(nameOf(path));
  const files = entries.filter((entry) => !entry.dir && entry.size <= LARGEST && /\.(srt|vtt)$/i.test(entry.name));
  const own = files.filter(({ name }) => stem(name) === film || name.startsWith(`${film}.`));
  const alone = entries.filter((entry) => !entry.dir && kindOf(entry.name) === "video").length === 1;
  const folder = parentOf(path);
  const found = (own.length || !alone ? own : files).map(({ name }) => ({ ...named(name, film), path: folder ? `${folder}/${name}` : name }));
  return found.sort((a, b) => a.label.localeCompare(b.label));
}

export function createSubtitles(video) {
  const words = h("p", { class: "words-now" });
  const note = h("p", { class: "note-now" });
  const node = h("div", { class: "captions", "aria-hidden": "true" }, note, words);
  const change = key("CC", () => choose(choices[(choices.indexOf(chosen) + 1) % choices.length], true), { class: "cc", hidden: true, "data-sound": "detent" });
  // The browser tells when the words change. On an iPhone, whose full screen shows only the film, it shows them itself.
  const track = video.addTextTrack("subtitles", "Subtitles");
  track.mode = "hidden";

  let choices = [NONE];
  let chosen = NONE;
  let cues = [];
  let film; // Files that arrive late belong to the film before.
  let fading;

  function draw() {
    const now = cues.filter(({ start, end }) => start <= video.currentTime && video.currentTime < end);
    words.replaceChildren(...now.flatMap((cue) => cue.lines).map((line) => h("span", { dir: "auto" }, line)));
    words.toggleAttribute("data-top", now.some((cue) => cue.top));
  }
  function fillTrack(next) {
    for (const cue of [...(track.cues ?? [])]) track.removeCue(cue);
    cues = next;
    for (const { start, end, lines } of cues) track.addCue(new VTTCue(start, end, lines.join("\n")));
    draw();
  }
  function tell(text) {
    note.textContent = text;
    clearTimeout(fading);
    fading = setTimeout(() => (note.textContent = ""), NOTE);
  }
  async function choose(choice, pressed = false) {
    chosen = choice;
    const label = `Subtitles: ${choice.label}`;
    change.setAttribute("aria-label", label);
    change.title = label;
    change.toggleAttribute("data-on", choice !== NONE);
    change.firstChild.textContent = choice === NONE || !choice.code ? "CC" : choice.code.slice(0, 2).toUpperCase();
    if (pressed) keep({ subtitles: choice.code }), tell(label);
    fillTrack([]);
    if (choice === NONE) return;
    try {
      choice.cues ??= parse(read(await (await fetch(fileUrl(choice.path))).arrayBuffer()));
    } catch {
      choice.cues = undefined;
    }
    if (chosen !== choice) return;
    if (!choice.cues?.length) return tell("These subtitles can't be read.");
    fillTrack(choice.cues);
  }

  track.addEventListener("cuechange", draw);
  video.addEventListener("seeked", draw);
  video.addEventListener("webkitbeginfullscreen", () => (track.mode = "showing"));
  video.addEventListener("webkitendfullscreen", () => (track.mode = "hidden"));

  return {
    node,
    key: change,
    /** Looks for the subtitles of the film at `path` and shows those in the language chosen last. */
    async load(path) {
      film = path;
      clearTimeout(fading);
      note.textContent = "";
      choices = [NONE];
      void choose(NONE);
      change.hidden = true;
      const found = await around(path).catch(() => []);
      if (film !== path || !found.length) return;
      choices = [NONE, ...found];
      change.hidden = false;
      const wanted = kept().subtitles ?? navigator.language.slice(0, 2);
      if (wanted !== "off") void choose(found.find(({ code }) => code === wanted) ?? found[0]);
    },
  };
}
