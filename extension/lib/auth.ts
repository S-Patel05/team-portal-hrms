/**
 * Connecting, token refresh and disconnecting (EXT-01). See NOTES §6.2 and the contract header.
 *
 *  - Connect: the extension opens the portal's Connect page with a PKCE challenge and a state;
 *    the page hands back a one-time code through `externally_connectable`; the background worker
 *    checks the sender's origin and the state, then swaps code + verifier for tokens.
 *  - Refresh: refresh tokens rotate and a reused one disconnects the browser, so refreshing is
 *    single-flight across every extension page (a Web Lock) and always runs in the background
 *    worker, which outlives a popup that closes mid-request.
 */
import { browser } from "wxt/browser";
import {
  EXT_API_BASE_PATH,
  EXT_CONNECT_PATH,
  extConnectCancelledMessage,
  extConnectMessage,
  extErrorResponse,
  tokenResponse,
  type TokenResponse,
} from "@kw/contract";
import { ApiError } from "./errors";
import { challengeFor, createState, createVerifier } from "./pkce";
import { isAllowedPortalOrigin } from "./portal";
import {
  accessTokenItem,
  authProblemItem,
  connectionItem,
  connectNoticeItem,
  meItem,
  notifyStateItem,
  pendingConnectItem,
  refreshTokenItem,
  summaryItem,
  type AuthProblem,
  type Connection,
  type PendingConnect,
} from "./storage";

/** Refresh this long before the access token runs out. */
export const EARLY_REFRESH_MS = 60_000;
/** A Connect started longer ago than this is stale. */
export const CONNECT_TTL_MS = 15 * 60_000;

export function apiUrl(origin: string, path: string): string {
  return `${origin}${EXT_API_BASE_PATH}${path}`;
}

/** The contract's error body as an ApiError (or a generic one when the body is not JSON). */
export async function errorFromResponse(res: Response): Promise<ApiError> {
  let raw: unknown = null;
  try {
    raw = await res.json();
  } catch {
    /* not JSON */
  }
  const parsed = extErrorResponse.safeParse(raw);
  if (parsed.success) {
    const e = parsed.data.error;
    return new ApiError(e.code, e.message, res.status, { fieldErrors: e.fieldErrors, retryAfterSeconds: e.retryAfterSeconds });
  }
  const code = res.status === 401 ? "invalid_token" : res.status === 403 ? "forbidden" : res.status === 404 ? "not_found" : res.status === 429 ? "rate_limited" : "internal";
  return new ApiError(code, "", res.status);
}

async function postJson(url: string, body: unknown): Promise<Response> {
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "omit",
      cache: "no-store",
    });
  } catch {
    throw new ApiError("offline", "");
  }
}

// ------------------------------------------------------------------ tokens

export async function saveTokens(t: TokenResponse, now = Date.now()): Promise<void> {
  await Promise.all([
    accessTokenItem.setValue({ token: t.access_token, expiresAt: now + t.expires_in * 1000 }),
    refreshTokenItem.setValue({ token: t.refresh_token, expiresAt: now + t.refresh_expires_in * 1000 }),
  ]);
}

/** Forget everything about the connection (tokens, cached data). Settings stay. */
export async function clearConnection(problem: AuthProblem | null = null): Promise<void> {
  await Promise.all([
    accessTokenItem.removeValue(),
    refreshTokenItem.removeValue(),
    connectionItem.removeValue(),
    meItem.removeValue(),
    summaryItem.removeValue(),
    notifyStateItem.removeValue(),
    problem ? authProblemItem.setValue(problem) : authProblemItem.removeValue(),
  ]);
}

/** The server says this browser is disconnected (revoked, account ended, refresh token no longer valid). */
export async function markDisconnected(code: AuthProblem["code"]): Promise<void> {
  if (!(await connectionItem.getValue())) return;
  await clearConnection({ code, at: Date.now() });
}

async function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as { locks?: LockManager } | undefined)?.locks;
  if (locks?.request) return (await locks.request("kw-token-refresh", { mode: "exclusive" }, fn)) as T;
  return fn();
}

