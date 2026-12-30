// Decides which sound plays when, and how loud. The sounds themselves are computed in foley.js: a worker prepares them, so
// a press never waits for one.
import { RATE, familyOf, loops, names, objectOf, render, takesOf } from "./foley.js";
import { onSettings, setting } from "./settings.js";

/** The main volume. In the middle everything is as loud as it was made to be; the ear wants more than twice of that for "loud". */
const main = () => (setting("sound") ? 0.6 * (setting("volume") / 50) ** 1.4 : 0);
/** That of one object, on top of it. With both all the way up, the eight loudest sounds together still stay clean. */
const ofObject = (volume) => (volume > 50 ? 1 + (volume - 50) / 90 : volume / 50);
/** What is left of each family while music or a film plays. A key pressed stays clear. */
const UNDER = { controls: 0.6, hardware: 0.35, transport: 0.6, accessory: 0.3, work: 0.35, alerts: 0.6, static: 0.35, ambience: 0.25 };
/** Played in the settings when the volume of an object was changed */
const SAMPLES = { sound: "load", controls: "key", tv: "channel", recorder: "vhsEject", player: "roll", rack: "take", slides: "slideIn", fiche: "ficheIn", printer: "paperTear", pc: "diskIn", search: "found", work: "copyEnd", alerts: "restore" };
const MOST = 8; // Sounds at the same time
const FAINT = new Set(["over", "turn", "slot", "pick", "channel", "pull", "push", "charmSwing", "micro", "letter"]); // Left out first when it gets crowded
/** The same sound again within this many seconds is left out. */
const PAUSES = { error: 0.4, diskFailed: 0.4, diskWrite: 0.3, diskRead: 0.3, turn: 0.045, glitch: 0.6, pull: 0.07, push: 0.07, spot: 0.15, letter: 0.03, awake: 0.3, scan: 0.5, found: 0.4, missing: 0.4 };

let context;
let out;
const buses = new Map(); // One gain for each family of each object
const takes = new Map(); // name → samples of each take, then buffers
const voices = new Map(); // What silences it → name
const lastAt = new Map();
const lastTake = new Map();
let endedAt = -9; // When work last ended with a sound of its own
let heardAt = -9; // When any sound was last started

// Preparing

let worker;
/** Asks for every sound, the frequent ones first. A pane asks only for what it needs. */
function prepareAll() {
  if (worker || !main()) return;
  worker = new Worker(new URL("foley-worker.js", import.meta.url), { type: "module" });
  worker.onmessage = ({ data: [name, take, samples] }) => {
    store(name, take, samples);
    if (name === "static") air();
  };
  if (parent === window) worker.postMessage([0, 1, 2, 3, 4, 5].flatMap((take) => names.filter((name) => take < takesOf(name)).map((name) => [name, take])));
}
function store(name, take, samples) {
  if (!takes.has(name)) takes.set(name, []);
  takes.get(name)[take] ??= samples;
}
/** A buffer of `name`, another take than the last time where there is one */
function bufferOf(name) {
  if (!takes.has(name)) {
    worker?.postMessage(Array.from({ length: takesOf(name) }, (_, take) => [name, take]));
    if (LONG.test(name)) return;
    store(name, 0, render(name));
  }
  const all = takes.get(name);
  const free = Object.keys(all).filter((take) => take !== lastTake.get(name));
  const take = free.length ? free[Math.floor(Math.random() * free.length)] : Object.keys(all)[0];
  lastTake.set(name, take);
  if (!(all[take] instanceof AudioBuffer)) {
    const buffer = context.createBuffer(1, all[take].length, RATE);
    buffer.copyToChannel(all[take], 0);
    all[take] = buffer;
  }
  return all[take];
}
const LONG = /^(vhsIn|thread|warm|dive|dark|static|.*Run)$/; // Too much to compute during a press

/** Opening the sound of the computer takes a while, so it happens before the first press needs it. */
function prepare() {
  if (!main() || !window.AudioContext) return;
  prepareAll();
  if (context) return;
  context = new AudioContext({ latencyHint: "interactive" });
  context.addEventListener("statechange", air);
  out = context.createGain();
  out.gain.value = main();
  const limit = context.createDynamicsCompressor();
  out.connect(limit).connect(context.destination);
}
(window.requestIdleCallback ?? setTimeout)(prepare);

