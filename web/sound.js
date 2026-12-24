// The sounds of the shop: cassettes on the rack, the motor of the tape deck, and every key and choice, like the menu of
// a game. All of them are made here from noise and tones; there are no recordings.
import { onSettings, setting } from "./settings.js";

const LEVELS = { off: 0, quiet: 0.25, normal: 0.6, loud: 1 };
let context;
let out;
let hiss;

/** Opening the sound of the computer takes a while, so it happens before the first press needs it. */
function prepare() {
  if (context || !LEVELS[setting("sound")] || !window.AudioContext) return;
  context = new AudioContext({ latencyHint: "interactive" });
  context.addEventListener("statechange", air);
  out = context.createGain();
  const limit = context.createDynamicsCompressor();
  out.connect(limit).connect(context.destination);
  hiss = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const samples = hiss.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
}
(window.requestIdleCallback ?? setTimeout)(prepare);

/** Browsers allow sound only after the first press on the page. Safari also has a state "interrupted" that needs waking. */
function wake() {
  prepare();
  if (context && context.state !== "running" && LEVELS[setting("sound")] && !document.hidden) context.resume().catch(() => {});
}
for (const type of ["pointerdown", "pointerup", "click", "keydown"]) addEventListener(type, wake, true);
document.addEventListener("visibilitychange", () => (document.hidden ? context?.suspend() : context?.resume()));

/** A gain that rises at once and dies away. */
function envelope(at, length, level) {
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(level, at + Math.min(0.006, length / 4));
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  gain.connect(out);
  return gain;
}

/** Filtered noise that slides from one pitch to another: plastic on plastic. */
function scrape(after, length, from, to, level, sharp = 1.2) {
  const at = context.currentTime + after;
  const source = context.createBufferSource();
  source.buffer = hiss;
  const filter = context.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.value = sharp;
  filter.frequency.setValueAtTime(from, at);
  filter.frequency.exponentialRampToValueAtTime(to, at + length);
  source.connect(filter).connect(envelope(at, length, level));
  source.start(at, Math.random() * 0.5, length);
}

/** A short falling tone: something with weight comes to rest. */
function knock(after, length, from, to, level) {
  const at = context.currentTime + after;
  const source = context.createOscillator();
  source.type = "triangle";
  source.frequency.setValueAtTime(from, at);
  source.frequency.exponentialRampToValueAtTime(to, at + length);
  source.connect(envelope(at, length, level));
  source.start(at);
  source.stop(at + length);
}

/** A note of an old synthesizer: two oscillators that are never quite in tune, behind a filter that closes. */
function note(after, length, pitch, level, end = pitch) {
  const at = context.currentTime + after;
  const filter = context.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.value = 4;
  filter.frequency.setValueAtTime(2600, at);
  filter.frequency.exponentialRampToValueAtTime(500, at + length);
  filter.connect(envelope(at, length, level));
  for (const [type, detune] of [["square", -6], ["sawtooth", 7]]) {
    const source = context.createOscillator();
    source.type = type;
    source.detune.value = detune;
    source.frequency.setValueAtTime(pitch, at);
    source.frequency.exponentialRampToValueAtTime(end, at + length);
    source.connect(filter);
    source.start(at);
    source.stop(at + length);
  }
}