/** One refresh round trip. Never call this outside `refreshAccessToken` (single flight). */
async function performRefresh(stale: string | null): Promise<string> {
  const conn = await connectionItem.getValue();
  if (!conn) throw new ApiError("not_connected", "");
  // Another page may have refreshed while this one waited for the lock.
  const current = await accessTokenItem.getValue();
  if (current && current.token !== stale && current.expiresAt - Date.now() > EARLY_REFRESH_MS) return current.token;

  const refresh = await refreshTokenItem.getValue();
  if (!refresh || refresh.expiresAt <= Date.now()) {
    await markDisconnected("invalid_grant");
    throw new ApiError("invalid_grant", "");
  }
  const res = await postJson(apiUrl(conn.origin, "/token"), { grant_type: "refresh_token", refresh_token: refresh.token });
  if (!res.ok) {
    const err = await errorFromResponse(res);
    // The server refused this refresh token: end the connection on the server too (best effort)
    // before forgetting it here, so nothing else can keep using it.
    if (err.code === "invalid_grant") await revokeOnServer(conn.origin, refresh.token);
    if (err.disconnects) await markDisconnected(err.code as AuthProblem["code"]);
    throw err;
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ApiError("bad_response", "");
  }
  const parsed = tokenResponse.safeParse(body);
  if (!parsed.success) throw new ApiError("bad_response", "");
  await saveTokens(parsed.data);
  return parsed.data.access_token;
}

let inflight: Promise<string> | null = null;

/**
 * Get a fresh access token from the refresh token. Single flight: concurrent callers in this
 * context share one request, and a Web Lock serialises refreshes across extension pages.
 */