/** Browsers allow sound only after the first press on the page. Safari also has a state "interrupted" that needs waking. */
function wake() {
  prepare();
  if (context && context.state !== "running" && main() && !document.hidden) context.resume().catch(() => {});
}
for (const type of ["pointerdown", "pointerup", "click", "keydown"]) addEventListener(type, wake, true);
document.addEventListener("visibilitychange", () => (document.hidden ? context?.suspend() : context?.resume()));

const ready = () => main() && context?.state === "running";

// Music and films come first

const playing = new Set();
/** Without an object it is a sample of the main volume. */
const share = (family, object) => (object && !setting(object) ? 0 : (object ? ofObject(setting(`${object}Volume`)) : 1) * (playing.size ? UNDER[family] : 1));
function busOf(family, object) {
  const id = `${family} ${object}`;
  if (!buses.has(id)) {
    const gain = context.createGain();
    gain.gain.value = share(family, object);
    gain.connect(out);
    buses.set(id, { gain, family, object });
  }
  return buses.get(id).gain;
}
/** Keys that several objects have belong to the one in use. */
function owner(name) {
  if (name !== "panel" && familyOf(name) !== "transport") return objectOf(name);
  return document.querySelector(".viewer") ? "slides" : document.querySelector(".cinema") ? "recorder" : objectOf(name);
}
function balance() {
  if (!context) return;
  out.gain.setTargetAtTime(main(), context.currentTime, 0.08);
  for (const { gain, family, object } of buses.values()) gain.gain.setTargetAtTime(share(family, object), context.currentTime, 0.08);
  air();
}

/** While `player` plays, everything else steps back, the static too. */
export function hushFor(player) {
  const listen = () => (player.paused || player.ended ? playing.delete(player) : playing.add(player), balance());
  for (const type of ["play", "pause", "ended", "emptied"]) player.addEventListener(type, listen);
}

// Playing

/** Plays a sound of an `object`, `after` seconds from now, at a part of its `level`. Returns what silences it. */
export function play(name, after = 0, level = 1, object = owner(name)) {
  const nothing = () => {};
  if (!ready() || !share(familyOf(name), object)) return nothing;
  const now = context.currentTime;
  const at = now + after;
  if (at - (lastAt.get(name) ?? -9) < (PAUSES[name] ?? (/(Start|End)$/.test(name) ? 0.3 : 0.03))) return nothing;
  // Work that ends has a sound of its own, and whoever pressed a key has heard it already.
  if (name === "done" && (motors.size || now - endedAt < 1.2)) return nothing;
  if (name === "shut" && now - heardAt < 0.25) return nothing;
  if (voices.size >= MOST) {
    if (FAINT.has(name)) return nothing;
    voices.keys().next().value();
  }
  // A third of the same sound ends the first.
  const same = [...voices].filter(([, other]) => other === name);
  if (same.length > 1) same[0][0]();
  const buffer = bufferOf(name);
  if (!buffer) return nothing;
  lastAt.set(name, at);
  heardAt = now;
  const gain = context.createGain();
  gain.gain.value = level;
  gain.connect(busOf(familyOf(name), object));
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(gain);
  const silence = () => {
    voices.delete(silence);
    gain.gain.setTargetAtTime(0, context.currentTime, 0.02);
    source.stop(context.currentTime + 0.12);
  };
  source.onended = () => voices.delete(silence);
  voices.set(silence, name);
  source.start(at);
  return silence;
}

/** A sound that runs on until `stop`. `run(rate, level, time)` changes its speed and loudness. */
function loop(name, level, rate = 1) {
  const buffer = loops(name) && bufferOf(name);
  if (!buffer) return;
  const at = context.currentTime;
  const gain = context.createGain();
  gain.gain.value = 0;
  gain.connect(busOf(familyOf(name), objectOf(name)));
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.playbackRate.value = rate;
  source.connect(gain);
  source.start(at, Math.random() * buffer.duration);
  const run = (nextRate, nextLevel, time, when = context.currentTime) => {
    source.playbackRate.setTargetAtTime(nextRate, when, time);
    gain.gain.setTargetAtTime(nextLevel, when, time);
  };
  run(1, level, 0.15);
  return {
    run,
    stop(time) {
      const now = context.currentTime;
      for (const value of [gain.gain, source.playbackRate]) value.cancelScheduledValues(now);
      run(0.3, 0, time);
      source.stop(now + time * 7);
    },
  };
}

