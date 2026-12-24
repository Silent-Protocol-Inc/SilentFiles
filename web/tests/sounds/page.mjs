// Writes sounds.html: every sound before and after, side by side, with its waveform and measurements. One file, no server.
import { writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { RATE, loops, names, render, takesOf } from "../../foley.js";
import { render as renderFirst } from "./first.js";
import { render as renderThird } from "./third.js";
import { measure } from "../foley.mjs";
import { GROUPS } from "./about.js";

const browser = await chromium.launch();
const page = await browser.newPage();
await page.addScriptTag({ content: await Deno.readTextFile(new URL("original.js", import.meta.url)) });

const trim = (samples) => samples.slice(0, samples.findLastIndex((s) => Math.abs(s) > 0.0008) + 1);
function wav(samples) {
  const bytes = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, word) => [...word].forEach((letter, i) => bytes.setUint8(at + i, letter.charCodeAt(0)));
  text(0, "RIFF"), bytes.setUint32(4, 36 + samples.length * 2, true), text(8, "WAVEfmt "), bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true), bytes.setUint16(22, 1, true), bytes.setUint32(24, RATE, true), bytes.setUint32(28, RATE * 2, true);
  bytes.setUint16(32, 2, true), bytes.setUint16(34, 16, true), text(36, "data"), bytes.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => bytes.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true));
  return `data:audio/wav;base64,${Buffer.from(bytes.buffer).toString("base64")}`;
}
function wave(samples, seconds) {
  const wide = 240;
  const per = (seconds * RATE) / wide;
  let path = "";
  for (let x = 0; x < wide; x++) {
    let most = 0;
    for (let n = Math.floor(x * per); n < Math.min(samples.length, (x + 1) * per); n++) most = Math.max(most, Math.abs(samples[n]));
    path += `M${x + 0.5} ${(24 - Math.sqrt(most) * 23).toFixed(1)}V${(24.4 + Math.sqrt(most) * 23).toFixed(1)}`;
  }
  return `<svg viewBox="0 0 ${wide} 48" aria-hidden="true"><path d="${path}"/></svg>`;
}
const facts = (m) => `${m.seconds.toFixed(2)} s, peak ${(20 * Math.log10(m.peak)).toFixed(0)} dB, middle ${Math.round(m.centre)} Hz, one pitch ${(m.single * 100).toFixed(0)}%`;

const ONLY_NOW = { walkey: 1 };
const seen = new Set();
const table = [];
let body = "";
for (const [group, sounds] of Object.entries(GROUPS)) {
  body += `<h2>${group}</h2>`;
  for (const [name, [was, use, change]] of Object.entries(sounds)) {
    seen.add(name);
    const runs = loops(name);
    const after = render(name);
    const second = typeof was === "string";
    const before = second ? (was.startsWith("3:") ? renderThird(was.slice(2)) : was in ONLY_NOW ? render(was) : renderFirst(was)) : was && trim(await page.evaluate(([events, seconds, rate]) => renderOriginal(events, seconds, rate), [was, runs ? 2.4 : 1.8, RATE]));
    const long = Math.max(after.length, before?.length ?? 0) / RATE;
    const [old, now] = [before && measure(before), measure(after)];
    table.push({ name, was: second ? `round 1: ${was}` : was?.map(([id]) => id).join("+"), old, now, takes: takesOf(name) });
    const side = (label, samples, m) => `<div class="side"><button data-loop="${runs}" data-sound="${wav(samples)}">${label}</button>${wave(samples, long)}<small>${facts(m)}</small></div>`;
    const more = Array.from({ length: takesOf(name) - 1 }, (_, i) => `<button class="take" data-sound="${wav(render(name, i + 1))}">${i + 2}</button>`).join("");
    body += `<article><header><h3>${name}</h3><p>${use}</p></header>${before ? side(second ? (was.startsWith("3:") ? "Round 3" : "Before") : "Original", before, old) : `<div class="side none">No sound before</div>`}${side("Refined", after, now)}<footer>${before ? `<button class="both">Before, then after</button>` : ""}${more ? `<span>Other takes</span>${more}` : ""}<p>${change}</p></footer></article>`;
  }
}
const missing = names.filter((name) => !seen.has(name));
if (missing.length) throw new Error(`not on the page: ${missing}`);
await browser.close();

