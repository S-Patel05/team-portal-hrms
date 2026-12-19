#!/usr/bin/env node
/**
 * Screenshot book for the design system (DESIGN.md).
 * Signs in through the DEV_LOGIN list as each persona and captures every route in light and dark at
 * desktop (1440) and phone (390, touch) widths. Test servers only (needs DEV_LOGIN=1).
 *
 *   node scripts/ui-shots.mjs --base http://localhost:3940 --employee "<dev-login name>" --manager "<dev-login name>"
 *   (or set SHOTS_EMPLOYEE / SHOTS_MANAGER; output defaults to .data/shots/ui, which git ignores)
 *   options: --only home-employee,tasks   --modes light,dark   --widths 1440,390   --fold (viewport only)
 *
 * Uses puppeteer-core with the local Chrome (CHROME_PATH or the macOS default). Never point it at a
 * production URL.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const BASE = opt("base", "http://localhost:3940");
const OUT = path.resolve(opt("out", ".data/shots/ui"));
/** Names as listed on the DEV_LOGIN sign-in page of the seeded demo. */
const EMPLOYEE = opt("employee", process.env.SHOTS_EMPLOYEE ?? "");
const MANAGER = opt("manager", process.env.SHOTS_MANAGER ?? "");
const ONLY = opt("only", "")?.split(",").filter(Boolean);
const MODES = opt("modes", "light,dark").split(",");
const WIDTHS = opt("widths", "1440,390").split(",").map(Number);
const FOLD = args.includes("--fold");
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error(`Refusing to run against ${BASE}: local test servers only.`);
  process.exit(1);
}

/**
 * Shots: name, persona (null = signed out), path. `--shots "name|persona|/path,…"` replaces the
 * default list (empty persona = signed out), e.g. for a database without the demo roster.
 */
const CUSTOM = opt("shots", "")
  .split(",")
  .filter(Boolean)
  .map((s) => {
    const [name, persona, p] = s.split("|");
    return { name, persona: persona || null, path: p };
  });
const SHOTS = (CUSTOM.length ? CUSTOM : [
  { name: "sign-in", persona: null, path: "/sign-in" },
  { name: "home-employee", persona: EMPLOYEE, path: "/dashboard" },
  { name: "home-manager", persona: MANAGER, path: "/dashboard" },
  { name: "tasks", persona: EMPLOYEE, path: "/tasks" },
  { name: "chat", persona: EMPLOYEE, path: "/chat" },
  { name: "payroll", persona: MANAGER, path: "/payroll" },
]).filter((s) => !ONLY.length || ONLY.includes(s.name));

if (!CUSTOM.length && SHOTS.some((s) => s.persona === "")) {
  console.error("Pass --employee and --manager (names from the DEV_LOGIN list), or --shots.");
  process.exit(1);
}

mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run", "--no-default-browser-check", "--hide-scrollbars"] });

async function settle(page) {
  // The realtime stream (SSE) keeps one request open for good, so "idle" allows it and gives up quickly.
  await page.waitForNetworkIdle({ idleTime: 700, concurrency: 1, timeout: 15_000 }).catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  // The Next.js dev-tools badge is not part of the product.
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {});
  // Skeletons appear after 300ms by design; give streamed cards time to land.
  await new Promise((r) => setTimeout(r, 900));
}

async function signIn(page, persona) {
  await page.goto(`${BASE}/sign-in`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await page.waitForSelector("#dev-login-title", { timeout: 120_000 });
  // The list is server-rendered: wait for React to hydrate before clicking, and click again if needed.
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
      .waitForFunction(() => location.pathname === "/dashboard", { timeout: 8_000 })
      .then(() => true)
      .catch(() => false);
    if (ok) return;
  }
  throw new Error(`Could not sign in as ${persona}`);
}

let failures = 0;
for (const mode of MODES) {
  for (const width of WIDTHS) {
    const phone = width < 1024;
    const byPersona = new Map();
    for (const shot of SHOTS) {
      const key = shot.persona ?? "(signed out)";
      if (!byPersona.has(key)) byPersona.set(key, []);
      byPersona.get(key).push(shot);
    }
    for (const [persona, shots] of byPersona) {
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
        if (persona !== "(signed out)") await signIn(page, persona);
        for (const shot of shots) {
          await page.goto(`${BASE}${shot.path}`, { waitUntil: "domcontentloaded", timeout: 180_000 });
          await settle(page);
          const file = path.join(OUT, `${shot.name}.${mode}.${width}.png`);
          if (phone) {
            // Phones: the first screen exactly as on the device (bottom bar in place)…
            await page.screenshot({ path: file, fullPage: false });
            console.log(`saved ${path.relative(process.cwd(), file)}`);
            if (!FOLD) {
              // …and the whole page, with the fixed bars released so they sit at the end instead of mid-page.
              const style = await page.addStyleTag({ content: "nav[aria-label=Main],[data-sticky-action]{position:static!important}" });
              const full = path.join(OUT, `${shot.name}.${mode}.${width}-full.png`);
              await page.screenshot({ path: full, fullPage: true });
              await style.evaluate((el) => el.remove());
              console.log(`saved ${path.relative(process.cwd(), full)}`);
            }
          } else {
            await page.screenshot({ path: file, fullPage: !FOLD });
            console.log(`saved ${path.relative(process.cwd(), file)}`);
          }
        }
      } catch (err) {
        failures++;
        console.error(`FAILED ${persona} ${mode} ${width}: ${err.message}`);
      } finally {
        await context.close();
      }
    }
  }
}
await browser.close();
process.exit(failures ? 1 : 0);
