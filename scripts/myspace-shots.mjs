#!/usr/bin/env node
/**
 * My space screenshot set (ME-01..05): To-dos, Notes (and the open editor), Reminders, the Home
 * card and the command bar's quick capture, signed in as Ravi M, in light and dark at 1440 and 390.
 * Test servers only (needs DEV_LOGIN=1 and the seeded private items).
 *
 *   node scripts/myspace-shots.mjs --base http://localhost:4100 --persona "<dev-login name>"
 *   (or set SHOTS_PERSONA; output defaults to .data/shots/myspace, which git ignores)
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const BASE = opt("base", "http://localhost:4100");
const OUT = path.resolve(opt("out", ".data/shots/myspace"));
const MODES = opt("modes", "light,dark").split(",");
const WIDTHS = opt("widths", "1440,390").split(",").map(Number);
const ONLY = opt("only", "")?.split(",").filter(Boolean);
const PERSONA = opt("persona", "Ravi M");
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error(`Refusing to run against ${BASE}: local test servers only.`);
  process.exit(1);
}

const SHOTS = [
  { name: "todos", path: "/me" },
  { name: "todo-sheet", path: "/me", act: async (page) => clickText(page, "li[data-row] button.text-left", null) },
  { name: "notes", path: "/me?tab=notes" },
  { name: "note-editor", path: "/me?tab=notes", act: async (page) => clickText(page, "main li button", "Ideas for the team offsite") },
  { name: "reminders", path: "/me?tab=reminders" },
  { name: "home-card", path: "/dashboard?view=day", act: async (page) => scrollTo(page, "[data-widget='myspace.glance']") },
  {
    name: "palette-capture",
    path: "/me",
    act: async (page) => {
      await page.keyboard.down(process.platform === "darwin" ? "Meta" : "Control");
      await page.keyboard.press("k");
      await page.keyboard.up(process.platform === "darwin" ? "Meta" : "Control");
      await page.waitForSelector("[cmdk-input]", { timeout: 15_000 });
      await page.type("[cmdk-input]", "Call the bank tomorrow 3pm");
      await sleep(900);
    },
    desktopOnly: true,
  },
].filter((s) => !ONLY.length || ONLY.includes(s.name));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function clickText(page, selector, text) {
  await page.waitForSelector(selector, { timeout: 20_000 });
  await page.evaluate(
    (sel, t) => {
      const el = [...document.querySelectorAll(sel)].find((e) => !t || e.textContent?.includes(t));
      el?.click();
    },
    selector,
    text,
  );
  await sleep(1500);
}

async function scrollTo(page, selector) {
  await page.waitForSelector(selector, { timeout: 30_000 }).catch(() => {});
  await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: "start" }), selector);
  await sleep(400);
}

async function settle(page) {
  await page.waitForNetworkIdle({ idleTime: 700, concurrency: 1, timeout: 15_000 }).catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
  await sleep(900);
}

async function signIn(page, persona) {
  await page.goto(`${BASE}/sign-in`, { waitUntil: "domcontentloaded", timeout: 180_000 });
  await page.waitForSelector("#dev-login-title", { timeout: 180_000 });
  await page.waitForNetworkIdle({ idleTime: 500, timeout: 60_000 }).catch(() => {});
  for (let attempt = 0; attempt < 6; attempt++) {
    const clicked = await page.evaluate((name) => {
      const btn = [...document.querySelectorAll("section[aria-labelledby=dev-login-title] button")].find((b) => b.textContent?.includes(name));
      if (!btn) return false;
      btn.click();
      return true;
    }, persona);
    if (!clicked) throw new Error(`No dev sign-in button for ${persona}`);
    const ok = await page
      .waitForFunction(() => location.pathname === "/dashboard", { timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
    if (ok) return;
  }
  throw new Error(`Could not sign in as ${persona}`);
}

mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run", "--no-default-browser-check", "--hide-scrollbars"] });
let failures = 0;
for (const mode of MODES) {
  for (const width of WIDTHS) {
    const phone = width < 1024;
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width, height: phone ? 844 : 900, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone });
    await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: mode }]);
    await page.evaluateOnNewDocument((m) => {
      try {
        localStorage.setItem("kw-theme-v2", m);
      } catch {}
    }, mode);
    try {
      await signIn(page, PERSONA);
      for (const shot of SHOTS) {
        if (shot.desktopOnly && phone) continue;
        try {
          await page.goto(`${BASE}${shot.path}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
          await settle(page);
          if (shot.act) await shot.act(page);
          const file = path.join(OUT, `${shot.name}.${mode}.${width}.png`);
          await page.screenshot({ path: file, fullPage: !phone && !shot.act });
          console.log(`saved ${path.relative(process.cwd(), file)}`);
        } catch (err) {
          failures++;
          console.error(`FAILED ${shot.name} ${mode} ${width}: ${err.message}`);
        }
      }
    } catch (err) {
      failures++;
      console.error(`FAILED ${mode} ${width}: ${err.message}`);
    } finally {
      await context.close();
    }
  }
}
await browser.close();
process.exit(failures ? 1 : 0);
