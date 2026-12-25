// Watches every kind of movement frame by frame: nothing may block the page while it moves, nothing may jump, and only
// properties that a graphics chip moves by itself may be animated.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { startServer } from "./server.mjs";

const BLOCKED = 50; // Milliseconds. Longer than this and a press waits.
const JUMP = 0.02;
// Without a graphics card the television is drawn by the processor and its picture is copied back, and the page waits for
// that. It is measured apart, so it never hides work of the page itself.
const COPIED = 250;
/** The first pictures of a film are also unpacked by the processor there. */
const limitOf = (step) => (step === "inserting a video" ? 100 : BLOCKED);
const FREE = /^(transform|translate|rotate|scale|opacity|filter|display|visibility|overlay|offset|computedOffset|easing|composite)$/;
// Small things that are cheap to paint, and the browser's own page change.
const KNOWN = [/^INPUT .*backgroundColor/, /^HTML ::view-transition/];

const server = await startServer();
await mkdir(`${server.folder}/shop/tapes`, { recursive: true });
await Promise.all(Array.from({ length: 300 }, (_, i) => writeFile(`${server.folder}/shop/tape ${i}.py`, "print(1)\n".repeat(50))));
await writeFile(`${server.folder}/shop/main.rs`, 'fn main() {\n    println!("open");\n}\n'.repeat(200));
await copyFile(new URL("media/clip.webm", import.meta.url), `${server.folder}/shop/ab.webm`);
// A minute long, because the player leaves after the last song.
const tone = await readFile(new URL("media/tone.wav", import.meta.url));
const song = Buffer.concat([tone.subarray(0, 44), ...Array(12).fill(tone.subarray(44))]);
song.writeUInt32LE(song.length - 8, 4);
song.writeUInt32LE(song.length - 44, 40);
for (const side of ["aa.wav", "ab.wav"]) await writeFile(`${server.folder}/shop/${side}`, song);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const canvas = await browser.newPage({ viewport: { width: 2400, height: 1600 } });
await canvas.setContent('<body style="background: conic-gradient(teal, tan, navy, teal)">');
for (const side of ["ac.jpg", "ad.jpg"]) await writeFile(`${server.folder}/shop/${side}`, await canvas.screenshot({ type: "jpeg" }));
await canvas.close();
/** The longest time the page itself was at work without a break, and the longest it waited for the picture of the television. */
function longest(events) {
  const whole = events.filter(({ ph, dur }) => ph === "X" && dur);
  const isMain = new Set(events.filter(({ name, args }) => name === "thread_name" && args.name === "CrRendererMain").map(({ pid, tid }) => `${pid} ${tid}`));
  const copies = whole.filter(({ name }) => name === "GLES2::ReadPixels");
  let [own, copied] = [0, 0];
  for (const task of whole) {
    if (task.name !== "RunTask" || task.dur < BLOCKED * 1000 || !isMain.has(`${task.pid} ${task.tid}`)) continue;
    const inside = copies.filter(({ pid, tid, ts, dur }) => pid === task.pid && tid === task.tid && ts >= task.ts && ts + dur <= task.ts + task.dur);
    const waited = inside.reduce((sum, { dur }) => sum + dur, 0);
    own = Math.max(own, (task.dur - waited) / 1000);
    copied = Math.max(copied, waited / 1000);
  }
  return { own, copied };
}

