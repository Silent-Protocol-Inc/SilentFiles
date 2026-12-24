// Playing music and video. Both share the same keys and sliders; music sits in a small cassette player that stays while
// one moves around, video fills the screen.
import { gone, h, icon, iconButton, iconKey, isCalm, key } from "./dom.js";
import { opened } from "./rack.js";
import { call, fileUrl, nameOf } from "./server.js";
import { burst, hushFor, play } from "./sound.js";
import { createKeychain } from "./keychain.js";
import { createWalkman } from "./walkman.js";

const SPEEDS = [1, 1.25, 1.5, 2, 0.75];
const SKIP = 10; // seconds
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

const PRESSED = { Play: "resume", Pause: "pause", Mute: "mute", Unmute: "unmute" };

/** Gives a key or button another picture and name. */
const swap = (button, picture, label) => {
  (button.querySelector(".face") ?? button).replaceChildren(icon(picture));
  button.setAttribute("aria-label", label);
  button.title = label;
  if (label in PRESSED) button.dataset.sound = PRESSED[label];
};

/**
 * The keys, the sliders and the list behind an `<audio>` or `<video>`. `onload(path, start)` runs when another file goes
 * in and starts it when it is ready to be seen; `ontime(part)` runs when the position changes.
 */
function transport(media, { onload, ontime = () => {} }) {
  let paths = [];
  let at = 0;
  let speed = 0;
  let dragging = false;
  const noun = media.localName === "video" ? "video" : "audio";

  const time = h("output");
  const status = h("p", { role: "status" });
  const seek = h("input", { type: "range", min: "0", max: "0", step: "any", value: "0", "aria-label": "Position", disabled: true });
  const volume = h("input", { type: "range", min: "0", max: "1", step: "0.05", "aria-label": "Volume" });
  const back = iconKey("skip-back", "Previous", () => (media.currentTime > 3 || at === 0 ? jump(0) : load(at - 1)), { "data-sound": noun === "video" ? "change" : "walkey" });
  const rewind = iconKey("rewind", `Back ${SKIP} seconds`, () => jump(media.currentTime - SKIP), { "data-sound": "rewind" });
  const toggle = iconKey("play", "Play", () => (media.paused ? start() : media.pause()), { class: "primary", "data-sound": "resume" });
  const forward = iconKey("fast-forward", `Forward ${SKIP} seconds`, () => jump(media.currentTime + SKIP), { "data-sound": "wind" });
  const next = iconKey("skip-forward", "Next", () => load(at + 1), { "data-sound": noun === "video" ? "change" : "walkey" });
  const pace = key("1×", () => setSpeed((speed + 1) % SPEEDS.length), { "aria-label": "Speed 1×", title: "Speed", "data-sound": "detent" });
  const mute = iconButton("volume", "Mute", () => (media.muted = !media.muted), { "data-sound": "mute" });

  /** Slider tracks are painted by the style sheet from how far they are. */
  const paint = (slider, part, loaded = 0) => {
    slider.style.setProperty("--part", `${part * 100}%`);
    slider.style.setProperty("--loaded", `${Math.max(part, loaded) * 100}%`);
  };
  function draw() {
    const long = Number.isFinite(media.duration) ? media.duration : 0;
    const now = dragging ? Number(seek.value) : media.currentTime;
    seek.max = long;
    seek.disabled = !long;
    if (!dragging) seek.value = now;
    time.textContent = long ? `${clock(now)} / ${clock(long)}` : clock(now);
    seek.setAttribute("aria-valuetext", `${clock(now)} of ${clock(long)}`);
    const part = long ? Math.min(now / long, 1) : 0;
    const { buffered } = media;
    paint(seek, part, long && buffered.length ? buffered.end(buffered.length - 1) / long : 0);
    ontime(part);
  }
  /** A key that goes dark lets go of the focus, and with it the keyboard would stop working. */
  function noMore() {
    const last = at === paths.length - 1;
    if (last && next.contains(document.activeElement)) toggle.focus();
    next.disabled = last;
  }
  function jump(seconds) {
    media.currentTime = Math.min(Math.max(seconds, 0), Number.isFinite(media.duration) ? media.duration : Infinity);
    draw();
  }
  function setSpeed(chosen) {
    speed = chosen;
    media.defaultPlaybackRate = media.playbackRate = SPEEDS[speed];
    pace.firstChild.textContent = `${SPEEDS[speed]}×`;
    pace.setAttribute("aria-label", `Speed ${SPEEDS[speed]}×`);
  }
  function setVolume(level) {
    const wanted = Math.min(Math.max(level, 0), 1);
    media.muted = wanted === 0;
    if (wanted) media.volume = wanted;
    keep({ volume: media.volume });
  }
  function start() {
    // Another file may go in before this one starts; `error` and `pause` tell everything else.
    media.play().catch((problem) => {
      if (problem.name === "NotAllowedError") status.textContent = "Press Play to start.";
    });
  }
  function load(wanted) {
    if (!paths[wanted]) return;
    at = wanted;
    const path = paths[at];
    const label = nameOf(path);
    opened(path);
    status.textContent = "";
    noMore();
    media.src = fileUrl(path);
    // Some browsers let a file start later only if it was started once while the press was fresh.
    media.play().catch(() => {});
    media.pause();
    draw();
    onload(path, () => path === paths[at] && start());
    if (!navigator.mediaSession) return;
    // The keys on a keyboard, a headset and a locked phone
    navigator.mediaSession.metadata = new MediaMetadata({ title: label, artist: "SilentFiles" });
    const actions = {
      play: start,
      pause: () => media.pause(),
      previoustrack: () => back.click(),
      nexttrack: () => next.click(),
      seekbackward: () => rewind.click(),
      seekforward: () => forward.click(),
      seekto: ({ seekTime }) => jump(seekTime),
    };
    for (const [action, run] of Object.entries(actions)) {
      try {
        navigator.mediaSession.setActionHandler(action, run);
      } catch {
        // Not every browser knows every action.
      }
    }
  }

  const show = () => {
    if (!media.paused) status.textContent = "";
    if (toggle.title !== (media.paused ? "Play" : "Pause")) swap(toggle, media.paused ? "play" : "pause", media.paused ? "Play" : "Pause");
  };
  for (const type of ["play", "pause"]) media.addEventListener(type, show);
  media.addEventListener("ended", () => (at === paths.length - 1 ? play("autostop") : load(at + 1)));
  for (const type of ["timeupdate", "durationchange", "seeked", "progress"]) media.addEventListener(type, draw);
  media.addEventListener("volumechange", () => {
    volume.value = media.muted ? 0 : media.volume;
    paint(volume, Number(volume.value));
    if (mute.title !== (media.muted ? "Unmute" : "Mute")) swap(mute, media.muted ? "muted" : "volume", media.muted ? "Unmute" : "Mute");
  });
  media.addEventListener("error", async () => {
    if (!media.hasAttribute("src")) return;
    const path = paths[at];
    swap(toggle, "play", "Play");
    // The element does not say why. Asking for the file does.
    const reason = await call("HEAD", fileUrl(path)).then(
      () => `This browser can't play this kind of ${noun}. Download it to open it.`,
      (problem) => (problem.status === 404 ? "This file is no longer here. It may have been moved or deleted." : problem.message),
    );
    if (path !== paths[at]) return;
    status.textContent = reason;
    if (noun === "video") burst("broken");
  });
  seek.addEventListener("input", () => {
    dragging = true;
    // The picture follows the hand as fast as it can be fetched.
    if (noun === "video" && !media.seeking) media.currentTime = Number(seek.value);
    draw();
  });
  seek.addEventListener("change", () => ((dragging = false), jump(Number(seek.value)), play("spot")));
  volume.addEventListener("input", () => setVolume(Number(volume.value)));

  // Phones that leave the volume to their own buttons ignore this.
  media.volume = 0.5;
  volume.hidden = media.volume !== 0.5;
  media.volume = kept().volume ?? 1;
  volume.value = media.volume;
  paint(volume, media.volume);

  return {
    scrub: h("div", { class: "scrub" }, seek, time),
    status,
    keys: h("div", { class: "keys" }, back, rewind, toggle, forward, next),
    extras: h("div", { class: "keys extras" }, pace, mute, volume),
    toggle,
    start,
    mute,
    next,
    back,
    jump: (by) => jump(media.currentTime + by),
    louder: (by) => setVolume((media.muted ? 0 : media.volume) + by),
    path: () => paths[at],
    play(list, wanted) {
      const same = list[wanted] === paths[at] && media.hasAttribute("src") && !media.error;
      paths = [...list];
      if (!same) {
        at = wanted;
        return load(wanted);
      }
      at = wanted;
      noMore();
      start();
    },
    /** Lets go of the file and of the keys of the computer. */
    stop() {
      media.pause();
      media.removeAttribute("src");
      media.load();
      if (navigator.mediaSession) navigator.mediaSession.metadata = null;
    },
  };
}

