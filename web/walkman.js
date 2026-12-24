// The cassette player's body and its one big scene: the cassette slides in from the right with the name of the file on
// its label, drops into the player, the door shuts and the play key goes down by itself.
//
// Everything rests in its final place in the style sheet. The scene only plays towards it, so it can end at any moment.
import { BARE, FULL, HUBS, PACK, hubOf, layersOf, lookOf, picture } from "./cassette.js";
import { nameOf } from "./server.js";
import { h, isCalm } from "./dom.js";
import { typeOf } from "./files.js";
import { play } from "./sound.js";
import { ticker } from "./ui.js";

export const OUT = "cubic-bezier(.16, .84, .3, 1)"; // Arrives: fast, then soft.
export const FALL = "cubic-bezier(.5, 0, .85, .6)"; // Has weight: slow, then fast.
export const OPEN = "perspective(56rem) rotateX(-76deg)";
export const SHUT = "perspective(56rem) rotateX(0deg)";

/**
 * How a cassette arrives: in from the right, a moment above the machine, whose upper edge is at `top`, then down into its
 * place. `at` has the times in milliseconds. Returns [frames, options] for the cassette and for its shadow.
 */
export function arrival(cassette, top, at) {
  const seat = cassette.getBoundingClientRect();
  const away = Math.ceil(innerWidth - seat.left + 48);
  // Above the machine when there is room, else as high as the screen allows.
  const above = -Math.round(Math.max(Math.min(seat.bottom - top + 20, seat.top - 12), 24));
  const whole = at.seated - at.in;
  const options = { delay: at.in, duration: whole };
  return [
    [
      [
        { offset: 0, transform: `translate(${away}px, ${above + 14}px) rotate(9deg) scale(1.07)`, easing: OUT },
        { offset: (at.hover - at.in) / whole, transform: `translate(0, ${above}px) rotate(-2.5deg) scale(1.07)`, easing: "ease-in-out" },
        { offset: (at.drop - at.in) / whole, transform: `translate(0, ${above - 5}px) rotate(-1deg) scale(1.07)`, easing: FALL },
        { offset: 1, transform: "translate(0, 0) rotate(0deg) scale(1)" },
      ],
      options,
    ],
    [{ opacity: [1, 1, 0], offset: [0, 0.7, 1] }, { ...options, pseudoElement: "::after" }],
  ];
}

/** How a cassette leaves: up and away to the left. */
export const departure = (from = "translate(0, 0)") => [
  { transform: from, opacity: 1, easing: OUT },
  { offset: 0.6, opacity: 1 },
  { transform: "translate(-5rem, -13rem) rotate(-11deg) scale(1.07)", opacity: 0 },
];

/** A cassette with two packs of tape that wind and two hubs that turn. */
export function createCassette() {
  const title = ticker();
  const kind = h("b");
  const around = `-${FULL} -${FULL} ${FULL * 2} ${FULL * 2}`;
  const packs = HUBS.map(() => picture(PACK, "pack", around));
  const hubs = HUBS.map(() => h("div", { class: "hub" }));
  const tape = h("div", { class: "packs" }, packs);
  const node = h("div", { class: "cassette" }, tape, h("div", { class: "written" }, title, kind), hubs);
  // Tape runs to the right at an even speed, so the emptier a hub, the faster it turns.
  const turns = isCalm() ? [] : hubs.map((hub) => hub.animate({ rotate: ["0deg", "-360deg"] }, { duration: 2600, iterations: Infinity }));
  for (const turn of turns) turn.pause();

  return {
    node,
    write(path) {
      const name = nameOf(path);
      const look = lookOf(path);
      const { back, front } = layersOf(look);
      for (const old of node.querySelectorAll(".under, .over")) old.remove();
      tape.before(picture(back, "under"));
      tape.after(picture(front, "over"));
      for (const hub of hubs) hub.replaceChildren(picture(hubOf(look), "", "-25 -25 50 50"));
      node.toggleAttribute("data-clear", look.clear);
      node.style.setProperty("--round", look.round / 400);
      title.write(name.replace(/(.)\.[^.]+$/, "$1"));
      kind.textContent = typeOf(name).label;
      kind.hidden = !/\w/.test(kind.textContent);
    },
    /** `part` of the tape has gone from the left hub to the right one. What stays the same is the area of both packs. */
    wind(part) {
      [1 - part, part].forEach((amount, i) => {
        const radius = Math.sqrt(BARE ** 2 + amount * (FULL ** 2 - BARE ** 2));
        packs[i].style.transform = `scale(${radius / FULL})`;
        if (turns[i]) turns[i].updatePlaybackRate(FULL / 2 / radius);
      });
    },
    run(on) {
      for (const turn of turns) on ? turn.play() : turn.pause();
    },
  };
}

