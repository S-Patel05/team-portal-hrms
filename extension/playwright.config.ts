import { defineConfig } from "@playwright/test";

/**
 * End-to-end: Playwright's own Chromium (branded Chrome no longer loads unpacked extensions from
 * the command line) with the development build of the extension, against a RUNNING portal:
 *
 *   PORT=3943 DEV_LOGIN=1 EXTENSION_IDS=gdmfoeiepoeihbmojfjppemjcgnhfdpa \
 *     DATABASE_URL=…/kw_ext_e2e pnpm dev --port 3943      # its own database, never kw_app
 *   pnpm ext:e2e                                            # builds the extension, then runs
 *
 * KW_E2E_BASE_URL overrides the portal (default http://localhost:3943). HEADED=1 shows the browser.
 */
export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  timeout: 240_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  outputDir: "./test-results",
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 20_000,
  },
});