// Music

let player;

/** Plays the file at `at`; `paths` are the audio files around it, for the keys to the previous and the next one. */
export function playAudio(paths, at) {
  player ??= createPlayer();
  player.play(paths, at);
}
export const stopAudio = () => player?.close();
export const pauseAudio = () => player?.pause();

const ASIDE = "translateX(calc(100% + 3rem))";
function createPlayer() {
  const audio = new Audio();
  hushFor(audio);
  const walkman = createWalkman();
  const name = h("strong");
  const controls = transport(audio, {
    onload(path, start) {
      const label = nameOf(path);
      name.textContent = name.title = label;
      const first = !node.isConnected;
      if (first) document.getElementById("uploads").prepend(node);
      walkman.insert(node, { first, write: () => (walkman.write(path), keychain.write(path)), playKey: controls.toggle.firstChild, started: start });
    },
    ontime: (part) => (walkman.wind(part), keychain.wind(part)),
  });
  const small = iconButton("minus", "Put the player aside", () => setSmall(true), { "data-sound": "none" }); // Its press is part of the sound of putting aside.
  const keychain = createKeychain(() => setSmall(false));
  const node = h(
    "div",
    { class: "player", role: "group", "aria-label": "Cassette player" },
    h("header", {}, h("i", { class: "lamp", "aria-hidden": "true" }), name, small, iconButton("close", "Close the player", () => close(), { "data-sound": "stop" })),
    walkman.bay,
    controls.scrub,
    controls.status,
    controls.keys,
    controls.extras,
  );
  let slide;
  let handled = () => {};
  /** The player goes out at the side and leaves its keychain there; a pull on it brings the player back. */
  function setSmall(on) {
    if (on) hurry();
    const { transform } = getComputedStyle(node);
    slide?.cancel();
    node.toggleAttribute("data-small", on);
    node.inert = on;
    if (on) keychain.hang(node.parentNode);
    else keychain.takeDown();
    (on ? keychain.node : small).focus({ preventScroll: true });
    handled(); // Turned around halfway, the first movement is over.
    handled = play(on ? "stow" : "fetch");
    if (isCalm()) return;
    const from = on && transform === "none" ? "translateX(0)" : transform;
    slide = node.animate(
      { transform: [from, on ? ASIDE : "translateX(0)"], visibility: ["visible", "visible"] },
      on ? { duration: 260, easing: "cubic-bezier(.5, 0, .85, .6)" } : { duration: 380, easing: "cubic-bezier(.16, .84, .3, 1)" },
    );
  }
  /** Ends the scene at once; the music starts now. */
  function hurry() {
    if (!walkman.isBusy()) return;
    walkman.end();
    controls.start();
  }
  // Behind another tab the clock of the page nearly stands still, and the music must not wait for it.
  const hidden = () => document.hidden && hurry();
  document.addEventListener("visibilitychange", hidden);
  function close() {
    document.removeEventListener("visibilitychange", hidden);
    walkman.end();
    walkman.run(false);
    keychain.takeDown();
    controls.stop();
    gone(node, { transform: ["none", "translateY(calc(100% + 3rem))"] }, 240);
    player = undefined;
  }
  const turn = () => {
    const plays = !audio.paused && !audio.error;
    node.toggleAttribute("data-playing", plays);
    walkman.run(plays);
    keychain.run(plays);
    // Whoever presses Play during the scene does not want to wait for it. A file that can't be played has none.
    if (plays || audio.error) walkman.end();
  };
  for (const type of ["play", "pause", "error"]) audio.addEventListener(type, turn);
  // The arrows belong to the sliders here, not to the folder behind.
  node.addEventListener("keydown", (event) => event.key.startsWith("Arrow") && event.stopPropagation());

  return { close, pause: () => (walkman.end(), audio.pause()), play: controls.play };
}

