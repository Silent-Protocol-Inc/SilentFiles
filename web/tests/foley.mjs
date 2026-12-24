// Measures every sound without a browser: levels, harshness, seams, and that takes differ.
import assert from "node:assert/strict";
import { RATE, familyOf, loops, names, objectOf, render, takesOf } from "../foley.js";

/** Seconds a sound may last, from the specification in docs/sounds.md */
const LONG = {
  micro: [0.06, 0.12], channel: [0.1, 0.18], preview: [0.12, 0.2], signal: [0.1, 0.2], unsupported: [0.15, 0.3], broken: [0.2, 0.4],
  ask: [0.3, 0.6], denied: [0.3, 0.6], cool: [0.15, 0.35], panel: [0.07, 0.12], walkey: [0.05, 0.12], key: [0.04, 0.08], confirm: [0.07, 0.12],
  pick: [0.02, 0.05], tick: [0.02, 0.05], detent: [0.05, 0.1], menu: [0.05, 0.1], shut: [0.05, 0.1], charm: [0.1, 0.3],
};

/** Peak, loudness, share of energy above 6 kHz, below 60 Hz and above 250 Hz, where phones begin, middle of the spectrum in hertz */
export function measure(samples) {
  let peak = 0, sum = 0, mean = 0;
  for (const s of samples) (peak = Math.max(peak, Math.abs(s))), (sum += s * s), (mean += s);
  const size = 2048;
  const power = new Float64Array(size / 2);
  for (let at = 0; at < samples.length; at += size) {
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let n = 0; n < size; n++) re[n] = (samples[at + n] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * n) / size));
    if (at === 0) for (let n = 0; n < size / 2; n++) re[n] = samples[n] ?? 0; // The attack counts in full.
    fft(re, im);
    for (let k = 0; k < size / 2; k++) power[k] += re[k] ** 2 + im[k] ** 2;
  }
  const hertz = (k) => (k * RATE) / size;
  const all = power.reduce((a, b) => a + b, 0);
  const share = (test) => power.reduce((total, p, k) => total + (test(hertz(k)) ? p : 0), 0) / all;
  return {
    seconds: samples.length / RATE, peak, rms: Math.sqrt(sum / samples.length), offset: Math.abs(mean / samples.length),
    centre: power.reduce((total, p, k) => total + p * hertz(k), 0) / all,
    harsh: share((f) => f > 6000), rumble: share((f) => f < 60), phone: share((f) => f > 250),
    // One pitch that stands far above everything is what makes a beep.
    single: Math.max(...Array.from(power, (p, k) => p + (power[k - 1] ?? 0) + (power[k + 1] ?? 0))) / all,
  };
}
function fft(re, im) {
  const size = re.length;
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let half = 1; half < size; half *= 2) {
    for (let k = 0; k < half; k++) {
      const [c, s] = [Math.cos((-Math.PI * k) / half), Math.sin((-Math.PI * k) / half)];
      for (let i = k; i < size; i += half * 2) {
        const [x, y] = [re[i + half] * c - im[i + half] * s, re[i + half] * s + im[i + half] * c];
        [re[i + half], im[i + half]] = [re[i] - x, im[i] - y];
        [re[i], im[i]] = [re[i] + x, im[i] + y];
      }
    }
  }
}

if (import.meta.main) {
  let slowest = ["", 0], whole = 0, amount = 0;
  render("key"); // The first run is slower.
  for (const name of names) {
    const began = performance.now();
    const samples = render(name);
    const took = performance.now() - began;
    whole += took;
    amount += samples.length * takesOf(name);
    if (took > slowest[1]) slowest = [name, took];
    const m = measure(samples);
    if (Deno.args.includes("-v")) console.log(name.padEnd(14), `${m.seconds.toFixed(2)} s  peak ${m.peak.toFixed(2)}  rms ${m.rms.toFixed(3)}  centre ${m.centre.toFixed(0)} Hz  >6k ${(m.harsh * 100).toFixed(1)}%  <60 ${(m.rumble * 100).toFixed(1)}%  phone ${(m.phone * 100).toFixed(0)}%  single ${(m.single * 100).toFixed(0)}%  ${took.toFixed(1)} ms`);
    assert.ok(samples.every(Number.isFinite), `${name} has broken samples`);
    assert.ok(familyOf(name) && objectOf(name), `${name} belongs to no family or object`);
    const [least, most] = LONG[name] ?? [0, 9];
    assert.ok(m.seconds > least - 0.001 && m.seconds < most + 0.001, `${name} lasts ${m.seconds} s`);
    assert.ok(m.peak <= 0.45, `${name} is too loud`);
    assert.ok(m.offset < 0.003, `${name} is off centre`);
    assert.ok(m.harsh < 0.15, `${name} is harsh: ${m.harsh}`);
    assert.ok(m.rumble < 0.6, `${name} rumbles: ${m.rumble}`);
    assert.ok(m.phone > 0.08, `${name} can't be heard on a phone: ${m.phone}`);
    assert.ok(Math.abs(samples[0]) < 0.04 || loops(name), `${name} starts with a jump`);
    if (loops(name)) {
      assert.ok(m.centre < 1600, `${name} runs on and is too bright for that: ${m.centre}`);
      const steps = samples.slice(1).map((s, n) => Math.abs(s - samples[n]));
      assert.ok(Math.abs(samples[0] - samples.at(-1)) <= Math.max(...steps), `${name} clicks where it starts again`);
    } else assert.equal(Math.abs(samples.at(-1)), 0, `${name} is cut off`);
    assert.deepEqual(render(name), samples, `${name} is not the same twice`);
    if (takesOf(name) > 1) assert.notDeepEqual(render(name, 1), samples, `${name} has one take only`);
  }
  console.log(`${names.length} sounds ok. All once: ${whole.toFixed(0)} ms, slowest ${slowest[0]} ${slowest[1].toFixed(1)} ms, ${(amount * 4 / 1e6).toFixed(1)} MB in memory with every take.`);
}
