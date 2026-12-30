// Starts the real program on a new, empty folder. Used by every test in this folder.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "../../..");
export const built = resolve(process.env.SILENTFILES_BIN ?? join(root, "target/release/silentfiles"));
export const password = "correct horse battery";

/** Seconds that every test took on GitHub, by engine, part and size. Written by tests/durations.mjs. */
export const durations = JSON.parse(readFileSync(new URL("durations.json", import.meta.url)));

/**
 * The part of the work that falls to this machine: SHARD=2/5 takes the second of five, and all five together take everything.
 * The longest goes first, each to the machine with the least to do. What was never measured counts as 20 seconds.
 */
export function shareOf(all, secondsOf = () => 1, shard = process.env.SHARD ?? "1/1") {
  const [mine, of] = shard.split("/").map(Number);
  assert.ok(mine >= 1 && mine <= of, `SHARD=${shard} is no share`);
  const machines = Array.from({ length: of }, () => ({ load: 0, work: [] }));
  const weighed = all.map((one) => [one, secondsOf(one) ?? 20]).sort((a, b) => b[1] - a[1]);
  for (const [one, seconds] of weighed) {
    const free = machines.reduce((least, machine) => (machine.load < least.load ? machine : least));
    free.load += seconds;
    free.work.push(one);
  }
  return machines[mine - 1].work;
}

/** `outside` is next to the served folder: nothing in it may ever be reachable. */

export async function startServer({ program = built, env = {} } = {}) {
  const outside = await mkdtemp(join(tmpdir(), "silentfiles-"));
  const folder = join(outside, "files");
  await mkdir(folder);
  const started = performance.now();
  let child, url;
  const run = async () => {
    const all = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      SILENTFILES_PASSWORD: password,
      SILENTFILES_ADDR: "127.0.0.1:0",
      SILENTFILES_DATA: join(outside, "data"),
      ...env,
    };
    child = spawn(program, [folder], {
      env: Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined)),
      stdio: ["ignore", "pipe", "inherit"],
    });
    url = await new Promise((ready, failed) => {
      child.once("error", failed);
      child.once("exit", (code) => failed(new Error(`silentfiles stopped with code ${code}`)));
      let output = "";
      child.stdout.on("data", (text) => {
        output += text;
        const found = /http:\/\/\S+/.exec(output);
        if (found) ready(found[0]);
      });
    });
  };
  await run();
  const startup = performance.now() - started;
  const end = async (signal) => {
    if (child.exitCode !== null || child.signalCode) return;
    const exit = new Promise((done) => child.once("exit", done));
    child.kill(signal);
    await exit;
  };
  return {
    folder,
    outside,
    password,
    startup,
    get url() {
      return url;
    },
    get pid() {
      return child.pid;
    },
    /** Ends the program without warning, then starts it again on the same folder. */
    async crash() {
      await end("SIGKILL");
      await run();
    },
    async stop() {
      await end("SIGTERM");
      await rm(outside, { recursive: true, force: true });
    },
  };
}

/** Signs in and returns a `fetch` that sends the session. */
export async function signIn(server) {
  const headers = { "X-SilentFiles": "1", "Content-Type": "application/json" };
  const response = await fetch(`${server.url}/api/login`, { method: "POST", headers, body: JSON.stringify({ password }) });
  if (response.status !== 204) throw new Error(`sign-in answered ${response.status}`);
  const cookie = response.headers.get("set-cookie").split(";")[0];
  const send = (path, { headers, ...options } = {}) => fetch(server.url + path, { ...options, headers: { Cookie: cookie, "X-SilentFiles": "1", ...headers } });
  return Object.assign(send, { cookie });
}

export const file = (path) => `/api/file?path=${encodeURIComponent(path)}`;