// Video

/** Opens the video at `at` over the whole page. Resolves to the path of the last one seen. */
export function openCinema(paths, at, { download }) {
  return new Promise((resolve) => {
    const video = h("video", { playsinline: true, preload: "auto" });
    hushFor(video);
    const title = h("h2", { id: "cinema" });
    const place = h("p");
    const controls = transport(video, {
      onload(path, start) {
        title.textContent = nameOf(path);
        place.textContent = paths.length > 1 ? `Video ${paths.indexOf(path) + 1} of ${paths.length}` : "";
        video.setAttribute("aria-label", nameOf(path));
        start();
      },
    });
    const isFull = () => document.fullscreenElement === room;
    const whole = iconKey("full", "Full screen", async () => {
      if (isFull()) return document.exitFullscreen();
      if (room.requestFullscreen) return room.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
      video.webkitEnterFullscreen?.(); // iPhones only fill the screen with the video itself.
    });
    controls.extras.append(whole, iconKey("download", "Download", () => download(controls.path())));

    const stage = h("div", { class: "screen" }, video, h("span", { class: "buffering", "aria-hidden": "true" }));
    // A dialog itself may not fill the screen, so everything lies in a room inside it.
    const room = h(
      "div",
      { class: "room", tabindex: "-1" }, // A press on the picture keeps the keyboard here.
      h("header", {}, h("div", {}, title, place), iconKey("close", "Close", () => dialog.close())),
      stage,
      h("footer", {}, controls.scrub, controls.status, h("div", { class: "rows-of-keys" }, controls.keys, controls.extras)),
    );
    const keys = {
      " ": () => controls.toggle.click(),
      k: () => controls.toggle.click(),
      ArrowLeft: () => controls.jump(-SKIP),
      ArrowRight: () => controls.jump(SKIP),
      ArrowUp: () => controls.louder(0.1),
      ArrowDown: () => controls.louder(-0.1),
      m: () => controls.mute.click(),
      f: () => whole.click(),
      n: () => controls.next.click(),
      p: () => controls.back.click(),
    };
    const dialog = h(
      "dialog",
      {
        class: "viewer cinema",
        "aria-labelledby": "cinema",
        onclose() {
          if (isFull()) document.exitFullscreen();
          document.removeEventListener("fullscreenchange", filled);
          clearTimeout(resting);
          const last = controls.path();
          controls.stop();
          gone(dialog, undefined, 180);
          resolve(last);
        },
        onkeydown(event) {
          event.stopPropagation(); // The folder behind has its own keys.
          stir();
          if (event.ctrlKey || event.metaKey || event.altKey) return;
          // A slider keeps its arrows, and Space presses the key that has the focus.
          const { target } = event;
          if (event.key.startsWith("Arrow") && target.matches("input")) return;
          if (event.key === " " && target.closest("button")) return;
          const run = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
          if (!run) return;
          event.preventDefault();
          run();
        },
        onpointermove: () => stir(),
        onpointerdown: () => stir(),
      },
      room,
    );

    // On a full screen the keys leave when nobody moves and the video plays.
    let resting;
    function stir() {
      room.removeAttribute("data-resting");
      clearTimeout(resting);
      resting = setTimeout(() => {
        if (isFull() && !video.paused && !room.querySelector("footer:hover, header:hover")) room.setAttribute("data-resting", "");
      }, 2500);
    }
    const filled = () => (swap(whole, isFull() ? "unfull" : "full", isFull() ? "Leave full screen" : "Full screen"), stir());
    document.addEventListener("fullscreenchange", filled);
    video.addEventListener("play", stir);
    video.addEventListener("pause", stir);

    // The turning reel shows only when the video really waits, and not for the blink between two pictures.
    let waiting;
    const wait = (on) => {
      clearTimeout(waiting);
      if (on) waiting = setTimeout(() => stage.setAttribute("aria-busy", "true"), 250);
      else stage.removeAttribute("aria-busy");
    };
    for (const type of ["loadstart", "waiting"]) video.addEventListener(type, () => wait(true));
    for (const type of ["playing", "canplay", "error", "emptied"]) video.addEventListener(type, () => wait(false));

    let touched = false;
    stage.addEventListener("pointerdown", (event) => (touched = event.pointerType === "touch" && room.hasAttribute("data-resting")), true);
    stage.addEventListener("click", () => {
      // The first touch on a resting screen only brings the keys back.
      if (!touched) controls.toggle.click();
      touched = false;
    });
    stage.addEventListener("dblclick", () => whole.click());

    document.body.append(dialog);
    dialog.showModal();
    controls.toggle.focus();
    controls.play(paths, at);
  });
}
