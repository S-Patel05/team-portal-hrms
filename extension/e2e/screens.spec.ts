import type { Page } from "@playwright/test";
import { connectAs, expect, test, useLocalPortal } from "./fixtures";

/**
 * Screenshots of every surface in light and dark for design review (not part of the regular
 * run): KW_E2E_SCREENS=/some/dir pnpm ext:e2e e2e/screens.spec.ts
 * Side panel at 400 px wide, the toolbar popup at its real 380 × 600, Options at 1280.
 */
const OUT = process.env.KW_E2E_SCREENS;

test.skip(!OUT, "set KW_E2E_SCREENS to a folder to capture the screens");

async function snap(page: Page, name: string, fullPage = true) {
  await page.waitForTimeout(350); // let arrivals and the toast settle
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage });
}

test("screens: side panel, popup and options in light and dark", async ({ context, extensionId, inWorker }) => {
  await useLocalPortal(context, extensionId);
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 400, height: 900 });
  await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await snap(panel, "panel-connect-light");
  await connectAs(context, panel, "Tobias Brandt");
  await expect(panel.locator("[data-clock-state]")).toBeVisible();

  const theme = (t: "light" | "dark") =>
    inWorker(async (value) => {
      const now = ((await chrome.storage.local.get("kw.settings"))["kw.settings"] ?? {}) as Record<string, unknown>;
      await chrome.storage.local.set({ "kw.settings": { ...now, theme: value } });
    }, t);

  for (const t of ["light", "dark"] as const) {
    await theme(t);
    await panel.getByRole("tab", { name: "Today" }).click();
    await expect(panel.locator("html")).toHaveClass(t === "dark" ? /dark/ : /^(?!.*dark).*$/);
    await snap(panel, `panel-today-${t}`);

    await panel.getByRole("button", { name: /Change your status/ }).click();
    await expect(panel.getByRole("heading", { name: "Your status" })).toBeVisible();
    await snap(panel, `panel-status-${t}`, false);
    await panel.getByRole("button", { name: "Close" }).click();

    await panel.getByRole("button", { name: /Write report|Finish|Edit/ }).click();
    await expect(panel.getByRole("button", { name: "Send report" })).toBeVisible();
    await snap(panel, `panel-eod-${t}`);
    await panel.getByRole("button", { name: "Cancel" }).last().click();

    // A right-click capture lands as a draft to review.
    await inWorker(() =>
      chrome.storage.session.set({
        "kw.captureDraft": { url: "https://example.com/docs/rollout-plan", title: "Rollout plan for the Lahore office", selection: null, source: "menu", at: Date.now() },
      }),
    );
    await expect(panel.getByRole("heading", { name: "Save this page as a task" })).toBeVisible();
    await snap(panel, `panel-capture-${t}`, false);
    await panel.getByRole("button", { name: "Cancel" }).last().click();

    await panel.getByRole("tab", { name: "Leave" }).click();
    await panel.getByRole("button", { name: "Request leave" }).click();
    await expect(panel.getByRole("button", { name: "Send request" })).toBeVisible();
    await snap(panel, `panel-leave-${t}`);
    await panel.getByRole("button", { name: "Cancel", exact: true }).first().click();

    await panel.getByRole("tab", { name: /Approvals/ }).click();
    await expect(panel.getByRole("heading", { name: /Waiting for your approval/ })).toBeVisible();
    await snap(panel, `panel-approvals-${t}`);

    await panel.getByRole("tab", { name: /Inbox/ }).click();
    await expect(panel.getByRole("heading", { name: /Notifications/ })).toBeVisible();
    await snap(panel, `panel-inbox-${t}`, false);

    const popup = await context.newPage();
    await popup.setViewportSize({ width: 380, height: 600 });
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator("[data-clock-state]")).toBeVisible();
    await snap(popup, `popup-${t}`, false);
    await popup.close();

    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(options.getByText("Connected", { exact: true })).toBeVisible();
    await snap(options, `options-${t}`);
    await options.close();
  }
});
