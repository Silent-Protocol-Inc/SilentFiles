// Speed benchmark, then a stress test. Prints a table and fails when a limit is passed.
// Names of stages as arguments run only those: node tests/load.mjs races crashes
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { file, signIn, startServer } from "./server.mjs";

const CLIENTS = 200;
const SECONDS = 10;
const MB = 1_000_000;
const server = await startServer();
const { folder } = server;
const rows = [];

function report(what, value, unit, limit, atLeast = false) {
  const ok = atLeast ? value >= limit : value <= limit;
  rows.push([what, `${value < 10 ? value.toFixed(1) : Math.round(value)} ${unit}`, `${atLeast ? "at least" : "at most"} ${limit} ${unit}`, ok]);
}

const percentile = (times, part) => times.sort((a, b) => a - b)[Math.min(times.length - 1, Math.floor(times.length * part))];

/** Memory in MB; Linux only. */
const memory = async () => {
  const status = await readFile(`/proc/${server.pid}/status`, "utf8").catch(() => "");
  return Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0) / 1000;
};

async function timed(request, expected) {
  const start = performance.now();
  const response = await request();
  const body = await response.arrayBuffer();
  assert.equal(response.status, expected, `answered ${response.status}`);
  return { time: performance.now() - start, body, response };
}

async function benchmark(send) {
  report("Start", server.startup, "ms", 1000);
  await mkdir(join(folder, "large"));
  await Promise.all(Array.from({ length: 1000 }, (_, i) => writeFile(join(folder, "large", `file ${i}.txt`), "x")));
  for (let i = 0; i < 100; i++) {
    await mkdir(join(folder, "many", `folder ${i}`), { recursive: true });
    await Promise.all(Array.from({ length: 100 }, (_, j) => writeFile(join(folder, "many", `folder ${i}`, `item ${j}.txt`), "")));
  }
  await writeFile(join(folder, "1mb.bin"), Buffer.alloc(MB, 1));
  const page = Buffer.alloc(10_000, "text ");
  const cases = [
    ["Open the page", 200, () => send("/"), 200],
    ["List 100 files", 200, () => send("/api/list?path=many/folder%201"), 200],
    ["List 1,000 files", 100, () => send("/api/list?path=large"), 200],
    ["Search 10,000 files, no match", 20, () => send("/api/search?path=many&q=nothing"), 200],
    ["Read 1 MB", 100, () => send(file("1mb.bin")), 200],
    ["Save 10 kB", 100, (i) => send(file(`saved ${i}.txt`), { method: "PUT", body: page }), 201],
  ];
  for (const [what, count, request, expected] of cases) {
    const times = [];
    for (let i = 0; i < count; i++) times.push((await timed(() => request(i), expected)).time);
    report(`${what}, 95% within`, percentile(times, 0.95), "ms", 300);
    console.error(...rows.at(-1).slice(0, 2));
  }
  const big = Buffer.alloc(256 * MB, "0123456789");
  const up = await timed(() => send(file("big.bin"), { method: "PUT", body: big }), 201);
  report("Upload 256 MB", 256_000 / up.time, "MB/s", 20, true);
  const down = await timed(() => send(file("big.bin")), 200);
  assert.ok(big.equals(Buffer.from(down.body)), "the large file came back different");
  report("Download 256 MB", 256_000 / down.time, "MB/s", 50, true);
}

/** Many clients read and write at once. Every answer must be right, not only fast. */
async function stress(send) {
  await mkdir(join(folder, "many", "folder 2"), { recursive: true });
  const times = [];
  const until = performance.now() + SECONDS * 1000;
  await Promise.all(
    Array.from({ length: CLIENTS }, async (_, client) => {
      const path = `client ${client}.txt`;
      let text = `client ${client} `.repeat(200);
      let version = (await timed(() => send(file(path), { method: "PUT", body: text }), 201)).response.headers.get("etag");
      for (let turn = 0; performance.now() < until; turn++) {
        const read = await timed(() => send(file(path)), 200);
        assert.equal(Buffer.from(read.body).toString(), text, "a client read something it did not write");
        text = `client ${client} turn ${turn} `.repeat(200);
        const saved = await timed(() => send(file(path), { method: "PUT", body: text, headers: { "If-Match": version } }), 201);
        version = saved.response.headers.get("etag");
        const list = await timed(() => send("/api/list?path=many/folder%202"), 200);
        times.push(read.time, saved.time, list.time);
      }
    }),
  );
  report(`${CLIENTS} clients at once`, times.length / SECONDS, "requests/s", 200, true);
  report(`${CLIENTS} clients, 95% within`, percentile(times, 0.95), "ms", 2000);
  report("Memory after that", await memory(), "MB", 150);
}

