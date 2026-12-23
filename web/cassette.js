// A whole compact cassette, drawn in 400 by 254 units, about a quarter of a millimeter each. The name of the file is the seed for its looks: the
// same file always gets the same shell, solid or see-through, and the same label.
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
const SOLID = ["#343a43", "#e6dfcd", "#c4442f", "#1f6d75", "#2f4583", "#d69b22", "#6c417e", "#3c7048", "#e08aa6", "#f2f0ea"];
const CLEAR = ["150, 162, 176", "214, 234, 240", "64, 170, 236", "176, 226, 48", "255, 122, 48", "255, 96, 164", "150, 110, 245", "46, 214, 176"];
const LABELS = ["#ff6b5e", "#ff9f43", "#f6d743", "#8fd46a", "#4cc9b4", "#6fb9f0", "#a78bf0", "#f58ac0"];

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

export function lookOf(name) {
  const roll = dice(name);
  const clear = roll(5) < 2;
  const shell = clear ? CLEAR[roll(CLEAR.length)] : SOLID[roll(SOLID.length)];
  const color = roll(LABELS.length);
  return { clear, shell, pattern: roll(4), color: LABELS[color], second: LABELS[(color + 1 + roll(3)) % LABELS.length] };
}

const box = (x, y, wide, high, r = 0) =>
  `M${x + r} ${y}h${wide - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${high - 2 * r}a${r} ${r} 0 0 1-${r} ${r}h-${wide - 2 * r}a${r} ${r} 0 0 1-${r}-${r}v-${high - 2 * r}a${r} ${r} 0 0 1 ${r}-${r}z`;
const dot = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0-${2 * r} 0z`;
const EDGE = box(2, 2, 396, 250, 13);
/** The window of a solid shell: left, top, width, height. */
export const PANE = [92, 82, 216, 66];
const WINDOW = box(...PANE, 33);
const HEAD = "M70 252 86 199H314L330 252z";
const line = (d, stroke, width) => ({ d, stroke, width });
/** Light from above: a color at height `top` that turns into another one at `bottom`. */
const light = (d, from, to, top = 0, bottom = HIGH) => ({ d, fade: { from, to, top, bottom } });

const PATTERNS = [
  ({ color }) => [{ d: box(25, 70, 350, 88), fill: color }],
  ({ color, second }) => [
    { d: "M25 70H375V178A8 8 0 0 1 367 186H33A8 8 0 0 1 25 178z", fill: color },
    { d: box(25, 158, 350, 8) + box(25, 171, 350, 4), fill: second },
  ],
  ({ color, second }) => [
    { d: "M25 128 160 70H214L25 151zM25 174 268 70H322L52 186H33A8 8 0 0 1 25 178z", fill: color },
    { d: "M106 186 375 71V94L160 186zM214 186 375 117V140L268 186z", fill: second },
  ],
  ({ color, second }) => [
    { d: box(25, 70, 350, 14) + box(25, 146, 350, 14), fill: color },
    { d: box(25, 88, 350, 10) + box(25, 132, 350, 10), fill: second },
    { d: box(25, 164, 350, 6), fill: color },
  ],
];

/** What lies behind the tape and what lies in front of it. A solid shell shows its tape only through the window. */
export function layersOf(look) {
  const { clear, shell, color, pattern } = look;
  const screws = [[16, 16], [384, 16], [16, 238], [384, 238], [200, 222]];
  const label = [
    { d: box(24, 16, 352, clear ? 46 : 171, 7), fill: PAPER, stroke: INK, width: 2.5 },
    ...(clear ? [{ d: box(25.5, 54, 349, 6.5), fill: color }] : [...PATTERNS[pattern](look), line("M70 60H364", "rgba(16, 17, 20, .45)", 1.5)]),
    { d: box(34, 24, 27, 25, 5), fill: color, stroke: INK, width: 2 },
    line("M41.500 44 47.500 29 53.500 44M43.600 39H51.400", INK, 2.6),
  ];
  const body = { d: EDGE, fill: clear ? `rgba(${shell}, .1)` : shell, stroke: INK, width: 4 };
  const relief = [
    light(EDGE, `rgba(255, 255, 255, ${clear ? 0.12 : 0.2})`, `rgba(0, 0, 0, ${clear ? 0.1 : 0.3})`),
    // The bed that the label lies in
    line(box(20, 12, 360, clear ? 54 : 179, 10), "rgba(0, 0, 0, .3)", 2),
    line(`M30 ${clear ? 68 : 193}H370`, "rgba(255, 255, 255, .28)", 1.5),
    // Light on the upper edge, the thick part over the head, and ridges for the fingers
    line("M12 6.500H388", "rgba(255, 255, 255, .5)", 3),
    line("M6.500 14V240M393.500 14V240", "rgba(255, 255, 255, .22)", 3),
    { d: HEAD, fill: clear ? `rgba(${shell}, .38)` : shell, stroke: INK, width: 2.5 },
    light(HEAD, "rgba(255, 255, 255, .22)", "rgba(0, 0, 0, .28)", 199, 252),
    line("M89 202.500H311", "rgba(255, 255, 255, .38)", 2.5),
    line("M34 200v18M42 200v18M50 200v18M58 200v18M66 200v18M334 200v18M342 200v18M350 200v18M358 200v18M366 200v18", "rgba(0, 0, 0, .32)", 3),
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
      { d: EDGE, fill: `rgba(${shell}, .5)` },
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

/** The pack of tape on a hub, `FULL` around the middle. Its fine rings are the turns of the tape. */
export const PACK = [
  { d: dot(0, 0, FULL - 1), fill: "#64371f", stroke: "#2c170c", width: 2 },
  line([74, 68, 63, 57, 52, 46, 40, 35].map((r) => dot(0, 0, r)).join(""), "rgba(255, 206, 165, .13)", 1.4),
  { d: `M0 0-30-73A79 79 0 0 1 6-78.500zM0 0 30 73A79 79 0 0 1-6 78.500z`, fill: "rgba(255, 225, 200, .13)" },
];

/** The wheel in the middle: a white ring with six teeth that point inwards. */
export const HUB = [
  { d: dot(0, 0, 23), fill: PAPER, stroke: INK, width: 2.5 },
  light(dot(0, 0, 22), "rgba(255, 255, 255, 0)", "rgba(0, 0, 0, .2)", -22, 22),
  { d: dot(0, 0, 15.5), fill: "#0b0d10", stroke: "rgba(16, 17, 20, .5)", width: 2 },
  ...[0, 60, 120, 180, 240, 300].map((turn) => ({ d: "M-2.600-16.500h5.200v7.500h-5.200z", fill: PAPER, turn })),
  line("M0-22v3.500", INK, 3),
];

const make = (tag, attributes) => {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
};
let fades = 0;

/** The parts as an SVG element. */
export function picture(parts, name, viewBox = `0 0 ${WIDE} ${HIGH}`) {
  const svg = make("svg", { viewBox, class: name });
  for (const { d, fill = "none", fade, stroke, width, turn } of parts) {
    const path = make("path", { d, fill, "fill-rule": "evenodd" });
    if (fade) {
      const id = `fade-${++fades}`;
      const gradient = make("linearGradient", { id, gradientUnits: "userSpaceOnUse", x1: 0, x2: 0, y1: fade.top, y2: fade.bottom });
      gradient.append(make("stop", { offset: 0, "stop-color": fade.from }), make("stop", { offset: 1, "stop-color": fade.to }));
      svg.append(gradient);
      path.setAttribute("fill", `url(#${id})`);
    }
    if (stroke) path.setAttribute("stroke", stroke), path.setAttribute("stroke-width", width);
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
