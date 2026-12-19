/**
 * Against a RUNNING app on a seeded database (skipped unless HTTP_BASE_URL is set; needs DEV_LOGIN=1
 * outside production and a local Chrome):
 *
 *   HTTP_BASE_URL=http://localhost:3000 pnpm test:http
 *
 * - Every page carries the nonce Content-Security-Policy, including sign-in and the public share page.
 * - At a 390px phone viewport the daily-flow pages never scroll sideways (PLAT-06). A grid without a
 *   base column template sizes its implicit column to the widest nowrap text and pushed the
 *   Clock out button off-screen on /attendance.
 */
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

const BASE = process.env.HTTP_BASE_URL?.replace(/\/$/, "");
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

describe.skipIf(!BASE)("security headers on pages", () => {
  it("sign-in, an app page and the share page send a nonce CSP", async () => {
    for (const path of ["/sign-in", "/share/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"]) {
      const res = await fetch(`${BASE}${path}`, { redirect: "manual" });
      await res.arrayBuffer();
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp, path).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
      expect(csp, path).toContain("frame-ancestors 'none'");
      expect(csp, path).toContain("object-src 'none'");
    }
  });
});

describe.skipIf(!BASE || !existsSync(CHROME))("no sideways scrolling at 390px", () => {
  type Browser = import("puppeteer-core").Browser;
  let browser: Browser;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const { db, closeDb } = await import("@/platform/db/client");
    const { employees } = await import("@/modules/org/schema");
    for (const code of ["EMP-001", "EMP-004", "EMP-007", "EMP-010"]) {
      const [e] = await db.select({ id: employees.id }).from(employees).where(eq(employees.employeeCode, code));
      if (!e) throw new Error(`${code} is not seeded; run pnpm db:seed`);
      ids[code] = e.id;
    }
    await closeDb?.();
    const puppeteer = await import("puppeteer-core");
    browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-sandbox"] });
  }, 120_000);

  afterAll(async () => {
    await browser?.close();
  });

  const CASES: [string, string[]][] = [
    ["EMP-007", ["/dashboard", "/attendance", "/leave", "/approvals", "/timesheets", "/tasks", "/eod", "/my/salary", "/profile"]],
    ["EMP-010", ["/attendance", "/leave"]],
    ["EMP-004", ["/team/now", "/leave", "/approvals"]],
    ["EMP-001", ["/approvals", "/dashboard", "/people", "/payroll"]],
  ];

  it.each(CASES)("%s", async (code, paths) => {
    const ctx = await browser.createBrowserContext();
    try {
      const page = await ctx.newPage();
      await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      await page.goto(`${BASE}/sign-in`, { waitUntil: "domcontentloaded" });
      const status = await page.evaluate(
        async (employeeId) => (await fetch("/api/auth/dev/sign-in", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ employeeId }) })).status,
        ids[code]!,
      );
      expect(status, "dev sign-in (start the server with DEV_LOGIN=1)").toBe(200);
      for (const path of paths) {
        await page.goto(`${BASE}${path}`, { waitUntil: "networkidle2", timeout: 90_000 });
        const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
        expect(scrollWidth, `${code} ${path}`).toBeLessThanOrEqual(innerWidth);
      }
    } finally {
      await ctx.close();
    }
  }, 300_000);
});
