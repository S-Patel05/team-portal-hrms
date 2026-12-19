/**
 * Everything the extension keeps, and where (NOTES §6.4):
 *  - the access token in `storage.session` (memory only, cleared on browser restart, hidden from
 *    content scripts; this extension ships none anyway),
 *  - the refresh token in `storage.local` (it must survive a restart; it rotates on every use and
 *    reusing an old one disconnects the browser, so it is only ever sent by the background worker),
 *  - Connect's PKCE verifier and state in `storage.session`,
 *  - settings, the cached `/me` and `/summary`, and which notifications were already shown in
 *    `storage.local`.
 */
import { storage } from "wxt/utils/storage";
import type { MeResponse, SummaryResponse } from "@kw/contract";
import type { PortalChoice } from "./portal";
import { DEFAULT_LOCAL_PORT } from "./env";

export interface StoredToken {
  token: string;
  /** Epoch ms. */
  expiresAt: number;
}

export interface Connection {
  /** The portal these tokens belong to. */
  origin: string;
  grantId: string;
  /** Space-separated scopes granted. */
  scope: string;
  connectedAt: string;
}

/** Why the browser is no longer connected, when it was not the person's own choice. */
export interface AuthProblem {
  code: "grant_revoked" | "account_inactive" | "invalid_grant";
  at: number;
}

/** Why the last Connect did not finish (the portal tab was closed, the portal refused, it timed out). */
export interface ConnectNotice {
  message: string;
  at: number;
}

export interface PendingConnect {
  verifier: string;
  state: string;
  origin: string;
  startedAt: number;
  tabId: number | null;
}

export type ThemeSetting = "portal" | "light" | "dark" | "system";
export type ToolbarOpens = "popup" | "panel";

export interface Settings {
  portal: PortalChoice;
  localPort: number;
  theme: ThemeSetting;
  toolbarOpens: ToolbarOpens;
  desktopNotifications: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  portal: "production",
  localPort: DEFAULT_LOCAL_PORT,
  theme: "portal",
  toolbarOpens: "popup",
  desktopNotifications: true,
};

export interface NotifyState {
  /** Server time from which new notifications raise a desktop notification (set when connecting). */
  since: string | null;
  /** Ids already shown (newest first, capped). */
  seen: string[];
}

/** A page to save as an action item (context menu, shortcut or the panel's button). */
export interface CaptureDraft {
  url: string | null;
  title: string;
  selection: string | null;
  source: "menu" | "shortcut" | "panel";
  at: number;
}

/** Something a shortcut asked the panel to do once it is open. */
export interface Intent {
  kind: "clock";
  at: number;
}

/** An intent counts if the page started within this long of it (a cold side panel can take a while to load). */
export const INTENT_PAGE_WINDOW_MS = 60_000;
/** Hard ceiling, however the page started: never act on a shortcut pressed this long ago. */
export const INTENT_MAX_AGE_MS = 5 * 60_000;

/**
 * Should an intent left at `at` still run? Measured from when the page started (not from when the
 * clock finished loading), so a slow first load does not silently swallow the shortcut.
 */
export function isFreshClockIntent(at: number, pageStartedAt: number, now: number): boolean {
  if (now - at > INTENT_MAX_AGE_MS) return false;
  return at >= pageStartedAt - INTENT_PAGE_WINDOW_MS;
}

export const accessTokenItem = storage.defineItem<StoredToken | null>("session:kw.accessToken", { fallback: null });
export const refreshTokenItem = storage.defineItem<StoredToken | null>("local:kw.refreshToken", { fallback: null });
export const connectionItem = storage.defineItem<Connection | null>("local:kw.connection", { fallback: null });
export const authProblemItem = storage.defineItem<AuthProblem | null>("local:kw.authProblem", { fallback: null });
export const pendingConnectItem = storage.defineItem<PendingConnect | null>("session:kw.pendingConnect", { fallback: null });
export const connectNoticeItem = storage.defineItem<ConnectNotice | null>("session:kw.connectNotice", { fallback: null });
export const settingsItem = storage.defineItem<Settings>("local:kw.settings", { fallback: DEFAULT_SETTINGS });
export const meItem = storage.defineItem<MeResponse | null>("local:kw.me", { fallback: null });
export const summaryItem = storage.defineItem<SummaryResponse | null>("local:kw.summary", { fallback: null });
export const notifyStateItem = storage.defineItem<NotifyState>("local:kw.notifyState", { fallback: { since: null, seen: [] } });
export const captureDraftItem = storage.defineItem<CaptureDraft | null>("session:kw.captureDraft", { fallback: null });
export const intentItem = storage.defineItem<Intent | null>("session:kw.intent", { fallback: null });
/** Desktop notification id → portal path, so a click can open the right page. */
export const notificationLinksItem = storage.defineItem<Record<string, string>>("session:kw.notificationLinks", { fallback: {} });

/** Settings with defaults filled in (older saved settings may miss newer keys). */
export async function getSettings(): Promise<Settings> {
  const saved = await settingsItem.getValue();
  return { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await settingsItem.setValue(next);
  return next;
}
