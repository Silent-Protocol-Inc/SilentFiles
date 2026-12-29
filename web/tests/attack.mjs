// Attacks the running program the way a stranger, another website or a stolen link would.
import assert from "node:assert/strict";
import { mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import { join } from "node:path";
import { file, signIn, startServer } from "./server.mjs";

const SECRET = "only outside the served folder";
const server = await startServer();
const { folder, outside } = server;
const secret = join(outside, "secret.txt");
await writeFile(secret, SECRET);
await writeFile(join(folder, "note.txt"), "note");
await mkdir(join(folder, "docs"));
const canLink = await symlink(outside, join(folder, "escape"), "dir").then(() => true, () => false);
if (canLink) await symlink(secret, join(folder, "escape.txt"));

const json = { "Content-Type": "application/json" };
/** Every private route, read from the source of the program, so that a new one can't be forgotten here. */
const source = (await readFile(new URL("../../src/web.rs", import.meta.url), "utf8")).split("let private = ")[1].split("let public = ")[0];
const ROUTES = [...source.matchAll(/\.route\("([^"]+)", ([^\n]+)\)/g)].flatMap(([, path, handlers]) =>
  [...handlers.matchAll(/\b(get|post|put|patch|delete)\(/g)].map(([, method]) => [method.toUpperCase(), path]),
);
assert.ok(ROUTES.length > 35, `only ${ROUTES.length} routes found`);

/** Sends a path exactly as written; `fetch` would tidy it first. */
const raw = (path, headers = {}) =>
  new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port: new URL(server.url).port, path, headers }, async (response) => {
        let body = "";
        for await (const part of response) body += part;
        resolve({ status: response.statusCode, headers: response.headers, body });
      })
      .on("error", reject);
  });

