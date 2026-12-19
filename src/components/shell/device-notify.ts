"use client";

/**
 * Browser-side helpers for desktop notifications (Notification API, NOTIF-02) and Web Push
 * (service worker public/sw.js, NOTIF-03). Nothing here ever asks for permission on its own:
 * `enableDesktop()` and `subscribeThisDevice()` are only called from a click in
 * Settings → Notifications.
 */

const DESKTOP_KEY = "kw.notifications.desktop";
export const SW_URL = "/sw.js";

export type PermissionState = "unsupported" | "default" | "granted" | "denied";

export function desktopPermission(): PermissionState {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission as PermissionState;
}

/** Desktop notifications are on for this browser: permission granted AND the person switched them on. */
export function desktopEnabled(): boolean {
  if (desktopPermission() !== "granted") return false;
  try {
    return localStorage.getItem(DESKTOP_KEY) === "on";
  } catch {
    return false;
  }
}

/** From a click only: shows the browser's permission prompt when it hasn't been answered yet. */
export async function enableDesktop(): Promise<PermissionState> {
  if (desktopPermission() === "unsupported") return "unsupported";
  const result = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (result === "granted") {
    try {
      localStorage.setItem(DESKTOP_KEY, "on");
    } catch {
      /* private mode: stays on for this page only */
    }
  }
  return result as PermissionState;
}

export function disableDesktop() {
  try {
    localStorage.setItem(DESKTOP_KEY, "off");
  } catch {
    /* ignore */
  }
}

export function pushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && window.isSecureContext;
}

export async function getRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!pushSupported()) return null;
  return (await navigator.serviceWorker.getRegistration("/")) ?? null;
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  const reg = await getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

/** Register the service worker and subscribe this browser (asks for notification permission first). */
export async function subscribeThisDevice(publicKey: string): Promise<PushSubscription> {
  if (!pushSupported()) throw new Error("This browser can’t receive push notifications.");
  const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (permission !== "granted") throw new Error(permission === "denied" ? "Notifications are blocked for this site in your browser settings." : "Notification permission wasn’t granted.");
  const reg = await navigator.serviceWorker.register(SW_URL, { scope: "/" });
  await navigator.serviceWorker.ready;
  const key = keyBytes(publicKey);
  const existing = await reg.pushManager.getSubscription();
  // A subscription made with a previous server key can't receive our pushes: replace it.
  if (existing && sameKey(existing.options.applicationServerKey, key)) return existing;
  if (existing) await existing.unsubscribe();
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

export async function unsubscribeThisDevice(): Promise<string | null> {
  const sub = await currentPushSubscription();
  if (!sub) return null;
  const endpoint = sub.endpoint;
  await sub.unsubscribe();
  return endpoint;
}

export function subscriptionJson(sub: PushSubscription): { endpoint: string; keys: { p256dh: string; auth: string } } {
  const j = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  return { endpoint: j.endpoint ?? sub.endpoint, keys: { p256dh: j.keys?.p256dh ?? "", auth: j.keys?.auth ?? "" } };
}

/** "Chrome on macOS" (shown next to each device in Settings). */
export function deviceLabel(): string {
  if (typeof navigator === "undefined") return "This browser";
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

/** An in-page desktop notification (tab open but hidden). `tag` = notification id, so a push for the same one replaces it. */
export function showDesktopNotification(n: { id: string; title: string; body: string | null }, onClick: () => void) {
  if (!desktopEnabled()) return;
  try {
    const note = new Notification(n.title, { body: n.body ?? undefined, tag: n.id, icon: "/apple-touch-icon.png" });
    note.onclick = () => {
      window.focus();
      onClick();
      note.close();
    };
  } catch {
    /* Some mobile browsers only allow notifications from a service worker. */
  }
}
