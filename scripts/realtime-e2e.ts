/**
 * `pnpm realtime:e2e` — browser check for realtime notifications (NOTIF-01, 04, 05).
 *
 * Against a RUNNING app (BASE_URL, dev login enabled) on a seeded database (DATABASE_URL):
 * a headless Chrome is signed in as the recipient (EMP-002) and another person (EMP-001) assigns
 * them action items through the real service (a separate process, so the event travels
 * Postgres NOTIFY → the app's LISTEN → SSE → the page). It asserts, each within 3 s:
 *   1. a toast with the item's title appears, the bell count goes up and the tab title reads
 *      "(n) …"; the toast's Open button goes to the item;
 *   2. the notifications inbox lists the new notification without a reload;
 *   3. the action items list shows the new item without a reload.
 * The items it creates are deleted afterwards (soft delete, dev/CI databases only).
 * Screenshots go to SHOTS_DIR (default /tmp/kw-realtime-e2e). Exit code 1 on any failure.
 */
import { mkdirSync } from "node:fs";
import { eq } from "drizzle-orm";
import puppeteer, { type Page } from "puppeteer-core";
import { db, closeDb } from "../src/platform/db/client";
import { loadActorForEmployee } from "../src/platform/authz/load-actor";
import { employees } from "../src/modules/org/schema";
import { createItem, deleteItem } from "../src/modules/tasks/service";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SHOTS = process.env.SHOTS_DIR ?? "/tmp/kw-realtime-e2e";
const LIMIT_MS = 3000;

async function employeeId(code: string) {
  const [e] = await db.select({ id: employees.id }).from(employees).where(eq(employees.employeeCode, code));
  if (!e) throw new Error(`employee ${code} not seeded`);
  return e.id;
}

async function signIn(page: Page, id: string) {
  await page.goto(`${BASE}/sign-in`, { waitUntil: "domcontentloaded" });
  const status = await page.evaluate(async (employeeId) => {
    const r = await fetch("/api/auth/dev/sign-in", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ employeeId }) });
    return r.status;
  }, id);
  if (status !== 200) throw new Error(`dev sign-in failed (${status}); is DEV_LOGIN=1 set on the server?`);
}

async function openLive(page: Page, path: string) {
  await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('html[data-realtime="live"]', { timeout: 30_000 });
}

const results: { check: string; ms: number | null; ok: boolean; note?: string }[] = [];
async function timed(check: string, fn: () => Promise<void>, t0: number) {
  try {
    await fn();
    const ms = Date.now() - t0;
    results.push({ check, ms, ok: ms <= LIMIT_MS, note: ms > LIMIT_MS ? `took ${ms} ms (limit ${LIMIT_MS})` : undefined });
  } catch (err) {
    results.push({ check, ms: null, ok: false, note: err instanceof Error ? err.message : String(err) });
  }
}

async function main() {
  mkdirSync(SHOTS, { recursive: true });
  const recipientId = await employeeId("EMP-002");
  const senderId = await employeeId("EMP-001");
  const sender = await loadActorForEmployee(senderId, { userId: null, sessionId: null });
  if (!sender) throw new Error("cannot load sender");
  const created: string[] = [];
  const assign = async (title: string) => {
    const { id } = await createItem(sender, { title, priority: "medium", assignee: { type: "employee", employeeId: recipientId } });
    created.push(id);
    return id;
  };

  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--no-first-run", "--window-size=1440,900"] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await signIn(page, recipientId);

    // 1. Toast, bell and tab title on any page.
    await openLive(page, "/dashboard");
    await new Promise((r) => setTimeout(r, 1500)); // let the first bell fetch settle
    const before = await page.evaluate(() => document.querySelector('button[aria-label^="Notifications"]')?.getAttribute("aria-label") ?? "");
    const stamp = Date.now().toString(36);
    const title1 = `Realtime check ${stamp} A`;
    let t0 = Date.now();
    const itemId = await assign(title1);
    await timed(
      "toast appears",
      () => page.waitForFunction((t) => [...document.querySelectorAll("[data-sonner-toast]")].some((n) => n.textContent?.includes(t)), { timeout: 10_000 }, `${sender.name} assigned you a task`).then(() => undefined),
      t0,
    );
    await timed(
      "bell count updates",
      () => page.waitForFunction((b) => (document.querySelector('button[aria-label^="Notifications"]')?.getAttribute("aria-label") ?? "") !== b && /unread/.test(document.querySelector('button[aria-label^="Notifications"]')?.getAttribute("aria-label") ?? ""), { timeout: 10_000 }, before).then(() => undefined),
      t0,
    );
    await timed("tab title shows the unread count", () => page.waitForFunction(() => /^\(\d+\+?\) /.test(document.title), { timeout: 10_000 }).then(() => undefined), t0);
    await new Promise((r) => setTimeout(r, 700)); // let the toast finish entering
    await page.screenshot({ path: `${SHOTS}/1-toast.png` });
    const toastHasTitle = await page.evaluate((t) => [...document.querySelectorAll("[data-sonner-toast]")].some((n) => n.textContent?.includes(t)), title1);
    results.push({ check: "toast shows the item text", ms: null, ok: toastHasTitle });
    const tab = await page.evaluate(() => document.title);
    // Click-through: the toast's Open button goes to the item.
    await page.evaluate((t) => {
      const toastEl = [...document.querySelectorAll("[data-sonner-toast]")].find((n) => n.textContent?.includes(t));
      (toastEl?.querySelector("button[data-button]") as HTMLButtonElement | null)?.click();
    }, title1);
    t0 = Date.now();
    await timed("toast Open goes to the item", () => page.waitForFunction((id) => location.pathname === `/tasks/${id}`, { timeout: 10_000 }, itemId).then(() => undefined), t0);
    results.push({ check: `tab title was "${tab}"`, ms: null, ok: /^\(\d+\+?\) .+/.test(tab) });

    // 2. The notifications inbox updates in place.
    await openLive(page, "/notifications");
    await page.waitForSelector('ul[aria-label="Updates"], [aria-busy="true"]', { timeout: 15_000 });
    await new Promise((r) => setTimeout(r, 1000));
    const title2 = `Realtime check ${stamp} B`;
    t0 = Date.now();
    await assign(title2);
    await timed("inbox lists the new notification", () => page.waitForFunction((t) => !!document.querySelector('ul[aria-label="Updates"]')?.textContent?.includes(t), { timeout: 10_000 }, title2).then(() => undefined), t0);
    await page.screenshot({ path: `${SHOTS}/2-inbox.png` });

    // 3. The action items list updates in place.
    await openLive(page, "/tasks");
    await new Promise((r) => setTimeout(r, 1000));
    const title3 = `Realtime check ${stamp} C`;
    t0 = Date.now();
    await assign(title3);
    await timed("action items list shows the new item", () => page.waitForFunction((t) => !!document.querySelector("main")?.textContent?.includes(t), { timeout: 10_000 }, title3).then(() => undefined), t0);
    await page.screenshot({ path: `${SHOTS}/3-tasks.png` });
  } finally {
    await browser.close();
    for (const id of created) await deleteItem(sender, id).catch(() => undefined);
  }

  let failed = 0;
  for (const r of results) {
    if (!r.ok) failed++;
    console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.check}${r.ms !== null ? ` (${r.ms} ms)` : ""}${r.note ? ` — ${r.note}` : ""}`);
  }
  console.log(`Screenshots: ${SHOTS}`);
  await closeDb();
  process.exit(failed ? 1 : 0);
}

main().catch(async (err) => {
  console.error(err);
  await closeDb().catch(() => undefined);
  process.exit(1);
});
