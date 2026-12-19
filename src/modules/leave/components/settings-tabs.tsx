"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/** Settings › Leave pages as text on a rule (real navigation, one URL each); the active page carries a 2px Ink tick. */
export function SettingsLeaveTabs({ tabs }: { tabs: { href: string; label: string }[] }) {
  const pathname = usePathname();
  const active = (href: string) => (href === "/settings/leave" ? pathname === href : pathname.startsWith(href));
  return (
    <nav aria-label="Leave settings" className="-mt-3 mb-6 border-b border-line-strong">
      <ul className="-mb-px flex gap-6 overflow-x-auto">
        {tabs.map((t) => (
          <li key={t.href}>
            <Link
              href={t.href}
              aria-current={active(t.href) ? "page" : undefined}
              className={cn(
                "inline-flex h-10 items-center border-b-2 text-ui whitespace-nowrap outline-none transition-colors duration-(--dur-ui) ease-out focus-visible:ring-2 focus-visible:ring-ring",
                active(t.href) ? "border-ink text-ink" : "border-transparent text-ink-muted fine:hover:text-ink",
              )}
            >
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
