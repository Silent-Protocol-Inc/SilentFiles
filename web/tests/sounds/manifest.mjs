// Writes the table of all sounds into docs/sounds.md, from foley.js itself. With --check it only says whether it is up to date.
import { RATE, familyOf, loops, names, objectOf, render, takesOf } from "../../foley.js";
import { EVENTS, GROUPS } from "./about.js";

const MADE = { cap: "keycap", shell: "hollow plastic shell", cartridge: "video tape", case: "cabinet", steel: "steel catch", relay: "relay", spring: "spring", chain: "chain", magnet: "coil", rub: "friction", motor: "motor", mains: "mains hum", snow: "static", burst: "tearing static", charge: "charge" };
const source = await Deno.readTextFile(new URL("../../foley.js", import.meta.url));
/** Everything an entry of foley.js strikes, rubs or turns, in the order of the text */
function madeOf(name) {
  const from = source.search(new RegExp(`^  ${name}: `, "m"));
  const next = source.slice(from + 3).search(/^  (\w+: |\/\*\*|\/\/)|^};/m);
  const text = source.slice(from, from + 3 + next).replaceAll("clunk(", 'lever t.strike(0, "shell") t.strike(0, "case") t.strike(0, "steel")').replaceAll("reel(", "t.motor(").replace(/hiss: \S+/, "t.snow(").replace(/flap: \S+/, '"shell"');
  return [...new Set([...text.matchAll(/"(\w+)"|t\.(rub|motor|mains|snow|burst|charge)\(/g)].map(([, body, way]) => MADE[body ?? way]).filter(Boolean))].join(", ");
}
let table = "";
for (const [group, sounds] of Object.entries(GROUPS)) {
  table += `\n### ${group}\n\n| Sound | Heard when | Made of | Object | Family | Length | Peak | Takes |\n|---|---|---|---|---|---|---|---|\n`;
  for (const [name, [, use]] of Object.entries(sounds)) {
    const samples = render(name);
    const peak = samples.reduce((most, s) => Math.max(most, Math.abs(s)), 0);
    table += `| \`${name}\` | ${use.replace(/\. Runs on$/, "")} | ${madeOf(name)} | ${objectOf(name)} | ${familyOf(name)} | ${loops(name) ? "runs on" : `${(samples.length / RATE).toFixed(2)} s`} | ${peak.toFixed(2)} | ${takesOf(name)} |\n`;
  }
}
table += "\n## Names of the specification\n\n| Name | Sound | Event, or why there is none |\n|---|---|---|\n";
for (const [id, sound, event] of EVENTS) {
  if (sound && !names.includes(sound)) throw new Error(`${id} has no sound ${sound}`);
  table += `| \`${id}\` | ${sound ? `\`${sound}\`` : "none"} | ${event} |\n`;
}
const missing = names.filter((name) => !Object.values(GROUPS).some((sounds) => name in sounds));
if (missing.length) throw new Error(`not described in about.js: ${missing}`);
const file = new URL("../../../docs/sounds.md", import.meta.url);
const old = await Deno.readTextFile(file);
const text = `${old.slice(0, old.indexOf("<!-- table -->"))}<!-- table -->\n${table}`;
if (!Deno.args.includes("--check")) await Deno.writeTextFile(file, text);
else if (text !== old) throw new Error("docs/sounds.md is out of date. Run: deno task sounds");
