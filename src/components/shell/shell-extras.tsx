"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { WifiOff } from "lucide-react";
import { Banner } from "./banner";
import { recordVisit } from "./getting-started";

/**
 * The shell's one polite and one assertive live region (DIRECTION-V3 §12: mounted once, here).
 * `announce()` speaks short confirmations ("Clocked in · Office · 9:12 AM"); failures use "alert".
 * Presence and typing are never announced.
 */
export function LiveRegions() {
  return (
    <>
      <div id="kw-live-status" role="status" aria-live="polite" aria-atomic="true" className="sr-only" />
      <div id="kw-live-alert" role="alert" aria-atomic="true" className="sr-only" />
    </>
  );
}

export function announce(message: string, kind: "status" | "alert" = "status") {
  if (typeof document === "undefined") return;
  const el = document.getElementById(kind === "alert" ? "kw-live-alert" : "kw-live-status");
  if (!el) return;
  el.textContent = "";
  // A new text node after a tick so screen readers announce repeats of the same message.
  window.setTimeout(() => {
    el.textContent = message;
  }, 30);
}

/** Records which screens this person has opened (Getting started ticks; DIRECTION-V3 §11.1). */
export function VisitTracker() {
  const pathname = usePathname();
  const search = useSearchParams();
  useEffect(() => {
    const q = search?.toString();
    recordVisit(q ? `${pathname}?${q}` : pathname);
  }, [pathname, search]);
  return null;
}

/**
 * Offline banner (DIRECTION-V3 §11.6): says what still works. It appears only while the browser reports
 * no connection and goes away by itself.
 */
export function ConnectionBanner() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const sync = () => setOffline(typeof navigator !== "undefined" && navigator.onLine === false);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  if (!offline) return null;
  return (
    <Banner tone="neutral" icon={WifiOff} live className="mb-5" title="You’re offline.">
      What you already opened still shows. Changes you make will need the connection, so try again when you’re back.
    </Banner>
  );
}
