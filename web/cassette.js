// A whole compact cassette, drawn in 400 by 254 units, about a quarter of a millimeter each. The path of the file is the seed for its looks:
// the same file always gets the same cassette, and with billions of seeds no other file is likely to get it too.
//
// The parts are plain data, so that the page draws them as SVG and the television draws them with its pen.

const SVG = "http://www.w3.org/2000/svg";
export const [WIDE, HIGH] = [400, 254];
export const HUBS = [140, 260];
export const HUB_Y = 115;
export const FULL = 80; // The largest pack of tape that leaves the other hub free.
export const BARE = 25;

const INK = "#101114";
const PAPER = "#f5f2e9";
/** The same text always gives the same row of numbers. */
function dice(text) {
  let state = 0x811c9dc5;
  for (const char of text) state = Math.imul(state ^ char.codePointAt(0), 0x01000193);
  return (sides) => {
    state = (state + 0x6d2b79f5) | 0;
    let mix = Math.imul(state ^ (state >>> 15), 1 | state);
    mix = (mix + Math.imul(mix ^ (mix >>> 7), 61 | mix)) ^ mix;
    return ((mix ^ (mix >>> 14)) >>> 0) % sides;
  };
}

// Finishes of the plastic: saturation and lightness, each with some play
const SOLID = [[42, 24, 16], [58, 40, 10], [44, 70, 10], [7, 20, 10], [14, 84, 8]];
const CLEAR = [[78, 52, 12], [70, 66, 8], [10, 70, 12]];

export function lookOf(seed) {
  const roll = dice(seed);
  const clear = roll(5) < 2;
  const finishes = clear ? CLEAR : SOLID;
  const [strong, light, play] = finishes[roll(finishes.length)];
  const shell = `${roll(360)} ${strong + roll(16)}% ${light + roll(play)}%`;
  // Label colors are light enough for black print.
  const hue = roll(360);
  const print = (turn) => `hsl(${(hue + turn) % 360} ${66 + roll(24)}% ${70 + roll(8)}%)`;
  return {
    clear,
    tint: (part = 1) => `hsl(${shell} / ${part})`,
    color: print(0),
    second: print(40 + roll(280)),
    pattern: roll(PATTERNS.length),
    /** Six more numbers that every pattern uses in its own way. */
    play: Array.from({ length: 6 }, () => roll(1000) / 1000),
    round: [33, 20, 8][roll(3)],
    screws: roll(4) > 0,
    hub: roll(3) ? PAPER : print(180),
    slots: 4 + roll(5),
  };
}

const box = (x, y, wide, high, r = 0) =>
  `M${x + r} ${y}h${wide - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${high - 2 * r}a${r} ${r} 0 0 1-${r} ${r}h-${wide - 2 * r}a${r} ${r} 0 0 1-${r}-${r}v-${high - 2 * r}a${r} ${r} 0 0 1 ${r}-${r}z`;
