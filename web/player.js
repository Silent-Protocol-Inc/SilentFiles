// The cassette player: music and other audio, played in a small pop-up that stays while one moves around.
import { SINK, gone, h, icon, iconButton, iconKey, isCalm, key } from "./dom.js";
import { typeOf } from "./files.js";
import { opened } from "./rack.js";
import { call, fileUrl, nameOf } from "./server.js";
import { ticker } from "./ui.js";

const SPEEDS = [1, 1.25, 1.5, 2, 0.75];
const EMPTY = 0.42; // The size of an empty reel compared to a full one.
const KEPT = "silentfiles-player";

const clock = (seconds) => {
  const whole = Math.max(0, Math.floor(seconds || 0));
  const [hours, minutes, rest] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, String(whole % 60).padStart(2, "0")];
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
};
const kept = () => {
  try {
    return JSON.parse(localStorage.getItem(KEPT)) ?? {};
  } catch {
    return {};
  }
};
const keep = (change) => localStorage.setItem(KEPT, JSON.stringify({ ...kept(), ...change }));

let player;

/** Plays the file at `at`; `paths` are the audio files around it, for the keys to the previous and the next one. */
export function playAudio(paths, at) {
  player ??= createPlayer();
  player.play([...paths], at);
}
export const stopAudio = () => player?.close();

