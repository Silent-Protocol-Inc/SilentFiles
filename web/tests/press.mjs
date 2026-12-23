// Presses every button on every kind of page and fails when one takes longer than 500 ms to respond.
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { signIn, startServer } from "./server.mjs";

const server = await startServer();
await mkdir(join(server.folder, "Documents/Letters"), { recursive: true });
for (let i = 1; i <= 8; i++) await writeFile(join(server.folder, `Documents/note ${i}.md`), "# Note\n");
const { cookie } = await signIn(server);
const [name, value] = cookie.split("=");
const session = { name, value, domain: "127.0.0.1", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Strict" };
const state = join(server.outside, "session.json");
await writeFile(state, JSON.stringify({ cookies: [session], origins: [] }));
const config = join(server.outside, "press.json");
const pages = ["/", "/browse/Documents", "/browse/Documents/note%201.md", "/browse/.trash", "/browse/missing"];
const runs = [{ pages: ["/"] }, { pages, storageState: state }];
await writeFile(config, JSON.stringify({ baseUrl: server.url, runs, report: join(server.outside, "report.json"), skipText: "sign out" }));
const script = new URL("press-budget.mjs", import.meta.url).pathname;
const child = spawn(Deno.execPath(), ["run", "-A", script, config], { stdio: "inherit" });
process.exitCode = await new Promise((done) => child.once("exit", done));
await server.stop();
