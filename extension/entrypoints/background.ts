/**
 * the Chrome extension: the background service worker. Holds no state in memory (it is stopped
 * after 30 s idle); every handler starts cold from `storage`. Listeners are registered
 * synchronously in `main()` so Chrome can wake the worker for them.
 */
import { browser, type Browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { api } from "@/lib/api";
import { expireStaleConnect, handleExternalMessage, handleTabRemoved, refreshAccessToken, setRefresher, type RefreshReply } from "@/lib/auth";
import { CAPTURE_MENU_ID, CAPTURE_MENU_TITLE, draftFromMenu, draftFromTab } from "@/lib/capture";
import { currentPortalOrigin } from "@/lib/environment";
import { isApiError } from "@/lib/errors";
import { portalIdOf } from "@/lib/notify";
import { resolveOmnibox, suggestionsFor } from "@/lib/omnibox";
import { portalUrl } from "@/lib/portal";
import { captureDraftItem, connectionItem, getSettings, intentItem, notificationLinksItem, settingsItem } from "@/lib/storage";
import { sync } from "@/lib/sync";
import type { PageMessage } from "@/lib/messages";
import { APP_NAME } from "@/lib/env";

const SYNC_ALARM = "kw-sync";
/** Badge, icon and new-notification check while no portal page is open (30 s is Chrome's floor). */
const SYNC_EVERY_MINUTES = 1;

async function ensureAlarm(): Promise<void> {
  const existing = await browser.alarms.get(SYNC_ALARM);
  if (!existing || existing.periodInMinutes !== SYNC_EVERY_MINUTES) {
    await browser.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_EVERY_MINUTES, delayInMinutes: SYNC_EVERY_MINUTES });
  }
}

/** Toolbar click: the quick popup (default) or the side panel, as chosen in Options. */
async function applyToolbarChoice(): Promise<void> {
  const { toolbarOpens } = await getSettings();
  const panel = toolbarOpens === "panel";
  await browser.action.setPopup({ popup: panel ? "" : "popup.html" });
  await browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: panel }).catch(() => undefined);
}

async function createMenus(): Promise<void> {
  await browser.contextMenus.removeAll();
  browser.contextMenus.create({
    id: CAPTURE_MENU_ID,
    title: CAPTURE_MENU_TITLE,
    contexts: ["page", "link", "selection"],
    documentUrlPatterns: ["http://*/*", "https://*/*"],
  });
}

async function setup(): Promise<void> {
  await Promise.allSettled([createMenus(), ensureAlarm(), applyToolbarChoice()]);
  await sync();
}

/**
 * Open the side panel. Chrome allows this only while handling a user gesture (toolbar click,
 * shortcut, context menu), so it must run before any `await` in the handler.
 */
function openPanel(tab: Browser.tabs.Tab | undefined): void {
  const windowId = tab?.windowId;
  if (windowId === undefined || windowId < 0) return;
  browser.sidePanel.open({ windowId }).catch((err: unknown) => console.warn("[portal] could not open the side panel", err));
}

