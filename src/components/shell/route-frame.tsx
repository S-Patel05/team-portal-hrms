"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

/**
 * One settle per page (DIRECTION.md §9). The frame remounts on a pathname change so the page's
 * objects (`.kw-settle`, numbered in reading order) land once; query-string changes (filters,
 * tabs, pagination) never re-settle. React's ViewTransition is not wired to Next 16's router
 * yet, so route changes rely on this CSS settle rather than the View Transitions API.
 */
export function RouteFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <div key={pathname} className="min-w-0">
      {children}
    </div>
  );
}
