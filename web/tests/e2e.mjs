// Walks through every feature in a real browser. SHOTS=folder saves screenshots.
// Arguments pick sizes and parts, such as "phone account"; without any, everything runs.
import assert from "node:assert/strict";
import { mkdir, open, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { networkInterfaces } from "node:os";
import { promisify } from "node:util";
import { crc32, deflateRawSync, deflateSync } from "node:zlib";
import jsQR from "jsqr";
import * as engines from "playwright";
import { built, durations, shareOf, startServer } from "./server.mjs";
import { codeNow } from "./codes.mjs";

const engine = process.env.ENGINE ?? "chromium";
const browser = await engines[engine].launch({ executablePath: process.env.CHROMIUM_PATH });

async function walk(name, part) {
  const started = performance.now();
  const options = sizes[name];
  // Links are looked at from another computer, as far as the program can tell.
  const outside = part === "keys" && Object.values(networkInterfaces()).flat().find((one) => one.family === "IPv4" && !one.internal)?.address;
  const server = await startServer(outside ? { env: { SILENTFILES_ADDR: `${outside}:0` } } : {});
  const { password } = server;
  const url = server.url.replace("127.0.0.1", "localhost"); // Passkeys need a name.
  const context = await browser.newContext({ ...options, baseURL: url });
  const page = await context.newPage();
  page.setDefaultTimeout(process.env.CI ? 10_000 : 5000);
  page.setDefaultNavigationTimeout(20_000);
  const problems = [];
  // The previewed page and the uploads are broken on purpose.
  const onPurpose = part === "setup" ? /api\/setup\/(finish|owner)/ : part === "split" ? /\/live\/|missing|example\.com|Content Security Policy|Access-Control-Allow-Origin/ : part === "bring" ? /\/api\/upload\?/ : part === "computer" ? /507/ : part === "ways" ? /404 .*(nothing-here|Desk)/ : part === "machine" ? /ERR_FAILED .*shortcuts|403 .*\/shortcuts|ERR_INTERNET_DISCONNECTED .*\/api\/account/ : /^$/;
  let broken = false;
  page.on("pageerror", (error) => {
    const text = error.stack ?? error.message;
    problems.push(text);
    broken ||= !onPurpose.test(text);
  });
  page.on("console", (message) => {
    // The preview may ask for an item in the moment it is deleted or renamed.
    const gone = /status of 404/.test(message.text()) && /\/api\/(list|file)\?path=.+\.(sh|png|log|zip|txt)$/.test(message.location().url);
    const expected = gone || /status of (400|401|409|415)/.test(message.text());
    // The editor is fetched ahead for later. Leaving the page or going offline stops that, and whoever needs it asks again.
    const left = /WebKit encountered an internal error|ERR_INTERNET_DISCONNECTED/.test(message.text()) && message.location().url.endsWith("/editor.js");
    if (message.type() === "error" && !expected && !left) problems.push(`${message.text()} ${message.location().url}`);
  });
  const folder = `Trip photos & notes ${name}`;
  const photo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const upload = (name, mimeType, buffer) => page.locator("input[type=file]:not([webkitdirectory])").setInputFiles({ name, mimeType, buffer });
  const shot = (step) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}-${step}.png` });
  const press = (label, scope = page) => scope.getByRole("button", { name: label, exact: true }).click();
  const link = (label) => page.locator("tbody").getByRole("link", { name: label, exact: true });
  const dialog = page.getByRole("dialog");
  const control = (label) => press(label, dialog);
  /** The tape deck of earlier work may still lie over the list. */
  const clear = async () => {
    for (const close of await page.locator(".winder").getByRole("button", { name: "Close" }).all()) await close.click({ timeout: 1000 }).catch(() => {});
  };
  const menu = async (item, action) => {
    await clear();
    await press(`Actions for ${item}`);
    // The list may be drawn again between pressing and releasing, and then the press has no target.
    const opened = page.locator(".menu:popover-open button").first();
    await opened.waitFor({ timeout: 1500 }).catch(() => press(`Actions for ${item}`));
    await opened.waitFor();
    await pick(action);
  };
  /** Presses an entry of the open menu, also one that is behind More. */
  const pick = async (action) => {
    const open = page.locator(".menu:popover-open").last();
    const choice = open.getByRole("button", { name: action, exact: action === "Open" }).first();
    await open.locator("button").first().waitFor();
    if (!(await choice.count())) await open.locator(".further").click();
    await choice.click();
  };
  /** Presses a key for what is selected. Phones keep some of them behind More. */
  const act = async (label) => {
    const key = page.locator(".chosen").getByRole("button", { name: label, exact: true });
    if (await key.isVisible()) return key.click();
    await press("More actions", page.locator(".chosen"));
    await pick(label);
  };
  /** Goes to a page as its owner would: phones have a page for them, wide screens keys above the settings. */
  const visitPage = async (title) => {
    const small = name === "phone" || name === "small";
    const key = page.locator(".deck").getByRole("link", { name: small ? "More" : "Settings", exact: true });
    // Pressing the key of the open page would lead back.
    if (!(await key.getAttribute("aria-current")) || !(await page.locator(".places-more, .elsewhere").count())) await key.click();
    await page.locator(".places-more, .elsewhere").getByRole("link", { name: title, exact: true }).click();
  };
  const trash = async (item) => {
    await menu(item, "Delete");
    await press("Move to trash", dialog);
    await link(item).waitFor({ state: "detached" });
  };
  const fits = async (step) => {
    await page.waitForTimeout(350);
    const wide = await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll(".sheet, dialog")]
        .filter((node) => node.scrollWidth > node.clientWidth)
        .map((node) => {
          const edge = node.getBoundingClientRect().left + node.clientWidth;
          const over = [...node.querySelectorAll("*")].filter((inner) => inner.getBoundingClientRect().right > edge + 0.5);
          return `${node.className || node.localName} by ${node.scrollWidth - node.clientWidth}px: ${over.slice(0, 6).map((inner) => `${inner.localName}.${inner.className?.baseVal ?? inner.className}`)}`;
        })
    );
    assert.deepEqual(wide, [], `${step} scrolls sideways`);
    await shot(step);
  };

  // Counts the sounds that are started
  await page.addInitScript(() => {
    window.sounds = 0;
    window.loops = 0;
    const { start } = AudioScheduledSourceNode.prototype;
    AudioScheduledSourceNode.prototype.start = function (...when) {
      window.sounds++;
      return start.apply(this, when);
    };
    const buffer = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...when) {
      window.sounds++;
      if (this.loop) window.loops++;
      return buffer.apply(this, when);
    };
    const { stop } = AudioScheduledSourceNode.prototype;
    AudioScheduledSourceNode.prototype.stop = function (...when) {
      if (this.loop) window.loops--;
      return stop.apply(this, when);
    };
  });
  const sounds = () => page.evaluate(() => window.sounds);
  const parts = {
    /** The first start, on a program of its own that knows no password yet */
    async setup() {
      const fresh = await startServer({ env: { SILENTFILES_PASSWORD: undefined, SILENTFILES_SETUP: "yes" } });
      try {
        const code = async () => {
          const env = { ...process.env, SILENTFILES_DATA: join(fresh.outside, "data") };
          return /code: (\S+)/.exec((await promisify(execFile)(built, ["--setup-code", fresh.folder], { env })).stdout)[1];
        };
        const old = await code();
        await page.goto(fresh.url.replace("127.0.0.1", "localhost") + "/");
        await press("Begin setup");
        assert.equal(new URL(page.url()).pathname, "/setup");
        const field = page.getByLabel("Setup code");
        await field.fill(old.replace(/.$/, (last) => (last === "A" ? "B" : "A")));
        await press("Verify code");
        await page.getByText("That code is invalid or has expired.").waitFor();
        // A newer code ends the one before it.
        const now = await code();
        await field.fill(old);
        await press("Verify code");
        await page.locator(".error").filter({ hasText: "invalid" }).waitFor();
        await fits("setup-code");
        await field.fill(now.toLowerCase());
        await press("Verify code");
        await page.getByRole("heading", { name: "Create your owner" }).waitFor();
        await press("Continue");
        await page.getByText("Enter a username.").waitFor();
        await page.getByLabel("Username").fill("Sans");
        await page.getByLabel("Password", { exact: true }).fill("short");
        await page.getByText("7 more characters").waitFor();
        await page.getByLabel("Password", { exact: true }).fill(password);
        await page.getByLabel("Confirm password").fill(`${password}!`);
        await press("Continue");
        await page.getByText("The two passwords are not the same.").waitFor();
        assert.equal(await page.evaluate(() => document.activeElement.name), "confirm");
        await fits("setup-owner");
        await page.getByLabel("Confirm password").fill(password);
        await press("Continue");
        // The page can be left and opened again. The code is not asked for twice, but the password is.
        await page.getByRole("heading", { name: "Check your storage" }).waitFor();
        await page.reload();
        await press("Begin setup");
        await page.getByRole("heading", { name: "Create your owner" }).waitFor();
        assert.equal(await page.getByLabel("Username").inputValue(), "Sans");
        await page.getByLabel("Password", { exact: true }).fill(password);
        await page.getByLabel("Confirm password").fill(password);
        await press("Continue");
        await page.getByText("Read and write").waitFor();
        await page.getByText(fresh.folder).waitFor();
        await page.getByLabel("Name of this SilentFiles").fill("Attic");
        await fits("setup-storage");
        await press("Continue");
        await page.getByText("Authenticator app").click();
        await fits("setup-protect");
        await press("Review");
        await page.getByText("Password, then an app").waitFor();
        await fits("setup-review");
        // The answer gets lost after the server has saved the owner. Nothing may be made twice.
        await page.route("**/api/setup/finish", async (route) => (await route.fetch(), await context.clearCookies(), route.abort()));
        const kept = context.waitForEvent("requestfailed", { predicate: (request) => request.url().endsWith("/finish") });
        await press("Finish setup");
        await kept;
        await page.unroute("**/api/setup/finish");
        // The lost answer held the session, so this browser signs in.
        await page.locator("input[type=password]").waitFor();
        await page.locator("input[type=password]").fill(password);
        await press("Sign in");
        await page.locator(".desk").waitFor();
        await page.waitForFunction(() => document.title.endsWith("· Attic"));
        // The setup is closed for good, also after the sign-in was reset.
        const answer = (path, body) => page.evaluate(async ([path, body]) => {
          const response = await fetch(path, { method: "POST", headers: { "X-SilentFiles": "1", "Content-Type": "application/json" }, body });
          return response.status;
        }, [path, body]);
        assert.equal(await answer("/api/setup/code", JSON.stringify({ code: now })), 409);
        assert.equal(await answer("/api/setup/owner", JSON.stringify({ name: "Eve", password: "another long one" })), 403);
        await page.goto(`${new URL(page.url()).origin}/setup`);
        await page.locator(".desk").waitFor();
      } finally {
        await page.goto("about:blank"); // It may still be fetching a sound.
        await fresh.stop();
      }
    },

    /** The first start without a hitch, up to the second way to sign in that was chosen */
    async finish() {
      const fresh = await startServer({ env: { SILENTFILES_PASSWORD: undefined, SILENTFILES_SETUP: "yes" } });
      try {
        const env = { ...process.env, SILENTFILES_DATA: join(fresh.outside, "data") };
        const code = /code: (\S+)/.exec((await promisify(execFile)(built, ["--setup-code", fresh.folder], { env })).stdout)[1];
        await page.goto(fresh.url.replace("127.0.0.1", "localhost") + "/setup");
        await press("Begin setup");
        await page.getByLabel("Setup code").fill(code);
        await press("Verify code");
        await page.getByLabel("Username").fill("Sans");
        await page.getByLabel("Password", { exact: true }).fill(password);
        await page.getByLabel("Confirm password").fill(password);
        await press("Continue");
        await page.getByText("Read and write").waitFor();
        await press("Continue");
        await page.getByText("Authenticator app").click();
        await press("Review");
        await press("Finish setup");
        await page.locator(".desk").waitFor();
        await dialog.getByText("Scan this with your app").waitFor();
        const secret = (await dialog.locator("details code").textContent()).replace(/\s/g, "");
        await dialog.getByRole("textbox").fill(await codeNow(secret));
        await control("Turn on");
        await dialog.getByText("Save your recovery codes").waitFor();
        await control("I saved them");
        await dialog.waitFor({ state: "detached" });
      } finally {
        await fresh.stop();
      }
    },

    async write() {
      if (options.viewport.width < 720) await page.goto("/settings");
      await page.getByRole("button", { name: "Sign out", exact: true }).first().click();
      await page.getByLabel("Password").waitFor();
      // A page that opens signed out asks for nothing it can't have, and leaves the large editor for later.
      await page.reload();
      await page.getByLabel("Password").waitFor();
      await page.waitForLoadState("networkidle");
      const fetched = await page.evaluate(() => performance.getEntriesByType("resource").map(({ name }) => new URL(name).pathname));
      assert.deepEqual(fetched.filter((path) => /editor\.js|^\/api\/(?!login)/.test(path)), []);
      assert.equal(await page.locator("link[rel=modulepreload]").count(), new Set(fetched.filter((path) => /\.js$/.test(path) && !/(theme|foley-worker)\.js$/.test(path))).size);
      await page.getByLabel("Password").fill("wrong password");
      await press("Sign in");
      await page.getByText("That password isn't right").waitFor();
      await page.waitForFunction(() => window.loops === 1); // A set without a signal is heard.
      await fits("sign-in");
      await page.getByLabel("Password").fill(password);
      await press("Sign in");
      if (options.viewport.width < 720) await page.locator(".home").click();
      await page.getByRole("heading", { name: "Files", exact: true }).waitFor();
      // With a signal the television is quiet.
      await page.waitForFunction(() => window.loops === 0);

      // Make a folder, go in, upload the same name twice
      await press("New");
      await press("Folder", page.locator(".menu"));
      await dialog.getByLabel("Name").fill(folder);
      await press("Create", dialog);
      await page.getByRole("heading", { name: folder }).waitFor();
      await page.getByText("Nothing here yet").waitFor();
      await fits("empty");
      await upload("photo.png", "image/png", photo);
      await link("photo.png").waitFor();
      await upload("photo.png", "image/png", photo);
      await link("photo (2).png").waitFor();
      await upload("server.log", "text/plain", Buffer.from([0xff, 0xfe, 0x00, 0x01]));
      await link("server.log").waitFor();

      // Write a script, save it, come back to it
      await press("New");
      await press("Text file", page.locator(".menu"));
      await dialog.getByLabel("Name").fill("photo.png");
      await press("Create", dialog);
      await dialog.getByText("already taken").waitFor();
      await fits("dialog");
      await dialog.getByLabel("Name").fill("backup.sh");
      await press("Create", dialog);
      const editor = page.locator(".cm-content");
      await editor.click();
      await page.keyboard.insertText(
        '#!/usr/bin/env bash\n# Copies the photos every night\nset -euo pipefail\nfor photo in *.png; do\n  cp "$photo" "/backup/$(date +%F)-$photo"\ndone\n',
      );
      await page.goBack();
      await dialog.getByText("Your changes to this file will be lost").waitFor();
      await press("Cancel", dialog);
      await page.keyboard.press("Escape");
      await editor.click();
      await page.keyboard.press("ControlOrMeta+s");
      await page.getByRole("button", { name: "Saved" }).waitFor();
      await page.getByText(/· 1\d\d B, changed/).waitFor();
      await fits("editor");

      // Someone else changes the open file: nothing may be lost
      await page.evaluate(async (path) => {
        const target = `/api/file?path=${encodeURIComponent(path)}`;
        const version = (await fetch(target)).headers.get("etag");
        await fetch(target, { method: "PUT", body: "theirs", headers: { "X-SilentFiles": "1", "If-Match": version } });
      }, `${folder}/backup.sh`);
      await editor.click();
      await page.keyboard.insertText("# mine\n");
      await press("Save");
      await press("Save a copy", dialog);
      await page.getByRole("heading", { name: "backup (2).sh" }).waitFor();
      await page.locator(".cm-content", { hasText: "# mine" }).waitFor();
      await page.locator(".above").getByRole("link", { name: folder }).click();
      await link("backup.sh").click();
      await page.locator(".cm-content", { hasText: "theirs" }).waitFor();
      await page.goBack();

      // Names and stored pages must never run as code
      const trap = "<img src=x onerror=document.title='hacked'>.html";
      await upload(trap, "text/html", Buffer.from("<script>document.title = 'hacked'</script>"));
      await link(trap).waitFor();
      assert.ok(!(await page.title()).includes("hacked"));
      const stored = await page.request.get(`/api/file?path=${encodeURIComponent(`${folder}/${trap}`)}`);
      assert.match(stored.headers()["content-disposition"], /^attachment/);
      await trash(trap);

      // Look at a photo and at something that is not text
      const zoom = async () => Number.parseInt(await dialog.locator("output").textContent(), 10);
      await link("photo.png").click();
      await page.waitForFunction(() => document.querySelector(".viewer img")?.naturalWidth === 1);
      await dialog.getByText("Picture 2 of 2").waitFor();
      await dialog.getByText("100%").waitFor();
      await press("Zoom in", dialog);
      await dialog.getByText("140%").waitFor(); // At once, or as soon as the slide sits.
      const stage = await dialog.locator(".stage").boundingBox();
      await page.waitForTimeout(500); // Until then a double press belongs to the click that opened the picture.
      await page.mouse.dblclick(stage.x + stage.width / 2, stage.y + stage.height / 2);
      assert.equal(await zoom(), 100);
      if (!options.isMobile) {
        await page.mouse.wheel(0, -400);
        assert.ok((await zoom()) > 200, "the wheel zooms in");
      }
      await fits("picture");
      await press("Fit to screen", dialog);
      await page.keyboard.press("ArrowRight");
      await dialog.getByText("Picture 1 of 2").waitFor();
      await press("Eject", dialog);
      await dialog.waitFor({ state: "detached" });
      await page.goto(`/browse/${encodeURIComponent(folder)}/photo.png`);
      await press("Zoom photo.png");
      await press("Eject", dialog);
      await page.goBack();
      await link("server.log").click();
      await page.getByText("can't be shown here").waitFor();
      await page.goBack();
    },

    async labels() {
      // Tabs: a new one, its name, color and tags, and closing it
      const strip = page.getByRole("navigation", { name: "Tabs" });
      await press("Add a tab, pane, folder or file");
      await fits("plus-menu");
      await page.locator(".menu").getByRole("button", { name: "New tab" }).click();
      await page.getByRole("heading", { name: "Files", level: 1 }).waitFor();
      assert.equal(await strip.locator(".tab").count(), 2);
      await strip.locator("[aria-current]").click({ button: "right" });
      const panel = page.locator(".labels");
      await panel.getByLabel("Name of this tab").fill("Invoices");
      await panel.getByRole("button", { name: "Green" }).click();
      await panel.getByLabel("Add a tag").fill("tax");
      await panel.getByRole("button", { name: "Add" }).click();
      await fits("tab-panel");
      await page.keyboard.press("Escape");
      await strip.getByRole("link", { name: "Invoices tax" }).waitFor();
      await page.reload();
      await strip.getByRole("link", { name: "Invoices tax" }).waitFor();
      await strip.getByRole("button", { name: "Close tab Invoices" }).click();
      await strip.getByRole("link", { name: "Invoices tax" }).waitFor({ state: "detached" });

      // Files: color, flag and tag, which follow a rename
      await menu("backup.sh", "Color, flag and tags…");
      await panel.getByRole("button", { name: "Red" }).click();
      await panel.getByLabel("Flag").click();
      await panel.getByLabel("Add a tag").fill("server");
      await panel.getByRole("button", { name: "Add" }).click();
      await fits("label-panel");
      await page.keyboard.press("Escape");
      await menu("backup.sh", "Rename");
      await dialog.getByLabel("New name").fill("nightly.sh");
      await press("Rename", dialog);
      const marks = page.locator(`[data-path$="nightly.sh"]`);
      await marks.getByText("server").waitFor();
      await marks.getByRole("img", { name: "Flagged" }).waitFor();
      await fits("labels");
      await menu("nightly.sh", "Rename");
      await dialog.getByLabel("New name").fill("backup.sh");
      await press("Rename", dialog);
      await page.locator('tr[data-path$="/backup.sh"]').getByText("server", { exact: true }).waitFor();
    },
    async deck() {
      // What was uploaded is carried from the deck into its slot in the list.
      if (name !== "small") {
        await page.evaluate(() => {
          window.carried = 0;
          new MutationObserver((all) => (window.carried += all.flatMap((one) => [...one.addedNodes]).filter((node) => node.className === "handed").length)).observe(document.body, { childList: true });
        });
        const parts = ["Harbour.txt", "Island.txt"].map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(name) }));
        await page.locator("input[type=file]:not([webkitdirectory])").setInputFiles(parts);
        const slot = page.locator('tr[data-path$="/Harbour.txt"]');
        await page.locator('tr[data-path$="/Harbour.txt"][data-awaited]').waitFor();
        await page.waitForFunction(() => window.carried === 1);
        await page.locator(".handed").waitFor({ state: "detached" });
        await page.waitForFunction(() => !document.querySelector("tr[data-awaited]"));
        await slot.waitFor();
        await clear();
        // In a hurry: a press ends the scene, and the file is there.
        await page.locator("input[type=file]:not([webkitdirectory])").setInputFiles({ name: "Jetty.txt", mimeType: "text/plain", buffer: Buffer.from("Jetty") });
        await page.waitForFunction(() => window.carried === 2);
        await page.locator("h1:visible").click();
        await page.waitForFunction(() => !document.querySelector("tr[data-awaited], .handed"));
        // The scene ends after the list was built anew and before a slow browser draws it: no slot stays empty.
        await page.locator("input[type=file]:not([webkitdirectory])").setInputFiles({ name: "Quay.txt", mimeType: "text/plain", buffer: Buffer.from("Quay") });
        await page.waitForFunction(() => window.carried === 3);
        await writeFile(`${server.folder}/${folder}/Pier.txt`, "Pier");
        const listed = page.waitForResponse((answer) => answer.url().includes("/api/list"));
        await page.evaluate(() => {
          const soon = window.setTimeout;
          window.setTimeout = (run, wait, ...rest) => soon(run, wait ?? 1500, ...rest);
          new BroadcastChannel("silentfiles").postMessage("changed");
        });
        await listed;
        await page.waitForTimeout(100);
        await page.locator("h1:visible").click();
        await page.locator('tr[data-path$="/Pier.txt"]').waitFor();
        assert.equal(await page.locator("tr[data-awaited]").count(), 0, "an uploaded file stays hidden");
        await page.reload();
        await page.locator('tr[data-path$="/Quay.txt"]').waitFor();
        for (const file of ["Harbour.txt", "Island.txt", "Jetty.txt", "Quay.txt", "Pier.txt"]) await trash(file);
      }
      // A large copy shows the tape deck with its details
      await menu("large.bin", "Copy");
      const quiet = await sounds();
      // A fast disk is done before anyone could look, so the first answers say it is still going.
      let polls = 0;
      await page.route("**/api/activity?id=*", async (route) => {
        const response = await route.fetch();
        const records = await response.json();
        if (route.request().method() === "GET" && ++polls < 9) Object.assign(records[0], { state: "running", total: 600e6, done: polls * 60e6 });
        await route.fulfill({ response, json: records });
      });
      const old = `Files/${folder}/large.bin`;
      await dialog.locator(".route").getByTitle(old).first().waitFor();
      await dialog.getByText("That name is taken here").waitFor();
      await fits("copy-dialog");
      await press("Copy here", dialog);
      const deck = page.locator(".winder").last();
      await deck.getByText(/^Copying large/).waitFor();
      await deck.getByText(/ of 600 MB$/).waitFor();
      await deck.getByText(/MB\/s|GB\/s/).waitFor();
      await deck.getByTitle(old).first().waitFor();
      if (name === "phone") assert.equal(await deck.locator(".route .ticker[data-runs]").count(), 2);
      await fits("deck");
      assert.ok((await sounds()) > quiet, "the tape deck makes no sound");
      await deck.getByText(/^Copied large/).waitFor({ timeout: 30000 });
      await deck.getByTitle(`Files/${folder}/large (2).bin`).waitFor();
      await fits("deck-done");
      await press("Close", deck);
      await deck.waitFor({ state: "detached" });
      await link("large (2).bin").waitFor();
    },
    async music() {
      // Two seconds of a quiet tone, as WAV
      const tone = Buffer.alloc(44 + 32000);
      tone.write("RIFF", 0), tone.writeUInt32LE(32036, 4), tone.write("WAVEfmt ", 8), tone.writeUInt32LE(16, 16), tone.writeUInt16LE(1, 20), tone.writeUInt16LE(1, 22);
      tone.writeUInt32LE(8000, 24), tone.writeUInt32LE(16000, 28), tone.writeUInt16LE(2, 32), tone.writeUInt16LE(16, 34), tone.write("data", 36), tone.writeUInt32LE(32000, 40);
      for (let i = 0; i < 16000; i++) tone.writeInt16LE(Math.round(Math.sin(i / 3) * 900), 44 + i * 2);
      const at = (file) => `${server.folder}/${folder}/${file}`;
      await writeFile(at("Night drive with a very long name that has to run past.wav"), tone);
      const long = Buffer.concat([tone.subarray(0, 44), ...Array(30).fill(tone.subarray(44))]);
      long.writeUInt32LE(960036, 4), long.writeUInt32LE(960000, 40);
      await writeFile(at("Second side.wav"), long);
      await writeFile(at("broken.mp3"), "not music");
      await page.goto(`/browse/${encodeURIComponent(folder)}`);
      const player = page.getByRole("group", { name: "Cassette player" });
      await link("Night drive with a very long name that has to run past.wav").click();
      await player.getByRole("button", { name: "Pause" }).waitFor();
      await player.getByText(/ 0:02$/).waitFor();
      await shot("player");
      // It goes on in the next file, and while one moves around.
      await player.getByText("Second side.wav").waitFor();
      await player.getByRole("button", { name: "Previous" }).click();
      await player.getByText(/^Night drive.*wav$/).waitFor();
      await player.getByRole("button", { name: "Pause" }).click();
      await player.getByRole("button", { name: "Play", exact: true }).waitFor();
      await player.getByRole("slider", { name: "Position" }).fill("1");
      await player.getByText("0:01 / 0:02").waitFor();
      // The tape has wound as far as the audio has played: halfway, both packs are equal.
      const packs = () => player.locator(".pack").evaluateAll((all) => all.map((pack) => Number(/scale\(([\d.]+)/.exec(pack.style.transform)[1])));
      const winds = async (at, holds) => {
        await player.getByRole("slider", { name: "Position" }).fill(String(at));
        await page.waitForTimeout(150);
        const [left, right] = await packs();
        if (!holds(left, right)) throw new Error(`At ${at} s the packs are ${left} and ${right}`);
      };
      await winds(0, (left, right) => left === 1 && right < 0.35);
      await winds(1, (left, right) => Math.abs(left - right) < 0.02);
      await winds(1.5, (left, right) => left < right && left > 0.5 && right < 0.95);
      await player.getByRole("button", { name: "Speed 1×" }).click();
      await player.getByRole("button", { name: "Speed 1.25×" }).waitFor();
      // Put aside, a keychain stays. It takes a press to get the player back, and the music goes on.
      const keychain = page.getByRole("button", { name: /^Show the player: Night drive/ });
      await player.getByRole("button", { name: "Play", exact: true }).click();
      await player.getByRole("button", { name: "Put on the keychain" }).click();
      await player.waitFor({ state: "hidden" });
      await page.waitForTimeout(400);
      await shot("keychain");
      await fits("keychain");
      await page.getByRole("button", { name: /^Show the player: Second side/ }).waitFor();
      const charm = page.getByRole("button", { name: /^Show the player/ });
      const angle = () => charm.locator(".cassette").evaluate((node) => (({ a, b }) => Math.abs((Math.atan2(b, a) * 180) / Math.PI))(new DOMMatrix(getComputedStyle(node).transform)));
      const until = async (right, words) => {
        for (let tries = 0; !right(await angle()); tries++) {
          assert.ok(tries < 150, words);
          await page.waitForTimeout(40);
        }
      };
      await page.waitForTimeout(700); // It slides out of the edge first, and swings.
      await until((turned) => turned < 0.1, "the charm does not come to rest");
      const { x, y, width } = await charm.boundingBox();
      const pull = async (far) => {
        await page.mouse.move(x + width / 2, y + 95);
        await page.mouse.down();
        for (let i = 1; i <= 12; i++) await page.mouse.move(x + width / 2 - (far * i) / 12, y + 95);
        await page.waitForTimeout(120); // Held still, so nothing is thrown
      };
      // A pointer that brushes against the charm sets it swinging, and it comes to rest again.
      await page.mouse.move(x - 40, y + 95);
      await page.mouse.move(x + width / 2, y + 95, { steps: 8 });
      if (name === "small") {
        await page.waitForTimeout(150);
        assert.equal(await angle(), 0);
      } else await until((turned) => turned > 2, "the charm hangs still under the pointer");
      // Pulled a little and let go, it slips back. Pulled far, it brings the player.
      await pull(50);
      assert.equal(await page.evaluate(() => document.querySelector(".player").style.visibility), "", "the strap gets straight first");
      await page.mouse.up();
      await pull(120);
      await page.waitForFunction(() => document.querySelector(".player").style.visibility === "visible");
      await shot("keychain-pulled");
      await page.mouse.up();
      await page.waitForFunction(() => !document.querySelector(".player").style.visibility);
      await player.waitFor({ state: "hidden" });
      await pull(230);
      await shot("keychain-far");
      await page.mouse.up();
      await player.waitFor();
      await charm.waitFor({ state: "detached" });
      await player.getByRole("button", { name: "Put on the keychain" }).click();
      if (name === "phone" && engine === "chromium") {
        // With a finger: a tap that is not quite still, a drag that is let go early, and one that goes all the way.
        const finger = await page.context().newCDPSession(page);
        const touch = (type, ...points) => finger.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
        const drag = async (far, down = 0) => {
          await charm.waitFor();
          await page.waitForTimeout(600);
          const box = await charm.boundingBox();
          const from = [box.x + box.width * 0.47, box.y + 95];
          await touch("touchStart", from);
          for (let i = 1; i <= 10; i++) {
            await touch("touchMove", [from[0] - (far * i) / 10, from[1] + (down * i) / 10]);
            await page.waitForTimeout(16);
          }
          await page.waitForTimeout(120);
          await touch("touchEnd");
        };
        const aside = () => player.getByRole("button", { name: "Put on the keychain" }).click();
        await drag(6, 3);
        await player.waitFor();
        await charm.waitFor({ state: "detached" });
        await aside();
        await drag(110);
        await page.waitForTimeout(700);
        await player.waitFor({ state: "hidden" });
        await drag(220, -20);
        await player.waitFor();
        await charm.waitFor({ state: "detached" });
        await aside();
      }
      await charm.click();
      await player.getByText("Second side.wav").waitFor();
      await keychain.waitFor({ state: "detached" });
      // After the last song the cassette goes back to its file and the player leaves. Play brings it back on the way.
      const wind = (to) => player.getByRole("slider", { name: "Position" }).fill(String(to));
      const again = async () => {
        if (await player.getByRole("button", { name: "Play", exact: true }).isVisible()) await player.getByRole("button", { name: "Play", exact: true }).click();
      };
      const lifted = () => page.waitForFunction(() => Number(/, (-?[\d.]+)\)$/.exec(getComputedStyle(document.querySelector(".player .cassette")).transform)?.[1] ?? 0) < -40);
      await again();
      await wind(59.6);
      if (name !== "small") {
        await lifted();
        await player.getByRole("button", { name: "Play", exact: true }).click();
        await player.getByRole("button", { name: "Pause" }).waitFor();
        await page.waitForFunction(() => getComputedStyle(document.querySelector(".player .cassette")).transform === "none");
        await wind(59.6);
        await lifted();
        const landing = name === "desktop" && page.evaluate((path) => {
          const cassette = document.querySelector(".player .cassette");
          const flight = cassette.getAnimations().find((one) => one.effect.getKeyframes().length > 4);
          // Everything that moves it goes to the end and back at once. Waiting for that moment would miss it on a slow machine.
          const ahead = flight.effect.getComputedTiming().endTime * 0.96 - flight.currentTime;
          const moving = document.getAnimations().filter((one) => one.effect.target.contains(cassette) && !one.effect.pseudoElement);
          const times = moving.map((one) => one.currentTime);
          moving.forEach((one, i) => (one.currentTime = times[i] + ahead));
          const { left, top, width, height } = cassette.getBoundingClientRect();
          moving.forEach((one, i) => (one.currentTime = times[i]));
          return document.elementsFromPoint(left + width / 2, top + height / 2).some((node) => node.closest(`[data-path="${path}"]`));
        }, `${folder}/Second side.wav`);
        const empty = page.evaluate(async () => {
          const player = document.querySelector(".player");
          await new Promise((done) => new MutationObserver((_, watch) => player.inert && (watch.disconnect(), done())).observe(player, { attributes: true }));
          return [getComputedStyle(player.querySelector(".cassette")).visibility, player.querySelector("output").textContent];
        });
        for (let i = 1; i <= 6; i++) await shot(`eject-${i}`);
        assert.deepEqual(await empty, ["hidden", "1:00 / 1:00"], "the player leaves empty");
        // It lands on something that shows the file: its row, or its tape in the rack.
        if (name === "desktop") assert.ok(await landing, "the cassette lands on its file");
      }
      await player.waitFor({ state: "detached" });
      assert.equal(await page.evaluate(() => document.activeElement.closest("tr")?.dataset.path), `${folder}/Second side.wav`, "the file has the focus again");
      // On its keychain it leaves without coming back first.
      await link("Second side.wav").click();
      await player.getByRole("button", { name: "Pause" }).waitFor();
      await wind(58);
      await player.getByRole("button", { name: "Put on the keychain" }).click();
      await charm.waitFor();
      await charm.waitFor({ state: "detached" });
      await player.waitFor({ state: "detached" });
      await link("Second side.wav").click();
      await player.waitFor();
      // Eject stops the music and sends the cassette home at once, from the middle of a song.
      await player.getByRole("button", { name: "Pause" }).waitFor();
      await page.waitForFunction(() => getComputedStyle(document.querySelector(".player .cassette")).transform === "none");
      await shot("eject-key");
      await player.getByRole("button", { name: "Eject the cassette" }).click();
      if (name !== "small") {
        await lifted();
        await player.getByRole("button", { name: "Play", exact: true }).waitFor();
        await shot("eject-pressed");
      }
      await player.waitFor({ state: "detached" });
      await link("Second side.wav").click();
      await player.getByRole("button", { name: "Pause" }).waitFor();
      // What can't be played says why.
      await player.getByRole("button", { name: "Eject the cassette" }).click();
      await player.waitFor({ state: "detached" });
      await link("broken.mp3").click();
      await player.getByText("This browser can't play this kind of audio.").waitFor();
      await rm(at("Second side.wav"));
      await player.getByRole("button", { name: "Next" }).isDisabled();
      await player.getByRole("button", { name: "Eject the cassette" }).click();
    },
    async video() {
      const clip = await readFile(new URL("media/clip.webm", import.meta.url));
      for (const file of ["first.webm", "second.webm"]) await writeFile(`${server.folder}/${folder}/${file}`, clip);
      await page.goto(`/browse/${encodeURIComponent(folder)}`);
      await link("first.webm").click();
      await dialog.getByRole("button", { name: "Pause" }).waitFor();
      await dialog.getByText(/ 0:03$/).waitFor();
      await fits("cinema");
      await control("Pause");
      const position = dialog.getByRole("slider", { name: "Position" });
      const reached = (time) => page.waitForFunction((time) => {
        const video = document.querySelector(".cinema video");
        return video.paused && !video.seeking && Math.abs(video.currentTime - time) < 0.3;
      }, time);
      // Pressing the bar in the middle and dragging it to the end of its first quarter
      const box = await position.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.up();
      await reached(1.5);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 4, box.y + box.height / 2, { steps: 6 });
      await page.mouse.up();
      await reached(0.75);
      await control("Forward 10 seconds");
      await page.waitForFunction(() => document.querySelector(".cinema video").currentTime > 2.9 || /second/.test(document.querySelector(".cinema h2").textContent));
      await control("Previous");
      await control("Back 10 seconds");
      if (await dialog.getByRole("button", { name: "Next" }).isEnabled()) await control("Next");
      await dialog.getByRole("heading", { name: "second.webm" }).waitFor();
      await dialog.locator("video").click();
      await page.keyboard.press("m");
      await dialog.getByRole("button", { name: "Unmute" }).waitFor();
      await page.keyboard.press("ArrowUp");
      await dialog.getByRole("button", { name: "Mute", exact: true }).waitFor();
      if (name === "desktop") {
        await control("Full screen");
        await control("Leave full screen");
        await dialog.getByRole("button", { name: "Full screen", exact: true }).waitFor();
      }
      // The knob jumps from step to step and stops at its ends.
      const volume = () => page.evaluate(() => ((film) => (film.muted ? 0 : film.volume))(document.querySelector(".cinema video")));
      await page.waitForFunction(() => !document.querySelector(".theatre").getAnimations().length);
      const dial = await page.locator(".dial").boundingBox();
      const around = (degrees) => [dial.x + dial.width / 2 + 20 * Math.sin((degrees * Math.PI) / 180), dial.y + dial.height / 2 - 20 * Math.cos((degrees * Math.PI) / 180)];
      await page.mouse.move(...around(0));
      await page.mouse.down();
      for (let turn = 0; turn >= -330; turn -= 15) await page.mouse.move(...around(turn));
      assert.equal(await volume(), 0, "turned all the way down");
      for (let turn = -330; turn <= -262; turn += 4) await page.mouse.move(...around(turn));
      await page.mouse.up();
      const level = await volume();
      assert.ok(level >= 0.2 && level <= 0.3 && Math.abs(level * 20 - Math.round(level * 20)) < 1e-6, `turned up to a step, got ${level}`);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      // The second press of a double-click does not skip the scene.
      await link("first.webm").dblclick();
      await page.waitForTimeout(150);
      assert.equal(await page.locator(".cinema .carried").count(), name === "small" ? 0 : 1, "the tape is on its way, or already in without motion");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      await menu("first.webm", "Rename");
      await press("Cancel", dialog);
    },
    async look() {
      if (name === "desktop") {
        // The rack under the television
        const rack = page.getByRole("navigation", { name: "Tape rack" });
        await rack.getByText(/ free$/).waitFor();
        await link("backup.sh").click();
        await page.locator(".cm-content").waitFor();
        await page.goBack();
        await rack.getByRole("link", { name: /^backup.sh/ }).waitFor();
        await menu("photo.png", "Pin to the rack");
        await rack.getByRole("button", { name: "Unpin photo.png" }).waitFor();
        await shot("rack");
        await menu("photo.png", "Rename");
        await dialog.getByLabel("New name").fill("beach.png");
        await press("Rename", dialog);
        await rack.getByRole("button", { name: "Unpin beach.png" }).waitFor();
        await menu("beach.png", "Rename");
        await dialog.getByLabel("New name").fill("photo.png");
        await press("Rename", dialog);
        await rack.getByRole("button", { name: "Unpin photo.png" }).click();
        await link("photo.png").waitFor();

        // A full rack scrolls
        const recent = Array.from({ length: 25 }, (_, i) => ({ path: `${folder}/tape ${i + 1}.py` }));
        for (const { path } of recent) await writeFile(`${server.folder}/${path}`, "print(1)\n");
        await page.evaluate((value) => localStorage.setItem("silentfiles-rack", value), JSON.stringify({ pins: [], recent }));
        await page.reload();
        await rack.getByRole("link").first().waitFor();
        await rack.locator(".tapes").hover();
        await page.locator("h1:visible").click();
        await rack.locator(".tapes").hover();
        const still = await sounds();
        await page.mouse.wheel(0, 400);
        await page.waitForFunction(() => document.querySelector(".tapes").scrollTop > 200);
        await page.waitForFunction((count) => window.sounds > count, still);
        await shot("rack-full");
        await rack.getByRole("link", { name: /^tape 25.py/ }).scrollIntoViewIfNeeded();

        // A cassette slides out with a sound, unless sounds are off
        const cassette = rack.getByRole("link", { name: /^tape 24.py/ });
        await page.locator("h1:visible").click();
        await cassette.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200); // A rack that scrolls has another sound.
        const before = await sounds();
        await cassette.hover();
        await page.waitForFunction((count) => window.sounds > count, before);
        assert.notEqual(await cassette.evaluate((node) => getComputedStyle(node).transform), "none");
        await shot("cassette-out");
        await page.locator("h1:visible").hover();
        await page.evaluate(() => localStorage.setItem("silentfiles", JSON.stringify({ ...JSON.parse(localStorage.getItem("silentfiles")), sound: false })));
        await page.reload();
        await page.locator("h1:visible").click();
        await cassette.hover();
        assert.equal(await sounds(), 0);
        await page.evaluate(() => localStorage.setItem("silentfiles", JSON.stringify({ ...JSON.parse(localStorage.getItem("silentfiles")), sound: true })));
        for (const { path } of recent) await rm(`${server.folder}/${path}`);
        await page.reload();
        await link("photo.png").waitFor();
      }
      // Look at the folder in other ways
      const names = () => page.locator("tbody td.name a > span").allTextContents();
      const view = async (...choose) => {
        await press("View");
        for (const [label, value] of choose) {
          const role = value === undefined ? (label.startsWith("Show ") ? "switch" : "radio") : "combobox";
          const control = page.locator(".panel").getByRole(role, { name: label, exact: true });
          if (value === undefined) await control.click();
          else await control.selectOption(value);
        }
        if (choose.length > 1) await fits(`view-${choose[0][1] ?? choose[0][0]}`);
        await page.keyboard.press("Escape");
      };
      await view(["Sort by", "Type"], ["Order", "Descending"]);
      assert.deepEqual((await names()).at(0), "backup.sh");
      await view(["Sort by", "Name"], ["Order", "Ascending"], ["Group by", "Type"]);
      assert.deepEqual(await page.locator("tr.group").allTextContents(), ["Images", "Documents", "Code"]);
      await fits("groups");
      await view(["Type", "Images"]);
      assert.deepEqual(await names(), ["photo.png", "photo (2).png"].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
      await page.getByText("Showing 2 of 5 items").waitFor();
      await fits("filter");
      await press("Remove filter: Type, Images");
      await upload(".secret", "text/plain", Buffer.from("x"));
      await link(".secret").waitFor();
      await view(["Show hidden files"]);
      await link(".secret").waitFor({ state: "detached" });
      await view(["Large icons"], ["Group by", "No groups"]);
      await fits("gallery");
      await view(["Icons"]);
      await fits("icons");
      await link("backup.sh").focus();
      await page.keyboard.press("ArrowLeft");
      assert.equal(await page.evaluate(() => document.activeElement.querySelector("span").textContent), "backup (2).sh");
      await view(["Compact"]);
      await fits("compact");
      await view(["List"], ["Show hidden files"]);
      await trash(".secret");

      // Settings hold after a reload
      await page.getByRole("link", { name: "Settings" }).click();
      await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
      // Safari's engine once needed two seconds here.
      const layout = await page.evaluate(() => {
        const sheet = document.querySelector(".sheet");
        sheet.style.display = "none";
        document.body.offsetHeight;
        const from = performance.now();
        sheet.style.display = "";
        document.body.offsetHeight;
        return performance.now() - from;
      });
      assert.ok(layout < 300, `Settings takes ${Math.round(layout)} ms to lay out`);
      for (const theme of ["Daylight", "Rental night", "Night bus", "Amber"]) {
        await page.getByRole("radio", { name: theme }).check();
        await fits(`theme-${theme}`);
        if (name === "phone" || name === "small") {
          const [ink, ground] = await page.evaluate(() => [".tabs .add", ".drawer"].map((one, i) => getComputedStyle(document.querySelector(one))[i ? "backgroundColor" : "color"].match(/\d+/g).slice(0, 3).reduce((sum, part, at) => sum + (part / 255) ** 2.2 * [0.2126, 0.7152, 0.0722][at], 0)));
          assert.ok((Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05) >= 4.5, `the plus beside the tabs can be seen in ${theme}`);
        }
      }
      await page.getByRole("radio", { name: "Dracula" }).check();
      await page.getByRole("switch", { name: "Wrap long lines" }).check();
      await page.locator(".preview .cm-lineWrapping").waitFor();
      await page.reload();
      assert.ok(await page.getByRole("radio", { name: "Dracula" }).isChecked());
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "amber");
      await page.locator(".preview").scrollIntoViewIfNeeded();
      await fits("settings-editor");
      await page.getByRole("radio", { name: "After hours" }).check();
      await page.goBack();
      await link("backup.sh").waitFor();
    },

    async slides() {
      /** A grey PNG of this size */
      const plain = (wide, high) => {
        const part = (type, data) => {
          const body = Buffer.concat([Buffer.from(type), data]);
          const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
          length.writeUInt32BE(data.length);
          sum.writeUInt32BE(crc32(body));
          return Buffer.concat([length, body, sum]);
        };
        const head = Buffer.alloc(13);
        head.writeUInt32BE(wide);
        head.writeUInt32BE(high, 4);
        head[8] = 8; // Bits of grey for each pixel
        const rows = deflateSync(Buffer.concat(Array.from({ length: high }, () => Buffer.concat([Buffer.alloc(1), Buffer.alloc(wide, 160)]))));
        return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), part("IHDR", head), part("IDAT", rows), part("IEND", Buffer.alloc(0))]);
      };
      for (const [file, content] of [["a wide.png", plain(2400, 500)], ["b tall.png", plain(500, 2400)], ["c broken.png", "no picture"], ["d small.png", plain(60, 40)]]) await writeFile(`${server.folder}/${folder}/${file}`, content);
      await page.reload();
      const settled = () => page.waitForFunction(() => document.querySelector(".darkroom") && !document.querySelector(".darkroom[data-scene]"));
      const lit = (label) => page.waitForFunction((label) => document.querySelector(".darkroom[data-lamp=on] h2")?.textContent === label && Number(getComputedStyle(document.querySelector(".shade")).opacity) === 0, label);
      const gone = async () => {
        await dialog.waitFor({ state: "detached" }).catch(async (error) => {
          const state = await page.evaluate(() => JSON.stringify([{ ...document.querySelector(".darkroom")?.dataset }, document.querySelector(".darkroom h2")?.textContent, Boolean(document.fullscreenElement), document.activeElement?.className]));
          throw new Error(`The viewer stays: ${state} ${error.message}`);
        });
        await page.locator(".darkroom").waitFor({ state: "detached" });
        assert.equal(await page.locator("[data-out], .slide").count(), 0, "nothing of the scene stays behind");
      };
      // A press on Zoom before the picture is there is not lost.
      const { promise: pressed, resolve: letGo } = Promise.withResolvers();
      await page.route(/\/api\/file\?path=.*small\.png/, async (route) => {
        await pressed;
        await route.continue();
      });
      await link("d small.png").click();
      await settled();
      await page.locator(".stage[aria-busy]").waitFor();
      await page.keyboard.press("+");
      letGo();
      await dialog.getByText("140%").waitFor();
      await page.unroute(/\/api\/file\?path=.*small\.png/);
      await page.keyboard.press("Escape");
      await gone();
      /** The whole picture is on the glass, in its own shape. */
      const whole = async (shape) => {
        await page.waitForFunction(() => document.querySelectorAll(".plate").length === 1 && document.querySelector(".stage").getAnimations({ subtree: true }).every((one) => one.playState !== "running"));
        const [inner, outer] = [await dialog.locator(".plate img").boundingBox(), await dialog.locator(".stage").boundingBox()];
        assert.ok(inner.x >= outer.x - 1 && inner.y >= outer.y - 1 && inner.x + inner.width <= outer.x + outer.width + 1 && inner.y + inner.height <= outer.y + outer.height + 1, `the picture is cut off: ${JSON.stringify([inner, outer])}, ${new Error().stack.split("\n")[2].trim()}`);
        assert.ok(Math.abs(inner.width / inner.height / shape - 1) < 0.02, `the picture is ${Math.round(inner.width)} by ${Math.round(inner.height)} and not ${shape.toFixed(2)}, ${await page.locator(".darkroom").evaluate((room) => room.outerHTML.slice(0, 160))}, ${new Error().stack.split("\n")[2].trim().slice(-12)}`);
      };

      // In, and through all pictures. Broken ones say so.
      await page.locator("h1:visible").click(); // The first press wakes the sound of the browser, which takes a moment.
      await page.waitForTimeout(400);
      const before = await sounds();
      await link("a wide.png").click();
      await lit("a wide.png");
      await settled();
      await whole(options.viewport.width < 720 ? 1 / 4.8 : 4.8);
      if (!options.reducedMotion) assert.ok((await sounds()) - before >= 4, "slide, viewer, slot and lamp are heard");
      await fits("slides");
      await control("Next picture");
      await lit("b tall.png");
      await page.waitForFunction(() => document.querySelectorAll(".plate").length === 1);
      await whole(500 / 2400);
      await page.keyboard.press("ArrowRight");
      await dialog.getByText("can't be shown").waitFor();

      // Pressed faster than slides can move: the last one counts.
      for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
      await dialog.getByText("Picture 2 of 6").waitFor();
      await lit("b tall.png");
      await page.waitForFunction(() => document.querySelectorAll(".plate").length === 1);

      // Nothing but the picture, and back. Another size of the window fits it again.
      /** Presses F and follows the height of the picture until `after` holds. It only ever changes in one direction. */
      const pass = async (after, way) => {
        const heights = await page.evaluateHandle(() => {
          const all = [];
          const look = () => {
            const picture = document.querySelector(".plate img");
            if (picture) all.push(picture.getBoundingClientRect().height), requestAnimationFrame(look);
          };
          look();
          return all;
        });
        await page.keyboard.press("f");
        await page.waitForFunction((after) => document.querySelector(after), after);
        await page.waitForTimeout(100);
        // WebKit stops drawing for a moment when it goes to full screen.
        await heights.evaluate(async (all) => {
          const seen = all.length;
          while (all.length < seen + 3) await new Promise((later) => setTimeout(later, 20));
        });
        const steps = await heights.jsonValue();
        steps.forEach((height, i) => i && assert.ok((height - steps[i - 1]) * way > -1, `the picture jumps from ${steps[i - 1]} to ${height}`));
        assert.ok((steps.at(-1) - steps[0]) * way > 0, `it changes at all: ${steps.map(Math.round)}`);
      };
      await pass(".darkroom[data-full]:not([data-passing])", 1);
      await whole(500 / 2400);
      assert.equal(await dialog.locator(".plate").evaluate((node) => getComputedStyle(node, "::before").display), "none", "no mount around the picture");
      await control("Next picture");
      await page.keyboard.press("ArrowLeft");
      await lit("b tall.png");
      await pass(".darkroom:not([data-full], [data-passing])", -1);
      await page.setViewportSize({ width: options.viewport.width, height: options.viewport.height - 90 });
      await page.waitForTimeout(150);
      await whole(500 / 2400);
      await page.setViewportSize(options.viewport);
      await control("Eject");
      await gone();
      await page.waitForFunction(() => document.activeElement?.dataset.path?.endsWith("b tall.png"));

      // On a phone held upright the whole viewer lies on its side for a wide picture, and stands for a tall one.
      const isPhone = options.viewport.width < 720;
      const lies = async (on) => {
        await page.waitForFunction((on) => document.querySelector(".darkroom").hasAttribute("data-lying") === on && !document.querySelector(".view").getAnimations().length, on).catch(async () => {
          throw new Error(`the viewer should ${on ? "lie" : "stand"}: ${JSON.stringify(await page.evaluate(async () => {
            let frames = 0;
            const count = () => (frames++, requestAnimationFrame(count));
            count();
            await new Promise((later) => setTimeout(later, 500));
            const room = document.querySelector(".darkroom");
            return { frames, size: [innerWidth, innerHeight], seen: document.visibilityState, room: room?.outerHTML.slice(0, 200), moves: room?.getAnimations({ subtree: true }).map((one) => [one.effect.target?.className, one.playState, one.currentTime]) };
          }))}`);
        });
        const [glass, keys] = [await dialog.locator(".stage").boundingBox(), await dialog.locator(".fascia").boundingBox()];
        if (on) assert.ok(glass.height > glass.width && keys.y > glass.y + glass.height * 0.6, "glass above, keys at the lower end of the phone");
        for (const key of await dialog.getByRole("button").all()) {
          const box = await key.boundingBox();
          assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= page.viewportSize().width && box.y + box.height <= page.viewportSize().height, "a key is off the screen");
        }
      };
      await link("a wide.png").click();
      await lit("a wide.png");
      await settled();
      await lies(isPhone);
      await whole(isPhone ? 1 / 4.8 : 4.8);
      await shot("slides-lying");
      if (isPhone) {
        // A swipe along the picture, which is up on the screen, brings the next one, and the viewer stands up for it.
        const glass = await dialog.locator(".stage").boundingBox();
        const [middle, low] = [glass.x + glass.width / 2, glass.y + glass.height * 0.7];
        await page.mouse.move(middle, low);
        await page.mouse.down();
        await page.mouse.move(middle, low - 100, { steps: 4 });
        await page.mouse.up();
        await lit("b tall.png");
        await lies(false);
        await whole(500 / 2400);
        await page.keyboard.press("ArrowLeft");
        await lit("a wide.png");
        await lies(true);
        // The spot under the finger stays where it is.
        const spot = { clientX: middle + 20, clientY: low, deltaY: -300, bubbles: true, cancelable: true };
        const at = () => dialog.locator(".plate img").boundingBox();
        const before = await at();
        await dialog.locator(".stage").dispatchEvent("wheel", spot);
        const after = await at();
        const part = (box) => (spot.clientY - box.y) / box.height;
        assert.ok(after.height > before.height * 1.5 && Math.abs(part(after) - part(before)) < 0.02, "it zooms around the finger");
        await page.keyboard.press("0");
        await page.waitForTimeout(250);
      }
      await page.keyboard.press("f");
      await page.waitForFunction(() => document.querySelector(".darkroom[data-full]:not([data-passing])"));
      await whole(isPhone ? 1 / 4.8 : 4.8);
      if (isPhone) assert.ok((await dialog.locator(".plate img").boundingBox()).height > options.viewport.height * 0.95, "it fills the screen");
      await shot("slides-lying-full");
      if (isPhone) {
        // A phone takes the key that was tapped last for one under the pointer. The keys hide all the same.
        // They may have gone already, so the pointer goes to the place and not to the key.
        const spot = await dialog.getByRole("button", { name: "Next picture" }).boundingBox();
        await page.mouse.move(spot.x + spot.width / 2, spot.y + spot.height / 2);
        await page.waitForFunction(() => document.querySelector(".darkroom[data-full][data-resting]"));
      }
      await page.keyboard.press("f");
      await page.waitForFunction(() => document.querySelector(".darkroom:not([data-full], [data-passing])"));
      if (isPhone) {
        // The phone itself is turned.
        await page.setViewportSize({ width: options.viewport.height, height: options.viewport.width });
        await lies(false);
        await whole(4.8);
        await page.setViewportSize(options.viewport);
        await lies(true);
      }
      await page.keyboard.press("Escape");
      await gone();

      // People who like it upright choose so on their phone.
      const files = page.url();
      const prefer = async (label) => {
        await page.goto(new URL("/settings", files).href);
        const choice = page.getByRole("group", { name: "Slide viewer" });
        await page.getByRole("group", { name: "Animation" }).waitFor();
        assert.equal(await choice.count(), isPhone ? 1 : 0, "only phones have the choice");
        if (isPhone) await choice.getByRole("radio", { name: label }).click();
        if (isPhone) await choice.scrollIntoViewIfNeeded(), await shot("slides-choice");
        await page.goto(files);
        await link("a wide.png").click();
        await lit("a wide.png");
        await settled();
      };
      await prefer("Keep upright");
      await lies(false);
      await whole(4.8);
      await shot("slides-upright");
      await page.keyboard.press("f");
      await page.waitForFunction(() => document.querySelector(".darkroom[data-full]:not([data-passing])"));
      await whole(4.8);
      await page.keyboard.press("f");
      await page.waitForFunction(() => document.querySelector(".darkroom:not([data-full], [data-passing])"));
      await page.keyboard.press("Escape");
      await gone();
      if (isPhone) {
        await prefer("Turn for wide pictures");
        await lies(true);
        await page.keyboard.press("Escape");
        await gone();
      }

      // Closed on its way in, at several moments
      for (const wait of [80, 450, 800, 1100]) {
        await link("a wide.png").click();
        await page.waitForTimeout(wait);
        await page.keyboard.press("Escape");
        await gone();
      }
      // On a phone it waits a moment for the shape of the picture. Escape counts then too.
      const slow = /\/api\/file\?path=.*wide\.png/;
      await page.route(slow, async (route) => (await new Promise((done) => setTimeout(done, 700)), route.continue().catch(() => {})));
      await link("a wide.png").click();
      await dialog.waitFor();
      await page.keyboard.press("Escape");
      await gone();
      await page.unroute(slow);
      // A press ends the scene.
      await link("d small.png").click();
      await page.keyboard.press("0");
      await settled();
      await lit("d small.png");
      assert.equal(await dialog.locator("output").textContent(), "100%");
      await page.keyboard.press("Escape");
      await gone();
      if (name !== "desktop") return;

      // From the rack, also when the picture is in another folder
      await page.goto("/");
      await page.getByRole("navigation", { name: "Tape rack" }).getByRole("link", { name: /^a wide.png/ }).click();
      await lit("a wide.png");
      assert.equal(await dialog.getByRole("button", { name: "Next picture" }).count(), 0);
      await control("Eject");
      await gone();
      assert.equal(new URL(page.url()).pathname, "/");
    },
    async act() {
      const about = page.getByRole("button", { name: "Actions for this folder" });
      if (await about.isVisible()) {
        // The next folder takes its time. Until it is there, the key still belongs to the folder that is shown.
        const slow = (url) => url.pathname === "/api/list" && !url.searchParams.get("path");
        await page.reload();
        await about.waitFor();
        await page.route(slow, (route) => new Promise((done) => setTimeout(done, 1000)).then(() => route.continue()).catch(() => {}));
        const opened = await page.evaluate(async () => {
          const key = document.querySelector('[aria-label="Actions for this folder"]');
          document.querySelector('.deck a.home').click();
          await new Promise((done) => setTimeout(done, 20));
          key.click();
          return Boolean(document.querySelector(".menu:popover-open"));
        });
        assert.ok(opened, "the menu of the folder is dead while the next one is fetched");
        await page.waitForURL("/");
        await page.unrouteAll({ behavior: "wait" });
        await page.goto(`/browse/${encodeURIComponent(folder)}`);
      }
      {
        // The list is drawn again under an open menu, as after an upload. The menu stays where it was.
        await press("Actions for backup.sh");
        const open = page.locator(".menu:popover-open");
        await open.waitFor();
        await page.waitForTimeout(400);
        const place = await open.boundingBox();
        await page.evaluate(() => {
          const row = document.querySelector('tr[data-path$="/backup.sh"]');
          const key = row.querySelector('[aria-label^="Actions for"]');
          const again = key.cloneNode(true);
          key.replaceWith(again);
          again.replaceWith(key); // The same key for the steps that follow, but it was gone for a moment
        });
        await page.waitForTimeout(100);
        const now = await open.boundingBox();
        assert.ok(Math.abs(now.x - place.x) < 4 && Math.abs(now.y - place.y) < 4, `the menu moved when the list was drawn again: ${JSON.stringify([place, now])}`);
        await page.keyboard.press("Escape");
        await open.waitFor({ state: "detached" });
      }
      // Select by pressing rows, copy, pack, unpack, delete from the keyboard
      await press("Select");
      await link("backup.sh").click();
      await link("photo.png").click();
      await page.locator(".chosen").getByText("2 selected").waitFor();
      assert.equal(await page.locator(".tally .picked").textContent(), "2 selected", "The machine does not count the selection");
      await fits("selecting");
      await act("Copy");
      await press("Copy here", dialog);
      await link("photo (3).png").waitFor();
      await link("backup (3).sh").waitFor();
      await page.keyboard.press("Escape");
      const row = (label) => page.locator("tbody tr", { has: page.getByRole("link", { name: label, exact: true }) });
      await clear();
      await row("backup (3).sh").click({ button: "right" });
      await fits("menu");
      await pick("Compress…");
      await dialog.getByLabel("Name").fill("packed");
      await press("Compress", dialog);
      await link("packed.zip").waitFor();
      await link("backup (3).sh").focus();
      await page.keyboard.press("ControlOrMeta+Shift+Delete");
      await link("backup (3).sh").waitFor({ state: "detached" });
      assert.equal(await dialog.count(), 0);
      await menu("packed.zip", "Extract here");
      await link("backup (3).sh").waitFor();
      await upload("broken.zip", "application/zip", Buffer.from("PK\x03\x04 this is cut off"));
      await menu("broken.zip", "Extract here");
      await page.locator("#uploads").getByText("This archive is damaged").waitFor();
      await fits("problem");
      await press("Dismiss", page.locator("#uploads"));
      await link("photo (3).png").focus();
      await page.keyboard.press("Delete");
      await press("Delete for good", dialog);
      await link("photo (3).png").waitFor({ state: "detached" });
      for (const item of ["backup (3).sh", "broken.zip", "packed.zip"]) await trash(item);

      // Download: a file as it is, a selection or a folder as an archive
      const saved = async (act) => {
        const [file] = await Promise.all([page.waitForEvent("download"), act()]);
        return file.suggestedFilename();
      };
      assert.equal(await saved(() => menu("backup.sh", "Download")), "backup.sh");
      if (await page.getByRole("button", { name: "Download this folder", exact: true }).isVisible()) await press("Download this folder");
      else await press("Actions for this folder"), await pick("Download this folder");
      await dialog.getByRole("combobox", { name: "Archive" }).selectOption("7Z, very small");
      await dialog.getByRole("switch", { name: "Include subfolders" }).uncheck();
      await fits("download");
      assert.equal(await saved(() => press("Download", dialog)), `${folder}.7z`);
      await page.locator("h1:visible").focus();
      await page.keyboard.press("?");
      await page.getByRole("heading", { name: "Shortcuts" }).waitFor();
      await fits("shortcuts");
      await page.goBack();
      await link("backup.sh").waitFor();

      // Every step is written down, with the reason when it failed
      await page.getByRole("link", { name: "Activity" }).click();
      await page.getByRole("heading", { name: "Activity" }).waitFor();
      await page.locator(".log").getByText("Compressed").first().waitFor();
      await fits("activity");
      await press("Failed");
      await page.locator(".log .reason", { hasText: "This archive is damaged" }).waitFor();
      assert.equal(await page.locator('.log li:not([data-state="failed"])').count(), 0);
      await page.goBack();
      await link("backup.sh").waitFor();

      // Rename, move, trash, undo, delete
      await menu("server.log", "Rename");
      await dialog.getByLabel("New name").fill("old.log");
      await press("Rename", dialog);
      await link("old.log").waitFor();
      // From the keyboard: the boxes can't be seen, but they are there.
      await page.getByLabel("Select photo (2).png").focus();
      await page.keyboard.press("Space");
      await link("old.log").click();
      await page.locator(".chosen").getByText("2 selected").waitFor();
      const pulled = (label) => page.locator(`tr[data-path$="/${label}"]`).evaluate((row) => new DOMMatrix(getComputedStyle(row.querySelector(".size")).transform).e + new DOMMatrix(getComputedStyle(row).transform).f);
      for (let tries = 0; Math.abs(await pulled("old.log")) <= 6; tries++) {
        assert.ok(tries < 30, `a selected item is not pulled out: ${await pulled("old.log")}`);
        await page.waitForTimeout(100);
      }
      assert.equal(await pulled("backup.sh"), 0);
      await fits("selected");
      await act("Move");
      await press("Files", dialog);
      await dialog.getByRole("button", { name: folder }).waitFor();
      await press("Move here", dialog);
      await page.getByText("Moved to Files").waitFor();
      await link("old.log").waitFor({ state: "detached" });
      await trash("photo.png");
      await press("Undo");
      await link("photo.png").waitFor();
      await fits("folder");
      await page.locator(".sheet").evaluate((sheet) => sheet.scrollTo(0, 0));
      await page.locator(".above").getByRole("link", { name: "Files" }).click();
      await link("old.log").waitFor();
      await page.getByRole("searchbox").fill("BACKUP");
      await link(`${folder}/backup.sh`).waitFor();
      await fits("search");
      await page.getByRole("searchbox").fill("");
      await press("Select");
      await press("Select everything");
      await act("Delete");
      await fits("delete");
      await press("Move to trash", dialog);
      await page.getByText("Nothing here yet").waitFor();
      await page.getByRole("link", { name: "Trash" }).click();
      await page.locator(".rows").getByRole("link", { name: /^old\.log/ }).waitFor();
      await fits("trash");
      await press("Empty trash");
      await press("Delete for good", dialog);
      await page.getByText("The trash is empty").waitFor();
    },

    async git() {
      await upload("notes.txt", "text/plain", Buffer.from("one\n"));
      await link("notes.txt").waitFor();
      await press("New");
      await press("Git repository", page.locator(".menu"));
      await page.getByText("No commits yet.").waitFor();
      await page.locator(".changes summary", { hasText: "notes.txt" }).click();
      await page.getByText("New file, 4 bytes").waitFor();
      await page.getByLabel("What did you change?").fill("Start with notes");
      await press("Commit all");
      await page.locator("#uploads, #toast").getByText("Connect your GitHub account in Settings").waitFor();
      await promisify(execFile)("git", ["-C", server.folder, "config", "user.name", "Owner"]);
      await promisify(execFile)("git", ["-C", server.folder, "config", "user.email", "owner@example.com"]);
      await press("Commit all");
      await page.getByText("Everything is committed.").waitFor();
      await writeFile(`${server.folder}/notes.txt`, "two\n");
      await page.reload();
      await page.locator(".changes summary", { hasText: "notes.txt" }).click();
      await page.locator('.diff [data-kind="add"]', { hasText: "+two" }).waitFor();
      await page.locator(".commits summary", { hasText: "Start with notes" }).click();
      await page.locator('.commits .diff [data-kind="add"]', { hasText: "+one" }).waitFor();
      await fits("git");
      await press("Branch main");
      await press("New branch…", page.locator(".menu"));
      await dialog.getByLabel("Name").fill("not..valid");
      await press("Create", dialog);
      await dialog.getByText("can't be the name of a branch").waitFor();
      await dialog.getByLabel("Name").fill("second-draft");
      await press("Create", dialog);
      await page.getByRole("button", { name: "Branch second-draft" }).waitFor();
      await page.locator(".above").getByRole("link", { name: "Files" }).click();
      await page.getByRole("link", { name: "Git, branch second-draft, 1 change" }).waitFor();
      await fits("git-folder");
      await press("New");
      await press("Clone Git repository…", page.locator(".menu"));
      await dialog.getByLabel("Address").fill("ftp://example.com/x");
      await press("Clone", dialog);
      await dialog.getByText("Give an address that starts with").waitFor();
      await fits("clone");
    },

    async idle() {
      // A minute without anybody: the television shows the logo and the time, and its picture again at the first move
      await page.addInitScript(() => {
        const real = window.setTimeout;
        const now = performance.now.bind(performance);
        window.setTimeout = (run, time, ...rest) => real(run, time > 5000 ? 1500 : time, ...rest);
        window.skipped = 0;
        performance.now = () => now() + window.skipped;
        const draw = CanvasRenderingContext2D.prototype.fillText;
        window.written = [];
        CanvasRenderingContext2D.prototype.fillText = function (text, ...at) {
          window.written.push(text);
          return draw.call(this, text, ...at);
        };
      });
      await writeFile(`${server.folder}/idle.txt`, "Nobody is here");
      await page.reload();
      await link("idle.txt").waitFor();
      await page.mouse.move(700, 300);
      const clocks = () => page.evaluate(() => window.written.filter((text) => text === "SilentFiles").length);
      assert.equal(await clocks(), 0);
      await page.waitForTimeout(700);
      await shot("idle-before");
      await page.evaluate(() => (window.skipped = 60000));
      if (!(await page.locator(".glass").isVisible())) {
        await page.waitForTimeout(2500);
        return assert.equal(await clocks(), 0); // It has no television next to the files.
      }
      await page.waitForFunction(() => window.written.includes("SilentFiles"));
      await page.waitForTimeout(700);
      await shot("idle-logo");
      await page.waitForFunction(() => window.written.includes("Trash"));
      await page.waitForTimeout(700);
      await shot("idle-desktop");
      await page.locator(".glass").screenshot({ path: `${process.env.SHOTS ?? server.outside}/${name}-idle-glass.png` });
      const time = await page.evaluate(() => new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(new Date()).slice(0, 2));
      assert.ok(await page.evaluate((time) => window.written.some((text) => text.startsWith(time)), time));
      await page.mouse.move(720, 320);
      await page.waitForTimeout(700);
      await shot("idle-after");
      const shown = await clocks();
      await page.waitForTimeout(1800);
      assert.equal(await clocks(), shown);
    },

    async drop() {
      // Files and folders dragged in from the device, the way the browser gets them from the system
      const device = `${server.outside}/device`;
      await mkdir(`${device}/Album/one`, { recursive: true });
      await Promise.all([writeFile(`${device}/Album/one/song.txt`, "la"), writeFile(`${device}/dropped.txt`, "from the desk"), mkdir(`${server.folder}/Landing`, { recursive: true })]);
      await page.reload();
      await link("Landing").waitFor();
      const sign = page.locator(".landing");
      const middle = async (node) => {
        const { x, y, width, height } = await node.boundingBox();
        return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
      };
      const real = page.context().browser().browserType().name() === "chromium";
      const cdp = real && (await page.context().newCDPSession(page));
      /** Chromium takes true paths, folders too. Elsewhere the page gets the same events with a file made in it. */
      const drag = async (type, node, files) => {
        const at = await middle(node);
        if (real) {
          // The first move onto something else only enters it; a hand that rests goes on telling the page.
          for (let times = type === "dragOver" ? 2 : 1; times; times--) await cdp.send("Input.dispatchDragEvent", { type, ...at, data: { items: [], files, dragOperationsMask: 1 } });
          return;
        }
        await page.evaluate(([type, { x, y }, name]) => {
          const dataTransfer = new DataTransfer();
          dataTransfer.items.add(new File(["from the desk"], name));
          document.elementFromPoint(x, y).dispatchEvent(new DragEvent(type.toLowerCase(), { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer }));
        }, [type, at, nameOf(files[0])]);
      };
      const nameOf = (path) => path.split("/").pop();
      const heading = page.getByRole("heading", { name: "Files", exact: true });
      const one = [`${device}/dropped.txt`];
      // Over the page, then over a folder, then out of the window again
      await drag("dragEnter", heading, one);
      await drag("dragOver", heading, one);
      await sign.getByText("into Files").waitFor();
      await page.waitForTimeout(350);
      await shot("drop-page");
      await drag("dragOver", link("Landing"), one);
      await sign.getByText("into Landing").waitFor();
      assert.equal(await page.locator("[data-drop]").count(), 1);
      await shot("drop-folder");
      if (real) await cdp.send("Input.dispatchDragEvent", { type: "dragCancel", x: 0, y: 0, data: { items: [], files: one, dragOperationsMask: 1 } });
      else await page.evaluate(() => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([""], "x"));
        document.body.dispatchEvent(new DragEvent("dragleave", { bubbles: true, dataTransfer }));
      });
      await sign.waitFor({ state: "detached" });
      assert.equal(await page.locator("[data-drop]").count(), 0);
      // Let go over the folder: it goes in there
      const all = real ? [...one, `${device}/Album`] : one;
      await drag("dragEnter", link("Landing"), all);
      await drag("dragOver", link("Landing"), all);
      await drag("drop", link("Landing"), all);
      await page.getByText(/^Uploaded /).first().waitFor();
      await sign.waitFor({ state: "detached" });
      assert.equal(await readFile(`${server.folder}/Landing/dropped.txt`, "utf8"), "from the desk");
      if (real) assert.equal(await readFile(`${server.folder}/Landing/Album/one/song.txt`, "utf8"), "la");
      await assert.rejects(readFile(`${server.folder}/dropped.txt`));
      await clear();
      // Let go over the page: it goes into the folder that is open, and shows in the list
      await drag("dragEnter", heading, one);
      await drag("dragOver", heading, one);
      await drag("drop", heading, one);
      await link("dropped.txt").waitFor();
      await clear();
      // The trash refuses, and says why
      await page.getByRole("link", { name: "Trash", exact: true }).first().click();
      const trash = page.getByRole("heading", { name: "Trash", exact: true });
      await trash.waitFor();
      await page.getByText("The trash is empty.").waitFor();
      await drag("dragEnter", trash, one);
      await drag("dragOver", trash, one);
      await sign.getByText("The trash takes no new files").waitFor();
      // A hand that rests, until the sign has come up
      await assert.doesNotReject(async () => {
        for (let i = 0; i < 20; i++) {
          await drag("dragOver", trash, one);
          if ((await sign.evaluate((node) => getComputedStyle(node).opacity)) === "1") return;
          await page.waitForTimeout(80);
        }
        throw new Error("the sign stays pale");
      });
      await shot("drop-refused");
      if (real) await cdp.detach();
      await page.locator(".above").getByRole("link", { name: "Files" }).click();
      await heading.waitFor();
    },

    async bring() {
      // A whole folder from the device, twice: the second gets a number
      const trip = `${server.outside}/device/Trip`;
      await mkdir(`${trip}/day 1/raw`, { recursive: true });
      await writeFile(`${trip}/plan.txt`, "plan");
      await writeFile(`${trip}/day 1/raw/a.txt`, "a");
      await press("Upload");
      await fits("upload-menu");
      await page.keyboard.press("Escape");
      for (const name of ["Trip", "Trip (2)"]) {
        await page.locator("input[webkitdirectory]").setInputFiles(trip);
        await link(name).waitFor();
        await page.getByText("Uploaded Trip").first().waitFor();
        assert.equal(await readFile(`${server.folder}/${name}/day 1/raw/a.txt`, "utf8"), "a");
        assert.equal(await readFile(`${server.folder}/${name}/plan.txt`, "utf8"), "plan");
        await clear();
      }

      // Dropped folders, also empty ones. A test can't drop real ones, so these behave like them.
      const dropped = await page.evaluate(async () => {
        const { fromDrop } = await import(document.querySelector("script[type=module]").src.replace("app.js", "upload.js"));
        const file = (name) => ({ isFile: true, name, file: (done) => done(new File(["x"], name)) });
        const folder = (name, inner) => ({ name, createReader: () => ({ readEntries: (done) => done(inner.splice(0, 100)) }) });
        const top = folder("Box", [folder("empty", []), ...Array.from({ length: 150 }, (_, i) => file(`${i}.txt`))]);
        const items = [top, file("alone.txt")].map((entry) => ({ kind: "file", webkitGetAsEntry: () => entry, getAsFile: () => null }));
        return (await fromDrop(items)).map(({ path, dir }) => (dir ? `${path}/` : path));
      });
      assert.equal(dropped.length, 153);
      for (const path of ["Box/", "Box/empty/", "Box/149.txt", "alone.txt"]) assert.ok(dropped.includes(path), path);

      // The connection breaks twice, once before a piece arrives and once before its answer does
      const large = Buffer.alloc(20_000_000, "tape after tape ");
      const asked = [];
      await page.route("**/api/upload?*", async (route) => {
        asked.push(new URL(route.request().url()).searchParams.get("at"));
        if (asked.length === 2) return route.abort("connectionreset");
        if (asked.length === 4) {
          await route.fetch();
          return route.abort("connectionreset");
        }
        return route.continue();
      });
      await upload("film.bin", "application/octet-stream", large);
      await page.getByText("Waiting for the connection").waitFor();
      await fits("upload-waiting");
      await page.getByText("Uploaded film.bin").waitFor({ timeout: 20_000 });
      assert.deepEqual(asked, ["0", "8388608", "8388608", "16777216", "16777216"]);
      assert.ok(large.equals(await readFile(`${server.folder}/film.bin`)), "the file is not the same");
      await page.unroute("**/api/upload?*");
      await link("film.bin").waitFor();

      // Stop can be pressed while the server is still replying with the upload ID.
      await clear();
      const opening = Promise.withResolvers();
      const release = Promise.withResolvers();
      await page.route("**/api/upload", async (route) => {
        const response = await route.fetch();
        opening.resolve();
        await release.promise;
        await route.fulfill({ response });
      });
      let pieces = 0;
      await page.route("**/api/upload?*", (route) => {
        if (route.request().method() !== "PATCH") return route.continue();
        pieces++;
        return route.abort();
      });
      await upload("stopped.bin", "application/octet-stream", large);
      await opening.promise;
      const stopped = page.waitForResponse((response) => response.request().method() === "DELETE" && new URL(response.url()).pathname === "/api/upload");
      try {
        await press("Stop", page.locator(".winder"));
      } finally {
        release.resolve();
      }
      assert.equal((await stopped).status(), 204);
      assert.equal(pieces, 0);
      await page.locator(".winder").waitFor({ state: "detached" });
      await page.unroute("**/api/upload");
      await page.unroute("**/api/upload?*", { behavior: "ignoreErrors" });
      await page.goto("/activity");
      await page.getByText("You stopped this before it finished.").first().waitFor();
      assert.ok(!(await readdir(server.folder)).some((name) => name.includes("stopped") || name.endsWith(".part")));
    },

    async read() {
      await mkdir(`${server.folder}/docs/pictures`, { recursive: true });
      await writeFile(`${server.folder}/docs/pictures/photo.png`, photo);
      await writeFile(`${server.folder}/docs/other.txt`, "one\ntwo\nthe Lighthouse keeper\n");
      await writeFile(`${server.folder}/docs/lighthouse.txt`, "nothing");
      await writeFile(
        `${server.folder}/docs/guide.md`,
        [
          "# Coast *walk*", "", "Go to [the end](#the-end), [notes](other.txt) or [the map](https://example.com/map).", "",
          "![The bay](pictures/photo.png) ![Far](https://example.com/far.png)", "",
          "| Day | Miles |", "|---|--:|", "| One | 12 |", "| Two | |", "", "- [x] Boots", "- [ ] Map", "", "3. Three", "4. Four", "",
          "```js", "const a = '<b>';", "", "run(a);", "```", "",
          "<script>window.hacked = 1</script><img src=x onerror='window.hacked = 1'> after", "",
          // Leaving out the inner tag puts an outer one together. It has to stay text.
          "<div><scr<script></script>ipt>window.hacked = 1</scr<b>ipt><im<b>g src=x onerror='window.hacked = 1'></div>", "",
          "[bad](javascript:window.hacked=1) <javascript:window.hacked=1> [up](../../../etc/passwd) &copy; &lt;i&gt;", "",
          "word ".repeat(900), "", "## The end", "",
        ].join("\n"),
      );
      await page.goto("/browse/docs/guide.md");
      const text = page.locator(".prose");
      await text.getByRole("heading", { name: "Coast walk" }).waitFor();
      assert.ok(await page.locator(".cm-editor").isHidden());
      await fits("markdown");
      assert.equal(await text.locator("h1 em").innerText(), "walk");
      assert.equal(await text.locator("pre").innerText(), "const a = '<b>';\n\nrun(a);");
      assert.deepEqual(await text.locator("tr").allInnerTexts().then((rows) => rows.map((row) => row.trim().split(/\s+/))), [["Day", "Miles"], ["One", "12"], ["Two"]]);
      assert.equal(await text.locator("ol").getAttribute("start"), "3");
      assert.equal(await text.locator("input:checked").count(), 1);
      assert.equal(await text.locator("img").count(), 1);
      assert.ok(await text.locator("img").evaluate((node) => node.decode().then(() => node.naturalWidth === 1)));
      assert.ok((await text.innerText()).includes("© <i>"));
      const links = await text.locator("a").evaluateAll((all) => all.map((node) => node.getAttribute("href")));
      assert.deepEqual(links, ["#md-the-end", "/browse/docs/other.txt", "https://example.com/map", "https://example.com/far.png", "/browse/etc/passwd"]);
      assert.equal(await text.locator("script, iframe, [onerror]").count(), 0);
      assert.equal(await page.evaluate(() => window.hacked), undefined);
      await text.getByRole("link", { name: "the end" }).click();
      await page.waitForFunction(() => document.querySelector(".prose").scrollTop > 100);

      // Changing the text changes the page
      await press("Edit text");
      await page.locator(".cm-content").click();
      await page.keyboard.press("ControlOrMeta+Home");
      await page.keyboard.type("Fresh start");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      assert.ok(await text.isHidden());
      await fits("markdown-text");
      await press("Formatted");
      await text.getByText("Fresh start").waitFor();
      await press("Save");
      await page.getByRole("button", { name: "Saved" }).waitFor();
      assert.ok((await readFile(`${server.folder}/docs/guide.md`, "utf8")).startsWith("Fresh start"));

      // Names and what is inside files. A result opens at its line.
      await page.goto("/");
      await page.getByRole("searchbox").fill("lighthouse");
      await page.locator("tbody small").waitFor();
      assert.equal(await page.locator("tbody tr[data-path]").count(), 2);
      assert.equal(await page.locator("tbody small").innerText(), "Line 3the Lighthouse keeper");
      await fits("search-inside");
      await page.locator("tbody").getByRole("link", { name: /other\.txt/ }).click();
      await page.locator(".cm-activeLine", { hasText: "the Lighthouse keeper" }).waitFor();
      await page.goto("/");
      await page.getByRole("searchbox").fill("submarine");
      await page.getByText("“submarine” is in no name and in no text file here.").waitFor();

      // The machine that searches: all files, or only the open folder
      const finder = page.locator(".finder");
      const says = finder.getByRole("status");
      assert.equal(await says.innerText(), "Nothing found");
      assert.equal(await finder.getByRole("radio").count(), 0, "at the top there is no choice");
      await writeFile(`${server.folder}/lighthouse map.txt`, "north\n");
      await page.goto("/browse/docs");
      await page.getByRole("searchbox").fill("lighthouse map");
      await page.getByRole("searchbox").press("Enter");
      await link("lighthouse map.txt").waitFor();
      await says.getByText("1 found").waitFor();
      await fits("search-all");
      await finder.locator("label", { hasText: "This folder" }).click();
      await says.getByText("Nothing found").waitFor();
      await finder.locator("label", { hasText: "All files" }).click();
      await says.getByText("1 found").waitFor();
      await page.getByRole("searchbox").fill("");
      await says.getByText("Ready").waitFor();
      await press("Find", finder);
      assert.ok(await page.getByRole("searchbox").evaluate((input) => input === document.activeElement), "Find without words asks for them");
    },

    async share() {
      await mkdir(`${server.folder}/album/day 1`, { recursive: true });
      await writeFile(`${server.folder}/album/photo.png`, photo);
      await writeFile(`${server.folder}/album/day 1/notes.txt`, "for you");
      await writeFile(`${server.folder}/album/.private`, "mine");
      await writeFile(`${server.folder}/beside.txt`, "not for you");
      await page.goto("/");
      await menu("album", "Share link");
      await dialog.getByLabel("The link works for").selectOption({ label: "1 day" });
      await fits("share");
      await press("Create link", dialog);
      const field = dialog.getByLabel("Link to album");
      const address = await field.inputValue();
      await fits("share-ready");
      await press("Done", dialog);

      // Someone else, without an account
      const stranger = await browser.newContext({ ...options, baseURL: url });
      const guest = await stranger.newPage();
      guest.on("pageerror", (error) => problems.push(`guest: ${error.message}`));
      await guest.goto(address);
      await guest.getByRole("heading", { name: "album" }).waitFor();
      const look = async (step) => {
        await guest.waitForTimeout(200);
        assert.ok(await guest.evaluate(() => [document.documentElement, document.querySelector(".sheet")].every((node) => node.scrollWidth <= node.clientWidth)), `${step} scrolls sideways`);
        if (process.env.SHOTS) await guest.screenshot({ path: `${process.env.SHOTS}/${name}-${step}.png` });
      };
      await look("guest-folder");
      const names = await guest.locator(".lent-items a:not(.key) > span").allInnerTexts();
      assert.deepEqual(names.map((text) => text.trim()), ["day 1", "photo.png"]);
      const [zip] = await Promise.all([guest.waitForEvent("download"), guest.getByRole("link", { name: "Download everything" }).click()]);
      assert.equal(zip.suggestedFilename(), "album.zip");
      await guest.getByRole("link", { name: "day 1" }).click();
      await guest.getByRole("link", { name: "notes.txt", exact: true }).click();
      await guest.getByRole("heading", { name: "notes.txt" }).waitFor();
      const [file] = await Promise.all([guest.waitForEvent("download"), guest.getByRole("link", { name: "Download" }).click()]);
      assert.equal(await readFile(await file.path(), "utf8"), "for you");
      await guest.goto(`${address}/photo.png`);
      await guest.locator(".lent-view img").waitFor();
      await look("guest-picture");
      await guest.goto(`${address}/.private`);
      await guest.getByRole("heading", { name: "Nothing to see here" }).waitFor();
      assert.equal((await stranger.request.get("/api/list")).status(), 401);

      // The owner sees that it was opened, and ends it
      await page.goto("/settings");
      await visitPage("Shared links");
      await page.getByText("Opened once").waitFor();
      await fits("shares");
      await press("End link");
      await press("End link", dialog);
      await page.getByText("Nothing is shared at the moment.").waitFor();
      await guest.goto(address);
      await guest.getByRole("heading", { name: "Nothing to see here" }).waitFor();
      await look("guest-ended");
      await stranger.close();
    },

    async inbox() {
      await mkdir(`${server.folder}/Invoices`, { recursive: true });
      await writeFile(`${server.folder}/Invoices/secret plan.txt`, "mine");
      await page.goto("/");
      await menu("Invoices", "Ask for files…");
      await dialog.getByLabel("It takes at most").selectOption({ label: "10 files" });
      await fits("inbox-ask");
      await press("Create link", dialog);
      const address = await dialog.getByLabel("Link to Invoices").inputValue();
      await press("Done", dialog);

      const stranger = await browser.newContext({ ...options, baseURL: url });
      const guest = await stranger.newPage();
      guest.on("pageerror", (error) => problems.push(`guest: ${error.message}`));
      guest.on("console", (message) => message.type() === "error" && !/50[0-9]|Failed to load/.test(message.text()) && problems.push(`guest: ${message.text()}`));
      const photo = async (step) => process.env.SHOTS && (await guest.screenshot({ path: `${process.env.SHOTS}/${name}-inbox-${step}.png` }));
      await guest.goto(address);
      await guest.getByRole("heading", { name: "Send files to Invoices" }).waitFor();
      await guest.getByText("It still takes 10 files and 1 GB").waitFor();
      assert.ok(!(await guest.content()).includes("secret plan"));
      await photo("empty");
      // One name is taken, one file is empty, and one comes in two pieces with a break in between
      const large = Buffer.alloc(9 * 1024 * 1024, "SilentFiles ");
      let broken = 0;
      await guest.route(/send\?id=.*&at=8388608/, (route) => (broken++ ? route.continue() : route.abort()));
      const files = [["secret plan.txt", Buffer.from("theirs")], ["empty.txt", Buffer.alloc(0)], ["large.bin", large]].map(([name, buffer]) => ({ name, buffer, mimeType: "application/octet-stream" }));
      await guest.locator("input[type=file]").setInputFiles(files);
      await guest.waitForTimeout(350);
      await photo("slot");
      await guest.getByText("3 files are sent.").waitFor({ timeout: 20000 });
      await guest.waitForTimeout(900);
      await photo("sent");
      assert.equal(await guest.locator(".carried").count(), 0);
      assert.ok(broken > 1);
      assert.equal(await readFile(`${server.folder}/Invoices/secret plan.txt`, "utf8"), "mine");
      assert.equal(await readFile(`${server.folder}/Invoices/secret plan (2).txt`, "utf8"), "theirs");
      assert.equal((await readFile(`${server.folder}/Invoices/empty.txt`)).length, 0);
      assert.ok(large.equals(await readFile(`${server.folder}/Invoices/large.bin`)));
      await guest.getByText("It still takes 7 files").waitFor();
      const wide = await guest.evaluate(() => [document.documentElement, document.querySelector(".sheet")].some((node) => node.scrollWidth > node.clientWidth));
      assert.ok(!wide, "the guest page is wider than the screen");
      await stranger.close();

      await page.goto("/shares");
      await page.getByText("Takes files. 3 of 10 arrived").waitFor();
      await fits("inbox-owner");
      await page.goto("/activity");
      await page.getByText("Arrived through a link:").first().waitFor();
    },

    async reader() {
      await writeFile(`${server.folder}/handbook.pdf`, paper(120));
      await writeFile(`${server.folder}/broken.pdf`, "no paper");
      await writeFile(`${server.folder}/locked.pdf`, Buffer.from(LOCKED, "base64"));
      await page.goto("/");
      const lit = () => page.locator(".darkroom[data-lamp=on]:not([data-scene])").waitFor();
      const sharp = (number) => page.waitForFunction((number) => document.querySelector(".textLayer")?.textContent.includes(`Page ${number} of the handbook`) && !document.querySelector(".matte[aria-busy]") && !document.querySelector(".passing .leaf"), number);
      const field = dialog.getByRole("textbox", { name: "Page", exact: true });
      await page.locator("h1:visible").click();
      await page.waitForTimeout(400);
      const before = await sounds();
      await link("handbook.pdf").click();
      await lit();
      await sharp(1);
      if (!options.reducedMotion) assert.ok((await sounds()) - before >= 3, "film, reader and lamp are heard");
      await page.waitForTimeout(900); // The film is developed.
      await fits("reader");
      /** The frame of this page lies under the lens. */
      const under = async (number) => {
        const off = await page.waitForFunction((number) => {
          const [frame, ring] = [document.querySelectorAll(".tray .fiche:last-of-type .frames i")[(number - 1) % 98], document.querySelector(".ring")].map((node) => node.getBoundingClientRect());
          return Math.hypot(frame.x + frame.width / 2 - ring.x - ring.width / 2, frame.y + frame.height / 2 - ring.y - ring.height / 2) < 2;
        }, number);
        assert.ok(off);
      };
      await under(1);
      await control("Next page");
      await sharp(2);
      await under(2);
      await field.fill("99"); // On the second film
      await field.press("Enter");
      await sharp(99);
      await under(99);
      await page.getByText("99 to 120").waitFor();
      await field.fill("400");
      await field.press("Enter");
      await sharp(120);
      assert.equal(await field.inputValue(), "120");
      assert.ok(await dialog.getByRole("button", { name: "Next page" }).isDisabled());
      await fits("reader-end");
      await page.locator(".tray").focus();
      await page.keyboard.press("Home");
      await sharp(1);

      // The film follows the hand and stops at a frame.
      const box = await page.locator(".tray").boundingBox();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      await under(1);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x - 60, y, { steps: 6 });
      await page.waitForTimeout(150);
      await page.mouse.up();
      await page.waitForFunction(() => Number(document.querySelector(".tray").getAttribute("aria-valuenow")) > 1);
      const reached = Number(await page.locator(".tray").getAttribute("aria-valuenow"));
      await sharp(reached);
      await under(reached);

      // Sizes, turning, the negative, full screen
      const wide = () => page.locator(".matte .leaf").evaluate((node) => node.getBoundingClientRect().width);
      const first = await wide();
      await control("Zoom in");
      await page.waitForFunction((first) => document.querySelector(".matte .leaf").getBoundingClientRect().width > first * 1.15, first);
      await sharp(reached);
      await control("Fit the width");
      assert.ok(Math.abs((await wide()) - first) < 2);
      await control("Turn the page");
      await sharp(reached);
      await page.waitForFunction(() => { const box = document.querySelector(".matte .leaf").getBoundingClientRect(); return box.width > box.height; });
      await fits("reader-turned");
      for (let i = 0; i < 3; i++) await control("Turn the page");
      await control("Light text on dark");
      await sharp(reached);
      const high = () => page.evaluate(() => Math.round(document.querySelector(".matte").scrollTop));
      await page.evaluate(() => (document.querySelector(".matte").scrollTop = 0));
      await control("Full screen");
      await page.locator(".darkroom[data-full]:not([data-passing])").waitFor();
      assert.equal(await high(), 0, "the top of the page stays in view in full screen");
      await sharp(reached);
      await fits("reader-full");
      await page.keyboard.press("Escape");
      await page.locator(".darkroom:not([data-full], [data-passing])").waitFor();
      assert.equal(await high(), 0, "and after it");
      await under(reached);
      await control("Eject");
      await page.locator(".darkroom").waitFor({ state: "detached" });
      assert.equal(await page.locator("[data-out], .fiche").count(), 0, "nothing of the scene stays behind");

      await link("locked.pdf").click();
      await dialog.getByLabel("This PDF is locked").fill("wrong");
      await press("Unlock", dialog);
      await dialog.getByText("That password is wrong").waitFor();
      await fits("reader-locked");
      await dialog.getByLabel("This PDF is locked").fill("sesame");
      await press("Unlock", dialog);
      await page.waitForFunction(() => document.querySelector(".textLayer")?.textContent.includes("Secret"));
      await control("Eject");
      await page.locator(".darkroom").waitFor({ state: "detached" });
      await link("broken.pdf").click();
      await dialog.getByText("can't be shown here").waitFor();
      await fits("reader-broken");
      await page.keyboard.press("Escape");
      await page.locator(".darkroom").waitFor({ state: "detached" });
    },

    async rights() {
      const { chmod, stat } = await import("node:fs/promises");
      const mode = async (path) => ((await stat(`${server.folder}/${path}`)).mode & 0o777).toString(8);
      await mkdir(`${server.folder}/kit/deep`, { recursive: true });
      await writeFile(`${server.folder}/kit/run.sh`, "#!/bin/sh");
      await writeFile(`${server.folder}/kit/deep/notes.txt`, "n".repeat(5000));
      await writeFile(`${server.folder}/alone.txt`, "x");
      for (const [path, bits] of [["kit", 0o755], ["kit/deep", 0o755], ["kit/run.sh", 0o755], ["kit/deep/notes.txt", 0o644], ["alone.txt", 0o644]]) await chmod(`${server.folder}/${path}`, bits);
      await page.goto("/");

      // One file, from the right-click menu
      await link("alone.txt").click({ button: "right" });
      await pick("Details and permissions…");
      const number = dialog.getByRole("status", { name: "Permissions as a number" });
      assert.equal(await number.innerText(), "644");
      await dialog.getByRole("switch", { name: "Group: change" }).check();
      assert.equal(await number.innerText(), "664");
      await fits("rights-file");
      await control("Private");
      assert.equal(await number.innerText(), "600");
      await control("Set permissions");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await mode("alone.txt"), "600");

      // A folder with everything in it: the program stays one, the text doesn't become one
      await menu("kit", "Details and permissions…");
      await dialog.getByText("2 files and 1 folder").waitFor();
      await dialog.getByRole("button", { name: /^Open deep, / }).waitFor();
      await dialog.getByRole("switch", { name: "Everyone else: read" }).uncheck();
      await dialog.getByRole("switch", { name: "Everyone else: open" }).uncheck();
      await dialog.getByText("Also for everything inside").click();
      await fits("rights-folder");
      await control("Set permissions");
      await dialog.waitFor({ state: "hidden" });
      for (let i = 0; (await mode("kit")) !== "750"; i++) (assert.ok(i < 40), await page.waitForTimeout(100));
      assert.deepEqual([await mode("kit/deep"), await mode("kit/run.sh"), await mode("kit/deep/notes.txt")], ["750", "750", "640"]);

      // The empty space belongs to the folder itself
      await page.goto("/browse/kit");
      await link("run.sh").waitFor();
      await page.getByRole("heading", { name: "kit", exact: true }).click({ button: "right" });
      await pick("Details and permissions…");
      await dialog.getByRole("heading", { name: "kit" }).waitFor();
      await control("Cancel");

      // The check-up looks first, and repairs only what was left on
      await chmod(`${server.folder}/kit/deep/notes.txt`, 0o000);
      await chmod(`${server.folder}/alone.txt`, 0o666);
      await page.goto("/settings");
      await press("Check the files");
      await page.getByText("1 item the owner can't open").waitFor();
      assert.equal(await mode("alone.txt"), "666");
      await page.getByText("1 item every user can change").click();
      await page.locator(".check-up").scrollIntoViewIfNeeded();
      await fits("rights-check");
      await press("Repair");
      await page.getByText("1 item the owner can't open").waitFor({ state: "detached" });
      assert.deepEqual([await mode("kit/deep/notes.txt"), await mode("alone.txt")], ["600", "666"]);
      await press("Repair");
      await page.getByText("All good.").waitFor();
      assert.equal(await mode("alone.txt"), "664");
    },

    async safety() {
      // Text that was not saved comes back after the page was killed
      await writeFile(`${server.folder}/plan.txt`, "first\n");
      const pc = page.getByRole("region", { name: "Computing terminal" });
      const editor = page.locator(".cm-content");
      const says = (text) => pc.locator(".counter").getByText(text, { exact: true }).waitFor();
      const stored = () => readFile(`${server.folder}/plan.txt`, "utf8");
      const open = async () => (await page.goto("/browse/plan.txt"), await editor.waitFor());
      const drafts = () => page.evaluate(() => new Promise((done) => {
        const asked = indexedDB.open("silentfiles", 1);
        asked.onsuccess = () => (asked.result.transaction("drafts").objectStore("drafts").count().onsuccess = ({ target }) => (asked.result.close(), done(target.result)));
      }));
      const until = async (count) => {
        for (let i = 0; (await drafts()) !== count; i++) (assert.ok(i < 50, `still ${await drafts()} drafts`), await page.waitForTimeout(100));
      };
      const type = async (text) => (await editor.click(), await page.keyboard.press("Control+Home"), await page.keyboard.type(text));
      await open();
      await type("typed ");
      await until(1);
      const kill = async () => {
        // Nobody is asked: the program behind the page is gone.
        await page.evaluate(() => addEventListener("beforeunload", (event) => event.stopImmediatePropagation(), { capture: true }));
        await page.goto("about:blank");
      };
      page.on("dialog", (dialog) => dialog.accept());
      await kill();
      await open();
      await pc.getByText(/Your unsaved changes from .* are back\./).waitFor();
      assert.match(await editor.innerText(), /^typed first/);
      await says("Modified");
      await fits("safe-draft");
      assert.equal(await stored(), "first\n");
      await press("Use the saved text", pc);
      await says("Ready");
      assert.match(await editor.innerText(), /^first/);
      await until(0);

      // Every save keeps what was there, and an earlier version comes back as a change
      for (const text of ["second ", "third "]) {
        await type(text);
        await pc.locator(".save").click();
        await says("Saved");
      }
      await until(0);
      await press("File", pc.locator(".menubar"));
      await page.locator(".menu").getByRole("button", { name: "Earlier versions…" }).click();
      const box = dialog.getByRole("radiogroup");
      await box.waitFor();
      assert.equal(await box.getByRole("radio").count(), 2);
      await dialog.locator(".earlier").getByText("second first").waitFor();
      await box.getByRole("radio").nth(1).check();
      await dialog.locator(".earlier").getByText(/^first/).waitFor();
      await fits("safe-versions");
      await press("Bring this one back", dialog);
      await says("Modified");
      assert.match(await editor.innerText(), /^first/);
      assert.equal(await stored(), "third second first\n");
      await pc.locator(".save").click();
      await says("Saved");
      assert.equal(await stored(), "first\n");

      // The trash keeps things for as long as the owner says
      await page.goto("/settings");
      const keep = page.getByLabel("Empty the trash");
      assert.equal(await keep.inputValue(), "0");
      await keep.selectOption({ label: "After 30 days" });
      await page.getByText("The time counts from when").waitFor();
      await page.reload();
      await page.waitForFunction(() => document.querySelector("#files select option[value='30']")?.selected);
      await page.locator("#files").scrollIntoViewIfNeeded();
      await fits("safe-trash");

      // A link with a password says nothing before it is right
      await writeFile(`${server.folder}/gift.txt`, "surprise");
      await page.goto("/");
      await menu("gift.txt", "Share link");
      await dialog.getByLabel("Password, if you want one").fill("open sesame");
      await fits("safe-link");
      await press("Create link", dialog);
      const address = await dialog.getByLabel("Link to gift.txt").inputValue();
      const stranger = await browser.newContext({ ...options, baseURL: url });
      const guest = await stranger.newPage();
      guest.on("pageerror", (error) => problems.push(`guest: ${error.message}`));
      await guest.goto(address);
      await guest.getByRole("heading", { name: "This link has a password" }).waitFor();
      assert.ok(!(await guest.content()).includes("gift.txt"));
      const password = guest.getByLabel("Password");
      await password.fill("wrong one");
      await guest.getByRole("button", { name: "Open" }).click();
      await guest.getByText("This is not the password of this link.").waitFor();
      if (process.env.SHOTS) await guest.screenshot({ path: `${process.env.SHOTS}/${name}-safe-guest.png` });
      await password.fill("open sesame");
      await guest.getByRole("button", { name: "Open" }).click();
      await guest.getByRole("heading", { name: "gift.txt" }).waitFor();
      const [file] = await Promise.all([guest.waitForEvent("download"), guest.getByRole("link", { name: "Download" }).click()]);
      assert.equal(await readFile(await file.path(), "utf8"), "surprise");
      await stranger.close();
    },

    async mixer() {
      // The switches and volumes of the sounds, by what is really played and how loud
      await page.addInitScript(() => {
        window.levels = [];
        const { setTargetAtTime } = AudioParam.prototype;
        AudioParam.prototype.setTargetAtTime = function (value, ...rest) {
          window.levels.push(Math.round(value * 1000) / 1000);
          return setTargetAtTime.call(this, value, ...rest);
        };
      });
      await page.goto("/settings");
      const desk = page.getByRole("group", { name: "Sounds" });
      const on = (label) => desk.getByRole("switch", { name: label, exact: true });
      const slider = (label) => desk.getByRole("slider", { name: `Volume: ${label}`, exact: true });
      const OBJECTS = ["Buttons and menus", "Television", "Video recorder", "Cassette player and keychain", "Cassettes and rack", "Slide viewer", "Computing terminal", "File search", "Copying, moving and other work", "Results and warnings"];
      for (const label of ["All sounds", ...OBJECTS]) {
        assert.ok(await on(label).isChecked(), `${label} is on at first`);
        assert.equal(await slider(label).inputValue(), "50");
      }
      await page.locator("h1:visible").click(); // The first press wakes the sound of the browser.
      await page.waitForTimeout(500);
      /** What an action adds to the number of sounds, and the levels it sets */
      const heard = async (act) => {
        const before = await page.evaluate(() => ((window.levels = []), window.sounds));
        await act();
        await page.waitForTimeout(250);
        return { count: (await sounds()) - before, levels: await page.evaluate(() => window.levels) };
      };
      const model = (label) => page.getByRole("radio", { name: label, exact: true }).click();

      // The middle is as loud as ever, the top is louder. A sample follows.
      const louder = await heard(() => slider("All sounds").fill("100"));
      assert.ok(louder.levels.includes(1.583) && louder.count > 0, `louder: ${JSON.stringify(louder)}`);
      assert.ok((await heard(() => slider("All sounds").fill("50"))).levels.includes(0.6));
      await slider("All sounds").press("ArrowRight");
      assert.equal(await slider("All sounds").getAttribute("aria-valuetext"), "55%");
      await slider("All sounds").press("ArrowLeft");

      // One object alone
      assert.ok((await heard(() => model("Walnut"))).count > 0);
      const muted = await heard(() => on("Buttons and menus").click());
      assert.equal(muted.count, 0, "its own switch is silent");
      assert.equal((await heard(() => model("Studio"))).count, 0, "buttons are off");
      assert.ok(await slider("Buttons and menus").isDisabled() && !(await slider("Television").isDisabled()));
      assert.ok((await heard(() => on("Slide viewer").click().then(() => on("Slide viewer").click()))).count > 0, "the others go on");
      await heard(() => slider("Television").fill("40"));
      const half = await heard(() => slider("Television").fill("25"));
      assert.ok(half.count > 0 && half.levels.includes(0.5), `the television at half: ${JSON.stringify(half)}`);
      if (name === "desktop") {
        const key = page.getByRole("button", { name: "Next item" });
        assert.ok((await heard(() => key.click())).count > 0);
        await on("Television").click();
        assert.equal((await heard(() => key.click())).count, 0, "the television is off");
        await on("Television").click();
      }
      await shot("mixer");
      await fits("mixer");

      // Silent mode, kept after a reload
      await on("All sounds").click();
      for (const label of OBJECTS) assert.ok((await on(label).isDisabled()) && (await slider(label).isDisabled()), label);
      await page.reload();
      await desk.waitFor();
      assert.ok(!(await on("All sounds").isChecked()));
      assert.equal(await slider("Television").inputValue(), "25");
      await page.locator("h1:visible").click();
      await page.waitForTimeout(300);
      assert.equal((await heard(() => model("Classic"))).count, 0, "silent mode");
      if (name === "desktop") {
        // The knob of the television has the same volume, and the page follows it.
        const knob = page.locator(".knob").first();
        assert.equal(await knob.getAttribute("aria-label"), "Sounds: off");
        await knob.press("Enter");
        assert.ok(await on("All sounds").isChecked());
        await knob.hover();
        await page.mouse.wheel(0, -100);
        await page.waitForFunction(() => document.querySelector(".knob").title === "Sounds: 60%");
        assert.equal(await slider("All sounds").inputValue(), "60");
      } else assert.ok((await heard(() => on("All sounds").click())).count > 0, "back with a sample");
    },
    async next() {
      // The program as an app: what a browser reads before it offers to install it
      const plan = await page.evaluate(async () => {
        const link = document.querySelector('link[rel="manifest"]');
        const manifest = await (await fetch(link.href)).json();
        const icons = await Promise.all(manifest.icons.filter((icon) => icon.type === "image/png").map(async ({ src, sizes }) => {
          const image = Object.assign(new Image(), { src: new URL(src, link.href).href });
          await image.decode();
          return `${image.naturalWidth}x${image.naturalHeight}` === sizes;
        }));
        return { manifest, icons };
      });
      assert.deepEqual([plan.manifest.id, plan.manifest.start_url, plan.manifest.display], ["/", "/", "standalone"]);
      assert.deepEqual(plan.icons, [true, true, true]);
      assert.doesNotMatch(await (await page.request.get("/s/nothing")).text(), /manifest/);

      await visitPage("About and updates");
      await page.getByRole("heading", { name: "On this device" }).waitFor();
      // The browser makes its offer; the key passes it on once.
      await page.evaluate(() => {
        window.asked = 0;
        dispatchEvent(Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt: async () => void window.asked++ }));
      });
      await press("Install on this device");
      assert.equal(await page.evaluate(() => window.asked), 1);
      await page.evaluate(() => dispatchEvent(new Event("appinstalled")));
      await page.getByText("Open SilentFiles from your home screen").waitFor();
      await fits("about");

      // The roadmap says what the file in the repository says.
      await visitPage("Roadmap");
      await page.getByRole("heading", { name: "Roadmap", exact: true }).waitFor();
      const file = await page.evaluate(async () => (await fetch(new URL("roadmap.md", document.querySelector("script[type=module]").src))).text());
      const rows = file.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| Feature")).map((line) => line.split("|")[1].trim());
      assert.ok(rows.length > 0);
      assert.deepEqual(await page.locator(".release h3").allTextContents(), rows);
      assert.equal(await page.locator(".release .leds[data-lit]").count(), rows.length * 2);
      assert.equal(await page.locator(".never dt").count(), file.split("\n").filter((line) => line.startsWith("- **")).length);
      await fits("roadmap");
      await page.reload();
      await page.getByRole("heading", { name: "Roadmap", exact: true }).waitFor();
    },

    async pocket() {
      // An app on the home screen of an iPhone. It has no way back from a download, so files go to the share sheet.
      await page.addInitScript(() => {
        Object.defineProperty(navigator, "standalone", { value: true });
        Object.defineProperty(navigator, "canShare", { value: () => true });
        window.shared = [];
        Object.defineProperty(navigator, "share", {
          value: async ({ files: [file] }) => {
            if (window.refuse) throw ((window.refuse = false), new DOMException("No press", "NotAllowedError"));
            window.shared.push([file.name, file.size, await file.slice(0, 40).text()]);
          },
        });
      });
      await mkdir(`${server.folder}/Desk`);
      for (let i = 10; i < 45; i++) await writeFile(`${server.folder}/Desk/note ${i}.txt`, `note ${i}`);
      await mkdir(`${server.folder}/Desk/Sub`);
      await writeFile(`${server.folder}/Desk/Sub/in.txt`, "inside");
      const small = name === "phone" || name === "small";

      // Rows are as wide as their list, whatever the view and the groups
      for (const view of ["list", "compact", "icons", "gallery"])
        for (const group of ["none", "type", "modified", "size"]) {
          await page.evaluate((wanted) => localStorage.setItem("silentfiles", JSON.stringify({ ...JSON.parse(localStorage.getItem("silentfiles") ?? "{}"), ...wanted })), { view, group });
          await page.goto("/browse/Desk");
          await link("Sub").waitFor();
          assert.equal((await page.locator("tr.group").count()) > 0, group !== "none", `${view} by ${group}`);
          if (view === "icons" || view === "gallery") continue;
          const [list, ...ends] = await page.evaluate(() => [document.querySelector(".rows table").offsetWidth, ...[...document.querySelectorAll("thead tr > :last-child, tr[data-path] > .more, tr.group > :last-child")].map((cell) => cell.offsetLeft + cell.offsetWidth)]);
          assert.deepEqual([...new Set(ends)], [list], `the rows of ${view} by ${group} end somewhere else than their list`);
        }
      await page.evaluate(() => localStorage.setItem("silentfiles", JSON.stringify({ view: "list", group: "type" })));

      // The keys for a selection: on a phone they stand outside the list, which would cut them off
      await page.goto("/browse/Desk");
      await link("Sub").waitFor();
      await press("Name"); // Sorted once, the list is no longer the one that came with the page
      await press("Select");
      const keys = page.locator(".chosen");
      await keys.getByText("Nothing selected").waitFor();
      assert.equal(await page.locator(small ? ".sheet .chosen" : ".under-list .chosen").count(), 0, "the keys of the selection are in the wrong place");
      await link("note 10.txt").click();
      await keys.getByText("1 selected").waitFor();
      await fits("pocket-chosen");
      // The phone is turned on its side and back: the keys go along, and keep what is selected
      if (small) {
        const upright = page.viewportSize();
        await page.setViewportSize({ width: 844, height: 390 });
        await page.locator(".sheet .chosen").getByText("1 selected").waitFor();
        await page.setViewportSize(upright);
        await page.locator(".under-list .chosen").getByText("1 selected").waitFor();
        // They belong to the pane of the list, and leave the screen with it
        await page.keyboard.press("Control+Backslash");
        const next = page.locator(".pane[data-active]").getByRole("button", { name: "Show the next pane" });
        await next.waitFor();
        const isMain = () => page.locator(".pane[data-active] .desk").count();
        for (let i = 0; i < 2; i++) {
          assert.equal(await keys.isVisible(), Boolean(await isMain()), "the keys of a selection lie over another pane");
          await next.click();
        }
        if (await isMain()) await next.click();
        await page.locator(".pane[data-active]").getByRole("button", { name: "Close pane" }).click();
        await keys.getByText("1 selected").waitFor();
      }
      // A change elsewhere draws the list again. The keys stay, once.
      await writeFile(`${server.folder}/Desk/new.txt`, "new");
      await page.evaluate(() => dispatchEvent(new Event("focus")));
      await keys.getByRole("button", { name: "Done" }).click();
      assert.equal(await keys.count(), 1);
      // The same after sorting, which draws the list in its place, and for a search without a result
      await press("Select");
      await link("note 11.txt").click();
      await keys.getByText("1 selected").waitFor();
      await press("Name");
      assert.equal(await keys.count(), 1, "sorting left the keys of the earlier selection");
      const said = await keys.innerText();
      const marked = await page.locator("tr[data-path] input:checked").count();
      assert.ok(said.startsWith(marked ? `${marked} selected` : "Nothing selected"), `${marked} selected, the keys say ${said}`);
      await page.getByRole("searchbox").fill("zzzz");
      await page.getByText("Nothing found").first().waitFor({ state: "attached" });
      assert.equal(await keys.count(), 0, "keys of a selection stand over an empty list");
      await page.goto("/browse/Desk/note%2010.txt");

      // One file. The first share comes too late after the press, so it is offered again.
      await page.goto("/browse/Desk");
      await link("Sub").waitFor();
      await page.evaluate(() => (window.refuse = true));
      await menu("note 12.txt", "Download");
      await dialog.getByText("note 12.txt is ready").waitFor();
      await fits("pocket-ready");
      await control("Save or share");
      await dialog.waitFor({ state: "detached" });
      assert.deepEqual(await page.evaluate(() => window.shared), [["note 12.txt", 7, "note 12"]]);
      // A folder is packed, then shared at once.
      await menu("Sub", "Download");
      await control("Download");
      await page.waitForFunction(() => window.shared.length === 2);
      const [, [archive, bytes, start]] = await page.evaluate(() => window.shared);
      assert.ok(archive === "Sub.zip" && bytes > 100 && start.startsWith("PK"), `${archive}, ${bytes} bytes`);
      assert.equal(new URL(page.url()).pathname, "/browse/Desk", "the download led away from the app");

      // Windows start at their beginning and stay clear of the clock and the home bar
      if (engine === "chromium" && small) {
        const devtools = await page.context().newCDPSession(page);
        await devtools.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, topMax: 59, bottom: 34, bottomMax: 34 } });
        const height = page.viewportSize().height;
        const clear = async (part, what) => {
          await part.waitFor();
          await page.waitForTimeout(500);
          const { y, height: tall } = await part.boundingBox();
          assert.ok(y >= 59 && y + tall <= height - 34, `${what} goes from ${y} to ${y + tall} of ${height}`);
          assert.equal(await part.evaluate((node) => node.scrollTop), 0, `${what} doesn't start at its beginning`);
          await page.keyboard.press("Escape");
          await part.waitFor({ state: "detached" });
        };
        await press("View");
        await clear(page.locator(".view-panel"), "the view panel");
        await menu("Sub", "Details and permissions…");
        await clear(page.locator("dialog[open]"), "the details");
        await devtools.detach();
      }
    },
    async narrow() {
      // Searching by kind, size and date, with and without a word, in all folders
      await mkdir(`${server.folder}/${folder}/Deep/Deeper`, { recursive: true });
      await writeFile(`${server.folder}/${folder}/Deep/Deeper/holiday.mp4`, new Uint8Array(2_000_000));
      await writeFile(`${server.folder}/${folder}/Deep/holiday.txt`, "sea and holiday");
      await writeFile(`${server.folder}/${folder}/Deep/README.md`, "holiday plans");
      await writeFile(`${server.folder}/${folder}/Deep/old.mov`, new Uint8Array(10));
      await utimes(`${server.folder}/${folder}/Deep/old.mov`, 1e9, 1e9);
      const found = async (...names) => {
        await page.waitForFunction((names) => {
          const rows = [...document.querySelectorAll(".hits tr[data-path]")].map((row) => row.dataset.path.split("/").pop());
          return rows.sort().join() === names.sort().join();
        }, names).catch(async () => assert.deepEqual(await page.locator(".hits tr[data-path]").evaluateAll((rows) => rows.map((row) => row.dataset.path)), names));
      };
      const only = async (title, choice) => {
        await page.getByRole("searchbox").focus(); // The search opens when it is used
        await page.getByRole("button", { name: /^Filter the search/ }).click();
        await page.locator(".panel").getByRole("combobox", { name: title, exact: true }).selectOption({ label: choice });
        await page.keyboard.press("Escape");
      };
      await page.goto("/");
      await only("Type", "Videos");
      await found("holiday.mp4", "old.mov");
      await fits("narrow");
      await only("Size", "1 to 100 MB");
      await found("holiday.mp4");
      await page.getByRole("button", { name: "Remove filter: Size, 1 to 100 MB" }).click();
      await only("Changed", "Longer ago");
      await found("old.mov");
      await page.getByRole("button", { name: "Remove filter: Changed, Longer ago" }).click();
      await page.getByRole("searchbox").fill("holiday");
      await found("holiday.mp4");
      await only("Type", "Documents");
      await found("holiday.txt");
      await page.getByRole("button", { name: "Filter the search, 1 on" }).click();
      await page.locator(".panel").screenshot({ path: `${process.env.SHOTS ?? "/tmp"}/${name}-narrow-panel.png` });
      await press("Search for everything");
      await page.keyboard.press("Escape");
      await found("holiday.mp4", "holiday.txt", "README.md");
      await page.getByRole("searchbox").fill("");
      await page.locator(".hits").waitFor({ state: "detached" });
    },

    async subs() {
      // Subtitles next to a film appear on the glass, whatever way their file was written.
      const clip = await readFile(new URL("media/clip.webm", import.meta.url));
      const at = `${server.folder}/${folder}`;
      await mkdir(at, { recursive: true });
      for (const file of ["trip.webm", "plain.webm"]) await writeFile(`${at}/${file}`, clip);
      const srt = "1\r\n00:00:00,000 --> 00:00:01,400\r\n<i>Caf\u00e9 at the harbour</i>\r\nTwo lines <b>of words</b>\r\n\r\n2\r\n00:00:01,500 --> 00:00:03,500\r\n{\\an8}<img src=x onerror=alert(1)>\r\n<<b>iframe src=//example.com>\r\n";
      await writeFile(`${at}/trip.en.srt`, Buffer.from(srt, "latin1"));
      await writeFile(`${at}/trip.id.vtt`, "WEBVTT\n\n00:00.000 --> 00:03.500\nKafe &amp; pelabuhan\n");
      await page.goto(`/browse/${encodeURIComponent(folder)}`);
      await link("trip.webm").click();
      const words = dialog.locator(".words-now");
      await words.getByText("Caf\u00e9 at the harbour", { exact: true }).waitFor({ state: "attached" });
      await dialog.getByRole("button", { name: "Pause" }).waitFor();
      await control("Pause");
      const seek = (time) => page.evaluate((time) => (document.querySelector(".cinema video").currentTime = time), time);
      await seek(0.7);
      await words.getByText("Two lines of words", { exact: true }).waitFor();
      await fits("subs");
      const rows = () => page.evaluate(() => { const [keys, knob] = [".transport .side", ".cinema .dial"].map((one) => document.querySelector(one).getBoundingClientRect()); return !knob.width || knob.top < keys.bottom; });
      assert.ok(await rows(), "the knob stands beside the keys");
      await seek(2);
      await words.getByText("<img src=x onerror=alert(1)>").waitFor();
      // Leaving out <b> puts this one together.
      await words.getByText("<iframe src=//example.com>").waitFor();
      assert.ok(await words.evaluate((node) => node.hasAttribute("data-top") && !node.querySelector("img, iframe")), "shown at the top, and only as text");
      await control("Subtitles: English");
      await words.getByText("Kafe & pelabuhan").waitFor();
      await fits("subs-note");
      await page.keyboard.press("c");
      await dialog.getByRole("button", { name: "Subtitles: Off" }).waitFor();
      assert.equal(await words.textContent(), "");
      await page.keyboard.press("c");
      await page.keyboard.press("c");
      await dialog.getByRole("button", { name: "Subtitles: Indonesian" }).waitFor();
      if (name === "desktop") {
        await control("Full screen");
        await dialog.getByRole("button", { name: "Leave full screen" }).waitFor();
        await words.getByText("Kafe & pelabuhan").waitFor();
        const clear = () => page.evaluate(() => document.querySelector(".words-now span").getBoundingClientRect().bottom <= document.querySelector(".cinema .front").getBoundingClientRect().top);
        assert.ok(await clear(), "the words stand above the keys on a full screen");
        await shot("subs-full");
        await control("Leave full screen");
        const fullscreen = dialog.getByRole("button", { name: "Full screen", exact: true });
        await fullscreen.waitFor();
        await fullscreen.focus();
      }
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      // The language is remembered, and a film without subtitles has no key for them.
      await link("trip.webm").click();
      await dialog.getByRole("button", { name: "Subtitles: Indonesian" }).waitFor();
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      await link("plain.webm").click();
      await dialog.getByRole("button", { name: "Pause" }).waitFor();
      assert.equal(await dialog.locator(".cc").isVisible(), false);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
    },
    async sizes() {
      // Folders show what they hold, and sorting by size counts them too.
      for (const [name, bytes] of [["Light", 10], ["Heavy", 3_000_000], ["Middle", 40_000]]) {
        await mkdir(`${server.folder}/${folder}/${name}/inside`, { recursive: true });
        await writeFile(`${server.folder}/${folder}/${name}/inside/a.bin`, new Uint8Array(bytes));
      }
      await page.goto(`/browse/${encodeURIComponent(folder)}`);
      const cell = (name) => page.locator(`tr[data-path="${folder}/${name}"] td.size`);
      await cell("Heavy").getByText("3.0 MB").waitFor();
      await cell("Light").getByText("10 B").waitFor();
      const order = () => page.locator("tr[data-dir]").evaluateAll((rows) => rows.map((row) => row.dataset.path.split("/").pop()));
      await page.getByRole("button", { name: "Size", exact: true }).click();
      assert.deepEqual((await order()).filter((name) => /Light|Middle|Heavy/.test(name)), ["Light", "Middle", "Heavy"]);
      await fits("sizes");
      await page.getByRole("searchbox").focus();
      const apart = await page.evaluate(() => {
        const [scope, narrow] = [".finder .scope", ".finder .narrow"].map((name) => document.querySelector(name).getBoundingClientRect());
        return [...document.querySelectorAll(".finder .scope span")].every((span) => span.getBoundingClientRect().right <= narrow.left + 0.5) && scope.right <= narrow.left + 0.5;
      });
      assert.ok(apart, "the keys of the search machine do not lie on each other");
      // They can be turned off, for slow disks.
      const asked = [];
      page.on("request", (request) => request.url().includes("/api/weights") && asked.push(request.url()));
      await press("View");
      await page.getByText("Count folder sizes", { exact: true }).click();
      await page.keyboard.press("Escape");
      await page.reload();
      await link("Heavy").waitFor();
      await page.waitForTimeout(300);
      assert.deepEqual(asked, []);

      // Tiles load small copies of large photos, turned the right way up.
      const large = await page.evaluate(async () => {
        const canvas = Object.assign(document.createElement("canvas"), { width: 1600, height: 1200 });
        const pen = canvas.getContext("2d");
        // An evening at the sea, with grain
        const sky = pen.createLinearGradient(0, 0, 0, 760);
        [["#27476e", 0], ["#c9788a", 0.6], ["#f6c27a", 1]].forEach(([color, at]) => sky.addColorStop(at, color));
        pen.fillStyle = sky;
        pen.fillRect(0, 0, 1600, 760);
        pen.fillStyle = "#fff1c9";
        pen.beginPath();
        pen.arc(980, 640, 90, 0, 7);
        pen.fill();
        pen.fillStyle = "#2f5e78";
        pen.fillRect(0, 760, 1600, 440);
        pen.fillStyle = "#1f2d38";
        pen.beginPath();
        [[0, 520], [260, 380], [520, 600], [760, 760], [0, 760]].forEach(([x, y]) => pen.lineTo(x, y));
        pen.fill();
        for (let i = 0; i < 60000; i++) (pen.fillStyle = `rgb(${i % 2 ? "255 230 190" : "0 0 0"} / .09)`), pen.fillRect((i * 97) % 1601, (i * 61) % 1201, 3, 2);
        return canvas.toDataURL("image/jpeg", 0.95).split(",")[1];
      });
      await writeFile(`${server.folder}/${folder}/view.jpg`, Buffer.from(large, "base64"));
      await writeFile(`${server.folder}/${folder}/fake.jpg`, Buffer.alloc(80_000, "no picture "));
      const loaded = [];
      page.on("response", async (response) => /\/api\/(still|file)\?/.test(response.url()) && loaded.push([response.url(), response.status(), Number(response.headers()["content-length"])]));
      await page.reload();
      await press("View");
      await page.getByRole("radio", { name: "Large icons" }).check({ force: true });
      await page.keyboard.press("Escape");
      await page.locator(`tr[data-path="${folder}/view.jpg"]`).scrollIntoViewIfNeeded(); // Tiles out of sight wait.
      await page.waitForFunction((path) => document.querySelector(`tr[data-path="${path}"] img`)?.naturalWidth === 480, `${folder}/view.jpg`);
      await page.locator(`tr[data-path="${folder}/fake.jpg"]`).scrollIntoViewIfNeeded();
      await page.waitForFunction((path) => document.querySelector(`tr[data-path="${path}"] svg.type`), `${folder}/fake.jpg`);
      const still = loaded.find(([address]) => address.includes("still") && address.includes("view.jpg") && address.includes("side=480"));
      assert.ok(still[2] < (large.length * 0.75) / 4, `a small copy is small: ${still[2]} of ${large.length * 0.75}`);
      assert.ok(!loaded.some(([address]) => address.includes("/api/file") && address.includes("view.jpg")), "the original is not loaded");
      // A picture is an instant photo with its whole frame inside the tile.
      const inside = await page.evaluate((path) => {
        const [tile, frame, window] = ["", " .snapshot", " .snapshot-face"].map((part) => document.querySelector(`tr[data-path="${path}"]${part}`).getBoundingClientRect());
        return frame.left >= tile.left && frame.right <= tile.right && frame.bottom <= tile.bottom && window.bottom < frame.bottom - (window.left - frame.left) * 2;
      }, `${folder}/view.jpg`);
      assert.ok(inside, "the frame of the photo lies in its tile, with the wide edge below");
      await fits("stills");
    },

    async ways() {
      const small = name === "phone" || name === "small";
      await mkdir(`${server.folder}/Desk/Old papers`, { recursive: true });
      for (const file of ["bill.txt", "plan.txt", "letter.txt"]) await writeFile(`${server.folder}/Desk/${file}`, `${file}\n`);

      // At rest the search is one line; it opens when it is used and closes at the next press elsewhere.
      await page.goto("/browse/Desk");
      await link("bill.txt").waitFor();
      const height = () => page.locator(".finder").evaluate((node) => node.offsetHeight);
      const slim = await height();
      await fits("ways-folder");
      await page.getByRole("searchbox").focus();
      assert.ok((await height()) > slim, "the search did not open");
      await fits("ways-search");
      await page.locator(".sheet h1").click();
      await page.waitForFunction((slim) => document.querySelector(".finder").offsetHeight === slim, slim);

      // The menu starts with what is needed most. The rest is behind More.
      await press("Actions for bill.txt");
      const entries = page.locator(".menu button");
      assert.ok((await entries.count()) <= 8, `${await entries.count()} entries`);
      await fits("ways-menu");
      await page.locator(".menu .further").click();
      await page.locator(".menu").getByRole("button", { name: "Duplicate" }).waitFor();
      assert.ok(await page.evaluate(() => document.activeElement.closest(".menu")), "the keyboard lost its place");
      await fits("ways-menu-more");
      await page.keyboard.press("Escape");

      // Moving to where it already is can't be asked for. Moving elsewhere can be undone.
      await menu("bill.txt", "Move to…");
      const here = dialog.getByRole("button", { name: "Move here" });
      await dialog.getByText("It is in this folder now.").waitFor();
      assert.ok(await here.isDisabled());
      await fits("ways-move");
      await dialog.getByRole("button", { name: "Old papers" }).click();
      await here.click();
      await link("bill.txt").waitFor({ state: "detached" });
      await press("Undo", page.locator("#toast"));
      await link("bill.txt").waitFor();
      assert.equal(await readFile(`${server.folder}/Desk/bill.txt`, "utf8"), "bill.txt\n");

      // Deleting for good is no neighbour of the way out, and Enter takes the safe choice.
      await menu("bill.txt", "Delete");
      const [safe, out, final] = await Promise.all(["Move to trash", "Cancel", "Delete for good"].map((label) => dialog.getByRole("button", { name: label }).boundingBox()));
      if (small) assert.ok(safe.y < out.y && out.y + out.height + 8 < final.y, "the safe choice is not on top");
      else assert.ok(final.x + final.width + 24 < out.x && out.x < safe.x, "what is final stands beside Cancel");
      await fits("ways-delete");
      await page.keyboard.press("Enter");
      await link("bill.txt").waitFor({ state: "detached" });
      await trash("plan.txt");
      await rm(`${server.folder}/Desk`, { recursive: true });

      // The trash says where things were and puts them back, with the folder if that is gone.
      await page.goto("/browse/.trash");
      await page.getByText("From Desk").first().waitFor();
      await fits("ways-trash");
      await press("Select");
      await press("Select everything");
      await fits("ways-chosen");
      if (small) {
        const [bar, deck] = [await page.locator(".chosen").boundingBox(), await page.locator(".station").boundingBox()];
        assert.ok(bar.height <= deck.height + 24, `the keys of the selection are ${bar.height} high, the machine ${deck.height}`);
      }
      await press("Done");
      assert.equal(await page.locator(".chosen").isVisible(), false);
      await menu("bill.txt", "Restore");
      await page.getByText("bill.txt is back in Desk.").waitFor();
      assert.equal(await readFile(`${server.folder}/Desk/bill.txt`, "utf8"), "bill.txt\n");
      await link("bill.txt").waitFor({ state: "detached" });

      // What is hidden is not counted either.
      await page.goto("/");
      await page.locator(".rows tr[data-path]").first().waitFor();
      const shown = await page.locator(".rows tr[data-path]").count();
      await page.waitForFunction((shown) => document.querySelector(".readout").textContent.includes(`${shown} item`), shown);

      // Every page has a way back that stays in sight, and the key of the open page leads back too.
      const back = page.locator(".wayback a");
      const heading = (title) => page.getByRole("heading", { name: title, exact: true, level: 1 }).waitFor();
      await page.goto("/browse/Desk");
      await link("bill.txt").waitFor();
      const settings = page.locator(".deck").getByRole("link", { name: "Settings", exact: true });
      await settings.click();
      await heading("Settings");
      assert.equal(await settings.getAttribute("aria-current"), "page");
      await fits("ways-settings");
      await page.evaluate(() => (document.querySelector(".sheet").scrollTop = 3000));
      await fits("ways-settings-down");
      assert.equal((await back.innerText()).trim(), "Back to Desk");
      await back.click();
      await link("bill.txt").waitFor();
      assert.equal(await settings.getAttribute("aria-current"), null);
      await settings.click();
      await heading("Settings");
      await settings.click();
      await link("bill.txt").waitFor();
      for (const title of ["Shared links", "Access log"]) {
        await visitPage(title);
        await heading(title);
        await back.click();
        await link("bill.txt").waitFor();
      }
      if (small) {
        await page.getByRole("link", { name: "More", exact: true }).click();
        await heading("More");
        await fits("ways-more");
        const names = await page.locator(".deck .key:visible .under").evaluateAll((all) => all.map((one) => [one.textContent, one.scrollWidth <= one.parentNode.clientWidth]));
        assert.deepEqual(names, ["Files", "Trash", "Activity", "Settings", "More"].map((one) => [one, true]));
        await page.goBack();
        await link("bill.txt").waitFor();
      }

      // An address that does not exist says so and offers a way on.
      await page.goto("/nothing-here");
      await page.getByRole("link", { name: "Go to Files" }).waitFor();
      await fits("ways-nowhere");
      await page.getByRole("link", { name: "Go to Files" }).click();
      await link("Desk").waitFor();
    },
    async chapters() {
      // From the menu: the page slides in, unlike one opened by its address, which the reload below covers.
      await page.getByRole("link", { name: "Settings", exact: true }).first().click();
      const keys = page.getByRole("navigation", { name: "Settings" });
      await keys.waitFor();
      await page.evaluate(() => (document.querySelector(".settings").dataset.same = "yes"));
      const pressed = (label) => page.waitForFunction((label) => {
        const current = [...document.querySelectorAll(".chapters [aria-current]")];
        return current.length === 1 && current[0].textContent === label;
      }, label);
      for (const label of ["Code editor", "Files", "Server", "Security", "GitHub", "Account", "Appearance"]) {
        await keys.getByRole("link", { name: label, exact: true }).click();
        await pressed(label);
        // The section stands right under the keys, or as high as the end of the page lets it.
        await page.waitForFunction((id) => {
          const sheet = document.querySelector(".sheet");
          const gap = document.getElementById(id).getBoundingClientRect().top - document.querySelector(".chapters").getBoundingClientRect().bottom;
          return Math.abs(gap) < 3 || (gap > 0 && sheet.scrollTop + sheet.clientHeight >= sheet.scrollHeight - 2);
        }, label.toLowerCase().replace(" ", "-"));
        await pressed(label);
        const strip = await page.evaluate(() => document.querySelector(".chapters").getBoundingClientRect().top - document.querySelector(".sheet").getBoundingClientRect().top);
        assert.ok(strip >= -1, "the keys stay in view");
        if (label === "Files" || label === "Server") await fits(`chapters-${label.toLowerCase()}`);
      }
      assert.equal(await page.locator(".settings").getAttribute("data-same"), "yes", "the page was drawn again");
      // The keys follow whoever scrolls.
      if (name === "desktop") {
        await page.locator(".sheet h1").hover();
        await page.mouse.wheel(0, 20000);
      } else {
        // Touch has no wheel here. The glide must be over, because it would win over a script.
        await page.evaluate(async () => {
          const sheet = document.querySelector(".sheet");
          for (let last, still = 0; still < 6; last = sheet.scrollTop) await new Promise(requestAnimationFrame), (still = sheet.scrollTop === last ? still + 1 : 0);
          sheet.dispatchEvent(new Event("wheel"));
          sheet.scrollTop = sheet.scrollHeight;
        });
      }
      await pressed("Server");
      // The address leads back to the same section.
      await keys.getByRole("link", { name: "Files", exact: true }).click();
      await page.reload();
      await pressed("Files");
      await page.waitForFunction(() => document.querySelector(".sheet").scrollTop > 100);
      // A place on the same page is no other page.
      await page.goto("/");
      await page.locator(".sheet h1").waitFor();
      await page.evaluate(() => ((document.querySelector(".sheet").dataset.same = "yes"), (location.hash = "somewhere")));
      await page.waitForTimeout(400);
      assert.equal(await page.locator(".sheet").getAttribute("data-same"), "yes", "the folder was drawn again");
    },
    async machine() {
      // The lamp tells the truth: it goes out with the connection and comes back with it.
      const lamp = page.locator(".desk .contact");
      assert.equal(await lamp.textContent(), "Connected");
      await page.context().setOffline(true);
      await page.locator('.desk .contact[data-state="off"]').waitFor({ state: "attached" });
      // Also when the first request after the break fails.
      await page.route("**/shortcuts", (route) => route.abort(), { times: 1 });
      await page.context().setOffline(false);
      await page.locator('.desk .contact[data-state="on"]').waitFor({ state: "attached" });
      // Cloudflare wants to check the visitor again. A page that is only looked at loads anew, one that plays or writes does not.
      const check = { status: 403, headers: { "cf-mitigated": "challenge" }, body: "<!DOCTYPE html><title>Just a moment...</title>" };
      const look = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await page.route("**/shortcuts", (route) => route.fulfill(check));
      await Promise.all([page.waitForEvent("load"), look()]);
      await page.locator('.desk .contact[data-state="on"]').waitFor({ state: "attached" });
      // Only one address is stopped here. An answer from another one, still on its way, would say that all is well.
      await page.waitForLoadState("networkidle");
      // It comes back at once, so the page says so and does not load for ever.
      await look();
      const card = page.getByText("Cloudflare wants to check your connection again");
      await card.waitFor();
      await page.getByRole("link", { name: "Pass the check in a new tab" }).waitFor();
      await fits("the check");
      await page.locator('.desk .contact[data-state="off"]').waitFor({ state: "attached" });
      // Passed in another tab: everything goes on.
      await page.unroute("**/shortcuts");
      await look();
      await card.waitFor({ state: "detached" });
      await page.locator('.desk .contact[data-state="on"]').waitFor({ state: "attached" });
      // With a dialog open nothing is taken away.
      await page.evaluate(() => sessionStorage.clear());
      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.locator(".menu").getByRole("button", { name: /folder/i }).first().click();
      await dialog.waitFor();
      await page.route("**/shortcuts", (route) => route.fulfill(check));
      await look();
      await card.waitFor({ state: "attached" });
      assert.ok(await dialog.isVisible(), "the dialog is still there");
      await page.unroute("**/shortcuts");
      await page.keyboard.press("Escape");
      await look();
      await card.waitFor({ state: "detached" });
      // What is counted is what is listed.
      const counted = page.locator(".tally .records");
      assert.equal(await counted.textContent(), "No records");
      for (const name of ["one.txt", "two.txt"]) await writeFile(`${server.folder}/${name}`, "12345");
      await page.reload();
      await page.locator("tr[data-path]").first().waitFor();
      assert.equal(await counted.textContent(), "2 records");
      assert.equal(await page.locator(".tally .bytes").textContent(), "10 B");
      await fits("the machine");
    },
    async split() {
      const files = {
        "site/index.html": `<!doctype html><title>Site</title><link rel="stylesheet" href="look.css"><h1>Hello</h1><script src="code.js"></script>`,
        "site/look.css": "h1 { color: rgb(1, 2, 3) }",
        "site/code.js": "console.log('ready', { tapes: 3 });\nfetch('https://example.com').catch(() => {});\nmissing();",
        "site/.secret": "hidden",
        "inbox/one.txt": "1",
      };
      for (const at of ["site", "inbox"]) await mkdir(`${server.folder}/${at}`);
      for (const [name, content] of Object.entries(files)) await writeFile(`${server.folder}/${name}`, content);
      await page.goto("/browse/site/index.html");
      await page.locator(".cm-content").waitFor();
      const wide = options.viewport.width >= 992;
      if (!wide) await press("Preview");
      const preview = page.frameLocator("iframe.page");
      const lines = page.locator(".log-lines");
      await preview.getByRole("heading", { name: "Hello" }).waitFor();
      // The heading can be there before its stylesheet, and the preview may load once more meanwhile.
      const shade = () => preview.getByRole("heading", { name: "Hello" }).evaluate((heading) => getComputedStyle(heading).color).catch(() => "");
      let color = await shade();
      for (const until = performance.now() + 5000; color !== "rgb(1, 2, 3)" && performance.now() < until; color = await shade()) await page.waitForTimeout(50);
      assert.equal(color, "rgb(1, 2, 3)", "the preview has no stylesheet");
      await fits("live-page");
      const phone = options.viewport.width < 720;
      const turn = () => page.locator(".pane[data-active]").getByRole("button", { name: "Show the next pane" }).click();
      if (phone) await turn();
      await lines.getByText('ready { "tapes": 3 }').waitFor();
      await lines.getByText(/missing is not defined|find variable: missing/).waitFor();
      await lines.getByText("code.js, line 3").waitFor();
      await lines.getByText("Blocked: https://example.com").waitFor();
      await shot("live");
      // The page is a stranger: no session, no hidden files, no reach into the interface
      const reach = await preview.locator("h1").evaluate(async () => {
        const tries = { api: "/api/list?path=", hidden: ".secret" };
        const out = {};
        for (const [name, url] of Object.entries(tries)) out[name] = await fetch(url).then((response) => response.status, () => "blocked");
        try {
          out.parent = parent.document.title;
        } catch {
          out.parent = "blocked";
        }
        return out;
      });
      assert.deepEqual(reach, { api: "blocked", hidden: "blocked", parent: "blocked" });
      await page.getByLabel("Run JavaScript in the page").fill("document.querySelector('h1').textContent + 1");
      await press("Run");
      await lines.getByText("Hello1").waitFor();
      if (phone) await turn();
      await page.locator(".cm-line").first().click();
      await page.keyboard.press("Control+Home");
      await page.keyboard.press("Control+End");
      await page.keyboard.type("<p>Typed just now</p>");
      await preview.getByText("Typed just now").waitFor({ state: phone ? "attached" : "visible" });
      await page.keyboard.press("Control+s");
      await page.getByRole("button", { name: "Saved" }).waitFor();
      // Everything so far must come from the previewed page, which is broken on purpose.
      assert.deepEqual(problems.filter((text) => !/\/live\/|missing|\/api\/list\?path=|example\.com|Content Security Policy|Access-Control-Allow-Origin/.test(text)), []);
      problems.length = 0;

      // Leaving the page closes its preview
      await page.locator(".above").getByRole("link", { name: "Files" }).click();
      await page.locator("iframe.page").waitFor({ state: "detached" });
      if (!wide) return fits("split-end");
      await menu("inbox", "Open in split screen");
      const second = page.frameLocator(".pane iframe");
      await second.getByRole("link", { name: "one.txt" }).waitFor();
      await shot("split");
      // Drag from the second pane into a folder of the first, and arrange the panes
      await second.getByRole("link", { name: "one.txt" }).dragTo(link("site"));
      await second.getByText("Nothing here yet").waitFor();
      const left = async () => (await page.locator("iframe").boundingBox()).x;
      const before = await left();
      await page.getByRole("button", { name: /^Move inbox/ }).press("ArrowLeft");
      await page.waitForFunction((x) => document.querySelector("iframe").getBoundingClientRect().x < x - 100, before);
      await page.getByRole("separator", { name: "Width of the panes" }).press("ArrowRight");
      await page.keyboard.press("Control+\\");
      await page.locator(".pane").nth(2).waitFor();
      await page.keyboard.press("Control+\\");
      await page.locator(".pane").nth(3).waitFor();
      await page.waitForTimeout(600);
      await fits("split-four");
      await page.reload();
      await page.locator(".pane").nth(3).waitFor();
      for (let left = 3; left; left--) {
        await page.getByRole("button", { name: "Close pane" }).first().click();
        await page.locator(".pane").nth(left).waitFor({ state: "detached" });
      }
    },
    async sets() {
      // The sizes and the models of the television
      const key = page.locator(".set-key");
      const now = () => page.evaluate(() => document.querySelector("#app").dataset.set);
      /** Nothing may stick out of the case, and the storage must be in sight. */
      const stands = () =>
        page.evaluate(() => {
          const box = (query) => document.querySelector(query).getBoundingClientRect();
          const edge = box(".case").right + 1;
          const out = [...document.querySelectorAll(".case *")].filter((node) => node.getBoundingClientRect().right > edge).map((node) => node.className);
          const [glass, name] = [box(".case .glass"), box(".deck .brand span")];
          if (Math.abs(glass.width / glass.height - 4 / 3) > 0.02) out.push(`a tube of ${glass.width} by ${glass.height}`);
          if (box(".case .glass canvas").bottom > glass.bottom - 4) out.push("the picture over the edge of the tube");
          if (name.height && name.right > glass.left && name.left < glass.right && name.top < glass.bottom && name.bottom > glass.top) out.push("the name below the tube");
          return { out, storage: box(".space").height > 20 && box(".space").bottom <= innerHeight + 1 };
        });
      const steady = () => page.waitForFunction(() => !document.documentElement.hasAttribute("data-swap"));
      if (await key.isVisible()) {
        const first = await now();
        const seen = [];
        do {
          seen.push(await now());
          assert.deepEqual(await stands(), { out: [], storage: true }, `the ${await now()} television fits`);
          await shot(`set-${await now()}`);
          await key.click();
          await page.waitForFunction((last) => document.querySelector("#app").dataset.set !== last, seen.at(-1));
          await steady();
        } while ((await now()) !== first && seen.length < 6);
        assert.ok(seen.includes("micro") && seen.includes("compact") && seen.includes("medium"), `the key shows every size: ${seen}`);
        assert.equal(new Set(seen).size, seen.length, "each size once");
      }
      await page.goto("/settings");
      const choice = (label) => page.locator(".settings").getByRole("radio", { name: label, exact: true });
      const choose = (label) => page.locator(".settings label", { has: page.getByRole("radio", { name: label, exact: true }) }).click();
      for (const model of ["Walnut", "Studio", "Space age", "See-through"]) {
        await choose(model);
        await page.waitForTimeout(350);
        assert.ok(await choice(model).isChecked());
        await shot(`model-${model.toLowerCase().replace(" ", "-")}`);
      }
      await choose("Micro");
      await steady();
      await page.reload();
      await choice("Micro").waitFor({ state: "attached" });
      assert.ok(await choice("Micro").isChecked(), "the size is kept");
      assert.equal(await page.evaluate(() => document.documentElement.dataset.model), "clear", "the model is kept");
      if (await key.isVisible()) assert.equal(await now(), "micro");
      await choose("Automatic");
      await choose("Classic");
      await steady();
      assert.equal(await page.evaluate(() => localStorage.getItem("silentfiles-set")), null, "the screen decides again");
      await page.goto("/");
    },
    async keys() {
      /** What a camera reads from the picture that can be saved */
      const read = async () => {
        const { data, width, height } = await dialog.getByRole("link", { name: "Save as a picture" }).evaluate(async (link) => {
          const image = Object.assign(new Image(), { src: link.href });
          await image.decode();
          const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
          const pen = canvas.getContext("2d");
          pen.drawImage(image, 0, 0);
          const { data, width, height } = pen.getImageData(0, 0, image.width, image.height);
          return { data: [...data].filter((_, i) => i % 4 === 0), width, height };
        });
        const pixels = new Uint8ClampedArray(data.length * 4);
        data.forEach((grey, i) => pixels.set([grey, grey, grey, 255], i * 4));
        return jsQR(pixels, width, height)?.data;
      };
      await menu("photo.png", "Share link");
      await press("Create link", dialog);
      const address = await dialog.getByLabel("Link to photo.png", { exact: true }).inputValue();
      assert.equal(await read(), address);
      assert.equal(await dialog.locator(".qr").evaluate((node) => getComputedStyle(node).backgroundColor), "rgb(255, 255, 255)");
      await fits("qr-label");
      await press("Done", dialog);
      await page.goto("/shares");
      await press("QR code");
      assert.equal(await read(), address);
      await fits("qr-again");
      await press("Done", dialog);

      // A key for a drive
      await page.goto("/settings#drives");
      await press("Make a key");
      await dialog.getByLabel("Where you will use it").fill("Laptop");
      await dialog.getByLabel("Your password").fill("a wrong password");
      await press("Make key", dialog);
      await dialog.getByText("That password isn't right").waitFor();
      await dialog.getByLabel("Your password").fill(password);
      await fits("key-make");
      await press("Make key", dialog);
      const secret = await dialog.getByRole("textbox", { name: "Key" }).inputValue();
      const drive = await dialog.getByRole("textbox", { name: "Address of the drive" }).inputValue();
      await fits("key-made");
      await press("I saved it", dialog);
      const open = () => fetch(drive, { method: "PROPFIND", headers: { Depth: "1", Authorization: `Basic ${btoa(`me:${secret}`)}` } });
      await page.getByText("Not used yet.").waitFor();
      const answer = await open();
      assert.equal(answer.status, 207);
      assert.ok((await answer.text()).includes("Trip%20photos"));
      await dialog.waitFor({ state: "detached" });
      await page.waitForFunction((secret) => ![document.body.innerHTML, ...[...document.querySelectorAll("input")].map((one) => one.value)].join().includes(secret), secret);
      await page.reload();
      await page.getByText(/^Reads and changes files\. Works until .+ Last used /).waitFor();
      await page.locator("#drives").scrollIntoViewIfNeeded();
      await fits("keys");
      await press("End Laptop");
      await press("End key", dialog);
      await page.getByText("Last used").waitFor({ state: "detached" });
      assert.equal((await open()).status, 401);
    },

    async photos() {
      // The first list of a RAW file says how the camera was held: here on its side.
      const raw = Buffer.concat([Buffer.from("49492a00080000000100120103000100000006000000000000000000", "hex"), Buffer.from(JPEG, "base64")]);
      await writeFile(`${server.folder}/${folder}/IMG 1.HEIC`, Buffer.from(HEIC, "base64"));
      await writeFile(`${server.folder}/${folder}/DSC 2.NEF`, raw);
      await writeFile(`${server.folder}/${folder}/DSC 3.arw`, "no photo");
      await page.reload();
      const shown = async (label, wide, high) => {
        await link(label).click();
        await page.waitForFunction(([label, wide, high]) => {
          const image = document.querySelector(".darkroom .plate img");
          return document.querySelector(".darkroom h2")?.textContent === label && image?.naturalWidth === wide && image.naturalHeight === high;
        }, [label, wide, high]);
        await fits(`photo-${label.slice(-4)}`);
        await control("Eject");
        await page.locator(".darkroom").waitFor({ state: "detached" });
      };
      await shown("IMG 1.HEIC", 160, 120);
      await shown("DSC 2.NEF", 120, 160);
      await link("DSC 3.arw").click();
      await dialog.getByText("This picture can't be shown. Download it to open it.").waitFor();
      await page.waitForFunction(() => !document.querySelector(".darkroom[data-scene]"));
      await control("Eject");
      await page.locator(".darkroom").waitFor({ state: "detached" });
      const kept = await page.request.get(`/api/file?download=true&path=${encodeURIComponent(`${folder}/IMG 1.HEIC`)}`);
      assert.deepEqual(await kept.body(), Buffer.from(HEIC, "base64"));
    },

    async print() {
      const files = office();
      for (const [file, content] of Object.entries(files)) await writeFile(`${server.folder}/${folder}/${file}`, content);
      await page.reload();
      const asked = [];
      page.on("request", (request) => new URL(request.url()).host !== new URL(url).host && !request.url().startsWith("data:") && asked.push(request.url()));
      const paper = dialog.getByRole("region", { name: "Document" });
      const print = async (file) => {
        await link(file).click();
        await page.locator(".darkroom:not([data-scene]):is([data-lamp=on], [data-lamp=error])").waitFor();
      };
      const eject = async () => {
        await control("Eject");
        await page.locator(".darkroom").waitFor({ state: "detached" });
        await page.waitForFunction(() => !document.querySelector("[data-out]"));
      };
      await print("letter.docx");
      await paper.getByRole("heading", { name: "Dear reader" }).waitFor();
      assert.equal(await paper.getByText("bold", { exact: true }).evaluate((node) => getComputedStyle(node).fontWeight), "700");
      assert.equal(await paper.getByRole("link", { name: "our site" }).getAttribute("href"), "https://example.com/");
      assert.equal(await paper.getByRole("link").count(), 1, "a link that runs a script is only text");
      assert.ok((await paper.textContent()).includes("<img src=x onerror=alert(1)>"));
      assert.equal(await paper.locator("img, script, iframe").count(), 0);
      assert.deepEqual(await paper.locator(".mark").allTextContents(), ["1.", "2."]);
      await fits("print-letter");
      await control("Zoom in");
      await dialog.getByText("120%").waitFor();
      await eject();
      await page.waitForFunction(() => document.activeElement?.dataset.path?.endsWith("letter.docx"));

      await print("table.xlsx");
      const cell = (row, column) => paper.locator(`tbody tr:nth-child(${row}) td:nth-of-type(${column})`).textContent();
      assert.deepEqual([await cell(1, 1), await cell(1, 2), await cell(1, 3), await cell(3, 1)], ["Tapes", "1,234.50", "2024-03-05", "TRUE"]);
      assert.deepEqual(await paper.locator("tbody td").evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).map((one) => one.textContent)), [], "no number is cut off");
      assert.ok((await page.locator(".printer select").boundingBox()).width > 70, "the choice of sheets can be read");
      await fits("print-table");
      await control("Next");
      await paper.getByText("Second sheet").waitFor();
      assert.equal(await dialog.getByLabel("Part of the document").inputValue(), "More");
      await eject();

      await print("talk.pptx");
      await paper.getByText("First slide").waitFor();
      await fits("print-talk");
      await control("Next");
      await paper.getByText("Last slide").waitFor();
      await page.waitForFunction(() => document.querySelector(".printer select").selectedIndex === 1);
      await eject();

      for (const [file, text] of [["locked.docx", "locked with a password"], ["damaged.xlsx", "This file is damaged"], ["cut.pptx", "This file is damaged"], ["bomb.docx", "too large to show"]]) {
        await print(file);
        await dialog.getByRole("alert").filter({ hasText: text }).waitFor();
        if (file === "locked.docx") await fits("print-locked");
        await eject();
      }
      assert.deepEqual(asked, [], "nothing in a document is fetched from outside");
    },

    async account() {
      // Account and security
      const signIn = async (secret) => {
        await page.getByLabel("Password").fill(secret);
        await press("Sign in");
      };
      const confirmPassword = async (action, secret = password) => {
        await dialog.getByLabel(/^(Your|Current) password$/).fill(secret);
        await press(action, dialog);
      };
      await page.getByRole("link", { name: "Settings" }).click();
      await press("Add email");
      await dialog.getByLabel("Email").fill("owner@example.com");
      await confirmPassword("Save", "a wrong password");
      await dialog.getByText("That password isn't right").waitFor();
      await confirmPassword("Save");
      await page.getByText("owner@example.com").waitFor();
      await press("Set up");
      await confirmPassword("Continue");
      await dialog.locator(".qr").waitFor();
      await fits("two-step");
      await dialog.getByText("Can't scan it?").click();
      const secret = (await dialog.locator("code").textContent()).replace(/ /g, "");
      await dialog.getByLabel("Then type the 6 digits it shows").fill(codeNow(secret));
      await press("Turn on", dialog);
      const recovery = (await dialog.locator(".codes").textContent()).split("\n");
      assert.equal(recovery.length, 10);
      await fits("recovery-codes");
      await press("I saved them", dialog);
      await page.getByText("On. 10 recovery codes left.").waitFor();
      // Chromium lets a test stand in for a finger or a face.
      if (engine === "chromium") {
        const devtools = await context.newCDPSession(page);
        await devtools.send("WebAuthn.enable");
        await devtools.send("WebAuthn.addVirtualAuthenticator", {
          options: {
            protocol: "ctap2",
            transport: "internal",
            hasResidentKey: true,
            hasUserVerification: true,
            isUserVerified: true,
            automaticPresenceSimulation: true,
          },
        });
        await press("Add a passkey");
        await confirmPassword("Continue");
        await page.getByText("For localhost. Added").waitFor();
      }
      await page.locator("#security").scrollIntoViewIfNeeded();
      await fits("security");
      await press("Change password");
      const changed = "an even better password";
      await dialog.getByLabel("New password, at least 12 characters").fill(changed);
      await dialog.getByLabel("New password again").fill(changed);
      await confirmPassword("Change password");
      await dialog.waitFor({ state: "detached" });
      await press("Sign out", page.locator("#account"));

      await page.getByLabel("Email").fill("owner@example.com");
      assert.equal((await page.request.get("/api/list")).status(), 401);
      await fits("sign-in-email");
      await signIn(password);
      await page.getByText("That email or password isn't right").waitFor();
      await signIn(changed);
      await page.getByLabel("Code from your app").fill("000000");
      await press("Continue");
      await page.getByText("That code isn't right").waitFor();
      await fits("sign-in-code");
      await page.getByLabel("Code from your app").fill(recovery[0]);
      await press("Continue");
      // Signing in leads back to the settings, where it was signed out.
      await page.getByText("On. 9 recovery codes left.").waitFor();
      if (engine === "chromium") {
        await press("Sign out", page.locator("#account"));
        await press("Use a passkey");
      }
      await page.locator("#security").getByRole("link", { name: "Access log" }).click();
      await page.getByText(engine === "chromium" ? "Signed in with passkey" : "Signed in with code").waitFor();
      await page.getByText("Tried to sign in with a wrong code").waitFor();
      await page.getByText("This computer").first().waitFor();
      await fits("access-log");
      await press("Refused");
      assert.equal(await page.getByText("Signed in with passkey").count(), 0);

      // Phones have no key for it; everybody has the one in the settings.
      await page.getByRole("link", { name: "Settings", exact: true }).first().click();
      await press("Sign out", page.locator("#account"));
      await page.getByLabel("Password").waitFor();
      assert.equal((await page.request.get("/api/list")).status(), 401);
    },
    /** The computing terminal: every kind of text, several at once, and nothing lost on the way */
    async computer() {
      const phone = options.viewport.width < 720;
      const texts = {
        "a.js": "const a = 1;\n", "b.css": "h1 { color: red }\n", "notes.txt": "one two three\n", "set.json": '{"b":1.0,"a":[1,2]}', "bad.json": '{\n  "a": 1,\n  "b": ,\n}\n',
        "list.csv": 'Name,City\r\nIda,Oslo\r\n"Mora, Jon",Turku\r\n', "run.log": Array.from({ length: 300 }, (_, i) => `${i % 100 ? "fine" : "ERROR slow"} ${i}`).join("\n"),
        ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`x${String(i).padStart(2, "0")}.txt`, `${i}\n`])),
      };
      await mkdir(`${server.folder}/pc`);
      for (const [file, text] of Object.entries(texts)) await writeFile(`${server.folder}/pc/${file}`, text);
      const stored = (file) => readFile(`${server.folder}/pc/${file}`, "utf8");
      const pc = page.getByRole("region", { name: "Computing terminal" });
      const editor = page.locator(".cm-content");
      const says = (text) => pc.locator(".counter").getByText(text, { exact: true }).waitFor();
      /** The terminal stands still and shows this file. */
      const stands = async (file) => {
        await pc.getByRole("heading", { name: file, exact: true }).waitFor();
        await page.waitForFunction(() => !document.querySelector(".flight, [data-out], .paper[aria-busy=true]"));
      };
      const archive = async () => {
        await pc.waitFor({ state: "hidden" });
        await page.waitForFunction(() => !document.querySelector(".flight, [data-out], [data-away]"));
        assert.equal(await page.locator(".desk").evaluate((node) => node.inert), false);
      };
      /** Another file, from the list beside the text */
      const turn = async (file) => {
        if (!(await pc.locator(".tree").isVisible())) await press("List of files");
        await pc.locator(".tree").getByRole("link", { name: file, exact: true }).click();
        await stands(file);
      };
      const choose = async (menu, item) => (await press(menu, pc.locator(".menubar")), await page.locator(".menu").getByRole("button", { name: item }).click());

      // The archive waits behind it with its scroll and its search, and the television stays where it is.
      await page.goto("/browse/pc");
      await link("x20.txt").scrollIntoViewIfNeeded();
      const scrolled = await page.locator(".desk .sheet").evaluate((node) => node.scrollTop);
      const place = () => page.locator(".station .case").evaluate((node) => JSON.stringify(node.getBoundingClientRect().toJSON()));
      const before = await place();
      await link("x20.txt").click();
      await stands("x20.txt");
      if (name === "desktop") assert.equal(await place(), before);
      assert.equal(new URL(page.url()).pathname, "/browse/pc/x20.txt");
      await fits("computer");
      await press("Eject", pc);
      await archive();
      assert.equal(await page.locator(".desk .sheet").evaluate((node) => node.scrollTop), scrolled);
      assert.equal(new URL(page.url()).pathname, "/browse/pc");
      // The browser's own way back does the same. A press in the middle of the scene ends it.
      await link("x20.txt").click();
      await stands("x20.txt");
      await page.goBack();
      await archive();
      assert.equal(await page.locator(".desk .sheet").evaluate((node) => node.scrollTop), scrolled);

      // Several texts keep what was typed, the cursor and the steps back.
      await page.locator(".desk .sheet").evaluate((node) => node.scrollTo(0, 0));
      await link("a.js").click();
      await stands("a.js");
      await says("Ready");
      assert.ok(await pc.getByRole("button", { name: "Saved" }).isDisabled());
      await editor.click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type("// mine");
      await says("Modified");
      const codeView = await editor.elementHandle();
      await turn("notes.txt");
      await pc.getByText("3 words, 14 characters").waitFor();
      assert.equal(await codeView.evaluate((node) => node.isConnected), false, "pending editor work stays with the previous document");
      await codeView.dispose();
      await editor.click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type("four");
      await pc.getByText("4 words, 18 characters").waitFor();
      await pc.locator(".docs").getByRole("button", { name: /^a\.js/ }).click();
      await editor.getByText("// mine").waitFor();
      await editor.focus();
      await page.keyboard.type("!");
      await editor.getByText("// mine!").waitFor();
      assert.equal(await page.locator(".cm-editor").count(), 1, "one editor for all");
      await fits("computer-two");

      // The display says what is true: writing while it lasts, saved only when it is, and what went wrong.
      let release;
      await page.route("**/api/file?path=pc%2Fa.js", async (route) => {
        if (route.request().method() !== "PUT") return route.continue();
        await new Promise((done) => (release = done));
        await route.continue();
      });
      await editor.press("ControlOrMeta+s");
      await says("Writing");
      assert.equal(await pc.getAttribute("data-lamp"), "waits");
      assert.equal(await stored("a.js"), texts["a.js"]);
      release();
      await says("Saved");
      assert.equal(await stored("a.js"), "const a = 1;\n// mine!");
      await page.locator(".station .readout").getByText("21 B").waitFor(); // The other display knows it too.
      await page.unroute("**/api/file?path=pc%2Fa.js");
      await page.route("**/api/file?path=pc%2Fnotes.txt", (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 507, contentType: "application/json", body: '{"error":"The disk is full."}' }) : route.continue()));
      await pc.locator(".docs").getByRole("button", { name: /^notes\.txt/ }).click();
      await editor.press("ControlOrMeta+s");
      await says("Not saved");
      await pc.getByRole("alert").getByText("notes.txt was not saved.").waitFor();
      await editor.getByText("four").waitFor();
      await fits("computer-failed");
      await page.unroute("**/api/file?path=pc%2Fnotes.txt");
      await press("Try again", pc);
      await says("Saved");
      assert.equal(await stored("notes.txt"), "one two three\nfour");

      // Nothing unsaved goes with the disk.
      await editor.press("ControlOrMeta+End");
      await page.keyboard.type(" five");
      await press("Eject", pc);
      await dialog.getByText("notes.txt").waitFor();
      await press("Cancel", dialog);
      await says("Modified");
      await press("Eject", pc);
      await press("Save and leave", dialog);
      await archive();
      assert.equal(await stored("notes.txt"), "one two three\nfour five");
      await page.locator('tr[data-path="pc/notes.txt"]').getByText("23 B").waitFor();

      // Settings files: valid or not, and where. Numbers stay as they were written.
      await link("bad.json").click();
      await stands("bad.json");
      await press("Not valid JSON, line 3", pc);
      await pc.getByText("Line 3, column 1").waitFor();
      await turn("set.json");
      await pc.getByText("Valid JSON").waitFor();
      await choose("Tools", "One value on each line");
      await editor.press("ControlOrMeta+s");
      await says("Saved");
      assert.equal(await stored("set.json"), '{\n  "b": 1.0,\n  "a": [\n    1,\n    2\n  ]\n}\n');

      // A table: a changed cell changes only itself, whatever the line ends are.
      await turn("list.csv");
      await pc.getByRole("cell", { name: "Turku" }).click();
      await page.keyboard.insertText("Oulu, north");
      await page.keyboard.press("Enter");
      await pc.getByRole("cell", { name: "Oulu, north" }).waitFor();
      await fits("computer-table");
      await page.keyboard.press("ControlOrMeta+s");
      await says("Saved");
      assert.equal(await stored("list.csv"), 'Name,City\r\nIda,Oslo\r\n"Mora, Jon","Oulu, north"\r\n');

      // A log is read, not written, until somebody asks for it.
      await turn("run.log");
      await says("Read only");
      await pc.getByRole("searchbox").fill("error");
      await pc.getByText("3 lines found").waitFor();
      // The numbers are those of the file. The editor draws them in the next picture.
      await page.waitForFunction(() => [...document.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].map((node) => node.innerText).filter(Boolean).slice(-3).join() === "1,101,201");
      await fits("computer-log");
      await pc.getByRole("searchbox").fill("");
      await press("Allow changes", pc);
      await says("Ready");

      // A filter typed just before another file is opened stays with its own file.
      if (!(await pc.locator(".tree").isVisible())) await press("List of files");
      await pc.locator(".tree").getByRole("link", { name: "a.js", exact: true }).evaluate((other) => {
        const box = document.querySelector(".pc input[type=search]");
        box.value = "error";
        box.dispatchEvent(new Event("input", { bubbles: true }));
        other.click();
      });
      await stands("a.js");
      await page.waitForTimeout(250);
      await editor.getByText("// mine!").waitFor({ timeout: 2000 });
      assert.equal(await pc.getByText(/lines? found/).count(), 0);

      // Larger, and only the text: the same editor with the same place in it.
      await editor.click();
      await page.keyboard.press("ControlOrMeta+End");
      const width = () => page.locator(".vdu").evaluate((node) => node.offsetWidth);
      const [usual, mark] = [await width(), await page.locator(".cm-editor").evaluateHandle((node) => node)];
      if (!phone) {
        await press("Expand", pc);
        await page.waitForFunction(() => !document.documentElement.dataset.sight);
        if (name === "desktop") assert.ok((await width()) > usual + 300);
        await fits("computer-wide");
      }
      await press("Full screen", pc);
      await page.waitForFunction(() => !document.documentElement.dataset.sight);
      assert.equal(await width(), options.viewport.width);
      await editor.focus();
      await page.keyboard.type("?");
      await editor.getByText("// mine!?").waitFor();
      await fits("computer-full");
      await press("Save", pc);
      await says("Saved").catch(() => pc.locator(".condition").getByText("Saved").waitFor());
      await press("Leave full screen", pc);
      if (!phone) await press("Reduce", pc);
      await page.waitForFunction(() => !document.documentElement.dataset.sight);
      assert.equal(await width(), usual);
      assert.ok(await mark.evaluate((node) => node === document.querySelector(".cm-editor")));

      // Renamed while it is open, then removed: the archive comes back without it.
      await choose("File", "More for this file");
      await pick("Rename");
      await dialog.getByLabel("New name").fill("z.js");
      await press("Rename", dialog);
      await stands("z.js");
      assert.equal(new URL(page.url()).pathname, "/browse/pc/z.js");
      await press("Eject", pc);
      await archive();
      await link("z.js").waitFor();
    },
  };

  async function steps() {
    await page.goto("/");
    await page.getByLabel("Password").fill(password);
    // The first press of a run meets a browser that is still starting. How fast keys answer is measured by press.mjs.
    await page.getByRole("button", { name: "Sign in", exact: true }).click({ timeout: 30_000 });
    await page.getByRole("heading", { name: "Files", exact: true }).waitFor({ timeout: 30_000 });
    if (["look", "act", "labels", "deck", "music", "video", "slides", "keys", "photos", "print"].includes(part)) {
      await fillFolder();
      await page.goto(`/browse/${encodeURIComponent(folder)}`);
      await link("backup.sh").waitFor();
    }
    await parts[part]();
    assert.deepEqual(problems.filter((text) => !onPurpose.test(text)), []);
  }

  /** What `write` makes by hand, for the parts that only look at it. */
  async function fillFolder() {
    const files = {
      "backup.sh": "theirs",
      "backup (2).sh": "echo mine\n".repeat(12),
      "photo.png": photo,
      "photo (2).png": photo,
      "server.log": Buffer.from([0xff, 0xfe, 0, 1]),
    };
    await mkdir(`${server.folder}/${folder}`);
    for (const [name, content] of Object.entries(files)) await writeFile(`${server.folder}/${folder}/${name}`, content);
    if (part !== "deck") return;
    // Takes no room until it is copied.
    const large = await open(`${server.folder}/${folder}/large.bin`, "w");
    await large.truncate(600e6);
    await large.close();
  }

  // The longest part takes a minute. One that hangs says so, instead of using up the time of all.
  let limit;
  try {
    await Promise.race([steps(), new Promise((_, fail) => (limit = setTimeout(() => fail(new Error("hangs")), 300_000)))]);
  } catch (error) {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${part}-FAILED.png` });
    const line = /e2e\.mjs:(\d+)/.exec(error.stack.replace(/.*at (press|link|menu|fits).*/g, ""))?.[1];
    console.error(`${name} ${part}, line ${line}: ${error.message}\n${problems.join("\n")}`);
    failed.push([name, part, broken]);
    await context.close();
    return server.stop();
  } finally {
    clearTimeout(limit);
  }
  await context.close();
  await server.stop();
  console.log(`${name} ${part}: ok, ${Math.round((performance.now() - started) / 1000)} s`);
}

const touch = { hasTouch: true, isMobile: true };
const sizes = {
  desktop: { viewport: { width: 1440, height: 900 } },
  tablet: { viewport: { width: 820, height: 1180 }, ...touch },
  phone: { viewport: { width: 390, height: 844 }, ...touch },
  small: { viewport: { width: 320, height: 568 }, ...touch, reducedMotion: "reduce" },
};
/** A PDF with this many pages */
function paper(pages) {
  const parts = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>"];
  const kids = [];
  for (let n = 1; n <= pages; n++) {
    const lines = Array.from({ length: 30 }, (_, i) => `0 -19 Td (${i + 1}. Rewind the tape before you put it back into its sleeve, page ${n}.) Tj`);
    const text = `BT /F1 28 Tf 64 760 Td (Page ${n} of the handbook) Tj ET\n0.9 0.35 0.2 rg 64 738 468 6 re f\n0 g BT /F2 13 Tf 64 720 Td ${lines.join("\n")} ET`;
    parts.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
    kids.push(`${parts.length + 1} 0 R`);
    parts.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${parts.length} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`);
  }
  parts[1] = `<< /Type /Pages /Count ${pages} /Kids [${kids.join(" ")}] >>`;
  let out = "%PDF-1.4\n";
  const places = parts.map((part, i) => {
    const place = out.length;
    out += `${i + 1} 0 obj\n${part}\nendobj\n`;
    return place;
  });
  const table = places.map((place) => `${String(place).padStart(10, "0")} 00000 n \n`).join("");
  return `${out}xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${parts.length + 1} /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF\n`;
}
/** One page that says "Secret", locked with the password "sesame" */
const LOCKED = "JVBERi0xLjcKJcfsj6IKJSVJbnZvY2F0aW9uOiBncyAtcSAtZE5PUEFVU0UgLWRCQVRDSCAtc0RFVklDRT1wZGZ3cml0ZSAtZEVtYmVkQWxsRm9udHM9ZmFsc2UgLXNPd25lclBhc3N3b3JkPT8gLXNVc2VyUGFzc3dvcmQ9PyAtZEVuY3J5cHRpb25SPTMgLWRLZXlMZW5ndGg9MTI4IC1zT3V0cHV0RmlsZT0/ID8KNSAwIG9iago8PC9MZW5ndGggNiAwIFIvRmlsdGVyIC9GbGF0ZURlY29kZT4+CnN0cmVhbQowz9/Er1Vm/qr2E9pO3i4Qk0efvsLUlfvFFM/PTu1bsU0YgVzN4kQru2T7dK3yS5xMcHTZ2Czh7eGO7n6mL7ebDtvdmljriUwY15uXRHK0ZW5kc3RyZWFtCmVuZG9iago2IDAgb2JqCjc5CmVuZG9iago0IDAgb2JqCjw8L1R5cGUvUGFnZS9NZWRpYUJveCBbMCAwIDU5NSA4NDJdCi9Sb3RhdGUgMC9QYXJlbnQgMyAwIFIKL1Jlc291cmNlczw8L1Byb2NTZXRbL1BERiAvVGV4dF0KL0ZvbnQgOCAwIFIKPj4KL0NvbnRlbnRzIDUgMCBSCj4+CmVuZG9iagozIDAgb2JqCjw8IC9UeXBlIC9QYWdlcyAvS2lkcyBbCjQgMCBSCl0gL0NvdW50IDEKPj4KZW5kb2JqCjEgMCBvYmoKPDwvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMyAwIFIKL01ldGFkYXRhIDkgMCBSCj4+CmVuZG9iago4IDAgb2JqCjw8L1I3CjcgMCBSPj4KZW5kb2JqCjcgMCBvYmoKPDwvQmFzZUZvbnQvSGVsdmV0aWNhL1R5cGUvRm9udAovU3VidHlwZS9UeXBlMT4+CmVuZG9iago5IDAgb2JqCjw8L1R5cGUvTWV0YWRhdGEKL1N1YnR5cGUvWE1ML0xlbmd0aCAxMTgzPj5zdHJlYW0KPD94cGFja2V0IGJlZ2luPSfvu78nIGlkPSdXNU0wTXBDZWhpSHpyZVN6TlRjemtjOWQnPz4KPD9hZG9iZS14YXAtZmlsdGVycyBlc2M9IkNSTEYiPz4KPHg6eG1wbWV0YSB4bWxuczp4PSdhZG9iZTpuczptZXRhLycgeDp4bXB0az0nWE1QIHRvb2xraXQgMi45LjEtMTMsIGZyYW1ld29yayAxLjYnPgo8cmRmOlJERiB4bWxuczpyZGY9J2h0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMnIHhtbG5zOmlYPSdodHRwOi8vbnMuYWRvYmUuY29tL2lYLzEuMC8nPgo8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0iIiB4bWxuczpwZGY9J2h0dHA6Ly9ucy5hZG9iZS5jb20vcGRmLzEuMy8nIHBkZjpQcm9kdWNlcj0nR1BMIEdob3N0c2NyaXB0IDEwLjAwLjAnLz4KPHJkZjpEZXNjcmlwdGlvbiByZGY6YWJvdXQ9IiIgeG1sbnM6eG1wPSdodHRwOi8vbnMuYWRvYmUuY29tL3hhcC8xLjAvJz48eG1wOk1vZGlmeURhdGU+MjAyNi0xMi0yNVQxNToyNToyNSswNzowMDwveG1wOk1vZGlmeURhdGU+Cjx4bXA6Q3JlYXRlRGF0ZT4yMDI2LTEyLTI1VDE1OjI1OjI1KzA3OjAwPC94bXA6Q3JlYXRlRGF0ZT4KPHhtcDpDcmVhdG9yVG9vbD5Vbmtub3duQXBwbGljYXRpb248L3htcDpDcmVhdG9yVG9vbD48L3JkZjpEZXNjcmlwdGlvbj4KPHJkZjpEZXNjcmlwdGlvbiByZGY6YWJvdXQ9IiIgeG1sbnM6eGFwTU09J2h0dHA6Ly9ucy5hZG9iZS5jb20veGFwLzEuMC9tbS8nIHhhcE1NOkRvY3VtZW50SUQ9J3V1aWQ6NDhhOGFhMmYtMzg1OS0xMWZkLTAwMDAtYjEzMTNhOTc5OTVmJy8+CjxyZGY6RGVzY3JpcHRpb24gcmRmOmFib3V0PSIiIHhtbG5zOmRjPSdodHRwOi8vcHVybC5vcmcvZGMvZWxlbWVudHMvMS4xLycgZGM6Zm9ybWF0PSdhcHBsaWNhdGlvbi9wZGYnPjxkYzp0aXRsZT48cmRmOkFsdD48cmRmOmxpIHhtbDpsYW5nPSd4LWRlZmF1bHQnPlVudGl0bGVkPC9yZGY6bGk+PC9yZGY6QWx0PjwvZGM6dGl0bGU+PC9yZGY6RGVzY3JpcHRpb24+CjwvcmRmOlJERj4KPC94OnhtcG1ldGE+CiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAogICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAKPD94cGFja2V0IGVuZD0ndyc/PgplbmRzdHJlYW0KZW5kb2JqCjIgMCBvYmoKPDwvUHJvZHVjZXIoXDAwM2Q/XDAxM1wzMjZcMjAzXDI2M1wyMTNcMjc0XDAzNlwyNzA6XDM2M1wzNDBcMzA3XDMyMVwyNTI+VVwwMDNcMjYydlwwMjApCi9DcmVhdGlvbkRhdGUoXDAwMFwwMTZBXDAzM1wyNDNcMzM1XDM1NVwzMTJcMzcyWFwzNTJ9XDI1MFwyNDVcMjAxXDMwNFwyNjA+TFwwMjRcMjYyaFwwMDcpCi9Nb2REYXRlKFwwMDBcMDE2QVwwMzNcMjQzXDMzNVwzNTVcMzEyXDM3MlhcMzUyfVwyNTBcMjQ1XDIwMVwzMDRcMjYwPkxcMDI0XDI2MmhcMDA3KT4+ZW5kb2JqCjEwIDAgb2JqCjw8L0ZpbHRlciAvU3RhbmRhcmQgL1YgMiAvTGVuZ3RoIDEyOCAvUiAzIC9QIDQyOTQ5NjcyOTIgL08gKFxytZVMzSNlaedlkGyvZORCmkwg1umW/e+WPptQgPnggykKL1UgKEJBIKBb1KpYz3wfAs3odohcKL9OXk51ikFkAE5W//oBCCk+PgplbmRvYmoKeHJlZgowIDExCjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDU0NCAwMDAwMCBuIAowMDAwMDAxOTYwIDAwMDAwIG4gCjAwMDAwMDA0ODUgMDAwMDAgbiAKMDAwMDAwMDM0NCAwMDAwMCBuIAowMDAwMDAwMTc3IDAwMDAwIG4gCjAwMDAwMDAzMjYgMDAwMDAgbiAKMDAwMDAwMDYzNyAwMDAwMCBuIAowMDAwMDAwNjA4IDAwMDAwIG4gCjAwMDAwMDA3MDEgMDAwMDAgbiAKMDAwMDAwMjIzOSAwMDAwMCBuIAp0cmFpbGVyCjw8IC9TaXplIDExIC9Sb290IDEgMCBSIC9JbmZvIDIgMCBSCi9JRCBbPDQwNTlCNzM2NTZFMUY3NTc4QzgxQzVBQTk2OTIwOEIxPjw0MDU5QjczNjU2RTFGNzU3OEM4MUM1QUE5NjkyMDhCMT5dCi9FbmNyeXB0IDEwIDAgUiA+PgpzdGFydHhyZWYKMjM5MQolJUVPRgo=";

