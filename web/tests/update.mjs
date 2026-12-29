// The whole way of an update: a server that offers the next version, a download that was changed, and the real one, after
// which the program has to come back by itself. The next version is this program with another number in it.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { arch, tmpdir } from "node:os";
import { join } from "node:path";
import * as playwright from "playwright";
import { built, password, startServer } from "./server.mjs";

const [now, next] = [execFileSync(built, ["--version"], { encoding: "utf8" }).trim().split(" ")[1], "9.9.9"];
assert.equal(now.length, next.length, "the numbers have to be equally long to be exchanged in the program");
const place = await mkdtemp(join(tmpdir(), "silentfiles-update-"));
const program = join(place, "bin", "silentfiles");
await mkdir(join(place, "bin"));
await copyFile(built, program);

const bytes = await readFile(built);
for (let at = 0; (at = bytes.indexOf(now, at)) >= 0; at += next.length) bytes.write(next, at);
await writeFile(join(place, "silentfiles"), bytes);
await chmod(join(place, "silentfiles"), 0o755);
const name = `silentfiles-${arch() === "arm64" ? "aarch64" : "x86_64"}-unknown-linux-musl.tar.gz`;
execFileSync("tar", ["-czf", join(place, name), "-C", place, "silentfiles"]);
const packed = await readFile(join(place, name));

let honest = false;
const releases = createServer((request, response) => {
  const base = `http://${request.headers.host}`;
  if (request.url === "/latest") {
    const asset = (name, size) => ({ name, size, browser_download_url: `${base}/${name}` });
    return response.end(JSON.stringify({ tag_name: `v${next}`, html_url: "https://example.org/", body: "- Tapes rewind faster.\n- <b>No markup</b> runs here.", published_at: "2027-01-02T03:04:05Z", assets: [asset(name, packed.length), asset("SHA256SUMS", 100)] }));
  }
  if (request.url === "/SHA256SUMS") return response.end(`${createHash("sha256").update(packed).digest("hex")}  ${name}\n`);
  response.end(honest ? packed : Buffer.concat([packed, Buffer.from("!")]));
});
await new Promise((done) => releases.listen(0, "127.0.0.1", done));

const port = 20_000 + Math.floor(Math.random() * 20_000);
const env = { SILENTFILES_UPDATES: `http://127.0.0.1:${releases.address().port}/latest`, SILENTFILES_ADDR: `127.0.0.1:${port}` };
const server = await startServer({ program, env });
const browser = await playwright[process.env.ENGINE ?? "chromium"].launch();
try {
  for (const [size, options] of [["small", { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: process.env.ENGINE !== "firefox" }], ["desktop", { viewport: { width: 1440, height: 900 } }]]) {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(12_000);
    const problems = [];
    page.on("pageerror", (error) => problems.push(error.message));
    const shot = async (step) => {
      await page.waitForTimeout(300);
      const wide = await page.evaluate(() => [...document.querySelectorAll(".sheet, dialog")].some((node) => node.scrollWidth > node.clientWidth));
      assert.ok(!wide, `${step} is wider than the ${size} screen`);
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${size}-about-${step}.png` });
    };
    await page.goto(`${server.url}/about`);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.keyboard.press("Enter");
    await page.locator(".rating").getByText(now, { exact: true }).waitFor();
    await page.waitForTimeout(3200); // The way in through the television
    await shot("plate");
    await page.getByRole("button", { name: "Check for updates" }).click();
    await page.getByRole("heading", { name: `SilentFiles ${next} is here` }).waitFor();
    await page.getByText("<b>No markup</b>").waitFor();
    await page.locator(".news").scrollIntoViewIfNeeded();
    await shot("news");
    const install = async () => {
      await page.getByRole("button", { name: "Update now" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Update now" }).click();
    };
    const before = createHash("sha256").update(await readFile(program)).digest("hex");
    honest = false;
    await install();
    await page.locator(".news .error").getByText("its checksum is wrong").waitFor();
    assert.equal(createHash("sha256").update(await readFile(program)).digest("hex"), before, "a changed download was installed");
    if (size === "desktop") {
      honest = true;
      // The worst moment: the restart cuts off the request that asks how it goes.
      await page.route("**/api/activity?id=*", async (route) => {
        await new Promise((later) => setTimeout(later, 6000));
        await route.abort().catch(() => {});
      });
      const { pid } = server;
      await install();
      await page.locator(".rating").getByText(next, { exact: true }).waitFor({ timeout: 25_000 }).catch(async (problem) => {
        const answer = await fetch(`${server.url}/`).then((one) => one.status, (cause) => String(cause.cause ?? cause));
        throw new Error(`The page says "${await page.locator(".news").innerText()}", SilentFiles answers ${answer}. ${problem.message}`);
      });
      await shot("updated");
      assert.equal(server.pid, pid);
      assert.equal(execFileSync(program, ["--version"], { encoding: "utf8" }).trim(), `silentfiles ${next}`);
      assert.equal(execFileSync(join(place, "bin", "silentfiles.previous"), ["--version"], { encoding: "utf8" }).trim(), `silentfiles ${now}`);
      await page.getByRole("button", { name: "Check for updates" }).click();
      await page.getByText(`SilentFiles ${next} is the newest version.`).waitFor();
    }
    assert.deepEqual(problems, []);
    await page.close();
    console.log(`${size} update: ok`);
  }
} finally {
  await browser.close();
  await server.stop();
  releases.close();
  await rm(place, { recursive: true, force: true });
}
process.exit(0);
