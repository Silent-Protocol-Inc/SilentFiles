// Takes the pictures of the README from a folder with made-up files: deno run -A tests/pictures.mjs ../docs/pictures
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { chromium } from "playwright";
import { startServer } from "./server.mjs";

const out = process.argv[2] ?? "../docs/pictures";
await mkdir(out, { recursive: true });
const server = await startServer();

/** A few seconds of a chord, as a WAV file. */
function chord(seconds) {
  const rate = 8000;
  const count = rate * seconds;
  const wav = Buffer.alloc(44 + count);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + count, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(count, 40);
  for (let i = 0; i < count; i++) {
    const level = [220, 277, 330].reduce((sum, pitch) => sum + Math.sin((2 * Math.PI * pitch * i) / rate), 0);
    wav[44 + i] = 128 + 30 * level;
  }
  return wav;
}

const files = {
  "Holiday 2026/plan.md": "# Holiday\n\n- Ferry on the 3rd\n- Hut keys are in the blue tin\n",
  "Invoices/2026-11.csv": "date,item,amount\n2026-11-04,Paper,18.40\n",
  "Music/Rainy window.wav": chord(200),
  "Music/Night bus home.wav": chord(160),
  "Music/Kitchen radio.wav": chord(120),
  "Weather/index.html": `<!doctype html>
<title>Weather</title>
<link rel="stylesheet" href="style.css">
<main>
  <h1>Rain until four</h1>
  <p>Then clear skies. Take the bicycle.</p>
  <button onclick="console.log('Asked again')">Ask again</button>
</main>
<script>console.log("Weather loaded")</script>
`,
  "Weather/style.css": "body { margin: 0; font: 18px system-ui; background: #dfeaf2; color: #17324a }\nmain { padding: 3rem }\nh1 { font-size: 3rem; margin: 0 }\nbutton { padding: .75rem 1.25rem; border: 0; border-radius: 8px; background: #17324a; color: #fff; font: inherit }\n",
  "backup.sh": "#!/bin/sh\nset -eu\ntar -czf \"backup-$(date +%F).tar.gz\" Documents Photos\n",
  "budget.csv": "month,spent\nOctober,412\nNovember,388\n",
  "main.rs": `use std::{env, fs, io};

/// Counts the lines of every file named on the command line.
fn main() -> io::Result<()> {
    let mut total = 0;
    for name in env::args().skip(1) {
        let lines = fs::read_to_string(&name)?.lines().count();
        println!("{lines:>8}  {name}");
        total += lines;
    }
    println!("{total:>8}  together");
    Ok(())
}
`,
  "notes.md": "# Notes\n\nCall the plumber about the tap.\n",
  "server.py": "from http.server import HTTPServer, SimpleHTTPRequestHandler\n\nHTTPServer((\"127.0.0.1\", 8000), SimpleHTTPRequestHandler).serve_forever()\n",
  "settings.json": "{ \"theme\": \"dusk\" }\n",
};
for (const [name, text] of Object.entries(files)) {
  await mkdir(dirname(join(server.folder, name)), { recursive: true });
  await writeFile(join(server.folder, name), text);
}

const browser = await chromium.launch();
const desktop = { viewport: { width: 1440, height: 900 } };
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

async function open(options) {
  const page = await (await browser.newContext({ ...options, reducedMotion: "reduce", baseURL: server.url })).newPage();
  page.on("pageerror", (error) => console.log("ERROR", error.message));
  await page.goto("/");
  await page.getByLabel("Password").waitFor();
  return page;
}
async function enter(page) {
  await page.getByLabel("Password").fill(server.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.locator(".desk").waitFor();
}
async function shoot(page, name) {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: join(out, `${name}.jpg`), type: "jpeg", quality: 86 });
  console.log(name);
}

const page = await open(desktop);
await shoot(page, "sign-in");
await enter(page);
for (const path of ["notes.md", "main.rs", "backup.sh", "budget.csv", "server.py"]) {
  await page.goto(`/browse/${path}`);
  await page.waitForTimeout(500);
}
await page.goto("/");
await page.getByRole("link", { name: "main.rs", exact: true }).first().focus();
await page.evaluate(() => document.activeElement.blur()); // It stays chosen, without the frame of the keyboard.
await shoot(page, "files");
await page.goto("/browse/main.rs");
await page.locator(".cm-content").waitFor();
await shoot(page, "editor");
await page.goto("/browse/Music");
await page.locator("tbody").getByRole("link", { name: "Rainy window.wav" }).click();
await page.waitForTimeout(3000);
await shoot(page, "music");
await page.goto("/browse/Weather/index.html");
await page.waitForTimeout(3000);
await shoot(page, "live-preview");
await page.goto("/settings");
await shoot(page, "settings");

const small = await open(phone);
await shoot(small, "phone-sign-in");
await enter(small);
await shoot(small, "phone-files");

await browser.close();
await server.stop();
process.exit(0);
