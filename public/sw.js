/*
 * Portal service worker: Web Push only (NOTIF-03). No fetch handler, no caching: pages
 * and API calls never pass through here.
 *
 * A push carries { v, id, type } and nothing readable. The text is fetched from
 * /api/notifications/push-preview over the signed-in session; a signed-out browser (or any
 * failure) shows a generic line instead. When a portal tab is visible and focused, the page
 * already shows a toast, so nothing is shown here. The notification tag is the notification id,
 * so an in-page desktop notification and a push for the same item replace each other.
 */
const GENERIC = { title: "New notification", body: "Open the portal to see it.", href: "/notifications" };

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function safeHref(href) {
  return typeof href === "string" && href.startsWith("/") && !href.startsWith("//") ? href : "/notifications";
}

async function preview(id) {
  try {
    const res = await fetch(`/api/notifications/push-preview?id=${encodeURIComponent(id)}`, { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) return null;
    const json = await res.json();
    return json && typeof json.title === "string" ? json : null;
  } catch {
    return null;
  }
}

self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let msg = {};
      try {
        msg = event.data ? event.data.json() : {};
      } catch {
        msg = {};
      }
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (windows.some((w) => w.visibilityState === "visible" && w.focused)) return;
      const id = typeof msg.id === "string" ? msg.id : null;
      const view = id ? await preview(id) : null;
      const shown = view ?? GENERIC;
      await self.registration.showNotification(shown.title, {
        body: shown.body || undefined,
        tag: id ?? "kw-notification",
        icon: "/apple-touch-icon.png",
        badge: "/apple-touch-icon.png",
        data: { id, href: safeHref(shown.href) },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { id, href } = event.notification.data || {};
  const target = safeHref(href);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const tab = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (tab) {
        await tab.focus();
        tab.postMessage({ type: "kw.navigate", href: target, id: id || undefined });
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});

// The browser rotated the subscription: move the person's existing registration to the new
// endpoint (the server only moves a row this signed-in person already owns; it never enrols).
self.addEventListener("pushsubscriptionchange", (event) => {
  const old = event.oldSubscription;
  const key = old && old.options && old.options.applicationServerKey;
  event.waitUntil(
    (async () => {
      const next = event.newSubscription || (key ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null);
      if (!old || !next) return;
      await fetch("/api/notifications/push", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ oldEndpoint: old.endpoint, subscription: next.toJSON() }),
      });
    })().catch(() => undefined),
  );
});
