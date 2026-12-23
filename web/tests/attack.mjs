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
const ROUTES = [
  ["GET", "/api/list"],
  ["GET", "/api/search?q=note"],
  ["GET", file("note.txt")],
  ["PUT", file("new.txt"), "x"],
  ["PUT", "/api/folder?path=new"],
  ["POST", "/api/move", JSON.stringify({ from: "note.txt", to: "gone.txt" }), json],
  ["POST", "/api/trash?path=note.txt"],
  ["DELETE", "/api/trash?path=.trash/note.txt"],
  ["POST", "/api/logout"],
];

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
    for (const [method, path, body, headers] of ROUTES) {
      for (const cookie of ["", "silentfiles=", `silentfiles=${"0".repeat(64)}`, "silentfiles=../../etc/passwd"]) {
        const response = await fetch(server.url + path, {
          method,
          body,
          headers: { ...headers, "X-SilentFiles": "1", Cookie: cookie },
        });
        assert.equal(response.status, 401, `${method} ${path}`);
        assert.equal(await response.text(), "");
      }
    }
  },

  async "other websites cannot act for the owner"(send) {
    for (const [method, path, body, headers] of ROUTES.filter(([method]) => method !== "GET")) {
      const response = await fetch(server.url + path, {
        method,
        body,
        headers: { ...headers, Cookie: send.cookie, Origin: "https://evil.example" },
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
        send(`/api/trash?path=${at}`, { method: "DELETE" }),
        send(`/api/file?path=${at}`, { method: "PUT", body: "changed", headers: { "If-Match": '"0-0"' } }),
        send("/api/move", { method: "POST", headers: json, body: JSON.stringify({ from: path, to: `docs/${crypto.randomUUID()}` }) }),
        send("/api/move", { method: "POST", headers: json, body: JSON.stringify({ from: "none", to: path }) }),
      ];
      for (const [number, response] of (await Promise.all(tries)).entries()) {
        const text = await response.text();
        assert.ok(!text.includes(SECRET), `try ${number} read ${path}`);
        // Moving a link moves the link itself, never what it points to.
        const movedLink = number === 5 && path === "escape.txt";
        assert.ok(movedLink || (response.status >= 400 && response.status < 500), `try ${number} on ${path}: ${response.status}`);
      }
    }
    for (const path of ["/assets/../../secret.txt", "/assets/..%2f..%2fsecret.txt", "/browse/../../secret.txt", "//secret.txt"]) {
      assert.ok(!(await raw(path, { Cookie: send.cookie })).body.includes(SECRET), path);
    }
    assert.equal(await readFile(secret, "utf8"), SECRET);
    assert.deepEqual((await readdir(outside)).sort(), ["files", "secret.txt"]);
  },

  async "deleting for good only works in the trash"(send) {
    if (canLink) {
      await symlink(outside, join(folder, "link"), "dir");
      const { path } = await (await send("/api/trash?path=link", { method: "POST" })).json();
      assert.equal((await send(`/api/trash?path=${path}/secret.txt`, { method: "DELETE" })).status, 400);
      assert.equal((await send(`/api/trash?path=${path}`, { method: "DELETE" })).status, 204);
      assert.equal(await readFile(secret, "utf8"), SECRET);
    }
    for (const path of ["", "docs", "note.txt", ".trash", ".trash/", ".trash/../docs"]) {
      const response = await send(`/api/trash?path=${encodeURIComponent(path)}`, { method: "DELETE" });
      assert.equal(response.status, 400, path);
    }
    for (const path of ["", ".trash"]) assert.equal((await send(`/api/trash?path=${path}`, { method: "POST" })).status, 400);
    assert.equal(await readFile(join(folder, "note.txt"), "utf8"), "note");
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
    for (const rule of ["default-src 'none'", "script-src 'self';", "frame-ancestors 'none'", "base-uri 'none'"]) {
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
    const guess = (password) =>
      fetch(`${server.url}/api/login`, {
        method: "POST",
        headers: { ...json, "X-SilentFiles": "1", "X-Forwarded-For": `10.0.0.${Math.floor(Math.random() * 255)}` },
        body: JSON.stringify({ password }),
      }).then((response) => response.status);
    const answers = await Promise.all(Array.from({ length: 100 }, (_, i) => guess(`guess number ${i}`)));
    assert.equal(answers.filter((status) => status === 401).length, 10);
    assert.equal(answers.filter((status) => status === 429).length, 90);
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
