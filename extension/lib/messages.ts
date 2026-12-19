import { browser } from "wxt/browser";

/** Messages the extension's own pages send to the background worker. */
export type PageMessage =
  | { type: "kw.refresh"; stale: string | null }
  | { type: "kw.sync" }
  | { type: "kw.toolbar" };

/** Ask the background worker to repaint the badge and check for new notifications now. */
export function requestSync(): void {
  void browser.runtime.sendMessage({ type: "kw.sync" } satisfies PageMessage).catch(() => undefined);
}

export function requestToolbarRefresh(): void {
  void browser.runtime.sendMessage({ type: "kw.toolbar" } satisfies PageMessage).catch(() => undefined);
}
