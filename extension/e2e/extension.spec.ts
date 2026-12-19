import { chromium, type Page } from "@playwright/test";
import { BASE_URL, connectAs, DEV_EXTENSION_ID, devSignIn, expect, test, useLocalPortal, weekdayAhead } from "./fixtures";

/**
 * The daily loop through the real extension and a real portal (EXT-01, 03, 04, 05, 07, 11):
 * connect with the one-click Connect page (dev sign-in), clock in, add and finish a task,
 * request leave, then the request is approved in the portal and the toolbar badge and a desktop
 * notification show it. Ends by disconnecting from Options.
 *
 * Tobias Brandt is a Manager: his own leave goes to the Owner in one step, and he approves for his
 * team, so the Approvals tab shows (role-gated). Morgan Hale is the Owner.
 */
const PERSON = "Tobias Brandt";
const APPROVER = "Morgan Hale";

const SHOTS = process.env.KW_E2E_SHOTS;

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test("connect, clock in, add and finish a task, request leave, and see the notification badge", async ({ context, extensionId, inWorker }) => {
  expect(extensionId, "the dev build's key gives a stable id (EXTENSION_IDS)").toBe(DEV_EXTENSION_ID);

  await test.step("Shortcuts are registered with their defaults (chrome://extensions/shortcuts)", async () => {
    const commands = await inWorker(() => chrome.commands.getAll());
    const bound = Object.fromEntries(commands.map((c) => [c.name, c.shortcut]));
    for (const name of ["open-panel", "clock", "capture-page"]) expect(bound[name], `${name} has a shortcut`).toBeTruthy();
  });

  await test.step("Options: point the extension at the local portal", () => useLocalPortal(context, extensionId));

  const panel = await context.newPage();
  await panel.setViewportSize({ width: 400, height: 900 });

  await test.step("Connect with the portal's one-click page", async () => {
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await expect(panel.getByRole("heading", { name: "Connect Team Portal to your account" })).toBeVisible();
    await shot(panel, "01-connect");
    await connectAs(context, panel, PERSON);
  });

  const band = panel.locator("[data-clock-state]");

  await test.step("The panel shows the person's day", async () => {
    await expect(panel.getByText(PERSON, { exact: true })).toBeVisible();
    await expect(band).toBeVisible();
    await expect(panel.getByRole("tab", { name: /Approvals/ })).toBeVisible();
    await shot(panel, "02-today");
  });

  await test.step("A side panel opened fresh after connecting shows the day within seconds", async () => {
    // Every real entry (toolbar in panel mode, shortcuts, the context menu) loads sidepanel.html anew.
    const fresh = await context.newPage();
    await fresh.setViewportSize({ width: 400, height: 900 });
    await fresh.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await expect(fresh.getByRole("heading", { level: 1, name: PERSON })).toBeVisible({ timeout: 5_000 });
    await expect(fresh.locator("[data-clock-state]")).toBeVisible({ timeout: 5_000 });
    await fresh.close();
  });

  await test.step("Clock in", async () => {
    if ((await band.getAttribute("data-clock-state")) !== "out") {
      // Left clocked in by an earlier run: clock out first (it asks once).
      await band.getByRole("button", { name: /Clock out/ }).first().click();
      await band.getByRole("group", { name: "Confirm clock out" }).getByRole("button", { name: /Clock out/ }).click();
      await expect(band).toHaveAttribute("data-clock-state", "out");
    }
    await band.getByRole("button", { name: "Clock in" }).click();
    await expect(band).toHaveAttribute("data-clock-state", "in");
    await expect(band.getByRole("heading", { name: /clocked in/i })).toBeVisible();
    await expect(band.getByText("worked today", { exact: true })).toBeVisible();
    // The toolbar button says it too.
    await expect.poll(() => inWorker(() => chrome.action.getTitle({})), { timeout: 30_000 }).toContain("clocked in");
  });

  await test.step("Offline: clock actions are off instead of queued for later", async () => {
    await context.setOffline(true);
    try {
      await expect(panel.getByText(/You’re offline/)).toBeVisible();
      await expect(band.getByRole("button", { name: /Clock out/ }).first()).toBeDisabled();
    } finally {
      await context.setOffline(false);
    }
    await expect(band.getByRole("button", { name: /Clock out/ }).first()).toBeEnabled();
  });

  await test.step("The clock shortcut (Alt+Shift+C) works on a side panel opened fresh", async () => {
    // Only the fresh page may pick the intent up (an open panel would take it at once).
    await panel.goto("about:blank");
    // What the "clock" command does: leave an intent, then open the panel.
    await inWorker(() => chrome.storage.session.set({ "kw.intent": { kind: "clock", at: Date.now() } }));
    const fresh = await context.newPage();
    await fresh.setViewportSize({ width: 400, height: 900 });
    await fresh.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    // Clocked in, so the shortcut asks before clocking out.
    const confirm = fresh.getByRole("group", { name: "Confirm clock out" });
    await expect(confirm).toBeVisible({ timeout: 10_000 });
    await confirm.getByRole("button", { name: "Not now" }).click();
    await expect(fresh.locator("[data-clock-state]")).toHaveAttribute("data-clock-state", "in");
    await fresh.close();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await expect(band).toHaveAttribute("data-clock-state", "in");
  });

  await test.step("Add a task for today, then mark it done", async () => {
    const title = `E2E ${Date.now()}: send the April invoice`;
    await panel.getByRole("tab", { name: "Today" }).click();
    await panel.getByRole("button", { name: "Add", exact: true }).click();
    await panel.getByLabel("New task").fill(title);
    await panel.getByRole("button", { name: "Add item" }).click();
    const row = panel.getByRole("listitem").filter({ hasText: title });
    await expect(row).toBeVisible();
    await expect(row.getByText("Due today")).toBeVisible();
    await panel.getByRole("button", { name: "Done", exact: true }).click();
    await shot(panel, "03-task-added");
    await row.getByRole("checkbox", { name: `Mark “${title}” done` }).click();
    await expect(panel.getByText(/^Marked done\./)).toBeVisible();
    await expect(panel.getByRole("button", { name: "Undo" })).toBeVisible();
    // It leaves the open list once the portal confirms.
    await expect(row).toHaveCount(0, { timeout: 15_000 });
  });

  await test.step("Set a status with a message, then clear it", async () => {
    const statusButton = panel.getByRole("button", { name: /Change your status/ });
    // Escape closes the picker and focus goes back to the button that opened it.
    await statusButton.click();
    await expect(panel.getByRole("heading", { name: "Your status" })).toBeVisible();
    await panel.keyboard.press("Escape");
    await expect(panel.getByRole("heading", { name: "Your status" })).toBeHidden();
    await expect(statusButton).toBeFocused();

    await statusButton.click();
    await expect(panel.getByRole("heading", { name: "Your status" })).toBeVisible();
    await panel.getByText("In a meeting", { exact: true }).click();
    await panel.getByLabel("Message (optional)").fill("Client call");
    await panel.getByLabel("Clear it").selectOption({ index: 1 });
    await panel.getByRole("button", { name: "Save status" }).click();
    await expect(panel.getByRole("button", { name: /In a meeting.*Change your status/ })).toBeVisible();
    await panel.getByRole("button", { name: /Change your status/ }).click();
    await panel.getByRole("button", { name: "Clear", exact: true }).click();
    await expect(panel.getByRole("button", { name: /In a meeting/ })).toHaveCount(0);
  });

  await test.step("Send the end-of-day report, prefilled from today's items", async () => {
    await panel.getByRole("button", { name: /^(Write report|Finish|Edit)$/ }).click();
    const done = panel.getByRole("group", { name: "Done" });
    await expect(done.getByRole("textbox").first()).not.toHaveValue("");
    await panel.getByRole("button", { name: "Send report" }).click();
    await expect(panel.getByText("Sent", { exact: true })).toBeVisible();
  });

  let baseline = 0;
  await test.step("Inbox: start from a clean count", async () => {
    await panel.getByRole("tab", { name: /Inbox/ }).click();
    await expect(panel.getByRole("heading", { name: /Notifications/ })).toBeVisible();
    const markAll = panel.getByRole("button", { name: "Mark all read" });
    // Wait for the list: either there is something unread, or it says so.
    await expect(markAll.or(panel.getByText(/You’re all caught up|No notifications yet/)).or(panel.locator("main li button")).first()).toBeVisible();
    if (await markAll.isVisible()) {
      await markAll.click();
      await expect(markAll).toBeHidden();
    }
    // With nothing unread, the badge counts only the approvals waiting for Tobias.
    await expect
      .poll(async () => {
        const [badge, summary] = await Promise.all([
          inWorker(() => chrome.action.getBadgeText({})),
          inWorker(async () => ((await chrome.storage.local.get("kw.summary"))["kw.summary"] as { notificationsUnread: number } | undefined)?.notificationsUnread ?? -1),
        ]);
        baseline = Number(badge || 0);
        return summary;
      }, { timeout: 30_000 })
      .toBe(0);
  });

  let period = "";
  await test.step("Request leave", async () => {
    await panel.getByRole("tab", { name: "Leave" }).click();
    await panel.getByRole("button", { name: "Request leave" }).click();
    const send = panel.getByRole("button", { name: "Send request" });
    let sent = false;
    let date = "";
    for (let attempt = 0; attempt < 6 && !sent; attempt += 1) {
      date = weekdayAhead(45 + Math.floor(Math.random() * 150), attempt * 3);
      await panel.getByLabel("From", { exact: true }).fill(date);
      await panel.getByLabel("To", { exact: true }).fill(date);
      await panel.getByLabel("Reason (optional)").fill("Family event (e2e)");
      // Wait for the portal's check of exactly these dates (days, balance, holidays, notice).
      await expect(panel.locator(`[data-preview-for="${date}/${date}"]`)).toBeVisible();
      if (!(await send.isEnabled())) continue;
      await send.click();
      const outcome = await Promise.race([
        panel.getByRole("button", { name: "Request leave" }).waitFor({ state: "visible", timeout: 15_000 }).then(() => "sent"),
        panel.getByRole("alert").first().waitFor({ state: "visible", timeout: 15_000 }).then(() => "refused"),
      ]).catch(() => "unknown");
      sent = outcome === "sent";
    }
    expect(sent, "a leave request was accepted").toBe(true);
    // The portal words a one-day period like "Jan 12, 2027".
    period = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    const row = panel.getByRole("listitem").filter({ hasText: period });
    await expect(row).toBeVisible();
    await expect(row.getByText("Waiting for approval")).toBeVisible();
    await expect(row.getByRole("button", { name: "Cancel request" })).toBeVisible();
    await shot(panel, "04-leave");
  });

  await test.step("The Owner approves it in the portal", async () => {
    const browser = await chromium.launch({ channel: "chromium", headless: !process.env.HEADED });
    try {
      const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
      await page.goto(`${BASE_URL}/sign-in?next=${encodeURIComponent("/approvals")}`);
      await devSignIn(page, APPROVER);
      await page.waitForURL(/\/approvals/);
      await page.getByRole("button", { name: new RegExp(`${PERSON}.*${period}`) }).first().click();
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      // Approvals v3: the decision waits behind an Undo toast ("Request approved") and is sent when
      // the toast's undo window ends, so wait for that before closing the approver's browser.
      const undoToast = page.locator("[data-sonner-toast]").filter({ hasText: "Request approved" });
      await expect(undoToast).toBeVisible();
      await expect(undoToast).toBeHidden({ timeout: 20_000 });
      await page.waitForTimeout(1_500);
    } finally {
      await browser.close();
    }
  });

  await test.step("The toolbar badge and a desktop notification show it", async () => {
    await expect
      .poll(async () => Number((await inWorker(() => chrome.action.getBadgeText({}))) || 0), { timeout: 90_000, intervals: [1000] })
      .toBeGreaterThan(baseline);
    await expect
      .poll(async () => Object.keys(await inWorker(() => chrome.notifications.getAll())).some((id) => id.startsWith("kwn:")), { timeout: 30_000 })
      .toBe(true);
    await panel.getByRole("tab", { name: /Inbox/ }).click();
    await expect(panel.getByRole("button", { name: /approved/i }).first()).toBeVisible();
    await shot(panel, "05-inbox");
  });

  await test.step("Disconnect from Options (sign out)", async () => {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await options.getByRole("button", { name: "Disconnect this browser" }).click();
    await expect(options.getByText("This browser is not connected.", { exact: false })).toBeVisible();
    await expect(panel.getByRole("heading", { name: "Connect Team Portal to your account" })).toBeVisible();
    await expect.poll(() => inWorker(() => chrome.action.getBadgeText({}))).toBe("");
  });
});