const SOUNDS = {
  over() {
    note(0, 0.035, 620, 0.035);
    scrape(0, 0.008, 4200, 3600, 0.05);
  },
  confirm() {
    SOUNDS.key();
    note(0.02, 0.07, 330, 0.12);
    note(0.09, 0.13, 495, 0.12);
  },
  back() {
    SOUNDS.key();
    note(0.01, 0.12, 330, 0.11, 196);
  },
  on() {
    SOUNDS.key();
    note(0.01, 0.07, 392, 0.1, 523);
  },
  off() {
    SOUNDS.key();
    note(0.01, 0.07, 392, 0.1, 262);
  },
  open() {
    SOUNDS.key();
    note(0.01, 0.1, 247, 0.1, 370);
  },
  menu() {
    scrape(0.02, 0.07, 1400, 3200, 0.12);
  },
  done() {
    note(0, 0.09, 392, 0.09);
    note(0.08, 0.09, 494, 0.09);
    note(0.16, 0.2, 587, 0.09);
  },
  error() {
    note(0, 0.12, 156, 0.16);
    note(0.15, 0.2, 147, 0.16);
  },
  pull() {
    scrape(0, 0.15, 800, 2400, 0.3);
    scrape(0.12, 0.02, 3800, 3000, 0.35);
    knock(0.12, 0.04, 210, 120, 0.2);
  },
  push() {
    scrape(0, 0.11, 2000, 700, 0.16);
    knock(0.09, 0.04, 150, 80, 0.2);
  },
  slot() {
    const pitch = 0.9 + Math.random() * 0.2;
    scrape(0, 0.018, 2900 * pitch, 2100 * pitch, 0.22);
    knock(0, 0.025, 300 * pitch, 170 * pitch, 0.14);
  },
  /** The scene of the cassette player: through the air, into the bay, the door, and the latch that lets it go. */
  glide() {
    scrape(0, 0.34, 420, 1500, 0.1, 0.6);
  },
  seat() {
    scrape(0, 0.05, 2300, 1100, 0.32);
    knock(0, 0.08, 170, 72, 0.55);
    scrape(0.045, 0.016, 3600, 2800, 0.22);
  },
  door() {
    knock(0, 0.06, 240, 96, 0.6);
    scrape(0, 0.022, 3100, 1900, 0.5);
    scrape(0.028, 0.014, 4300, 3500, 0.26);
  },
  /** Into the screen: a rising rush that stops dead in the black, the crack of the line, a burst of snow that dies away. */
  dive() {
    scrape(0, 0.7, 160, 2400, 0.17, 0.7);
    note(0, 0.7, 70, 0.09, 190);
    knock(0.69, 0.1, 150, 40, 0.24);
    scrape(0.82, 0.08, 7000, 3200, 0.16, 0.5);
    knock(0.82, 0.07, 900, 120, 0.2);
    scrape(0.91, 0.42, 5200, 1100, 0.15, 0.4);
    knock(0.91, 0.18, 130, 46, 0.28);
    note(0.95, 0.6, 118, 0.035, 116);
  },
  /** The tube goes dark: a thump, a whistle that falls away, the last crackle of the glass */
  dark() {
    knock(0, 0.14, 190, 42, 0.3);
    scrape(0, 0.2, 5200, 700, 0.13, 0.5);
    note(0.03, 0.34, 1500, 0.035, 120);
    scrape(0.34, 0.1, 3800, 2400, 0.05, 0.8);
  },
  /** A small chain that settles */
  jingle() {
    for (const [after, level] of [[0, 0.13], [0.07, 0.1], [0.16, 0.08], [0.3, 0.05], [0.47, 0.03]]) {
      const pitch = 5200 + Math.random() * 1800;
      scrape(after, 0.03, pitch, pitch * 0.85, level);
      knock(after, 0.05, pitch / 2.6, pitch / 2.7, level * 0.35);
    }
  },
  latch() {
    scrape(0, 0.016, 3900, 3000, 0.4);
    knock(0.004, 0.04, 300, 150, 0.3);
    scrape(0.03, 0.11, 900, 1900, 0.12);
  },
  load() {
    scrape(0, 0.03, 2600, 1800, 0.5);
    knock(0, 0.09, 130, 52, 0.8);
    scrape(0.08, 0.02, 3400, 2600, 0.3);
    knock(0.08, 0.05, 190, 90, 0.35);
  },
  key() {
    scrape(0, 0.014, 3000, 2200, 0.45);
    knock(0, 0.035, 260, 120, 0.35);
  },
  /** Snow between two channels */
  channel() {
    scrape(0, 0.24, 6200, 2600, 0.09, 0.4);
    knock(0.2, 0.03, 220, 110, 0.05);
  },
  tune() {
    scrape(0.02, 0.16, 1200, 4200, 0.28, 0.5);
  },
};

/** What a tube gives off while it is on: the hum of the mains, and snow far behind the picture. */
let loudness = 0;
let snow;
const playing = new Set();
function air() {
  const level = ready() && setting("static") && !["off", "standby"].includes(setting("signal")) && !playing.size ? loudness : 0;
  if (!level && !snow) return;
  const at = context.currentTime;
  if (!level) {
    snow.gain.gain.setTargetAtTime(0, at, 0.12);
    for (const part of snow.parts) part.stop(at + 0.8);
    snow = undefined;
    return;
  }
  out.gain.value = LEVELS[setting("sound")];
  if (!snow) {
    const gain = context.createGain();
    gain.gain.value = 0;
    gain.connect(out);
    const source = context.createBufferSource();
    source.buffer = hiss;
    source.loop = true;
    const high = context.createBiquadFilter();
    high.type = "highpass";
    high.frequency.value = 2400;
    const far = context.createGain();
    far.gain.value = 0.022;
    source.connect(high).connect(far).connect(gain);
    const hum = context.createOscillator();
    hum.type = "triangle";
    hum.frequency.value = 100;
    const low = context.createGain();
    low.gain.value = 0.03;
    hum.connect(low).connect(gain);
    snow = { gain, parts: [source, hum] };
    for (const part of snow.parts) part.start(at);
  }
  snow.gain.gain.setTargetAtTime(level, at, 0.3);
}