function createPlayer() {
  const area = document.getElementById("uploads");
  const audio = new Audio();
  let paths = [];
  let at = 0;
  let speed = 0;
  let seeking = false;

  const title = ticker();
  const reels = [h("span", { class: "spool" }, h("i"), h("b")), h("span", { class: "spool" }, h("i"), h("b"))];
  const cassette = h("div", { class: "cassette", "aria-hidden": "true" }, title, h("div", { class: "window" }, reels));
  const name = h("strong");
  const time = h("b");
  const status = h("p", { role: "status" });
  const seek = h("input", { type: "range", min: "0", max: "0", step: "any", value: "0", "aria-label": "Position", disabled: true });
  const volume = h("input", { type: "range", min: "0", max: "1", step: "0.05", "aria-label": "Volume" });
  const back = iconKey("skip-back", "Previous", () => (audio.currentTime > 3 || at === 0 ? jump(0) : load(at - 1)));
  const toggle = iconKey("play", "Play", () => (audio.paused ? start() : audio.pause()), { class: "primary" });
  const next = iconKey("skip-forward", "Next", () => load(at + 1));
  const pace = key("1×", () => setSpeed((speed + 1) % SPEEDS.length), { "aria-label": "Speed 1×", title: "Speed" });
  const mute = iconButton("volume", "Mute", () => (audio.muted = !audio.muted));
  const small = iconButton("minus", "Make smaller", () => setSmall(!node.hasAttribute("data-small")));
  const node = h(
    "div",
    { class: "player", role: "group", "aria-label": "Cassette player" },
    h("header", {}, name, small, iconButton("close", "Close the player", () => close())),
    h("div", { class: "door-window" }, cassette),
    h("div", { class: "scrub" }, seek, time),
    status,
    h("div", { class: "keys" }, back, toggle, next, pace, h("div", { class: "loudness" }, mute, volume)),
  );

  const swap = (button, picture, label) => {
    const holder = button.querySelector(".face") ?? button;
    holder.replaceChildren(icon(picture));
    button.setAttribute("aria-label", label);
    button.title = label;
  };
  function draw() {
    const long = Number.isFinite(audio.duration) ? audio.duration : 0;
    const now = seeking ? Number(seek.value) : audio.currentTime;
    seek.max = long;
    seek.disabled = !long;
    if (!seeking) seek.value = now;
    time.textContent = long ? `${clock(now)} / ${clock(long)}` : clock(now);
    seek.setAttribute("aria-valuetext", `${clock(now)} of ${clock(long)}`);
    // Tape leaves the left reel and fills the right one. Its area is what stays the same.
    const part = long ? Math.min(now / long, 1) : 0;
    const size = (amount) => Math.sqrt(EMPTY ** 2 + amount * (1 - EMPTY ** 2));
    reels.forEach((reel, i) => (reel.firstChild.style.transform = `scale(${size(i ? part : 1 - part)})`));
  }
  function jump(seconds) {
    audio.currentTime = seconds;
    draw();
  }
  function setSpeed(chosen) {
    speed = chosen;
    audio.defaultPlaybackRate = audio.playbackRate = SPEEDS[speed];
    pace.firstChild.textContent = `${SPEEDS[speed]}×`;
    pace.setAttribute("aria-label", `Speed ${SPEEDS[speed]}×`);
  }
  function setSmall(on) {
    node.toggleAttribute("data-small", on);
    swap(small, on ? "plus" : "minus", on ? "Make larger" : "Make smaller");
    keep({ small: on });
  }
  function start() {
    // Another cassette may go in before this one starts; `error` and `pause` tell everything else.
    audio.play().catch((problem) => {
      if (problem.name === "NotAllowedError") status.textContent = "Press Play to start.";
    });
  }
  function load(wanted) {
    if (!paths[wanted]) return;
    const direction = Math.sign(wanted - at) || 1;
    at = wanted;
    const path = paths[at];
    const label = nameOf(path);
    opened(path);
    status.textContent = "";
    name.textContent = label;
    title.write(label.replace(/\.[^.]+$/, ""));
    cassette.style.setProperty("--label", typeOf(label).color);
    if (node.isConnected && !isCalm()) {
      cassette.animate({ opacity: [0, 1], transform: [`translateX(${direction * 40}%)`, "none"] }, { duration: 280, easing: "cubic-bezier(.2, .9, .25, 1)" });
    }
    back.disabled = false;
    next.disabled = at === paths.length - 1;
    audio.src = fileUrl(path);
    draw();
    start();
    if (navigator.mediaSession) navigator.mediaSession.metadata = new MediaMetadata({ title: label, artist: "SilentFiles" });
  }
  function close() {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    if (navigator.mediaSession) navigator.mediaSession.metadata = null;
    gone(node, SINK);
    player = undefined;
  }

  audio.addEventListener("play", () => (node.setAttribute("data-playing", ""), (status.textContent = ""), swap(toggle, "pause", "Pause")));
  audio.addEventListener("pause", () => (node.removeAttribute("data-playing"), swap(toggle, "play", "Play")));
  audio.addEventListener("ended", () => load(at + 1));
  for (const type of ["timeupdate", "durationchange", "seeked"]) audio.addEventListener(type, draw);
  audio.addEventListener("volumechange", () => {
    volume.value = audio.muted ? 0 : audio.volume;
    swap(mute, audio.muted ? "muted" : "volume", audio.muted ? "Unmute" : "Mute");
  });
  audio.addEventListener("error", async () => {
    if (!audio.hasAttribute("src")) return;
    const path = paths[at];
    node.removeAttribute("data-playing");
    swap(toggle, "play", "Play");
    // The audio element does not say why. Asking for the file does.
    const reason = await call("HEAD", fileUrl(path)).then(
      () => "This browser can't play this kind of audio. Download it to hear it.",
      (problem) => (problem.status === 404 ? "This file is no longer here. It may have been moved or deleted." : problem.message),
    );
    if (path === paths[at]) status.textContent = reason;
  });
  seek.addEventListener("input", () => ((seeking = true), draw()));
  seek.addEventListener("change", () => ((seeking = false), jump(Number(seek.value))));
  volume.addEventListener("input", () => {
    audio.muted = volume.value === "0";
    if (!audio.muted) audio.volume = Number(volume.value);
    keep({ volume: audio.volume });
  });
  // The arrows belong to the sliders here, not to the folder behind.
  node.addEventListener("keydown", (event) => event.key.startsWith("Arrow") && event.stopPropagation());
  const actions = { play: start, pause: () => audio.pause(), previoustrack: () => back.click(), nexttrack: () => next.click(), seekto: ({ seekTime }) => jump(seekTime) };
  for (const [action, run] of Object.entries(actions)) navigator.mediaSession?.setActionHandler(action, run);

  audio.volume = kept().volume ?? 1;
  volume.value = audio.volume;
  // Phones that keep the volume to their own buttons ignore this.
  audio.volume = 0.5;
  volume.hidden = audio.volume !== 0.5;
  audio.volume = Number(volume.value);
  if (kept().small) setSmall(true);

  return {
    close,
    play(list, wanted) {
      const same = node.isConnected && list[wanted] === paths[at] && !audio.error;
      paths = list;
      if (same) {
        at = wanted;
        next.disabled = at === paths.length - 1;
        return start();
      }
      at = wanted;
      load(wanted);
      if (!node.isConnected) area.prepend(node);
    },
  };
}
