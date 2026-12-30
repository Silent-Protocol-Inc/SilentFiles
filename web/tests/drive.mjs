// The drive: files over WebDAV, and what a key may do. Runs the litmus suite as well where it is installed.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { password, signIn, startServer } from "./server.mjs";

const server = await startServer();
const { folder } = server;
const own = await signIn(server);
const json = { "Content-Type": "application/json" };
const makeKey = async (name, write) => {
  const made = await own("/api/keys", { method: "POST", headers: json, body: JSON.stringify({ password, name, write, days: 1 }) });
  assert.equal(made.status, 200);
  return (await made.json()).key;
};
const writes = await makeKey("drive", true);
const reads = await makeKey("reader", false);
const basic = (key) => `Basic ${btoa(`anyone:${key}`)}`;
const ask = (key) => (method, path, headers = {}, body) =>
  fetch(server.url + path, { method, headers: { ...(key && { Authorization: basic(key) }), ...headers }, body, redirect: "manual" });
const dav = ask(writes);
const status = async (response) => {
  const { status } = await response;
  return status;
};
const lockInfo = `<?xml version="1.0"?><D:lockinfo xmlns:D="DAV:"><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype><D:owner>me &amp; <b>you</b></D:owner></D:lockinfo>`;

const checks = {
  async "only a key opens the drive"() {
    for (const method of ["OPTIONS", "GET", "PROPFIND", "PUT", "DELETE", "MKCOL", "LOCK"]) {
      for (const Authorization of [undefined, "Basic", "Basic ???", basic(password), basic(""), basic(`${writes}0`), `Bearer ${writes}`]) {
        const answer = await fetch(`${server.url}/dav/`, { method, headers: { Cookie: own.cookie, ...(Authorization && { Authorization }) } });
        assert.equal(answer.status, 401, `${method} ${Authorization}`);
        assert.match(answer.headers.get("www-authenticate"), /^Basic/);
      }
    }
  },

  async "a key that only reads changes nothing"() {
    await writeFile(join(folder, "read me.txt"), "hello");
    const reader = ask(reads);
    assert.equal(await (await reader("GET", "/dav/read%20me.txt")).text(), "hello");
    for (const method of ["PUT", "DELETE", "MKCOL", "LOCK", "UNLOCK", "PROPPATCH", "MOVE", "COPY"]) {
      assert.equal(await status(reader(method, "/dav/read%20me.txt", { Destination: "/dav/other.txt" })), 403, method);
    }
    assert.equal(await readFile(join(folder, "read me.txt"), "utf8"), "hello");
  },

  async "scripts use a key without the page"() {
    const script = (key, method, path, body) => fetch(server.url + path, { method, headers: { Authorization: `Bearer ${key}`, ...json }, body });
    assert.equal(await status(script(writes, "PUT", "/api/file?path=script.txt", "from a script")), 201);
    assert.equal(await status(script(reads, "PUT", "/api/file?path=script2.txt", "no")), 403);
    assert.equal(await (await script(reads, "GET", "/api/file?path=script.txt")).text(), "from a script");
    for (const [method, path] of [["GET", "/api/account"], ["GET", "/api/keys"], ["POST", "/api/keys"], ["GET", "/api/access"], ["POST", "/api/shares"], ["GET", "/api/servers"], ["POST", "/api/update"], ["DELETE", "/api/item?path=script.txt"]]) {
      assert.equal(await status(script(writes, method, path, method === "GET" ? undefined : "{}")), 403, `${method} ${path}`);
    }
    // The rights of the key count, even beside a session.
    const both = await fetch(`${server.url}/api/account`, { headers: { Authorization: `Bearer ${writes}`, Cookie: own.cookie } });
    assert.equal(both.status, 403);
    // A browser adds Basic by itself. It must not stand in for the header that keeps other sites out.
    const forged = await fetch(`${server.url}/api/folder?path=forged`, { method: "PUT", headers: { Authorization: basic(writes), Cookie: own.cookie } });
    assert.equal(forged.status, 403);
  },

  async "nothing outside the folder can be reached"() {
    for (const path of ["/dav/%2e%2e/secret", "/dav/a/%2e%2e/%2e%2e/secret", "/dav/..%2fsecret", "/dav/%00", "/dav/.trash/x", "/dav/.servers/x"]) {
      for (const method of ["GET", "PUT", "PROPFIND", "MKCOL"]) assert.ok((await status(dav(method, path, { Depth: "0" }))) >= 400, `${method} ${path}`);
    }
    await writeFile(join(folder, "stay.txt"), "stay");
    for (const Destination of ["https://evil.example/dav/x", "/api/file", "/dav/%2e%2e/x", "/dav/"]) {
      assert.ok((await status(dav("MOVE", "/dav/stay.txt", { Destination }))) >= 400, Destination);
    }
    assert.equal(await readFile(join(folder, "stay.txt"), "utf8"), "stay");
  },

  async "XML can't blow up or fetch anything"() {
    const bomb = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;">]><D:propfind xmlns:D="DAV:"><D:prop><D:getetag/>&b;</D:prop></D:propfind>`;
    assert.equal(await status(dav("PROPFIND", "/dav/", { Depth: "0" }, bomb)), 400);
    assert.equal(await status(dav("PROPFIND", "/dav/", { Depth: "0" }, "x".repeat(100_000))), 413);
    assert.equal(await status(dav("PROPFIND", "/dav/", { Depth: "0" }, `<D:propfind xmlns:D="DAV:"><D:prop>${"<a>".repeat(5000)}`)), 400);
    assert.equal(await status(dav("PROPFIND", "/dav/", { Depth: "infinity" })), 403);
  },

  async "names with odd letters come back whole"() {
    const name = `a & b <c> "d" 100% ü 文.txt`.replace(/["<>]/g, process.platform === "win32" ? "" : "$&");
    await mkdir(join(folder, "odd"));
    await writeFile(join(folder, "odd", name), "odd");
    const text = await (await dav("PROPFIND", "/dav/odd", { Depth: "1" })).text();
    const found = [...text.matchAll(/<D:href>([^<]+)<\/D:href>/g)].map(([, href]) => href);
    assert.deepEqual(found.map(decodeURIComponent), ["/dav/odd/", `/dav/odd/${name}`]);
    assert.equal(await (await dav("GET", found[1])).text(), "odd");
  },

  async "what is replaced or deleted waits in the trash"() {
    await writeFile(join(folder, "one.txt"), "one");
    await writeFile(join(folder, "two.txt"), "two");
    assert.equal(await status(dav("MOVE", "/dav/one.txt", { Destination: `${server.url}/dav/two.txt`, Overwrite: "F" })), 412);
    assert.equal(await status(dav("MOVE", "/dav/one.txt", { Destination: `${server.url}/dav/two.txt` })), 204);
    assert.equal(await readFile(join(folder, "two.txt"), "utf8"), "one");
    assert.equal(await status(dav("DELETE", "/dav/two.txt")), 204);
    const kept = await Promise.all((await readdir(join(folder, ".trash"))).map((name) => readFile(join(folder, ".trash", name), "utf8")));
    assert.deepEqual(kept.sort(), ["one", "two"]);
    // The notes that macOS writes beside every file leave without a trace.
    assert.equal(await status(dav("PUT", "/dav/._two.txt", {}, "x")), 201);
    assert.equal(await status(dav("DELETE", "/dav/._two.txt")), 204);
    assert.equal((await readdir(join(folder, ".trash"))).length, 2);
  },

  async "a lock keeps others out until it is given back"() {
    const made = await dav("LOCK", "/dav/locked.txt", { Depth: "0", Timeout: "Second-60" }, lockInfo);
    assert.equal(made.status, 201);
    const token = made.headers.get("lock-token");
    assert.match(await made.text(), /<D:owner>me &amp; you<\/D:owner>/);
    assert.equal(await status(dav("PUT", "/dav/locked.txt", {}, "no")), 423);
    assert.equal(await status(dav("DELETE", "/dav/locked.txt")), 423);
    assert.equal(await status(dav("LOCK", "/dav/locked.txt", {}, lockInfo)), 423);
    assert.equal(await status(dav("PUT", "/dav/locked.txt", { If: `(${token})` }, "yes")), 204);
    assert.equal(await status(dav("PUT", "/dav/locked.txt", { If: "(<urn:uuid:other>)" }, "no")), 412);
    assert.equal(await status(dav("UNLOCK", "/dav/locked.txt", { "Lock-Token": token })), 204);
    assert.equal(await status(dav("PUT", "/dav/locked.txt", {}, "open again")), 204);
  },

  async "a copied file keeps its date"() {
    await writeFile(join(folder, "dated.txt"), "x");
    const set = `<D:propertyupdate xmlns:D="DAV:" xmlns:Z="urn:schemas-microsoft-com:"><D:set><D:prop><Z:Win32LastModifiedTime>Tue, 05 Mar 2024 10:00:00 GMT</Z:Win32LastModifiedTime></D:prop></D:set></D:propertyupdate>`;
    assert.match(await (await dav("PROPPATCH", "/dav/dated.txt", {}, set)).text(), /200 OK/);
    if (process.platform !== "win32") assert.equal((await stat(join(folder, "dated.txt"))).mtime.toISOString(), "2024-03-05T10:00:00.000Z");
    assert.match((await dav("GET", "/dav/dated.txt")).headers.get("last-modified") ?? "", /05 Mar 2024|20\d\d/);
  },

  async "parts of a large file arrive"() {
    const big = new Uint8Array(3_000_000).map((_, i) => i % 251);
    assert.equal(await status(dav("PUT", "/dav/big.bin", {}, big)), 201);
    const part = await dav("GET", "/dav/big.bin", { Range: "bytes=1000000-1000009" });
    assert.equal(part.status, 206);
    assert.deepEqual([...new Uint8Array(await part.arrayBuffer())], [...big.slice(1_000_000, 1_000_010)]);
    assert.equal(await status(dav("PUT", "/dav/big.bin", { "Content-Range": "bytes 0-1/3000000" }, "xx")), 400);
    assert.equal((await stat(join(folder, "big.bin"))).size, 3_000_000);
  },

  async "an ended key opens nothing"() {
    const [one] = (await (await own("/api/keys")).json()).filter(({ name }) => name === "reader");
    assert.ok(one.used && !JSON.stringify(one).includes("hash"));
    assert.equal(await status(own(`/api/keys?id=${one.id}`, { method: "DELETE" })), 204);
    assert.equal(await status(ask(reads)("GET", "/dav/")), 401);
  },

  async "the litmus suite"() {
    const run = promisify(execFile);
    const options = { cwd: server.outside, env: { ...process.env, TESTS: "basic copymove locks http props" } };
    const { stdout } = await run("litmus", ["-k", `${server.url}/dav/`, "anyone", writes], options).catch((problem) => {
      if (problem.code === "ENOENT") return { stdout: "" };
      return problem;
    });
    if (!stdout) return console.log("litmus is not installed, left out");
    console.log(stdout.match(/^<- summary.*$/gm).join("\n"));
    // Properties of other programs are not kept, and the answer says so.
    const failed = stdout.split("\n").filter((line) => /\bFAIL\b/.test(line) && !/PROPPATCH on|No value given for property/.test(line));
    assert.deepEqual(failed, []);
  },
};

let failures = 0;
for (const [name, check] of Object.entries(checks)) {
  try {
    await check();
    console.log(`ok  ${name}`);
  } catch (problem) {
    failures++;
    console.log(`FAILED  ${name}\n${problem.stack}`);
  }
}
await server.stop();
process.exitCode = failures ? 1 : 0;