/** What a tube gives off without a signal: the coil, and snow. It comes in strong and settles, because it may run for long. */
let loudness = 0;
let tube;
function air() {
  const level = ready() && setting("tv") && setting("snow") && hasPicture() ? loudness : 0;
  if (!level) {
    if (context) tube?.stop(0.12);
    tube = undefined;
  } else if (tube) tube.run(1, level * 0.7, 0.3);
  else {
    tube = loop("static", level);
    tube?.run(1, level * 0.7, 1.5, context.currentTime + 3);
  }
}
/** The static of a set without a signal, from 0 for none to 1, unless it is switched off. It waits for the first press, because browsers allow no sound before that. */
export function television(level) {
  loudness = level;
  air();
}

const hasPicture = () => !["off", "standby"].includes(setting("signal"));
const hasStatic = () => ready() && setting("tv") && hasPicture();

/**
 * Static for a change of the picture, called together with it. Whoever leafs through files fast hears less and less of it:
 * a burst ends the one before, follows it after a pause at the earliest, and is quieter when many come in a row. `minor`
 * when the item was only pointed at.
 */
let last = { at: -9, row: 0, minor: true, end() {} };
export function burst(name, { level = 1, minor = false } = {}) {
  if (!hasStatic() || "diving" in document.documentElement.dataset) return; // The flight into the screen has its own.
  const at = context.currentTime;
  const gap = at - last.at;
  // Something that was only pointed at never keeps a larger event silent.
  if (gap < (minor ? 0.28 : 0.12) && (minor || !last.minor)) return;
  const row = gap < 1.1 ? last.row + 1 : 0;
  last.end();
  last = { minor, at, row, end: play(name, 0, level * Math.max(0.4, 1 - row * 0.15)) };
}
/** Interference while a picture is on its way. It fades after four seconds, however long that takes. Returns what ends it. */
export function searching() {
  const voice = hasStatic() && loop("seekRun", 1);
  if (voice) voice.run(1, 0, 1.2, context.currentTime + 4);
  return () => voice && voice.stop(0.05);
}

// Motors of the tape deck. However much work runs, one motor is heard: that of the newest.

const motors = new Set();
let engine; // { owner, voice }
function govern() {
  const owner = [...motors].filter(({ turning }) => turning).at(-1);
  if (engine && engine.owner !== owner) {
    engine.voice.stop(0.09);
    engine = undefined;
  }
  if (!owner || !ready() || !setting("work")) return;
  if (!engine) {
    const voice = loop(`${owner.kind}Run`, 0.9, 0.35);
    if (!voice) return;
    engine = { owner, voice };
    // Long work must not drone.
    voice.run(1, 0.28, 1.2, context.currentTime + 3);
  }
  if (owner.waits !== engine.waits) {
    if (engine.waits !== undefined || owner.waits) engine.voice.run(owner.waits ? 0.45 : 1, owner.waits ? 0.2 : 0.4, 0.25);
    engine.waits = owner.waits;
  }
}

/**
 * The motor for work of a `kind`: copy, move, upload, download, compress or extract. It engages `after` seconds. `rest(true)`
 * lets it idle while the work waits. `stop(true)` says that the work is done; otherwise it only runs down.
 */
export function motor(kind, after = 0) {
  const one = { kind, turning: false, waits: false };
  motors.add(one);
  const silence = play(`${kind}Start`, after);
  const timer = setTimeout(() => ((one.turning = true), govern()), (after + 0.09) * 1000);
  return {
    rest(on) {
      one.waits = on;
      if (one.turning) govern();
    },
    stop(done) {
      if (!motors.delete(one)) return;
      clearTimeout(timer);
      if (!one.turning) silence();
      govern();
      if (!done) return;
      play(`${kind}End`);
      if (context) endedAt = context.currentTime;
    },
  };
}

// A sample of the new volume, when a switch goes on or a slider is let go
addEventListener("change", ({ target }) => {
  const object = target.dataset.sounds;
  if (!object || (target.type === "checkbox" && !target.checked)) return;
  wake();
  context?.resume().then(() => play(SAMPLES[object], 0, 1, object === "sound" ? null : object));
});

onSettings(balance);

// What is pressed. `data-sound` on an element names its sound, or "none".

const CHOICE = "a[href], button, summary, select, label:has(input:is([type=checkbox], [type=radio]))";
const BACK = /^(Cancel|Close|Dismiss|Back|Stop|Sign out)\b/;
const nameFor = (node) => node.getAttribute("aria-label") ?? node.textContent.trim();