/** Music and films play without the static. */
export function hushFor(player) {
  const listen = () => (player.paused ? playing.delete(player) : playing.add(player), air());
  for (const type of ["play", "pause", "ended", "emptied"]) player.addEventListener(type, listen);
}

/** Static of the television, from 0 for none to 1. It waits for the first press, because browsers allow no sound before that. */
export function television(level) {
  loudness = level;
  air();
}

const ready = () => LEVELS[setting("sound")] && context?.state === "running";
onSettings(air);

export function play(name) {
  if (!ready()) return;
  out.gain.value = LEVELS[setting("sound")];
  SOUNDS[name]();
}

/** The motor of the tape deck. Returns what stops it. After a few seconds it steps back, so long work does not drone. */
export function motor(loaded) {
  if (!ready()) return () => {};
  if (!loaded) play("load");
  const at = context.currentTime + 0.1;
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(0.22, at + 0.35);
  gain.gain.setValueAtTime(0.22, at + 3);
  gain.gain.exponentialRampToValueAtTime(0.05, at + 6);
  gain.connect(out);
  const hum = context.createOscillator();
  hum.type = "triangle";
  hum.frequency.setValueAtTime(48, at);
  hum.frequency.exponentialRampToValueAtTime(96, at + 0.5);
  const wow = context.createOscillator();
  wow.frequency.value = 1.6;
  const depth = context.createGain();
  depth.gain.value = 2.5;
  wow.connect(depth).connect(hum.frequency);
  const rub = context.createBufferSource();
  rub.buffer = hiss;
  rub.loop = true;
  const soft = context.createBiquadFilter();
  soft.type = "bandpass";
  soft.frequency.value = 900;
  soft.Q.value = 0.6;
  hum.connect(gain);
  rub.connect(soft).connect(gain);
  const parts = [hum, wow, rub];
  for (const part of parts) part.start(at);
  let running = true;
  return () => {
    if (!running) return;
    running = false;
    const now = Math.max(context.currentTime, at + 0.4);
    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(0.0001, now, 0.08);
    hum.frequency.setTargetAtTime(40, now, 0.12);
    for (const part of parts) part.stop(now + 0.5);
    setTimeout(play, (now - context.currentTime + 0.12) * 1000, "load");
  };
}

// A sample of the new volume
addEventListener("change", (event) => {
  if (event.target.name !== "sound" || event.target.value === "off") return;
  wake();
  context?.resume().then(() => play("load"));
});

const CHOICE = "a[href], button, summary, select, label:has(input:is([type=checkbox], [type=radio]))";
const BACK = /^(Cancel|Close|Dismiss|Back|Stop|Sign out)\b/;
const nameFor = (node) => node.getAttribute("aria-label") ?? node.textContent.trim();

function soundOf(node) {
  if (node.matches(".tape")) return "load";
  if (node.matches(".turn, .glass")) return "tune";
  if (node.matches("label, select")) return; // Sounds when its value changes.
  if (node.matches(".primary, .danger")) return "confirm";
  if (BACK.test(nameFor(node))) return "back";
  return node.matches("a") ? "open" : "key";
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
  if (target.name === "sound") return;
  if (target.matches("[type=checkbox]")) play(target.checked ? "on" : "off");
  else if (target.matches("[type=radio], select")) play("on");
});
addEventListener("keydown", (event) => event.key === "Escape" && !event.repeat && document.querySelector("dialog[open], :popover-open") && play("back"), true);

// The choice under the pointer or the keyboard focus. Rows of files count as one.
let over;
let slid = 0;
function point(target) {
  const node = target.closest?.(`tr[data-path], .tape, ${CHOICE}`);
  if (node === over) return;
  over = node;
  if (node && !node.matches(".tape") && setting("pointing") && performance.now() - slid > 45) play("over");
  if (!node?.matches(".tape")) slid = performance.now();
}
addEventListener("pointerover", (event) => event.pointerType === "mouse" && point(event.target));
addEventListener("focusin", (event) => event.target.matches?.(":focus-visible") && point(event.target));

// A cassette slides out when it is pointed at, or reached with the keyboard, and back when it is left.
let pulled;
const slide = (tape) => {
  if (tape === pulled) return;
  pulled = tape;
  // Scrolling runs the rack past the pointer. That has its own sound, below.
  if (performance.now() - slid > 70) play(tape ? "pull" : "push");
  slid = performance.now();
};
addEventListener("pointerover", (event) => event.pointerType === "mouse" && slide(event.target.closest?.(".tape") ?? undefined));
addEventListener("focusin", (event) => event.target.matches?.(".tape:focus-visible") && slide(event.target));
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