/** A ZIP file. A part given as {size} is that many zeros, which pack to nearly nothing. */
function zipped(parts) {
  const [files, list] = [[], []];
  let at = 0;
  for (const [name, content] of Object.entries(parts)) {
    const plain = content.size ? Buffer.alloc(content.size, 32) : Buffer.from(content);
    const body = deflateRawSync(plain);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50);
    head.writeUInt16LE(8, 8);
    const about = Buffer.alloc(16);
    about.writeUInt32LE(crc32(plain), 4);
    about.writeUInt32LE(body.length, 8);
    about.writeUInt32LE(plain.length, 12);
    about.copy(head, 14, 4, 16);
    head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(8, 10);
    about.copy(entry, 16, 4, 16);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(at, 42);
    files.push(head, Buffer.from(name), body);
    list.push(entry, Buffer.from(name));
    at += 30 + name.length + body.length;
  }
  const index = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...files, index, end]);
}
/** Small Office files, honest ones and others */
function office() {
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const links = (list) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target, outside]) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${outside ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;
  const W = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${R}"`;
  const S = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"`;
  const P = `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${R}"`;
  const line = (text, about = "", more = "") => `<w:p><w:pPr>${about}</w:pPr><w:r>${more}<w:t>${text}</w:t></w:r></w:p>`;
  const item = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';
  const word = (body) => ({
    "_rels/.rels": links([["a", "officeDocument", "word/document.xml"]]),
    "word/document.xml": `<w:document ${W}><w:body>${body}</w:body></w:document>`,
  });
  const slide = (text) => `<p:sld ${P}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="a"/></p:nvSpPr><p:spPr><a:xfrm><a:off x="500000" y="500000"/><a:ext cx="8000000" cy="1000000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="4000"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
  const table = zipped({
    "_rels/.rels": links([["a", "officeDocument", "xl/workbook.xml"]]),
    "xl/workbook.xml": `<workbook ${S}><sheets><sheet name="Stock" sheetId="1" r:id="a"/><sheet name="More" sheetId="2" r:id="b"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": links([["a", "worksheet", "worksheets/one.xml"], ["b", "worksheet", "worksheets/two.xml"], ["c", "sharedStrings", "strings.xml"], ["d", "styles", "styles.xml"]]),
    "xl/strings.xml": `<sst ${S}><si><r><t>Ta</t></r><r><t>pes</t></r></si></sst>`,
    "xl/styles.xml": `<styleSheet ${S}><cellXfs><xf numFmtId="0"/><xf numFmtId="4"/><xf numFmtId="14"/></cellXfs></styleSheet>`,
    "xl/worksheets/one.xml": `<worksheet ${S}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="1"><v>1234.5</v></c><c r="C1" s="2"><v>45356</v></c></row><row r="3"><c r="A3" t="b"><v>1</v></c></row></sheetData></worksheet>`,
    "xl/worksheets/two.xml": `<worksheet ${S}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Second sheet</t></is></c></row></sheetData></worksheet>`,
  });
  const talk = zipped({
    "_rels/.rels": links([["a", "officeDocument", "ppt/presentation.xml"]]),
    "ppt/presentation.xml": `<p:presentation ${P}><p:sldIdLst><p:sldId id="256" r:id="a"/><p:sldId id="257" r:id="b"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": links([["a", "slide", "slides/one.xml"], ["b", "slide", "slides/two.xml"]]),
    "ppt/slides/one.xml": slide("First slide"),
    "ppt/slides/two.xml": slide("Last slide"),
  });
  return {
    "letter.docx": zipped({
      ...word(`${line("Dear reader", '<w:outlineLvl w:val="0"/>')}${line("bold", "", "<w:rPr><w:b/></w:rPr>")}${line("&lt;img src=x onerror=alert(1)&gt;")}<w:p><w:hyperlink r:id="a"><w:r><w:t>our site</w:t></w:r></w:hyperlink><w:hyperlink r:id="b"><w:r><w:t> a trap</w:t></w:r></w:hyperlink></w:p>${line("one", item)}${line("two", item)}<w:p><w:r><w:pict xmlns:v="urn:schemas-microsoft-com:vml"><v:imagedata r:id="c"/></w:pict></w:r></w:p>`),
      "word/_rels/document.xml.rels": links([["a", "hyperlink", "https://example.com/", true], ["b", "hyperlink", "javascript:alert(1)", true], ["c", "image", "https://example.com/spy.png", true], ["d", "numbering", "numbering.xml"]]),
      "word/numbering.xml": `<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    }),
    "table.xlsx": table,
    "talk.pptx": talk,
    "locked.docx": Buffer.from("d0cf11e0a1b11ae1", "hex"),
    "damaged.xlsx": "no table",
    "cut.pptx": talk.subarray(0, talk.length / 2),
    "bomb.docx": zipped({ ...word(""), "word/document.xml": { size: 90e6 } }),
  };
}

