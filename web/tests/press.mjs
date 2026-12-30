// Presses every button on every kind of page and fails when one takes longer than 500 ms to respond.
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { shareOf, signIn, startServer } from "./server.mjs";

const server = await startServer({ env: { SILENTFILES_UPDATES: "http://127.0.0.1:9/" } });
await mkdir(join(server.folder, "Documents/Letters"), { recursive: true });
for (let i = 1; i <= 8; i++) await writeFile(join(server.folder, `Documents/note ${i}.md`), "# Note\n");
const { cookie } = await signIn(server);
const [name, value] = cookie.split("=");
const session = { name, value, domain: "127.0.0.1", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Strict" };
const state = join(server.outside, "session.json");
await writeFile(state, JSON.stringify({ cookies: [session], origins: [] }));
const config = join(server.outside, "press.json");
// Paths as arguments press only those pages, so that several runs can share the work.
const all = ["/", "/browse/Documents", "/browse/Documents/note%201.md", "/browse/.trash", "/browse/missing", "/settings", "/more", "/activity", "/shortcuts", "/access", "/servers", "/shares", "/git", "/roadmap", "/about"];
const pages = shareOf(process.argv.length > 2 ? process.argv.slice(2) : all);
const runs = [...(pages.includes("/") ? [{ pages: ["/"] }] : []), { pages, storageState: state }];
await writeFile(config, JSON.stringify({ baseUrl: server.url, runs, report: join(server.outside, "report.json"), skipText: "sign out|^upload$" }));
// Upload opens the file window of the system, which a browser without a screen can't show.
const script = new URL("press-budget.mjs", import.meta.url).pathname;
const child = spawn(Deno.execPath(), ["run", "-A", script, config], { stdio: "inherit" });
process.exitCode = await new Promise((done) => child.once("exit", done));
await server.stop();