async function openNotification(chromeId: string): Promise<void> {
  const id = portalIdOf(chromeId);
  const [links, origin] = await Promise.all([notificationLinksItem.getValue(), currentPortalOrigin()]);
  const href = (id && links[id]) || "/notifications";
  const tab = await browser.tabs.create({ url: portalUrl(origin, href), active: true });
  if (tab.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
  await browser.notifications.clear(chromeId);
  if (id && id !== "more") await markRead(id);
}

async function markRead(id: string): Promise<void> {
  try {
    await api("notificationsMark", { body: { ids: [id], read: true } });
  } catch {
    /* the portal still shows it as unread; nothing else to do */
  }
  await sync();
}

function isOwnPage(sender: Browser.runtime.MessageSender): boolean {
  return sender.id === browser.runtime.id && (!sender.url || sender.url.startsWith(browser.runtime.getURL("/")));
}

export default defineBackground({
  type: "module",
  main() {
    // Refresh tokens here, in place: pages ask this worker (see lib/auth.ts).
    setRefresher("direct");

    browser.runtime.onInstalled.addListener((details) => {
      void setup();
      if (details.reason === "install") void browser.runtime.openOptionsPage().catch(() => undefined);
    });
    browser.runtime.onStartup.addListener(() => void setup());
    browser.alarms.onAlarm.addListener((alarm) => {
      if (alarm.name === SYNC_ALARM) {
        void sync();
        void expireStaleConnect();
      }
    });

    // The portal's Connect page hands over the one-time code (externally_connectable).
    browser.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
      handleExternalMessage(message, sender, () => sync()).then(sendResponse, () =>
        sendResponse({ ok: false, error: "The extension couldn’t finish connecting. Press Connect in the extension again." }),
      );
      return true;
    });

    // The Connect tab closed before it finished (or never loaded): stop "Finish in the new tab".
    browser.tabs.onRemoved.addListener((tabId) => void handleTabRemoved(tabId));

    // Messages from this extension's own pages (popup, side panel, options).
    browser.runtime.onMessage.addListener((raw, sender, sendResponse) => {
      if (!isOwnPage(sender)) return undefined;
      const message = raw as PageMessage;
      if (message?.type === "kw.refresh") {
        refreshAccessToken(message.stale ?? null).then(
          (token) => sendResponse({ ok: true, token } satisfies RefreshReply),
          (err: unknown) => sendResponse({ ok: false, code: isApiError(err) ? err.code : "internal", message: err instanceof Error ? err.message : "" } satisfies RefreshReply),
        );
        return true;
      }
      if (message?.type === "kw.sync") {
        sync().then(() => sendResponse({ ok: true }));
        return true;
      }
      if (message?.type === "kw.toolbar") {
        applyToolbarChoice().then(() => sendResponse({ ok: true }));
        return true;
      }
      return undefined;
    });

    // Right-click → CAPTURE_MENU_TITLE: a draft to review in the side panel.
    browser.contextMenus.onClicked.addListener((info, tab) => {
      if (info.menuItemId !== CAPTURE_MENU_ID) return;
      void captureDraftItem.setValue(draftFromMenu(info, tab));
      openPanel(tab);
    });

    // Keyboard shortcuts (chrome://extensions/shortcuts).
    browser.commands.onCommand.addListener((command, tab) => {
      if (command === "open-panel") openPanel(tab);
      else if (command === "clock") {
        void intentItem.setValue({ kind: "clock", at: Date.now() });
        openPanel(tab);
      } else if (command === "capture-page") {
        void captureDraftItem.setValue(draftFromTab(tab, "shortcut"));
        openPanel(tab);
      }
    });

    // Address bar: "tp" + space.
    browser.omnibox.setDefaultSuggestion({ description: `${APP_NAME}: type a page (leave, approvals, chat) or words to search your tasks` });
    browser.omnibox.onInputChanged.addListener((text, suggest) => suggest(suggestionsFor(text)));
    browser.omnibox.onInputEntered.addListener((text, disposition) => {
      void (async () => {
        const url = portalUrl(await currentPortalOrigin(), resolveOmnibox(text));
        if (disposition === "currentTab") await browser.tabs.update({ url });
        else await browser.tabs.create({ url, active: disposition === "newForegroundTab" });
      })();
    });

    browser.notifications.onClicked.addListener((id) => void openNotification(id));
    browser.notifications.onButtonClicked.addListener((id, index) => {
      if (index === 0) void openNotification(id);
      else {
        void browser.notifications.clear(id);
        const portalId = portalIdOf(id);
        if (portalId && portalId !== "more") void markRead(portalId);
      }
    });

    connectionItem.watch(() => void sync());
    settingsItem.watch(() => void applyToolbarChoice());

    // Every cold start: make sure the alarm exists and the toolbar is right.
    void ensureAlarm();
    void applyToolbarChoice();
    void sync();
  },
});
