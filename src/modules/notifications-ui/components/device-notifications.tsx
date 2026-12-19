"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Spinner } from "@/components/ui/spinner";
import { DateTimeText } from "@/components/shell/date-time-text";
import {
  currentPushSubscription,
  desktopEnabled,
  desktopPermission,
  deviceLabel,
  disableDesktop,
  enableDesktop,
  pushSupported,
  subscribeThisDevice,
  subscriptionJson,
  unsubscribeThisDevice,
  type PermissionState,
} from "@/components/shell/device-notify";
import { getPushStatusAction, removePushSubscriptionAction, savePushSubscriptionAction, sendTestNotificationAction } from "../actions";

type Status = Extract<Awaited<ReturnType<typeof getPushStatusAction>>, { ok: true }>["data"];

const BLOCKED_HELP = "Notifications are blocked for this site. Allow them in your browser’s site settings (the icon left of the address), then try again.";

/**
 * Settings → Notifications → "On this device" (NOTIF-02/03). Permission prompts only ever come
 * from these switches; nothing asks on page load. Desktop notifications are per browser
 * (stored locally); Web Push is a server registration per device, removable here one by one.
 */
export function DeviceNotifications({ timeZone }: { timeZone: string }) {
  const [permission, setPermission] = useState<PermissionState>("default");
  const [desktopOn, setDesktopOn] = useState(false);
  const [supportsPush, setSupportsPush] = useState(false);
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "desktop" | "push" | "test" | string>(null);

  const load = useCallback(async () => {
    const sub = await currentPushSubscription().catch(() => null);
    setEndpoint(sub?.endpoint ?? null);
    const r = await getPushStatusAction({ endpoint: sub?.endpoint ?? null }).catch(() => null);
    if (!r || !r.ok) {
      setLoadError(r && !r.ok ? r.error.message : "Couldn’t load your devices.");
      return;
    }
    setLoadError(null);
    setStatus(r.data);
  }, []);

  useEffect(() => {
    // Browser capabilities are only known on the client; read them once after mount.
    /* eslint-disable react-hooks/set-state-in-effect */
    setPermission(desktopPermission());
    setDesktopOn(desktopEnabled());
    setSupportsPush(pushSupported());
    /* eslint-enable react-hooks/set-state-in-effect */
    void load();
  }, [load]);

  const thisDeviceOn = !!endpoint && !!status?.devices.some((d) => d.current);

  const toggleDesktop = async (on: boolean) => {
    setBusy("desktop");
    try {
      if (on) {
        const p = await enableDesktop();
        setPermission(p);
        setDesktopOn(p === "granted");
        if (p === "denied") toast.error(BLOCKED_HELP);
        else if (p === "granted") toast.success("Desktop notifications on for this browser");
      } else {
        disableDesktop();
        setDesktopOn(false);
      }
    } finally {
      setBusy(null);
    }
  };

  const togglePush = async (on: boolean) => {
    if (!status?.publicKey && on) return;
    setBusy("push");
    try {
      if (on) {
        const sub = await subscribeThisDevice(status!.publicKey!);
        const r = await savePushSubscriptionAction({ ...subscriptionJson(sub), label: deviceLabel() });
        if (!r.ok) {
          await sub.unsubscribe().catch(() => undefined);
          toast.error(r.error.message);
        } else {
          toast.success("Push notifications on for this device");
        }
      } else {
        const old = await unsubscribeThisDevice();
        if (old) await removePushSubscriptionAction({ endpoint: old });
        toast.success("Push notifications off for this device");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn’t change push notifications.");
    } finally {
      setPermission(desktopPermission());
      setBusy(null);
      await load();
    }
  };

  const removeDevice = async (id: string, current: boolean) => {
    setBusy(id);
    try {
      if (current) await unsubscribeThisDevice().catch(() => null);
      const r = await removePushSubscriptionAction({ id });
      if (!r.ok) toast.error(r.error.message);
      else toast.success("Device removed");
    } finally {
      setBusy(null);
      await load();
    }
  };

  const sendTest = async () => {
    setBusy("test");
    try {
      const r = await sendTestNotificationAction({});
      if (!r.ok) toast.error(r.error.message);
    } finally {
      setBusy(null);
    }
  };

  const pushHelp = !supportsPush
    ? "This browser can’t receive push notifications. On iPhone and iPad, add the portal to your Home Screen first."
    : status && !status.configured
      ? "Push isn’t available yet: an admin needs to add the Web Push keys on the server."
      : permission === "denied"
        ? BLOCKED_HELP
        : thisDeviceOn
          ? "On for this device. Arrives even when the portal is closed; quiet hours and muted categories apply."
          : "Get notifications even when the portal is closed. You can turn it off for each device.";

  return (
    <section aria-labelledby="pref-device" className="mt-6 border-t border-line pt-5">
      <h2 id="pref-device" className="kw-sub kw-sub--dense text-ink">
        On this device
      </h2>
      <p className="mt-1 max-w-[52ch] text-cell text-ink-muted">New notifications always appear in the bell and as a pop-up while the portal is open. These add alerts outside the page.</p>

      <ul className="ledger mt-3">
        <li className="flex min-h-13 items-start justify-between gap-3 py-2.5">
          <span className="min-w-0">
            <span id="pref-desktop" className="block text-body text-ink">
              Desktop notifications
            </span>
            <span id="pref-desktop-help" className="block max-w-[52ch] text-cell text-ink-muted">
              {permission === "unsupported"
                ? "This browser doesn’t support desktop notifications."
                : permission === "denied"
                  ? BLOCKED_HELP
                  : "A system notification when the portal is open in a background tab."}
            </span>
          </span>
          <Switch
            checked={desktopOn}
            disabled={permission === "unsupported" || permission === "denied" || busy === "desktop"}
            onCheckedChange={(c) => void toggleDesktop(c)}
            aria-labelledby="pref-desktop"
            aria-describedby="pref-desktop-help"
          />
        </li>
        <li className="flex min-h-13 items-start justify-between gap-3 py-2.5">
          <span className="min-w-0">
            <span id="pref-push" className="block text-body text-ink">
              Push notifications on this device
            </span>
            <span id="pref-push-help" className="block max-w-[52ch] text-cell text-ink-muted">
              {pushHelp}
            </span>
            {status && !status.configured && status.problem && <span className="mt-1 block max-w-[60ch] text-micro text-ink-muted">Server setup (admins only): {status.problem}</span>}
          </span>
          <span className="flex items-center gap-2">
            {busy === "push" && <Spinner aria-label="Working" />}
            <Switch
              checked={thisDeviceOn}
              disabled={!supportsPush || !status?.configured || permission === "denied" || busy === "push"}
              onCheckedChange={(c) => void togglePush(c)}
              aria-labelledby="pref-push"
              aria-describedby="pref-push-help"
            />
          </span>
        </li>
      </ul>

      {loadError && (
        <p className="mt-2 text-cell text-bad" role="alert">
          {loadError}{" "}
          <Button variant="outline" size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </p>
      )}

      {status && status.devices.length > 0 && (
        <div className="mt-4">
          <h3 className="text-ui font-medium text-ink">Devices receiving push</h3>
          <ul className="ledger mt-1" aria-label="Devices receiving push">
            {status.devices.map((d) => (
              <li key={d.id} className="flex min-h-11 items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block text-body text-ink">
                    {d.label}
                    {d.current && <span className="ml-2 text-cell text-ink-muted">(this device)</span>}
                  </span>
                  <span className="block text-cell text-ink-muted">
                    Last used <DateTimeText value={d.lastSeenAt} timeZone={timeZone} format="relative" />
                    {d.failing ? " · last delivery failed" : ""}
                  </span>
                </span>
                <Button variant="outline" size="sm" disabled={busy === d.id} onClick={() => void removeDevice(d.id, d.current)} aria-label={`Remove ${d.label}${d.current ? " (this device)" : ""}`}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <span className="text-cell text-ink-muted">Check what a notification looks like here.</span>
        <Button variant="outline" disabled={busy === "test"} onClick={() => void sendTest()}>
          {busy === "test" && <Spinner data-icon="inline-start" />}
          Send a test notification
        </Button>
      </div>
    </section>
  );
}
