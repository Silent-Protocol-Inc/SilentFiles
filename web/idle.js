// When nobody does anything for a minute, the television shows the logo, and then the desktop of an old computer with the time
// and the date. Any action brings the picture back.
import * as programs from "./programs.js";

const QUIET = 60_000;
const LOGO = 2600; // How long the logo stays before the desktop
const ACTIONS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "dragover", "input"];

/** `may()` says whether the television may rest. `change(picture)` tunes it to a picture, or back when there is no picture. */
export function createIdle({ may, change, update }) {
  let resting = false;
  let started = false; // The desktop is there
  let last = performance.now();
  let timer = setTimeout(look, QUIET);

  async function look() {
    const left = QUIET - (performance.now() - last);
    if (left > 0 || !may()) return void (timer = setTimeout(look, Math.max(left, 1000)));
    resting = true;
    const picture = await programs.logo();
    if (!resting) return;
    change(picture);
    timer = setTimeout(async () => {
      const desktop = await programs.desktop(new Date());
      if (!resting) return;
      change(desktop);
      started = true;
      onTheMinute();
    }, LOGO);
  }
  function onTheMinute() {
    clearTimeout(timer);
    timer = setTimeout(renew, 60_000 - (Date.now() % 60_000) + 20);
  }
  async function renew() {
    const picture = await programs.desktop(new Date());
    if (!resting) return;
    update(picture);
    onTheMinute();
  }
  // A hidden page may sleep through a minute.
  document.addEventListener("visibilitychange", () => document.hidden || !resting || !started || void renew());

  return {
    isResting: () => resting,
    /** Somebody is there. Called for every move of the pointer, so it mostly only notes the time. */
    stir() {
      last = performance.now();
      if (!resting) return;
      resting = started = false;
      clearTimeout(timer);
      timer = setTimeout(look, QUIET);
      change();
    },
  };
}

/** Tells `stir` about everything a person does in this page. */
export function watchActions(stir) {
  for (const type of ACTIONS) addEventListener(type, stir, { capture: true, passive: true });
}
