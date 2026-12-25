// Works with real servers over SFTP, FTP and FTPS, through the program and through the page.
//   docker build -t silentfiles-servers tests/servers && docker run -d --name servers silentfiles-servers
//   SERVERS=<its address> deno task test:servers
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { file, signIn, startServer } from "./server.mjs";

const host = process.env.SERVERS;
assert.ok(host, "Set SERVERS to the address of the test servers.");
const KINDS = { sftp: 22, ftp: 21, ftps: 2121 };
const only = process.argv.slice(2);
const kinds = Object.keys(KINDS).filter((kind) => !only.length || only.includes(kind));
const server = await startServer();
const send = await signIn(server);
const json = (method, path, body) => send(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const sum = (bytes) => createHash("sha256").update(bytes).digest("hex");
const expect = async (answer, status) => {
  const response = await answer;
  if (response.status !== status) throw new Error(`${response.url} answered ${response.status}, not ${status}: ${await response.text()}`);
  return response;
};
const names = async (path) => (await (await expect(send(`/api/list?path=${encodeURIComponent(path)}`), 200)).json()).entries.map(({ name }) => name).sort();
const put = (path, body, headers) => send(file(path), { method: "PUT", body, headers });
const get = async (path) => Buffer.from(await (await expect(send(file(path)), 200)).arrayBuffer());
/** Starts long work and waits for its end. */
async function work(path, body) {
  const { id } = await (await expect(json("POST", path, body), 200)).json();
  for (;;) {
    const [record] = await (await send(`/api/activity?id=${id}`)).json();
    if (record.state === "done") return record;
    if (record.state === "failed") throw new Error(`${path} failed: ${record.reason ?? record.problem ?? JSON.stringify(record)}`);
    await new Promise((done) => setTimeout(done, 40));
  }
}

async function connect(kind) {
  const about = { name: kind.toUpperCase(), kind, host, port: KINDS[kind], user: "tester", folder: kind, password: "correct horse" };
  if (kind !== "ftp") {
    // The key is shown before the password is sent, so a wrong password makes no difference yet.
    const unknown = await (await expect(json("POST", "/api/servers", { ...about, password: "wrong" }), 409)).json();
    assert.match(unknown.fingerprint, /^SHA256:/);
    assert.equal(unknown.changed, false);
    about.trusted = "SHA256:somebody-else";
    assert.equal((await (await expect(json("POST", "/api/servers", about), 409)).json()).changed, true);
    about.trusted = unknown.fingerprint;
  }
  const wrong = await json("POST", "/api/servers", { ...about, password: "wrong" });
  assert.ok(wrong.status >= 400, "A wrong password was accepted.");
  assert.match(await wrong.text(), /user name or password is wrong/);
  await expect(json("POST", "/api/servers", about), 204);
  const [saved] = (await (await send("/api/servers")).json()).filter((one) => one.name === about.name);
  assert.equal(saved.password, undefined, "The password went back to the page.");
  // Kept password: fine for the same address, never for another one.
  await expect(json("POST", "/api/servers", { ...about, password: "", before: about.name }), 204);
  const moved = await json("POST", "/api/servers", { ...about, password: "", host: "127.0.0.1", before: about.name });
  assert.match(await moved.text(), /type the password again/);
}

async function files(kind) {
  const home = `.servers/${kind.toUpperCase()}`;
  const top = `${home}/run ${Date.now()}`; // The test servers keep what earlier runs left.
  const made = await json("PUT", `/api/folder?path=${encodeURIComponent(top)}`);
  assert.ok(made.ok, `Creating a folder answered ${made.status}: ${await made.text()}`);
  const odd = "Kopi & teh #1 100% (naïve) 日本.txt";
  const first = await put(`${top}/${odd}`, "first");
  assert.ok(first.ok, `Saving a new file answered ${first.status}: ${await first.text()}`);
  assert.equal(String(await get(`${top}/${odd}`)), "first");
  assert.ok((await names(top)).includes(odd));

  // Writing over a file keeps the old one until the new one is whole, and leaves nothing behind.
  const again = await put(`${top}/${odd}`, "second", { "If-Match": (await send(file(`${top}/${odd}`))).headers.get("etag") ?? "*" });
  assert.ok(again.ok, `Saving again answered ${again.status}: ${await again.text()}`);
  assert.equal(String(await get(`${top}/${odd}`)), "second");
  assert.deepEqual((await names(top)).filter((name) => name.startsWith(".silentfiles")), []);

  await expect(json("PUT", `/api/folder?path=${encodeURIComponent(`${top}/box`)}`), 204).catch(() => {});
  assert.ok((await names(top)).includes("box"));
  assert.deepEqual(await names(`${top}/box`), []);

  // Large files there and back, unchanged
  const large = randomBytes(24 * 1024 * 1024);
  await writeFile(`${server.folder}/large-${kind}.bin`, large);
  await work("/api/copy", { from: `large-${kind}.bin`, to: `${top}/box/large.bin` });
  await work("/api/copy", { from: `${top}/box/large.bin`, to: `back-${kind}.bin` });
  assert.equal(sum(await readFile(`${server.folder}/back-${kind}.bin`)), sum(large));

  // A tree of folders
  await mkdir(`${server.folder}/tree-${kind}/a/b`, { recursive: true });
  await Promise.all(Array.from({ length: 40 }, (_, i) => writeFile(`${server.folder}/tree-${kind}/a/b/${i}.txt`, `file ${i}`)));
  await work("/api/copy", { from: `tree-${kind}`, to: `${top}/tree` });
  assert.equal((await names(`${top}/tree/a/b`)).length, 40);
  await work("/api/compress", { paths: [`${top}/tree`], format: "zip", subfolders: true, to: `${top}/tree.zip` });
  await work("/api/extract", { path: `${top}/tree.zip` });

  // Permissions, for one file and for everything in a folder. FTP does not say which ones an item has, so the same folder is
  // read over SFTP.
  const eye = { name: `EYE-${kind}`, kind: "sftp", host, port: KINDS.sftp, user: "tester", folder: kind, password: "correct horse" };
  eye.trusted = (await (await expect(json("POST", "/api/servers", eye), 409)).json()).fingerprint;
  await expect(json("POST", "/api/servers", eye), 204);
  const mode = async (path) => (await (await expect(send(`/api/details?path=${encodeURIComponent(path.replace(home, `.servers/${eye.name}`))}&count=false`), 200)).json()).mode & 0o777;
  await work("/api/rights", { paths: [`${top}/${odd}`], mode: 0o600, inside: false });
  assert.equal(await mode(`${top}/${odd}`), 0o600);
  await work("/api/rights", { paths: [`${top}/tree/a`], mode: 0o750, inside: true });
  assert.equal(await mode(`${top}/tree/a/b`), 0o750);
  assert.equal(await mode(`${top}/tree/a/b/7.txt`), 0o640, "A file in the folder got the wrong permissions.");

  // Moving within the server, and away from it
  const move = async (from, to) => {
    const answer = await json("POST", "/api/move", { from, to });
    if (answer.status === 204) return;
    const { id } = await (await expect(answer, 202)).json();
    for (;;) {
      const [record] = await (await send(`/api/activity?id=${id}`)).json();
      if (record.state === "done") return;
      assert.notEqual(record.state, "failed", JSON.stringify(record));
      await new Promise((done) => setTimeout(done, 40));
    }
  };
  await move(`${top}/${odd}`, `${top}/box/moved.txt`);
  await move(`${top}/box/moved.txt`, `moved-${kind}.txt`);
  assert.equal(String(await readFile(`${server.folder}/moved-${kind}.txt`)), "second");
  assert.deepEqual(await names(`${top}/box`), ["large.bin"]);

  // Many at once
  await Promise.all(Array.from({ length: 12 }, (_, i) => put(`${top}/box/${i}.txt`, `number ${i}`).then((r) => assert.ok(r.ok))));
  const back = await Promise.all(Array.from({ length: 12 }, (_, i) => get(`${top}/box/${i}.txt`)));
  back.forEach((text, i) => assert.equal(String(text), `number ${i}`));

  // Nothing leads out of the folder, and no name carries a second command.
  for (const path of [`${top}/../../secret`, `${top}/x\r\nDELE box`, `.servers/nobody/x`, `.servers/new`]) {
    const answer = await put(path, "x");
    assert.ok(answer.status >= 400 && answer.status < 500, `${JSON.stringify(path)} answered ${answer.status}`);
  }
  const trash = await send(`/api/trash?path=${encodeURIComponent(`${top}/box`)}`, { method: "POST" });
  assert.match(await trash.text(), /no trash/);
  for (const path of ["box", "tree"]) await expect(send(`/api/item?path=${encodeURIComponent(`${top}/${path}`)}`, { method: "DELETE" }), 204);
  assert.ok(!(await names(top)).includes("box"));
  await expect(send(`/api/item?path=${encodeURIComponent(top)}`, { method: "DELETE" }), 204);
}

/** The same through the page: connect, look around, remove. */
async function page() {
  const browser = await chromium.launch();
  const view = await (await browser.newContext({ baseURL: server.url, viewport: { width: 1280, height: 800 } })).newPage();
  const wrong = [];
  view.on("pageerror", (e) => wrong.push(e.message));
  const shot = async (name) => process.env.SHOTS && (await view.waitForTimeout(700), await view.screenshot({ path: `${process.env.SHOTS}/servers-${name}.png` }));
  await view.goto("/servers");
  await view.getByLabel("Password").first().fill(server.password);
  await view.getByRole("button", { name: "Sign in", exact: true }).click();
  await view.getByRole("heading", { name: "Servers", level: 1 }).waitFor();
  await shot("page");
  await view.getByRole("button", { name: "Connect a server" }).click();
  await view.getByLabel("Name", { exact: true }).fill("Office");
  await view.getByLabel("Address").fill(host);
  await view.getByLabel("User name").fill("tester");
  await view.getByLabel("Password", { exact: true }).fill("correct horse");
  await view.getByLabel("Start in this folder").fill("sftp");
  await shot("form");
  await view.getByRole("button", { name: "Connect", exact: true }).click();
  await view.getByRole("heading", { name: "Is this your server?" }).waitFor();
  await shot("key");
  await view.getByRole("button", { name: "Accept and connect" }).click();
  await view.getByRole("heading", { name: "Office", level: 1 }).waitFor();
  await shot("folder");
  await view.goto("/");
  await view.locator("tbody").getByRole("link", { name: "Servers", exact: true }).click();
  await view.locator("tbody").getByRole("link", { name: "Office", exact: true }).waitFor();
  await shot("all");
  await view.getByRole("link", { name: "Change servers" }).click();
  await view.getByRole("listitem").filter({ hasText: "Office" }).getByRole("button", { name: "Remove" }).click();
  await view.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await view.getByText("Office is removed.").waitFor();
  assert.deepEqual(wrong, []);
  await browser.close();
}

let failed = false;
const run = async (name, test) => {
  const from = performance.now();
  try {
    await test();
    console.log(`${name}: ok, ${Math.round(performance.now() - from)} ms`);
  } catch (e) {
    failed = true;
    console.log(`${name}: ${e.stack}`);
  }
};
await Promise.all([...kinds.map((kind) => run(kind, async () => (await connect(kind), await files(kind)))), ...(only.length && !only.includes("page") ? [] : [run("page", page)])]);
await server.stop();
process.exit(failed ? 1 : 0);
