"use client";

import { usePathname } from "next/navigation";

/** The current path in Muted, for the not-found standfirst (DIRECTION.md §11.1). */
export function CurrentPath({ className }: { className?: string }) {
  const pathname = usePathname();
  return (
    <span className={className} dir="ltr">
      {pathname}
    </span>
  );
}
