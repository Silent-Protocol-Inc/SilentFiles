// Reads from the logs of green CI runs how long every browser test took, for the shares in server.mjs.
// deno run -A tests/durations.mjs <run id>...   needs gh, signed in
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("durations.json", import.meta.url);
const all = JSON.parse(readFileSync(file, "utf8"));
const found = {};
for (const run of process.argv.slice(2)) {
  const log = execFileSync("gh", ["run", "view", run, "--log"], { encoding: "utf8", maxBuffer: 1e9 });
  for (const [, engine, size, part, seconds] of log.matchAll(/^Browser, (\w+)[^\t]*\t.*?Z (\w+) (\w+): ok, (\d+) s\r?$/gm)) ((found[engine] ??= {})[`${part} ${size}`] ??= []).push(Number(seconds));
}
for (const [engine, tests] of Object.entries(found)) {
  for (const [test, times] of Object.entries(tests)) {
    const [part, size] = test.split(" ");
    ((all[engine] ??= {})[part] ??= {})[size] = Math.round(times.reduce((sum, time) => sum + time, 0) / times.length);
  }
}
const lines = Object.entries(all).map(([engine, parts]) => `  "${engine}": {\n${Object.entries(parts).map(([part, sizes]) => `    "${part}": ${JSON.stringify(sizes)}`).join(",\n")}\n  }`);
writeFileSync(file, `{\n${lines.join(",\n")}\n}\n`);
console.log(Object.entries(found).map(([engine, tests]) => `${engine}: ${Object.keys(tests).length} tests`).join(", ") || "Nothing found");
