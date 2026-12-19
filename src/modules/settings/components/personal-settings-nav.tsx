import Link from "next/link";
import { Bell, Keyboard, Palette, Puzzle, UserRound, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type PersonalSettingsPage = "profile" | "appearance" | "notifications" | "shortcuts" | "devices";

const ITEMS: { id: PersonalSettingsPage; label: string; href: string; icon: LucideIcon }[] = [
  { id: "profile", label: "Profile", href: "/profile", icon: UserRound },
  { id: "appearance", label: "Appearance", href: "/settings/appearance", icon: Palette },
  { id: "notifications", label: "Notifications", href: "/notifications?tab=preferences", icon: Bell },
  { id: "shortcuts", label: "Keyboard shortcuts", href: "/settings/shortcuts", icon: Keyboard },
  { id: "devices", label: "Connected devices", href: "/settings/devices", icon: Puzzle },
];

/**
 * Settings → Personal (SURFACE-GUIDE §15): every personal setting one tap from the others, the same
 * strip on each page so nobody has to hunt for Appearance or shortcuts. Every employee can reach all of
 * these (no "You don't have access"). Scrolls sideways on phones; 44px targets on touch.
 */
export function PersonalSettingsNav({ current, className }: { current: PersonalSettingsPage; className?: string }) {
  return (
    <nav aria-label="Your settings" className={cn("-mx-4 mb-6 overflow-x-auto px-4 md:mx-0 md:px-0", className)}>
      <ul className="flex w-max gap-1.5">
        {ITEMS.map(({ id, label, href, icon: Icon }) => {
          const on = id === current;
          return (
            <li key={id}>
              <Link
                href={href}
                aria-current={on ? "page" : undefined}
                className={cn(
                  "kw-press inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-ui font-medium whitespace-nowrap coarse:h-11",
                  on ? "border-transparent bg-action-tint text-action-tint-ink" : "border-line-strong bg-surface text-ink-2 fine:hover:bg-raised fine:hover:text-ink",
                )}
              >
                <Icon aria-hidden className="size-4" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
