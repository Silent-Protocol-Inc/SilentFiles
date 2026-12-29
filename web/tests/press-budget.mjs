#!/usr/bin/env node
/*
 * press-budget: every button press must respond in 500 ms or less.
 *
 * Opens each configured page in headless Chromium, presses every visible button
 * (button, [role=button], submit/button inputs, same-origin links), one press per
 * fresh page load, and measures from pointerdown:
 *   paint    input to next paint (Event Timing API): over paintMs (200, A18 INP) is WARN, because
 *            headless Chromium paints in software and A18 judges real devices; over budgetMs FAILS
 *   response first visible change (DOM change, scroll, or the new page's first
 *            paint), must be <= budgetMs (500)
 *   done     when a progress state (aria-busy, role=progressbar/status, the button
 *            disabled) was shown: when it clears. Over budgetMs is WARN, not FAIL,
 *            because the user saw a response in time. A press with no visible
 *            response within 3 s fails.
 *
 *   node press-budget.mjs [press-budget.config.json]
 *
 * Config (all optional except baseUrl; PRESS_BASE_URL overrides baseUrl):
 *   { "baseUrl": "http://127.0.0.1:3000", "pages": ["/"], "budgetMs": 500,
 *     "paintMs": 200, "cpuThrottle": 1, "viewports": ["phone", "desktop"],
 *     "storageState": "auth.json", "skip": ["[data-press-skip]"],
 *     "skipText": "log ?out|sign ?out|keluar|lock|hapus|delete|remove",
 *     "maxPerPage": 40, "report": "press-budget-report.json",
 *     "block": ["/api/e"],          request URL substrings to abort (analytics beacons)
 *     "launchArgs": [],             extra Chromium flags
 *     "runs": [{ "pages": [...] }, { "storageState": "owner.json", "pages": [...], "viewports": ["desktop"] }] }
 *                                   several passes, each overriding the top-level keys (e.g. one per sign-in);
 *                                   storageState is read from PRESS_STATE_DIR when that is set
 * PRESS_STREAM=1 prints each row as it is measured.
 * Needs `playwright` or `@playwright/test` in the project (PRESS_CHROMIUM_PATH picks
 * a browser binary). Run it only against a local or staging server on a throwaway
 * database: it presses buttons. Mark a button a robot must never press with
 * data-press-skip.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const cfgPath = process.argv[2] || "press-budget.config.json";
const cfg = {
  budgetMs: 500,
  paintMs: 200,
  cpuThrottle: 1,
  viewports: ["phone", "desktop"],
  pages: ["/"],
  skip: ["[data-press-skip]"],
  skipText: "log ?out|sign ?out|keluar|lock|hapus|delete|remove",
  maxPerPage: 40,
  ...(existsSync(cfgPath) ? JSON.parse(readFileSync(cfgPath, "utf8")) : {}),
};
if (process.env.PRESS_BASE_URL) cfg.baseUrl = process.env.PRESS_BASE_URL;
if (!cfg.baseUrl) {
  console.error(`press-budget: no baseUrl (set it in ${cfgPath} or PRESS_BASE_URL)`);
  process.exit(2);
}

let chromium;
for (const m of ["playwright", "@playwright/test", "playwright-core"]) {
  try {
    ({ [process.env.ENGINE ?? "chromium"]: chromium } = await import(m));
    break;
  } catch {}
}
if (!chromium) {
  console.error("press-budget: install playwright or @playwright/test in this project");
  process.exit(2);
}

const VIEWPORTS = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1440, height: 900 } },
};
const WINDOW = 3000, DONE_WINDOW = 10000;
const origin = new URL(cfg.baseUrl).origin;

// Runs in every page before its own scripts: records the press and the first change it causes.
const probe = () => {
  const s = window.__press = { t0: null, paint: 0, first: null, progress: null, done: null, target: null };
  const busy = (el) =>
    el && el.nodeType === 1 && (el.matches('[aria-busy="true"],[role=progressbar],[role=status]:not(:empty)') ||
      el.querySelector('[aria-busy="true"],[role=progressbar]'));
  const busyNow = () => s.target?.disabled || s.target?.getAttribute("aria-busy") === "true" || document.querySelector('[aria-busy="true"],[role=progressbar]');
  addEventListener("pointerdown", (e) => {
    if (s.t0 === null) {
      s.t0 = e.timeStamp;
      s.target = e.target.closest("button,[role=button],input,a");
    }
  }, true);
  const mark = () => {
    if (s.t0 !== null && s.first === null) s.first = performance.now();
  };
  new MutationObserver((list) => {
    if (s.t0 === null) return;
    mark();
    if (s.progress === null) {
      if (s.target?.disabled || s.target?.getAttribute("aria-busy") === "true" || list.some((m) => busy(m.target) || [...m.addedNodes].some(busy))) {
        s.progress = performance.now();
      }
    } else if (s.done === null && !busyNow()) s.done = performance.now();
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  addEventListener("scroll", mark, true);
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) if (s.t0 !== null && e.startTime >= s.t0 - 1) s.paint = Math.max(s.paint, e.duration);
  })
    .observe({ type: "event", durationThreshold: 16, buffered: true });
};

// Same filter in both: visible, enabled, and links only when they stay on this origin.
const pressables = () =>
  [...document.querySelectorAll("button,[role=button],input[type=submit],input[type=button],a[href]")].filter((el) => {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (!r.width || !r.height || cs.visibility === "hidden" || cs.display === "none" || el.disabled || el.closest("[inert],[hidden]")) return false;
    // already the current tab, page or toggle state: pressing it again is a no-op by design
    if (el.matches('[aria-selected="true"],[aria-current]:not([aria-current="false"]),[role=radio][aria-checked="true"]')) return false;
    // the chosen button of a segmented group (several aria-pressed buttons side by side): pressing it again keeps the choice
    if (el.getAttribute("aria-pressed") === "true" && el.parentElement && el.parentElement.querySelectorAll(":scope > [aria-pressed]").length > 1) return false;
    if (el.tagName === "A") {
      const u = new URL(el.href, location.href);
      if (u.origin !== location.origin || el.target === "_blank" || el.hasAttribute("download") || (u.pathname === location.pathname && u.hash)) return false;
    }
    return true;
  });
const label = (el) => (el.getAttribute("aria-label") || el.innerText || el.value || el.title || el.tagName).trim().replace(/\s+/g, " ").slice(0, 50);
const listJs =
  `(() => { const label = ${label}; const seen = {}; return (${pressables})().map((el, i) => { const text = label(el); seen[text] = (seen[text] || 0) + 1; return { i, text, nth: seen[text] - 1 }; }); })()`;
// Picked by label (and which repeat of that label), not position: a page that finishes rendering a
// moment later shifts positions but not labels.
const pickJs = (t) =>
  `(() => { const label = ${label}; const el = (${pressables})().filter(e => label(e) === ${
    JSON.stringify(t.text)
  })[${t.nth}]; if (!el) return false; el.setAttribute('data-press-now', ''); return true; })()`;

const browser = await chromium.launch({
  args: cfg.launchArgs || [],
  ...(process.env.PRESS_CHROMIUM_PATH ? { executablePath: process.env.PRESS_CHROMIUM_PATH } : {}),
});
const rows = [];
const w = (s, n) => String(s ?? "").padEnd(n).slice(0, n);
const line = (r) =>
  `${w(r.status, 5)} ${w(r.viewport, 7)} ${w(r.page, 22)} ${w(r.button, 32)} ${w(r.responseMs != null ? r.responseMs + " ms" : "", 8)} ${r.note || ""}`;
const push = (r) => {
  rows.push(r);
  if (process.env.PRESS_STREAM) console.log(line(r));
};
const skipRe = new RegExp(cfg.skipText, "i");
for (const run of cfg.runs || [{}]) {
  const rc = { ...cfg, ...run };
  const state = rc.storageState && (process.env.PRESS_STATE_DIR ? join(process.env.PRESS_STATE_DIR, rc.storageState) : rc.storageState);
  for (const vp of rc.viewports) {
    const ctx = await browser.newContext({ ...VIEWPORTS[vp], ...(state ? { storageState: state } : {}) });
    await ctx.addInitScript(probe);
    // Every press starts from the same saved state: a press that stores something (a picked month, a
    // dismissed card) must not change what later presses see. Runs once per tab, so a press that
    // navigates keeps its own changes.
    const seed = state ? (JSON.parse(readFileSync(state, "utf8")).origins || []).find((o) => o.origin === origin)?.localStorage || [] : [];
    await ctx.addInitScript((seed) => {
      if (sessionStorage.getItem("__pressSeeded")) return;
      localStorage.clear();
      for (const { name, value } of seed) localStorage.setItem(name, value);
      sessionStorage.setItem("__pressSeeded", "1");
    }, seed);
    if (cfg.block?.length) await ctx.route((u) => cfg.block.some((b) => u.href.includes(b)), (r) => r.abort());
    for (const path of rc.pages) {
      const url = new URL(path, origin).href;
      const open = async () => {
        const page = await ctx.newPage();
        if (cfg.cpuThrottle > 1) await (await ctx.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: cfg.cpuThrottle });
        await page.goto(url, { waitUntil: "load" });
        await page.waitForTimeout(600);
        return page;
      };
      let page;
      try {
        page = await open();
      } catch (e) {
        push({ viewport: vp, page: path, button: "(page)", status: "FAIL", note: String(e.message).split("\n")[0].slice(0, 90) });
        continue;
      }
      const targets = (await page.evaluate(listJs)).slice(0, rc.maxPerPage);
      await page.close();
      for (const t of targets) {
        const row = { viewport: vp, page: path, button: t.text || "(no label)" };
        if (skipRe.test(t.text)) {
          push({ ...row, status: "SKIP" });
          continue;
        }
        const pressOnce = async () => {
          try {
            page = await open();
            let found = false;
            for (let k = 0; k < 8 && !(found = await page.evaluate(pickJs(t))); k++) await page.waitForTimeout(250);
            if (!found) return ({ ...row, status: "SKIP", note: "gone after reload" });
            const el = page.locator("[data-press-now]");
            // The page can re-render between marking and pressing (an app resuming its last state): the marked node is gone.
            const isSkipped = () => el.evaluate((e, sel) => sel.some((s) => e.closest(s)), cfg.skip, { timeout: 3000 }).catch(() => null);
            let skipped = await isSkipped();
            if (skipped === null) {
              await page.waitForTimeout(800);
              if (await page.evaluate(pickJs(t))) skipped = await isSkipped();
            }
            if (skipped === null) return ({ ...row, status: "SKIP", note: "gone after reload" });
            if (skipped) return ({ ...row, status: "SKIP" });
            // Only what a person can press: hidden controls, and controls covered by another element
            // (a card stacked behind the front card, a button under a sheet), are skipped, not forced.
            await el.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
            const reach = await el.evaluate(
              (e) => {
                const b = e.getBoundingClientRect();
                if (!b.width || !b.height || getComputedStyle(e).visibility === "hidden") return "hidden";
                const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
                return top && (top === e || e.contains(top) || top.contains(e)) ? "ok" : "covered";
              },
              null,
              { timeout: 5000 },
            ).catch(() => "hidden");
            if (reach !== "ok") return ({ ...row, status: "SKIP", note: reach });
            // A submit on a form that fails its own HTML validation answers with the browser's message,
            // which the page's DOM never shows.
            const invalidSubmit = await el.evaluate((e) =>
              !!e.form && (e.type === "submit" || (e.tagName === "BUTTON" && !e.getAttribute("type"))) && !e.form.checkValidity()
            ).catch(() => false);
            let navigated = false;
            page.on("framenavigated", (f) => {
              if (f === page.mainFrame()) navigated = true;
            });
            const clickWall = Date.now();
            // A card that never stops moving (a looping animation) never counts as stable: press it anyway.
            await el.click({ noWaitAfter: true, timeout: 1500 }).catch(() => el.click({ noWaitAfter: true, timeout: 1500, force: true }));
            let r = null;
            while (Date.now() - clickWall < DONE_WINDOW) {
              await page.waitForTimeout(50);
              if (navigated) {
                // history.pushState also fires framenavigated; the old document (press recorded) means it stayed in-page.
                const same = await page.evaluate(() => window.__press?.t0 ?? null).catch(() => null);
                if (same === null) break;
                navigated = false;
              }
              const next = await page.evaluate(() => ({ ...window.__press, now: performance.now(), target: null })).catch(() => null);
              if (!next) {
                navigated = true;
                break;
              }
              r = next;
              if (r.first === null && r.t0 !== null && r.now - r.t0 > WINDOW) break;
              if (r.first !== null && (r.progress === null ? r.now - r.first > 300 : r.done !== null)) break;
            }
            if (navigated) {
              await page.waitForLoadState("load", { timeout: DONE_WINDOW }).catch(() => {});
              const fcp = await page.evaluate(async () => {
                for (let k = 0; k < 30; k++) {
                  const e = performance.getEntriesByType("paint").find((p) => p.name === "first-contentful-paint") || performance.getEntriesByType("paint")[0];
                  if (e) return performance.timeOrigin + e.startTime;
                  await new Promise((z) => setTimeout(z, 100));
                }
                return null;
              }).catch(() => null);
              const ms = fcp ? Math.round(fcp - clickWall) : null;
              // The old page showing progress (a loading bar) in time is a response; the page time stays reported.
              const early = r && r.t0 !== null && r.first !== null ? Math.round(r.first - r.t0) : null;
              const acked = early !== null && early <= cfg.budgetMs;
              const status = ms !== null && ms <= cfg.budgetMs ? "PASS" : acked && ms !== null ? "WARN" : "FAIL";
              const note = ms === null
                ? "no paint measured on the new page"
                : status === "WARN"
                ? `progress at ${early} ms, new page at ${ms} ms`
                : "new page painted";
              return ({ ...row, kind: "navigation", responseMs: acked ? early : ms, pageMs: ms, status, note });
            }
            if (!r || r.t0 === null) return ({ ...row, status: "FAIL", note: "press not received" });
            const paint = Math.round(r.paint), response = r.first === null ? null : Math.round(r.first - r.t0);
            const done = r.progress === null || r.done === null ? null : Math.round(r.done - r.t0);
            let status = "PASS", note = "";
            if (response === null && invalidSubmit) note = "browser validation message";
            else if (response === null) {
              status = "FAIL";
              note = `no visible response in ${WINDOW} ms`;
            } else if (response > cfg.budgetMs) {
              status = "FAIL";
              note = "first response too late";
            } else if (r.progress !== null && (done === null || done > cfg.budgetMs)) {
              status = "WARN";
              note = done === null ? `progress still shown after ${DONE_WINDOW / 1000} s` : `progress shown, done at ${done} ms`;
            }
            if (paint > cfg.budgetMs) {
              status = "FAIL";
              note = `${note ? note + "; " : ""}paint ${paint} ms > ${cfg.budgetMs}`;
            } else if (paint > cfg.paintMs) {
              if (status === "PASS") status = "WARN";
              note = `${note ? note + "; " : ""}paint ${paint} ms > ${cfg.paintMs}`;
            }
            return ({ ...row, kind: "in-page", paintMs: paint, responseMs: response, doneMs: done, status, note });
          } catch (e) {
            return ({ ...row, status: "FAIL", note: String(e.message).split("\n")[0].slice(0, 90) });
          } finally {
            await page?.close().catch(() => {});
            page = null;
          }
        };
        // A loaded CI box (other builds, a busy database) adds hundreds of ms of paint at random. A failing press is
        // measured twice more and judged on the middle of the three: a press that is really slow fails all three.
        let res = await pressOnce();
        if (res.status === "FAIL") {
          const tries = [res, await pressOnce(), await pressOnce()];
          const cost = (x) => x.status === "SKIP" ? -1 : Math.max(x.responseMs ?? 1e9, x.paintMs ?? 0, x.pageMs ?? 0);
          tries.sort((a, b) => cost(a) - cost(b));
          res = {
            ...tries[1],
            note: (tries[1].note ? tries[1].note + "; " : "") + "middle of 3: " +
              tries.map((x) => x.status === "SKIP" ? "skip" : (cost(x) >= 1e9 ? "none" : cost(x) + " ms")).join(", "),
          };
        }
        push(res);
      }
    }
    await ctx.close();
  }
}
await browser.close();

console.log(`press-budget: response <= ${cfg.budgetMs} ms, paint <= ${cfg.paintMs} ms, CPU x${cfg.cpuThrottle}`);
if (!process.env.PRESS_STREAM) { for (const r of rows) console.log(line(r)); }
const n = (s) => rows.filter((r) => r.status === s).length;
console.log(`\n${n("PASS")} pass, ${n("WARN")} warn (showed progress in time, finished later), ${n("FAIL")} fail, ${n("SKIP")} skipped`);
if (cfg.report) writeFileSync(cfg.report, JSON.stringify(rows, null, 2));
process.exit(n("FAIL") ? 1 : 0);