export function createWalkman() {
  const { node: cassette, write, wind, run: turn } = createCassette();
  const door = h("div", { class: "door-pane" }, h("span", {}, "SilentFiles"));
  const bay = h("div", { class: "bay", "aria-hidden": "true" }, h("div", { class: "drives" }), cassette, door);

  let scene; // What moves now, and what ends it early

  /** Plays one scene. `cues` are [milliseconds, what happens]; the last one ends it. */
  function run(moves, cues, extra) {
    const timers = cues.map(([time, happen]) => setTimeout(happen, time));
    const now = {
      end() {
        if (scene !== now) return;
        scene = undefined;
        for (const timer of timers) clearTimeout(timer);
        for (const move of moves) move.cancel();
        extra?.remove();
      },
    };
    scene = now;
  }

  return {
    bay,
    write,
    wind,
    run: turn,
    isBusy: () => Boolean(scene),
    end: () => scene?.end(),

    /**
     * Puts in the cassette that `write` names, and calls `started` when the play key is down. `write` runs inside, so
     * the old cassette can leave with its old name. `player` is on the page already; `first` when it just came.
     */
    insert(player, { first, write, playKey, started }) {
      // Put aside, without motion and behind another tab there is nothing to see. There it plays at once.
      if (isCalm() || document.hidden || player.hasAttribute("data-small")) {
        scene?.end();
        write();
        return started();
      }
      const moves = [];
      const move = (node, frames, options) => moves.push(node.animate(frames, { fill: "both", ...options }));

      // What a scene in full run looks like right now is where the next one goes on.
      const wasOpen = scene ? getComputedStyle(door).transform : SHUT;
      let leaving;
      if (!first) {
        leaving = cassette.cloneNode(true);
        leaving.classList.add("leaving");
        const from = getComputedStyle(cassette).transform;
        scene?.end();
        bay.insertBefore(leaving, door);
        move(
          leaving,
          departure(from === "none" ? undefined : from),
          { delay: 90, duration: 320 },
        );
      }
      write();

      const { top } = player.getBoundingClientRect();
      const at = first ? { in: 90, hover: 530, drop: 640, seated: 850 } : { in: 190, hover: 570, drop: 640, seated: 840 };
      const [shut, down] = [at.seated + 170, at.seated + 270];
      for (const [frames, options] of arrival(cassette, top, at)) move(cassette, frames, options);

      if (first) {
        move(player, { transform: ["translateY(calc(100% + 3rem))", "none"] }, { duration: 460, easing: OUT });
        move(door, { transform: [OPEN, SHUT] }, { delay: at.seated + 30, duration: shut - at.seated - 30, easing: FALL });
      } else {
        move(
          door,
          [
            { offset: 0, transform: wasOpen, easing: OUT },
            { offset: 150 / shut, transform: OPEN },
            { offset: (at.seated + 30) / shut, transform: OPEN, easing: FALL },
            { offset: 1, transform: SHUT },
          ],
          { duration: shut },
        );
      }
      // The body takes the weight of the cassette, then the clap of the door. `translate` leaves `transform` to the slide.
      const give = (depth) => ({ translate: ["0 0", `0 ${depth}px`, "0 0"] });
      move(player, give(4), { delay: at.seated, duration: 150, easing: "ease-out", fill: "none" });
      move(player, give(2), { delay: shut, duration: 110, easing: "ease-out", fill: "none" });
      move(playKey, { transform: ["none", "translateY(3px)", "translateY(3px)"], offset: [0, 0.6, 1] }, { delay: down - 60, duration: 100 });

      const cues = [
        [at.in, () => play("glide")],
        [at.seated, () => play("seat")],
        [shut, () => play("door")],
        [
          down,
          () => {
            play("roll");
            started();
          },
        ],
        [down + 60, () => scene?.end()],
      ];
      if (!first) cues.unshift([0, () => play("latch")]);
      run(moves, cues, leaving);
    },
  };
}