export function refreshAccessToken(stale: string | null = null): Promise<string> {
  if (!inflight) {
    inflight = withRefreshLock(() => performRefresh(stale)).finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

export type Refresher = (stale: string | null) => Promise<string>;

export interface RefreshReply {
  ok: boolean;
  token?: string;
  code?: string;
  message?: string;
}

/** Pages ask the background worker to refresh (it survives a popup closing mid-request). */
const viaBackground: Refresher = async (stale) => {
  let reply: RefreshReply | undefined;
  try {
    reply = (await browser.runtime.sendMessage({ type: "kw.refresh", stale })) as RefreshReply | undefined;
  } catch {
    throw new ApiError("offline", "");
  }
  if (reply?.ok && reply.token) return reply.token;
  throw new ApiError((reply?.code as ApiError["code"]) ?? "internal", reply?.message ?? "");
};

let refresher: Refresher = viaBackground;

/** The background worker refreshes in place ("direct"); pages ask it ("background", the default). */
export function setRefresher(next: Refresher | "direct" | "background"): void {
  refresher = next === "direct" ? refreshAccessToken : next === "background" ? viaBackground : next;
}

/** A usable access token, refreshing first when it is missing or about to expire. */
export async function getAccessToken(opts: { force?: boolean; stale?: string | null } = {}): Promise<string> {
  const conn = await connectionItem.getValue();
  if (!conn) throw new ApiError("not_connected", "");
  const current = await accessTokenItem.getValue();
  if (!opts.force && current && current.expiresAt - Date.now() > EARLY_REFRESH_MS) return current.token;
  return refresher(opts.stale ?? current?.token ?? null);
}

// ------------------------------------------------------------------ connect

export function connectPageUrl(origin: string, q: { extensionId: string; challenge: string; state: string }): string {
  const qs = new URLSearchParams({ extension_id: q.extensionId, challenge: q.challenge, challenge_method: "S256", state: q.state });
  return `${origin}${EXT_CONNECT_PATH}?${qs.toString()}`;
}

/** Prepare a Connect (verifier, challenge, state saved first) and return the page to open. */
export async function prepareConnect(origin: string, extensionId = browser.runtime.id): Promise<{ url: string; pending: PendingConnect }> {
  if (!isAllowedPortalOrigin(origin)) throw new ApiError("origin_not_allowed", "This build can’t connect to that portal.");
  const verifier = createVerifier();
  const state = createState();
  const challenge = await challengeFor(verifier);
  const pending: PendingConnect = { verifier, state, origin, startedAt: Date.now(), tabId: null };
  await pendingConnectItem.setValue(pending);
  return { url: connectPageUrl(origin, { extensionId, challenge, state }), pending };
}

/** Open the portal's Connect page in a new tab. */
export async function startConnect(origin: string): Promise<void> {
  await connectNoticeItem.removeValue();
  const { url, pending } = await prepareConnect(origin);
  const tab = await browser.tabs.create({ url, active: true });
  const still = await pendingConnectItem.getValue();
  if (still?.state === pending.state) await pendingConnectItem.setValue({ ...still, tabId: tab.id ?? null });
}

export async function cancelConnect(): Promise<void> {
  await Promise.all([pendingConnectItem.removeValue(), connectNoticeItem.removeValue()]);
}

export const CONNECT_NOTICES = {
  tabClosed: "The portal tab was closed before you pressed Connect. Nothing was connected.",
  expired: "Connecting took too long, so it was stopped. Nothing was connected.",
} as const;

/** End a Connect that cannot finish any more, leaving a line for the Connect screen. */
export async function endPendingConnect(message: string, now = Date.now()): Promise<void> {
  await Promise.all([pendingConnectItem.removeValue(), connectNoticeItem.setValue({ message: message.slice(0, 300), at: now })]);
}

/** The background worker saw a tab close: if it was the Connect tab, that Connect is over. */
export async function handleTabRemoved(tabId: number): Promise<void> {
  const pending = await pendingConnectItem.getValue();
  if (pending && pending.tabId !== null && pending.tabId === tabId) await endPendingConnect(CONNECT_NOTICES.tabClosed);
}

/** A Connect older than CONNECT_TTL_MS can no longer finish (the server refuses it): stop waiting. */
export async function expireStaleConnect(now = Date.now()): Promise<boolean> {
  const pending = await pendingConnectItem.getValue();
  if (!pending || now - pending.startedAt <= CONNECT_TTL_MS) return false;
  await endPendingConnect(CONNECT_NOTICES.expired, now);
  return true;
}

export async function exchangeCode(origin: string, code: string, verifier: string): Promise<TokenResponse> {
  const res = await postJson(apiUrl(origin, "/token"), { grant_type: "authorization_code", code, code_verifier: verifier });
  if (!res.ok) throw await errorFromResponse(res);
  const parsed = tokenResponse.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new ApiError("bad_response", "");
  return parsed.data;
}

export interface ConnectSender {
  origin?: string;
  url?: string;
}

export interface ConnectReply {
  ok: boolean;
  error?: string;
}

function senderOrigin(sender: ConnectSender): string | null {
  if (sender.origin && sender.origin !== "null") return sender.origin;
  if (!sender.url) return null;
  try {
    return new URL(sender.url).origin;
  } catch {
    return null;
  }
}

/**
 * A message from a web page (`runtime.onMessageExternal`). Only the portal page this extension
 * opened, carrying the state it was opened with, can finish a Connect.
 */
export async function handleExternalMessage(message: unknown, sender: ConnectSender, onConnected?: (c: Connection) => Promise<void> | void): Promise<ConnectReply> {
  const connect = extConnectMessage.safeParse(message);
  const cancelled = extConnectCancelledMessage.safeParse(message);
  if (!connect.success && !cancelled.success) return { ok: false, error: "Unknown message." };

  const pending = await pendingConnectItem.getValue();
  if (!pending) return { ok: false, error: "This connect request has ended. Press Connect in the extension again." };
  const from = senderOrigin(sender);
  if (!from || from !== pending.origin) return { ok: false, error: "This page is not the portal this extension opened." };
  const state = connect.success ? connect.data.state : cancelled.success ? cancelled.data.state : "";
  if (state !== pending.state) return { ok: false, error: "This connect link is out of date. Press Connect in the extension again." };

  if (cancelled.success) {
    // With a reason, the portal could not offer Connect at all (a Problem page): show it here.
    if (cancelled.data.reason) await endPendingConnect(cancelled.data.reason);
    else await cancelConnect();
    return { ok: true };
  }
  if (Date.now() - pending.startedAt > CONNECT_TTL_MS) {
    await pendingConnectItem.removeValue();
    return { ok: false, error: "This connect request is too old. Press Connect in the extension again." };
  }

  try {
    const tokens = await exchangeCode(pending.origin, connect.data!.code, pending.verifier);
    await saveTokens(tokens);
    const connection: Connection = { origin: pending.origin, grantId: tokens.grant_id, scope: tokens.scope, connectedAt: new Date().toISOString() };
    await Promise.all([
      connectionItem.setValue(connection),
      authProblemItem.removeValue(),
      notifyStateItem.setValue({ since: null, seen: [] }),
      pendingConnectItem.removeValue(),
      connectNoticeItem.removeValue(),
    ]);
    // Answer the portal page at once; the first badge sync runs on its own.
    void Promise.resolve(onConnected?.(connection)).catch(() => undefined);
    return { ok: true };
  } catch (err) {
    const message = err instanceof ApiError && err.message ? err.message : "The extension couldn’t finish connecting. Press Connect in the extension again.";
    return { ok: false, error: message };
  }
}

/** POST /token/revoke for `token` (best effort, a few seconds at most; never throws). */
export async function revokeOnServer(origin: string, token: string, timeoutMs = 4000): Promise<void> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    await fetch(apiUrl(origin, "/token/revoke"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      credentials: "omit",
      cache: "no-store",
      signal: ctrl.signal,
    });
  } catch {
    /* offline: the grant still ends when the person revokes it in the portal */
  } finally {
    clearTimeout(timer);
  }
}

/** Disconnect this browser: tell the portal (best effort, a few seconds at most), then forget everything. */
export async function disconnect(timeoutMs = 4000): Promise<void> {
  const [conn, refresh, access] = await Promise.all([connectionItem.getValue(), refreshTokenItem.getValue(), accessTokenItem.getValue()]);
  const token = refresh?.token ?? access?.token;
  if (conn && token) await revokeOnServer(conn.origin, token, timeoutMs);
  await clearConnection(null);
}