await writeFile(`${process.env.SHOTS}/sounds.json`, JSON.stringify(table));
await writeFile(`${process.env.SHOTS}/sounds.html`, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>SilentFiles sounds, before and after</title><style>
:root{color-scheme:dark}*{box-sizing:border-box}body{max-width:68rem;margin:auto;padding:1.5rem 1rem 4rem;background:#15171b;color:#f1f2f4;font:16px/1.5 system-ui,sans-serif}
h1{margin:0;font-size:2rem;line-height:1.1}h2{margin:2.5rem 0 .75rem;font-size:1.375rem}h3{margin:0;font:600 1rem ui-monospace,monospace}p{margin:0}body>p{max-width:60ch;margin:.5rem 0;color:#b8bdc4}
article{display:grid;grid-template-columns:13rem 1fr 1fr;gap:.5rem 1rem;align-items:start;padding:.875rem 0;border-top:1px solid #343941}header p{font-size:.875rem;color:#b8bdc4}
.side{display:grid;grid-template-columns:auto 1fr;gap:.25rem .75rem;align-items:center;min-width:0}.side small{grid-column:1/-1;color:#a3a9b1;font:.75rem/1.4 ui-monospace,monospace}.none{display:block;color:#a3a9b1;font-size:.875rem}
svg{display:block;width:100%;height:3rem;background:#0c1510;border-radius:4px}path{stroke:#c3edaa;stroke-width:1}
button{min-height:2.75rem;padding:0 .875rem;border:2px solid #767d87;border-radius:6px;background:#1e2227;color:inherit;font:600 .875rem system-ui;cursor:pointer}button:hover{background:#2b3037}button[aria-pressed=true]{background:#d6ff3f;color:#101114;border-color:#d6ff3f}button:focus-visible{outline:3px solid #d6ff3f;outline-offset:2px}
footer{grid-column:2/-1;display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}footer p{flex:1 1 18rem;font-size:.875rem}footer span{font-size:.8125rem;color:#a3a9b1}.take{min-width:2.75rem;padding:0}
@media(max-width:48rem){article{grid-template-columns:1fr}footer{grid-column:auto}}</style>
<h1>SilentFiles sounds, before and after</h1><p>"Original" is how it was, "Round 1" the first refinement. Round 2 follows the pictures and films, Round 3 is the static of the television, Round 4 is version 2.1. Sounds that run on repeat until you press again. The waveforms share one time scale per row. "One pitch" says how much of the sound sits on a single pitch: a beep is close to 100%.</p><p>The numbers are measured. How natural, pleasant or tiring a sound is, only your ears can tell.</p>${body}<script>
let now;const stop=()=>{if(!now)return;now.audio.pause();now.button.setAttribute("aria-pressed","false");now=undefined};
const start=(button)=>new Promise((done)=>{const same=now?.button===button;stop();if(same)return;const audio=new Audio(button.dataset.sound);audio.loop=button.dataset.loop==="true";now={audio,button};button.setAttribute("aria-pressed","true");audio.onended=()=>{if(now?.audio===audio)stop();done()};audio.play()});
addEventListener("click",async({target})=>{const b=target.closest("button");if(!b)return;if(b.dataset.sound)return start(b);const[x,y]=b.closest("article").querySelectorAll(".side button");if(x.dataset.loop==="true"){start(x);setTimeout(()=>now?.button===x&&start(y),2400);return}await start(x);setTimeout(()=>start(y),350)});
</script></html>`);
console.log(table.length, "sounds on the page");