const checks = {
  async "strangers get nothing"() {
    for (const [method, path] of ROUTES) {
      for (const cookie of ["", "silentfiles=", `silentfiles=${"0".repeat(64)}`, "silentfiles=../../etc/passwd"]) {
        const response = await fetch(server.url + path, {
          method,
          headers: { ...json, "X-SilentFiles": "1", Cookie: cookie },
        });
        assert.equal(response.status, 401, `${method} ${path}`);
        assert.equal(await response.text(), "");
      }
    }
  },

  async "other websites cannot act for the owner"(send) {
    for (const [method, path] of ROUTES.filter(([method]) => method !== "GET")) {
      const response = await fetch(server.url + path, {
        method,
        headers: { ...json, Cookie: send.cookie, Origin: "https://evil.example" },
      });
      assert.equal(response.status, 403, `${method} ${path}`);
    }
    const preflight = await fetch(`${server.url}/api/move`, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example", "Access-Control-Request-Headers": "x-silentfiles" },
    });
    assert.equal(preflight.headers.get("access-control-allow-origin"), null);
    assert.equal(preflight.headers.get("access-control-allow-headers"), null);
  },

  async "no path leaves the folder"(send) {
    const ways = [
      "../secret.txt",
      "docs/../../secret.txt",
      "./../secret.txt",
      "....//secret.txt",
      "..\\secret.txt",
      "docs\\..\\..\\secret.txt",
      "%2e%2e/secret.txt",
      "..%2fsecret.txt",
      "..\0/secret.txt",
      "note.txt\0",
      secret,
      `//${secret}`,
      `file://${secret}`,
      "/etc/passwd",
      "C:\\Windows\\win.ini",
      "x".repeat(5000),
    ];
    if (canLink) ways.push("escape/secret.txt", "escape.txt", "escape/new.txt");
    for (const path of ways) {
      const at = encodeURIComponent(path);
      const tries = [
        send(file(path)),
        send(`/api/list?path=${at}`),
        send(`/api/folder?path=${at}/x`, { method: "PUT" }),
        send(`/api/item?path=${at}`, { method: "DELETE" }),
        send(`/api/file?path=${at}`, { method: "PUT", body: "changed", headers: { "If-Match": '"0-0"' } }),
        send("/api/move", { method: "POST", headers: json, body: JSON.stringify({ from: path, to: `docs/${crypto.randomUUID()}` }) }),
        send("/api/move", { method: "POST", headers: json, body: JSON.stringify({ from: "none", to: path }) }),
        send(`/api/git?path=${at}`),
        send(`/api/git/create?path=${at}`, { method: "POST" }),
      ];
      for (const [number, response] of (await Promise.all(tries)).entries()) {
        const text = await response.text();
        assert.ok(!text.includes(SECRET), `try ${number} read ${path}`);
        // Moving or deleting a link does so to the link itself, never what it points to.
        const link = [3, 5].includes(number) && path === "escape.txt";
        assert.ok(link || (response.status >= 400 && response.status < 500), `try ${number} on ${path}: ${response.status}`);
      }
    }
    for (const path of ["/assets/../../secret.txt", "/assets/..%2f..%2fsecret.txt", "/browse/../../secret.txt", "//secret.txt"]) {
      assert.ok(!(await raw(path, { Cookie: send.cookie })).body.includes(SECRET), path);
    }
    assert.equal(await readFile(secret, "utf8"), SECRET);
    assert.deepEqual((await readdir(outside)).sort(), ["data", "files", "secret.txt"]);
  },

  async "long work stays in the folder too"(send) {
    const tries = [];
    for (const path of ["../secret.txt", secret, "docs/../../secret.txt", ...(canLink ? ["escape/secret.txt"] : [])]) {
      tries.push(
        ["/api/copy", { from: path, to: "docs/copied.txt" }],
        ["/api/copy", { from: "note.txt", to: path }],
        ["/api/extract", { path }],
        ["/api/compress", { paths: [path], format: "zip", subfolders: true, to: "docs/packed.zip" }],
        ["/api/compress", { paths: ["note.txt"], format: "zip", subfolders: true, to: path }],
      );
    }
    for (const [address, body] of tries) {
      const answer = await send(address, { method: "POST", headers: json, body: JSON.stringify(body) });
      if (answer.status >= 400) continue;
      const { id } = await answer.json();
      let record;
      do [record] = await (await send(`/api/activity?id=${id}`)).json();
      while (record.state === "running" && (await new Promise((next) => setTimeout(next, 20)), true));
      assert.equal(record.state, "failed", `${address} ${JSON.stringify(body)}`);
    }
    assert.equal(await readFile(secret, "utf8"), SECRET);
    const left = await readdir(join(folder, "docs"));
    assert.ok(!left.some((name) => /copied|packed/.test(name)), left.join());
  },

  async "deleting follows no links"(send) {
    if (canLink) {
      await symlink(outside, join(folder, "link"), "dir");
      const { path } = await (await send("/api/trash?path=link", { method: "POST" })).json();
      assert.ok((await send(`/api/item?path=${path}/secret.txt`, { method: "DELETE" })).status >= 400);
      assert.equal((await send(`/api/item?path=${path}`, { method: "DELETE" })).status, 204);
      assert.equal(await readFile(secret, "utf8"), SECRET);
    }
    for (const path of ["", ".trash", ".trash/", ".trash/../docs", "docs/.."]) {
      const response = await send(`/api/item?path=${encodeURIComponent(path)}`, { method: "DELETE" });
      assert.equal(response.status, 400, path);
    }
    for (const path of ["", ".trash"]) assert.equal((await send(`/api/trash?path=${path}`, { method: "POST" })).status, 400);
    assert.equal(await readFile(join(folder, "note.txt"), "utf8"), "note");
  },

  async "a preview shows its own folder and nothing else"() {
    const send = await signIn(server);
    await mkdir(join(folder, "site"), { recursive: true });
    await writeFile(join(folder, "site", "index.html"), "<h1>site</h1>");
    await writeFile(join(folder, "site", ".env"), SECRET);
    const { id, address } = await (await send("/api/live", { method: "POST", headers: json, body: JSON.stringify({ path: "site/index.html" }) })).json();
    assert.match(id, /^[0-9a-f]{48}$/);
    const page = await raw(address);
    assert.equal(page.status, 200);
    assert.match(page.headers["content-security-policy"], /sandbox/);
    assert.ok(!page.headers["content-security-policy"].includes("allow-same-origin"));
    for (const path of [".env", "../note.txt", "..%2fnote.txt", "%2e%2e/note.txt", "../../secret.txt", ".%2fx/../../note.txt"]) {
      const answer = await raw(`/live/${id}/${path}`);
      assert.ok(answer.status >= 400 && !answer.body.includes("note") && !answer.body.includes(SECRET), `${path}: ${answer.status}`);
    }
    assert.ok((await raw(`/live/${"0".repeat(48)}/index.html`)).status >= 400);
    await send("/api/logout", { method: "POST" });
    assert.ok((await raw(address)).status >= 400, "the preview outlived the session");
  },

  async "only Git addresses are cloned"(send) {
    for (const address of ["ext::sh -c touch% /tmp/hacked", "file:///etc", "--upload-pack=touch /tmp/hacked", "-u", "/etc", "fd::17", "ftp://example.com/x", ""]) {
      const { id } = await (await send("/api/git/clone", { method: "POST", headers: json, body: JSON.stringify({ address, into: `clone-${crypto.randomUUID()}` }) })).json();
      let record;
      do [record] = await (await send(`/api/activity?id=${id}`)).json();
      while (record.state === "running" && (await new Promise((next) => setTimeout(next, 20)), true));
      assert.equal(record.state, "failed", address);
    }
  },

  async "saved servers never give their secrets back"(send) {
    for (const name of ["", ".", "..", "a/b", "a\\b", "a\nb", ".hidden/x"]) {
      const body = JSON.stringify({ name, kind: "ftp", host: "127.0.0.1", port: 9, user: "u", password: SECRET });
      assert.ok((await send("/api/servers", { method: "POST", headers: json, body })).status >= 400, JSON.stringify(name));
    }
    assert.ok(!(await (await send("/api/servers")).text()).includes(SECRET));
    for (const log of ["/api/activity", "/api/access", "/api/account"]) {
      const text = await (await send(log)).text();
      assert.ok(!text.includes(server.password) && !text.includes(SECRET), log);
    }
  },

  async "the account changes only with the password"(send) {
    for (const [path, body] of [
      ["/api/account/email", { email: "thief@example.com" }],
      ["/api/account/password", { new: "a password of the thief" }],
      ["/api/account/two-step", {}],
      ["/api/account/two-step/off", {}],
      ["/api/account/passkey", {}],
    ]) {
      const response = await send(path, { method: "POST", headers: json, body: JSON.stringify({ ...body, password: "not the password" }) });
      assert.ok(response.status >= 400 && response.status < 500, `${path}: ${response.status}`);
    }
    assert.equal((await send("/api/list")).status, 200);
  },

  async "stored pages never run as this site"(send) {
    for (const name of ["page.html", "drawing.svg", "script.js", "page.xhtml", "page.HTML", "none"]) {
      await send(file(name), { method: "PUT", body: "<script>alert(1)</script>" });
      const { headers } = await send(file(name));
      assert.equal(headers.get("content-type"), "application/octet-stream", name);
      assert.match(headers.get("content-disposition"), /^attachment/, name);
      assert.match(headers.get("content-security-policy"), /sandbox/, name);
      assert.equal(headers.get("x-content-type-options"), "nosniff", name);
    }
  },

  async "file names cannot add headers"(send) {
    const name = 'a"\r\nSet-Cookie: hacked=1\r\n.txt';
    const saved = await send(file(name), { method: "PUT", body: "x" });
    if (saved.status !== 201) return; // Windows does not allow such names.
    const { headers } = await send(file(name));
    assert.equal(headers.get("set-cookie"), null);
    assert.match(headers.get("content-disposition"), /^attachment; filename\*=UTF-8''[%0-9A-F]+$/);
  },

  async "pages carry protective headers"() {
    const { headers } = await fetch(server.url);
    const policy = headers.get("content-security-policy");
    for (const rule of ["default-src 'none'", "script-src 'self';", "frame-ancestors 'self'", "base-uri 'none'"]) {
      assert.ok(policy.includes(rule), rule);
    }
    assert.equal(headers.get("referrer-policy"), "no-referrer");
    assert.equal(headers.get("server"), null);
  },

  async "sessions are protected and end on sign-out"() {
    const send = await signIn(server);
    assert.equal((await send("/api/list")).status, 200);
    await send("/api/logout", { method: "POST" });
    assert.equal((await send("/api/list")).status, 401);
    const response = await fetch(`${server.url}/api/login`, {
      method: "POST",
      headers: { ...json, "X-SilentFiles": "1", "X-Forwarded-Proto": "https" },
      body: JSON.stringify({ password: server.password }),
    });
    for (const flag of ["HttpOnly", "SameSite=Strict", "Secure"]) assert.ok(response.headers.get("set-cookie").includes(flag), flag);
  },

  async "floods and broken requests do not stop the program"(send) {
    const flood = await fetch(`${server.url}/api/login`, {
      method: "POST",
      headers: { ...json, "X-SilentFiles": "1" },
      body: JSON.stringify({ password: "x".repeat(10_000_000) }),
    }).then((response) => response.status, () => 413); // The program may hang up before it is all sent.
    assert.equal(flood, 413);
    const port = new URL(server.url).port;
    const stuck = Array.from({ length: 200 }, () =>
      net.connect(port, "127.0.0.1", function () {
        this.write("GET / HTTP/1.1\r\nHost: x\r\nX-Slow: ");
      }).on("error", () => {}));
    for (const text of ["\0\0\0\0", "GET\r\n\r\n", "GET / HTTP/9.9\r\n\r\n", "PUT /api/file HTTP/1.1\r\nContent-Length: -1\r\n\r\n"]) {
      net.connect(port, "127.0.0.1", function () {
        this.end(text);
      }).on("error", () => {});
    }
    for (const range of ["bytes=5-1", "bytes=-0", "bytes=99999999999999999999-", "bytes=0-1,3-4", "x"]) {
      assert.equal(await (await send(file("note.txt"), { headers: { Range: range } })).text(), "note", range);
    }
    const started = performance.now();
    assert.equal((await send("/api/list")).status, 200);
    assert.ok(performance.now() - started < 500, "slow while 200 connections hang");
    for (const socket of stuck) socket.destroy();
  },

  // Last: afterwards nobody can sign in for a minute.
  async "guessing the password is stopped"() {
    // A proxy adds the real address at the end; what the visitor writes in front of it counts for nothing.
    const guess = (password, address = "10.0.0.7") =>
      fetch(`${server.url}/api/login`, {
        method: "POST",
        headers: { ...json, "X-SilentFiles": "1", "X-Forwarded-For": `10.1.${Math.floor(Math.random() * 255)}.9, ${address}` },
        body: JSON.stringify({ password }),
      }).then((response) => response.status);
    const answers = await Promise.all(Array.from({ length: 60 }, (_, i) => guess(`guess number ${i}`)));
    assert.equal(answers.filter((status) => status === 401).length, 10);
    assert.equal(answers.filter((status) => status === 429).length, 50);
    // Many addresses together get no further than a hundred tries a minute.
    const crowd = await Promise.all(Array.from({ length: 150 }, (_, i) => guess(`guess number ${i}`, `10.2.0.${i}`)));
    assert.ok(crowd.filter((status) => status === 401).length < 100);
    assert.ok(crowd.includes(429));
    assert.equal(await guess(server.password), 429);
  },
};

let failed = 0;
try {
  const send = await signIn(server);
  for (const [name, check] of Object.entries(checks)) {
    try {
      await check(send);
      console.log(`ok      ${name}`);
    } catch (error) {
      failed++;
      console.log(`FAILED  ${name}\n${error.stack}`);
    }
  }
} finally {
  await server.stop();
}
process.exitCode = failed ? 1 : 0;