const dot = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0-${2 * r} 0z`;
const EDGE = box(2, 2, 396, 250, 13);
/** The window of a solid shell: left, top, width, height. */
export const PANE = [92, 82, 216, 66];
const HEAD = "M70 252 86 199H314L330 252z";
const line = (d, stroke, width) => ({ d, stroke, width });
/** Light from above: a color at height `top` that turns into another one at `bottom`. */
export const light = (d, from, to, top = 0, bottom = HIGH) => ({ d, fade: { from, to, top, bottom } });

const [LEFT, TOP, RIGHT, LOW] = [26, 66, 374, 185];
const bar = (top, high) => box(LEFT, top, RIGHT - LEFT, high);
/** What is printed on the label, below the line for the name. All of it stays inside the label. */
const PATTERNS = [
  // One broad band and a thin one
  ({ color, second, play: [a, b] }) => [{ d: bar(TOP + 2, 62 + a * 30), fill: color }, { d: bar(TOP + 72 + a * 30, 4 + b * 10), fill: second }],
  // Full color with two lines
  ({ color, second, play: [a, b, c] }) => [{ d: bar(TOP, LOW - TOP - 7), fill: color }, { d: bar(152 + a * 6, 4 + b * 5) + bar(168 + a * 2, 2 + c * 4), fill: second }],
  // Slanted stripes
  ({ color, second, play: [a, b, c] }) => {
    const lean = 40 + a * 90;
    const wide = 18 + b * 34;
    const stripe = (x) => {
      const [low, high] = [x, x + lean].map((at) => Math.min(Math.max(at, LEFT), RIGHT - wide));
      return `M${low} ${LOW - 7}L${high} ${TOP}H${high + wide}L${low + wide} ${LOW - 7}z`;
    };
    const from = 30 + c * 90;
    return [{ d: stripe(from) + stripe(from + wide * 3), fill: color }, { d: stripe(from + wide * 1.4) + stripe(from + wide * 4.4), fill: second }];
  },
  // A sunset of bars that get thinner
  ({ color, second, play: [a, b] }) => {
    const count = 4 + Math.round(a * 4);
    const step = (LOW - TOP - 8) / count;
    return Array.from({ length: count }, (_, i) => ({ d: bar(TOP + i * step, Math.max(2, step * (0.95 - (i / count) * (0.4 + b * 0.4)))), fill: i % 2 ? second : color }));
  },
  // A sun behind the window
  ({ color, second, play: [a, b, c] }) => {
    const x = 90 + a * 220;
    const ring = (r) => `M${x - r} 178a${r} ${r} 0 0 1 ${2 * r} 0z`;
    return [{ d: bar(TOP, 112), fill: color }, { d: ring(58 + b * 6), fill: second }, { d: ring(34 + c * 12), fill: PAPER }, { d: ring(14 + b * 10), fill: second }];
  },
  // Dots in a grid
  ({ color, second, play: [a, b] }) => {
    const step = 16 + a * 14;
    const r = step * (0.2 + b * 0.18);
    const dots = [[], []];
    for (let y = TOP + step / 2 + 2, row = 0; y < LOW - r - 6; y += step, row++) {
      for (let x = LEFT + step / 2 + (row % 2 ? step / 2 : 0); x < RIGHT - r; x += step) dots[row % 2].push(dot(x, y, r));
    }
    return [{ d: dots[0].join(""), fill: color }, { d: dots[1].join(""), fill: second }];
  },
  // A zigzag
  ({ color, second, play: [a, b] }) => {
    const step = (RIGHT - LEFT) / (6 + Math.round(a * 8));
    const high = 16 + b * 18;
    const run = (y, thick) => {
      const xs = [];
      for (let x = LEFT, i = 0; x <= RIGHT + 0.1; x += step, i++) xs.push([x, y + (i % 2 ? 0 : high)]);
      return `M${xs.map((at) => at.join(" ")).join("L")}L${xs.reverse().map(([x, at]) => `${x} ${at + thick}`).join("L")}z`;
    };
    return [{ d: run(TOP + 4, 20), fill: color }, { d: run(TOP + 34, 12), fill: second }, { d: run(TOP + 56, 20), fill: color }];
  },
  // Blocks of a skyline
  ({ color, second, play }) => {
    const count = 14;
    const wide = (RIGHT - LEFT) / count;
    const tall = (i) => 26 + 80 * Math.abs(Math.sin((i + 1) * (1 + play[i % 6] * 5)));
    return Array.from({ length: count }, (_, i) => ({ d: box(LEFT + i * wide, LOW - 7 - tall(i), wide - 1.5, tall(i)), fill: i % 3 ? color : second }));
  },
  // Quarters, like a flag
  ({ color, second, play: [a, b] }) => {
    const x = 90 + a * 220;
    const y = 92 + b * 60;
    return [{ d: `M${LEFT} ${TOP}H${x}V${y}H${LEFT}zM${x} ${y}H${RIGHT}V178H${x}z`, fill: color }, { d: `M${x} ${TOP}H${RIGHT}V${y}H${x}zM${LEFT} ${y}H${x}V178H${LEFT}z`, fill: second }];
  },
];

/** What lies behind the tape and what lies in front of it. A solid shell shows its tape only through the window. */
export function layersOf(look) {
  const { clear, tint, color, pattern, round } = look;
  const WINDOW = box(...PANE, round);
  const screws = look.screws ? [[16, 16], [384, 16], [16, 238], [384, 238], [200, 222]] : [[200, 222]];
  const grip = Array.from({ length: look.slots }, (_, i) => `M${33 + i * 8} 202v17M${367 - i * 8} 202v17`).join("");
  const label = [
    { d: box(24, 16, 352, clear ? 46 : 171, 7), fill: PAPER, stroke: INK, width: 2.5 },
    ...(clear ? [{ d: box(25.5, 54, 349, 6.5), fill: color }] : [...PATTERNS[pattern](look), line("M70 60H364", "rgba(16, 17, 20, .45)", 1.5)]),
    { d: box(34, 24, 27, 25, 5), fill: color, stroke: INK, width: 2 },
    line("M41.500 44 47.500 29 53.500 44M43.600 39H51.400", INK, 2.6),
  ];
  const body = { d: EDGE, fill: tint(clear ? 0.1 : 1), stroke: INK, width: 4 };
  const relief = [
    light(EDGE, `rgba(255, 255, 255, ${clear ? 0.12 : 0.2})`, `rgba(0, 0, 0, ${clear ? 0.1 : 0.3})`),
    // The bed that the label lies in
    line(box(20, 12, 360, clear ? 54 : 179, 10), "rgba(0, 0, 0, .3)", 2),
    line(`M30 ${clear ? 68 : 193}H370`, "rgba(255, 255, 255, .28)", 1.5),
    // Light on the upper edge, the thick part over the head, and ridges for the fingers
    line("M12 6.500H388", "rgba(255, 255, 255, .5)", 3),
    line("M6.500 14V240M393.500 14V240", "rgba(255, 255, 255, .22)", 3),
    { d: HEAD, fill: tint(clear ? 0.4 : 1), stroke: INK, width: 2.5 },
    light(HEAD, "rgba(255, 255, 255, .22)", "rgba(0, 0, 0, .28)", 199, 252),
    line("M89 202.500H311", "rgba(255, 255, 255, .38)", 2.5),
    line(grip, "rgba(0, 0, 0, .32)", 3),
    // The holes for the drive, and the openings where the head meets the tape
    { d: dot(112, 230, 7) + dot(288, 230, 7) + box(146, 224, 13, 13, 2) + box(241, 224, 13, 13, 2), fill: "#07080a", stroke: "rgba(255, 255, 255, .28)", width: 1.5 },
    { d: "M98 252v-7h30v7zM180 252v-7h40v7zM272 252v-7h30v7z", fill: "#07080a" },
    line("M99 249.500H127M181 249.500H219M273 249.500H301", "#8a5438", 2.5),
    { d: screws.map(([x, y]) => dot(x, y, 6.5)).join(""), fill: "#c3c7cb", stroke: INK, width: 2 },
    line(screws.map(([x, y]) => `M${x - 3.5} ${y - 2}l7 4M${x + 2} ${y - 3.5}l-4 7`).join(""), INK, 1.6),
  ];
  const glass = [
    light(WINDOW, "rgba(0, 0, 0, .38)", "rgba(0, 0, 0, 0)", 82, 104),
    { d: "M150 83H184L150 147H116zM194 83H202L168 147H160z", fill: "rgba(255, 255, 255, .15)" },
    line("M170 137v8M185 137v8M200 137v8M215 137v8M230 137v8", "rgba(255, 255, 255, .6)", 2),
    line(WINDOW, clear ? "rgba(255, 255, 255, .5)" : INK, clear ? 2 : 4),
  ];
  if (!clear) return { back: [body, ...relief, ...label, light(box(24, 16, 352, 171, 7), "rgba(255, 255, 255, .12)", "rgba(0, 0, 0, .1)", 16, 187), { d: WINDOW, fill: "#272e34" }], front: glass };
  return {
    back: [
      { d: EDGE, fill: "rgba(12, 14, 17, .45)" },
      { d: EDGE, fill: tint(0.55) },
      // The sheet that the packs slide on, and the posts inside the shell
      { d: "M22 74H378V190H330L316 199H84L70 190H22z", fill: "rgba(255, 255, 255, .07)", stroke: "rgba(255, 255, 255, .16)", width: 1.5 },
      { d: dot(28, 82, 4) + dot(372, 82, 4) + dot(200, 182, 4), fill: "rgba(255, 255, 255, .22)" },
      // The tape runs from the full pack around the rollers and along the head.
      line("M138 116 30 226Q32 243 50 243H350Q368 243 370 226L262 116", "#6b3a22", 3),
      { d: dot(38, 226, 9) + dot(362, 226, 9), fill: "#dfe3e6", stroke: INK, width: 2 },
      { d: dot(38, 226, 3) + dot(362, 226, 3), fill: INK },
    ],
    front: [body, ...relief, ...glass, ...label],
  };
}

/** The label before anything is printed on it. It lies over the printed one, so fading it out prints the label. */
export const blankOf = ({ clear, round }) => [
  { d: clear ? box(25.5, 17.5, 349, 43, 6) : box(25.5, 17.5, 349, 168, 6) + box(...PANE, round), fill: PAPER },
  line(clear ? "M36 44H364" : "M36 44H364M36 60H364", "rgba(16, 17, 20, .28)", 1.5),
];

/** The pack of tape on a hub, `FULL` around the middle. Its fine rings are the turns of the tape. */
export const PACK = [
  { d: dot(0, 0, FULL - 1), fill: "#64371f", stroke: "#2c170c", width: 2 },
  line([74, 68, 63, 57, 52, 46, 40, 35].map((r) => dot(0, 0, r)).join(""), "rgba(255, 206, 165, .13)", 1.4),
  { d: `M0 0-30-73A79 79 0 0 1 6-78.500zM0 0 30 73A79 79 0 0 1-6 78.500z`, fill: "rgba(255, 225, 200, .13)" },
];

/** The wheel in the middle: a white ring with six teeth that point inwards. */
export const hubOf = ({ hub }) => [
  { d: dot(0, 0, 23), fill: hub, stroke: INK, width: 2.5 },
  light(dot(0, 0, 22), "rgba(255, 255, 255, 0)", "rgba(0, 0, 0, .2)", -22, 22),
  { d: dot(0, 0, 15.5), fill: "#0b0d10", stroke: "rgba(16, 17, 20, .5)", width: 2 },
  ...[0, 60, 120, 180, 240, 300].map((turn) => ({ d: "M-2.600-16.500h5.200v7.500h-5.200z", fill: hub, turn })),
  line("M0-22v3.500", INK, 3),
];

/** The edge of the cassette as it stands in the rack, 104 by 30: what is printed on it, and the two tabs against recording over it. */
export function edgeOf({ clear, tint, color, second }) {
  const shell = box(1.5, 1.5, 101, 27, 3);
  return [
    { d: shell, fill: clear ? "#1a1d21" : tint() },
    { d: shell, fill: tint(clear ? 0.6 : 1), stroke: INK, width: 2 },
    ...(clear ? [{ d: box(12, 9, 80, 12, 2), fill: "#64371f" }] : [{ d: box(26, 3, 52, 24), fill: color }, { d: box(34, 3, 6, 24) + box(44, 3, 3, 24), fill: second }]),
    light(shell, "rgba(255, 255, 255, .34)", "rgba(0, 0, 0, .34)", 1, 29),
    line("M3 15H101", "rgba(0, 0, 0, .4)", 1.5),
    line("M3 16.500H101", "rgba(255, 255, 255, .24)", 1),
    { d: box(8, 5, 10, 7, 1) + box(86, 5, 10, 7, 1), fill: "#07080a" },
  ];
}

const make = (tag, attributes) => {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
};
let fades = 0;

/** The parts as an SVG element. */
export function picture(parts, name, viewBox = `0 0 ${WIDE} ${HIGH}`) {
  const svg = make("svg", { viewBox, class: name });
  for (const { d, fill = "none", fade, stroke, width, dash, turn } of parts) {
    const path = make("path", { d, fill, "fill-rule": "evenodd" });
    if (fade) {
      const id = `fade-${++fades}`;
      const gradient = make("linearGradient", { id, gradientUnits: "userSpaceOnUse", x1: 0, x2: 0, y1: fade.top, y2: fade.bottom });
      gradient.append(make("stop", { offset: 0, "stop-color": fade.from }), make("stop", { offset: 1, "stop-color": fade.to }));
      svg.append(gradient);
      path.setAttribute("fill", `url(#${id})`);
    }
    if (stroke) path.setAttribute("stroke", stroke), path.setAttribute("stroke-width", width);
    if (dash) path.setAttribute("stroke-dasharray", dash);
    if (turn) path.setAttribute("transform", `rotate(${turn})`);
    svg.append(path);
  }
  return svg;
}

/** The parts with the pen of a canvas. */
export function paint(pen, parts) {
  for (const { d, fill, fade, stroke, width, turn } of parts) {
    const path = new Path2D(d);
    pen.save();
    if (turn) pen.rotate((turn * Math.PI) / 180);
    if (fade) {
      const gradient = pen.createLinearGradient(0, fade.top, 0, fade.bottom);
      gradient.addColorStop(0, fade.from);
      gradient.addColorStop(1, fade.to);
      pen.fillStyle = gradient;
      pen.fill(path, "evenodd");
    }
    if (fill) (pen.fillStyle = fill), pen.fill(path, "evenodd");
    if (stroke) (pen.strokeStyle = stroke), (pen.lineWidth = width), pen.stroke(path);
    pen.restore();
  }
}