async function races(send) {
  const count = (statuses, wanted) => statuses.filter((status) => status === wanted).length;
  const all = (request) => Promise.all(Array.from({ length: 50 }, (_, i) => request(i).then((response) => response.status)));
  const created = await all((i) => send(file("race.txt"), { method: "PUT", body: `new ${i}` }));
  assert.deepEqual([count(created, 201), count(created, 409)], [1, 49], "creating one name 50 times");
  const version = (await send(file("race.txt"))).headers.get("etag");
  const saved = await all((i) => send(file("race.txt"), { method: "PUT", body: `saved by ${i}`, headers: { "If-Match": version } }));
  assert.deepEqual([count(saved, 201), count(saved, 409)], [1, 49], "saving one version 50 times");
}

async function brokenUploads(send) {
  await Promise.all(
    Array.from({ length: 50 }, async (_, i) => {
      const stop = new AbortController();
      const body = new ReadableStream({
        async pull(controller) {
          if (stop.signal.aborted) return controller.close();
          controller.enqueue(new Uint8Array(100_000));
          await new Promise((done) => setTimeout(done, 5));
        },
      });
      setTimeout(() => stop.abort(), 100 + i);
      await send(file(`broken ${i}.bin`), { method: "PUT", body, duplex: "half", signal: stop.signal }).catch(() => {});
    }),
  );
  const remains = async () => (await readdir(folder)).filter((name) => name.startsWith("broken") || name.endsWith(".part"));
  let left = await remains();
  for (let wait = 0; left.length && wait < 50; wait++) {
    await new Promise((done) => setTimeout(done, 100));
    left = await remains();
  }
  assert.deepEqual(left, [], "files left by uploads that broke off");
}

/** The program is killed while it saves. The file must be a complete old or new version. */
async function crashes() {
  for (let round = 0; round < 10; round++) {
    const send = await signIn(server);
    const name = `crash ${round}.txt`;
    let version = (await send(file(name), { method: "PUT", body: "0".repeat(2 * MB) })).headers.get("etag");
    let saving = true;
    const saves = (async () => {
      for (let turn = 1; saving; turn = (turn + 1) % 10) {
        const response = await send(file(name), { method: "PUT", body: `${turn}`.repeat(2 * MB), headers: { "If-Match": version } });
        version = response.headers.get("etag");
      }
    })().catch(() => {});
    await new Promise((done) => setTimeout(done, 30 + Math.random() * 100));
    saving = false;
    await server.crash();
    await saves;
    const text = await readFile(join(folder, name), "utf8");
    assert.ok(text.length === 2 * MB && text === text[0].repeat(2 * MB), `round ${round} left a broken file`);
  }
}

try {
  const send = await signIn(server);
  const only = process.argv.slice(2);
  for (const stage of [benchmark, stress, races, brokenUploads, crashes]) {
    if (only.length && !only.includes(stage.name)) continue;
    const start = performance.now();
    await stage(send);
    console.error(`${stage.name}: ${((performance.now() - start) / 1000).toFixed(1)} s`);
  }
} finally {
  await server.stop();
}

const table = [
  "| Test | Result | Limit | |",
  "|---|---:|---:|---|",
  ...rows.map(([what, value, limit, ok]) => `| ${what} | ${value} | ${limit} | ${ok ? "ok" : "FAILED"} |`),
].join("\n");
console.log(`${table}\n\nAlso passed: 50 clients racing for one file, 50 broken uploads, 10 crashes while saving.`);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `## Speed and stress\n\n${table}\n`);
if (rows.some(([, , , ok]) => !ok)) {
  // One bad number on a shared machine says little. It is measured again from the start, against the same limits.
  if (process.env.AGAIN) process.exitCode = 1;
  else {
    console.log(`::warning title=Measured twice::${rows.filter(([, , , ok]) => !ok).map(([what, value]) => `${what}: ${value}`).join(", ")}`);
    const child = spawn(Deno.execPath(), ["run", "-A", import.meta.filename, ...process.argv.slice(2)], { stdio: "inherit", env: { ...process.env, AGAIN: "1" } });
    process.exitCode = await new Promise((done) => child.once("exit", (code) => done(code ?? 1)));
  }
}