/** A photo as an iPhone stores it, and the picture that a camera puts into its RAW file, both 160 by 120 */
const HEIC = "AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAVRtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAAA5waXRtAAAAAAABAAAAImlsb2MAAAAAREAAAQABAAAAAAF4AAEAAAAAAAAAYwAAACNpaW5mAAAAAAABAAAAFWluZmUCAAAAAAEAAGh2YzEAAAAA1GlwcnAAAAC1aXBjbwAAAHZodmNDAQQIAAAAAAAAAAAAHvAA/P36+gAADwMgAAEAF0ABDAH//wQIAAADAJ24AAADAAAeugJAIQABACpCAQEECAAAAwCduAAAAwAAHqAUIHk2W6kkprm4CGgwIAAAAwAgAAADACEiAAEAB0QBwXKwYkAAAAAUaXNwZQAAAAAAAACgAAAAeAAAABNjb2xybmNseAABAA0ABoAAAAAQcGl4aQAAAAADCgoKAAAAF2lwbWEAAAAAAAAAAQABBIECAwQAAABrbWRhdAAAAF8oAa9UamD5How7b/G3e4ru53cXaWi2f2FChzk27AvX/Tok8ec5Zel9yzwDgVebboCtdUenqWpzoircVnN5obqxyDArJM1RtoTUaRY6BgiVzsqd3jwAXgAAAwAADJAUEA==";
const JPEG = "/9j/4AAQSkZJRgABAQAAAAAAAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAB4AKADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAMF/8QAFRABAQAAAAAAAAAAAAAAAAAAABL/xAAYAQEBAQEBAAAAAAAAAAAAAAAAAwQFBv/EABgRAQEBAQEAAAAAAAAAAAAAAAASExEB/9oADAMBAAIRAxEAPwDZopCy3jc3fpeikLLMyl6KQsszKXopCyzMpeikLLMyl6KQsszKXopCyzMpeikLLMyl6KQsszKXopCyzMpGikKKbM0ur0UhRRmdXopCijM6vRSFFGZ1eikKKMzq9FIUUZnV6KQoozOr0UhRRmdXopCijM6vRSFFGZ1Gy0KKbYRpey0KKIKXstCiiCl7LQoogpey0KKIKXstCiiCl7LQoogpey0KKIKXstCiiCl7LQoogpGikKKbM0qXopCijMpeikKKMyl6KQoozKXopCijMpeikKKMyl6KQoozKXopCijMpeikKKMyl6KQoozKRopCim3NKl6KQoozKXopCijMpeikKKMyl6KQoozKXopCijMpeikKKMyl6KQoozKXopCijMpeikKKMykKKRstszR6tRSNlmZ1aikbLMzq1FI2WZnVqKRsszOrUUjZZmdWopGyzM6tRSNlmZ1aikbLMzq1FI2WZnUKKRstszSpaikbLMylqKRsszKWopGyzMpaikbLMylqKRsszKWopGyzMpaikbLMylqKRsszKWopGyzMpCiga58T6UUBPh0ooCfDpRQE+HSigJ8OlFAT4dKKAnw6UUBPh0ooCfDpRQE+HX//2Q==";

