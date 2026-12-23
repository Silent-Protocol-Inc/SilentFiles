// Walks through every feature in a real browser. SHOTS=folder saves screenshots.
// Arguments pick sizes and parts, such as "phone account"; without any, everything runs.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as engines from "playwright";
import { startServer } from "./server.mjs";
import { codeNow } from "./codes.mjs";

const engine = process.env.ENGINE ?? "chromium";
const browser = await engines[engine].launch({ executablePath: process.env.CHROMIUM_PATH });

async function walk(name, part) {
  const started = performance.now();
  const options = sizes[name];
  const server = await startServer();
  const { password } = server;
  const url = server.url.replace("127.0.0.1", "localhost"); // Passkeys need a name.
  const context = await browser.newContext({ ...options, baseURL: url });
  const page = await context.newPage();
  page.setDefaultTimeout(process.env.CI ? 10_000 : 5000);
  page.setDefaultNavigationTimeout(20_000);
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    // The preview may ask for an item in the moment it is deleted or renamed.
    const gone = /status of 404/.test(message.text()) && /\/api\/(list|file)\?path=.+\.(sh|png|log|zip)$/.test(message.location().url);
    const expected = gone || /status of (400|401|409)/.test(message.text());
    if (message.type() === "error" && !expected) problems.push(`${message.text()} ${message.location().url}`);
  });
  const folder = `Trip photos & notes ${name}`;
  const photo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const upload = (name, mimeType, buffer) => page.locator("input[type=file]").setInputFiles({ name, mimeType, buffer });
  const shot = (step) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}-${step}.png` });
  const press = (label, scope = page) => scope.getByRole("button", { name: label, exact: true }).click();
  const link = (label) => page.locator("tbody").getByRole("link", { name: label, exact: true });
  const dialog = page.getByRole("dialog");
  const menu = async (item, action) => {
    await press(`Actions for ${item}`);
    await page.locator(".menu").getByRole("button", { name: action }).first().click();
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

  const parts = {
    async write() {
      await press("Sign out");
      await page.getByLabel("Password").fill("wrong password");
      await press("Sign in");
      await page.getByText("That password isn't right").waitFor();
      await fits("sign-in");
      await page.getByLabel("Password").fill(password);
      await press("Sign in");
      await page.getByRole("heading", { name: "Files", exact: true }).waitFor();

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
      await page.getByText(/^1\d\d B, changed/).waitFor();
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
      assert.equal(await zoom(), 100);
      await press("Zoom in", dialog);
      assert.equal(await zoom(), 140);
      const stage = await dialog.locator(".stage").boundingBox();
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
      await press("Close", dialog);
      await dialog.waitFor({ state: "detached" });
      await page.goto(`/browse/${encodeURIComponent(folder)}/photo.png`);
      await press("Zoom photo.png");
      await press("Close", dialog);
      await page.goBack();
      await link("server.log").click();
      await page.getByText("can't be shown here").waitFor();
      await page.goBack();
    },

    async look() {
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
      for (const theme of ["Daylight", "Rental night", "Night bus", "Amber"]) {
        await page.getByRole("radio", { name: theme }).check();
        await fits(`theme-${theme}`);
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

    async act() {
      // Select by pressing rows, copy, pack, unpack, delete from the keyboard
      await press("Select");
      await link("backup.sh").click();
      await link("photo.png").click();
      await page.getByText("2 selected").waitFor();
      await fits("selecting");
      await press("Copy", page.locator(".chosen"));
      await press("Copy here", dialog);
      await link("photo (3).png").waitFor();
      await link("backup (3).sh").waitFor();
      await page.keyboard.press("Escape");
      const row = (label) => page.locator("tbody tr", { has: page.getByRole("link", { name: label, exact: true }) });
      await row("backup (3).sh").click({ button: "right" });
      await fits("menu");
      await press("Compress…", page.locator(".menu"));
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
      await press("Download this folder");
      await dialog.getByRole("combobox", { name: "Archive" }).selectOption("7Z, very small");
      await dialog.getByRole("switch", { name: "Include subfolders" }).uncheck();
      await fits("download");
      assert.equal(await saved(() => press("Download", dialog)), `${folder}.7z`);
      await page.locator("h1").focus();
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
      await page.getByLabel("Select photo (2).png").check();
      await page.getByLabel("Select old.log").check();
      await fits("selected");
      await press("Move", page.locator(".chosen"));
      await press("Files", dialog);
      await dialog.getByRole("button", { name: folder }).waitFor();
      await press("Move here", dialog);
      await page.getByText("Moved to Files").waitFor();
      await link("old.log").waitFor({ state: "detached" });
      await trash("photo.png");
      await press("Undo");
      await link("photo.png").waitFor();
      await fits("folder");
      await page.locator(".above").getByRole("link", { name: "Files" }).click();
      await link("old.log").waitFor();
      await page.getByRole("searchbox").fill("BACKUP");
      await link(`${folder}/backup.sh`).waitFor();
      await fits("search");
      await page.getByRole("searchbox").fill("");
      await page.getByLabel("Select everything").check();
      await press("Delete", page.locator(".chosen"));
      await fits("delete");
      await press("Move to trash", dialog);
      await page.getByText("Nothing here yet").waitFor();
      await page.getByRole("link", { name: "Trash" }).click();
      await link("old.log").waitFor();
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
      await page.getByRole("link", { name: "Settings" }).click();
      await page.getByText("On. 9 recovery codes left.").waitFor();
      if (engine === "chromium") {
        await press("Sign out", page.locator("#account"));
        await press("Use a passkey");
      }
      await page.getByRole("link", { name: "Settings" }).click();
      await page.getByRole("link", { name: "Access log" }).click();
      await page.getByText(engine === "chromium" ? "Signed in with passkey" : "Signed in with code").waitFor();
      await page.getByText("Tried to sign in with a wrong code").waitFor();
      await page.getByText("This computer").first().waitFor();
      await fits("access-log");
      await press("Refused");
      assert.equal(await page.getByText("Signed in with passkey").count(), 0);

      await press("Sign out");
      await page.getByLabel("Password").waitFor();
      assert.equal((await page.request.get("/api/list")).status(), 401);
    },
  };

  async function steps() {
    await page.goto("/");
    await page.getByLabel("Password").fill(password);
    await press("Sign in");
    await page.getByRole("heading", { name: "Files", exact: true }).waitFor();
    if (part === "look" || part === "act") {
      await fillFolder();
      await page.goto(`/browse/${encodeURIComponent(folder)}`);
      await link("backup.sh").waitFor();
    }
    await parts[part]();
    assert.deepEqual(problems, []);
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
  }

  try {
    await steps();
  } catch (error) {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${part}-FAILED.png` });
    const line = /e2e\.mjs:(\d+)/.exec(error.stack.replace(/.*at (press|link|menu|fits).*/g, ""))?.[1];
    console.error(`${name} ${part}, line ${line}: ${error.message}\n${problems.join("\n")}`);
    process.exitCode = 1;
    return server.stop();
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
const PARTS = ["write", "look", "act", "account", "git"];
const pick = (all) => (all.some((name) => process.argv.includes(name)) ? all.filter((name) => process.argv.includes(name)) : all);
// Two at a time: more would slow each other down until steps time out.
const queue = pick(Object.keys(sizes)).flatMap((size) => pick(PARTS).map((part) => [size, part]));
const worker = async () => {
  for (let next = queue.shift(); next; next = queue.shift()) await walk(...next);
};
await Promise.all(Array.from({ length: Number(process.env.WORKERS ?? 2) }, worker));
await browser.close();
process.exit();
