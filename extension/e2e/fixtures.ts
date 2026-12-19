import path from "node:path";
import { test as base, chromium, expect, type BrowserContext, type Page, type Worker } from "@playwright/test";

/** The extension's default local port (lib/env.ts DEFAULT_LOCAL_PORT). */
const DEFAULT_LOCAL_PORT = 3943;
export const BASE_URL = process.env.KW_E2E_BASE_URL ?? `http://localhost:${DEFAULT_LOCAL_PORT}`;
export const EXTENSION_DIR = path.resolve(import.meta.dirname, "../.output/chrome-mv3-dev");
/** From the dev build's manifest `key` (build/flavor.ts). */
export const DEV_EXTENSION_ID = "gdmfoeiepoeihbmojfjppemjcgnhfdpa";

interface Fixtures {
  context: BrowserContext;
  extensionId: string;
  /** Run code in the extension's background service worker (it may restart: retried). */
  inWorker: <T, A = undefined>(fn: (arg: A) => Promise<T> | T, arg?: A) => Promise<T>;
}

export const test = base.extend<Fixtures>({
  context: async ({}, provide) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      headless: !process.env.HEADED,
      viewport: { width: 1280, height: 860 },
      args: [`--disable-extensions-except=${EXTENSION_DIR}`, `--load-extension=${EXTENSION_DIR}`],
    });
    await provide(context);
    await context.close();
  },
  extensionId: async ({ context }, provide) => {
    let [worker] = context.serviceWorkers();
    worker ??= await context.waitForEvent("serviceworker");
    await provide(new URL(worker.url()).host);
  },
  inWorker: async ({ context }, provide) => {
    const run = async <T, A = undefined>(fn: (arg: A) => Promise<T> | T, arg?: A): Promise<T> => {
      for (let attempt = 0; ; attempt += 1) {
        let [worker]: (Worker | undefined)[] = context.serviceWorkers();
        worker ??= await context.waitForEvent("serviceworker");
        try {
          return (await worker.evaluate(fn as (a: unknown) => Promise<T> | T, arg as unknown)) as T;
        } catch (err) {
          if (attempt >= 3 || !/restarted|closed|destroyed|Target/i.test(String(err))) throw err;
        }
      }
    };
    await provide(run);
  },
});

export { expect };

/** Sign in to the portal through the development sign-in list. */
export async function devSignIn(page: Page, name: string): Promise<void> {
  await expect(page.getByRole("heading", { name: "Development sign-in" })).toBeVisible();
  // Each row is one button: initials, work name, role, "Sign in".
  await page.getByRole("button", { name: new RegExp(`\\b${name}\\b`) }).first().click();
}

/** Options → "Local development" (the portal under test on localhost). */
export async function useLocalPortal(context: BrowserContext, extensionId: string): Promise<void> {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(options.getByRole("heading", { name: "Team Portal for Chrome" })).toBeVisible();
  await options.getByText("Local development", { exact: true }).click();
  // KW_E2E_BASE_URL may name another port than the build's default local one (lib/env.ts).
  const port = new URL(BASE_URL).port;
  if (port && port !== String(DEFAULT_LOCAL_PORT)) {
    await options.getByLabel("Port on localhost").fill(port);
    await options.getByRole("button", { name: `Use port ${port}` }).click();
  }
  await expect(options.getByText(`Now: ${BASE_URL}`)).toBeVisible();
  await options.close();
}

/** Connect from the extension page `panel` with the portal's one-click page, signing in as `name`. */
export async function connectAs(context: BrowserContext, panel: Page, name: string): Promise<void> {
  await expect(panel.getByRole("heading", { name: "Connect Team Portal to your account" })).toBeVisible();
  const [portal] = await Promise.all([context.waitForEvent("page"), panel.getByRole("button", { name: "Connect to the portal" }).click()]);
  await portal.waitForLoadState("domcontentloaded");
  await expect(panel.getByRole("heading", { name: "Finish in the new tab" })).toBeVisible();
  // Not signed in to the portal yet: sign in first, and come back to the same Connect page.
  await devSignIn(portal, name);
  await expect(portal.getByRole("heading", { name: "Connect the Chrome extension?" })).toBeVisible();
  await portal.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(portal.getByRole("heading", { name: "Connected" })).toBeVisible();
  await portal.close();
}

/** The next weekday at least `minDays` from today (UTC date strings). */
export function weekdayAhead(minDays: number, extra = 0): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + minDays + extra);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
