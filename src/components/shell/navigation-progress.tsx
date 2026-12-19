"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * Navigation feedback for the whole app shell. Routes under `(app)` deliberately have no
 * `loading.tsx` above their access checks (so 403/404 are real status codes, see
 * tests/unit/route-status.test.ts); instead, while a client-side navigation is in flight the
 * current page stays in place, `#main` is marked busy and a 2px Ink line runs along the bottom edge of
 * the top bar (DIRECTION.md §6.6: not orange). Shown only if the navigation takes longer than SHOW_AFTER_MS, so fast
 * transitions never flash.
 */
const SHOW_AFTER_MS = 120;
const GIVE_UP_MS = 15_000;

type Phase = "idle" | "waiting" | "loading" | "finishing";

/** Is this click an in-app navigation to a different page (not a new tab, download, or hash jump)? */
export function isInternalNavigation(event: Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">, anchor: HTMLAnchorElement, current: URL): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  if (anchor.target && anchor.target !== "_self") return false;
  if (anchor.hasAttribute("download")) return false;
  const href = anchor.getAttribute("href");
  if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return false;
  let next: URL;
  try {
    next = new URL(href, current);
  } catch {
    return false;
  }
  if (next.origin !== current.origin) return false;
  // API routes and file downloads are not page navigations.
  if (next.pathname.startsWith("/api/")) return false;
  return next.pathname !== current.pathname || next.search !== current.search;
}

export function NavigationProgress() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [phase, setPhase] = useState<Phase>("idle");
  const timers = useRef<number[]>([]);

  const clearTimers = () => {
    for (const t of timers.current) window.clearTimeout(t);
    timers.current = [];
  };

  // Start: any in-app link click.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as Element | null)?.closest?.("a");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (!isInternalNavigation(event, anchor, new URL(window.location.href))) return;
      clearTimers();
      setPhase("waiting");
      timers.current.push(window.setTimeout(() => setPhase((p) => (p === "waiting" ? "loading" : p)), SHOW_AFTER_MS));
      timers.current.push(window.setTimeout(() => setPhase("idle"), GIVE_UP_MS));
    };
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("click", onClick);
      clearTimers();
    };
  }, []);

  // Finish: the URL changed (the new page has committed).
  const location = `${pathname}?${searchParams.toString()}`;
  const lastLocation = useRef(location);
  useEffect(() => {
    if (lastLocation.current === location) return;
    lastLocation.current = location;
    clearTimers();
    setPhase((p) => {
      if (p !== "loading") return "idle";
      timers.current.push(window.setTimeout(() => setPhase("idle"), 320));
      return "finishing";
    });
  }, [location]);

  // Busy state for assistive technology on the content region.
  useEffect(() => {
    const main = document.getElementById("main");
    if (!main) return;
    if (phase === "loading") main.setAttribute("aria-busy", "true");
    else main.removeAttribute("aria-busy");
  }, [phase]);

  if (phase === "idle" || phase === "waiting") return null;
  return (
    <div
      role="progressbar"
      aria-label="Loading page"
      className="pointer-events-none absolute inset-x-0 -bottom-px z-40 h-0.5 overflow-hidden"
    >
      <div
        className={
          phase === "loading"
            ? "h-full origin-left animate-nav-progress bg-ink"
            : "h-full origin-left scale-x-100 bg-ink opacity-0 transition-[transform,opacity] duration-(--dur-drawer) ease-out"
        }
      />
    </div>
  );
}
