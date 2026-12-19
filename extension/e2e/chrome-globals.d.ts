/**
 * The bits of `chrome.*` the e2e tests read inside the extension's service worker
 * (`worker.evaluate`). Extension code itself uses `browser` from `wxt/browser`.
 */
declare const chrome: {
  action: {
    getTitle(details: object): Promise<string>;
    getBadgeText(details: object): Promise<string>;
  };
  notifications: { getAll(): Promise<Record<string, boolean>> };
  commands: { getAll(): Promise<{ name?: string; shortcut?: string }[]> };
  storage: {
    local: { get(key: string): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void> };
    session: { set(items: Record<string, unknown>): Promise<void> };
  };
};