function soundOf(node) {
  if (node.dataset.sound) return node.dataset.sound !== "none" && node.dataset.sound;
  if (node.closest("[data-selecting] .rows .name")) return; // The tape that is pulled out has its own.
  if (node.matches(".tape")) return "take";
  if (node.matches(".knob")) return "tune";
  if (node.matches(".glass")) return "pick";
  if (node.matches("label, select")) return; // Sounds when its value changes.
  if (node.closest(".front, .optic")) return "panel"; // The buttons of the television and of the slide viewer
  if (node.closest(".player")) return "walkey";
  if (node.matches(".primary, .danger")) return "confirm";
  if (BACK.test(nameFor(node))) return "back";
  if (node.closest(".tab")) return "detent";
  if (node.matches("tr:not([data-dir]) a")) return "pick";
  return node.matches('a[href="/"], a[href^="/browse"]') ? "open" : "key";
}
const press = (target) => {
  const node = target.closest?.(CHOICE);
  const sound = node && !node.disabled && soundOf(node);
  if (sound) play(sound);
};
addEventListener("pointerdown", (event) => !event.button && press(event.target));
// From the keyboard: a click without a pointer.
addEventListener("click", (event) => !event.detail && press(event.target));
addEventListener("change", ({ target }) => {
  if (target.dataset.sounds && target.checked) return; // Has a sample.
  if (target.matches("[type=radio], select")) play("detent");
  else if (!target.matches("[type=checkbox]")) return;
  else if (target.matches("[role=switch]")) play(target.checked ? "on" : "off");
  else play(!target.closest("tr") ? "tick" : target.checked ? "pull" : "push");
});
// A slider has twenty steps to feel, however fine it moves.
let notch;
addEventListener("input", ({ target }) => {
  if (target.type !== "range") return;
  const now = Math.round(((target.value - target.min) / (target.max - target.min || 1)) * 20);
  if (now === notch) return;
  notch = now;
  play(target.closest(".knob") ? "detent" : "turn");
});
addEventListener("dragstart", () => play("grab"));
addEventListener("set-swap", () => play("setDown", 0.65)); // When the other television stands on the rack
addEventListener("dragend", ({ dataTransfer }) => play(dataTransfer.dropEffect === "none" ? "reject" : "drop"));
addEventListener("keydown", (event) => event.key === "Escape" && !event.repeat && document.querySelector("dialog[open]:not(.cinema, .viewer), :popover-open") && play("back"), true);

/** Whether the hand moved, and not the page under a pointer that rests */
const seenAt = [];
function byHand({ type, clientX, clientY }) {
  if (type === "focusin") return true;
  const moved = seenAt[0] !== clientX || seenAt[1] !== clientY;
  [seenAt[0], seenAt[1]] = [clientX, clientY];
  return moved;
}

// The choice under the pointer or the keyboard focus. Rows of files count as one.
let over;
let ticking = 0; // When the pointer last came to something else
let slid = 0; // When the rack last scrolled
function point(target, hand) {
  const node = target.closest?.(`tr[data-path], .tape, ${CHOICE}`);
  if (node === over) return;
  over = node;
  if (hand && node && !node.matches(".tape, .keychain") && setting("pointing") && performance.now() - ticking > 45) play("over");
  ticking = performance.now();
}

// A cassette slides out when it is pointed at, or reached with the keyboard, and back when it is left.
let pulled;
const slide = (tape, hand) => {
  if (tape === pulled) return;
  pulled = tape;
  // Scrolling runs the rack past the pointer. That has its own sound, below.
  if (hand && performance.now() - slid > 70) play(tape ? "pull" : "push");
};
const reach = (event) => {
  const hand = byHand(event);
  point(event.target, hand);
  if (event.type === "pointerover" || event.target.matches?.(".tape")) slide(event.target.closest?.(".tape") ?? undefined, hand);
};
addEventListener("pointerover", (event) => event.pointerType === "mouse" && reach(event));
addEventListener("focusin", (event) => event.target.matches?.(":focus-visible") && reach(event));
document.documentElement.addEventListener("pointerleave", () => (pulled = undefined));

// Scrolling the rack ticks once for every slot that passes, like a finger along the cassettes.
let slot = 0;
let ticked = 0;
addEventListener(
  "scroll",
  ({ target }) => {
    if (!target.matches?.(".tapes")) return;
    slid = performance.now();
    const now = Math.round(target.scrollTop / 52);
    if (now === slot) return;
    slot = now;
    if (slid - ticked < 30) return;
    ticked = slid;
    play("slot");
  },
  { capture: true, passive: true },
);
