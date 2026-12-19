"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CircleHelp, LogOut, Search, UserRound } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { activeNavHref, visibleNav } from "@/config/nav";
import { signOut } from "@/platform/auth/client";
import { ROLE_LABELS } from "@/platform/authz/permissions";
import type { ActorDTO } from "@/platform/authz/actor";
import { cn } from "@/lib/utils";
import { AREA_TILE } from "./area";
import { cityOf } from "./city";
import { openHelp } from "./help-events";
import { usePalette } from "./palette-context";
import { AppearanceSettings } from "./theme-preference";
import { UserAvatar } from "./user-avatar";

/**
 * The phone Menu sheet (DIRECTION-V3 §9 Phone bottom bar, §11.7): every page this person can open,
 * grouped like the sidebar, then Profile, Appearance, Help and Sign out. With the bottom bar this makes
 * every route reachable in two taps or fewer on a 360px phone. Android back closes it.
 */
export function MenuSheet({ actor, open, onOpenChange }: { actor: ActorDTO; open: boolean; onOpenChange: (open: boolean) => void }) {
  const pathname = usePathname();
  const palette = usePalette();
  const groups = visibleNav(actor.permissions);
  const active = activeNavHref(pathname);
  const close = () => onOpenChange(false);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="max-h-[92dvh] gap-0">
        <SheetHeader className="pt-1 pb-3">
          <SheetTitle className="sr-only">Menu</SheetTitle>
          <SheetDescription className="sr-only">Every page you can open, your profile, appearance and help.</SheetDescription>
          <Link href="/profile" onClick={close} className="kw-control -mx-2 flex items-center gap-3 rounded-[var(--r-control)] p-2 fine:hover:bg-raised">
            <UserAvatar name={actor.name} src={actor.image} size="md" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body font-semibold text-ink">{actor.name}</span>
              <span className="block truncate text-meta text-ink-2">
                {ROLE_LABELS[actor.role]} · {cityOf(actor.timezone)}
              </span>
            </span>
            <UserRound className="size-5 text-ink-3" aria-hidden />
          </Link>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-5 pb-6">
          <button
            type="button"
            onClick={() => {
              close();
              palette.setOpen(true);
            }}
            className="kw-control mb-5 flex h-12 w-full items-center gap-3 rounded-[var(--r-control)] border border-line bg-surface px-4 text-left text-body text-ink-3 shadow-1"
          >
            <Search className="size-5 text-ink-2" aria-hidden />
            Search people, pages and requests…
          </button>

          <nav aria-label="All pages" className="flex flex-col gap-5">
            {groups.map((g) => (
              <section key={g.id} aria-label={g.title || "Daily"}>
                {g.title && <h2 className="mb-2 text-label text-ink-2">{g.title}</h2>}
                <ul className="grid grid-cols-2 gap-2">
                  {g.items.map((item) => {
                    const Icon = item.icon;
                    const on = active === item.href;
                    return (
                      <li key={item.href} className="min-w-0">
                        <Link
                          href={item.href}
                          onClick={close}
                          aria-current={on ? "page" : undefined}
                          className={cn(
                            "kw-control kw-press flex min-h-14 items-center gap-2.5 rounded-[var(--r-control)] border px-2.5 py-2 text-ui leading-tight font-semibold",
                            on ? "border-transparent bg-action-tint text-action-tint-ink" : "border-line bg-surface text-ink",
                          )}
                        >
                          <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-[10px]", AREA_TILE[item.hue])}>
                            <Icon className="size-[1.125rem]" />
                          </span>
                          <span className="min-w-0">{item.title}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </nav>

          <section aria-labelledby="menu-appearance" className="mt-6 border-t border-line pt-5">
            <h2 id="menu-appearance" className="mb-3 kw-sub text-ink">
              Appearance
            </h2>
            <AppearanceSettings />
          </section>

          <div className="mt-4 flex flex-col gap-2 border-t border-line pt-4">
            <button
              type="button"
              onClick={() => {
                close();
                openHelp();
              }}
              className="kw-control flex min-h-12 items-center gap-3 rounded-[var(--r-control)] px-2 text-body font-semibold text-ink fine:hover:bg-raised"
            >
              <CircleHelp className="size-5 text-ink-2" aria-hidden /> Help
            </button>
            <button type="button" onClick={() => void signOut()} className="kw-control flex min-h-12 items-center gap-3 rounded-[var(--r-control)] px-2 text-body font-semibold text-ink fine:hover:bg-raised">
              <LogOut className="size-5 text-ink-2" aria-hidden /> Sign out
            </button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