/** Walks through every step and returns those that were not smooth. */
async function pass() {
  const failed = new Set();
  for (const [name, viewport] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
    const context = await browser.newContext({ viewport, hasTouch: name === "phone" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => {
      window.watch = () => {
        const seen = { frames: [], blocked: 0, jump: 0, from: "", props: new Set() };
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.entryType === "longtask") seen.blocked = Math.max(seen.blocked, entry.duration);
            // The cassette flies over the page above the player, so the box around both grows. The words of the display
            // change with the item. Neither moves anything on the page.
            else if (!entry.sources.every(({ node }) => node?.closest?.("#uploads, .readout"))) {
              seen.jump += entry.value;
              seen.from = entry.sources.map(({ node, previousRect: was, currentRect: is }) => `${node?.className || node?.nodeName} ${was.x},${was.y} ${was.width}x${was.height} to ${is.x},${is.y} ${is.width}x${is.height}`).join("; ");
            }
          }
        });
        observer.observe({ type: "longtask" });
        observer.observe({ type: "layout-shift" });
        let last = performance.now();
        let on = true;
        const known = new WeakSet();
        const frame = (now) => {
          seen.frames.push(now - last);
          last = now;
          for (const { effect } of document.getAnimations()) {
            if (known.has(effect)) continue; // Reading long movements again and again would itself cost frames.
            known.add(effect);
            for (const step of effect.getKeyframes())
              for (const prop of Object.keys(step)) seen.props.add(`${effect.target.nodeName} ${effect.pseudoElement ?? effect.target.className} ${prop}`);
          }
          if (on) requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
        return () => {
          on = false;
          observer.disconnect();
          return { ...seen, props: [...seen.props] };
        };
      };
    });
    await page.goto(server.url);
    await page.getByLabel("Password").first().fill(server.password);
    const link = (label) => page.locator("tbody").getByRole("link", { name: label, exact: true });
    const switched = () => page.waitForFunction(() => !document.documentElement.hasAttribute("data-diving"));
    const menu = page.locator(".menu");
    const player = page.getByRole("group", { name: "Cassette player" });
    const steps = {
      "signing in": async () => {
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        await link("shop").waitFor();
        await switched();
      },
      "opening the search": async () => {
        const [first, ...rest] = await page.evaluate(async () => {
          const top = () => document.querySelector(".sheet .rows").getBoundingClientRect().top;
          const tops = [top()];
          document.querySelector("[role=searchbox], input[type=search]").focus();
          for (const end = performance.now() + 400; performance.now() < end; ) await new Promise(requestAnimationFrame), tops.push(top());
          return tops;
        });
        const way = rest.at(-1) - first;
        const widest = Math.max(...rest.map((top, i) => Math.abs(top - (rest[i - 1] ?? first))));
        assert.ok(way > 20 && widest < way / 2, `the list glides down: ${way} px, at most ${widest} px in one picture`);
      },
      "searching": async () => {
        await page.getByRole("searchbox").pressSequentially("aa", { delay: 90 });
        await page.locator(".finder[data-state=found]").waitFor();
      },
      "ending a search": async () => page.getByRole("searchbox").fill(""),
      "opening a folder": async () => (await link("shop").click(), await link("main.rs").waitFor()),
      "sorting": async () => {
        for (let turn = 0; turn < 2; turn++) await page.getByRole("button", { name: /^Size/ }).first().click();
      },
      "opening a menu": async () => page.getByRole("button", { name: "Actions for main.rs" }).click(),
      "opening a dialog": async () => menu.getByRole("button", { name: "Copy" }).first().click(),
      "closing a dialog": async () => page.getByRole("button", { name: "Cancel" }).click(),
      "opening a file": async () => (await link("main.rs").click(), await page.locator(".cm-content").waitFor(), await page.locator(".flight").waitFor({ state: "detached" })),
      "going back": async () => (await page.goBack(), await link("main.rs").waitFor(), await page.locator(".flight").waitFor({ state: "detached" })),
      ...(name === "desktop" && {
        "pointing at rows": async () => {
          for (const row of (await page.locator("tbody tr").all()).slice(0, 8)) await row.hover();
        },
        "pulling a cassette": async () => page.locator(".tape").first().hover(),
        "a larger television": async () => (await page.locator(".set-key").click(), await page.waitForTimeout(500)),
        "a smaller television": async () => (await page.locator(".set-key").click(), await page.waitForTimeout(500)),
      }),
      "copying": async () => {
        await page.getByRole("button", { name: "Actions for main.rs" }).click();
        await menu.getByRole("button", { name: "Copy" }).first().click();
        await page.getByRole("button", { name: "Copy here" }).click();
        await page.locator(".winder").waitFor();
      },
      "selecting": async () => {
        await page.getByRole("button", { name: "Select", exact: true }).click();
        for (const file of ["aa.wav", "ab.wav", "main.rs"]) await link(file).click();
        await page.locator(".chosen").getByText("3 selected").waitFor();
      },
      "putting them back": async () => page.getByRole("button", { name: "Select", exact: true }).click(),
      "uploading": async () => {
        // From the disk: handing the bytes over through the browser's test door would itself block the page.
        const file = `${server.outside}/ac ${name} ${Date.now()}.txt`;
        await writeFile(file, "a line\n".repeat(1000));
        await page.locator("input[type=file]:not([webkitdirectory])").setInputFiles(file);
        await page.locator(".handed").waitFor();
        await page.locator(".handed").waitFor({ state: "detached" });
      },
      "starting music": async () => (await link("aa.wav").click(), await player.getByRole("button", { name: "Pause" }).waitFor()),
      "changing cassettes": async () => (await player.getByRole("button", { name: "Next" }).click(), await page.waitForTimeout(700), await player.getByRole("button", { name: "Pause" }).waitFor()),
      "putting the player aside": async () => page.getByRole("button", { name: "Put on the keychain" }).click(),
      "swinging the charm": async () => {
        const { x, y, width, height } = await page.getByRole("button", { name: /^Show the player/ }).boundingBox();
        await page.mouse.move(x + width / 2, y + height * 0.75);
        await page.mouse.down();
        for (let i = 1; i <= 12; i++) await page.mouse.move(x + width / 2 - i * 4, y + height * 0.75);
        await page.mouse.up();
      },
      "pulling the keychain": async () => page.getByRole("button", { name: /^Show the player/ }).click(),
      "the cassette going home": async () => (await player.getByRole("slider", { name: "Position" }).evaluate((node) => ((node.value = node.max - 0.05), node.dispatchEvent(new Event("change")))), await player.waitFor({ state: "detached" })),
      "starting music again": async () => (await link("aa.wav").click(), await player.getByRole("button", { name: "Pause" }).waitFor()),
      "closing the player": async () => player.getByRole("button", { name: "Eject the cassette" }).click(),
      "inserting a video": async () => (await link("ab.webm").click(), await page.waitForFunction(() => document.querySelector(".cinema video")?.currentTime > 0.2)),
      "ejecting it": async () => (await page.getByRole("button", { name: "Eject" }).click(), await page.locator(".cinema").waitFor({ state: "detached" }), await page.locator(".carried").waitFor({ state: "detached" })),
      "inserting a slide": async () => (await link("ac.jpg").click(), await page.locator(".darkroom[data-lamp=on]:not([data-scene])").waitFor()),
      "the next slide": async () => (await page.getByRole("button", { name: "Next picture" }).click(), await page.waitForTimeout(700)),
      "through the glass": async () => (await page.keyboard.press("f"), await page.waitForTimeout(700)),
      "back to the viewer": async () => (await page.keyboard.press("f"), await page.waitForTimeout(700)),
      "ejecting a slide": async () => (await page.getByRole("button", { name: "Eject" }).click(), await page.locator(".darkroom").waitFor({ state: "detached" })),
      "opening settings": async () => page.getByRole("link", { name: "Settings", exact: true }).click(),
      "changing the theme": async () => page.getByRole("radio", { name: "Daylight" }).check(),
      "going home": async () => (await page.locator(".home:visible, .brand:visible").first().click(), await link("shop").waitFor()),
      "signing out": async () => {
        if (name === "phone") await page.getByRole("link", { name: "Settings", exact: true }).first().click();
        await (name === "phone" ? page.locator("#account") : page).getByRole("button", { name: "Sign out", exact: true }).click();
        await page.getByLabel("Password").waitFor();
        await switched();
      },
    };
    const tools = await context.newCDPSession(page);
    let events = [];
    tools.on("Tracing.dataCollected", ({ value }) => events.push(...value));
    for (const [step, act] of Object.entries(steps)) {
      events = [];
      await tools.send("Tracing.start", { traceConfig: { includedCategories: ["disabled-by-default-devtools.timeline", "gpu"] } });
      const stop = await page.evaluateHandle(() => window.watch());
      await act();
      await page.waitForTimeout(450);
      const { frames, blocked, jump, from, props } = await stop.evaluate((end) => end());
      const traced = new Promise((done) => tools.once("Tracing.tracingComplete", done));
      await tools.send("Tracing.end");
      await traced;
      const { own, copied } = longest(events);
      assert.ok(blocked < 80 || own + copied > 50, "the trace misses what the page noticed");
      const slow = props.filter((prop) => !FREE.test(prop.split(" ").at(-1)) && !KNOWN.some((known) => known.test(prop)));
      const worst = Math.max(...frames.slice(1));
      const problems = [own > limitOf(step) && `blocked for ${Math.round(own)} ms`, copied > COPIED && `waited ${Math.round(copied)} ms for the television`, // Changing the television moves the files on purpose, and a view transition carries them there. Opening the
        // search moves them too, which its step follows picture by picture. The way through the
        // glass ends in another layout with the picture in the same place, which the part `slides` of e2e.mjs measures.
        jump > JUMP && !/television$|^opening the search|^through the glass|^back to the viewer/.test(step) && `jumped by ${jump.toFixed(3)} (${from})`, slow.length && `paints ${slow.join(", ")}`].filter(Boolean);
      if (problems.length) failed.add(`${name} ${step}`);
      console.log(`${name.padEnd(8)}${step.padEnd(20)}${String(frames.length).padStart(4)} frames, slowest ${String(Math.round(worst)).padStart(3)} ms  ${problems.join("; ") || "ok"}`);
    }
    await context.close();
  }
  return failed;
}
let failed;
try {
  failed = await pass();
  // Another program on the computer can take a moment away, and on a rented server the neighbours do. That only ever
  // adds time, so a fault of ours is there every time.
  for (let more = 2; failed.size && more; more--) {
    console.log("again");
    failed = failed.intersection(await pass());
  }
} finally {
  await browser.close();
  await server.stop();
}
assert.deepEqual([...failed], [], "Some movements are not smooth.");