const PARTS = ["setup", "finish", "write", "look", "keys", "photos", "print", "music", "video", "act", "account", "git", "split", "labels", "deck", "sets", "machine", "bring", "drop", "idle", "ways", "chapters", "next", "pocket", "narrow", "sizes", "subs", "read", "share", "slides", "mixer", "computer", "safety", "rights", "inbox", "reader"];
const pick = (all) => (all.some((name) => process.argv.includes(name)) ? all.filter((name) => process.argv.includes(name)) : all);
// Two at a time: more would slow each other down until steps time out.
const queue = shareOf(pick(Object.keys(sizes)).flatMap((size) => pick(PARTS).map((part) => [size, part])), ([size, part]) => durations[engine][part]?.[size]);
const worker = async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await walk(...next);
};
let failed = [];
await Promise.all(Array.from({ length: Number(process.env.WORKERS ?? 2) }, worker));
// A slow machine can make one step late. What failed gets one more try, alone, and stands as a warning beside the checks.
// No second try when many fail, or when the page itself threw an error: that is a fault, however seldom it shows.
if (process.env.CI && failed.length > 0 && failed.length <= 3 && !failed.some(([, , broken]) => broken)) {
  const again = failed;
  failed = [];
  for (const [size, part] of again) await walk(size, part);
  for (const one of again) if (!failed.some(([size, part]) => size === one[0] && part === one[1])) console.log(`::warning title=Passed only on the second try::${engine}, ${one[0]} ${one[1]}`);
}
process.exitCode = failed.length ? 1 : 0;
await browser.close();
process.exit();
