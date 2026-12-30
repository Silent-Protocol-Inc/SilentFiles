// Every sound of SilentFiles, computed as samples: bodies that are struck, surfaces that rub, motors that turn and the
// electricity of a tube. There are no recordings and no notes. Nothing here touches the page, so it can be measured anywhere.
export const RATE = 32000;
const TURN = 2 * Math.PI;

/** Numbers between 0 and 1 that are the same for the same seed */
function dice(seed) {
  let state = (seed * 2654435761) >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

/**
 * What a struck body does: the lowest pitch, then its modes as [ratio, seconds to fade to a third, strength], and the click
 * of the contact as [seconds, brightness in hertz, strength]. The ratios are uneven, so none of them rings like a note.
 */
const BODIES = {
  cap: { pitch: 430, modes: [[1, 0.012, 1], [1.62, 0.009, 0.65], [2.71, 0.006, 0.4], [4.3, 0.004, 0.22]], contact: [0.0022, 3800, 0.9] },
  shell: { pitch: 290, modes: [[1, 0.021, 1], [1.48, 0.018, 0.75], [2.31, 0.012, 0.5], [3.43, 0.008, 0.3], [5.12, 0.005, 0.16]], contact: [0.003, 3200, 0.8] },
  cartridge: { pitch: 118, modes: [[1, 0.05, 1], [1.56, 0.042, 0.8], [2.21, 0.03, 0.6], [3.08, 0.02, 0.42], [4.73, 0.011, 0.24], [7.1, 0.006, 0.12]], contact: [0.005, 2300, 0.7] },
  case: { pitch: 84, modes: [[1, 0.075, 1], [1.73, 0.05, 0.5], [2.94, 0.03, 0.3], [4.41, 0.018, 0.17]], contact: [0.004, 1500, 0.45] },
  steel: { pitch: 1080, modes: [[1, 0.02, 0.7], [2.32, 0.016, 0.5], [3.87, 0.011, 0.3], [5.6, 0.007, 0.16]], contact: [0.0016, 5200, 0.8] },
  relay: { pitch: 1420, modes: [[1, 0.007, 0.9], [1.87, 0.005, 0.6], [3.05, 0.0035, 0.3]], contact: [0.0012, 4600, 1] },
  spring: { pitch: 610, modes: [[1, 0.034, 0.4], [2.07, 0.04, 0.42], [3.19, 0.032, 0.3], [4.47, 0.02, 0.16]], contact: [0.001, 3600, 0.35] },
  chain: { pitch: 2050, modes: [[1, 0.014, 0.5], [1.47, 0.011, 0.5], [2.23, 0.008, 0.3], [3.1, 0.005, 0.15]], contact: [0.0014, 4800, 0.7] },
  magnet: { pitch: 52, modes: [[1, 0.09, 1], [1.96, 0.055, 0.45], [3.3, 0.025, 0.15]], contact: [0.006, 500, 0.3] },
};

/** A band of noise. `at(frequency)` moves it; every call of `next` is one sample. */
function band(random, width) {
  let low = 0, mid = 0, pull = 0;
  const damp = 1 / width;
  return {
    at: (frequency) => (pull = 2 * Math.sin((Math.PI * Math.min(frequency, RATE / 6.5)) / RATE)),
    next() {
      low += pull * mid;
      mid += pull * (random() * 2 - 1 - low - damp * mid);
      return mid * damp;
    },
  };
}

/** Slow random movement between 0 and 1, `speed` times a second: the grip of one surface on another is never even. */
function wander(random, speed) {
  let from = random(), to = random(), way = 0;
  return () => {
    way += speed / RATE;
    if (way >= 1) (way -= 1), (from = to), (to = random());
    return from + (to - from) * way * way * (3 - 2 * way);
  };
}

const mix = (from, to, part) => from + (to - from) * part;
const slide = (from, to, part) => from * (to / from) ** part;

/** An empty length of tape to put events on. All times are in seconds. */
function tape(length, seed) {
  const random = dice(seed);
  const samples = new Float32Array(Math.ceil(length * RATE));
  // No two hits of a hand or a machine are the same.
  const about = (value, part) => value * (1 + (random() * 2 - 1) * part);
  const span = (at, long) => [Math.max(0, Math.round(at * RATE)), Math.min(samples.length, Math.round((at + long) * RATE))];

  return {
    samples,
    random,
    /** Something hits a body. `size` above 1 is larger and deeper, `hard` above 1 brings out the upper modes. */
    strike(at, name, level, { size = 1, hard = 1 } = {}) {
      const { pitch, modes, contact } = BODIES[name];
      const [first] = span(at + random() * 0.0012, 0);
      const strength = about(level, 0.1);
      const base = about(pitch / size, 0.03);
      modes.forEach(([ratio, fade, part], i) => {
        const frequency = base * about(ratio, 0.012);
        if (frequency > RATE * 0.36) return;
        const last = Math.min(samples.length, first + Math.round(fade * size * 7 * RATE));
        const step = (TURN * frequency) / RATE;
        const [turn, grow, keep] = [Math.cos(step), Math.sin(step), Math.exp(-1 / (fade * size * RATE))];
        let x = 0, y = strength * part * hard ** i * 0.5;
        for (let n = first; n < last; n++) {
          samples[n] += x * Math.min(1, (n - first) / 9);
          [x, y] = [(x * turn + y * grow) * keep, (y * turn - x * grow) * keep];
        }
      });
      const [long, bright, part] = contact;
      const smooth = 1 - Math.exp((-TURN * bright * Math.min(hard, 1.4)) / RATE);
      const last = Math.min(samples.length, first + Math.round(long * 8 * RATE));
      let held = 0;
      for (let n = first; n < last; n++) {
        held += smooth * (random() * 2 - 1 - held);
        samples[n] += held * strength * part * Math.exp(-(n - first) / (long * RATE)) * Math.min(1, (n - first) / 6);
      }
    },
    /** One surface slides over another: `from` and `to` are the brightness, `grip` how coarse, `peak` where it is loudest. */
    rub(at, length, { from, to = from, level, grip = 130, peak = 0.4, width = 1.1 }) {
      const [first, last] = span(at, length);
      const noise = band(random, width);
      const hold = wander(random, grip);
      const press = wander(random, 11);
      for (let n = first; n < last; n++) {
        const part = (n - first) / (last - first);
        if (!((n - first) % 16)) noise.at(slide(from, to, part));
        const shape = part < peak ? Math.sin((part / peak) * (Math.PI / 2)) : Math.cos(((part - peak) / (1 - peak)) * (Math.PI / 2));
        samples[n] += noise.next() * level * 2.4 * shape * (0.25 + hold() ** 2) * (0.6 + press() * 0.6);
      }
    },
    /**
     * A motor with a gear: `speed` is turns a second, from start to end. The gear grinds `teeth` times a turn, the axle is
     * never quite round, and the bearing hisses once around.
     */
    motor(at, length, { speed, teeth = 9, level, rough = 1, edge = 0.06, tone = 1 }) {
      const [first, last] = span(at, length);
      const noise = band(random, 1.5);
      const drift = wander(random, 5);
      const [from, to] = [].concat(speed, speed);
      let phase = random() * TURN;
      let soft = 0;
      for (let n = first; n < last; n++) {
        const part = (n - first) / (last - first);
        const now = mix(from, to, part * part * (3 - 2 * part)) * (0.985 + drift() * 0.03);
        phase += (TURN * now) / RATE;
        if (!((n - first) % 32)) noise.at(240 + now * 10);
        const gear = Math.sin(phase * teeth + 0.5 * Math.sin(phase)) + 0.4 * Math.sin(phase * teeth * 2.01 + 1) + 0.2 * Math.sin(phase * (teeth * 3 + 1));
        soft += 0.12 * (gear * (0.72 + 0.28 * Math.sin(phase)) - soft);
        const hiss = noise.next() * (0.6 + 0.4 * Math.sin(phase * 2 + 0.7)) * rough * 1.6;
        const ends = Math.min(1, (n - first) / (edge * RATE + 1e-9), (last - n) / (edge * RATE + 1e-9));
        samples[n] += (soft * tone * 0.5 + Math.sin(phase * 2) * 0.22 * tone + hiss) * level * ends * (0.4 + 0.6 * Math.min(1, now / 24));
      }
    },
    /** The mains in a coil: uneven harmonics of 50 hertz, `level` from start to end, that waver by `shake`. */
    mains(at, length, { level, bright = 1, shake = 0, edge = 0.01 }) {
      const [first, last] = span(at, length);
      const [from, to] = [].concat(level, level);
      const uneven = wander(random, 24);
      for (let n = first; n < last; n++) {
        const part = (n - first) / (last - first);
        const phase = (TURN * 50 * n) / RATE;
        const wave = Math.sin(phase) * 0.55 + Math.sin(phase * 2 + 0.4) + bright * (0.38 * Math.sin(phase * 4 + 1.1) + 0.24 * Math.sin(phase * 6 + 2) + 0.12 * Math.sin(phase * 10));
        const ends = Math.min(1, (n - first) / (edge * RATE + 1e-9), (last - n) / (edge * RATE + 1e-9));
        samples[n] += wave * 0.45 * mix(from, to, part) * ends * (1 - shake + shake * 2 * uneven());
      }
    },
    /** Snow of an empty channel: noise between two brightnesses that crackles unevenly, `level` from start to end. */
    snow(at, length, { level, low = 800, high = 3000, crackle = 60, edge = 0.004 }) {
      const [first, last] = span(at, length);
      const [from, to] = [].concat(level, level);
      const uneven = wander(random, crackle);
      const [open, cut] = [high, low].map((frequency) => 1 - Math.exp((-TURN * frequency) / RATE));
      let bright = 0, dull = 0, soft = 0;
      for (let n = first; n < last; n++) {
        bright += open * (random() * 2 - 1 - bright);
        soft += open * (bright - soft);
        dull += cut * (soft - dull);
        const ends = Math.min(1, (n - first) / (edge * RATE + 1e-9), (last - n) / (edge * RATE + 1e-9));
        samples[n] += (soft - dull) * 1.5 * mix(from, to, (n - first) / (last - first)) * ends * (0.45 + 0.75 * uneven());
      }
    },
    /**
     * The picture tears and finds its place: a band of noise that sinks as the tube takes hold, chopped by the field of the
     * picture (`buzz`) and full of small holes, `holes` a second. It dies away as fast as the tearing on the glass.
     */
    burst(at, length, { level, from = 2400, to = 1100, buzz = 0.4, holes = 26, fall = 1.6, width = 0.8 }) {
      const [first, last] = span(at, length);
      const noise = band(random, width);
      const [grip, hole, drift] = [wander(random, 85), wander(random, holes), wander(random, 14)];
      const field = (48 + random() * 5) / RATE;
      const [high, low] = [about(from, 0.18), about(to, 0.14)];
      const cut = 1 - Math.exp((-TURN * 2600) / RATE); // The sound of a set has no sharp top.
      let line = random(), soft = 0, softer = 0;
      for (let n = first; n < last; n++) {
        const part = (n - first) / (last - first);
        if (!((n - first) % 16)) noise.at(slide(high, low, part) * (0.8 + drift() * 0.4));
        line = (line + field) % 1;
        const open = Math.min(1, 0.12 + hole() * 2.6);
        const shape = Math.min(1, (n - first) / 90) * (1 - part) ** fall;
        soft += cut * (noise.next() - soft);
        softer += cut * (soft - softer);
        samples[n] += softer * 3.4 * level * shape * (1 - buzz * line) * open * (0.45 + 0.7 * grip());
      }
    },
    /** Charge that builds up or drains: a dull swell that moves from one pitch to another, never clean. */
    charge(at, length, { from, to, level, peak = 0.5 }) {
      const [first, last] = span(at, length);
      const uneven = wander(random, 38);
      let phase = 0;
      for (let n = first; n < last; n++) {
        const part = (n - first) / (last - first);
        phase += (TURN * slide(from, to, part) * (0.99 + uneven() * 0.02)) / RATE;
        const shape = part < peak ? (part / peak) ** 1.6 : (1 - (part - peak) / (1 - peak)) ** 1.8;
        samples[n] += (Math.sin(phase) + 0.3 * Math.sin(phase * 2.02 + 1) + 0.1 * Math.sin(phase * 3.01)) * 0.6 * level * shape * (0.8 + 0.3 * uneven());
      }
    },
  };
}

// The sounds. `peak` is how loud the largest sample is, `takes` how many versions there are, `loop` marks what runs on.
// Times inside the scenes match the pictures in door.js, walkman.js and deck.js.
const SOUNDS = {
  // Keys and choices
  over: { length: 0.03, peak: 0.03, takes: 3, make: (t) => t.strike(0, "relay", 0.5, { hard: 0.5 }) },
  key: {
    length: 0.08, peak: 0.24, takes: 5,
    make(t) {
      t.strike(0, "cap", 0.8);
      t.strike(0.004, "shell", 0.3, { size: 0.8, hard: 0.6 });
      t.strike(0.046, "cap", 0.13, { size: 0.86, hard: 0.7 }); // The key comes back up.
    },
  },
  confirm: {
    length: 0.12, peak: 0.32, takes: 4,
    make(t) {
      t.strike(0, "cap", 0.7, { size: 1.25 });
      t.strike(0.005, "case", 0.75, { size: 0.8 });
      t.strike(0.021, "steel", 0.16, { hard: 0.8 });
      t.strike(0.075, "cap", 0.12, { hard: 0.6 });
    },
  },
  back: {
    length: 0.13, peak: 0.2, takes: 3,
    make(t) {
      t.strike(0, "cap", 0.45, { size: 0.9, hard: 0.7 });
      t.strike(0.012, "spring", 0.3, { hard: 0.8 });
      t.strike(0.044, "shell", 0.28, { hard: 0.6 });
    },
  },
  on: {
    length: 0.08, peak: 0.24, takes: 3,
    make(t) {
      t.rub(0, 0.012, { from: 1500, to: 2400, level: 0.2 });
      t.strike(0.011, "steel", 0.4, { size: 1.5, hard: 0.8 });
      t.strike(0.012, "cap", 0.6);
    },
  },
  off: {
    length: 0.09, peak: 0.2, takes: 3,
    make(t) {
      t.strike(0, "steel", 0.2, { size: 1.8, hard: 0.6 });
      t.strike(0.009, "cap", 0.6, { size: 1.35, hard: 0.7 });
    },
  },
  tick: { length: 0.05, peak: 0.17, takes: 4, make: (t) => (t.strike(0, "relay", 0.5, { size: 1.5 }), t.strike(0.003, "cap", 0.35, { size: 0.8 })) },
  detent: {
    length: 0.06, peak: 0.18, takes: 5,
    make(t) {
      t.strike(0, "steel", 0.24, { size: 1.35, hard: 0.7 });
      t.strike(0.004, "shell", 0.45, { size: 0.75, hard: 0.8 });
    },
  },
  turn: { length: 0.03, peak: 0.07, takes: 5, make: (t) => t.strike(0, "relay", 0.5, { size: 1.7, hard: 0.7 }) },
  pick: { length: 0.05, peak: 0.12, takes: 4, make: (t) => (t.strike(0, "cap", 0.45, { size: 0.75, hard: 0.7 }), t.rub(0.004, 0.02, { from: 2400, to: 1600, level: 0.08 })) },
  open: {
    length: 0.17, peak: 0.22, takes: 3,
    make(t) {
      t.strike(0, "steel", 0.22, { size: 1.3 });
      t.rub(0.012, 0.085, { from: 700, to: 1500, level: 0.22, grip: 90 });
      t.strike(0.09, "shell", 0.6, { size: 1.35, hard: 0.7 });
    },
  },
  menu: { length: 0.08, peak: 0.12, takes: 3, make: (t) => (t.strike(0, "relay", 0.4, { size: 1.4 }), t.strike(0.014, "shell", 0.35, { size: 0.9, hard: 0.6 })) },
  shut: { length: 0.08, peak: 0.1, takes: 3, make: (t) => (t.strike(0, "shell", 0.35, { hard: 0.5 }), t.strike(0.011, "relay", 0.22, { size: 1.8, hard: 0.6 })) },
  grab: { length: 0.09, peak: 0.13, takes: 2, make: (t) => (t.rub(0, 0.03, { from: 900, to: 1700, level: 0.2 }), t.strike(0.026, "steel", 0.22, { size: 1.6, hard: 0.6 }), t.strike(0.028, "shell", 0.3, { hard: 0.6 })) },
  drop: { length: 0.16, peak: 0.27, takes: 2, make: (t) => (t.strike(0, "shell", 0.7, { size: 1.3 }), t.strike(0.003, "case", 0.6, { size: 0.8 }), t.strike(0.038, "shell", 0.16)) },
  reject: { length: 0.18, peak: 0.18, takes: 2, make: (t) => (t.strike(0, "case", 0.45), t.strike(0.002, "shell", 0.4, { size: 1.3 }), t.strike(0.055, "shell", 0.4, { size: 1.4, hard: 0.7 }), t.rub(0.06, 0.08, { from: 900, to: 450, level: 0.14 })) },
  done: { length: 0.17, peak: 0.2, takes: 3, make: (t) => (t.strike(0, "relay", 0.3, { size: 1.4 }), t.strike(0.045, "steel", 0.28, { size: 1.5, hard: 0.7 }), t.strike(0.047, "shell", 0.6, { size: 1.25 })) },
  error: {
    length: 0.32, peak: 0.2, takes: 2,
    make(t) {
      t.strike(0, "relay", 0.35, { size: 1.6 });
      t.mains(0.008, 0.2, { level: [0.4, 0.1], bright: 2.6, shake: 0.6 });
      t.snow(0.008, 0.14, { level: [0.4, 0.05], low: 500, high: 2200, crackle: 45 });
      t.strike(0.21, "case", 0.45, { size: 0.9, hard: 0.6 });
    },
  },

  // The rack and the chain
  pull: { length: 0.2, peak: 0.19, takes: 4, make: (t) => (t.rub(0, 0.15, { from: 700, to: 1900, level: 0.3, grip: 85, peak: 0.6 }), t.strike(0.128, "shell", 0.45, { hard: 0.8 })) },
  push: { length: 0.17, peak: 0.16, takes: 4, make: (t) => (t.rub(0, 0.11, { from: 1500, to: 620, level: 0.24, grip: 85, peak: 0.3 }), t.strike(0.098, "shell", 0.5, { size: 1.25, hard: 0.6 })) },
  slot: { length: 0.05, peak: 0.12, takes: 6, make: (t) => t.strike(0, "shell", 0.5, { size: 0.8 + t.random() * 0.25, hard: 0.8 }) },
  /** Pressed on the rack: light and dry, no spring and no steel */
  take: { length: 0.13, peak: 0.17, takes: 4, make: (t) => (t.strike(0, "shell", 0.5, { size: 0.75 }), t.rub(0.004, 0.075, { from: 1100, to: 2000, level: 0.2, grip: 100, peak: 0.5 }), t.strike(0.07, "shell", 0.2, { size: 0.9, hard: 0.8 })) },
  /** It is given a slot of its own */
  rackSeat: { length: 0.11, peak: 0.16, takes: 3, make: (t) => (t.strike(0, "shell", 0.5, { size: 0.85 }), t.strike(0.024, "shell", 0.3, { size: 1.05, hard: 0.7 })) },
  /** The strap gives, the ring takes the weight, the links fall into line one by one, the small cassette comes last. */
  charmIn: {
    length: 0.5, peak: 0.085, takes: 3,
    make(t) {
      t.rub(0, 0.17, { from: 950, to: 480, level: 0.12, grip: 34, width: 0.6 });
      t.strike(0.085, "chain", 0.42, { size: 1.5, hard: 0.7 });
      let at = 0.12;
      for (const level of [0.3, 0.2, 0.26, 0.12]) t.strike((at += 0.018 + t.random() * 0.045), "chain", level, { size: 0.9 + t.random() * 0.4 });
      t.strike(0.24, "shell", 0.34, { size: 0.6, hard: 0.7 });
      t.strike(0.31, "chain", 0.08);
    },
  },
  /** The charm turns around at the end of a swing: cloth, a link that falls over, the small cassette. keychain.js plays it at each turn. */
  charmSwing: {
    length: 0.16, peak: 0.055, takes: 5,
    make(t) {
      t.rub(0, 0.07, { from: 700, to: 460, level: 0.05, grip: 30, width: 0.6 });
      t.strike(0.02, "chain", 0.4, { size: 1.1 + t.random() * 0.4, hard: 0.8 });
      t.strike(0.034 + t.random() * 0.03, "chain", 0.24, { size: 0.9 + t.random() * 0.3 });
      t.strike(0.05, "shell", 0.2, { size: 0.6, hard: 0.6 });
    },
  },
  charm: { length: 0.2, peak: 0.11, takes: 4, make: (t) => (t.strike(0, "shell", 0.4, { size: 0.6, hard: 0.8 }), t.rub(0.004, 0.06, { from: 800, to: 500, level: 0.08, grip: 34, width: 0.6 }), t.strike(0.022, "chain", 0.3, { size: 1.3 }), t.strike(0.05 + t.random() * 0.02, "chain", 0.14), t.strike(0.09 + t.random() * 0.03, "chain", 0.07)) },

  // The cassette player and the tape deck. Small, tight, dry.
  glide: { length: 0.36, peak: 0.055, takes: 3, make: (t) => t.rub(0, 0.35, { from: 380, to: 900, level: 0.3, grip: 26, peak: 0.55, width: 0.7 }) },
  seat: {
    length: 0.16, peak: 0.3, takes: 4,
    make(t) {
      t.strike(0, "shell", 0.75);
      t.rub(0.002, 0.03, { from: 2100, to: 1200, level: 0.2 });
      t.strike(0.024, "shell", 0.45, { size: 1.3, hard: 0.7 });
      t.strike(0.05, "spring", 0.12);
    },
  },
  door: {
    length: 0.16, peak: 0.32, takes: 3,
    make(t) {
      t.strike(0, "shell", 0.8, { size: 1.45 });
      t.strike(0.002, "case", 0.4, { size: 0.7 });
      t.strike(0.016, "steel", 0.34);
      t.strike(0.042, "shell", 0.12);
    },
  },
  /** The door springs open until 0.15, and the old cassette leaves the hubs at 0.09. */
  latch: { length: 0.26, peak: 0.25, takes: 3, make: (t) => (t.strike(0, "steel", 0.45), t.strike(0.005, "spring", 0.36), t.strike(0.088, "shell", 0.26, { hard: 0.8 }), t.rub(0.09, 0.09, { from: 1000, to: 1800, level: 0.16, grip: 95, peak: 0.3 }), t.strike(0.148, "shell", 0.4, { size: 1.35, hard: 0.6 })) },
  /** The last 40 ms of its fall the cassette runs along the sides of the bay, then it lands: one edge, the other, the hubs. */
  dock: {
    length: 0.21, peak: 0.32, takes: 4,
    make(t) {
      t.rub(0, 0.045, { from: 1100, to: 2100, level: 0.2, grip: 110, peak: 0.8 });
      t.strike(0.04, "shell", 0.8);
      t.strike(0.042, "case", 0.22, { size: 0.7 });
      t.strike(0.061, "shell", 0.45, { size: 1.25, hard: 0.7 });
      t.strike(0.088, "steel", 0.13, { size: 1.3 });
      t.strike(0.09, "spring", 0.1);
    },
  },
  /** A key of the player: thin plastic on a spring */
  walkey: { length: 0.1, peak: 0.21, takes: 5, make: (t) => (t.strike(0, "cap", 0.6, { size: 1.1 }), t.strike(0.005, "shell", 0.3, { size: 0.7, hard: 0.8 }), t.strike(0.007, "spring", 0.16), t.strike(0.056, "cap", 0.12, { size: 0.9, hard: 0.7 })) },
  mute: { length: 0.07, peak: 0.12, takes: 2, make: (t) => (t.strike(0, "relay", 0.3, { size: 2, hard: 0.7 }), t.strike(0.003, "cap", 0.25, { size: 1.2, hard: 0.5 })) },
  unmute: { length: 0.07, peak: 0.13, takes: 2, make: (t) => (t.strike(0, "cap", 0.25, { hard: 0.6 }), t.strike(0.012, "relay", 0.4, { size: 1.4 })) },
  /** The tape stops at another place */
  spot: { length: 0.12, peak: 0.13, takes: 3, make: (t) => (t.rub(0, 0.05, { from: 900, to: 1700, level: 0.14, grip: 120 }), t.strike(0.046, "cap", 0.35), t.strike(0.05, "steel", 0.12, { size: 1.5, hard: 0.7 })) },
  /** The player is taken in the hand and put aside. It touches nothing on its way, so there is only the hand on its shell. */
  stow: { length: 0.28, peak: 0.12, takes: 2, make: (t) => (t.strike(0, "cap", 0.4, { size: 1.1 }), t.strike(0.022, "shell", 0.24, { size: 1.5, hard: 0.5 }), t.rub(0.03, 0.22, { from: 340, to: 620, level: 0.12, grip: 20, peak: 0.75, width: 0.6 })) },
  fetch: { length: 0.42, peak: 0.1, takes: 2, make: (t) => (t.rub(0, 0.3, { from: 620, to: 320, level: 0.13, grip: 20, peak: 0.15, width: 0.6 }), t.strike(0.3, "shell", 0.24, { size: 1.5, hard: 0.5 }), t.strike(0.312, "case", 0.12, { size: 0.7, hard: 0.5 })) },
  load: { length: 0.2, peak: 0.3, takes: 3, make: (t) => (t.strike(0, "shell", 0.6), t.strike(0.05, "steel", 0.3), t.strike(0.053, "shell", 0.65, { size: 1.5 })) },
  roll: { length: 0.42, peak: 0.34, takes: 2, make: (t) => (clunk(t, 0, 1), t.strike(0.03, "steel", 0.22, { size: 1.4 }), t.motor(0.035, 0.34, { speed: [6, 26], level: 0.13, edge: 0.05 }), t.strike(0.085, "shell", 0.15)) },
  pause: { length: 0.16, peak: 0.22, takes: 3, make: (t) => (t.strike(0, "cap", 0.55, { size: 1.3 }), t.strike(0.018, "steel", 0.2, { size: 1.6, hard: 0.6 }), t.motor(0.004, 0.12, { speed: [24, 5], level: 0.1, edge: 0.03 })) },
  resume: { length: 0.26, peak: 0.24, takes: 3, make: (t) => (t.strike(0, "cap", 0.6, { size: 1.3 }), t.strike(0.014, "steel", 0.22, { size: 1.4 }), t.motor(0.016, 0.2, { speed: [8, 26], level: 0.11, edge: 0.04 })) },
  stop: { length: 0.2, peak: 0.28, takes: 3, make: (t) => (clunk(t, 0, 0.8), t.strike(0.016, "spring", 0.34), t.strike(0.07, "cap", 0.2)) },
  wind: { length: 0.34, peak: 0.22, takes: 2, make: (t) => (t.strike(0, "cap", 0.55, { size: 1.2 }), t.motor(0.012, 0.27, { speed: [18, 52], teeth: 7, level: 0.16, rough: 1.5, edge: 0.04 }), t.rub(0.02, 0.26, { from: 1300, to: 2500, level: 0.1, grip: 190, peak: 0.7 }), t.strike(0.275, "shell", 0.25)) },
  rewind: { length: 0.36, peak: 0.22, takes: 2, make: (t) => (t.strike(0, "cap", 0.55, { size: 1.35 }), t.motor(0.012, 0.29, { speed: [54, 22], teeth: 11, level: 0.16, rough: 1.8, edge: 0.04 }), t.rub(0.02, 0.28, { from: 2300, to: 1000, level: 0.12, grip: 260, peak: 0.25 }), t.strike(0.3, "shell", 0.28, { size: 1.2 })) },
  change: { length: 0.34, peak: 0.26, takes: 2, make: (t) => (t.strike(0, "cap", 0.5, { size: 1.2 }), t.strike(0.02, "spring", 0.2), t.motor(0.03, 0.2, { speed: [12, 30], level: 0.11, edge: 0.04 }), t.strike(0.21, "steel", 0.25, { size: 1.4 }), t.strike(0.213, "shell", 0.5, { size: 1.2 })) },
  autostop: { length: 0.36, peak: 0.32, takes: 2, make: (t) => (t.motor(0, 0.2, { speed: [24, 7], level: 0.09, edge: 0.03 }), t.strike(0.15, "spring", 0.22), clunk(t, 0.162, 1), t.strike(0.24, "cap", 0.18)) },

  // The video recorder. Large, heavy, slow.
  // The computing terminal: rubber feet and a steel frame, a stepping motor behind a drive, thin plastic with a steel shutter.
  diskOut: {
    length: 0.3, peak: 0.17, takes: 3,
    make(t) {
      t.strike(0, "shell", 0.35, { size: 0.7, hard: 1.1 });
      t.rub(0.006, 0.12, { from: 1500, to: 2500, level: 0.22, grip: 150, peak: 0.4 });
      t.strike(0.15, "steel", 0.16, { size: 1.9, hard: 0.7 }); // The shutter rattles once.
      t.strike(0.176, "shell", 0.12, { size: 0.65 });
    },
  },
  archiveAway: {
    length: 0.42, peak: 0.2, takes: 2,
    make(t) {
      t.strike(0, "case", 0.4, { size: 1.3, hard: 0.5 });
      t.rub(0.01, 0.34, { from: 210, to: 520, level: 0.36, grip: 30, peak: 0.6, width: 0.8 });
      t.strike(0.05, "steel", 0.08, { size: 1.2, hard: 0.5 });
    },
  },
  archiveBack: {
    length: 0.5, peak: 0.22, takes: 2,
    make(t) {
      t.rub(0, 0.33, { from: 480, to: 190, level: 0.42, grip: 30, peak: 0.25, width: 0.8 });
      t.strike(0.33, "case", 0.55, { size: 1.35, hard: 0.5 });
      t.strike(0.345, "shell", 0.3, { size: 1.2, hard: 0.7 });
      t.strike(0.35, "steel", 0.12, { size: 1.1, hard: 0.5 });
    },
  },
  pcIn: {
    length: 0.6, peak: 0.25, takes: 2,
    make(t) {
      t.rub(0, 0.38, { from: 440, to: 170, level: 0.34, grip: 28, peak: 0.25, width: 0.8 });
      t.strike(0.372, "case", 0.85, { size: 1.45, hard: 0.5 });
      t.strike(0.384, "shell", 0.24, { size: 1.6, hard: 0.6 });
      t.strike(0.45, "case", 0.22, { size: 1.3, hard: 0.4 });
    },
  },
  diskIn: {
    length: 0.42, peak: 0.36, takes: 3,
    make(t) {
      t.strike(0.018, "shell", 0.26, { size: 0.7, hard: 1 }); // The edge finds the slot.
      t.rub(0.03, 0.14, { from: 1200, to: 700, level: 0.28, grip: 110, peak: 0.7 });
      t.strike(0.12, "steel", 0.2, { size: 1.7 }); // The shutter is pushed open.
      t.strike(0.188, "spring", 0.32, { size: 1.1 });
      t.strike(0.2, "case", 0.75, { size: 0.85 }); // It drops onto the spindle.
      t.strike(0.206, "steel", 0.4, { size: 1.15 });
    },
  },
  screenOn: { length: 0.2, peak: 0.13, takes: 2, make: (t) => (t.strike(0, "relay", 0.6, { size: 1.1 }), t.mains(0.008, 0.18, { level: [0.16, 0], bright: 0.6 })) },
  diskRead: { length: 0.46, peak: 0.15, takes: 4, make: (t) => heads(t, [0.03, 0.05, 0.085, 0.16, 0.18, 0.2, 0.3], 1) },
  diskWrite: { length: 0.4, peak: 0.17, takes: 4, make: (t) => heads(t, [0.02, 0.075, 0.13, 0.185, 0.24], 1.2) },
  diskSaved: { length: 0.16, peak: 0.2, takes: 3, make: (t) => (t.strike(0, "relay", 0.45, { size: 1.2 }), t.strike(0.05, "steel", 0.26, { size: 1.4, hard: 0.7 }), t.strike(0.053, "shell", 0.55, { size: 1.15 })) },
  diskFailed: {
    length: 0.42, peak: 0.22, takes: 2,
    make(t) {
      for (const at of [0, 0.1, 0.2]) t.strike(at, "relay", 0.5, { size: 1.7 }), t.rub(at + 0.004, 0.05, { from: 420, to: 300, level: 0.3, grip: 60 }); // The heads hit their stop three times.
      t.strike(0.31, "case", 0.4, { size: 0.9, hard: 0.6 });
    },
  },
  diskEject: {
    length: 0.32, peak: 0.32, takes: 3,
    make(t) {
      t.strike(0, "cap", 0.4, { size: 1.3 });
      t.strike(0.036, "spring", 0.6, { size: 1.05 });
      t.strike(0.04, "steel", 0.42, { size: 1.2 });
      t.rub(0.05, 0.13, { from: 700, to: 1500, level: 0.28, grip: 110, peak: 0.25 });
      t.strike(0.17, "steel", 0.18, { size: 1.8 }); // The shutter snaps shut.
    },
  },
  pcOut: { length: 0.42, peak: 0.16, takes: 2, make: (t) => (t.strike(0, "case", 0.35, { size: 1.4, hard: 0.5 }), t.rub(0.01, 0.34, { from: 190, to: 500, level: 0.34, grip: 28, peak: 0.6, width: 0.8 })) },
  pcKey: { length: 0.11, peak: 0.24, takes: 5, make: (t) => (t.strike(0, "cap", 0.6, { size: 1.25 }), t.strike(0.012, "case", 0.22, { size: 0.7 }), t.strike(0.05, "cap", 0.14, { size: 1.1, hard: 0.7 })) },

  // The slide viewer: dry plastic, card and a small spring. Nothing here has a tube or a tape.
  slideOut: {
    length: 0.42, peak: 0.17, takes: 3,
    make(t) {
      t.strike(0, "shell", 0.4, { size: 0.55, hard: 1.3 }); // It comes loose.
      t.rub(0.006, 0.13, { from: 2300, to: 3300, level: 0.2, grip: 190, peak: 0.3 });
      t.rub(0.2, 0.2, { from: 1500, to: 2500, level: 0.1, grip: 240, peak: 0.5, width: 1.4 }); // Card and film between two halves
      t.strike(0.39, "cap", 0.12, { size: 0.6 });
    },
  },
  viewerIn: {
    length: 0.58, peak: 0.24, takes: 2,
    make(t) {
      t.rub(0, 0.4, { from: 520, to: 210, level: 0.3, grip: 34, peak: 0.25, width: 0.8 }); // Rubber feet on the bench
      t.strike(0.382, "case", 0.75, { size: 1.15, hard: 0.5 });
      t.strike(0.392, "shell", 0.26, { size: 1.5, hard: 0.6 });
      t.strike(0.47, "case", 0.2, { size: 1.05, hard: 0.4 });
    },
  },
  slideIn: {
    length: 0.34, peak: 0.36, takes: 3,
    make(t) {
      t.strike(0.018, "shell", 0.24, { size: 0.55, hard: 1.1 }); // The edge finds the slot
      t.rub(0.03, 0.17, { from: 1400, to: 760, level: 0.26, grip: 120, peak: 0.7 });
      t.strike(0.2, "spring", 0.3, { size: 0.9 });
      t.strike(0.206, "steel", 0.42, { size: 1.3 });
      t.strike(0.212, "case", 0.5, { size: 0.8 });
    },
  },
  lampOn: { length: 0.12, peak: 0.2, takes: 3, make: (t) => (t.strike(0, "relay", 0.7, { size: 1.15 }), t.strike(0.007, "steel", 0.16, { size: 1.9, hard: 0.7 }), t.mains(0.01, 0.1, { level: [0.07, 0], bright: 0.4 })) },
  lampOff: { length: 0.1, peak: 0.12, takes: 2, make: (t) => (t.strike(0, "relay", 0.4, { size: 1.7, hard: 0.5 }), t.strike(0.012, "shell", 0.2, { hard: 0.5 })) },
  slideNext: { length: 0.44, peak: 0.27, takes: 4, make: (t) => carriage(t, 1) },
  slidePrevious: { length: 0.44, peak: 0.27, takes: 4, make: (t) => carriage(t, 1.18) },
  slideEject: {
    length: 0.3, peak: 0.28, takes: 2,
    make(t) {
      t.strike(0, "steel", 0.4, { size: 1.2 });
      t.strike(0.008, "spring", 0.55, { size: 0.85 });
      t.rub(0.02, 0.15, { from: 800, to: 1700, level: 0.28, grip: 120, peak: 0.25 });
      t.strike(0.176, "shell", 0.22, { size: 0.6 });
    },
  },
  viewerOut: { length: 0.42, peak: 0.13, takes: 2, make: (t) => (t.strike(0, "case", 0.2, { size: 0.9, hard: 0.5 }), t.rub(0.01, 0.38, { from: 230, to: 540, level: 0.3, grip: 34, peak: 0.6, width: 0.8 })) },
  /** A heavy box of plastic on four feet, and the paper that rattles in it */
  printerIn: {
    length: 0.62, peak: 0.27, takes: 2,
    make(t) {
      t.rub(0, 0.4, { from: 300, to: 720, level: 0.2, grip: 24, peak: 0.6, width: 0.7 });
      t.strike(0.4, "case", 0.75, { size: 1.1 });
      t.strike(0.415, "shell", 0.45, { size: 1.6, hard: 0.7 });
      t.rub(0.42, 0.09, { from: 1900, to: 1200, level: 0.12, grip: 140 });
      t.strike(0.5, "steel", 0.16, { size: 1.4 });
    },
  },
  /** Nine lines: needles through the ribbon, faster than can be counted, and after each line the paper goes on by one tooth. */
  printRun: {
    length: 0.95, peak: 0.2, takes: 3,
    make(t) {
      for (let line = 0; line < 9; line++) {
        const start = line * 0.1;
        for (let at = 0; at < 0.056; at += 0.0052) t.strike(start + at, "relay", 0.2 + t.random() * 0.16, { size: 1.5 + (line % 2) * 0.12, hard: 0.7 });
        t.snow(start, 0.058, { level: [0.12, 0.1], low: 900, high: 2800, crackle: 190 });
        t.motor(start, 0.06, { speed: 44, level: 0.05, edge: 0.01 });
        t.strike(start + 0.066, "steel", 0.2, { size: 1.6, hard: 0.7 });
        t.rub(start + 0.064, 0.03, { from: 1300, to: 2000, level: 0.12, grip: 150 });
      }
    },
  },
  /** The paper tears along the edge of the machine, from one side to the other. */
  paperTear: {
    length: 0.36, peak: 0.2, takes: 3,
    make(t) {
      t.rub(0, 0.06, { from: 500, to: 760, level: 0.16, grip: 80 });
      t.rub(0.04, 0.26, { from: 620, to: 1250, level: 0.42, grip: 260, peak: 0.8, width: 0.7 });
      for (let at = 0.05; at < 0.28; at += 0.009 + t.random() * 0.009) t.strike(at, "shell", 0.05 + t.random() * 0.06, { size: 1.5, hard: 0.6 });
      t.rub(0.3, 0.05, { from: 800, to: 420, level: 0.16, grip: 60, peak: 0.2 });
    },
  },
  printerOut: { length: 0.46, peak: 0.14, takes: 2, make: (t) => (t.strike(0, "case", 0.35, { size: 1.1, hard: 0.6 }), t.rub(0.02, 0.4, { from: 640, to: 280, level: 0.2, grip: 24, peak: 0.3, width: 0.7 })) },
  ficheOut: { length: 0.36, peak: 0.16, takes: 2, make: (t) => (t.rub(0, 0.11, { from: 900, to: 1500, level: 0.16, grip: 160, peak: 0.35, width: 2.2 }), t.strike(0.12, "shell", 0.22, { size: 0.7, hard: 0.6 }), t.rub(0.17, 0.17, { from: 1300, to: 850, level: 0.09, grip: 90, peak: 0.4, width: 2 })) }, // A thin sheet leaves its paper sleeve and flexes once.
  readerIn: {
    length: 0.66, peak: 0.27, takes: 2,
    make(t) {
      t.rub(0, 0.42, { from: 170, to: 380, level: 0.24, grip: 22, peak: 0.6, width: 0.8 });
      t.strike(0.44, "case", 0.6, { size: 0.9, hard: 0.7 }); // Cast iron on four feet
      t.strike(0.452, "steel", 0.3, { size: 2, hard: 0.6 });
      t.strike(0.54, "case", 0.2, { size: 0.8, hard: 0.5 });
    },
  },
  ficheIn: {
    length: 0.34, peak: 0.26, takes: 3,
    make(t) {
      t.rub(0, 0.12, { from: 2100, to: 1400, level: 0.14, grip: 200, peak: 0.5 }); // Film on glass
      t.strike(0.155, "shell", 0.35, { size: 0.42, hard: 1.4 }); // The pane comes down
      t.strike(0.158, "steel", 0.2, { size: 0.8, hard: 0.8 });
      t.strike(0.19, "magnet", 0.4, { size: 0.8 });
    },
  },
  ficheNext: { length: 0.36, peak: 0.17, takes: 4, make: (t) => tray(t, 1) },
  fichePrevious: { length: 0.36, peak: 0.17, takes: 4, make: (t) => tray(t, 1.14) },
  ficheChange: {
    length: 0.5, peak: 0.24, takes: 3,
    make(t) {
      t.strike(0, "magnet", 0.35, { size: 0.7 });
      t.rub(0.02, 0.17, { from: 1300, to: 2250, level: 0.17, grip: 210, peak: 0.5 });
      t.rub(0.21, 0.16, { from: 2150, to: 1350, level: 0.17, grip: 210, peak: 0.5 });
      t.strike(0.4, "shell", 0.3, { size: 0.42, hard: 1.4 });
      t.strike(0.412, "magnet", 0.4, { size: 0.8 });
    },
  },
  ficheBack: { length: 0.36, peak: 0.16, takes: 2, make: (t) => (t.strike(0, "magnet", 0.3, { size: 0.7 }), t.rub(0.02, 0.13, { from: 1350, to: 2150, level: 0.15, grip: 220, peak: 0.4 }), t.rub(0.2, 0.14, { from: 1900, to: 1200, level: 0.1, grip: 260, peak: 0.6 })) },
  readerOut: { length: 0.46, peak: 0.14, takes: 2, make: (t) => (t.strike(0, "case", 0.26, { size: 1.2, hard: 0.5 }), t.rub(0.02, 0.4, { from: 360, to: 150, level: 0.26, grip: 22, peak: 0.5, width: 0.8 })) },
  vhsOut: { length: 0.27, peak: 0.24, takes: 2, make: (t) => (t.strike(0, "cartridge", 0.3, { hard: 0.7 }), t.rub(0.005, 0.19, { from: 420, to: 1050, level: 0.36, grip: 48, peak: 0.55, width: 0.8 }), t.strike(0.185, "cartridge", 0.4, { size: 0.9, hard: 0.7 })) },
  vhsBack: {
    length: 0.42, peak: 0.28, takes: 2,
    make(t) {
      t.strike(0, "relay", 0.25, { size: 1.6 });
      t.motor(0.01, 0.2, { speed: [26, 12], teeth: 13, level: 0.2, rough: 1.2, edge: 0.025 });
      t.rub(0.02, 0.2, { from: 950, to: 400, level: 0.3, grip: 48, peak: 0.3, width: 0.8 });
      t.strike(0.215, "cartridge", 0.75, { size: 1.05 });
      t.strike(0.285, "cartridge", 0.2, { size: 0.9, hard: 0.6 });
    },
  },
  /** With `insert` in door.js: the upper tape lands at 0.39, contact at 0.42, in until 0.56, the flap at 0.68 */
  vhsIn: {
    length: 0.95, peak: 0.42, takes: 2,
    make(t) {
      t.rub(0, 0.36, { from: 300, to: 620, level: 0.07, grip: 20, peak: 0.6, width: 0.7 });
      t.strike(0.388, "cartridge", 0.3, { size: 1.1, hard: 0.5 });
      t.strike(0.42, "cartridge", 0.5, { hard: 1.1 });
      t.strike(0.434, "shell", 0.2);
      t.rub(0.425, 0.15, { from: 560, to: 1250, level: 0.44, grip: 42, peak: 0.45, width: 0.8 });
      t.strike(0.5, "steel", 0.1, { size: 1.8, hard: 0.6 });
      t.strike(0.565, "cartridge", 0.6, { size: 1.2 });
      t.motor(0.575, 0.13, { speed: [6, 16], teeth: 13, level: 0.16, edge: 0.025 });
      t.strike(0.68, "case", 0.95);
      t.strike(0.684, "cartridge", 0.55, { size: 0.95 });
      t.strike(0.698, "steel", 0.3, { size: 1.7 });
      t.strike(0.752, "shell", 0.14, { size: 1.5, hard: 0.5 }); // The flap swings once more.
    },
  },
  /** Given back: the latch lets go, the flap opens, the carriage pushes the tape out, and the flap falls when it is taken */
  vhsEject: {
    length: 0.9, peak: 0.34, takes: 2,
    make(t) {
      t.strike(0, "relay", 0.45, { size: 1.4 });
      t.strike(0.012, "steel", 0.16, { size: 1.8, hard: 0.6 });
      t.motor(0.02, 0.4, { speed: [10, 24], teeth: 13, level: 0.17, rough: 1.1, edge: 0.05 });
      t.strike(0.1, "shell", 0.16, { size: 1.3, hard: 0.6 });
      t.rub(0.15, 0.27, { from: 480, to: 1100, level: 0.36, grip: 44, peak: 0.6, width: 0.8 });
      t.strike(0.43, "cartridge", 0.75, { size: 1.05 });
      t.strike(0.79, "shell", 0.3, { size: 1.25, hard: 0.8 });
      t.strike(0.825, "shell", 0.1, { size: 1.1, hard: 0.6 });
    },
  },
  /** Find: a heavy key, and the head runs along the tape in short, uneven steps */
  lookup: {
    length: 0.34, peak: 0.27, takes: 4,
    make(t) {
      t.strike(0, "cap", 0.7, { size: 1.3 });
      t.strike(0.005, "case", 0.5, { size: 0.7 });
      t.strike(0.012, "steel", 0.16, { size: 1.6, hard: 0.7 });
      let at = 0.075;
      for (const level of [0.3, 0.24, 0.28, 0.18, 0.14]) {
        t.strike(at, "relay", level, { size: 1.35 + t.random() * 0.3, hard: 0.8 });
        t.rub(at + 0.004, 0.02, { from: 1100, to: 1700, level: 0.1, grip: 70 });
        at += 0.03 + t.random() * 0.024;
      }
    },
  },
  /** The display wakes: a relay, and the coil behind it takes the current */
  awake: { length: 0.09, peak: 0.15, takes: 3, make: (t) => (t.strike(0, "relay", 0.55, { size: 1.25 }), t.strike(0.006, "steel", 0.16, { size: 1.9, hard: 0.6 }), t.mains(0.008, 0.075, { level: 0.07, bright: 1 })) },
  /** A letter on the display: a small stiff key, never twice the same */
  letter: { length: 0.055, peak: 0.12, takes: 7, make: (t) => (t.strike(0, "cap", 0.5, { size: 0.68 + t.random() * 0.16, hard: 0.8 }), t.strike(0.003, "relay", 0.14, { size: 1.5 }), t.strike(0.03, "cap", 0.1, { size: 0.6, hard: 0.6 })) },
  /** The display is cleared: a lever wipes it, and it falls back */
  wipe: { length: 0.13, peak: 0.16, takes: 3, make: (t) => (t.rub(0, 0.07, { from: 1700, to: 800, level: 0.2, grip: 80 }), t.strike(0.07, "cap", 0.5, { size: 1.1, hard: 0.7 }), t.strike(0.075, "relay", 0.2, { size: 1.6 })) },
  /** The head runs along the tape by itself, while the words are still being typed */
  scan: {
    length: 0.26, peak: 0.1, takes: 4,
    make(t) {
      let at = 0;
      for (const level of [0.22, 0.3, 0.26, 0.3, 0.2, 0.14]) {
        t.strike(at, "relay", level, { size: 1.35 + t.random() * 0.3, hard: 0.8 });
        t.rub(at + 0.004, 0.018, { from: 1100, to: 1700, level: 0.1, grip: 70 });
        at += 0.026 + t.random() * 0.02;
      }
    },
  },
  /** Nothing was found: the head runs to its stop and drops back */
  missing: { length: 0.2, peak: 0.17, takes: 3, make: (t) => (t.strike(0, "relay", 0.3, { size: 1.2 }), t.strike(0.03, "case", 0.4, { size: 0.9, hard: 0.6 }), t.strike(0.09, "shell", 0.35, { size: 1.3, hard: 0.6 })) },
  /** Something was found: the head stops, and a latch holds it */
  found: { length: 0.15, peak: 0.2, takes: 3, make: (t) => (t.strike(0, "relay", 0.4, { size: 1.3 }), t.strike(0.03, "steel", 0.34, { size: 1.4, hard: 0.8 }), t.strike(0.034, "shell", 0.4, { size: 0.9 })) },
  /** The size of the television is changed: a key, then the old set slides off its rack to the left */
  setAway: {
    length: 0.36, peak: 0.3, takes: 2,
    make(t) {
      t.strike(0, "cap", 0.5);
      t.strike(0.006, "steel", 0.34, { size: 1.6 });
      t.strike(0.05, "case", 0.22, { size: 1.2, hard: 0.5 });
      t.rub(0.05, 0.29, { from: 480, to: 1100, level: 0.4, grip: 36, peak: 0.55, width: 0.9 });
    },
  },
  /** The other set stands on the rack: two feet one after the other, the case, and the shelf below it */
  setDown: {
    length: 0.34, peak: 0.34, takes: 2,
    make(t) {
      t.strike(0, "case", 0.7, { size: 1.25 });
      t.strike(0.004, "shell", 0.5, { size: 1.4 });
      t.strike(0.052, "case", 0.8, { size: 1.05 });
      t.strike(0.056, "steel", 0.36, { size: 1.7 });
      t.strike(0.06, "shell", 0.4, { size: 1.2 });
      t.rub(0.06, 0.12, { from: 900, to: 500, level: 0.14, grip: 50 });
    },
  },
  /** While it flies to the screen: gears, the motor, the tape is drawn around the head, and the head goes in. */
  thread: {
    length: 0.86, peak: 0.24, takes: 1,
    make(t) {
      t.strike(0, "relay", 0.3, { size: 1.5 });
      t.motor(0.02, 0.8, { speed: [5, 30], teeth: 13, level: 0.2, rough: 0.9, edge: 0.08 });
      for (const at of [0.09, 0.17, 0.235, 0.29]) t.strike(at, "steel", 0.1 + t.random() * 0.06, { size: 2, hard: 0.6 });
      t.rub(0.24, 0.34, { from: 900, to: 2100, level: 0.13, grip: 120, peak: 0.6 });
      t.strike(0.56, "case", 0.5, { size: 0.85 });
      t.strike(0.572, "relay", 0.4, { size: 1.3 });
    },
  },

  // The television. Electric, not mechanical, apart from its relays.
  warm: {
    length: 1.1, peak: 0.34, takes: 1,
    make(t) {
      t.strike(0, "relay", 0.55, { size: 1.5 });
      t.strike(0.012, "magnet", 1);
      t.mains(0.012, 0.75, { level: [0.6, 0], bright: 2.2, shake: 0.25 }); // The coil that clears the mask
      t.charge(0.1, 0.9, { from: 70, to: 420, level: 0.09, peak: 0.6 });
      t.burst(0.16, 0.5, { level: 0.42, from: 2600, to: 700, buzz: 0.6, fall: 1.1 }); // The first picture tears
      t.snow(0.4, 0.5, { level: [0.2, 0.01], edge: 0.12, crackle: 24 });
      t.strike(0.8, "relay", 0.16, { size: 1.7 });
    },
  },
  /** With `dive` in door.js: dark at 0.73, the line at 0.82, torn open at 0.91, clear at 1.7. The static goes on under the files and dies away. */
  dive: {
    length: 3.1, peak: 0.35, takes: 1,
    make(t) {
      t.charge(0, 0.74, { from: 46, to: 210, level: 0.32, peak: 0.93 });
      t.rub(0.1, 0.62, { from: 220, to: 1100, level: 0.17, grip: 30, peak: 0.92, width: 0.6 });
      t.strike(0.73, "magnet", 0.85);
      t.strike(0.733, "relay", 0.3, { size: 1.6 });
      t.snow(0.82, 0.06, { level: [0.55, 0.2], low: 1200, high: 3800, crackle: 220 });
      t.strike(0.82, "relay", 0.45, { hard: 1.2 });
      t.strike(0.91, "magnet", 0.7, { size: 0.8 });
      t.burst(0.91, 0.5, { level: 0.95, from: 2800, to: 900, buzz: 0.65, fall: 1.2 });
      t.snow(0.91, 0.24, { level: [0.58, 0.32], crackle: 90 });
      t.snow(1.13, 0.6, { level: [0.34, 0.18], crackle: 40, edge: 0.02 });
      t.snow(1.71, 1.3, { level: [0.18, 0], crackle: 24, edge: 0.02 });
      t.mains(0.91, 0.65, { level: [0.16, 0.01], bright: 0.6, edge: 0.03 });
    },
  },
  /** With `switchOff`: a line at 0.17, a dot at 0.33, gone at 0.46 */
  dark: {
    length: 0.8, peak: 0.34, takes: 1,
    make(t) {
      t.strike(0, "relay", 0.5, { size: 1.5 });
      t.strike(0.006, "magnet", 0.75, { size: 0.72 });
      t.burst(0.006, 0.26, { level: 0.6, from: 2600, to: 420, buzz: 0.6, fall: 0.9 }); // The picture collapses
      t.snow(0.006, 0.17, { level: [0.34, 0.12], low: 600, high: 3000, crackle: 110 });
      t.charge(0.02, 0.44, { from: 620, to: 48, level: 0.17, peak: 0.08 });
      t.snow(0.33, 0.13, { level: [0.18, 0.01], low: 1600, crackle: 260 });
      for (const at of [0.42, 0.51, 0.66]) t.strike(at + t.random() * 0.03, "relay", 0.05, { hard: 1.2 }); // The glass cools.
    },
  },
  // Static of the television. The bursts last as long as the picture tears in tube.js, about 0.26 seconds.
  /** The picture follows the pointer: short and light */
  micro: { length: 0.115, peak: 0.062, takes: 8, make: (t) => t.burst(0, 0.11, { level: 0.5, from: 2300, to: 1500, buzz: 0.2, fall: 1.7 }) },
  /** Another kind of picture: from a folder to a photo, from a song to a text */
  preview: { length: 0.36, peak: 0.115, takes: 6, make: (t) => (t.snow(0.05, 0.3, { level: [0.14, 0], crackle: 40, edge: 0.03 }), t.burst(0, 0.19, { level: 0.5, from: 1900, to: 900, buzz: 0.4, fall: 1.3 }), t.mains(0.004, 0.13, { level: [0.07, 0] })) },
  /** The keys of the set: a relay lets go, the picture tears, a relay takes hold */
  channel: { length: 0.36, peak: 0.15, takes: 7, make: (t) => (t.snow(0.05, 0.3, { level: [0.2, 0], crackle: 40, edge: 0.03 }), t.strike(0, "relay", 0.26, { size: 1.6 }), t.burst(0.005, 0.165, { level: 0.75, from: 2900, to: 1050, buzz: 0.6, holes: 40, fall: 1.2 }), t.mains(0.006, 0.13, { level: [0.16, 0], bright: 1.2 }), t.strike(0.142, "relay", 0.12, { size: 1.9, hard: 0.7 })) },
  /** The end of a search: it narrows, clears, and locks with a tick */
  signal: { length: 0.2, peak: 0.15, takes: 5, make: (t) => (t.burst(0, 0.15, { level: 0.7, from: 1500, to: 2500, buzz: 0.45, fall: 1, width: 1.8 }), t.mains(0.005, 0.13, { level: [0.12, 0.01] }), t.strike(0.146, "relay", 0.32, { size: 1.2 })) },
  /** While a picture is on its way: interference that comes and goes. Runs on. */
  seekRun: { length: 3.2, peak: 0.064, loop: 0.4, make: (t) => { t.snow(0, 3.6, { level: 0.22, low: 700, high: 2000, crackle: 5, edge: 0 }); t.mains(0, 3.6, { level: 0.1, bright: 1, shake: 0.5, edge: 0 }); for (let at = 0.1; at < 3.3; at += 0.25 + t.random() * 0.5) t.burst(at, 0.2, { level: 0.16, from: 1300, to: 1900, buzz: 0.5, fall: 0.8 }); } },
  /** A damaged file: the picture never holds */
  broken: {
    length: 0.4, peak: 0.16, takes: 5,
    make(t) {
      t.mains(0, 0.36, { level: [0.34, 0.06], bright: 1.8, shake: 0.95 });
      let at = 0;
      for (const level of [0.7, 0.5, 0.6, 0.3]) {
        t.burst(at, 0.07 + t.random() * 0.08, { level, from: 700 + t.random() * 2200, to: 600 + t.random() * 1300, buzz: 0.8, holes: 60, fall: 0.6 });
        at += 0.05 + t.random() * 0.05;
      }
      t.strike(0.34, "relay", 0.16, { size: 2, hard: 0.6 });
    },
  },
  /** A kind of file the set has no picture for: short and dull, nothing is wrong */
  unsupported: { length: 0.19, peak: 0.088, takes: 4, make: (t) => (t.burst(0, 0.17, { level: 0.5, from: 820, to: 480, buzz: 0.55, holes: 18, fall: 1.1, width: 1.2 }), t.strike(0.13, "relay", 0.05, { size: 2, hard: 0.5 })) },
  /** The picture itself is switched: moving, still or clean */
  mode: { length: 0.14, peak: 0.12, takes: 2, make: (t) => (t.strike(0, "relay", 0.2, { size: 1.7 }), t.mains(0.004, 0.1, { level: [0.3, 0.02], bright: 1.6, shake: 0.4 }), t.burst(0.004, 0.08, { level: 0.35, from: 1600, to: 1000, buzz: 0.6 })) },
  /** The set is switched off in the settings, as fast as its picture closes: 0.32 seconds */
  cool: { length: 0.32, peak: 0.26, takes: 1, make: (t) => (t.strike(0, "relay", 0.5, { size: 1.5 }), t.strike(0.005, "magnet", 0.5, { size: 0.72 }), t.burst(0.005, 0.2, { level: 0.6, from: 2300, to: 420, buzz: 0.6, fall: 1 }), t.charge(0.02, 0.27, { from: 480, to: 60, level: 0.12, peak: 0.08 })) },
  /** Sign-in: the set asks for a passkey or a code */
  ask: { length: 0.3, peak: 0.115, takes: 3, make: (t) => (t.burst(0, 0.25, { level: 0.5, from: 1200, to: 2000, buzz: 0.4, width: 1.4 }), t.charge(0, 0.26, { from: 110, to: 190, level: 0.12, peak: 0.3 }), t.strike(0.25, "relay", 0.14, { size: 1.5 })) },
  /** Sign-in: the answer was no, and the red card comes up */
  denied: { length: 0.42, peak: 0.15, takes: 3, make: (t) => (t.strike(0, "relay", 0.24, { size: 1.8 }), t.burst(0.004, 0.18, { level: 0.75, from: 1700, to: 520, buzz: 0.8, holes: 50, fall: 0.8 }), t.burst(0.17, 0.2, { level: 0.45, from: 1300, to: 480, buzz: 0.8, holes: 50 }), t.mains(0.004, 0.34, { level: [0.4, 0.03], bright: 1.8, shake: 0.6 })) },
  /** The item itself is out of reach: the old picture shakes once */
  glitch: { length: 0.24, peak: 0.145, takes: 3, make: (t) => (t.mains(0, 0.2, { level: [0.4, 0.05], bright: 1.4, shake: 0.9 }), t.snow(0, 0.17, { level: [0.18, 0.02], low: 500, high: 2400, crackle: 34 })) },
  /** A raised button in the front of the set, with the cabinet behind it */
  panel: { length: 0.12, peak: 0.25, takes: 5, make: (t) => (t.strike(0, "cap", 0.65, { size: 1.45 }), t.strike(0.004, "case", 0.4, { size: 0.6 }), t.strike(0.009, "steel", 0.13, { size: 1.6, hard: 0.7 }), t.strike(0.066, "cap", 0.15, { size: 1.3, hard: 0.7 })) },
  tune: { length: 0.16, peak: 0.24, takes: 4, make: (t) => (t.strike(0, "steel", 0.4, { size: 1.7 }), t.strike(0.004, "shell", 0.6, { size: 1.2 }), t.strike(0.058, "steel", 0.14, { size: 1.5, hard: 0.6 })) },
  /** The set while it is on: the coil, and the snow of an empty channel. Runs on. */
  static: { length: 3.6, peak: 0.08, loop: 0.4, make: (t) => (t.snow(0, 4, { level: 0.3, low: 1100, high: 2800, crackle: 19, edge: 0 }), t.mains(0, 4, { level: 0.16, bright: 0.5, edge: 0 })) },

  // Work on files: how it engages, how it runs, how it ends
  copyStart: { length: 0.26, peak: 0.32, takes: 2, make: (t) => (clunk(t, 0, 0.9), clunk(t, 0.055, 0.65), t.strike(0.075, "steel", 0.2, { size: 1.5 })) },
  copyRun: reel({ speed: 22, teeth: 9, level: 0.5, second: 21.3 }),
  copyEnd: { length: 0.24, peak: 0.32, takes: 2, make: (t) => (t.strike(0, "spring", 0.26), clunk(t, 0.012, 1), t.strike(0.085, "cap", 0.2)) },
  moveStart: { length: 0.24, peak: 0.32, takes: 2, make: (t) => (t.rub(0, 0.06, { from: 520, to: 1200, level: 0.24, grip: 60 }), clunk(t, 0.056, 1.1), t.strike(0.075, "spring", 0.16)) },
  moveRun: reel({ speed: 34, teeth: 9, level: 0.5, rough: 1.2 }),
  moveEnd: { length: 0.24, peak: 0.36, takes: 2, make: (t) => (t.strike(0, "shell", 0.7, { size: 1.5 }), t.strike(0.004, "case", 0.85), t.strike(0.026, "steel", 0.36, { size: 1.4 })) },
  uploadStart: { length: 0.24, peak: 0.32, takes: 2, make: (t) => (t.strike(0, "cap", 0.4, { size: 1.2 }), t.strike(0.026, "steel", 0.3, { size: 1.6 }), clunk(t, 0.032, 1)) },
  uploadRun: reel({ speed: 20, teeth: 8, level: 0.42, hiss: 0.06 }),
  uploadEnd: { length: 0.22, peak: 0.3, takes: 2, make: (t) => (t.strike(0, "steel", 0.24, { size: 1.7, hard: 0.7 }), t.strike(0.01, "spring", 0.2), clunk(t, 0.03, 0.8)) },
  downloadStart: { length: 0.3, peak: 0.3, takes: 2, make: (t) => (clunk(t, 0, 0.8), t.motor(0.02, 0.26, { speed: [8, 40], teeth: 7, level: 0.16, rough: 1.4, edge: 0.05 })) },
  downloadRun: reel({ speed: 46, teeth: 6, level: 0.44, rough: 1.7, tone: 0.7 }),
  downloadEnd: { length: 0.42, peak: 0.28, takes: 2, make: (t) => (t.motor(0, 0.3, { speed: [44, 6], teeth: 6, level: 0.17, rough: 1.5, edge: 0.03 }), clunk(t, 0.27, 0.8)) },
  compressStart: { length: 0.24, peak: 0.32, takes: 2, make: (t) => (t.strike(0, "case", 0.7, { size: 0.9 }), t.strike(0.012, "steel", 0.3, { size: 1.8 }), t.strike(0.07, "case", 0.35, { size: 0.8 })) },
  compressRun: {
    length: 2.4, peak: 0.16, loop: 0.2,
    make(t) {
      t.motor(0, 2.6, { speed: 15, teeth: 12, level: 0.34, rough: 0.8, edge: 0 });
      for (let at = 0.1; at < 2.55; at += 0.4) t.strike(at, "case", 0.26, { hard: 0.5 }), t.rub(at + 0.06, 0.2, { from: 500, to: 900, level: 0.1, grip: 40 });
    },
  },
  compressEnd: { length: 0.2, peak: 0.34, takes: 2, make: (t) => (t.strike(0, "case", 0.8, { size: 0.75 }), t.strike(0.006, "steel", 0.4, { size: 1.6 }), t.strike(0.03, "shell", 0.3)) },
  extractStart: { length: 0.24, peak: 0.28, takes: 2, make: (t) => (t.strike(0, "steel", 0.42, { size: 1.3 }), t.strike(0.005, "spring", 0.36), t.rub(0.02, 0.15, { from: 560, to: 1300, level: 0.22, grip: 60 })) },
  extractRun: reel({ speed: 27, teeth: 7, level: 0.36, rough: 1.5, tone: 0.7, flap: 9 }),
  extractEnd: { length: 0.2, peak: 0.3, takes: 2, make: (t) => (t.strike(0, "shell", 0.7, { size: 1.6 }), t.strike(0.01, "case", 0.45), t.strike(0.05, "spring", 0.12)) },
  trash: { length: 0.24, peak: 0.27, takes: 3, make: (t) => (t.strike(0, "steel", 0.3, { size: 1.4 }), t.strike(0.005, "spring", 0.3), t.rub(0.012, 0.08, { from: 1300, to: 600, level: 0.16, grip: 70 }), t.strike(0.095, "shell", 0.6, { size: 1.6, hard: 0.7 })) },
  restore: { length: 0.2, peak: 0.27, takes: 2, make: (t) => (t.strike(0, "shell", 0.55, { size: 1.2 }), t.strike(0.05, "steel", 0.34, { size: 1.4 }), t.strike(0.052, "shell", 0.4)) },
  cancel: { length: 0.24, peak: 0.3, takes: 2, make: (t) => (clunk(t, 0, 1), t.motor(0.002, 0.13, { speed: [28, 3], level: 0.16, edge: 0.012 }), t.strike(0.022, "spring", 0.3)) },
};

/** The key of a tape machine: a lever, a spring behind it, and the frame that takes the blow */
function clunk(t, at, weight) {
  t.strike(at, "shell", 0.62 * weight, { size: 1.25 });
  t.strike(at + 0.005, "case", 0.55 * weight, { size: 0.8 });
  t.strike(at + 0.013, "steel", 0.17 * weight, { size: 1.5, hard: 0.8 });
}

/** The tray of the microfiche reader: steel balls in two rails, and a catch at every frame. */
function tray(t, pitch) {
  t.strike(0, "steel", 0.14, { size: 1.5 / pitch, hard: 0.6 });
  t.rub(0.004, 0.28, { from: 620 * pitch, to: 480 * pitch, level: 0.2, grip: 64, peak: 0.35, width: 0.9 });
  t.strike(0.29, "relay", 0.3, { size: 1.5 / pitch });
  t.strike(0.294, "case", 0.32, { size: 0.7, hard: 0.6 });
}

/** The carriage of the slide viewer: the lever, one slide out, the next one in, and the catch. `size` is the side it runs to. */
function carriage(t, size) {
  t.strike(0, "cap", 0.6, { size: 1.3 * size });
  t.strike(0.05, "spring", 0.2, { size });
  t.rub(0.052, 0.16, { from: 900 / size, to: 1500 / size, level: 0.24, grip: 110, peak: 0.6 });
  t.strike(0.215, "shell", 0.2, { size: 0.7 * size });
  t.rub(0.22, 0.12, { from: 1500 / size, to: 850 / size, level: 0.2, grip: 110, peak: 0.3 });
  t.strike(0.345, "steel", 0.34, { size: 1.3 * size });
  t.strike(0.35, "case", 0.42, { size: 0.75 * size });
}

/** The spindle turns, and the heads of the drive go from track to track at `steps`. */
function heads(t, steps, hard) {
  t.motor(0, 0.36, { speed: [5, 5], teeth: 17, level: 0.045, rough: 1.4, edge: 0.05 });
  for (const at of steps) {
    const when = at + t.random() * 0.008;
    t.strike(when, "relay", 0.3 * hard, { size: 1.5 + t.random() * 0.2 });
    t.rub(when + 0.002, 0.016, { from: 900, to: 620, level: 0.2 * hard, grip: 90 });
  }
}

/** Two reels under way. `second` turns at its own speed, `hiss` is tape on the head, `flap` a loose end that slaps by. */
function reel({ speed, second, teeth, level, rough = 1, tone = 1, hiss = 0, flap = 0 }) {
  return {
    length: 2.4, peak: 0.16, loop: 0.2,
    make(t) {
      t.motor(0, 2.6, { speed, teeth, level, rough, tone, edge: 0 });
      if (second) t.motor(0, 2.6, { speed: second, teeth, level: level * 0.7, rough, tone, edge: 0 });
      if (hiss) t.snow(0, 2.6, { level: hiss * 4, low: 1100, high: 3000, crackle: 8, edge: 0 });
      for (let at = 0.04; flap && at < 2.55; at += 1 / flap) t.strike(at, "shell", 0.05 + t.random() * 0.03, { size: 0.9, hard: 0.6 });
    },
  };
}

/** Sounds that step back equally far under music. sound.js knows how far. */
const FAMILIES = {
  controls: "over key confirm back on off tick detent turn pick open menu shut grab panel tune awake letter wipe",
  hardware: "printerIn printRun paperTear printerOut pull push slot take rackSeat load latch dock door roll autostop stow fetch vhsOut vhsBack vhsIn vhsEject thread slideOut viewerIn slideIn lampOn lampOff slideNext slidePrevious slideEject viewerOut ficheOut readerIn ficheIn ficheNext fichePrevious ficheChange ficheBack readerOut diskOut archiveAway archiveBack pcIn diskIn screenOn diskRead diskWrite diskSaved diskFailed diskEject pcOut pcKey setAway setDown lookup scan found missing",
  transport: "walkey pause resume stop wind rewind change mute unmute spot",
  accessory: "charmIn charmSwing charm",
  work: "glide seat copyStart copyRun copyEnd moveStart moveRun moveEnd uploadStart uploadRun uploadEnd downloadStart downloadRun downloadEnd compressStart compressRun compressEnd extractStart extractRun extractEnd cancel",
  alerts: "done error drop reject trash restore",
  static: "micro preview channel signal seekRun broken unsupported mode glitch ask denied warm cool dive dark",
  ambience: "static",
};
const families = new Map(Object.entries(FAMILIES).flatMap(([family, all]) => all.split(" ").map((name) => [name, family])));
export const familyOf = (name) => families.get(name);

/** What is heard: each object has a switch and a volume in the settings. The rest goes by its family. */
const OBJECTS = {
  tv: "panel tune setAway setDown",
  recorder: "vhsOut vhsBack vhsIn vhsEject thread change",
  rack: "pull push slot take rackSeat",
  slides: "slideOut viewerIn slideIn lampOn lampOff slideNext slidePrevious slideEject viewerOut",
  fiche: "ficheOut readerIn ficheIn ficheNext fichePrevious ficheChange ficheBack readerOut",
  printer: "printerIn printRun paperTear printerOut",
  pc: "diskOut archiveAway archiveBack pcIn diskIn screenOn diskRead diskWrite diskSaved diskFailed diskEject pcOut pcKey",
  search: "lookup awake letter wipe scan found missing",
};
const objects = new Map(Object.entries(OBJECTS).flatMap(([object, all]) => all.split(" ").map((name) => [name, object])));
const HOME = { controls: "controls", hardware: "player", transport: "player", accessory: "player", work: "work", alerts: "alerts", static: "tv", ambience: "tv" };
export const objectOf = (name) => objects.get(name) ?? HOME[familyOf(name)];

export const names = Object.keys(SOUNDS);
export const takesOf = (name) => SOUNDS[name].takes ?? 1;
export const loops = (name) => Boolean(SOUNDS[name].loop);

/** The samples of one take, mono, `RATE` a second. A take is always the same. */
export function render(name, take = 0) {
  const { length, peak, loop = 0, make } = SOUNDS[name];
  const seed = [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7) + take * 7919;
  const t = tape(length + loop, seed);
  make(t);
  let { samples } = t;
  // Bodies saturate a little when they are hit hard, and small speakers gain nothing from what lies below 40 hertz.
  let below = 0, most = 0;
  for (let n = 0; n < samples.length; n++) {
    below += 0.008 * (samples[n] - below);
    samples[n] = Math.tanh((samples[n] - below) * 1.15);
  }
  if (loop) {
    // The end fades into what came before the start, so the seam can't be heard.
    const whole = Math.round(length * RATE);
    const over = samples.length - whole;
    const round = samples.slice(over);
    for (let n = 0; n < over; n++) {
      const part = (n / over) * (Math.PI / 2);
      round[whole - over + n] = samples[whole + n] * Math.cos(part) + samples[n] * Math.sin(part);
    }
    samples = round;
  } else {
    const fade = Math.min(samples.length, Math.round(0.012 * RATE));
    for (let n = 1; n <= fade; n++) samples[samples.length - n] *= (n - 1) / fade;
  }
  for (const sample of samples) most = Math.max(most, Math.abs(sample));
  for (let n = 0; n < samples.length; n++) samples[n] *= peak / most;
  return samples;
}
